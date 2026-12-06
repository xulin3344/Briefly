from app.routes.articles import router as articles_router
from app.routes.keywords import router as keywords_router
from app.routes.sources import router as sources_router
from app.routes.system import router as system_router
from app.routes.v2_auth import router as v2_auth_router
from app.routes.v2_directory import router as v2_directory_router
from app.routes.v2_intelligence import router as v2_intelligence_router
from app.routes.v2_mcp import router as v2_mcp_router
from app.routes.v2_media import router as v2_media_router
from app.routes.webhook import router as webhook_router

__all__ = [
    "sources_router",
    "articles_router",
    "keywords_router",
    "system_router",
    "webhook_router",
    "v2_auth_router",
    "v2_directory_router",
    "v2_intelligence_router",
    "v2_media_router",
    "v2_mcp_router",
]
