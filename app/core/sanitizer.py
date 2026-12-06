"""HTML sanitization (nh3), plain-text extraction, reading-time estimation, and image proxy rewriting."""

import html as html_lib
import math
import re
from typing import Callable, Optional
from urllib.parse import urljoin, urlparse

import nh3
from bs4 import BeautifulSoup

from app.core.url_safety import sanitize_link_url

ALLOWED_TAGS = {
    "a",
    "abbr",
    "b",
    "blockquote",
    "br",
    "caption",
    "code",
    "dd",
    "del",
    "details",
    "div",
    "dl",
    "dt",
    "em",
    "figcaption",
    "figure",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "i",
    "img",
    "ins",
    "kbd",
    "li",
    "mark",
    "ol",
    "p",
    "pre",
    "q",
    "s",
    "small",
    "span",
    "strong",
    "sub",
    "summary",
    "sup",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "time",
    "tr",
    "u",
    "ul",
}

ALLOWED_ATTRIBUTES = {
    "a": {"href", "title"},
    "img": {"src", "alt", "title", "width", "height", "loading"},
    "code": {"class"},
    "pre": {"class"},
    "th": {"colspan", "rowspan"},
    "td": {"colspan", "rowspan"},
    "time": {"datetime"},
}

ALLOWED_URL_SCHEMES = {"http", "https", "mailto"}

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z0-9]+")
_WHITESPACE_RE = re.compile(r"\s+")


def sanitize_html(raw_html: Optional[str], base_url: Optional[str] = None) -> str:
    """
    Sanitize untrusted RSS/web HTML using Rust-backed nh3 to eliminate Stored XSS.
    Resolves relative links/images when base_url is provided.
    """
    if not raw_html:
        return ""

    cleaned = nh3.clean(
        raw_html,
        tags=ALLOWED_TAGS,
        attributes=ALLOWED_ATTRIBUTES,
        url_schemes=ALLOWED_URL_SCHEMES,
        link_rel="noopener noreferrer nofollow",
        strip_comments=True,
    )

    if base_url and ("href=" in cleaned or "src=" in cleaned):
        soup = BeautifulSoup(cleaned, "lxml")
        for tag in soup.find_all("a", href=True):
            abs_href = urljoin(base_url, tag["href"])
            safe_href = sanitize_link_url(abs_href)
            if safe_href:
                tag["href"] = safe_href
                tag["target"] = "_blank"
                tag["rel"] = "noopener noreferrer"
            else:
                del tag["href"]
        for img in soup.find_all("img", src=True):
            abs_src = urljoin(base_url, img["src"])
            if urlparse(abs_src).scheme in {"http", "https"}:
                img["src"] = abs_src
                img["loading"] = "lazy"
            else:
                img.decompose()
        body = soup.body
        cleaned = "".join(str(child) for child in body.contents) if body else str(soup)

    return cleaned.strip()


def html_to_plain_text(raw_html: Optional[str], max_length: Optional[int] = None) -> str:
    """Convert HTML safely to clean plain text with entities decoded and whitespace normalized."""
    if not raw_html:
        return ""

    soup = BeautifulSoup(raw_html, "lxml")
    for junk in soup(["script", "style", "noscript"]):
        junk.decompose()

    text = soup.get_text(separator=" ", strip=True)
    text = html_lib.unescape(text)
    text = _WHITESPACE_RE.sub(" ", text).strip()

    if max_length and len(text) > max_length:
        return text[:max_length].rstrip() + "..."
    return text


def extract_first_image(raw_html: Optional[str], base_url: Optional[str] = None) -> Optional[str]:
    """Extract the first valid http(s) image URL from article HTML for cover preview."""
    if not raw_html:
        return None
    soup = BeautifulSoup(raw_html, "lxml")
    for img in soup.find_all("img"):
        src = img.get("src") or img.get("data-src") or img.get("data-original")
        if not src:
            continue
        if base_url:
            src = urljoin(base_url, src)
        parsed = urlparse(src)
        if parsed.scheme in {"http", "https"} and not src.endswith(".svg"):
            return src
    return None


def rewrite_images_to_proxy(
    clean_html: Optional[str],
    proxy_url_builder: Callable[[str], str],
) -> str:
    """Rewrite <img> src URLs to signed internal proxy URLs for WeChat Mini Program & anti-hotlink."""
    if not clean_html or "<img" not in clean_html:
        return clean_html or ""

    soup = BeautifulSoup(clean_html, "lxml")
    for img in soup.find_all("img", src=True):
        src = img["src"]
        parsed = urlparse(src)
        if parsed.scheme in {"http", "https"}:
            img["data-original-src"] = src
            img["src"] = proxy_url_builder(src)
            img["loading"] = "lazy"

    body = soup.body
    return "".join(str(child) for child in body.contents) if body else str(soup)


def estimate_reading_time(text: Optional[str]) -> int:
    """Estimate reading time in minutes (minimum 1) supporting both CJK and Latin scripts."""
    if not text:
        return 1
    cjk_count = len(_CJK_RE.findall(text))
    latin_words = len(_LATIN_WORD_RE.findall(text))
    minutes = (cjk_count / 350.0) + (latin_words / 220.0)
    return max(1, int(math.ceil(minutes)))


def split_paragraphs_for_bilingual(clean_html: Optional[str], plain_text: Optional[str] = None) -> list[str]:
    """Extract clean readable paragraphs for side-by-side bilingual translation."""
    paragraphs: list[str] = []
    if clean_html:
        soup = BeautifulSoup(clean_html, "lxml")
        for el in soup.find_all(["p", "h1", "h2", "h3", "h4", "blockquote", "li"]):
            txt = _WHITESPACE_RE.sub(" ", el.get_text(" ", strip=True)).strip()
            if len(txt) >= 12:
                paragraphs.append(txt)

    if not paragraphs and plain_text:
        for chunk in re.split(r"\n{2,}", plain_text):
            txt = _WHITESPACE_RE.sub(" ", chunk).strip()
            if len(txt) >= 12:
                paragraphs.append(txt)

    # Deduplicate consecutive identical paragraphs and cap to 40 blocks
    deduped: list[str] = []
    for p in paragraphs:
        if not deduped or deduped[-1] != p:
            deduped.append(p)
        if len(deduped) >= 40:
            break
    return deduped
