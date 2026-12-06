"""
v2 Tiered AI Intelligence Service:
- Tiered model routing: fast_model for batch triage/summarization, smart_model for deep Q&A/translation/briefing
- Content-hash artifact caching (cross-tenant zero-duplicate AI spend)
- Structured JSON triage: one_liner, summary, key_points, ai_tags, ai_score (0-10)
- Cross-platform SSE streaming (Web EventSource/fetch + WeChat Mini Program enableChunked)
- Bilingual side-by-side paragraph translation (persisted)
- Article-scoped Copilot Q&A & Cross-Library RAG Q&A (Ask Your Feed)
- Token & Cost usage ledger (AIUsageLog)
- Concurrency-safe batch processing (NO shared AsyncSession across concurrent coroutines!)
"""

import asyncio
import json
import re
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx
from openai import APIError, AsyncOpenAI, OpenAI, RateLimitError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logging import get_logger
from app.core.sanitizer import split_paragraphs_for_bilingual
from app.core.security import decrypt_api_key, encrypt_api_key
from app.models import AISettings, AIUsageLog, Article, AsyncSessionLocal
from app.services import clustering_service

logger = get_logger(__name__)

ZHIPUAI_BASE_URL = "https://open.bigmodel.cn/api/paas/v4"


class AISummaryError(Exception):
    pass


class APIKeyMissingError(AISummaryError):
    pass


class APIRateLimitError(AISummaryError):
    pass


class APITimeoutError(AISummaryError):
    pass


class APIGenericError(AISummaryError):
    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _estimate_cost_usd(model: str, prompt_tokens: int, completion_tokens: int) -> float:
    m = (model or "").lower()
    # Rough blended per-1M token pricing estimates for budget visibility
    if "flash" in m or "mini" in m or "turbo" in m or "deepseek" in m:
        in_rate, out_rate = 0.15, 0.60
    elif "4o" in m or "plus" in m or "claude" in m or "pro" in m:
        in_rate, out_rate = 2.50, 10.0
    else:
        in_rate, out_rate = 0.50, 1.50
    return round((prompt_tokens * in_rate + completion_tokens * out_rate) / 1_000_000, 6)


async def record_usage(
    db: AsyncSession,
    operation: str,
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    user_id: Optional[int] = None,
) -> None:
    total = prompt_tokens + completion_tokens
    if total <= 0:
        return
    try:
        db.add(
            AIUsageLog(
                user_id=user_id,
                operation=operation,
                model=model,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=total,
                estimated_cost_usd=_estimate_cost_usd(model, prompt_tokens, completion_tokens),
            )
        )
        await db.commit()
    except Exception as exc:
        logger.debug("Skipping AI usage log insert: %s", exc)


async def get_ai_settings(db: AsyncSession, user_id: Optional[int] = None) -> AISettings:
    if user_id and user_id != 1:
        res = await db.execute(select(AISettings).where(AISettings.user_id == user_id))
        rec = res.scalar_one_or_none()
        if rec:
            return rec

    result = await db.execute(select(AISettings).where(AISettings.id == 1))
    settings_record = result.scalar_one_or_none()

    if not settings_record:
        settings_record = AISettings(
            id=1,
            model=settings.AI_MODEL,
            smart_model=settings.AI_SMART_MODEL,
            embedding_model=settings.AI_EMBEDDING_MODEL,
            max_summary_length=settings.MAX_SUMMARY_LENGTH,
            tts_provider=settings.TTS_PROVIDER,
            tts_voice=settings.TTS_VOICE,
        )
        db.add(settings_record)
        await db.commit()
        await db.refresh(settings_record)

    return settings_record


def _resolve_credentials(ai_settings: AISettings) -> tuple[Optional[str], Optional[str]]:
    stored_api_key = decrypt_api_key(ai_settings.api_key) if ai_settings.api_key else None
    api_key = stored_api_key or settings.ZHIPUAI_API_KEY or settings.OPENAI_API_KEY
    base_url = ai_settings.base_url or settings.OPENAI_BASE_URL or settings.ZHIPUAI_BASE_URL
    return api_key or None, base_url or None


async def get_async_ai_client_from_settings(
    db: AsyncSession,
    user_id: Optional[int] = None,
) -> tuple[Optional[AsyncOpenAI], AISettings]:
    ai_settings = await get_ai_settings(db, user_id=user_id)
    api_key, base_url = _resolve_credentials(ai_settings)
    if not api_key:
        return None, ai_settings
    client = AsyncOpenAI(api_key=api_key, base_url=base_url)
    return client, ai_settings


