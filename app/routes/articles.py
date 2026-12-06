"""
Upgraded Articles Router (v1 backward-compatible + v2 rich full-text, scoring, clustering, and state sync).
Fixes:
- Returns FULL sanitized HTML/text/Markdown on GET /api/articles/{id}
- Favorites are NEVER hidden by 3-day cutoff
- /api/articles/keywords uses OR across keywords instead of broken AND
- Excludes muted articles by default, supports sort=latest|score, min_score, folder, tag, unread/mark-all-read
"""

from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.core.logging import get_logger
from app.core.serializers import serialize_article
from app.models import (
    Article,
    Highlight,
    KeywordConfig,
    RSSSource,
    StoryCluster,
    User,
    UserArticleState,
    WebhookConfig,
    get_db,
)
from app.services import ai_service, rss_service, webhook_service

logger = get_logger(__name__)
router = APIRouter(prefix="/api/articles", tags=["文章管理"])


class ArticleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    id: int
    source_id: int
    source_name: Optional[str] = None
    source_favicon: Optional[str] = None
    cluster_id: Optional[int] = None
    cluster_size: int = 1
    guid: str
    title: str
    link: str
    description: Optional[str] = None
    content_preview: Optional[str] = None
    content: Optional[str] = None
    content_html: Optional[str] = None
    content_markdown: Optional[str] = None
    cover_image: Optional[str] = None
    author: Optional[str] = None
    published_at: Optional[str] = None
    reading_time_minutes: int = 1
    language: str = "zh"
    fulltext_extracted: bool = False
    enclosure_url: Optional[str] = None
    enclosure_type: Optional[str] = None
    is_filtered: bool = False
    is_muted: bool = False
    is_ai_filtered: bool = False
    matched_rules: List[str] = []
    has_summary: bool = False
    one_liner: Optional[str] = None
    summary: Optional[str] = None
    key_points: List[str] = []
    ai_tags: List[str] = []
    ai_score: Optional[float] = None
    bilingual_blocks: Optional[List[dict]] = None
    bilingual_meta: Optional[dict] = None
    is_read: bool = False
    is_favorite: bool = False
    fetched_at: Optional[str] = None
    created_at: Optional[str] = None


class ArticleListResponse(BaseModel):
    articles: List[ArticleResponse]
    total: int
    page: int
    page_size: int


class MarkAllReadRequest(BaseModel):
    source_id: Optional[int] = None
    folder: Optional[str] = None


async def _mirror_user_state(
    db: AsyncSession,
    user_id: int,
    article: Article,
    read_progress: Optional[float] = None,
) -> None:
    res = await db.execute(
        select(UserArticleState).where(
            UserArticleState.user_id == user_id,
            UserArticleState.article_id == article.id,
        )
    )
    state = res.scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if state is None:
        state = UserArticleState(
            user_id=user_id,
            article_id=article.id,
            is_read=bool(article.is_read),
            is_favorite=bool(article.is_favorite),
            read_progress=read_progress or (1.0 if article.is_read else 0.0),
            read_at=now if article.is_read else None,
            starred_at=now if article.is_favorite else None,
            updated_at=now,
        )
        db.add(state)
    else:
        state.is_read = bool(article.is_read)
        state.is_favorite = bool(article.is_favorite)
        if read_progress is not None:
            state.read_progress = max(0.0, min(1.0, read_progress))
        if article.is_read and not state.read_at:
            state.read_at = now
        if article.is_favorite and not state.starred_at:
            state.starred_at = now
        state.updated_at = now


