"""
Compatibility shim delegating webhook scheduling to the single unified TaskScheduler.
Eliminates the legacy duplicate AsyncIOScheduler and un-disposed sync create_engine() leak.
"""

import asyncio

from app.core.logging import get_logger
from app.services.scheduler_service import scheduler

logger = get_logger(__name__)


async def webhook_push_task():
    return await scheduler.webhook_push_task()


def update_webhook_schedule():
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(scheduler.sync_webhook_job())
    except RuntimeError:
        logger.debug("No running loop during update_webhook_schedule; will sync on startup")


def start_webhook_scheduler():
    update_webhook_schedule()


def stop_webhook_scheduler():
    # Lifecycle managed by unified TaskScheduler.stop()
    pass
