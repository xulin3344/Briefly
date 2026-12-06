"""Multi-tenant user subscription, incremental article state sync, and Readwise-grade highlights."""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UserSubscription(Base):
    """Maps users to shared or private RSS sources with custom folders."""

    __tablename__ = "user_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    source_id = Column(Integer, ForeignKey("rss_sources.id", ondelete="CASCADE"), nullable=False, index=True)
    custom_name = Column(String(255), nullable=True)
    folder = Column(String(120), nullable=False, default="默认订阅")
    muted = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), default=_utcnow)

    __table_args__ = (
        UniqueConstraint("user_id", "source_id", name="uq_user_source_sub"),
    )


class UserArticleState(Base):
    """Per-user read/favorite/archive/progress state supporting cursor-based cross-device sync."""

    __tablename__ = "user_article_states"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    article_id = Column(Integer, ForeignKey("articles.id", ondelete="CASCADE"), nullable=False, index=True)

    is_read = Column(Boolean, nullable=False, default=False)
    is_favorite = Column(Boolean, nullable=False, default=False)
    is_archived = Column(Boolean, nullable=False, default=False)
    read_progress = Column(Float, nullable=False, default=0.0)
    read_at = Column(DateTime(timezone=True), nullable=True)
    starred_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, index=True)

    __table_args__ = (
        UniqueConstraint("user_id", "article_id", name="uq_user_article_state"),
        Index("idx_user_state_sync", "user_id", "updated_at"),
    )


class Highlight(Base):
    """Text highlights and personal annotations syncable to Obsidian / Notion / Feishu."""

    __tablename__ = "highlights"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    article_id = Column(Integer, ForeignKey("articles.id", ondelete="CASCADE"), nullable=False, index=True)

    quote = Column(Text, nullable=False)
    note = Column(Text, nullable=True)
    color = Column(String(24), nullable=False, default="amber")  # amber | teal | rose | sky
    location = Column(String(255), nullable=True)

    created_at = Column(DateTime(timezone=True), default=_utcnow)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    __table_args__ = (
        Index("idx_highlights_user_article", "user_id", "article_id"),
    )
