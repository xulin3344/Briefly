"""
Article Retention & Cleanup Service.
HARD SAFETY INVARIANT: Never deletes favorited articles or articles with user highlights!
"""

from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, delete, func, not_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logging import get_logger
from app.models import Article, Highlight

logger = get_logger(__name__)


async def cleanup_old_articles(db: AsyncSession, days: int | None = None) -> dict:
    """Safely prune stale un-favorited, un-highlighted articles older than cleanup_days."""
    cleanup_days = days if days is not None else settings.CLEANUP_DAYS
    cutoff_date = datetime.now(timezone.utc) - timedelta(days=cleanup_days)

    try:
        highlighted_subq = select(Highlight.article_id).distinct()
        prune_condition = and_(
            Article.published_at < cutoff_date,
            Article.is_favorite == False,
            not_(Article.id.in_(highlighted_subq)),
        )

        count_result = await db.execute(select(func.count(Article.id)).where(prune_condition))
        old_count = count_result.scalar() or 0

        if old_count == 0:
            logger.info("没有需要清理的旧文章（已自动保护收藏与批注文章）")
            return {
                "status": "success",
                "deleted_count": 0,
                "message": "没有需要清理的旧文章",
            }

        result = await db.execute(delete(Article).where(prune_condition))
        await db.commit()

        deleted_count = result.rowcount or 0
        logger.info("成功清理 %s 篇旧文章（%s 天前，收藏与高亮已保护）", deleted_count, cleanup_days)
        return {
            "status": "success",
            "deleted_count": deleted_count,
            "cutoff_date": cutoff_date.isoformat(),
            "message": f"成功清理 {deleted_count} 篇旧文章（收藏与批注已保留）",
        }
    except Exception as e:
        logger.error("清理旧文章失败: %s", e)
        await db.rollback()
        return {
            "status": "error",
            "deleted_count": 0,
            "message": f"清理失败: {e}",
        }


async def get_article_stats(db: AsyncSession) -> dict:
    try:
        now = datetime.now(timezone.utc)
        total = (await db.execute(select(func.count(Article.id)))).scalar() or 0
        recent_3 = (
            await db.execute(
                select(func.count(Article.id)).where(Article.published_at >= now - timedelta(days=3))
            )
        ).scalar() or 0
        recent_7 = (
            await db.execute(
                select(func.count(Article.id)).where(Article.published_at >= now - timedelta(days=7))
            )
        ).scalar() or 0
        old_prunable = (
            await db.execute(
                select(func.count(Article.id)).where(
                    Article.published_at < now - timedelta(days=settings.CLEANUP_DAYS),
                    Article.is_favorite == False,
                )
            )
        ).scalar() or 0
        return {
            "total_articles": total,
            "recent_3_days": recent_3,
            "recent_7_days": recent_7,
            "old_articles": old_prunable,
            "cleanup_days": settings.CLEANUP_DAYS,
        }
    except Exception as e:
        logger.error("获取文章统计失败: %s", e)
        return {
            "total_articles": 0,
            "recent_3_days": 0,
            "recent_7_days": 0,
            "old_articles": 0,
            "cleanup_days": settings.CLEANUP_DAYS,
            "error": str(e),
        }
