"""Upgraded WebhookConfig supporting multiple channels, user scoping, and daily briefing delivery."""

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.models.database import Base


class WebhookConfig(Base):
    __tablename__ = "webhook_configs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    enabled = Column(Boolean, default=False, nullable=False)
    url = Column(String(500), nullable=True)
    platform = Column(String(50), default="generic", nullable=False)  # wecom, dingtalk, feishu, feishu-card, feishu-flow, telegram, generic
    name = Column(String(100), nullable=True)
    description = Column(Text, nullable=True)

    schedule_enabled = Column(Boolean, default=False, nullable=False)
    schedule_frequency = Column(String(20), default="daily", nullable=False)  # hourly, daily, weekly, monthly
    schedule_time = Column(String(10), default="08:30", nullable=False)
    schedule_day_of_week = Column(Integer, default=1, nullable=False)
    schedule_day_of_month = Column(Integer, default=1, nullable=False)
    push_favorites = Column(Boolean, default=True, nullable=False)
    push_filtered = Column(Boolean, default=False, nullable=False)
    push_briefing = Column(Boolean, default=True, nullable=False)

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "user_id": self.user_id,
            "enabled": self.enabled,
            "url": self.url,
            "platform": self.platform,
            "name": self.name,
            "description": self.description,
            "schedule_enabled": self.schedule_enabled,
            "schedule_frequency": self.schedule_frequency,
            "schedule_time": self.schedule_time,
            "schedule_day_of_week": self.schedule_day_of_week,
            "schedule_day_of_month": self.schedule_day_of_month,
            "push_favorites": self.push_favorites,
            "push_filtered": self.push_filtered,
            "push_briefing": self.push_briefing,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
