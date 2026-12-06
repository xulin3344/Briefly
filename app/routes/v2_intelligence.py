"""
v2 Intelligence, Story Clusters, SSE Streaming Copilot, Bilingual Translation,
Daily Podcast Briefings, Web Clipper, and Readwise-Grade Highlights API.
"""

import json
from datetime import datetime, timezone
from typing import Dict, List, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.core.serializers import serialize_article, serialize_briefing, serialize_highlight
from app.core.url_safety import UnsafeURLError, validate_external_url
from app.models import (
    Article,
    DailyBriefing,
    Highlight,
    RSSSource,
    StoryCluster,
    User,
    WebhookConfig,
    get_db,
)
from app.services import (
    ai_service,
    briefing_service,
    clustering_service,
    rss_service,
    webhook_service,
)

router = APIRouter(prefix="/api/v2", tags=["v2 AI 情报引擎与阅读工作台"])


class ChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    history: Optional[List[Dict[str, str]]] = None
    days: int = Field(14, ge=1, le=90)


class BilingualRequest(BaseModel):
    target_language: str = "auto"
    force: bool = False


class ClipUrlRequest(BaseModel):
    url: str = Field(..., min_length=8, max_length=2048)
    title: Optional[str] = None
    auto_summarize: bool = True


class HighlightCreate(BaseModel):
    article_id: int
    quote: str = Field(..., min_length=1, max_length=5000)
    note: Optional[str] = Field(None, max_length=5000)
    color: str = Field("amber", pattern="^(amber|teal|rose|sky)$")
    location: Optional[str] = None


class HighlightUpdate(BaseModel):
    note: Optional[str] = Field(None, max_length=5000)
    color: Optional[str] = Field(None, pattern="^(amber|teal|rose|sky)$")


class BriefingGenerateRequest(BaseModel):
    edition: str = Field("morning", pattern="^(morning|evening|custom)$")
    hours: int = Field(36, ge=6, le=168)
    generate_audio: bool = True


# ============ Story Clusters (Semantic Event Deduplication) ============

@router.get("/clusters")
async def list_story_clusters(
    limit: int = Query(20, ge=1, le=100),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(StoryCluster).order_by(StoryCluster.last_published_at.desc()).limit(limit)
    )
    clusters = list(res.scalars().all())
    if not clusters:
        return {"clusters": [], "total": 0}

    cluster_ids = [c.id for c in clusters]
    art_res = await db.execute(
        select(Article, RSSSource.name, RSSSource.favicon_url)
        .join(RSSSource, Article.source_id == RSSSource.id)
        .where(Article.cluster_id.in_(cluster_ids))
        .order_by(Article.ai_score.desc().nullslast(), Article.published_at.desc())
    )

    by_cluster: Dict[int, list] = {}
    for art, sname, sfav in art_res.all():
        by_cluster.setdefault(art.cluster_id, []).append(
            serialize_article(art, include_full_content=False, source_name=sname, source_favicon=sfav)
        )

    payload = []
    for c in clusters:
        members = by_cluster.get(c.id, [])
        if not members:
            continue
        payload.append(
            {
                "id": c.id,
                "title": c.title,
                "summary": c.summary,
                "primary_article_id": c.primary_article_id,
                "article_count": len(members),
                "avg_score": c.avg_score,
                "tags": json.loads(c.tags_json or "[]"),
                "first_published_at": c.first_published_at.isoformat() if c.first_published_at else None,
                "last_published_at": c.last_published_at.isoformat() if c.last_published_at else None,
                "articles": members,
            }
        )

    return {"clusters": payload, "total": len(payload)}


