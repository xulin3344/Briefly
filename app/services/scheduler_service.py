"""
Unified Async Task Scheduler (Single Scheduler Architecture).

Consolidates RSS ingestion, rule evaluation, story clustering, AI batch triage,
safe retention cleanup (never deleting favorites/highlights), and deduplicated webhook push
into ONE AsyncIOScheduler. Disabled automatically when WORKER_MODE=external.
"""

from datetime import datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import select

from app.config import settings
from app.core.logging import get_logger
from app.models import Article, AsyncSessionLocal, WebhookConfig
from app.services import (
    ai_service,
    briefing_service,
    cleanup_service,
    clustering_service,
    keyword_service,
    rss_service,
    webhook_service,
)

logger = get_logger(__name__)


class TaskScheduler:
    def __init__(self):
        self.scheduler = AsyncIOScheduler()
        self._is_running = False

    def start(self):
        if settings.WORKER_MODE != "embedded":
            logger.info("WORKER_MODE=%s: skipping embedded scheduler in web process", settings.WORKER_MODE)
            return

        if self._is_running:
            logger.warning("调度器已在运行中")
            return

        self.scheduler.add_job(
            self.fetch_rss_task,
            trigger=IntervalTrigger(minutes=settings.FETCH_INTERVAL_MINUTES),
            id="fetch_rss",
            name="RSS Ingestion + Rules + Clustering",
            replace_existing=True,
            max_instances=1,
        )

        self.scheduler.add_job(
            self.ai_summary_task,
            trigger=CronTrigger(minute="10,40"),
            id="ai_summary",
            name="AI Structured Triage",
            replace_existing=True,
            max_instances=1,
        )

        if settings.AUTO_CLEANUP_ENABLED:
            self.scheduler.add_job(
                self.cleanup_task,
                trigger=CronTrigger(hour=3, minute=0),
                id="cleanup_articles",
                name="Safe Retention Cleanup (Protects Favorites & Highlights)",
                replace_existing=True,
                max_instances=1,
            )

        self.scheduler.start()
        self._is_running = True
        logger.info("统一调度器已启动（抓取周期 %s 分钟，已移除静默删库任务）", settings.FETCH_INTERVAL_MINUTES)

    def stop(self):
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)
            self._is_running = False
            logger.info("调度器已停止")

    async def sync_webhook_job(self):
        """Sync webhook scheduled push job onto the single unified AsyncIOScheduler."""
        if not self._is_running:
            return

        existing = self.scheduler.get_job("webhook_push")
        if existing:
            existing.remove()

        async with AsyncSessionLocal() as db:
            res = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
            config = res.scalar_one_or_none()
            if not config or not config.schedule_enabled or not config.enabled or not config.url:
                return

            parts = (config.schedule_time or "08:30").split(":")
            hour = int(parts[0])
            minute = int(parts[1])

            if config.schedule_frequency == "hourly":
                trigger = IntervalTrigger(hours=1)
            elif config.schedule_frequency == "weekly":
                trigger = CronTrigger(day_of_week=max(0, (config.schedule_day_of_week or 1) - 1), hour=hour, minute=minute)
            elif config.schedule_frequency == "monthly":
                trigger = CronTrigger(day=config.schedule_day_of_month or 1, hour=hour, minute=minute)
            else:
                trigger = CronTrigger(hour=hour, minute=minute)

            self.scheduler.add_job(
                self.webhook_push_task,
                trigger=trigger,
                id="webhook_push",
                name="Deduplicated Webhook & Briefing Push",
                replace_existing=True,
                max_instances=1,
            )
            logger.info("Webhook 定时推送任务已同步 (%s %s)", config.schedule_frequency, config.schedule_time)

    async def fetch_rss_task(self, force: bool = False):
        logger.info("[%s] 开始执行 RSS 抓取 + 规则匹配 + 语义聚类", datetime.now().strftime("%H:%M:%S"))
        async with AsyncSessionLocal() as db:
            try:
                results = await rss_service.fetch_and_save_all_sources(db, force=force)
                total_articles = sum(v for v in results.values() if v > 0)
                failed_sources = sum(1 for v in results.values() if v < 0)

                filtered_ids = await keyword_service.filter_articles_by_keywords(db)
                cluster_stats = await clustering_service.cluster_recent_articles(db)

                return {
                    "status": "success",
                    "new_articles": total_articles,
                    "filtered_count": len(filtered_ids),
                    "failed_sources": failed_sources,
                    "clusters": cluster_stats,
                }
            except Exception as e:
                logger.error("RSS 抓取任务异常: %s", e)
                return {"status": "error", "message": str(e)}

    async def ai_summary_task(self):
        async with AsyncSessionLocal() as db:
            try:
                ai_cfg = await ai_service.get_ai_config(db)
                if not ai_cfg.get("has_api_key") or not ai_cfg.get("enabled"):
                    return {"status": "skipped", "message": "AI 未配置或未启用", "total": 0, "success": 0}

                result = await db.execute(
                    select(Article)
                    .where(
                        Article.has_summary == False,
                        Article.is_muted == False,
                    )
                    .order_by(Article.published_at.desc())
                    .limit(15)
                )
                articles = list(result.scalars().all())
                if not articles:
                    return {"status": "success", "message": "没有待处理文章", "total": 0, "success": 0}

                success_count = await ai_service.summarize_articles_batch(articles, db, max_concurrent=4)
                return {
                    "status": "success",
                    "total": len(articles),
                    "success": success_count,
                    "summarized": success_count,
                }
            except Exception as e:
                logger.error("AI 分诊摘要任务异常: %s", e)
                return {"status": "error", "message": str(e)}

    async def webhook_push_task(self):
        async with AsyncSessionLocal() as db:
            res = await db.execute(select(WebhookConfig).where(WebhookConfig.id == 1))
            config = res.scalar_one_or_none()
            if not config or not config.enabled or not config.url:
                return {"status": "skipped"}

            outcome: dict = {}
            if getattr(config, "push_briefing", False):
                briefing = await briefing_service.generate_daily_briefing(
                    db, edition="morning", generate_audio=False
                )
                outcome["briefing"] = await webhook_service.push_briefing_to_webhook(db, config, briefing)

            if config.push_favorites or config.push_filtered:
                outcome["articles"] = await webhook_service.push_unsent_articles(
                    db,
                    config,
                    include_favorites=bool(config.push_favorites),
                    include_filtered=bool(config.push_filtered),
                    deduplicate=True,
                )
            return outcome

    async def cleanup_task(self):
        if not settings.AUTO_CLEANUP_ENABLED:
            return {"status": "skipped", "message": "自动清理已禁用"}
        async with AsyncSessionLocal() as db:
            return await cleanup_service.cleanup_old_articles(db)

    def get_status(self) -> dict:
        jobs = [
            {
                "id": job.id,
                "name": job.name,
                "next_run": job.next_run_time.isoformat() if job.next_run_time else None,
                "trigger": str(job.trigger),
            }
            for job in self.scheduler.get_jobs()
        ]
        return {"running": self._is_running, "worker_mode": settings.WORKER_MODE, "jobs": jobs}

    async def run_full_pipeline(self):
        fetch_result = await self.fetch_rss_task(force=True)
        summary_result = await self.ai_summary_task()
        return {"fetch": fetch_result, "summary": summary_result}


scheduler = TaskScheduler()


def get_scheduler() -> TaskScheduler:
    return scheduler


async def start_scheduler():
    scheduler.start()


def sync_start_scheduler():
    scheduler.start()
