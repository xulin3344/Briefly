"""
Signed Anti-Hotlink Media & Image Proxy Service.
- Solves WeChat (mmbiz.qpic.cn), Zhihu, Juejin, and Bilibili hotlink 403s
- Unifies external image domains for WeChat Mini Program HTTPS domain whitelisting
- Gracefully handles .ico favicons served as application/octet-stream or missing /favicon.ico (no 502 noise)
"""

import hashlib
import os
from typing import Optional
from urllib.parse import quote, urlparse

import httpx

from app.config import settings
from app.core.logging import get_logger
from app.core.security import sign_proxy_url, verify_proxy_signature
from app.core.url_safety import UnsafeURLError, validate_external_url

logger = get_logger(__name__)

MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MB cap

_REFERER_RULES = {
    "mmbiz.qpic.cn": "https://mp.weixin.qq.com/",
    "mmbiz.qlogo.cn": "https://mp.weixin.qq.com/",
    "zhimg.com": "https://www.zhihu.com/",
    "hdslb.com": "https://www.bilibili.com/",
    "juejin.byteimg.com": "https://juejin.cn/",
    "sspai.com": "https://sspai.com/",
    "sinaimg.cn": "https://weibo.com/",
}

# Minimal 1x1 transparent PNG returned when an optional /favicon.ico is missing (keeps browser console clean)
_FALLBACK_FAVICON_SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">'
    b'<rect width="24" height="24" rx="6" fill="#0f766e" fill-opacity="0.14"/>'
    b'<circle cx="12" cy="12" r="4" fill="#0f766e"/></svg>'
)


def build_signed_proxy_url(original_url: Optional[str]) -> Optional[str]:
    if not original_url:
        return None
    parsed = urlparse(original_url)
    if parsed.scheme not in {"http", "https"}:
        return None
    sig = sign_proxy_url(original_url)
    return f"/api/v2/media/proxy?url={quote(original_url, safe='')}&sig={sig}"


def _pick_referer(target_url: str) -> str:
    host = (urlparse(target_url).hostname or "").lower()
    for suffix, referer in _REFERER_RULES.items():
        if host == suffix or host.endswith("." + suffix):
            return referer
    parsed = urlparse(target_url)
    return f"{parsed.scheme}://{parsed.netloc}/"


def _is_favicon_url(url: str) -> bool:
    path = (urlparse(url).path or "").lower()
    return path.endswith(".ico") or "favicon" in path


def _detect_image_mime(raw_bytes: bytes, header_mime: str, target_url: str) -> Optional[str]:
    if header_mime.startswith("image/"):
        return header_mime
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw_bytes.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    if raw_bytes.startswith((b"\x00\x00\x01\x00", b"\x00\x00\x02\x00")):
        return "image/x-icon"
    if b"<svg" in raw_bytes[:256].lower():
        return "image/svg+xml"
    if _is_favicon_url(target_url) and header_mime in {"application/octet-stream", "binary/octet-stream"}:
        return "image/x-icon"
    return None


async def fetch_proxied_image(target_url: str, sig: str) -> tuple[bytes, str]:
    """Verify HMAC signature & SSRF safety, fetch image with anti-hotlink headers, and cache on disk."""
    if not verify_proxy_signature(target_url, sig):
        raise PermissionError("无效的媒体代理签名")

    try:
        safe_url = validate_external_url(target_url)
    except UnsafeURLError as exc:
        raise PermissionError(str(exc)) from exc

    os.makedirs(settings.MEDIA_CACHE_DIR, exist_ok=True)
    cache_key = hashlib.sha256(safe_url.encode("utf-8")).hexdigest()
    data_path = os.path.join(settings.MEDIA_CACHE_DIR, f"{cache_key}.bin")
    meta_path = os.path.join(settings.MEDIA_CACHE_DIR, f"{cache_key}.mime")

    if os.path.exists(data_path) and os.path.exists(meta_path):
        with open(data_path, "rb") as f_data, open(meta_path, "r", encoding="utf-8") as f_meta:
            return f_data.read(), f_meta.read().strip() or "image/jpeg"

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Referer": _pick_referer(safe_url),
        "Accept": "image/avif,image/webp,image/apng,image/x-icon,image/*,*/*;q=0.8",
    }

    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            resp = await client.get(safe_url, headers=headers)
            resp.raise_for_status()
            header_mime = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            raw_bytes = resp.content
    except Exception:
        if _is_favicon_url(safe_url):
            return _FALLBACK_FAVICON_SVG, "image/svg+xml"
        raise

    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ValueError("图片体积超过 8MB 限制")

    detected_mime = _detect_image_mime(raw_bytes, header_mime, safe_url)
    if not detected_mime:
        if _is_favicon_url(safe_url):
            return _FALLBACK_FAVICON_SVG, "image/svg+xml"
        raise ValueError(f"仅允许代理图片资源，收到: {header_mime or 'unknown'}")

    try:
        with open(data_path, "wb") as f_data, open(meta_path, "w", encoding="utf-8") as f_meta:
            f_data.write(raw_bytes)
            f_meta.write(detected_mime)
    except OSError as exc:
        logger.debug("Media cache write skipped: %s", exc)

    return raw_bytes, detected_mime
