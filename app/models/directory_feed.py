"""DirectoryFeed model storing curated & auto-synced authoritative RSS/Atom/Podcast/RSSHub sources."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DirectoryFeed(Base):
    __tablename__ = "directory_feeds"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False, index=True)
    url = Column(String(2048), nullable=False, unique=True, index=True)
    site_url = Column(String(2048), nullable=True)
    category = Column(String(80), nullable=False, index=True, default="科技综合")
    description = Column(Text, nullable=True)
    language = Column(String(16), nullable=False, default="zh", index=True)  # zh | en
    media_type = Column(String(24), nullable=False, default="article", index=True)  # article | podcast | radar
    tags_json = Column(Text, nullable=True)
    authority_score = Column(Integer, nullable=False, default=80, index=True)  # 1-100
    is_featured = Column(Boolean, nullable=False, default=False)
    origin = Column(String(64), nullable=False, default="curated")  # curated | opml-sync
    is_healthy = Column(Boolean, nullable=False, default=True)
    last_verified_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow)

    def __repr__(self) -> str:
        return f"<DirectoryFeed(id={self.id}, category='{self.category}', name='{self.name}')>"
