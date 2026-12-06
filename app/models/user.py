"""Multi-tenant User model supporting Email/Password, WeChat Mini Program/Open Platform, and Apple Sign-In."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(100), unique=True, index=True, nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=True)
    password_hash = Column(String(255), nullable=True)
    display_name = Column(String(120), nullable=False, default="Reader")
    avatar_url = Column(String(1024), nullable=True)
    role = Column(String(32), nullable=False, default="user")  # admin | user
    is_active = Column(Boolean, nullable=False, default=True)

    # Cross-platform identity bindings (WeChat Mini Program + Mobile App UnionID + iOS Apple)
    wechat_openid = Column(String(128), unique=True, index=True, nullable=True)
    wechat_unionid = Column(String(128), unique=True, index=True, nullable=True)
    apple_sub = Column(String(128), unique=True, index=True, nullable=True)

    # Personalization for AI Intelligence Engine
    interest_profile = Column(Text, nullable=True, comment="用户关注方向与偏好描述，驱动 AI 价值打分")
    preferred_language = Column(String(16), nullable=False, default="zh-CN")

    created_at = Column(DateTime(timezone=True), default=_utcnow)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    def __repr__(self) -> str:
        return f"<User(id={self.id}, username='{self.username}', role='{self.role}')>"
