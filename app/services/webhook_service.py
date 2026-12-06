"""
v2 Deduplicated Multi-Channel Webhook Service:
- SSRF-protected outbound HTTP calls
- Supports WeCom, DingTalk, Feishu (text/card/flow), Telegram, and Generic Markdown
- DeliveryLog deduplication so scheduled pushes never spam identical articles every hour!
- Rich Daily Briefing card formatter
"""

from typing import Dict, List, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logging import get_logger
from app.core.url_safety import UnsafeURLError, validate_external_url
from app.models import Article, DailyBriefing, DeliveryLog, WebhookConfig

logger = get_logger(__name__)


class WebhookError(Exception):
    pass


class WebhookConfigError(WebhookError):
    pass


class WebhookSendError(WebhookError):
    pass


def _validate_webhook_target(url: Optional[str]) -> str:
    if not url:
        raise WebhookConfigError("Webhook URL 未配置")
    try:
        return validate_external_url(url)
    except UnsafeURLError as exc:
        raise WebhookConfigError(str(exc)) from exc


async def send_webhook_notification(
    title: str,
    content: str,
    url: Optional[str] = None,
    webhook_url: Optional[str] = None,
    platform: str = "generic",
) -> bool:
    target_url = _validate_webhook_target(webhook_url or settings.WEBHOOK_URL)
    message = build_webhook_message_by_platform(title, content, url, platform)
    return await send_webhook_message(target_url, message, raise_on_error=True)


async def send_webhook_message(
    webhook_url: str,
    message: Dict,
    raise_on_error: bool = False,
) -> bool:
    try:
        safe_url = _validate_webhook_target(webhook_url)
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(safe_url, json=message)
            response.raise_for_status()
            try:
                resp_data = response.json()
                code = resp_data.get("code")
                errcode = resp_data.get("errcode")
                if (code is not None and code != 0) or (errcode is not None and errcode != 0):
                    msg = resp_data.get("msg") or resp_data.get("errmsg") or "Webhook returned non-zero status"
                    logger.error("Webhook delivery rejected: %s", msg)
                    if raise_on_error:
                        raise WebhookSendError(msg)
                    return False
            except ValueError:
                pass
        return True
    except WebhookError:
        if raise_on_error:
            raise
        return False
    except httpx.TimeoutException as exc:
        logger.error("Webhook request timed out")
        if raise_on_error:
            raise WebhookSendError("请求超时") from exc
        return False
    except httpx.HTTPStatusError as exc:
        logger.error("Webhook HTTP error: %s", exc.response.status_code)
        if raise_on_error:
            raise WebhookSendError(f"HTTP 错误: {exc.response.status_code}") from exc
        return False
    except Exception as exc:
        logger.error("Webhook send failed: %s", exc)
        if raise_on_error:
            raise WebhookSendError(f"发送失败: {exc}") from exc
        return False


def build_webhook_message_by_platform(
    title: str,
    content: str,
    url: Optional[str] = None,
    platform: str = "generic",
) -> Dict:
    if platform in ("feishu", "feishu-flow"):
        return build_feishu_flow_message(title, content, url)
    if platform == "feishu-card":
        return build_feishu_card_message(title, content, url)
    if platform == "wecom":
        return build_wecom_message(title, content, url)
    if platform == "dingtalk":
        return build_dingtalk_message(title, content, url)
    if platform == "telegram":
        return build_telegram_message(title, content, url)
    return build_generic_message(title, content, url)


def build_feishu_flow_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    text_content = title
    if content:
        text_content += f"\n\n{content}"
    if url:
        text_content += f"\n\n查看原文: {url}"
    return {"msg_type": "text", "content": {"text": text_content[:2000]}}


def build_feishu_card_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    elements: List[Dict] = [
        {
            "tag": "div",
            "text": {
                "tag": "lark_md",
                "content": content[:800] + ("..." if len(content) > 800 else ""),
            },
        }
    ]
    if url:
        elements.append(
            {
                "tag": "action",
                "actions": [
                    {
                        "tag": "button",
                        "text": {"tag": "plain_text", "content": "阅读全文"},
                        "type": "primary",
                        "url": url,
                    }
                ],
            }
        )
    return {
        "msg_type": "interactive",
        "card": {
            "config": {"wide_screen_mode": True},
            "header": {
                "title": {"tag": "plain_text", "content": title[:100]},
                "template": "wathet",
            },
            "elements": elements,
        },
    }


def build_wecom_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    url_part = f"\n[阅读原文]({url})" if url else ""
    return {
        "msgtype": "markdown",
        "markdown": {
            "content": f"### {title}\n> {content[:600]}{url_part}",
        },
    }


def build_dingtalk_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    url_part = f"\n\n[阅读原文]({url})" if url else ""
    return {
        "msgtype": "markdown",
        "markdown": {"title": title, "text": f"## {title}\n\n{content[:600]}{url_part}"},
    }


def build_telegram_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    text = f"*{title}*\n\n{content[:800]}"
    if url:
        text += f"\n\n{url}"
    return {"text": text, "parse_mode": "Markdown"}


def build_generic_message(title: str, content: str, url: Optional[str] = None) -> Dict:
    url_part = f"\n\n[查看原文]({url})" if url else ""
    return {
        "msgtype": "markdown",
        "markdown": {"title": title, "text": f"**{title}**\n\n{content}{url_part}"},
    }


