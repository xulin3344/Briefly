"""
Daily AI Intelligence Briefing & Commute Podcast Audio Service.

Synthesizes the highest-signal Story Clusters & articles from the past 24 hours into:
1. Structured Daily Intelligence Briefing (executive summary + ranked top stories with links)
2. Natural spoken podcast script
3. Ready-to-play MP3 audio via free neural Edge-TTS (or OpenAI TTS) cached on disk for
   Web audio bar, WeChat Mini Program BackgroundAudioManager, and Mobile App lock-screen playback.
"""

import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logging import get_logger
from app.models import Article, DailyBriefing, RSSSource, StoryCluster
from app.services import ai_service

logger = get_logger(__name__)


async def _synthesize_tts_audio(script: str, filename: str, voice: Optional[str] = None) -> tuple[Optional[str], Optional[int]]:
    """Generate MP3 podcast audio using edge-tts (zero-key neural Chinese voice)."""
    if not script or not script.strip():
        return None, None

    os.makedirs(settings.AUDIO_CACHE_DIR, exist_ok=True)
    output_path = os.path.join(settings.AUDIO_CACHE_DIR, filename)
    chosen_voice = voice or settings.TTS_VOICE or "zh-CN-XiaoxiaoNeural"

    try:
        import edge_tts

        communicate = edge_tts.Communicate(script[:4500], chosen_voice, rate="+5%")
        await communicate.save(output_path)
        if os.path.exists(output_path) and os.path.getsize(output_path) > 1024:
            # Approximate duration (~4.2 Chinese chars/sec)
            est_seconds = max(15, int(len(script[:4500]) / 4.2))
            logger.info("Generated podcast audio: %s (~%ss)", filename, est_seconds)
            return filename, est_seconds
    except Exception as exc:
        logger.warning("TTS synthesis skipped/failed (non-fatal): %s", exc)
    return None, None


