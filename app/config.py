import os
from functools import lru_cache
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """
    Application configuration loaded from environment and .env file.
    Supports dual-mode operation: single_user (local self-hosted) and multi_tenant (cloud/miniapp/app).
    """

    # Runtime Mode
    AUTH_MODE: str = "single_user"  # single_user | multi_tenant
    WORKER_MODE: str = "embedded"  # embedded | external

    # API Keys & AI Endpoints
    OPENAI_API_KEY: str = ""
    OPENAI_BASE_URL: str = ""
    ZHIPUAI_API_KEY: str = ""
    ZHIPUAI_BASE_URL: str = "https://open.bigmodel.cn/api/paas/v4"

    # Database (SQLite local default, PostgreSQL + pgvector in cloud)
    DATABASE_URL: str = "sqlite+aiosqlite:///./data/briefly.db"
    REDIS_URL: str = ""

    # Media & Audio Storage
    MEDIA_CACHE_DIR: str = "./data/media"
    AUDIO_CACHE_DIR: str = "./data/audio"

    # Server
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    DEBUG: bool = False

    # RSS Fetcher & Full-Text Ingestion
    FETCH_INTERVAL_MINUTES: int = 30
    FETCH_CONCURRENCY: int = 10
    REQUEST_TIMEOUT: int = 25
    MAX_RETRY_ATTEMPTS: int = 3
    RETRY_MIN_WAIT: int = 2
    RETRY_MAX_WAIT: int = 10
    DESCRIPTION_MAX_LENGTH: int = 500
    AUTO_EXTRACT_FULLTEXT: bool = True
    RSSHUB_BASE_URL: str = "https://rsshub.app"

    # Article Retention (Never wipe user data silently!)
    ARTICLE_CACHE_DAYS: int = 30
    FETCH_TODAY_ONLY: bool = False
    AUTO_CLEANUP_ENABLED: bool = True
    CLEANUP_DAYS: int = 60

    # Auto Reset (Disabled by default to prevent silent data destruction)
    AUTO_RESET_ENABLED: bool = False
    AUTO_RESET_HOUR: int = 4

    # AI Tiered Routing
    AI_MODEL: str = "glm-4-flash"
    AI_SMART_MODEL: str = "glm-4-plus"
    AI_EMBEDDING_MODEL: str = "embedding-3"
    MAX_SUMMARY_LENGTH: int = 150

    # Podcast Audio (TTS)
    TTS_PROVIDER: str = "edge"  # edge | openai
    TTS_VOICE: str = "zh-CN-XiaoxiaoNeural"

    # WeChat Mini Program / Open Platform
    WECHAT_APP_ID: str = ""
    WECHAT_APP_SECRET: str = ""

    # Webhook
    WEBHOOK_ENABLED: bool = False
    WEBHOOK_URL: str = ""

    # CORS
    ALLOWED_ORIGINS: str = (
        "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173,http://127.0.0.1:5173"
    )

    # Security & Auth
    API_AUTH_ENABLED: bool = False
    API_AUTH_KEY: str = ""
    SECRET_KEY: str = "briefly-default-secret-key-change-in-production"
    ENCRYPTION_KEY: str = ""
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    ALLOW_PRIVATE_NETWORK_URLS: bool = False

    model_config = SettingsConfigDict(
        env_file=os.path.join(os.path.dirname(__file__), "..", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("PORT")
    @classmethod
    def validate_port(cls, v: int) -> int:
        if not 1 <= v <= 65535:
            raise ValueError("PORT must be between 1 and 65535")
        return v

    @field_validator("FETCH_INTERVAL_MINUTES")
    @classmethod
    def validate_fetch_interval(cls, v: int) -> int:
        if v < 1:
            raise ValueError("FETCH_INTERVAL_MINUTES must be at least 1")
        return v

    @field_validator("REQUEST_TIMEOUT")
    @classmethod
    def validate_timeout(cls, v: int) -> int:
        if v < 5:
            raise ValueError("REQUEST_TIMEOUT must be at least 5 seconds")
        return v

    @field_validator("AUTH_MODE")
    @classmethod
    def validate_auth_mode(cls, v: str) -> str:
        allowed = {"single_user", "multi_tenant"}
        if v not in allowed:
            raise ValueError(f"AUTH_MODE must be one of {allowed}")
        return v

    def validate_for_production(self) -> list[str]:
        warnings_list: list[str] = []
        if self.DEBUG:
            warnings_list.append("DEBUG mode should be disabled in production")
        if self.SECRET_KEY == "briefly-default-secret-key-change-in-production":
            warnings_list.append("SECRET_KEY is using the default value; rotate in production")
        if not self.API_AUTH_ENABLED and self.AUTH_MODE == "single_user":
            warnings_list.append("API authentication is disabled (single_user local mode)")
        if "*" in self.ALLOWED_ORIGINS:
            warnings_list.append("CORS allows all origins - this is a security risk")
        return warnings_list


@lru_cache()
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
