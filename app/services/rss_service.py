"""
v2 RSS & Web Ingestion Engine:
- Conditional GET (ETag / Last-Modified) with 304 fast-path
- SSRF-safe HTTP fetching + rsshub:// protocol resolution
- Off-loop feedparser + tolerant bozo handling
- Sanitized HTML (nh3) + clean plain-text + cover image + reading time + podcast enclosures
- Auto-discovery of feeds from arbitrary website URLs
- Trafilatura full-text extraction for truncated feeds and web clipper
- OPML 2.0 import & export
"""

import asyncio
import hashlib
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Dict, Optional
from urllib.parse import urljoin, urlparse

import feedparser
import httpx
import trafilatura
from bs4 import BeautifulSoup
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from tenacity import (
    before_sleep_log,
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from app.config import settings
from app.core.logging import get_logger
from app.core.sanitizer import (
    detect_dominant_language,
    estimate_reading_time,
    extract_first_image,
    html_to_plain_text,
    sanitize_html,
)
from app.core.url_safety import (
    UnsafeURLError,
    resolve_rsshub_url,
    sanitize_link_url,
    validate_external_url,
)
from app.models import Article, RSSSource

logger = get_logger(__name__)

USER_AGENT = "BrieflyBot/2.0 (+https://github.com/xulin3344/Briefly; RSS/Atom Reader)"
_CJK_DETECT_RE = re.compile(r"[\u4e00-\u9fff]")


class RSSFetchError(Exception):
    """Base exception for RSS fetch failures."""


class RSSParseError(RSSFetchError):
    """Raised when a feed payload cannot be parsed."""


class RSSNetworkError(RSSFetchError):
    """Raised when a network request fails."""


class RSSTimeoutError(RSSFetchError):
    """Raised when a network request times out."""


def detect_language(text: str) -> str:
    return detect_dominant_language(text)


def parse_date(date_str: Optional[str], parsed_struct: Any = None) -> Optional[datetime]:
    if parsed_struct:
        try:
            return datetime(*parsed_struct[:6], tzinfo=timezone.utc)
        except Exception:
            pass

    if not date_str:
        return None

    # RFC 2822 (most RSS 2.0 feeds)
    try:
        dt = parsedate_to_datetime(date_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass

    # ISO 8601 (Atom / JSON Feed)
    try:
        iso_norm = date_str.strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso_norm)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass

    date_formats = [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d",
        "%d %b %Y %H:%M:%S %Z",
    ]
    for fmt in date_formats:
        try:
            parsed = datetime.strptime(date_str.strip(), fmt)
            return parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            continue

    logger.debug("Failed to parse published date: %s", date_str)
    return None


def _fix_encoding(text: Optional[str]) -> Optional[str]:
    if not text:
        return text
    # Only repair obvious mojibake where every character is in latin-1 range
    try:
        raw = text.encode("latin1")
        decoded = raw.decode("utf-8")
        if decoded != text:
            return decoded
    except (UnicodeDecodeError, UnicodeEncodeError):
        pass
    return text


def _compute_content_hash(title: str, link: str, content_text: str) -> str:
    payload = f"{title.strip()}|{link.strip()}|{content_text[:1000]}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def extract_entry_data(entry: Any) -> Optional[Dict[str, Any]]:
    raw_link = getattr(entry, "link", "") or ""
    link = sanitize_link_url(raw_link)
    guid = getattr(entry, "id", None) or link or getattr(entry, "title", "")

    published = (
        getattr(entry, "published", None)
        or getattr(entry, "updated", None)
        or getattr(entry, "created", None)
    )
    published_parsed = (
        getattr(entry, "published_parsed", None)
        or getattr(entry, "updated_parsed", None)
    )
    published_at = parse_date(published, published_parsed)

    if settings.FETCH_TODAY_ONLY and published_at:
        today_start = datetime.now(timezone.utc).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        if published_at < today_start:
            return None

    if not published_at:
        published_at = datetime.now(timezone.utc)

    raw_html = ""
    if hasattr(entry, "content") and entry.content:
        raw_html = entry.content[0].get("value", "") if isinstance(entry.content[0], dict) else getattr(entry.content[0], "value", "")
    raw_summary = getattr(entry, "summary", None) or getattr(entry, "description", None) or ""
    if not raw_html:
        raw_html = raw_summary

    raw_html = _fix_encoding(raw_html) or ""
    raw_summary = _fix_encoding(raw_summary) or ""

    clean_html = sanitize_html(raw_html, base_url=link or None)
    plain_content = html_to_plain_text(clean_html)
    plain_description = html_to_plain_text(raw_summary, max_length=settings.DESCRIPTION_MAX_LENGTH)
    if not plain_description and plain_content:
        plain_description = plain_content[: settings.DESCRIPTION_MAX_LENGTH]

    cover_image = extract_first_image(raw_html or raw_summary, base_url=link or None)
    if not cover_image and hasattr(entry, "media_thumbnail") and entry.media_thumbnail:
        thumb = entry.media_thumbnail[0].get("url")
        if thumb and sanitize_link_url(thumb):
            cover_image = thumb
    if not cover_image and hasattr(entry, "media_content") and entry.media_content:
        for media in entry.media_content:
            m_url = media.get("url")
            m_type = (media.get("type") or "").lower()
            if m_url and ("image" in m_type or not m_type) and sanitize_link_url(m_url):
                cover_image = m_url
                break

    enclosure_url = None
    enclosure_type = None
    if hasattr(entry, "enclosures") and entry.enclosures:
        enc = entry.enclosures[0]
        enc_href = enc.get("href") or enc.get("url")
        if enc_href and sanitize_link_url(enc_href):
            enclosure_url = enc_href
            enclosure_type = enc.get("type", "")

    author = getattr(entry, "author", None)
    if not author and hasattr(entry, "authors") and entry.authors:
        author = entry.authors[0].get("name")

    title = html_to_plain_text(_fix_encoding(getattr(entry, "title", "")) or "Untitled")
    if not title:
        title = "Untitled"

    lang = detect_language(f"{title} {plain_description}")
    reading_minutes = estimate_reading_time(plain_content or plain_description)
    content_hash = _compute_content_hash(title, link, plain_content or plain_description)

    return {
        "guid": str(guid)[:2048],
        "title": title[:500],
        "link": link[:2048],
        "description": plain_description,
        "content": plain_content,
        "content_html": clean_html,
        "cover_image": cover_image,
        "author": (_fix_encoding(author) or None),
        "published_at": published_at,
        "reading_time_minutes": reading_minutes,
        "language": lang,
        "content_hash": content_hash,
        "enclosure_url": enclosure_url,
        "enclosure_type": enclosure_type,
    }


RETRYABLE_EXCEPTIONS = (
    RSSTimeoutError,
    RSSNetworkError,
    httpx.TimeoutException,
    httpx.ConnectError,
    httpx.ReadTimeout,
    httpx.ConnectTimeout,
)


@retry(
    stop=stop_after_attempt(settings.MAX_RETRY_ATTEMPTS),
    wait=wait_exponential(
        multiplier=1,
        min=settings.RETRY_MIN_WAIT,
        max=settings.RETRY_MAX_WAIT,
    ),
    retry=retry_if_exception_type(RETRYABLE_EXCEPTIONS),
    before_sleep=before_sleep_log(logger, log_level=20),
    reraise=True,
)
async def fetch_rss_feed_with_meta(
    source: RSSSource,
    force: bool = False,
) -> tuple[list[Dict[str, Any]], dict[str, Any]]:
    """Fetch an RSS/Atom/JSON feed with Conditional GET (ETag/Last-Modified) and SSRF protection."""
    try:
        safe_url = validate_external_url(source.url)
    except UnsafeURLError as exc:
        raise RSSNetworkError(str(exc)) from exc

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/rss+xml, application/atom+xml, application/xml, application/feed+json, text/xml;q=0.9, */*;q=0.5",
    }
    if not force:
        if source.etag:
            headers["If-None-Match"] = source.etag
        if source.last_modified:
            headers["If-Modified-Since"] = source.last_modified

    logger.info("Fetching RSS source: %s (%s)", source.name, safe_url)

    try:
        async with httpx.AsyncClient(
            timeout=settings.REQUEST_TIMEOUT,
            follow_redirects=True,
            headers=headers,
        ) as client:
            response = await client.get(safe_url)
            if response.status_code == 304:
                logger.info("RSS source unchanged (304 Not Modified): %s", source.name)
                return [], {
                    "not_modified": True,
                    "etag": response.headers.get("etag") or source.etag,
                    "last_modified": response.headers.get("last-modified") or source.last_modified,
                }
            response.raise_for_status()
            response_bytes = response.content
            meta = {
                "not_modified": False,
                "etag": response.headers.get("etag"),
                "last_modified": response.headers.get("last-modified"),
            }
    except httpx.TimeoutException as exc:
        logger.warning("RSS request timed out for %s", source.name)
        raise RSSTimeoutError(f"请求超时: {source.url}") from exc
    except httpx.ConnectError as exc:
        logger.warning("RSS connection failed for %s", source.name)
        raise RSSNetworkError(f"连接失败: {source.url}") from exc
    except httpx.HTTPStatusError as exc:
        raise RSSNetworkError(f"HTTP 错误: {exc.response.status_code} {source.url}") from exc

    try:
        # Handle JSON Feed 1.1 natively
        content_type = (response.headers.get("content-type") or "").lower()
        if "json" in content_type or response_bytes.lstrip().startswith(b"{"):
            import json as _json

            try:
                data = _json.loads(response_bytes.decode("utf-8", errors="replace"))
                if isinstance(data, dict) and "items" in data:
                    articles = _parse_json_feed(data)
                    meta["site_url"] = sanitize_link_url(data.get("home_page_url"))
                    meta["favicon_url"] = sanitize_link_url(data.get("favicon") or data.get("icon"))
                    return articles, meta
            except ValueError:
                pass

        # Parse RSS / Atom off the event loop
        feed = await asyncio.to_thread(feedparser.parse, response_bytes)
        entries = getattr(feed, "entries", None) or []

        # Tolerate bozo feeds when entries were parsed successfully!
        if feed.bozo and not entries:
            raise RSSParseError(f"RSS 解析失败: {source.url} ({getattr(feed, 'bozo_exception', '')})")

        feed_info = getattr(feed, "feed", {}) or {}
        meta["site_url"] = sanitize_link_url(feed_info.get("link"))
        icon = feed_info.get("icon") or (feed_info.get("image") or {}).get("href")
        if icon:
            meta["favicon_url"] = sanitize_link_url(icon)
        elif meta["site_url"]:
            parsed_site = urlparse(meta["site_url"])
            meta["favicon_url"] = f"{parsed_site.scheme}://{parsed_site.netloc}/favicon.ico"

        articles: list[Dict[str, Any]] = []
        for entry in entries:
            entry_data = extract_entry_data(entry)
            if entry_data is not None:
                articles.append(entry_data)

        logger.info("Fetched %s articles from %s", len(articles), source.name)
        return articles, meta
    except RSSParseError:
        raise
    except Exception as exc:
        raise RSSParseError(f"解析 RSS 失败: {source.url}") from exc


def _parse_json_feed(data: dict) -> list[Dict[str, Any]]:
    articles: list[Dict[str, Any]] = []
    for item in data.get("items", []):
        link = sanitize_link_url(item.get("url") or item.get("external_url") or "")
        raw_html = item.get("content_html") or ""
        raw_text = item.get("content_text") or item.get("summary") or ""
        clean_html = sanitize_html(raw_html, base_url=link or None) if raw_html else ""
        plain_content = html_to_plain_text(clean_html) if clean_html else raw_text.strip()
        plain_desc = html_to_plain_text(item.get("summary") or plain_content, max_length=settings.DESCRIPTION_MAX_LENGTH)
        title = (item.get("title") or plain_desc[:80] or "Untitled").strip()
        published_at = parse_date(item.get("date_published") or item.get("date_modified")) or datetime.now(timezone.utc)
        author = None
        if item.get("authors"):
            author = item["authors"][0].get("name")
        elif isinstance(item.get("author"), dict):
            author = item["author"].get("name")
        cover = sanitize_link_url(item.get("image") or item.get("banner_image")) or extract_first_image(raw_html, link)
        articles.append(
            {
                "guid": str(item.get("id") or link or title)[:2048],
                "title": title[:500],
                "link": link[:2048],
                "description": plain_desc,
                "content": plain_content,
                "content_html": clean_html or (f"<p>{plain_content}</p>" if plain_content else ""),
                "cover_image": cover,
                "author": author,
                "published_at": published_at,
                "reading_time_minutes": estimate_reading_time(plain_content or plain_desc),
                "language": detect_language(f"{title} {plain_desc}"),
                "content_hash": _compute_content_hash(title, link, plain_content or plain_desc),
                "enclosure_url": None,
                "enclosure_type": None,
            }
        )
    return articles


async def fetch_rss_feed(source: RSSSource) -> list[Dict[str, Any]]:
    """Backward-compatible wrapper returning parsed article dicts."""
    articles, _ = await fetch_rss_feed_with_meta(source, force=False)
    return articles


class FulltextBlockedError(RSSFetchError):
    """Raised when a target site gates automated fetches behind an anti-bot/WAF security check."""


_WAF_CHALLENGE_SIGNATURES = (
    "正在进行安全检测",
    "火山引擎",
    "为保障您的访问安全",
    "系统正在检测当前网络环境",
    "verify you are human",
    "checking your browser before accessing",
    "cf-browser-verification",
    "challenges.cloudflare.com",
    "just a moment...",
    "ddos protection by",
    "access denied",
    "人机验证",
    "请完成安全验证",
    "访问频率过高",
    "滑动拼图",
    "geetest",
    "captcha-verify",
)


def is_antibot_or_challenge_page(raw_html: str, extracted_text: str, status_code: int = 200) -> bool:
    """
    Detect WAF / anti-bot security challenge interstitials so we NEVER overwrite clean RSS
    content with a '正在进行安全检测' / CAPTCHA notice, and NEVER attempt to bypass gates.
    """
    if status_code in (403, 429, 503):
        return True
    sample = f"{(raw_html or '')[:8000]}\n{(extracted_text or '')[:2000]}".lower()
    hit_count = sum(1 for sig in _WAF_CHALLENGE_SIGNATURES if sig in sample)
    if hit_count >= 2:
        return True
    if hit_count == 1 and len((extracted_text or "").strip()) < 320:
        return True
    return False


async def extract_article_fulltext(url: str) -> Dict[str, Any]:
    """
    Fetch and extract clean full article HTML, Markdown, plain text, and cover image
    using Trafilatura + nh3 sanitization.
    Detects and respects site anti-bot/WAF gates without corrupting stored RSS content.
    """
    safe_url = validate_external_url(url)

    async with httpx.AsyncClient(
        timeout=settings.REQUEST_TIMEOUT,
        follow_redirects=True,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
    ) as client:
        response = await client.get(safe_url)
        raw_page = response.text
        if response.status_code in (403, 429, 503) or is_antibot_or_challenge_page(raw_page, "", response.status_code):
            raise FulltextBlockedError(
                "该站点启用了安全检测或反爬验证（如火山引擎/Cloudflare 防护），无法自动提取站外全文。"
                "已为您保留原 RSS 正文内容，建议点击右上角「打开原文」在浏览器中直接阅读。"
            )
        response.raise_for_status()

    def _run_trafilatura() -> Dict[str, Any]:
        extracted_html = trafilatura.extract(
            raw_page,
            url=safe_url,
            output_format="html",
            include_images=True,
            include_links=True,
            include_tables=True,
            include_formatting=True,
            favor_precision=False,
        )
        extracted_md = trafilatura.extract(
            raw_page,
            url=safe_url,
            output_format="markdown",
            include_images=True,
            include_links=True,
            include_tables=True,
        )
        metadata = trafilatura.extract_metadata(raw_page, default_url=safe_url)
        return {
            "html": extracted_html or "",
            "markdown": extracted_md or "",
            "title": getattr(metadata, "title", None) if metadata else None,
            "author": getattr(metadata, "author", None) if metadata else None,
            "image": getattr(metadata, "image", None) if metadata else None,
        }

    parsed = await asyncio.to_thread(_run_trafilatura)
    clean_html = sanitize_html(parsed["html"], base_url=safe_url)
    plain_text = html_to_plain_text(clean_html)

    if is_antibot_or_challenge_page(raw_page, plain_text, response.status_code):
        raise FulltextBlockedError(
            "目标站点返回了安全检测/访问验证页面，已自动拦截以保护原有文章内容。请点击「打开原文」在浏览器中阅读。"
        )

    if len(plain_text.strip()) < 40:
        raise FulltextBlockedError("未能从目标网页提取到有效正文（可能需要登录、付费墙或动态渲染），已保留原 RSS 内容。")

    cover = sanitize_link_url(parsed.get("image")) or extract_first_image(clean_html, base_url=safe_url)

    return {
        "content_html": clean_html,
        "content_markdown": parsed["markdown"],
        "content": plain_text,
        "title": parsed.get("title"),
        "author": parsed.get("author"),
        "cover_image": cover,
        "reading_time_minutes": estimate_reading_time(plain_text),
        "language": detect_language(plain_text),
    }


async def is_duplicate_article(db: AsyncSession, source_id: int, guid: str) -> bool:
    result = await db.execute(
        select(Article.id).where(
            Article.source_id == source_id,
            Article.guid == guid,
        )
    )
    return result.scalar_one_or_none() is not None


async def save_articles(
    db: AsyncSession,
    source_id: int,
    articles: list[Dict[str, Any]],
) -> int:
    if not articles:
        return 0

    guids = {article["guid"] for article in articles if article.get("guid")}
    existing_guids: set[str] = set()

    if guids:
        result = await db.execute(
            select(Article.guid).where(
                Article.source_id == source_id,
                Article.guid.in_(guids),
            )
        )
        existing_guids = set(result.scalars().all())

    saved_count = 0
    for article_data in articles:
        guid = article_data.get("guid")
        if guid and guid in existing_guids:
            continue

        title = article_data["title"]
        link = article_data.get("link", "")
        content = article_data.get("content", "")
        description = article_data.get("description", "")

        article = Article(
            source_id=source_id,
            guid=guid or link or title,
            title=title,
            link=link,
            description=description,
            content=content,
            content_html=article_data.get("content_html"),
            content_markdown=article_data.get("content_markdown"),
            cover_image=article_data.get("cover_image"),
            author=article_data.get("author"),
            published_at=article_data.get("published_at") or datetime.now(timezone.utc),
            reading_time_minutes=article_data.get("reading_time_minutes") or estimate_reading_time(content or description),
            language=article_data.get("language") or detect_language(f"{title} {description}"),
            content_hash=article_data.get("content_hash") or _compute_content_hash(title, link, content or description),
            enclosure_url=article_data.get("enclosure_url"),
            enclosure_type=article_data.get("enclosure_type"),
            is_filtered=False,
            is_muted=False,
            has_summary=False,
        )
        db.add(article)
        if guid:
            existing_guids.add(guid)
        saved_count += 1

    await db.commit()
    logger.info("Saved %s new articles for source %s", saved_count, source_id)
    return saved_count


async def fetch_and_save_all_sources(
    db: AsyncSession,
    force: bool = False,
) -> Dict[int, int]:
    """Concurrently fetch enabled sources with semaphore rate-limiting and adaptive polling."""
    result = await db.execute(select(RSSSource).where(RSSSource.enabled == True))
    sources = result.scalars().all()

    if not sources:
        logger.info("No enabled RSS sources found")
        return {}

    now = datetime.now(timezone.utc)
    due_sources = [
        s
        for s in sources
        if force or s.next_fetch_at is None or _ensure_utc(s.next_fetch_at) <= now
    ]
    if not due_sources:
        due_sources = list(sources)

    semaphore = asyncio.Semaphore(max(1, settings.FETCH_CONCURRENCY))
    source_map = {source.id: source for source in due_sources}

    async def fetch_single_source(
        source: RSSSource,
    ) -> tuple[int, tuple[list[Dict[str, Any]], dict[str, Any]] | Exception]:
        async with semaphore:
            try:
                payload = await fetch_rss_feed_with_meta(source, force=force)
                return source.id, payload
            except Exception as exc:
                logger.error("RSS fetch failed [%s]: %s", source.name, exc)
                return source.id, exc

    fetch_results = await asyncio.gather(
        *(fetch_single_source(source) for source in due_sources),
        return_exceptions=False,
    )

    results: Dict[int, int] = {}
    for source_id, outcome in fetch_results:
        source = source_map[source_id]
        if isinstance(outcome, Exception):
            source.fetch_error_count = (source.fetch_error_count or 0) + 1
            source.last_error = str(outcome)[:500]
            backoff_min = min(360, settings.FETCH_INTERVAL_MINUTES * (2 ** min(source.fetch_error_count, 4)))
            source.next_fetch_at = now + timedelta(minutes=backoff_min)
            await db.commit()
            results[source_id] = -1
            continue

        articles, meta = outcome
        saved = 0
        if not meta.get("not_modified"):
            saved = await save_articles(db, source_id, articles)

        if meta.get("etag"):
            source.etag = meta["etag"]
        if meta.get("last_modified"):
            source.last_modified = meta["last_modified"]
        if meta.get("site_url") and not source.site_url:
            source.site_url = meta["site_url"]
        if meta.get("favicon_url") and not source.favicon_url:
            source.favicon_url = meta["favicon_url"]

        source.last_fetched = now
        source.fetch_error_count = 0
        source.last_error = None
        # Adaptive polling: active feeds check faster, quiet feeds slow down politely
        if saved > 0:
            source.poll_interval_minutes = max(15, settings.FETCH_INTERVAL_MINUTES)
        else:
            source.poll_interval_minutes = min(180, max(settings.FETCH_INTERVAL_MINUTES, (source.poll_interval_minutes or 30) + 15))
        source.next_fetch_at = now + timedelta(minutes=source.poll_interval_minutes)
        await db.commit()
        results[source_id] = saved

    return results


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def diagnose_rss_url(url: str) -> Dict[str, Any]:
    """
    Rich live health diagnostics for an RSS/Atom/JSON/RSSHub URL:
    - Measures latency & HTTP status
    - Supports RSS 2.0, Atom, and JSON Feed
    - Detects WAF/403/404/HTML-page/timeout errors with concrete Chinese repair suggestions
    - Automatically discovers candidate RSS URLs when given a homepage or moved URL (404/HTML)
    """
    import json
    import time

    started = time.monotonic()
    resolved_input = resolve_rsshub_url(url)
    try:
        safe_url = validate_external_url(resolved_input)
    except UnsafeURLError as exc:
        return {
            "success": False,
            "error_type": "invalid_url",
            "message": str(exc),
            "entry_count": 0,
            "latency_ms": 0,
            "suggestions": ["请检查订阅地址格式，必须为公网可访问的 http://、https:// 或 rsshub:// 地址"],
            "candidate_feeds": [],
        }

    try:
        async with httpx.AsyncClient(
            timeout=min(settings.REQUEST_TIMEOUT, 20),
            follow_redirects=True,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml;q=0.9, */*;q=0.8",
            },
        ) as client:
            response = await client.get(safe_url)
            latency_ms = int((time.monotonic() - started) * 1000)
            status_code = response.status_code
            payload = response.content
            content_type = (response.headers.get("content-type") or "").lower()
            raw_text = response.text

        if status_code in (403, 429, 503) or is_antibot_or_challenge_page(raw_text, "", status_code):
            return {
                "success": False,
                "error_type": "waf_blocked",
                "status_code": status_code,
                "latency_ms": latency_ms,
                "entry_count": 0,
                "message": f"目标站点触发安全检测或拒绝自动抓取 (HTTP {status_code})",
                "suggestions": [
                    "该站点启用了反爬/访问频率限制，可尝试更换为 rsshub:// 路由地址",
                    "也可以在下方输入该站点主域名点击「自动探测修正」查找官方 Feed 地址",
                    "如暂时无法恢复，可先关闭「启用自动抓取」保留已有文章，避免反复报错",
                ],
                "candidate_feeds": [],
            }

        if status_code >= 400:
            parsed_u = urlparse(safe_url)
            origin_url = f"{parsed_u.scheme}://{parsed_u.netloc}"
            discovered = await discover_feeds(origin_url) if status_code in (404, 410) else {"feeds": []}
            cands = [f for f in (discovered.get("feeds") or []) if f.get("url") != safe_url]
            return {
                "success": False,
                "error_type": "http_error",
                "status_code": status_code,
                "latency_ms": latency_ms,
                "entry_count": 0,
                "message": f"订阅地址返回 HTTP {status_code}（地址可能已失效或迁移）",
                "suggestions": [
                    "订阅源地址可能已更换，可尝试下方自动探测到的候选地址一键替换" if cands else "请确认 URL 是否拼写正确，或访问原网站查找最新 RSS 地址",
                    "若该网站已下线 RSS，可在「发现源广场」寻找同类替代信息源，或直接删除此源",
                ],
                "candidate_feeds": cands,
            }

        # Check JSON Feed first
        if "json" in content_type or raw_text.lstrip().startswith("{"):
            try:
                jdata = json.loads(raw_text)
                if isinstance(jdata, dict) and isinstance(jdata.get("items"), list):
                    title = str(jdata.get("title") or urlparse(safe_url).netloc)
                    site_url = sanitize_link_url(jdata.get("home_page_url"))
                    favicon = sanitize_link_url(jdata.get("favicon") or jdata.get("icon"))
                    return {
                        "success": True,
                        "status_code": status_code,
                        "latency_ms": latency_ms,
                        "message": f"JSON Feed 验证通过（{len(jdata['items'])} 篇文章 · {latency_ms}ms）",
                        "title": title,
                        "description": html_to_plain_text(str(jdata.get("description") or ""), 200),
                        "resolved_url": safe_url,
                        "site_url": site_url,
                        "favicon_url": favicon,
                        "entry_count": len(jdata["items"]),
                        "suggestions": [],
                        "candidate_feeds": [],
                    }
            except ValueError:
                pass

        feed = await asyncio.to_thread(feedparser.parse, payload)
        entries = getattr(feed, "entries", None) or []
        if feed.bozo and not entries:
            # Might be a normal HTML webpage — automatically discover real RSS links!
            cands: list[dict[str, Any]] = []
            if "html" in content_type or "<html" in raw_text[:600].lower():
                disc = await discover_feeds(safe_url)
                cands = [f for f in (disc.get("feeds") or []) if f.get("url") != safe_url]
            return {
                "success": False,
                "error_type": "not_a_feed",
                "status_code": status_code,
                "latency_ms": latency_ms,
                "entry_count": 0,
                "message": (
                    "当前填写的是普通网页而非 RSS 地址，已为你自动探测到可用订阅源"
                    if cands
                    else "RSS 解析失败：该地址返回的内容不是有效的 RSS / Atom / JSON Feed"
                ),
                "suggestions": [
                    "点击下方探测到的真实 Feed 地址即可一键替换并修复" if cands else "请确认该链接以 /feed、/rss、/atom.xml 等有效 Feed 结尾",
                    "如是微信公众号/知乎/B站等无原生 RSS 站点，请使用 rsshub:// 路由格式",
                ],
                "candidate_feeds": cands,
            }

        feed_info = getattr(feed, "feed", {}) or {}
        title = feed_info.get("title", "Unknown")
        site_url = sanitize_link_url(feed_info.get("link"))
        favicon = sanitize_link_url(feed_info.get("icon"))
        if not favicon and site_url:
            parsed_site = urlparse(site_url)
            favicon = f"{parsed_site.scheme}://{parsed_site.netloc}/favicon.ico"

        return {
            "success": True,
            "status_code": status_code,
            "latency_ms": latency_ms,
            "message": f"RSS 连接正常（{len(entries)} 篇近期文章 · 耗时 {latency_ms}ms）",
            "title": title,
            "description": html_to_plain_text(feed_info.get("subtitle") or feed_info.get("description") or "", 200),
            "resolved_url": safe_url,
            "site_url": site_url,
            "favicon_url": favicon,
            "entry_count": len(entries),
            "suggestions": [],
            "candidate_feeds": [],
        }
    except httpx.TimeoutException:
        latency_ms = int((time.monotonic() - started) * 1000)
        return {
            "success": False,
            "error_type": "timeout",
            "latency_ms": latency_ms,
            "entry_count": 0,
            "message": f"连接超时（超过 {min(settings.REQUEST_TIMEOUT, 20)} 秒未响应）",
            "suggestions": [
                "目标海外站点或 RSSHub 实例当前网络延迟较高，请检查网络/代理环境",
                "若使用 rsshub:// 路由，可在 .env 中将 RSSHUB_BASE_URL 切换为更快的自建或镜像实例",
                "也可调大该源的抓取周期，或暂时暂停抓取",
            ],
            "candidate_feeds": [],
        }
    except Exception as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        return {
            "success": False,
            "error_type": "network",
            "latency_ms": latency_ms,
            "entry_count": 0,
            "message": f"网络连接失败: {exc}",
            "suggestions": [
                "请检查域名拼写是否正确、HTTPS 证书是否有效，或网络是否能正常访问该站点",
                "若确认该源已永久失效，可直接点击「删除此订阅源」清理",
            ],
            "candidate_feeds": [],
        }


