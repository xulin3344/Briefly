"""
Upgraded RSS Sources Router:
- Feed auto-discovery from arbitrary website URLs (/api/sources/discover)
- rsshub:// protocol support + SSRF validation
- OPML 2.0 import & export (/api/sources/opml/import, /api/sources/opml/export)
- Folder grouping + live unread badge counts per source
"""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.serializers import serialize_rss_source
from app.core.url_safety import UnsafeURLError, resolve_rsshub_url, validate_external_url
from app.models import Article, RSSSource, get_db
from app.services import clustering_service, keyword_service, rss_service

logger = get_logger(__name__)
router = APIRouter(prefix="/api/sources", tags=["RSS 源管理"])


class RSSSourceCreate(BaseModel):
    name: str
    url: str
    description: Optional[str] = None
    folder: str = "默认订阅"
    auto_extract_fulltext: bool = True
    skip_validation: bool = False

    @field_validator("url")
    @classmethod
    def validate_url_format(cls, v: str) -> str:
        resolved = resolve_rsshub_url(v)
        if not (resolved.startswith("http://") or resolved.startswith("https://")):
            raise ValueError("URL 必须以 http://、https:// 或 rsshub:// 开头")
        return resolved


class RSSSourceUpdate(BaseModel):
    name: Optional[str] = None
    url: Optional[str] = None
    description: Optional[str] = None
    folder: Optional[str] = None
    enabled: Optional[bool] = None
    poll_interval_minutes: Optional[int] = Field(None, ge=5, le=1440)
    auto_extract_fulltext: Optional[bool] = None
    reset_errors: Optional[bool] = None


class DiscoverRequest(BaseModel):
    url: str


class OpmlImportRequest(BaseModel):
    opml_xml: str


class RSSSourceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    id: int
    name: str
    url: str
    site_url: Optional[str] = None
    favicon_url: Optional[str] = None
    folder: str = "默认订阅"
    description: Optional[str] = None
    enabled: bool
    poll_interval_minutes: int = 30
    auto_extract_fulltext: bool = True
    last_fetched: Optional[str] = None
    fetch_error_count: int = 0
    last_error: Optional[str] = None
    unread_count: int = 0
    created_at: Optional[str] = None


@router.get("", response_model=List[RSSSourceResponse])
async def list_sources(
    enabled: Optional[bool] = None,
    folder: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
):
    query = select(RSSSource)
    if enabled is not None:
        query = query.where(RSSSource.enabled == enabled)
    if folder:
        query = query.where(RSSSource.folder == folder)
    query = query.order_by(RSSSource.folder.asc(), RSSSource.created_at.desc())

    sources = list((await db.execute(query)).scalars().all())
    if not sources:
        return []

    unread_res = await db.execute(
        select(Article.source_id, func.count(Article.id))
        .where(and_(Article.is_read == False, Article.is_muted == False))
        .group_by(Article.source_id)
    )
    unread_map = {row[0]: int(row[1]) for row in unread_res.all()}

    return [
        RSSSourceResponse(**serialize_rss_source(s, unread_count=unread_map.get(s.id, 0)))
        for s in sources
    ]


@router.post("/discover")
async def discover_feed_endpoint(payload: DiscoverRequest):
    return await rss_service.discover_feeds(payload.url)


@router.post("/diagnose")
async def diagnose_feed_url_endpoint(payload: DiscoverRequest):
    """Run live connection & repair diagnostics on any RSS/Atom/JSON/RSSHub URL (even before saving)."""
    return await rss_service.diagnose_rss_url(payload.url)


@router.get("/opml/export")
async def export_opml(db: AsyncSession = Depends(get_db)):
    sources = list((await db.execute(select(RSSSource).order_by(RSSSource.folder, RSSSource.name))).scalars().all())
    xml_text = rss_service.generate_opml(sources)
    return Response(
        content=xml_text.encode("utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="briefly-subscriptions.opml"'},
    )


@router.post("/opml/import")
async def import_opml(payload: OpmlImportRequest, db: AsyncSession = Depends(get_db)):
    try:
        entries = rss_service.parse_opml(payload.opml_xml)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"OPML XML 格式解析失败: {exc}") from exc

    existing_urls = set((await db.execute(select(RSSSource.url))).scalars().all())
    added = 0
    skipped = 0
    blocked = 0

    for item in entries:
        raw_url = item["url"]
        try:
            safe_url = validate_external_url(raw_url, resolve_dns=False)
        except UnsafeURLError:
            blocked += 1
            continue

        if safe_url in existing_urls:
            skipped += 1
            continue

        db.add(
            RSSSource(
                name=item["name"],
                url=safe_url,
                folder=item.get("folder") or "默认订阅",
                site_url=item.get("site_url") or None,
                enabled=True,
            )
        )
        existing_urls.add(safe_url)
        added += 1

    await db.commit()
    return {
        "success": True,
        "added": added,
        "skipped": skipped,
        "blocked": blocked,
        "message": f"OPML 导入完成：新增 {added} 个源，跳过重复 {skipped} 个",
    }


