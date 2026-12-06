"""StoryCluster model for semantic deduplication and multi-source event aggregation."""

from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import relationship

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class StoryCluster(Base):
    """Groups semantically similar articles covering the same event across multiple feeds."""

    __tablename__ = "story_clusters"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(500), nullable=False, comment="事件聚簇主标题")
    summary = Column(Text, nullable=True, comment="跨源综合视角摘要")
    primary_article_id = Column(Integer, nullable=True, index=True)
    article_count = Column(Integer, nullable=False, default=1)
    avg_score = Column(Float, nullable=False, default=0.0)
    tags_json = Column(Text, nullable=True, comment="JSON 数组标签")
    centroid_vector_json = Column(Text, nullable=True, comment="聚簇质心向量(JSON)")

    first_published_at = Column(DateTime(timezone=True), nullable=True, index=True)
    last_published_at = Column(DateTime(timezone=True), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    articles = relationship("Article", back_populates="cluster")

    def __repr__(self) -> str:
        return f"<StoryCluster(id={self.id}, count={self.article_count}, title='{self.title[:40]}')>"
