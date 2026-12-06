"""
Signed Anti-Hotlink Media & Image Proxy Service.
Solves WeChat (mmbiz.qpic.cn), Zhihu, Juejin, and Bilibili hotlink 403s AND WeChat Mini Program
strict HTTPS domain whitelisting by serving all external article images from a single signed domain.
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
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }

    async with httpx.AsyncClient(timeout=20, follow_redirects=True) as client:
        resp = await client.get(safe_url, headers=headers)
        resp.raise_for_status()
        content_type = (resp.headers.get("content-type") or "image/jpeg").split(";")[0].strip().lower()
        if not content_type.startswith("image/"):
            raise ValueError(f"仅允许代理图片资源，收到: {content_type}")
        raw_bytes = resp.content
        if len(raw_bytes) > MAX_IMAGE_BYTES:
            raise ValueError("图片体积超过 8MB 限制")

    try:
        with open(data_path, "wb") as f_data, open(meta_path, "w", encoding="utf-8") as f_meta:
            f_data.write(raw_bytes)
            f_meta.write(content_type)
    except OSError as exc:
        logger.debug("Media cache write skipped: %s", exc)

    return raw_bytes, content_type
