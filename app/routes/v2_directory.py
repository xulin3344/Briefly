"""v2 RSS Directory, Smart Recommendation, Auto-Sync, Live Preview, and One-Click Pack Subscribe API."""

from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.core.logging import get_logger
from app.core.serializers import serialize_rss_source
from app.core.url_safety import UnsafeURLError, resolve_rsshub_url, validate_external_url
from app.models import AsyncSessionLocal, DirectoryFeed, RSSSource, User, get_db
from app.services import clustering_service, directory_service, keyword_service, rss_service

logger = get_logger(__name__)
router = APIRouter(prefix="/api/v2/directory", tags=["v2 RSS 发现广场与权威目录"])


class PreviewRequest(BaseModel):
    url: str


async def _bg_fetch_sources(source_ids: list[int]) -> None:
    """Fetch newly subscribed directory sources cleanly in background without blocking UX."""
    async with AsyncSessionLocal() as db:
        for sid in source_ids:
            src = await db.get(RSSSource, sid)
            if not src:
                continue
            try:
                arts, meta = await rss_service.fetch_rss_feed_with_meta(src, force=True)
                await rss_service.save_articles(db, sid, arts)
                if meta.get("site_url") and not src.site_url:
                    src.site_url = meta["site_url"]
                if meta.get("favicon_url") and not src.favicon_url:
                    src.favicon_url = meta["favicon_url"]
                if meta.get("etag"):
                    src.etag = meta["etag"]
                if meta.get("last_modified"):
                    src.last_modified = meta["last_modified"]
                src.fetch_error_count = 0
                src.last_error = None
                await db.commit()
            except Exception as exc:
                src.fetch_error_count = (src.fetch_error_count or 0) + 1
                src.last_error = str(exc)[:400]
                await db.commit()
                logger.warning("Background fetch failed for directory source %s: %s", src.name, exc)

        try:
            await keyword_service.filter_articles_by_keywords(db)
            await clustering_service.cluster_recent_articles(db)
        except Exception:
            pass


@router.get("")
async def get_directory(
    q: Optional[str] = Query(None, description="搜索关键词、主题、域名或标签"),
    category: Optional[str] = Query(None, description="分类筛选"),
    language: Optional[str] = Query(None, description="语言筛选: zh | en | all"),
    media_type: Optional[str] = Query(None, description="类型筛选: article | podcast | radar | all"),
    sort: str = Query("popular", pattern="^(popular|latest)$"),
    limit: int = Query(120, ge=1, le=300),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await directory_service.list_directory_feeds(
        db,
        q=q,
        category=category,
        language=language,
        media_type=media_type,
        sort=sort,
        limit=limit,
    )


@router.get("/packs")
async def get_starter_packs(
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    packs = await directory_service.get_starter_packs_with_status(db)
    return {"packs": packs}


@router.get("/recommend")
async def recommend_feeds(
    q: Optional[str] = Query(None, description="用自然语言描述你想关注的内容，留空则按你的订阅/收藏自动推荐"),
    limit: int = Query(8, ge=1, le=24),
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await directory_service.recommend_directory_feeds(db, query=q, limit=limit)


@router.post("/sync")
async def sync_online_registries(
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Auto-fetch & merge fresh popular RSS sources from open-source authoritative OPML registries."""
    return await directory_service.sync_remote_opml_registries(db)


@router.post("/preview")
async def preview_directory_feed(
    payload: PreviewRequest,
    _user: User = Depends(get_current_user),
):
    return await directory_service.preview_feed_live(payload.url)


@router.post("/{feed_id}/subscribe", status_code=201)
async def subscribe_from_directory(
    feed_id: int,
    background_tasks: BackgroundTasks,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    entry = await db.get(DirectoryFeed, feed_id)
    if not entry:
        raise HTTPException(status_code=404, detail="目录源不存在")

    resolved_url = resolve_rsshub_url(entry.url)
    try:
        safe_url = validate_external_url(resolved_url, resolve_dns=False)
    except UnsafeURLError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = (
        await db.execute(select(RSSSource).where(RSSSource.url == safe_url))
    ).scalar_one_or_none()
    if existing:
        return {
            "success": True,
            "already_subscribed": True,
            "message": f"「{existing.name}」已在你的订阅列表中",
            "source": serialize_rss_source(existing, unread_count=0),
        }

    source = RSSSource(
        name=entry.name,
        url=safe_url,
        site_url=entry.site_url,
        folder=entry.category or "默认订阅",
        description=entry.description,
        enabled=True,
        auto_extract_fulltext=True,
    )
    db.add(source)
    await db.commit()
    await db.refresh(source)

    background_tasks.add_task(_bg_fetch_sources, [source.id])
    return {
        "success": True,
        "already_subscribed": False,
        "message": f"已订阅「{source.name}」，正在后台拉取最新文章",
        "source": serialize_rss_source(source, unread_count=0),
    }


@router.post("/packs/{pack_id}/subscribe", status_code=201)
async def subscribe_starter_pack(
    pack_id: str,
    background_tasks: BackgroundTasks,
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await directory_service.ensure_directory_seeded(db)
    pack = next((p for p in directory_service.STARTER_PACKS if p["id"] == pack_id), None)
    if not pack:
        raise HTTPException(status_code=404, detail="精选订阅包不存在")

    existing_urls = set((await db.execute(select(RSSSource.url))).scalars().all())
    dir_map = {
        f.url: f
        for f in (await db.execute(select(DirectoryFeed))).scalars().all()
    }

    created_ids: list[int] = []
    skipped = 0

    for raw_url in pack["feed_urls"]:
        resolved = resolve_rsshub_url(raw_url)
        try:
            safe_url = validate_external_url(resolved, resolve_dns=False)
        except UnsafeURLError:
            continue
        if safe_url in existing_urls:
            skipped += 1
            continue

        df = dir_map.get(raw_url)
        src = RSSSource(
            name=df.name if df else raw_url,
            url=safe_url,
            site_url=df.site_url if df else None,
            folder=pack["folder"],
            description=df.description if df else None,
            enabled=True,
            auto_extract_fulltext=True,
        )
        db.add(src)
        await db.flush()
        created_ids.append(src.id)
        existing_urls.add(safe_url)

    await db.commit()
    if created_ids:
        background_tasks.add_task(_bg_fetch_sources, created_ids)

    return {
        "success": True,
        "added": len(created_ids),
        "skipped": skipped,
        "message": (
            f"已一键订阅「{pack['name']}」中的 {len(created_ids)} 个权威源（跳过已订阅 {skipped} 个），正在后台拉取文章"
            if created_ids
            else f"「{pack['name']}」中的所有源你都已订阅啦"
        ),
    }