def get_openai_client() -> Optional[OpenAI]:
    api_key = settings.ZHIPUAI_API_KEY or settings.OPENAI_API_KEY
    base_url = settings.OPENAI_BASE_URL or settings.ZHIPUAI_BASE_URL
    if not api_key:
        return None
    return OpenAI(api_key=api_key, base_url=base_url if base_url else None)


async def get_ai_config(db: AsyncSession, user_id: Optional[int] = None) -> dict:
    ai_settings = await get_ai_settings(db, user_id=user_id)
    api_key, base_url = _resolve_credentials(ai_settings)
    return {
        "model": ai_settings.model or settings.AI_MODEL or "glm-4-flash",
        "smart_model": ai_settings.smart_model or settings.AI_SMART_MODEL or ai_settings.model or "glm-4-plus",
        "embedding_model": ai_settings.embedding_model or settings.AI_EMBEDDING_MODEL or "",
        "max_summary_length": ai_settings.max_summary_length or settings.MAX_SUMMARY_LENGTH or 150,
        "base_url": base_url,
        "has_api_key": bool(api_key),
        "enabled": bool(ai_settings.enabled),
        "interest_profile": ai_settings.interest_profile or "",
        "target_language": ai_settings.target_language or "zh-CN",
        "auto_triage": bool(ai_settings.auto_triage),
        "tts_provider": ai_settings.tts_provider or settings.TTS_PROVIDER,
        "tts_voice": ai_settings.tts_voice or settings.TTS_VOICE,
    }


async def save_ai_settings(
    db: AsyncSession,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    model: Optional[str] = None,
    smart_model: Optional[str] = None,
    embedding_model: Optional[str] = None,
    max_summary_length: Optional[int] = None,
    enabled: Optional[bool] = None,
    interest_profile: Optional[str] = None,
    target_language: Optional[str] = None,
    auto_triage: Optional[bool] = None,
    tts_provider: Optional[str] = None,
    tts_voice: Optional[str] = None,
) -> AISettings:
    ai_settings = await get_ai_settings(db)

    if api_key is not None and api_key.strip():
        ai_settings.api_key = encrypt_api_key(api_key.strip())
    if base_url is not None:
        ai_settings.base_url = base_url.strip() if base_url.strip() else None
    if model is not None:
        ai_settings.model = model.strip() or "glm-4-flash"
    if smart_model is not None:
        ai_settings.smart_model = smart_model.strip() or None
    if embedding_model is not None:
        ai_settings.embedding_model = embedding_model.strip() or None
    if max_summary_length is not None:
        ai_settings.max_summary_length = max(50, min(1000, int(max_summary_length)))
    if enabled is not None:
        ai_settings.enabled = enabled
    if interest_profile is not None:
        ai_settings.interest_profile = interest_profile.strip()
    if target_language is not None:
        ai_settings.target_language = target_language.strip() or "zh-CN"
    if auto_triage is not None:
        ai_settings.auto_triage = auto_triage
    if tts_provider is not None:
        ai_settings.tts_provider = tts_provider.strip() or "edge"
    if tts_voice is not None:
        ai_settings.tts_voice = tts_voice.strip() or "zh-CN-XiaoxiaoNeural"

    await db.commit()
    await db.refresh(ai_settings)
    logger.info("AI settings updated (model=%s, smart_model=%s)", ai_settings.model, ai_settings.smart_model)
    return ai_settings


async def get_usage_summary(db: AsyncSession) -> dict:
    res = await db.execute(
        select(
            func.count(AIUsageLog.id).label("calls"),
            func.coalesce(func.sum(AIUsageLog.prompt_tokens), 0).label("prompt_tokens"),
            func.coalesce(func.sum(AIUsageLog.completion_tokens), 0).label("completion_tokens"),
            func.coalesce(func.sum(AIUsageLog.total_tokens), 0).label("total_tokens"),
            func.coalesce(func.sum(AIUsageLog.estimated_cost_usd), 0.0).label("estimated_cost_usd"),
        )
    )
    row = res.one()
    return {
        "calls": int(row.calls or 0),
        "prompt_tokens": int(row.prompt_tokens or 0),
        "completion_tokens": int(row.completion_tokens or 0),
        "total_tokens": int(row.total_tokens or 0),
        "estimated_cost_usd": round(float(row.estimated_cost_usd or 0.0), 4),
    }


