"""Async SQLAlchemy engine (SQLite WAL mode + PostgreSQL pool) and safe additive schema bootstrap."""

import os
from sqlalchemy import event, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import declarative_base
from sqlalchemy.pool import NullPool, StaticPool

from app.config import settings

database_url = make_url(settings.DATABASE_URL)

# Ensure parent directory exists for file-backed SQLite DBs
if database_url.drivername.startswith("sqlite") and database_url.database not in (None, "", ":memory:"):
    db_dir = os.path.dirname(os.path.abspath(database_url.database))
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)

engine_kwargs: dict = {
    "echo": settings.DEBUG,
    "pool_pre_ping": True,
}

if database_url.drivername.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"timeout": 30}
    if database_url.database in (None, "", ":memory:"):
        engine_kwargs["poolclass"] = StaticPool
    else:
        engine_kwargs["poolclass"] = NullPool
else:
    engine_kwargs.update(
        {
            "pool_size": 10,
            "max_overflow": 20,
            "pool_recycle": 3600,
            "pool_timeout": 30,
        }
    )

async_engine = create_async_engine(settings.DATABASE_URL, **engine_kwargs)

# Enable WAL mode & foreign keys on SQLite connections for high concurrency
if database_url.drivername.startswith("sqlite"):

    @event.listens_for(async_engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=5000")
        finally:
            cursor.close()


AsyncSessionLocal = async_sessionmaker(
    class_=AsyncSession,
    autocommit=False,
    autoflush=False,
    bind=async_engine,
    expire_on_commit=False,
)

Base = declarative_base()


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


# Safe additive column upgrades for existing v1 SQLite databases
_SQLITE_MIGRATIONS: dict[str, list[tuple[str, str]]] = {
    "rss_sources": [
        ("owner_id", "INTEGER"),
        ("site_url", "VARCHAR(2048)"),
        ("favicon_url", "VARCHAR(2048)"),
        ("folder", "VARCHAR(120) DEFAULT '默认订阅'"),
        ("etag", "VARCHAR(255)"),
        ("last_modified", "VARCHAR(255)"),
        ("poll_interval_minutes", "INTEGER DEFAULT 30"),
        ("next_fetch_at", "DATETIME"),
        ("auto_extract_fulltext", "BOOLEAN DEFAULT 1"),
        ("last_error", "TEXT"),
    ],
    "articles": [
        ("cluster_id", "INTEGER"),
        ("content_html", "TEXT"),
        ("content_markdown", "TEXT"),
        ("fulltext_extracted", "BOOLEAN DEFAULT 0"),
        ("cover_image", "VARCHAR(2048)"),
        ("reading_time_minutes", "INTEGER DEFAULT 1"),
        ("language", "VARCHAR(16)"),
        ("content_hash", "VARCHAR(64)"),
        ("enclosure_url", "VARCHAR(2048)"),
        ("enclosure_type", "VARCHAR(120)"),
        ("is_muted", "BOOLEAN DEFAULT 0"),
        ("matched_rules_json", "TEXT"),
        ("is_ai_filtered", "BOOLEAN DEFAULT 0"),
        ("one_liner", "VARCHAR(300)"),
        ("key_points_json", "TEXT"),
        ("ai_tags_json", "TEXT"),
        ("ai_score", "FLOAT"),
        ("bilingual_blocks_json", "TEXT"),
        ("embedding_json", "TEXT"),
    ],
    "keyword_configs": [
        ("user_id", "INTEGER"),
        ("mode", "VARCHAR(16) DEFAULT 'watch'"),
        ("is_regex", "BOOLEAN DEFAULT 0"),
        ("source_id", "INTEGER"),
        ("auto_favorite", "BOOLEAN DEFAULT 0"),
        ("auto_push", "BOOLEAN DEFAULT 0"),
        ("auto_mark_read", "BOOLEAN DEFAULT 0"),
    ],
    "ai_settings": [
        ("user_id", "INTEGER"),
        ("smart_model", "VARCHAR(100)"),
        ("embedding_model", "VARCHAR(100)"),
        ("interest_profile", "TEXT"),
        ("target_language", "VARCHAR(16) DEFAULT 'zh-CN'"),
        ("auto_triage", "BOOLEAN DEFAULT 1"),
        ("tts_provider", "VARCHAR(32) DEFAULT 'edge'"),
        ("tts_voice", "VARCHAR(64) DEFAULT 'zh-CN-XiaoxiaoNeural'"),
    ],
    "webhook_configs": [
        ("user_id", "INTEGER"),
        ("push_briefing", "BOOLEAN DEFAULT 1"),
    ],
}


async def _apply_sqlite_additive_migrations(conn) -> None:
    for table_name, columns in _SQLITE_MIGRATIONS.items():
        res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
        existing = {row[1] for row in res.fetchall()}
        if not existing:
            continue
        for col_name, col_ddl in columns:
            if col_name not in existing:
                await conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))


async def ensure_default_user() -> None:
    """Ensure local admin user (id=1) exists in single_user mode for seamless local operation."""
    from sqlalchemy import select
    from app.models.user import User

    async with AsyncSessionLocal() as session:
        existing = await session.execute(select(User).where(User.id == 1))
        if existing.scalar_one_or_none() is None:
            session.add(
                User(
                    id=1,
                    username="local",
                    email="local@briefly.app",
                    display_name="Local Reader",
                    role="admin",
                    is_active=True,
                )
            )
            await session.commit()


async def init_db():
    from app.models import (  # noqa: F401
        ai_filter_config,
        ai_settings,
        article,
        briefing,
        directory_feed,
        keyword,
        rss_source,
        story_cluster,
        user,
        user_state,
        webhook_config,
    )

    os.makedirs(settings.MEDIA_CACHE_DIR, exist_ok=True)
    os.makedirs(settings.AUDIO_CACHE_DIR, exist_ok=True)

    async with async_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if database_url.drivername.startswith("sqlite"):
            await _apply_sqlite_additive_migrations(conn)

    if settings.AUTH_MODE == "single_user":
        await ensure_default_user()
