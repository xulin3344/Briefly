"""Unified v1 + v2 serialization helpers eliminating duplicate to_dict logic across routes."""

import json
from datetime import datetime
from typing import Any, Optional

from app.core.sanitizer import rewrite_images_to_proxy
from app.services.media_proxy_service import build_signed_proxy_url


def format_datetime(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat() if dt else None


def _safe_json_load(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return default


def serialize_rss_source(source, unread_count: Optional[int] = None) -> dict:
    data = {
        "id": source.id,
        "name": source.name,
        "url": source.url,
        "site_url": getattr(source, "site_url", None),
        "favicon_url": build_signed_proxy_url(getattr(source, "favicon_url", None)),
        "folder": getattr(source, "folder", None) or "默认订阅",
        "description": source.description,
        "enabled": source.enabled,
        "poll_interval_minutes": getattr(source, "poll_interval_minutes", 30),
        "auto_extract_fulltext": getattr(source, "auto_extract_fulltext", True),
        "last_fetched": format_datetime(source.last_fetched),
        "fetch_error_count": source.fetch_error_count or 0,
        "last_error": getattr(source, "last_error", None),
        "created_at": format_datetime(source.created_at),
    }
    if unread_count is not None:
        data["unread_count"] = unread_count
    return data


def serialize_article(
    article,
    include_full_content: bool = False,
    source_name: Optional[str] = None,
    source_favicon: Optional[str] = None,
    cluster_size: int = 1,
    proxy_images: bool = True,
) -> dict:
    content_preview = None
    if article.content:
        content_preview = article.content[:240] + "..." if len(article.content) > 240 else article.content

    cover_image = getattr(article, "cover_image", None)
    if proxy_images and cover_image:
        cover_image = build_signed_proxy_url(cover_image)

    data = {
        "id": article.id,
        "source_id": article.source_id,
        "source_name": source_name,
        "source_favicon": build_signed_proxy_url(source_favicon) if proxy_images and source_favicon else source_favicon,
        "cluster_id": getattr(article, "cluster_id", None),
        "cluster_size": cluster_size,
        "guid": article.guid,
        "title": article.title,
        "link": article.link,
        "description": article.description,
        "content_preview": content_preview,
        "cover_image": cover_image,
        "author": article.author,
        "published_at": format_datetime(article.published_at),
        "reading_time_minutes": getattr(article, "reading_time_minutes", 1) or 1,
        "language": getattr(article, "language", "zh") or "zh",
        "fulltext_extracted": bool(getattr(article, "fulltext_extracted", False)),
        "enclosure_url": getattr(article, "enclosure_url", None),
        "enclosure_type": getattr(article, "enclosure_type", None),
        "is_filtered": bool(article.is_filtered),
        "is_muted": bool(getattr(article, "is_muted", False)),
        "is_ai_filtered": bool(getattr(article, "is_ai_filtered", False)),
        "matched_rules": _safe_json_load(getattr(article, "matched_rules_json", None), []),
        "has_summary": bool(article.has_summary),
        "one_liner": getattr(article, "one_liner", None),
        "summary": article.summary,
        "key_points": _safe_json_load(getattr(article, "key_points_json", None), []),
        "ai_tags": _safe_json_load(getattr(article, "ai_tags_json", None), []),
        "ai_score": getattr(article, "ai_score", None),
        "is_read": bool(article.is_read),
        "is_favorite": bool(article.is_favorite),
        "fetched_at": format_datetime(article.fetched_at),
        "created_at": format_datetime(article.created_at),
    }

    if include_full_content:
        clean_html = getattr(article, "content_html", None)
        if proxy_images and clean_html:
            clean_html = rewrite_images_to_proxy(clean_html, lambda u: build_signed_proxy_url(u) or u)
        data["content"] = article.content
        data["content_html"] = clean_html
        data["content_markdown"] = getattr(article, "content_markdown", None)

        raw_bilingual = _safe_json_load(getattr(article, "bilingual_blocks_json", None), None)
        if isinstance(raw_bilingual, dict) and isinstance(raw_bilingual.get("blocks"), list):
            blocks = []
            for blk in raw_bilingual["blocks"]:
                item = dict(blk)
                if proxy_images and item.get("kind") == "img" and item.get("src"):
                    src = str(item["src"])
                    if src.startswith(("http://", "https://")):
                        item["src"] = build_signed_proxy_url(src) or src
                blocks.append(item)
            data["bilingual_blocks"] = blocks
            data["bilingual_meta"] = {
                "source_language": raw_bilingual.get("source_language"),
                "target_language": raw_bilingual.get("target_language"),
                "translated_title": raw_bilingual.get("translated_title"),
            }
        elif isinstance(raw_bilingual, list):
            data["bilingual_blocks"] = raw_bilingual
            data["bilingual_meta"] = None
        else:
            data["bilingual_blocks"] = []
            data["bilingual_meta"] = None

    return data


def serialize_keyword(keyword) -> dict:
    return {
        "id": keyword.id,
        "keyword": keyword.keyword,
        "mode": getattr(keyword, "mode", "watch") or "watch",
        "is_regex": bool(getattr(keyword, "is_regex", False)),
        "source_id": getattr(keyword, "source_id", None),
        "auto_favorite": bool(getattr(keyword, "auto_favorite", False)),
        "auto_push": bool(getattr(keyword, "auto_push", False)),
        "auto_mark_read": bool(getattr(keyword, "auto_mark_read", False)),
        "enabled": bool(keyword.enabled),
        "match_count": keyword.match_count or 0,
        "created_at": format_datetime(keyword.created_at),
        "updated_at": format_datetime(keyword.updated_at),
    }


def serialize_highlight(h, article_title: Optional[str] = None, article_link: Optional[str] = None) -> dict:
    return {
        "id": h.id,
        "article_id": h.article_id,
        "article_title": article_title,
        "article_link": article_link,
        "quote": h.quote,
        "note": h.note,
        "color": h.color,
        "location": h.location,
        "created_at": format_datetime(h.created_at),
        "updated_at": format_datetime(h.updated_at),
    }


def serialize_briefing(b) -> dict:
    return {
        "id": b.id,
        "briefing_date": b.briefing_date,
        "edition": b.edition,
        "title": b.title,
        "executive_summary": b.executive_summary,
        "stories": _safe_json_load(b.stories_json, []),
        "podcast_script": b.podcast_script,
        "audio_url": f"/api/v2/media/audio/{b.audio_filename}" if b.audio_filename else None,
        "audio_duration_seconds": b.audio_duration_seconds,
        "article_count": b.article_count,
        "created_at": format_datetime(b.created_at),
    }