async def validate_api_key(db: AsyncSession) -> tuple[bool, str]:
    client, ai_settings = await get_async_ai_client_from_settings(db)
    if not client:
        return False, "API Key 未配置"

    try:
        model = ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        resp = await client.chat.completions.create(
            model=model,
            messages=[{"role": "user", "content": "回复 OK"}],
            max_tokens=8,
            timeout=20,
        )
        if resp and resp.choices:
            return True, f"API Key 有效（模型: {model}）"
        return False, "API 返回空响应"
    except APIError as e:
        msg = str(e)
        if "invalid_api_key" in msg.lower() or "401" in msg:
            return False, "API Key 无效或未授权"
        if "rate_limit" in msg.lower():
            return False, "触发速率限制"
        return False, f"API 错误: {msg[:120]}"
    except httpx.TimeoutException:
        return False, "API 请求超时"
    except Exception as e:
        return False, f"验证失败: {str(e)[:120]}"


def truncate_text(text: str, max_chars: int = 8000) -> str:
    if not text or len(text) <= max_chars:
        return text or ""
    return text[:max_chars]


def generate_summary_prompt(title: str, content: str, max_length: int = 150) -> str:
    truncated_content = truncate_text(content, max_chars=5000)
    return (
        f"请用中文精炼总结以下文章，字数控制在 {max_length} 字以内，直击核心结论与关键数据：\n\n"
        f"标题：{title}\n\n"
        f"内容：\n{truncated_content}\n\n"
        "请直接输出摘要正文，不要输出任何前言或标题。"
    )


def _extract_json_object(raw_text: str) -> Optional[dict]:
    if not raw_text:
        return None
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.DOTALL).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except ValueError:
        pass
    match = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group())
            if isinstance(parsed, dict):
                return parsed
        except ValueError:
            pass
    return None


async def triage_article_structured(
    title: str,
    content: str,
    client: AsyncOpenAI,
    model: str,
    max_length: int = 150,
    interest_profile: str = "",
) -> tuple[Dict[str, Any], int, int]:
    """
    Single structured LLM call producing 5 high-signal fields:
    one_liner, summary, key_points (3-5 bullets), ai_tags (2-4 tags), ai_score (1.0-10.0).
    """
    truncated = truncate_text(content, max_chars=5500)
    profile_hint = (
        f"\n用户关注偏好：{interest_profile}\n请结合该偏好评估文章信息密度与相关性打分。"
        if interest_profile
        else "\n请根据文章原创深度、信息密度、时效价值与可执行洞察打分（软文/水文给低分，硬核深度/重大进展给高分）。"
    )
    prompt = (
        "你是顶级科技与商业情报编辑。请阅读以下文章并严格输出合法 JSON（不要 Markdown 代码块）：\n"
        "{\n"
        '  "one_liner": "35字以内的一句话核心结论",\n'
        f'  "summary": "{max_length}字以内的精炼中文摘要",\n'
        '  "key_points": ["要点1", "要点2", "要点3"],\n'
        '  "ai_tags": ["标签1", "标签2"],\n'
        '  "ai_score": 7.5\n'
        "}\n"
        f"{profile_hint}\n\n"
        f"标题：{title}\n"
        f"正文：\n{truncated}"
    )

    try:
        response = await client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": "你只输出严格合法的 UTF-8 JSON 对象。"},
                {"role": "user", "content": prompt},
            ],
            max_tokens=550,
            temperature=0.3,
            timeout=35,
        )
        raw = (response.choices[0].message.content or "").strip()
        usage = getattr(response, "usage", None)
        p_tok = int(getattr(usage, "prompt_tokens", 0) or 0)
        c_tok = int(getattr(usage, "completion_tokens", 0) or 0)

        parsed = _extract_json_object(raw)
        if parsed and parsed.get("summary"):
            score_raw = parsed.get("ai_score", 6.5)
            try:
                score = max(1.0, min(10.0, round(float(score_raw), 1)))
            except (ValueError, TypeError):
                score = 6.5
            key_points = [str(p).strip() for p in (parsed.get("key_points") or []) if str(p).strip()][:5]
            tags = [str(t).strip()[:24] for t in (parsed.get("ai_tags") or []) if str(t).strip()][:4]
            summary = str(parsed.get("summary", "")).strip()
            one_liner = str(parsed.get("one_liner") or summary[:40]).strip()[:280]
            return {
                "one_liner": one_liner,
                "summary": summary,
                "key_points": key_points,
                "ai_tags": tags,
                "ai_score": score,
            }, p_tok, c_tok

        # Fallback if model returned plain text summary
        return {
            "one_liner": raw[:45],
            "summary": raw[: max_length + 80],
            "key_points": [],
            "ai_tags": [],
            "ai_score": 6.5,
        }, p_tok, c_tok
    except RateLimitError as exc:
        raise APIRateLimitError("API 速率限制，请稍后重试") from exc
    except httpx.TimeoutException as exc:
        raise APITimeoutError("API 调用超时") from exc
    except APIError as exc:
        raise APIGenericError(f"API 调用失败: {exc}") from exc


