"""URL validation, SSRF protection, and RSSHub protocol helpers."""

import ipaddress
import socket
from urllib.parse import urlparse

from app.config import settings


class UnsafeURLError(ValueError):
    """Raised when a URL violates scheme or SSRF network safety rules."""


BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "metadata",
    "169.254.169.254",
    "0.0.0.0",
}


def resolve_rsshub_url(url: str) -> str:
    """Convert rsshub://route shorthand to an HTTPS URL using configured RSSHUB_BASE_URL."""
    trimmed = (url or "").strip()
    if trimmed.lower().startswith("rsshub://"):
        route = trimmed[len("rsshub://") :].lstrip("/")
        base = settings.RSSHUB_BASE_URL.rstrip("/")
        return f"{base}/{route}"
    return trimmed


def sanitize_link_url(url: str | None) -> str:
    """Only permit safe clickable link schemes (http, https, mailto)."""
    if not url:
        return ""
    trimmed = url.strip()
    parsed = urlparse(trimmed)
    if parsed.scheme.lower() in {"http", "https", "mailto"}:
        return trimmed
    return ""


def _is_disallowed_ip(ip_str: str) -> bool:
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    return bool(
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_external_url(url: str, resolve_dns: bool = True) -> str:
    """
    Validate that an external URL uses http(s), contains no embedded credentials,
    and does not point to internal/private/loopback infrastructure (SSRF protection).
    """
    resolved_url = resolve_rsshub_url(url)
    parsed = urlparse(resolved_url)

    if parsed.scheme.lower() not in {"http", "https"}:
        raise UnsafeURLError("仅支持 http 或 https 协议链接")

    if not parsed.hostname:
        raise UnsafeURLError("无效的 URL：缺少主机名")

    if parsed.username or parsed.password:
        raise UnsafeURLError("URL 不允许包含内嵌用户名或密码")

    hostname = parsed.hostname.lower().rstrip(".")

    if settings.ALLOW_PRIVATE_NETWORK_URLS:
        return resolved_url

    if hostname in BLOCKED_HOSTNAMES or hostname.endswith(".local") or hostname.endswith(".internal"):
        raise UnsafeURLError(f"拒绝访问内网或受保护主机: {hostname}")

    # Direct IP literal check
    ip_obj = None
    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if _is_disallowed_ip(hostname):
            raise UnsafeURLError(f"拒绝访问私有或回环 IP 地址: {hostname}")
        return resolved_url

    if resolve_dns:
        try:
            addr_info = socket.getaddrinfo(hostname, parsed.port or 443, type=socket.SOCK_STREAM)
            for _, _, _, _, sockaddr in addr_info:
                ip_str = sockaddr[0]
                if _is_disallowed_ip(ip_str):
                    raise UnsafeURLError(f"目标域名解析到受保护的内网地址 ({hostname})")
        except socket.gaierror:
            # Let downstream HTTP client raise a clean connection/DNS error
            pass

    return resolved_url
