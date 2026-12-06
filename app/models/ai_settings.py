"""AI Settings (tiered models, interest profile, TTS) and Token/Cost Usage Ledger."""

from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text

from app.models.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class AISettings(Base):
    """Per-user or global AI model routing and synthesis settings."""

    __tablename__ = "ai_settings"

    id = Column(Integer, primary_key=True, index=True, default=1)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    api_key = Column(String(500), nullable=True)
    base_url = Column(String(255), nullable=True)
    model = Column(String(100), default="glm-4-flash", comment="高速批处理/分诊模型")
    smart_model = Column(String(100), nullable=True, comment="深度精读/双语/对话强模型")
    embedding_model = Column(String(100), nullable=True, comment="语义向量模型(可选)")
    max_summary_length = Column(Integer, default=150)
    interest_profile = Column(Text, nullable=True, comment="个人关注画像，指导 AI 价值打分")
    target_language = Column(String(16), default="zh-CN", nullable=False)
    auto_triage = Column(Boolean, default=True, nullable=False)
    tts_provider = Column(String(32), default="edge", nullable=False)
    tts_voice = Column(String(64), default="zh-CN-XiaoxiaoNeural", nullable=False)
    enabled = Column(Boolean, default=True)


class AIUsageLog(Base):
    """Tracks token consumption and estimated USD cost per AI operation."""

    __tablename__ = "ai_usage_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    operation = Column(String(40), nullable=False, index=True)  # triage | summary | translate | chat | briefing | embedding
    model = Column(String(100), nullable=False)
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    total_tokens = Column(Integer, nullable=False, default=0)
    estimated_cost_usd = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime(timezone=True), default=_utcnow, index=True)