async def summarize_article_async(
    title: str,
    content: str,
    db: AsyncSession,
    client: Optional[AsyncOpenAI] = None,
) -> Optional[str]:
    ai_settings = await get_ai_settings(db)
    if client is None:
        client, ai_settings = await get_async_ai_client_from_settings(db)
    if client is None:
        raise APIKeyMissingError("AI API Key 未配置")

    model = ai_settings.model or settings.AI_MODEL or "glm-4-flash"
    max_length = ai_settings.max_summary_length or settings.MAX_SUMMARY_LENGTH or 150
    triage, p_tok, c_tok = await triage_article_structured(
        title=title,
        content=content,
        client=client,
        model=model,
        max_length=max_length,
        interest_profile=ai_settings.interest_profile or "",
    )
    await record_usage(db, "summary", model, p_tok, c_tok)
    return triage["summary"]


async def _find_cached_artifact(db: AsyncSession, content_hash: Optional[str], exclude_id: int) -> Optional[Article]:
    if not content_hash:
        return None
    res = await db.execute(
        select(Article)
        .where(
            Article.content_hash == content_hash,
            Article.has_summary == True,
            Article.id != exclude_id,
        )
        .limit(1)
    )
    return res.scalar_one_or_none()


async def summarize_single_article(db: AsyncSession, article_id: int, force: bool = False) -> Optional[str]:
    result = await db.execute(select(Article).where(Article.id == article_id))
    article = result.scalar_one_or_none()
    if not article:
        return None
    if article.has_summary and not force:
        return article.summary

    # Zero-cost content-hash artifact reuse
    if not force:
        cached = await _find_cached_artifact(db, article.content_hash, article.id)
        if cached:
            article.one_liner = cached.one_liner
            article.summary = cached.summary
            article.key_points_json = cached.key_points_json
            article.ai_tags_json = cached.ai_tags_json
            article.ai_score = cached.ai_score
            article.has_summary = True
            await db.commit()
            return article.summary

    body_text = (article.content or article.description or "").strip()
    if len(body_text) < 20:
        logger.warning("文章内容太短，无法生成摘要: %s", article.id)
        return None

    client, ai_settings = await get_async_ai_client_from_settings(db)
    if not client:
        raise APIKeyMissingError("AI API Key 未配置，请先在设置中填写 API Key")

    model = ai_settings.model or settings.AI_MODEL or "glm-4-flash"
    max_length = ai_settings.max_summary_length or settings.MAX_SUMMARY_LENGTH or 150

    triage, p_tok, c_tok = await triage_article_structured(
        title=article.title,
        content=body_text,
        client=client,
        model=model,
        max_length=max_length,
        interest_profile=ai_settings.interest_profile or "",
    )

    article.one_liner = triage["one_liner"]
    article.summary = triage["summary"]
    article.key_points_json = json.dumps(triage["key_points"], ensure_ascii=False)
    article.ai_tags_json = json.dumps(triage["ai_tags"], ensure_ascii=False)
    article.ai_score = triage["ai_score"]
    article.has_summary = True
    await db.commit()
    await record_usage(db, "triage", model, p_tok, c_tok)
    return article.summary


