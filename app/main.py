"""Briefly v2.0 FastAPI Entrypoint (v1 + v2 REST + SSE + Native MCP + React 19 SPA)."""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.core.auth import AuthMiddleware
from app.core.exceptions import register_exception_handlers
from app.core.logging import get_logger, setup_logging
from app.models import init_db
from app.routes import (
    articles_router,
    keywords_router,
    sources_router,
    system_router,
    v2_auth_router,
    v2_directory_router,
    v2_intelligence_router,
    v2_mcp_router,
    v2_media_router,
    webhook_router,
)
from app.services import scheduler

setup_logging(debug=settings.DEBUG)
logger = get_logger(__name__)

STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
DIST_DIR = os.path.join(STATIC_DIR, "dist")


class ImmutableAssetStaticFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


class NoCacheStaticFiles(StaticFiles):
    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return response


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Briefly v2.0 starting up (auth_mode=%s, worker_mode=%s)...", settings.AUTH_MODE, settings.WORKER_MODE)
    await init_db()
    scheduler.start()
    await scheduler.sync_webhook_job()
    logger.info("Briefly v2.0 ready.")
    yield
    logger.info("Briefly v2.0 shutting down...")
    scheduler.stop()


def create_app() -> FastAPI:
    app = FastAPI(
        title="Briefly v2.0 API",
        description="AI 情报引擎 + 沉浸式双语阅读器 + 跨端知识雷达（Web / 微信小程序 / 移动 App / MCP）",
        version="2.0.0",
        docs_url="/docs",
        redoc_url="/redoc",
        lifespan=lifespan,
    )

    allowed_origins = [origin.strip() for origin in settings.ALLOWED_ORIGINS.split(",") if origin.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "Accept", "X-API-Key"],
    )

    # Wire real AuthMiddleware (enforced when AUTH_MODE=multi_tenant or API_AUTH_ENABLED=True)
    app.add_middleware(AuthMiddleware)

    # Mount v2 Vite built assets when available
    assets_dir = os.path.join(DIST_DIR, "assets")
    if os.path.isdir(assets_dir):
        app.mount("/assets", ImmutableAssetStaticFiles(directory=assets_dir), name="web-assets")

    app.mount("/static", NoCacheStaticFiles(directory=STATIC_DIR), name="static")

    # Register v1 (enhanced) + v2 + MCP routers
    app.include_router(sources_router)
    app.include_router(articles_router)
    app.include_router(keywords_router)
    app.include_router(system_router)
    app.include_router(webhook_router)
    app.include_router(v2_auth_router)
    app.include_router(v2_directory_router)
    app.include_router(v2_intelligence_router)
    app.include_router(v2_media_router)
    app.include_router(v2_mcp_router)

    register_exception_handlers(app)

    def _serve_frontend_entry():
        spa_index = os.path.join(DIST_DIR, "index.html")
        if os.path.exists(spa_index):
            return FileResponse(spa_index, headers={"Cache-Control": "no-cache"})
        return FileResponse(os.path.join(STATIC_DIR, "index.html"))

    @app.get("/")
    async def root():
        return _serve_frontend_entry()

    @app.get("/index.html")
    async def index_page():
        return _serve_frontend_entry()

    @app.get("/config.html")
    async def config_page():
        spa_index = os.path.join(DIST_DIR, "index.html")
        if os.path.exists(spa_index):
            return FileResponse(spa_index, headers={"Cache-Control": "no-cache"})
        return FileResponse(os.path.join(STATIC_DIR, "config.html"))

    @app.get("/legacy")
    async def legacy_page():
        return FileResponse(os.path.join(STATIC_DIR, "index.html"))

    return app


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=settings.DEBUG,
    )