async def generate_daily_briefing(
    db: AsyncSession,
    user_id: Optional[int] = 1,
    edition: str = "morning",
    hours: int = 36,
    generate_audio: bool = True,
) -> DailyBriefing:
    """Create a curated Daily Briefing from top-ranked recent articles and story clusters."""
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=hours)
    date_str = now.astimezone().strftime("%Y-%m-%d")

    res = await db.execute(
        select(Article, RSSSource.name)
        .join(RSSSource, Article.source_id == RSSSource.id)
        .where(Article.published_at >= cutoff, Article.is_muted == False)
        .order_by(Article.ai_score.desc().nullslast(), Article.published_at.desc())
        .limit(30)
    )
    rows = list(res.all())

    # If recent window is empty, pull latest 15 articles so user can always generate a briefing
    if not rows:
        res = await db.execute(
            select(Article, RSSSource.name)
            .join(RSSSource, Article.source_id == RSSSource.id)
            .where(Article.is_muted == False)
            .order_by(Article.published_at.desc())
            .limit(15)
        )
        rows = list(res.all())

    # Deduplicate by cluster_id so briefing doesn't repeat the same event twice
    seen_clusters: set[int] = set()
    selected: List[tuple[Article, str]] = []
    for art, src_name in rows:
        if art.cluster_id:
            if art.cluster_id in seen_clusters:
                continue
            seen_clusters.add(art.cluster_id)
        selected.append((art, src_name))
        if len(selected) >= 8:
            break

    # Fetch cluster sizes
    cluster_ids = {a.cluster_id for a, _ in selected if a.cluster_id}
    cluster_sizes: Dict[int, int] = {}
    if cluster_ids:
        c_res = await db.execute(select(StoryCluster).where(StoryCluster.id.in_(cluster_ids)))
        for c in c_res.scalars().all():
            cluster_sizes[c.id] = c.article_count

    edition_cn = {"morning": "早报", "evening": "晚报", "custom": "精选简报"}.get(edition, "简报")
    default_title = f"Briefly 情报{edition_cn} · {date_str}"

    stories: List[Dict[str, Any]] = []
    for art, src_name in selected:
        stories.append(
            {
                "article_id": art.id,
                "title": art.title,
                "source_name": src_name,
                "link": art.link,
                "score": art.ai_score,
                "cluster_size": cluster_sizes.get(art.cluster_id, 1) if art.cluster_id else 1,
                "takeaway": art.one_liner or art.summary or (art.description or "")[:160],
            }
        )

    executive_summary = (
        f"本期共从 {len(rows)} 篇最新订阅中去噪提炼出 {len(stories)} 条高信号动态。"
        if stories
        else "当前暂无可汇总的订阅文章，请先添加 RSS 源并抓取内容。"
    )
    podcast_script = ""

    # Upgrade to LLM-authored editorial briefing & spoken podcast script if API Key is configured
    client, ai_settings = await ai_service.get_async_ai_client_from_settings(db)
    if client and stories:
        model = ai_settings.smart_model or ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        items_text = "\n".join(
            f"- [ID:{s['article_id']}] ({s['source_name']}, 跨源报道:{s['cluster_size']}家) {s['title']}：{s['takeaway']}"
            for s in stories
        )
        prompt = (
            f"你是 Briefly 首席情报主播。请基于以下今日精选动态生成一份高密度中文{edition_cn}和一段3分钟通勤播客口播稿。\n"
            "严格输出合法 JSON（不要 Markdown 代码块）：\n"
            "{\n"
            f'  "title": "吸引人的本期专题标题（含日期{date_str}）",\n'
            '  "executive_summary": "120字以内的宏观总览，点明今日最核心趋势",\n'
            '  "story_takeaways": {"文章ID字符串": "60字以内的深度点评/为什么值得关注"},\n'
            '  "podcast_script": "500-900字自然流畅的中文播客口播稿，开场问候+逐条串联解读+收尾金句，适合直接语音朗读，不要出现网址或特殊符号"\n'
            "}\n\n"
            f"今日素材：\n{items_text}"
        )
        try:
            resp = await client.chat.completions.create(
                model=model,
                messages=[
                    {"role": "system", "content": "你只输出严格合法的 JSON 对象。"},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.45,
                max_tokens=1800,
                timeout=55,
            )
            raw = (resp.choices[0].message.content or "").strip()
            parsed = ai_service._extract_json_object(raw)
            if parsed:
                default_title = str(parsed.get("title") or default_title)[:250]
                executive_summary = str(parsed.get("executive_summary") or executive_summary)
                podcast_script = str(parsed.get("podcast_script") or "").strip()
                takeaways_map = parsed.get("story_takeaways") or {}
                for s in stories:
                    custom = takeaways_map.get(str(s["article_id"]))
                    if custom:
                        s["takeaway"] = str(custom).strip()
            usage = getattr(resp, "usage", None)
            if usage:
                await ai_service.record_usage(
                    db,
                    "briefing",
                    model,
                    int(getattr(usage, "prompt_tokens", 0) or 0),
                    int(getattr(usage, "completion_tokens", 0) or 0),
                )
        except Exception as exc:
            logger.warning("LLM briefing generation fell back to extractive mode: %s", exc)

    if not podcast_script and stories:
        parts = [f"大家好，欢迎收听 {default_title}。今天为你精选了 {len(stories)} 条最值得关注的动态。"]
        for idx, s in enumerate(stories, 1):
            parts.append(f"第 {idx} 条，来自 {s['source_name']}：{s['title']}。{s['takeaway']}")
        parts.append("以上就是本期 Briefly 情报播客的全部内容，祝你今天高效专注。")
        podcast_script = "\n".join(parts)

    audio_filename = None
    audio_duration = None
    if generate_audio and podcast_script:
        ts = now.strftime("%Y%m%d_%H%M%S")
        audio_filename, audio_duration = await _synthesize_tts_audio(
            podcast_script,
            f"briefing_{date_str}_{edition}_{ts}.mp3",
            voice=ai_settings.tts_voice if ai_settings else settings.TTS_VOICE,
        )

    briefing = DailyBriefing(
        user_id=user_id,
        briefing_date=date_str,
        edition=edition,
        title=default_title,
        executive_summary=executive_summary,
        stories_json=json.dumps(stories, ensure_ascii=False),
        podcast_script=podcast_script,
        audio_filename=audio_filename,
        audio_duration_seconds=audio_duration,
        article_count=len(stories),
    )
    db.add(briefing)
    await db.commit()
    await db.refresh(briefing)
    return briefing