async def summarize_articles_batch(
    articles: List[Article],
    db: AsyncSession,
    max_concurrent: int = 4,
) -> int:
    """
    Concurrency-safe batch AI triage.
    Performs network LLM calls concurrently without ever touching the shared AsyncSession
    inside worker coroutines, then writes all results in a single clean commit.
    """
    candidates = [
        a
        for a in articles
        if not a.has_summary and len((a.content or a.description or "").strip()) >= 30
    ]
    if not candidates:
        return 0

    client, ai_settings = await get_async_ai_client_from_settings(db)
    if client is None:
        logger.warning("无法批量生成摘要：AI API Key 未配置")
        return 0

    model = ai_settings.model or settings.AI_MODEL or "glm-4-flash"
    max_length = ai_settings.max_summary_length or settings.MAX_SUMMARY_LENGTH or 150
    profile = ai_settings.interest_profile or ""

    # Snapshot immutable plain fields before launching concurrent coroutines
    work_items = [
        (a.id, a.title, (a.content or a.description or "").strip())
        for a in candidates
    ]
    article_map = {a.id: a for a in candidates}
    semaphore = asyncio.Semaphore(max_concurrent)

    async def _worker(art_id: int, title: str, text: str):
        async with semaphore:
            try:
                triage, p_tok, c_tok = await triage_article_structured(
                    title=title,
                    content=text,
                    client=client,
                    model=model,
                    max_length=max_length,
                    interest_profile=profile,
                )
                return art_id, triage, p_tok, c_tok, None
            except Exception as exc:
                return art_id, None, 0, 0, exc

    outcomes = await asyncio.gather(*(_worker(*item) for item in work_items))

    success_count = 0
    total_p = 0
    total_c = 0
    for art_id, triage, p_tok, c_tok, err in outcomes:
        if err or not triage:
            logger.error("文章 %s 批量分诊失败: %s", art_id, err)
            continue
        art = article_map[art_id]
        art.one_liner = triage["one_liner"]
        art.summary = triage["summary"]
        art.key_points_json = json.dumps(triage["key_points"], ensure_ascii=False)
        art.ai_tags_json = json.dumps(triage["ai_tags"], ensure_ascii=False)
        art.ai_score = triage["ai_score"]
        art.has_summary = True
        success_count += 1
        total_p += p_tok
        total_c += c_tok

    await db.commit()
    if total_p + total_c > 0:
        await record_usage(db, "triage_batch", model, total_p, total_c)
    logger.info("批量结构化 AI 分诊完成: %s/%s", success_count, len(candidates))
    return success_count


async def generate_test_summary(db: AsyncSession) -> tuple[bool, str]:
    test_title = "人工智能技术的最新发展趋势"
    test_content = "人工智能技术在过去一年取得了显著进展，推理模型与多模态智能体正在重塑信息阅读与软件工程。"
    try:
        summary = await summarize_article_async(test_title, test_content, db)
        if summary:
            return True, summary
        return False, "生成失败：返回空结果"
    except AISummaryError as e:
        return False, str(e)


# ============ SSE Streaming Endpoints (Web + WeChat Mini Program Chunked Compatible) ============

def _sse_event(event_type: str, payload: Dict[str, Any]) -> str:
    return f"event: {event_type}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def stream_article_summary(article_id: int) -> AsyncIterator[str]:
    """Stream a structured summary with zero-latency first-token feedback and persist to DB."""
    async with AsyncSessionLocal() as db:
        article = await db.get(Article, article_id)
        if not article:
            yield _sse_event("error", {"message": "文章不存在"})
            return

        client, ai_settings = await get_async_ai_client_from_settings(db)
        if not client:
            yield _sse_event("error", {"message": "请先在设置中心配置 AI API Key"})
            return

        model = ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        max_len = ai_settings.max_summary_length or settings.MAX_SUMMARY_LENGTH or 150
        body = (article.content or article.description or "").strip()
        if len(body) < 20:
            yield _sse_event("error", {"message": "文章内容过短，请先点击「抓取全文」"})
            return

        prompt = generate_summary_prompt(article.title, body, max_length=max_len)
        chunks: List[str] = []
        try:
            yield _sse_event("meta", {"model": model, "article_id": article_id})
            stream = await client.chat.completions.create(
                model=model,
                messages=[{"role": "user", "content": prompt}],
                max_tokens=400,
                temperature=0.4,
                stream=True,
                timeout=40,
            )
            async for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    chunks.append(delta)
                    yield _sse_event("delta", {"text": delta})

            full_summary = "".join(chunks).strip()
            if full_summary:
                article.summary = full_summary
                article.one_liner = article.one_liner or full_summary[:45]
                article.has_summary = True
                await db.commit()
            yield _sse_event("done", {"summary": full_summary})
        except Exception as exc:
            logger.error("Streaming summary failed for article %s: %s", article_id, exc)
            yield _sse_event("error", {"message": f"流式摘要失败: {exc}"})