async def test_rss_connection(url: str) -> Dict[str, Any]:
    """Validate and preview an RSS/Atom/JSON feed URL with SSRF protection."""
    return await diagnose_rss_url(url)


async def discover_feeds(input_url: str) -> Dict[str, Any]:
    """
    Auto-discover RSS/Atom/JSON feeds from any website URL (or verify a direct feed / rsshub:// URL).
    """
    resolved = resolve_rsshub_url(input_url)
    try:
        safe_url = validate_external_url(resolved)
    except UnsafeURLError as exc:
        return {"success": False, "message": str(exc), "feeds": []}

    # First check if the URL is already a valid feed
    direct = await test_rss_connection(safe_url)
    if direct.get("success") and direct.get("entry_count", 0) > 0:
        return {
            "success": True,
            "feeds": [
                {
                    "title": direct.get("title") or urlparse(safe_url).netloc,
                    "url": safe_url,
                    "description": direct.get("description") or "",
                    "site_url": direct.get("site_url"),
                    "favicon_url": direct.get("favicon_url"),
                    "entry_count": direct.get("entry_count", 0),
                }
            ],
        }

    # Otherwise fetch HTML and inspect <link rel="alternate"> tags
    try:
        async with httpx.AsyncClient(
            timeout=settings.REQUEST_TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT},
        ) as client:
            resp = await client.get(safe_url)
            resp.raise_for_status()
            soup = BeautifulSoup(resp.text, "lxml")

        candidates: list[dict[str, str]] = []
        seen_urls: set[str] = set()
        for link_tag in soup.find_all("link", rel=lambda v: v and "alternate" in str(v).lower()):
            mime = (link_tag.get("type") or "").lower()
            href = link_tag.get("href")
            if href and any(k in mime for k in ("rss", "atom", "xml", "json")):
                abs_url = urljoin(safe_url, href)
                if abs_url not in seen_urls:
                    seen_urls.add(abs_url)
                    candidates.append(
                        {
                            "title": link_tag.get("title") or (soup.title.string.strip() if soup.title and soup.title.string else urlparse(abs_url).netloc),
                            "url": abs_url,
                        }
                    )

        # Fallback probe common paths if page has no <link rel="alternate">
        if not candidates:
            parsed = urlparse(safe_url)
            origin = f"{parsed.scheme}://{parsed.netloc}"
            for suffix in ("/feed", "/rss", "/rss.xml", "/atom.xml", "/feed.xml"):
                candidates.append({"title": parsed.netloc, "url": f"{origin}{suffix}"})

        verified: list[dict[str, Any]] = []
        for cand in candidates[:6]:
            check = await test_rss_connection(cand["url"])
            if check.get("success"):
                verified.append(
                    {
                        "title": check.get("title") or cand["title"],
                        "url": cand["url"],
                        "description": check.get("description") or "",
                        "site_url": check.get("site_url") or safe_url,
                        "favicon_url": check.get("favicon_url"),
                        "entry_count": check.get("entry_count", 0),
                    }
                )

        if not verified:
            return {"success": False, "message": "未在该站点自动发现有效的 RSS 订阅源", "feeds": []}
        return {"success": True, "feeds": verified}
    except Exception as exc:
        return {"success": False, "message": f"自动发现失败: {exc}", "feeds": []}


