"""Dual-mode Keyword Rule model supporting Watchlist (雷达关注) & Mute (降噪屏蔽), regex, and automated actions."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class KeywordConfig(Base):
    __tablename__ = "keyword_configs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    keyword = Column(String(255), nullable=False, index=True, comment="关键词或正则表达式")
    mode = Column(String(16), nullable=False, default="watch", comment="规则模式: watch(关注雷达) | mute(降噪屏蔽)")
    is_regex = Column(Boolean, nullable=False, default=False, comment="是否启用正则匹配")
    source_id = Column(Integer, ForeignKey("rss_sources.id", ondelete="CASCADE"), nullable=True, comment="限定特定订阅源(可选)")
    auto_favorite = Column(Boolean, nullable=False, default=False, comment="命中后自动收藏")
    auto_push = Column(Boolean, nullable=False, default=False, comment="命中后自动推送 Webhook")
    auto_mark_read = Column(Boolean, nullable=False, default=False, comment="命中后自动标已读(常配合 mute)")

    enabled = Column(Boolean, default=True, comment="是否启用该规则")
    match_count = Column(Integer, default=0, comment="匹配次数统计")
    created_at = Column(DateTime(timezone=True), default=_utcnow, comment="创建时间")
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, comment="更新时间")

    def __repr__(self) -> str:
        return f"<KeywordConfig(id={self.id}, mode='{self.mode}', keyword='{self.keyword}', enabled={self.enabled})>"
