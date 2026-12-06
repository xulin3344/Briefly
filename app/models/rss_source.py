"""Upgraded RSSSource model with ETag/Last-Modified conditional GET, adaptive polling, folders, and owner scoping."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RSSSource(Base):
    __tablename__ = "rss_sources"

    id = Column(Integer, primary_key=True, index=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(255), nullable=False, comment="RSS 源名称")
    url = Column(String(2048), nullable=False, unique=True, index=True, comment="RSS 订阅 URL")
    site_url = Column(String(2048), nullable=True, comment="原站首页 URL")
    favicon_url = Column(String(2048), nullable=True, comment="站点图标 URL")
    folder = Column(String(120), nullable=False, default="默认订阅", comment="订阅分组")
    description = Column(String(500), nullable=True, comment="RSS 源描述")
    enabled = Column(Boolean, default=True, comment="是否启用抓取")

    # Conditional GET & Adaptive Polling
    etag = Column(String(255), nullable=True, comment="HTTP ETag 缓存标识")
    last_modified = Column(String(255), nullable=True, comment="HTTP Last-Modified 头")
    poll_interval_minutes = Column(Integer, nullable=False, default=30, comment="自适应抓取周期(分钟)")
    next_fetch_at = Column(DateTime(timezone=True), nullable=True, index=True, comment="下次计划抓取时间")
    auto_extract_fulltext = Column(Boolean, nullable=False, default=True, comment="是否自动抽取正文全文")

    last_fetched = Column(DateTime, nullable=True, comment="上次抓取时间")
    fetch_error_count = Column(Integer, default=0, comment="连续抓取失败次数")
    last_error = Column(Text, nullable=True, comment="最近一次抓取错误信息")
    created_at = Column(DateTime, default=_utcnow, comment="创建时间")
    updated_at = Column(DateTime, default=_utcnow, onupdate=_utcnow, comment="更新时间")

    articles = relationship("Article", back_populates="source", cascade="all, delete-orphan")

    def __repr__(self) -> str:
        return f"<RSSSource(id={self.id}, name='{self.name}', url='{self.url}')>"
