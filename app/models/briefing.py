"""Daily AI Intelligence Briefing (text + audio podcast) and deduplicated Webhook DeliveryLog."""

from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, ForeignKey, Index, Integer, String, Text

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DailyBriefing(Base):
    """Curated daily briefing combining top story clusters + optional commute podcast MP3."""

    __tablename__ = "daily_briefings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    briefing_date = Column(String(16), nullable=False, index=True)  # YYYY-MM-DD
    edition = Column(String(32), nullable=False, default="morning")  # morning | evening | custom
    title = Column(String(255), nullable=False)
    executive_summary = Column(Text, nullable=False)
    stories_json = Column(Text, nullable=False, default="[]")
    podcast_script = Column(Text, nullable=True)
    audio_filename = Column(String(255), nullable=True)
    audio_duration_seconds = Column(Integer, nullable=True)
    article_count = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), default=_utcnow)


class DeliveryLog(Base):
    """Tracks every sent article/briefing per webhook to guarantee zero duplicate spam."""

    __tablename__ = "delivery_logs"

    id = Column(Integer, primary_key=True, index=True)
    webhook_config_id = Column(Integer, ForeignKey("webhook_configs.id", ondelete="CASCADE"), nullable=False, index=True)
    article_id = Column(Integer, ForeignKey("articles.id", ondelete="CASCADE"), nullable=True, index=True)
    briefing_id = Column(Integer, ForeignKey("daily_briefings.id", ondelete="CASCADE"), nullable=True, index=True)
    channel = Column(String(50), nullable=False, default="webhook")
    status = Column(String(32), nullable=False, default="sent")  # sent | failed
    error_message = Column(Text, nullable=True)
    delivered_at = Column(DateTime(timezone=True), default=_utcnow, index=True)

    __table_args__ = (
        Index("idx_delivery_dedup", "webhook_config_id", "article_id", "status"),
    )
