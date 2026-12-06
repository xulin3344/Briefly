"""
Authentication & Multi-Tenant Identity Dependencies.

Supports:
1. Optional global API Key (X-API-Key)
2. Bearer JWT Access Token (Web, WeChat Mini Program, Mobile App)
3. Seamless single_user mode fallback (auto-admin id=1) for zero-friction local self-hosting
"""

import secrets
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logging import get_logger
from app.core.security import decode_token
from app.models import User, get_db

logger = get_logger(__name__)

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)
bearer_scheme = HTTPBearer(auto_error=False)


class AuthConfig:
    PUBLIC_PATHS = {
        "/",
        "/docs",
        "/redoc",
        "/openapi.json",
        "/index.html",
        "/config.html",
        "/api/health",
        "/api/v2/auth/login",
        "/api/v2/auth/register",
        "/api/v2/auth/wechat-login",
        "/api/v2/auth/refresh",
        "/api/v2/auth/mode",
    }

    PUBLIC_PREFIXES = [
        "/static/",
        "/assets/",
        "/api/v2/media/",
    ]


def is_public_path(path: str) -> bool:
    if path in AuthConfig.PUBLIC_PATHS:
        return True
    for prefix in AuthConfig.PUBLIC_PREFIXES:
        if path.startswith(prefix):
            return True
    return False


async def verify_api_key(api_key: Optional[str] = Depends(api_key_header)) -> bool:
    if not settings.API_AUTH_ENABLED:
        return True

    if not settings.API_AUTH_KEY:
        logger.warning("API authentication enabled but API_AUTH_KEY is not configured")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="API authentication not properly configured",
        )

    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing API Key. Please provide X-API-Key header.",
        )

    if not secrets.compare_digest(api_key, settings.API_AUTH_KEY):
        logger.warning("Invalid API Key attempt")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid API Key",
        )

    return True


def generate_api_key() -> str:
    return secrets.token_hex(32)


async def _get_or_create_local_admin(db: AsyncSession) -> User:
    result = await db.execute(select(User).where(User.id == 1))
    user = result.scalar_one_or_none()
    if user is None:
        user = User(
            id=1,
            username="local",
            email="local@briefly.app",
            display_name="Local Reader",
            role="admin",
            is_active=True,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
    return user


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    api_key: Optional[str] = Depends(api_key_header),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Resolve authenticated user from Bearer JWT, API Key, or single_user default admin."""
    if credentials and credentials.credentials:
        payload = decode_token(credentials.credentials, expected_type="access")
        if payload and payload.get("sub"):
            user = await db.get(User, int(payload["sub"]))
            if user and user.is_active:
                return user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="无效或已过期的访问令牌",
        )

    if settings.API_AUTH_ENABLED:
        await verify_api_key(api_key)
        return await _get_or_create_local_admin(db)

    if settings.AUTH_MODE == "single_user":
        return await _get_or_create_local_admin(db)

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="请先登录（需要 Bearer Token）",
    )


class AuthMiddleware:
    """ASGI middleware enforcing API Key or JWT Bearer when protection is enabled."""

    def __init__(self, app=None):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = scope.get("method", "GET")
        if method == "OPTIONS" or is_public_path(path) or not path.startswith("/api"):
            await self.app(scope, receive, send)
            return

        if not settings.API_AUTH_ENABLED and settings.AUTH_MODE == "single_user":
            await self.app(scope, receive, send)
            return

        headers = {k.lower(): v for k, v in scope.get("headers", [])}
        auth_header = headers.get(b"authorization", b"").decode("utf-8", errors="ignore")
        api_key = headers.get(b"x-api-key", b"").decode("utf-8", errors="ignore")

        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
            if decode_token(token, expected_type="access"):
                await self.app(scope, receive, send)
                return

        if settings.API_AUTH_ENABLED and settings.API_AUTH_KEY and api_key:
            if secrets.compare_digest(api_key, settings.API_AUTH_KEY):
                await self.app(scope, receive, send)
                return

        await self._send_error(send, 401, "Unauthorized: Missing or invalid credentials")

    async def _send_error(self, send, status_code: int, message: str):
        await send(
            {
                "type": "http.response.start",
                "status": status_code,
                "headers": [[b"content-type", b"application/json"]],
            }
        )
        await send(
            {
                "type": "http.response.body",
                "body": f'{{"success": false, "detail": "{message}"}}'.encode("utf-8"),
            }
        )


async def require_auth(authenticated: bool = Depends(verify_api_key)):
    return authenticated