# ============ OPML 2.0 Import / Export ============

def parse_opml(opml_content: str) -> list[dict[str, str]]:
    """Parse OPML 2.0 XML into a list of {name, url, folder, site_url} entries."""
    root = ET.fromstring(opml_content.strip())
    body = root.find("body")
    if body is None:
        return []

    feeds: list[dict[str, str]] = []

    def _walk(node: ET.Element, current_folder: str) -> None:
        for outline in node.findall("outline"):
            xml_url = outline.attrib.get("xmlUrl") or outline.attrib.get("xmlurl")
            title = outline.attrib.get("title") or outline.attrib.get("text") or "未命名源"
            if xml_url:
                feeds.append(
                    {
                        "name": title.strip()[:255],
                        "url": xml_url.strip()[:2048],
                        "folder": current_folder or "默认订阅",
                        "site_url": (outline.attrib.get("htmlUrl") or "").strip()[:2048],
                    }
                )
            else:
                _walk(outline, title.strip() or current_folder)

    _walk(body, "默认订阅")
    return feeds


def generate_opml(sources: list[RSSSource], title: str = "Briefly Subscriptions") -> str:
    """Export RSSSource records into standard OPML 2.0 XML grouped by folder."""
    opml = ET.Element("opml", version="2.0")
    head = ET.SubElement(opml, "head")
    ET.SubElement(head, "title").text = title
    ET.SubElement(head, "dateCreated").text = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S GMT")
    body = ET.SubElement(opml, "body")

    folders: dict[str, list[RSSSource]] = {}
    for src in sources:
        folder = src.folder or "默认订阅"
        folders.setdefault(folder, []).append(src)

    for folder_name, folder_sources in folders.items():
        group = ET.SubElement(body, "outline", text=folder_name, title=folder_name)
        for src in folder_sources:
            attrs = {
                "type": "rss",
                "text": src.name,
                "title": src.name,
                "xmlUrl": src.url,
            }
            if src.site_url:
                attrs["htmlUrl"] = src.site_url
            ET.SubElement(group, "outline", **attrs)

    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(opml, encoding="unicode")
