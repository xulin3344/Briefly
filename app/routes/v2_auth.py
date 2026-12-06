"""
v2 Multi-Tenant Auth & Cross-Device Incremental Sync API.
Supports Email/Password JWT, WeChat Mini Program wx.login (code2session + UnionID),
single_user zero-friction local mode, and cursor-based state delta sync for Mobile App / MiniApp.
"""

from datetime import datetime, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.auth import get_current_user
from app.core.logging import get_logger
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.models import Article, User, UserArticleState, get_db

logger = get_logger(__name__)
router = APIRouter(prefix="/api/v2/auth", tags=["v2 认证与跨端同步"])


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    email: Optional[str] = Field(None, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: Optional[str] = Field(None, max_length=120)


class LoginRequest(BaseModel):
    username: str
    password: str


class WeChatLoginRequest(BaseModel):
    code: str = Field(..., min_length=4, description="微信小程序 wx.login 获取的临时 code")
    nickname: Optional[str] = None
    avatar_url: Optional[str] = None


class RefreshRequest(BaseModel):
    refresh_token: str


class ProfileUpdateRequest(BaseModel):
    display_name: Optional[str] = Field(None, max_length=120)
    interest_profile: Optional[str] = None
    preferred_language: Optional[str] = Field(None, max_length=16)


def _serialize_user(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "display_name": user.display_name,
        "avatar_url": user.avatar_url,
        "role": user.role,
        "interest_profile": user.interest_profile or "",
        "preferred_language": user.preferred_language,
        "has_wechat": bool(user.wechat_openid),
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _issue_tokens(user: User) -> dict:
    return {
        "access_token": create_access_token(user.id, role=user.role),
        "refresh_token": create_refresh_token(user.id),
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "user": _serialize_user(user),
    }


@router.get("/mode")
async def get_auth_mode():
    return {
        "auth_mode": settings.AUTH_MODE,
        "api_auth_enabled": settings.API_AUTH_ENABLED,
        "wechat_enabled": bool(settings.WECHAT_APP_ID and settings.WECHAT_APP_SECRET),
    }


@router.post("/register", status_code=201)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)):
    uname = payload.username.strip().lower()
    existing = await db.execute(select(User).where(User.username == uname))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="用户名已被占用")

    if payload.email:
        email_check = await db.execute(select(User).where(User.email == payload.email.strip().lower()))
        if email_check.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="该邮箱已注册")

    user = User(
        username=uname,
        email=payload.email.strip().lower() if payload.email else None,
        password_hash=hash_password(payload.password),
        display_name=(payload.display_name or uname).strip(),
        role="user",
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return _issue_tokens(user)


@router.post("/login")
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    identifier = payload.username.strip().lower()
    res = await db.execute(
        select(User).where((User.username == identifier) | (User.email == identifier))
    )
    user = res.scalar_one_or_none()
    if not user or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户名或密码错误")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已禁用")
    return _issue_tokens(user)


@router.post("/wechat-login")
async def wechat_miniapp_login(payload: WeChatLoginRequest, db: AsyncSession = Depends(get_db)):
    """Exchange WeChat Mini Program js_code for openid/unionid and issue cross-platform JWT tokens."""
    if not settings.WECHAT_APP_ID or not settings.WECHAT_APP_SECRET:
        raise HTTPException(
            status_code=501,
            detail="服务端尚未配置 WECHAT_APP_ID / WECHAT_APP_SECRET，请先在环境变量中配置微信小程序密钥",
        )

    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(
            "https://api.weixin.qq.com/sns/jscode2session",
            params={
                "appid": settings.WECHAT_APP_ID,
                "secret": settings.WECHAT_APP_SECRET,
                "js_code": payload.code,
                "grant_type": "authorization_code",
            },
        )
        data = resp.json()

    openid = data.get("openid")
    unionid = data.get("unionid")
    if not openid:
        raise HTTPException(
            status_code=400,
            detail=f"微信登录失败: {data.get('errmsg', 'invalid code')}",
        )

    # Prefer UnionID lookup so Mini Program and Mobile App share one unified user identity
    user = None
    if unionid:
        res = await db.execute(select(User).where(User.wechat_unionid == unionid))
        user = res.scalar_one_or_none()
    if user is None:
        res = await db.execute(select(User).where(User.wechat_openid == openid))
        user = res.scalar_one_or_none()

    if user is None:
        user = User(
            username=f"wx_{openid[:12].lower()}",
            display_name=payload.nickname or "微信读者",
            avatar_url=payload.avatar_url,
            wechat_openid=openid,
            wechat_unionid=unionid,
            role="user",
            is_active=True,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
    elif unionid and not user.wechat_unionid:
        user.wechat_unionid = unionid
        await db.commit()

    return _issue_tokens(user)


@router.post("/refresh")
async def refresh_token(payload: RefreshRequest, db: AsyncSession = Depends(get_db)):
    decoded = decode_token(payload.refresh_token, expected_type="refresh")
    if not decoded or not decoded.get("sub"):
        raise HTTPException(status_code=401, detail="刷新令牌无效或已过期")
    user = await db.get(User, int(decoded["sub"]))
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="用户不存在或已禁用")
    return _issue_tokens(user)


@router.get("/me")
async def get_profile(user: User = Depends(get_current_user)):
    return _serialize_user(user)


@router.put("/me")
async def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.display_name is not None:
        user.display_name = payload.display_name.strip() or user.display_name
    if payload.interest_profile is not None:
        user.interest_profile = payload.interest_profile.strip()
    if payload.preferred_language is not None:
        user.preferred_language = payload.preferred_language.strip() or "zh-CN"
    await db.commit()
    await db.refresh(user)
    return _serialize_user(user)


@router.get("/sync")
async def incremental_state_sync(
    updated_after: Optional[str] = Query(None, description="ISO8601 游标时间戳，用于移动端/小程序增量拉取"),
    limit: int = Query(200, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Cursor-based delta sync endpoint powering offline SQLite caches on Mobile App & WeChat Mini Program."""
    query = select(UserArticleState).where(UserArticleState.user_id == user.id)
    if updated_after:
        try:
            cursor_dt = datetime.fromisoformat(updated_after.replace("Z", "+00:00"))
            query = query.where(UserArticleState.updated_at > cursor_dt)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="updated_after 时间格式无效") from exc

    query = query.order_by(UserArticleState.updated_at.asc()).limit(limit)
    res = await db.execute(query)
    states = list(res.scalars().all())

    # Fallback: if no UserArticleState rows exist yet in single_user mode, expose article flags directly
    items = [
        {
            "article_id": s.article_id,
            "is_read": s.is_read,
            "is_favorite": s.is_favorite,
            "is_archived": s.is_archived,
            "read_progress": s.read_progress,
            "updated_at": s.updated_at.isoformat() if s.updated_at else None,
        }
        for s in states
    ]
    next_cursor = items[-1]["updated_at"] if items else datetime.now(timezone.utc).isoformat()
    return {
        "server_time": datetime.now(timezone.utc).isoformat(),
        "next_cursor": next_cursor,
        "count": len(items),
        "states": items,
    }
