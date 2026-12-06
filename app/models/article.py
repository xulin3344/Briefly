"""Upgraded Article model with sanitized full-text HTML/Markdown, structured AI triage, embeddings, and clustering."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import relationship

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Article(Base):
    __tablename__ = "articles"

    id = Column(Integer, primary_key=True, index=True)
    source_id = Column(Integer, ForeignKey("rss_sources.id", ondelete="CASCADE"), nullable=False, index=True)
    cluster_id = Column(Integer, ForeignKey("story_clusters.id", ondelete="SET NULL"), nullable=True, index=True)

    # Core metadata
    guid = Column(String(2048), nullable=False, index=True)
    title = Column(String(500), nullable=False)
    link = Column(String(2048), nullable=False)
    description = Column(Text, nullable=True, comment="清洗后的纯文本简介")
    content = Column(Text, nullable=True, comment="纯文本全文内容")
    content_html = Column(Text, nullable=True, comment="nh3 安全清洗后的富文本 HTML")
    content_markdown = Column(Text, nullable=True, comment="标准化 Markdown 正文")
    fulltext_extracted = Column(Boolean, default=False, nullable=False, comment="是否已通过全文抽取补全")
    cover_image = Column(String(2048), nullable=True, comment="封面图 URL")
    author = Column(String(255), nullable=True)
    published_at = Column(DateTime(timezone=True), nullable=True, index=True)
    reading_time_minutes = Column(Integer, default=1, nullable=False)
    language = Column(String(16), nullable=True)
    content_hash = Column(String(64), nullable=True, index=True)

    # Audio / Podcast RSS enclosure
    enclosure_url = Column(String(2048), nullable=True)
    enclosure_type = Column(String(120), nullable=True)

    # Rule & AI Filtering State
    is_filtered = Column(Boolean, default=False, comment="命中关注雷达/关键词规则")
    is_muted = Column(Boolean, default=False, nullable=False, comment="被屏蔽规则降噪隐藏")
    matched_rules_json = Column(Text, nullable=True, comment="命中的规则列表 JSON")
    is_ai_filtered = Column(Boolean, default=False, comment="是否被 AI 筛选折叠")

    # Structured AI Intelligence Artifacts
    has_summary = Column(Boolean, default=False)
    one_liner = Column(String(300), nullable=True, comment="一句话核心结论")
    summary = Column(Text, nullable=True)
    key_points_json = Column(Text, nullable=True, comment="结构化核心要点 JSON 数组")
    ai_tags_json = Column(Text, nullable=True, comment="AI 自动标签 JSON 数组")
    ai_score = Column(Float, nullable=True, index=True, comment="AI 价值评分 0-10")
    bilingual_blocks_json = Column(Text, nullable=True, comment="双语对照段落缓存 JSON")
    embedding_json = Column(Text, nullable=True, comment="文章语义向量 JSON")

    # Single-user convenience flags (mirrored with UserArticleState for user_id=1)
    is_read = Column(Boolean, default=False)
    is_favorite = Column(Boolean, default=False)

    # Timestamps
    fetched_at = Column(DateTime(timezone=True), default=_utcnow)
    created_at = Column(DateTime(timezone=True), default=_utcnow)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    source = relationship("RSSSource", back_populates="articles")
    cluster = relationship("StoryCluster", back_populates="articles")

    __table_args__ = (
        Index("idx_source_published", "source_id", "published_at"),
        Index("idx_filtered_read", "is_filtered", "is_read"),
        Index("idx_source_filtered", "source_id", "is_filtered"),
        Index("idx_score_published", "ai_score", "published_at"),
        {"sqlite_autoincrement": True},
    )

    def __repr__(self) -> str:
        return f"<Article(id={self.id}, title='{self.title[:50]}...')>"