@router.get("/{source_id}", response_model=RSSSourceResponse)
async def get_source(source_id: int, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")
    return RSSSourceResponse(**serialize_rss_source(source, unread_count=0))


@router.post("", response_model=RSSSourceResponse, status_code=201)
async def create_source(item: RSSSourceCreate, db: AsyncSession = Depends(get_db)):
    try:
        safe_url = validate_external_url(item.url)
    except UnsafeURLError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = await db.execute(select(RSSSource).where(RSSSource.url == safe_url))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="该 RSS 源已存在")

    site_url = None
    favicon_url = None
    description = item.description

    if not item.skip_validation:
        test_result = await rss_service.test_rss_connection(safe_url)
        if not test_result["success"]:
            raise HTTPException(status_code=400, detail=f"RSS 源连接失败: {test_result['message']}")
        site_url = test_result.get("site_url")
        favicon_url = test_result.get("favicon_url")
        if not description:
            description = test_result.get("description")

    source = RSSSource(
        name=item.name.strip(),
        url=safe_url,
        site_url=site_url,
        favicon_url=favicon_url,
        folder=(item.folder or "默认订阅").strip(),
        description=description,
        auto_extract_fulltext=item.auto_extract_fulltext,
        enabled=True,
    )
    db.add(source)
    await db.commit()
    await db.refresh(source)
    logger.info("Created RSS source: %s (ID: %s)", source.name, source.id)
    return RSSSourceResponse(**serialize_rss_source(source, unread_count=0))


@router.put("/{source_id}", response_model=RSSSourceResponse)
async def update_source(source_id: int, item: RSSSourceUpdate, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")

    if item.name is not None:
        cleaned_name = item.name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=400, detail="订阅源名称不能为空")
        source.name = cleaned_name

    url_changed = False
    if item.url is not None:
        resolved = resolve_rsshub_url(item.url.strip())
        try:
            safe_url = validate_external_url(resolved)
        except UnsafeURLError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if safe_url != source.url:
            dup = await db.execute(
                select(RSSSource.id).where(RSSSource.url == safe_url, RSSSource.id != source_id)
            )
            if dup.scalar_one_or_none() is not None:
                raise HTTPException(status_code=400, detail="该 RSS 订阅地址已存在于其他订阅源中")
            source.url = safe_url
            source.etag = None
            source.last_modified = None
            source.next_fetch_at = None
            url_changed = True

    if item.description is not None:
        source.description = item.description.strip() or None
    if item.folder is not None:
        source.folder = item.folder.strip() or "默认订阅"
    if item.enabled is not None:
        source.enabled = item.enabled
    if item.poll_interval_minutes is not None:
        source.poll_interval_minutes = item.poll_interval_minutes
    if item.auto_extract_fulltext is not None:
        source.auto_extract_fulltext = item.auto_extract_fulltext
    if url_changed or item.reset_errors:
        source.fetch_error_count = 0
        source.last_error = None

    await db.commit()
    await db.refresh(source)

    unread_res = await db.execute(
        select(func.count(Article.id)).where(
            and_(Article.source_id == source.id, Article.is_read == False, Article.is_muted == False)
        )
    )
    unread_count = int(unread_res.scalar() or 0)
    return RSSSourceResponse(**serialize_rss_source(source, unread_count=unread_count))


@router.delete("/{source_id}", status_code=204)
async def delete_source(source_id: int, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")
    await db.delete(source)
    await db.commit()
    return None


@router.post("/{source_id}/toggle", response_model=RSSSourceResponse)
async def toggle_source(source_id: int, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")
    source.enabled = not source.enabled
    await db.commit()
    await db.refresh(source)
    return RSSSourceResponse(**serialize_rss_source(source, unread_count=0))


@router.post("/{source_id}/fetch")
async def fetch_source(source_id: int, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")

    try:
        articles = await rss_service.fetch_rss_feed(source)
        saved_count = await rss_service.save_articles(db, source_id, articles)
        source.last_fetched = datetime.now(timezone.utc)
        source.fetch_error_count = 0
        source.last_error = None
        await db.commit()

        if saved_count > 0:
            await keyword_service.filter_articles_by_keywords(db)
            await clustering_service.cluster_recent_articles(db)

        return {
            "success": True,
            "fetched": len(articles),
            "saved": saved_count,
            "message": f"成功抓取 {len(articles)} 篇，新增 {saved_count} 篇文章",
        }
    except rss_service.RSSFetchError as e:
        source.fetch_error_count = (source.fetch_error_count or 0) + 1
        source.last_error = str(e)[:500]
        await db.commit()
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        logger.error("Fetch source %s failed: %s", source_id, e)
        raise HTTPException(status_code=500, detail=f"抓取失败: {e}") from e


@router.get("/{source_id}/test")
async def test_source(source_id: int, db: AsyncSession = Depends(get_db)):
    source = await db.get(RSSSource, source_id)
    if not source:
        raise HTTPException(status_code=404, detail="RSS 源不存在")
    result = await rss_service.diagnose_rss_url(source.url)
    if result.get("success"):
        source.fetch_error_count = 0
        source.last_error = None
        if result.get("site_url") and not source.site_url:
            source.site_url = result["site_url"]
        if result.get("favicon_url") and not source.favicon_url:
            source.favicon_url = result["favicon_url"]
        await db.commit()
    else:
        source.last_error = str(result.get("message") or "连接测试失败")[:500]
        await db.commit()
    return result