async def stream_bilingual_translation(
    article_id: int,
    target_language: str = "zh-CN",
) -> AsyncIterator[str]:
    """
    Paragraph-by-paragraph immersive bilingual translation streamed via SSE.
    Returns cached blocks instantly if already translated.
    """
    async with AsyncSessionLocal() as db:
        article = await db.get(Article, article_id)
        if not article:
            yield _sse_event("error", {"message": "文章不存在"})
            return

        if article.bilingual_blocks_json:
            try:
                cached_blocks = json.loads(article.bilingual_blocks_json)
                if isinstance(cached_blocks, list) and cached_blocks:
                    yield _sse_event("meta", {"cached": True, "total": len(cached_blocks)})
                    for idx, blk in enumerate(cached_blocks):
                        yield _sse_event("block", {"index": idx, **blk})
                    yield _sse_event("done", {"total": len(cached_blocks), "cached": True})
                    return
            except ValueError:
                pass

        paragraphs = split_paragraphs_for_bilingual(article.content_html, article.content or article.description)
        if not paragraphs:
            yield _sse_event("error", {"message": "无可翻译段落，请先抓取全文"})
            return

        client, ai_settings = await get_async_ai_client_from_settings(db)
        if not client:
            yield _sse_event("error", {"message": "请先配置 AI API Key 后启用沉浸式双语对照"})
            return

        model = ai_settings.smart_model or ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        lang_label = "简体中文" if target_language.startswith("zh") else target_language
        yield _sse_event("meta", {"cached": False, "model": model, "total": len(paragraphs)})

        translated_blocks: List[Dict[str, str]] = []
        batch_size = 5
        try:
            for start in range(0, len(paragraphs), batch_size):
                batch = paragraphs[start : start + batch_size]
                numbered = "\n\n".join(f"[{i}] {p}" for i, p in enumerate(batch))
                prompt = (
                    f"将以下编号段落逐段翻译为自然、专业、信达雅的{lang_label}。"
                    "严格输出 JSON 对象：{\"translations\": [\"第0段译文\", \"第1段译文\", ...]}，"
                    "数组长度必须与输入段落数完全一致，不要输出任何额外文字。\n\n"
                    f"{numbered}"
                )
                resp = await client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": "你是顶级科技媒体双语编辑，只输出合法 JSON。"},
                        {"role": "user", "content": prompt},
                    ],
                    temperature=0.2,
                    max_tokens=2000,
                    timeout=45,
                )
                raw = (resp.choices[0].message.content or "").strip()
                parsed = _extract_json_object(raw) or {}
                translations = parsed.get("translations") or []

                for offset, orig in enumerate(batch):
                    tr = str(translations[offset]).strip() if offset < len(translations) else orig
                    blk = {"original": orig, "translated": tr}
                    translated_blocks.append(blk)
                    yield _sse_event("block", {"index": start + offset, **blk})

            article.bilingual_blocks_json = json.dumps(translated_blocks, ensure_ascii=False)
            await db.commit()
            yield _sse_event("done", {"total": len(translated_blocks), "cached": False})
        except Exception as exc:
            logger.error("Bilingual translation failed for article %s: %s", article_id, exc)
            yield _sse_event("error", {"message": f"双语翻译失败: {exc}"})


async def stream_article_chat(
    article_id: int,
    question: str,
    history: Optional[List[Dict[str, str]]] = None,
) -> AsyncIterator[str]:
    """Stream AI Copilot Q&A grounded in a single article's full content."""
    async with AsyncSessionLocal() as db:
        article = await db.get(Article, article_id)
        if not article:
            yield _sse_event("error", {"message": "文章不存在"})
            return

        client, ai_settings = await get_async_ai_client_from_settings(db)
        if not client:
            yield _sse_event("error", {"message": "请先配置 AI API Key"})
            return

        model = ai_settings.smart_model or ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        context = truncate_text(article.content or article.description or "", 7000)

        messages: List[Dict[str, str]] = [
            {
                "role": "system",
                "content": (
                    "你是 Briefly 的 AI 阅读副驾驶。请严格基于以下文章内容回答用户问题，"
                    "观点清晰、结构分明；如果文章未提及某事实，请坦诚说明。\n\n"
                    f"【文章标题】{article.title}\n【文章正文】\n{context}"
                ),
            }
        ]
        for msg in (history or [])[-6:]:
            role = msg.get("role")
            content = (msg.get("content") or "").strip()
            if role in {"user", "assistant"} and content:
                messages.append({"role": role, "content": content})
        messages.append({"role": "user", "content": question})

        try:
            yield _sse_event("meta", {"model": model, "article_id": article_id})
            stream = await client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=0.4,
                max_tokens=1200,
                stream=True,
                timeout=45,
            )
            full_chunks: List[str] = []
            async for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    full_chunks.append(delta)
                    yield _sse_event("delta", {"text": delta})
            yield _sse_event("done", {"answer": "".join(full_chunks)})
        except Exception as exc:
            logger.error("Article chat failed: %s", exc)
            yield _sse_event("error", {"message": f"AI 对话失败: {exc}"})


