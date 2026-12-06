"""Upgraded Dual-Mode Keyword & Rule Engine Router (Watchlist + Mute + Regex + Auto Actions)."""

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.serializers import serialize_keyword
from app.models import KeywordConfig, get_db
from app.services import keyword_service

router = APIRouter(prefix="/api/keywords", tags=["关键词与规则引擎"])


class KeywordCreate(BaseModel):
    keyword: str
    mode: str = Field("watch", pattern="^(watch|mute)$")
    is_regex: bool = False
    source_id: Optional[int] = None
    auto_favorite: bool = False
    auto_push: bool = False
    auto_mark_read: bool = False
    enabled: bool = True


class KeywordUpdate(BaseModel):
    keyword: Optional[str] = None
    mode: Optional[str] = Field(None, pattern="^(watch|mute)$")
    is_regex: Optional[bool] = None
    source_id: Optional[int] = None
    auto_favorite: Optional[bool] = None
    auto_push: Optional[bool] = None
    auto_mark_read: Optional[bool] = None
    enabled: Optional[bool] = None


class KeywordResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    id: int
    keyword: str
    mode: str = "watch"
    is_regex: bool = False
    source_id: Optional[int] = None
    auto_favorite: bool = False
    auto_push: bool = False
    auto_mark_read: bool = False
    enabled: bool
    match_count: int
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class KeywordTestResponse(BaseModel):
    keyword: str
    text: str
    is_match: bool
    matched_keywords: List[str]


@router.get("", response_model=List[KeywordResponse])
async def list_keywords(
    enabled: Optional[bool] = None,
    mode: Optional[str] = Query(None, pattern="^(watch|mute)$"),
    db: AsyncSession = Depends(get_db),
):
    query = select(KeywordConfig)
    if enabled is not None:
        query = query.where(KeywordConfig.enabled == enabled)
    if mode:
        query = query.where(KeywordConfig.mode == mode)
    query = query.order_by(KeywordConfig.created_at.desc())

    keywords = list((await db.execute(query)).scalars().all())
    return [KeywordResponse(**serialize_keyword(kw)) for kw in keywords]


@router.get("/{keyword_id}", response_model=KeywordResponse)
async def get_keyword(keyword_id: int, db: AsyncSession = Depends(get_db)):
    kw = await db.get(KeywordConfig, keyword_id)
    if not kw:
        raise HTTPException(status_code=404, detail="规则不存在")
    return KeywordResponse(**serialize_keyword(kw))


@router.post("", response_model=KeywordResponse, status_code=201)
async def create_keyword(item: KeywordCreate, db: AsyncSession = Depends(get_db)):
    keyword_text = item.keyword.strip()
    if not keyword_text:
        raise HTTPException(status_code=400, detail="关键词不能为空")

    lookup = keyword_text if item.is_regex else keyword_text.lower()
    existing = await db.execute(
        select(KeywordConfig).where(
            KeywordConfig.keyword == lookup,
            KeywordConfig.mode == item.mode,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="该规则已存在")

    kw = KeywordConfig(
        keyword=lookup,
        mode=item.mode,
        is_regex=item.is_regex,
        source_id=item.source_id,
        auto_favorite=item.auto_favorite,
        auto_push=item.auto_push,
        auto_mark_read=item.auto_mark_read,
        enabled=item.enabled,
        match_count=0,
    )
    db.add(kw)
    await db.commit()
    await db.refresh(kw)
    return KeywordResponse(**serialize_keyword(kw))


@router.put("/{keyword_id}", response_model=KeywordResponse)
async def update_keyword(keyword_id: int, item: KeywordUpdate, db: AsyncSession = Depends(get_db)):
    kw = await db.get(KeywordConfig, keyword_id)
    if not kw:
        raise HTTPException(status_code=404, detail="规则不存在")

    if item.keyword is not None:
        cleaned = item.keyword.strip()
        if not cleaned:
            raise HTTPException(status_code=400, detail="关键词不能为空")
        kw.keyword = cleaned if (item.is_regex if item.is_regex is not None else kw.is_regex) else cleaned.lower()
    if item.mode is not None:
        kw.mode = item.mode
    if item.is_regex is not None:
        kw.is_regex = item.is_regex
    if item.source_id is not None:
        kw.source_id = item.source_id
    if item.auto_favorite is not None:
        kw.auto_favorite = item.auto_favorite
    if item.auto_push is not None:
        kw.auto_push = item.auto_push
    if item.auto_mark_read is not None:
        kw.auto_mark_read = item.auto_mark_read
    if item.enabled is not None:
        kw.enabled = item.enabled

    await db.commit()
    await db.refresh(kw)
    return KeywordResponse(**serialize_keyword(kw))


@router.delete("/{keyword_id}", status_code=204)
async def delete_keyword(keyword_id: int, db: AsyncSession = Depends(get_db)):
    kw = await db.get(KeywordConfig, keyword_id)
    if not kw:
        raise HTTPException(status_code=404, detail="规则不存在")
    await db.delete(kw)
    await db.commit()
    return None


@router.post("/{keyword_id}/toggle", response_model=KeywordResponse)
async def toggle_keyword(keyword_id: int, db: AsyncSession = Depends(get_db)):
    kw = await db.get(KeywordConfig, keyword_id)
    if not kw:
        raise HTTPException(status_code=404, detail="规则不存在")
    kw.enabled = not kw.enabled
    await db.commit()
    await db.refresh(kw)
    return KeywordResponse(**serialize_keyword(kw))


@router.post("/test", response_model=KeywordTestResponse)
async def test_keyword_match(
    keyword: str = Query(...),
    text: str = Query(...),
    is_regex: bool = Query(False),
):
    is_match, matched_keywords, _ = keyword_service.test_keyword_match(keyword, text, is_regex=is_regex)
    return {
        "keyword": keyword,
        "text": text,
        "is_match": is_match,
        "matched_keywords": matched_keywords,
    }


@router.post("/apply-filter")
async def apply_keyword_filter(
    recompute: bool = Query(True),
    db: AsyncSession = Depends(get_db),
):
    filtered_ids = await keyword_service.filter_articles_by_keywords(db, recompute_all=recompute)
    return {"success": True, "filtered_count": len(filtered_ids)}


@router.post("/bulk-delete")
async def bulk_delete_keywords(ids: List[int], db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(KeywordConfig).where(KeywordConfig.id.in_(ids)))
    keywords = list(res.scalars().all())
    for kw in keywords:
        await db.delete(kw)
    await db.commit()
    return {"success": True, "deleted_count": len(keywords)}
