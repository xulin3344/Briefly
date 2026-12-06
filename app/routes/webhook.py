"""Upgraded Deduplicated Multi-Channel Webhook Router."""

from typing import Optional

from fastapi import APIRouter, Body, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models import DeliveryLog, WebhookConfig, get_db
from app.services import scheduler, webhook_service

router = APIRouter(prefix="/api/webhook", tags=["Webhook 配置"])
logger = get_logger(__name__)


class WebhookConfigResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="allow")

    id: int
    enabled: bool
    url: Optional[str]
    platform: str
    name: Optional[str]
    description: Optional[str]
    schedule_enabled: bool
    schedule_frequency: str
    schedule_time: str
    schedule_day_of_week: int
    schedule_day_of_month: int
    push_favorites: bool
    push_filtered: bool
    push_briefing: bool = True


class WebhookConfigUpdate(BaseModel):
    enabled: Optional[bool] = None
    url: Optional[str] = Field(None, max_length=500)
    platform: Optional[str] = Field(
        None,
        pattern="^(wecom|dingtalk|feishu|feishu-card|feishu-flow|telegram|generic)$",
    )
    name: Optional[str] = Field(None, max_length=100)
    description: Optional[str] = None
    schedule_enabled: Optional[bool] = None
    schedule_frequency: Optional[str] = Field(None, pattern="^(hourly|daily|weekly|monthly)$")
    schedule_time: Optional[str] = Field(None, pattern="^([01]?[0-9]|2[0-3]):[0-5][0-9]$")
    schedule_day_of_week: Optional[int] = Field(None, ge=1, le=7)
    schedule_day_of_month: Optional[int] = Field(None, ge=1, le=28)
    push_favorites: Optional[bool] = None
    push_filtered: Optional[bool] = None
    push_briefing: Optional[bool] = None


async def get_or_create_webhook_config(db: AsyncSession) -> WebhookConfig:
    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
    config = result.scalar_one_or_none()
    if not config:
        config = WebhookConfig(id=1, enabled=False, platform="generic", push_briefing=True)
        db.add(config)
        await db.commit()
        await db.refresh(config)
    return config


@router.get("/config", response_model=WebhookConfigResponse)
async def get_webhook_config(db: AsyncSession = Depends(get_db)):
    return await get_or_create_webhook_config(db)


@router.post("/config", response_model=WebhookConfigResponse)
async def update_webhook_config(
    payload: WebhookConfigUpdate,
    db: AsyncSession = Depends(get_db),
):
    config = await get_or_create_webhook_config(db)

    if payload.enabled is not None:
        config.enabled = payload.enabled
    if payload.url is not None:
        config.url = payload.url.strip() or None
    if payload.platform is not None:
        config.platform = payload.platform
    if payload.name is not None:
        config.name = payload.name.strip() or None
    if payload.description is not None:
        config.description = payload.description.strip() or None
    if payload.schedule_enabled is not None:
        config.schedule_enabled = payload.schedule_enabled
    if payload.schedule_frequency is not None:
        config.schedule_frequency = payload.schedule_frequency
    if payload.schedule_time is not None:
        config.schedule_time = payload.schedule_time
    if payload.schedule_day_of_week is not None:
        config.schedule_day_of_week = payload.schedule_day_of_week
    if payload.schedule_day_of_month is not None:
        config.schedule_day_of_month = payload.schedule_day_of_month
    if payload.push_favorites is not None:
        config.push_favorites = payload.push_favorites
    if payload.push_filtered is not None:
        config.push_filtered = payload.push_filtered
    if payload.push_briefing is not None:
        config.push_briefing = payload.push_briefing

    await db.commit()
    await db.refresh(config)
    await scheduler.sync_webhook_job()
    return config


@router.post("/test")
async def test_webhook_config(
    db: AsyncSession = Depends(get_db),
    body: Optional[dict] = Body(None),
) -> dict:
    config = await get_or_create_webhook_config(db)
    target_url = (body or {}).get("url") or config.url
    target_platform = (body or {}).get("platform") or config.platform

    if not target_url:
        return {"success": False, "message": "请先配置 Webhook URL"}

    try:
        ok = await webhook_service.send_webhook_notification(
            title="Briefly v2.0 测试通知",
            content="Webhook 配置正常，已开启 SSRF 安全防护与增量去重推送。",
            webhook_url=target_url,
            platform=target_platform,
        )
        return {"success": ok, "message": "测试通知发送成功" if ok else "测试通知发送失败"}
    except webhook_service.WebhookError as e:
        return {"success": False, "message": f"推送失败: {e}"}
    except Exception as e:
        logger.exception("Webhook test failed: %s", e)
        return {"success": False, "message": f"推送异常: {e}"}


@router.post("/push-favorites")
async def push_favorites(
    deduplicate: bool = Query(True),
    db: AsyncSession = Depends(get_db),
):
    config = await get_or_create_webhook_config(db)
    return await webhook_service.push_unsent_articles(
        db, config, include_favorites=True, include_filtered=False, deduplicate=deduplicate
    )


@router.post("/push-filtered")
async def push_filtered(
    deduplicate: bool = Query(True),
    db: AsyncSession = Depends(get_db),
):
    config = await get_or_create_webhook_config(db)
    return await webhook_service.push_unsent_articles(
        db, config, include_favorites=False, include_filtered=True, deduplicate=deduplicate
    )


@router.post("/push")
async def push_articles(
    deduplicate: bool = Query(True),
    db: AsyncSession = Depends(get_db),
):
    config = await get_or_create_webhook_config(db)
    return await webhook_service.push_unsent_articles(
        db,
        config,
        include_favorites=bool(config.push_favorites),
        include_filtered=bool(config.push_filtered),
        deduplicate=deduplicate,
    )


@router.get("/logs")
async def list_delivery_logs(
    limit: int = Query(30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(select(DeliveryLog).order_by(DeliveryLog.delivered_at.desc()).limit(limit))
    logs = [
        {
            "id": row.id,
            "article_id": row.article_id,
            "briefing_id": row.briefing_id,
            "channel": row.channel,
            "status": row.status,
            "error_message": row.error_message,
            "delivered_at": row.delivered_at.isoformat() if row.delivered_at else None,
        }
        for row in res.scalars().all()
    ]
    return {"logs": logs, "total": len(logs)}