async def stream_library_rag_chat(
    question: str,
    days: int = 14,
    history: Optional[List[Dict[str, str]]] = None,
) -> AsyncIterator[str]:
    """Ask Your Feed: Cross-article RAG Q&A retrieving relevant subscribed articles with citations."""
    from datetime import datetime, timedelta, timezone

    async with AsyncSessionLocal() as db:
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        res = await db.execute(
            select(Article)
            .where(Article.published_at >= cutoff, Article.is_muted == False)
            .order_by(Article.published_at.desc())
            .limit(300)
        )
        pool = list(res.scalars().all())
        ranked = clustering_service.semantic_rank_articles(question, pool, top_k=6)
        if not ranked:
            ranked = [(a, 0.0) for a in pool[:6]]

        citations = [
            {"id": art.id, "title": art.title, "link": art.link, "score": sim}
            for art, sim in ranked
        ]
        yield _sse_event("citations", {"articles": citations})

        client, ai_settings = await get_async_ai_client_from_settings(db)
        if not client:
            # Graceful local search fallback when AI API key isn't configured yet
            fallback_lines = ["当前未配置 AI API Key，为你直接检索到以下最相关的订阅文章：\n"]
            for idx, (art, _) in enumerate(ranked, 1):
                fallback_lines.append(f"{idx}. **[#{art.id}] {art.title}** — {(art.one_liner or art.description or '')[:120]}")
            text = "\n".join(fallback_lines)
            yield _sse_event("delta", {"text": text})
            yield _sse_event("done", {"answer": text, "citations": citations})
            return

        model = ai_settings.smart_model or ai_settings.model or settings.AI_MODEL or "glm-4-flash"
        ctx_blocks = []
        for art, _ in ranked:
            snippet = truncate_text(art.summary or art.content or art.description or "", 900)
            ctx_blocks.append(f"[文章#{art.id}] 标题：{art.title}\n摘要/正文：{snippet}")
        context_str = "\n\n---\n\n".join(ctx_blocks)

        messages: List[Dict[str, str]] = [
            {
                "role": "system",
                "content": (
                    "你是 Briefly 的个人情报库 RAG 助手。请综合以下来自用户订阅源的最新文章回答问题，"
                    "并在关键结论后标注引用来源，如 `[文章#12]`。\n\n"
                    f"{context_str}"
                ),
            }
        ]
        for msg in (history or [])[-4:]:
            if msg.get("role") in {"user", "assistant"} and msg.get("content"):
                messages.append({"role": msg["role"], "content": msg["content"]})
        messages.append({"role": "user", "content": question})

        try:
            yield _sse_event("meta", {"model": model})
            stream = await client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=0.35,
                max_tokens=1500,
                stream=True,
                timeout=50,
            )
            chunks: List[str] = []
            async for chunk in stream:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    chunks.append(delta)
                    yield _sse_event("delta", {"text": delta})
            yield _sse_event("done", {"answer": "".join(chunks), "citations": citations})
        except Exception as exc:
            logger.error("Library RAG chat failed: %s", exc)
            yield _sse_event("error", {"message": f"全库问答失败: {exc}"})


def summarize_article(title: str, content: str) -> Optional[str]:
    """Legacy synchronous wrapper."""
    async def _run():
        async with AsyncSessionLocal() as db:
            return await summarize_article_async(title, content, db)

    try:
        return asyncio.run(_run())
    except RuntimeError as exc:
        raise RuntimeError(
            "不能在异步上下文中调用同步函数 summarize_article，请使用 await summarize_article_async(...)"
        ) from exc
