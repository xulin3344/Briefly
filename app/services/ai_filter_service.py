"""
Fixed v2 AI Smart Filter Service:
- Sends explicit database `article.id` to LLM (fixes 100% 1-based index mismatch bug!)
- Never wipes existing is_ai_filtered flags before LLM call succeeds!
- Wired directly to /api/v2/ai/filter endpoints.
"""

import json
import re
from datetime import datetime
from typing import Dict, Optional

from openai import APIConnectionError, APIError, APITimeoutError, RateLimitError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models import AIFilterConfig, Article
from app.services import ai_service

logger = get_logger(__name__)


class AIFilterError(Exception):
    pass


class AIFilterConfigError(AIFilterError):
    pass


class AIFilterAPIError(AIFilterError):
    pass


class AIFilterParseError(AIFilterError):
    pass


async def get_ai_filter_config(db: AsyncSession) -> AIFilterConfig:
    result = await db.execute(select(AIFilterConfig).where(AIFilterConfig.id == 1))
    config = result.scalar_one_or_none()
    if not config:
        config = AIFilterConfig(id=1, enabled=False, filter_prompt="", auto_apply=True)
        db.add(config)
        await db.commit()
        await db.refresh(config)
    return config


async def save_ai_filter_config(
    db: AsyncSession,
    enabled: Optional[bool] = None,
    filter_prompt: Optional[str] = None,
    auto_apply: Optional[bool] = None,
) -> AIFilterConfig:
    config = await get_ai_filter_config(db)
    if enabled is not None:
        config.enabled = enabled
    if filter_prompt is not None:
        config.filter_prompt = filter_prompt
    if auto_apply is not None:
        config.auto_apply = auto_apply
    await db.commit()
    await db.refresh(config)
    logger.info("AI filter config updated: enabled=%s", config.enabled)
    return config


async def filter_articles_by_ai(db: AsyncSession, limit: int = 80) -> Dict:
    config = await get_ai_filter_config(db)
    if not config.enabled:
        return {"status": "skipped", "message": "AI 智能筛选未启用"}

    if not config.filter_prompt or not config.filter_prompt.strip():
        return {"status": "error", "message": "请配置筛选提示词"}

    client, ai_settings = await ai_service.get_async_ai_client_from_settings(db)
    if not client:
        return {"status": "error", "message": "AI 未配置，请先在设置中配置 API Key"}

    result = await db.execute(
        select(Article).order_by(Article.published_at.desc()).limit(limit)
    )
    articles = list(result.scalars().all())
    if not articles:
        return {"status": "success", "message": "没有需要筛选的文章", "filtered_count": 0}

    candidate_ids = {a.id for a in articles}
    lines = []
    for art in articles:
        desc = (art.one_liner or art.description or "")[:180]
        lines.append(f"[ID: {art.id}] 标题：{art.title}\n简介：{desc or '无'}")

    prompt = (
        "请严格根据以下用户筛选规则判断每篇文章是否保留在主信息流中。\n\n"
        f"筛选规则（保留符合规则的高价值文章）：\n{config.filter_prompt}\n\n"
        "候选文章列表（注意：每篇方括号中的数字即为它的真实 ID）：\n"
        + "\n\n".join(lines)
        + '\n\n请仅输出合法 JSON：{"keep_ids": [真实文章ID整数列表]}，不要输出任何解释。'
    )

    try:
        model = ai_settings.model or "glm-4-flash"
        response = await client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": "你是精准的情报筛选器，只输出包含真实文章 ID 的 JSON 对象。",
                },
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
            timeout=45,
        )
        result_text = (response.choices[0].message.content or "").strip()
        json_match = re.search(r"\{.*\}", result_text, re.DOTALL)
        if not json_match:
            return {"status": "error", "message": "AI 响应未包含有效 JSON"}

        result_dict = json.loads(json_match.group())
        raw_keep = result_dict.get("keep_ids", [])
        keep_id_set = {
            int(x) for x in raw_keep if str(x).strip().isdigit() and int(x) in candidate_ids
        }

        # Apply updates atomically ONLY after valid LLM response is parsed
        filtered_count = 0
        kept_count = 0
        for article in articles:
            if article.id in keep_id_set:
                article.is_ai_filtered = False
                kept_count += 1
            else:
                article.is_ai_filtered = True
                filtered_count += 1

        config.last_run = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        await db.commit()
        logger.info("AI filter complete: kept=%s, filtered=%s", kept_count, filtered_count)
        return {
            "status": "success",
            "message": f"AI 筛选完成：保留 {kept_count} 篇，折叠 {filtered_count} 篇",
            "kept_count": kept_count,
            "filtered_count": filtered_count,
        }
    except (APIError, RateLimitError, APITimeoutError, APIConnectionError) as e:
        logger.error("AI filter API error: %s", e)
        return {"status": "error", "message": f"AI API 调用失败: {e}"}
    except json.JSONDecodeError:
        return {"status": "error", "message": "AI 响应 JSON 解析失败"}
    except Exception as e:
        logger.error("AI filter unexpected error: %s", e)
        return {"status": "error", "message": f"AI 筛选失败: {e}"}


async def run_ai_filter(db: AsyncSession) -> Dict:
    return await filter_articles_by_ai(db)