def build_favorites_webhook_message(
    articles: list,
    platform: str = "feishu",
    heading: str = "Briefly 精选推送",
) -> Dict:
    if platform in ("feishu", "feishu-card"):
        elements = [
            {"tag": "div", "text": {"tag": "plain_text", "content": f"📰 {heading} ({len(articles)} 篇)"}},
            {"tag": "hr"},
        ]
        for i, art in enumerate(articles[:12], 1):
            t = (art.get("title") or "")[:60]
            l = art.get("link") or ""
            summary = (art.get("summary") or "")[:90]
            line = f"**{i}. [{t}]({l})**" if l else f"**{i}. {t}**"
            if summary:
                line += f"\n{summary}"
            elements.append({"tag": "div", "text": {"tag": "lark_md", "content": line}})
        return {
            "msg_type": "interactive",
            "card": {
                "config": {"wide_screen_mode": True},
                "header": {"title": {"tag": "plain_text", "content": heading[:80]}, "template": "wathet"},
                "elements": elements,
            },
        }

    lines = [f"### {heading} ({len(articles)} 篇)\n"]
    for i, art in enumerate(articles[:15], 1):
        t = (art.get("title") or "")[:70]
        l = art.get("link") or ""
        s = (art.get("summary") or "")[:100]
        lines.append(f"{i}. [{t}]({l})" if l else f"{i}. {t}")
        if s:
            lines.append(f"   > {s}")
    body = "\n".join(lines)

    if platform == "feishu-flow":
        return {"msg_type": "text", "content": {"text": body[:3800]}}
    if platform == "wecom":
        return {"msgtype": "markdown", "markdown": {"content": body[:4000]}}
    if platform == "dingtalk":
        return {"msgtype": "markdown", "markdown": {"title": heading, "text": body[:4000]}}
    if platform == "telegram":
        return {"text": body[:3800], "parse_mode": "Markdown"}
    return {"msgtype": "markdown", "markdown": {"title": heading, "text": body[:4000]}}


async def push_unsent_articles(
    db: AsyncSession,
    config: WebhookConfig,
    include_favorites: bool = True,
    include_filtered: bool = False,
    deduplicate: bool = True,
) -> dict:
    """Push matching articles with optional DeliveryLog deduplication (default True)."""
    if not config.enabled or not config.url:
        return {"success": False, "message": "Webhook 未启用或 URL 未配置", "sent_count": 0}

    sent_ids: set[int] = set()
    if deduplicate:
        res_sent = await db.execute(
            select(DeliveryLog.article_id).where(
                DeliveryLog.webhook_config_id == config.id,
                DeliveryLog.status == "sent",
                DeliveryLog.article_id.isnot(None),
            )
        )
        sent_ids = {aid for aid in res_sent.scalars().all() if aid is not None}

    collected: Dict[int, Article] = {}
    if include_favorites:
        res = await db.execute(
            select(Article).where(Article.is_favorite == True).order_by(Article.published_at.desc()).limit(25)
        )
        for art in res.scalars().all():
            if art.id not in sent_ids:
                collected[art.id] = art

    if include_filtered:
        res = await db.execute(
            select(Article).where(Article.is_filtered == True, Article.is_muted == False).order_by(Article.published_at.desc()).limit(25)
        )
        for art in res.scalars().all():
            if art.id not in sent_ids:
                collected[art.id] = art

    if not collected:
        return {"success": True, "message": "暂无未推送的新文章（已完成去重）", "sent_count": 0}

    articles_list = list(collected.values())[:15]
    payload_items = [
        {"title": a.title, "link": a.link, "summary": a.one_liner or a.summary or ""}
        for a in articles_list
    ]
    message = build_favorites_webhook_message(payload_items, config.platform)
    ok = await send_webhook_message(config.url, message)

    for art in articles_list:
        db.add(
            DeliveryLog(
                webhook_config_id=config.id,
                article_id=art.id,
                channel=config.platform,
                status="sent" if ok else "failed",
            )
        )
    await db.commit()

    return {
        "success": ok,
        "message": f"成功推送 {len(articles_list)} 篇新文章" if ok else "Webhook 推送失败",
        "sent_count": len(articles_list) if ok else 0,
    }


async def push_briefing_to_webhook(
    db: AsyncSession,
    config: WebhookConfig,
    briefing: DailyBriefing,
) -> dict:
    import json as _json

    if not config.enabled or not config.url:
        return {"success": False, "message": "Webhook 未启用或 URL 未配置"}

    stories = _json.loads(briefing.stories_json or "[]")
    items = [
        {"title": s.get("title", ""), "link": s.get("link", ""), "summary": s.get("takeaway", "")}
        for s in stories
    ]
    message = build_favorites_webhook_message(
        items,
        platform=config.platform,
        heading=briefing.title,
    )
    ok = await send_webhook_message(config.url, message)
    db.add(
        DeliveryLog(
            webhook_config_id=config.id,
            briefing_id=briefing.id,
            channel=config.platform,
            status="sent" if ok else "failed",
        )
    )
    await db.commit()
    return {"success": ok, "message": "晨报推送成功" if ok else "晨报推送失败"}


async def test_webhook_connection_async(db: AsyncSession) -> Dict:
    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
    config = result.scalar_one_or_none()
    if not config or not config.enabled or not config.url:
        return {"success": False, "message": "Webhook 未配置"}
    try:
        success = await send_webhook_notification(
            title="Briefly v2.0 测试通知",
            content="Webhook 连接验证成功，支持智能去重推送与每日 AI 晨报卡片。",
            webhook_url=config.url,
            platform=config.platform,
        )
        return {"success": success, "message": "通知发送成功" if success else "通知发送失败"}
    except WebhookError as e:
        return {"success": False, "message": str(e)}


def test_webhook_connection() -> Dict:
    import asyncio

    async def _test():
        from app.models import AsyncSessionLocal

        async with AsyncSessionLocal() as db:
            return await test_webhook_connection_async(db)

    return asyncio.run(_test())