async def _hydrate_articles(
    db: AsyncSession,
    articles: List[Article],
    include_full_content: bool = False,
) -> List[ArticleResponse]:
    if not articles:
        return []

    source_ids = {a.source_id for a in articles}
    src_res = await db.execute(select(RSSSource).where(RSSSource.id.in_(source_ids)))
    source_map = {s.id: s for s in src_res.scalars().all()}

    cluster_ids = {a.cluster_id for a in articles if a.cluster_id}
    cluster_sizes: Dict[int, int] = {}
    if cluster_ids:
        c_res = await db.execute(select(StoryCluster).where(StoryCluster.id.in_(cluster_ids)))
        cluster_sizes = {c.id: c.article_count for c in c_res.scalars().all()}

    output = []
    for a in articles:
        src = source_map.get(a.source_id)
        output.append(
            ArticleResponse(
                **serialize_article(
                    a,
                    include_full_content=include_full_content,
                    source_name=src.name if src else None,
                    source_favicon=src.favicon_url if src else None,
                    cluster_size=cluster_sizes.get(a.cluster_id, 1) if a.cluster_id else 1,
                )
            )
        )
    return output


@router.get("", response_model=ArticleListResponse)
async def list_articles(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    source_id: Optional[int] = Query(None),
    folder: Optional[str] = Query(None),
    filtered: Optional[bool] = Query(None),
    include_muted: bool = Query(False),
    has_summary: Optional[bool] = Query(None),
    is_read: Optional[bool] = Query(None),
    is_favorite: Optional[bool] = Query(None),
    min_score: Optional[float] = Query(None, ge=0, le=10),
    tag: Optional[str] = Query(None),
    keyword: Optional[str] = Query(None),
    days: Optional[int] = Query(None, ge=1, le=365),
    sort: str = Query("latest", pattern="^(latest|score)$"),
    db: AsyncSession = Depends(get_db),
):
    conditions = []

    if days is not None:
        cutoff_date = datetime.now(timezone.utc) - timedelta(days=days)
        conditions.append(or_(Article.published_at >= cutoff_date, Article.published_at.is_(None)))

    if not include_muted:
        conditions.append(Article.is_muted == False)
    if source_id is not None:
        conditions.append(Article.source_id == source_id)
    if folder:
        subq = select(RSSSource.id).where(RSSSource.folder == folder)
        conditions.append(Article.source_id.in_(subq))
    if filtered is not None:
        conditions.append(Article.is_filtered == filtered)
    if has_summary is not None:
        conditions.append(Article.has_summary == has_summary)
    if is_read is not None:
        conditions.append(Article.is_read == is_read)
    if is_favorite is not None:
        conditions.append(Article.is_favorite == is_favorite)
    if min_score is not None:
        conditions.append(Article.ai_score >= min_score)
    if tag:
        conditions.append(Article.ai_tags_json.ilike(f"%{tag}%"))
    if keyword:
        pattern = f"%{keyword.strip()}%"
        conditions.append(
            or_(
                Article.title.ilike(pattern),
                Article.description.ilike(pattern),
                Article.summary.ilike(pattern),
                Article.one_liner.ilike(pattern),
            )
        )

    where_clause = and_(*conditions) if conditions else None

    count_query = select(func.count(Article.id))
    if where_clause is not None:
        count_query = count_query.where(where_clause)
    total = (await db.execute(count_query)).scalar() or 0

    query = select(Article)
    if where_clause is not None:
        query = query.where(where_clause)
    if sort == "score":
        query = query.order_by(Article.ai_score.desc().nullslast(), Article.published_at.desc())
    else:
        query = query.order_by(Article.published_at.desc(), Article.id.desc())

    query = query.offset((page - 1) * page_size).limit(page_size)
    articles = list((await db.execute(query)).scalars().all())
    hydrated = await _hydrate_articles(db, articles, include_full_content=False)

    return {
        "articles": hydrated,
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/favorites", response_model=List[ArticleResponse])
async def get_favorites(
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    """Favorites are NEVER truncated by a 3-day cutoff."""
    query = (
        select(Article)
        .where(Article.is_favorite == True)
        .order_by(Article.published_at.desc(), Article.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    articles = list((await db.execute(query)).scalars().all())
    return await _hydrate_articles(db, articles, include_full_content=False)


@router.get("/filtered", response_model=List[ArticleResponse])
async def get_filtered_articles(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    query = (
        select(Article)
        .where(Article.is_filtered == True, Article.is_muted == False)
        .order_by(Article.published_at.desc(), Article.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    articles = list((await db.execute(query)).scalars().all())
    return await _hydrate_articles(db, articles, include_full_content=False)


@router.get("/keywords", response_model=List[ArticleResponse])
async def get_keyword_matched_articles(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    """Fixed OR semantics across enabled watch keywords (was broken AND in v1)."""
    res = await db.execute(
        select(KeywordConfig).where(KeywordConfig.enabled == True, KeywordConfig.mode != "mute")
    )
    keywords = list(res.scalars().all())
    if not keywords:
        return []

    kw_clauses = []
    for kw in keywords:
        pat = f"%{kw.keyword}%"
        kw_clauses.append(
            or_(
                Article.title.ilike(pat),
                Article.description.ilike(pat),
                Article.content.ilike(pat),
            )
        )

    query = (
        select(Article)
        .where(Article.is_muted == False, or_(*kw_clauses))
        .order_by(Article.published_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    articles = list((await db.execute(query)).scalars().all())
    return await _hydrate_articles(db, articles, include_full_content=False)


@router.get("/statistics")
async def get_statistics(db: AsyncSession = Depends(get_db)):
    article_stats = await db.execute(
        select(
            func.count(Article.id).label("total"),
            func.sum(case((and_(Article.is_read == False, Article.is_muted == False), 1), else_=0)).label("unread"),
            func.sum(case((Article.is_filtered == True, 1), else_=0)).label("filtered"),
            func.sum(case((Article.is_muted == True, 1), else_=0)).label("muted"),
            func.sum(case((Article.has_summary == True, 1), else_=0)).label("with_summary"),
            func.sum(case((Article.is_favorite == True, 1), else_=0)).label("favorites"),
            func.sum(case((Article.ai_score >= 7.5, 1), else_=0)).label("high_value"),
        )
    )
    stats_row = article_stats.one()

    source_stats = await db.execute(
        select(
            func.count(RSSSource.id).label("total"),
            func.sum(case((RSSSource.enabled == True, 1), else_=0)).label("enabled"),
        )
    )
    source_row = source_stats.one()

    cluster_count = (await db.execute(select(func.count(StoryCluster.id)))).scalar() or 0
    highlight_count = (await db.execute(select(func.count(Highlight.id)))).scalar() or 0

    return {
        "total_articles": int(stats_row.total or 0),
        "unread_articles": int(stats_row.unread or 0),
        "filtered_articles": int(stats_row.filtered or 0),
        "muted_articles": int(stats_row.muted or 0),
        "articles_with_summary": int(stats_row.with_summary or 0),
        "favorite_articles": int(stats_row.favorites or 0),
        "high_value_articles": int(stats_row.high_value or 0),
        "story_clusters": int(cluster_count),
        "highlights_count": int(highlight_count),
        "total_sources": int(source_row.total or 0),
        "enabled_sources": int(source_row.enabled or 0),
    }


@router.post("/mark-all-read")
async def mark_all_as_read(
    payload: MarkAllReadRequest = MarkAllReadRequest(),
    db: AsyncSession = Depends(get_db),
):
    stmt = update(Article).where(Article.is_read == False)
    if payload.source_id is not None:
        stmt = stmt.where(Article.source_id == payload.source_id)
    if payload.folder:
        subq = select(RSSSource.id).where(RSSSource.folder == payload.folder)
        stmt = stmt.where(Article.source_id.in_(subq))
    res = await db.execute(stmt.values(is_read=True))
    await db.commit()
    return {"success": True, "updated_count": res.rowcount or 0}


@router.get("/{article_id}", response_model=ArticleResponse)
async def get_article(article_id: int, db: AsyncSession = Depends(get_db)):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")
    hydrated = await _hydrate_articles(db, [article], include_full_content=True)
    return hydrated[0]


@router.post("/{article_id}/extract-fulltext", response_model=ArticleResponse)
async def extract_fulltext_for_article(article_id: int, db: AsyncSession = Depends(get_db)):
    """
    Fetch and sanitize complete article body via Trafilatura for truncated RSS entries.
    Never overwrites existing RSS content if the target site returns an anti-bot/WAF challenge
    or shorter snippet than the RSS feed already provides.
    """
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")
    if not article.link:
        raise HTTPException(status_code=400, detail="文章缺少原文链接")

    existing_len = len((article.content or "").strip())

    try:
        extracted = await rss_service.extract_article_fulltext(article.link)
    except rss_service.FulltextBlockedError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"全文提取失败: {exc}") from exc

    extracted_text = (extracted.get("content") or "").strip()
    if existing_len >= 400 and len(extracted_text) < int(existing_len * 0.65):
        raise HTTPException(
            status_code=422,
            detail="原 RSS 已包含更完整的正文内容，已自动保留原正文避免降级覆盖。",
        )

    if extracted.get("content_html"):
        article.content_html = extracted["content_html"]
    if extracted_text:
        article.content = extracted_text
    if extracted.get("content_markdown"):
        article.content_markdown = extracted["content_markdown"]
    if extracted.get("cover_image") and not article.cover_image:
        article.cover_image = extracted["cover_image"]
    article.reading_time_minutes = extracted.get("reading_time_minutes") or article.reading_time_minutes
    article.fulltext_extracted = True
    await db.commit()
    await db.refresh(article)

    hydrated = await _hydrate_articles(db, [article], include_full_content=True)
    return hydrated[0]


@router.put("/{article_id}/read", response_model=ArticleResponse)
async def mark_as_read(
    article_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")
    article.is_read = True
    await _mirror_user_state(db, user.id, article)
    await db.commit()
    await db.refresh(article)
    return (await _hydrate_articles(db, [article], include_full_content=False))[0]


@router.put("/{article_id}/unread", response_model=ArticleResponse)
async def mark_as_unread(
    article_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")
    article.is_read = False
    await _mirror_user_state(db, user.id, article, read_progress=0.0)
    await db.commit()
    await db.refresh(article)
    return (await _hydrate_articles(db, [article], include_full_content=False))[0]


@router.put("/{article_id}/favorite", response_model=ArticleResponse)
async def toggle_favorite(
    article_id: int,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")
    article.is_favorite = not article.is_favorite
    await _mirror_user_state(db, user.id, article)
    await db.commit()
    await db.refresh(article)
    return (await _hydrate_articles(db, [article], include_full_content=False))[0]


@router.post("/{article_id}/summarize")
async def generate_summary(
    article_id: int,
    force: bool = Query(False),
    db: AsyncSession = Depends(get_db),
):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")

    if article.has_summary and not force:
        hydrated = (await _hydrate_articles(db, [article], include_full_content=False))[0]
        return {
            "success": True,
            "message": "文章已有摘要",
            "summary": article.summary,
            "one_liner": article.one_liner,
            "key_points": hydrated.key_points,
            "ai_tags": hydrated.ai_tags,
            "ai_score": article.ai_score,
        }

    try:
        summary = await ai_service.summarize_single_article(db, article_id, force=force)
        if summary:
            await db.refresh(article)
            hydrated = (await _hydrate_articles(db, [article], include_full_content=False))[0]
            return {
                "success": True,
                "summary": summary,
                "one_liner": article.one_liner,
                "key_points": hydrated.key_points,
                "ai_tags": hydrated.ai_tags,
                "ai_score": article.ai_score,
            }
        raise HTTPException(status_code=400, detail="文章正文过短，请先抓取全文后再生成摘要")
    except ai_service.AISummaryError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/{article_id}/webhook")
async def send_to_webhook(article_id: int, db: AsyncSession = Depends(get_db)):
    article = await db.get(Article, article_id)
    if not article:
        raise HTTPException(status_code=404, detail="文章不存在")

    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
    webhook_config = result.scalar_one_or_none()
    if not webhook_config or not webhook_config.enabled or not webhook_config.url:
        raise HTTPException(status_code=400, detail="Webhook 未启用或未配置")

    try:
        success = await webhook_service.send_webhook_notification(
            title=article.title,
            content=article.summary or article.one_liner or article.description or "",
            url=article.link,
            webhook_url=webhook_config.url,
            platform=webhook_config.platform,
        )
        return {"success": success, "message": "推送成功" if success else "推送失败"}
    except webhook_service.WebhookError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
