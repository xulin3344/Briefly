"""
v2 Media Proxy & Podcast Audio Streaming Router.
- Signed anti-hotlink image proxy (/api/v2/media/proxy) for Web + WeChat Mini Program + Mobile App
- Safe podcast MP3 streaming (/api/v2/media/audio/{filename}) with path-traversal protection
"""

import os
import re

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response

from app.config import settings
from app.services.media_proxy_service import fetch_proxied_image

router = APIRouter(prefix="/api/v2/media", tags=["v2 媒体代理与播客音频"])

_SAFE_AUDIO_NAME_RE = re.compile(r"^[A-Za-z0-9_\-]+\.mp3$")


@router.get("/proxy")
async def proxy_image(
    url: str = Query(..., description="原始外链图片 URL"),
    sig: str = Query(..., description="服务端 HMAC 签名"),
):
    try:
        img_bytes, content_type = await fetch_proxied_image(url, sig)
        return Response(
            content=img_bytes,
            media_type=content_type,
            headers={
                "Cache-Control": "public, max-age=604800, immutable",
                "X-Content-Type-Options": "nosniff",
            },
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"图片代理拉取失败: {exc}") from exc


@router.get("/audio/{filename}")
async def stream_briefing_audio(filename: str):
    if not _SAFE_AUDIO_NAME_RE.match(filename):
        raise HTTPException(status_code=400, detail="非法音频文件名")

    audio_path = os.path.abspath(os.path.join(settings.AUDIO_CACHE_DIR, filename))
    audio_root = os.path.abspath(settings.AUDIO_CACHE_DIR)
    if not audio_path.startswith(audio_root) or not os.path.exists(audio_path):
        raise HTTPException(status_code=404, detail="播客音频文件不存在")

    return FileResponse(
        path=audio_path,
        media_type="audio/mpeg",
        filename=filename,
        headers={"Cache-Control": "public, max-age=86400"},
    )