@router.post("/clusters/rebuild")
async def rebuild_clusters(
    hours: int = Query(72, ge=12, le=336),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stats = await clustering_service.cluster_recent_articles(db, hours=hours)
    return {"success": True, **stats}


# ============ SSE Streaming AI Copilot & Bilingual Side-by-Side ============

_SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.post("/articles/{article_id}/summarize/stream")
async def stream_summary(article_id: int, _user: User = Depends(get_current_user)):
    return StreamingResponse(
        ai_service.stream_article_summary(article_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post("/articles/{article_id}/translate/stream")
async def stream_bilingual(
    article_id: int,
    payload: BilingualRequest = BilingualRequest(),
    _user: User = Depends(get_current_user),
):
    return StreamingResponse(
        ai_service.stream_bilingual_translation(
            article_id,
            target_language=payload.target_language,
            force=payload.force,
        ),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post("/articles/{article_id}/chat/stream")
async def stream_article_qa(
    article_id: int,
    payload: ChatRequest,
    _user: User = Depends(get_current_user),
):
    return StreamingResponse(
        ai_service.stream_article_chat(article_id, payload.question, payload.history),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post("/ai/ask/stream")
async def stream_library_rag(
    payload: ChatRequest,
    _user: User = Depends(get_current_user),
):
    return StreamingResponse(
        ai_service.stream_library_rag_chat(payload.question, days=payload.days, history=payload.history),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


# ============ Web Clipper (Read-It-Later for Web / WeChat / Mobile Share) ============

@router.post("/clip", status_code=201)
async def clip_web_article(
    payload: ClipUrlRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Clip any external URL (WeChat article, blog post, docs) into Briefly with full-text extraction."""
    try:
        safe_url = validate_external_url(payload.url)
    except UnsafeURLError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    clip_source_url = "https://briefly.local/clips"
    res = await db.execute(select(RSSSource).where(RSSSource.url == clip_source_url))
    clip_source = res.scalar_one_or_none()
    if clip_source is None:
        clip_source = RSSSource(
            owner_id=user.id,
            name="网页剪藏 · 稍后阅读",
            url=clip_source_url,
            folder="稍后阅读",
            description="通过 Web、微信小程序或移动 App 分享菜单一键剪藏的网页正文",
            enabled=False,  # Not polled by RSS fetcher
        )
        db.add(clip_source)
        await db.commit()
        await db.refresh(clip_source)

    try:
        extracted = await rss_service.extract_article_fulltext(safe_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"网页正文抽取失败: {exc}") from exc

    title = (payload.title or extracted.get("title") or urlparse(safe_url).netloc).strip()[:500]
    article = Article(
        source_id=clip_source.id,
        guid=safe_url,
        title=title,
        link=safe_url,
        description=(extracted.get("content") or "")[:360],
        content=extracted.get("content") or "",
        content_html=extracted.get("content_html") or "",
        content_markdown=extracted.get("content_markdown") or "",
        fulltext_extracted=True,
        cover_image=extracted.get("cover_image"),
        author=extracted.get("author"),
        published_at=datetime.now(timezone.utc),
        reading_time_minutes=extracted.get("reading_time_minutes") or 1,
        language=extracted.get("language") or "zh",
        is_favorite=True,
    )
    db.add(article)
    await db.commit()
    await db.refresh(article)

    if payload.auto_summarize:
        try:
            await ai_service.summarize_single_article(db, article.id)
            await db.refresh(article)
        except Exception:
            pass

    return serialize_article(article, include_full_content=True, source_name=clip_source.name)


# ============ Highlights & PKM Markdown Export ============

@router.get("/highlights")
async def list_highlights(
    article_id: Optional[int] = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    query = (
        select(Highlight, Article.title, Article.link)
        .join(Article, Highlight.article_id == Article.id)
        .where(Highlight.user_id == user.id)
        .order_by(Highlight.created_at.desc())
    )
    if article_id is not None:
        query = query.where(Highlight.article_id == article_id)

    res = await db.execute(query)
    items = [serialize_highlight(h, title, link) for h, title, link in res.all()]
    return {"highlights": items, "total": len(items)}


@router.post("/highlights", status_code=201)
async def create_highlight(
    payload: HighlightCreate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    art = await db.get(Article, payload.article_id)
    if not art:
        raise HTTPException(status_code=404, detail="文章不存在")

    h = Highlight(
        user_id=user.id,
        article_id=payload.article_id,
        quote=payload.quote.strip(),
        note=payload.note.strip() if payload.note else None,
        color=payload.color,
        location=payload.location,
    )
    db.add(h)
    await db.commit()
    await db.refresh(h)
    return serialize_highlight(h, art.title, art.link)


@router.put("/highlights/{highlight_id}")
async def update_highlight(
    highlight_id: int,
    payload: HighlightUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    h = await db.get(Highlight, highlight_id)
    if not h or h.user_id != user.id:
        raise HTTPException(status_code=404, detail="高亮批注不存在")
    if payload.note is not None:
        h.note = payload.note.strip() or None
    if payload.color is not None:
        h.color = payload.color
    await db.commit()
    await db.refresh(h)
    art = await db.get(Article, h.article_id)
    return serialize_highlight(h, art.title if art else None, art.link if art else None)


@router.delete("/highlights/{highlight_id}", status_code=204)
async def delete_highlight(
    highlight_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    h = await db.get(Highlight, highlight_id)
    if not h or h.user_id != user.id:
        raise HTTPException(status_code=404, detail="高亮批注不存在")
    await db.delete(h)
    await db.commit()
    return None


@router.get("/highlights/export", response_class=PlainTextResponse)
async def export_highlights_markdown(
    article_id: Optional[int] = Query(None),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Export highlights & notes as Obsidian/Notion-ready Markdown with YAML frontmatter."""
    query = (
        select(Highlight, Article)
        .join(Article, Highlight.article_id == Article.id)
        .where(Highlight.user_id == user.id)
        .order_by(Article.id.desc(), Highlight.created_at.asc())
    )
    if article_id is not None:
        query = query.where(Highlight.article_id == article_id)

    rows = list((await db.execute(query)).all())
    lines = [
        "---",
        "source: Briefly v2.0",
        f"exported_at: {datetime.now(timezone.utc).isoformat()}",
        f"highlight_count: {len(rows)}",
        "tags: [briefly, reading-notes]",
        "---",
        "",
        "# Briefly 阅读划线与批注",
        "",
    ]

    grouped: Dict[int, tuple[Article, List[Highlight]]] = {}
    for h, art in rows:
        grouped.setdefault(art.id, (art, []))[1].append(h)

    for art, hs in grouped.values():
        lines.append(f"## [{art.title}]({art.link})")
        if art.one_liner or art.summary:
            lines.append(f"\n**AI 摘要**：{art.summary or art.one_liner}\n")
        for h in hs:
            lines.append(f"> {h.quote}")
            if h.note:
                lines.append(f"- 笔记：{h.note}")
            lines.append("")

    return PlainTextResponse(
        content="\n".join(lines),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="briefly-highlights.md"'},
    )


# ============ Daily Intelligence Briefings & Commute Audio Podcasts ============

@router.get("/briefings")
async def list_briefings(
    limit: int = Query(14, ge=1, le=50),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(DailyBriefing).order_by(DailyBriefing.created_at.desc()).limit(limit)
    )
    items = [serialize_briefing(b) for b in res.scalars().all()]
    return {"briefings": items, "total": len(items)}


@router.post("/briefings/generate", status_code=201)
async def create_daily_briefing(
    payload: BriefingGenerateRequest = BriefingGenerateRequest(),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    briefing = await briefing_service.generate_daily_briefing(
        db=db,
        user_id=user.id,
        edition=payload.edition,
        hours=payload.hours,
        generate_audio=payload.generate_audio,
    )
    return serialize_briefing(briefing)


@router.get("/briefings/{briefing_id}")
async def get_briefing(
    briefing_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    b = await db.get(DailyBriefing, briefing_id)
    if not b:
        raise HTTPException(status_code=404, detail="晨报不存在")
    return serialize_briefing(b)


@router.post("/briefings/{briefing_id}/push")
async def push_briefing(
    briefing_id: int,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    b = await db.get(DailyBriefing, briefing_id)
    if not b:
        raise HTTPException(status_code=404, detail="晨报不存在")
    res = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
    cfg = res.scalar_one_or_none()
    if not cfg:
        raise HTTPException(status_code=400, detail="请先配置 Webhook")
    return await webhook_service.push_briefing_to_webhook(db, cfg, b)
