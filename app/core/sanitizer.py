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
_HAN_RE = re.compile(r"[\u4e00-\u9fff]")
_KANA_RE = re.compile(r"[\u3040-\u30ff]")
_HANGUL_RE = re.compile(r"[\uac00-\ud7af]")
_LATIN_WORD_RE = re.compile(r"[A-Za-z0-9]+")
_LATIN_ALPHA_RE = re.compile(r"[A-Za-z]")
_URL_STRIP_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_WHITESPACE_RE = re.compile(r"\s+")


def detect_dominant_language(text: Optional[str]) -> str:
    """
    Accurately detect dominant script/language ('zh', 'ja', 'ko', 'en') while ignoring URLs.
    Prevents Chinese articles from ever being misclassified or redundantly translated to Chinese.
    """
    if not text:
        return "en"
    cleaned = _URL_STRIP_RE.sub(" ", text[:3000])
    non_space = len(re.sub(r"\s+", "", cleaned))
    if non_space == 0:
        return "en"

    kana = len(_KANA_RE.findall(cleaned))
    if kana >= 6 or (kana / non_space) >= 0.04:
        return "ja"

    hangul = len(_HANGUL_RE.findall(cleaned))
    if hangul >= 6 or (hangul / non_space) >= 0.06:
        return "ko"

    han = len(_HAN_RE.findall(cleaned))
    latin = len(_LATIN_ALPHA_RE.findall(cleaned))
    if han >= 12 and (han >= latin * 0.25 or (han / non_space) >= 0.14):
        return "zh"
    if han >= 4 and latin < han * 2:
        return "zh"
    return "en"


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


def _is_translatable_text(text: str) -> bool:
    """Skip pure URLs, code-like tokens, or ultra-short symbol strings."""
    stripped = text.strip()
    if len(stripped) < 3:
        return False
    without_urls = _URL_STRIP_RE.sub("", stripped).strip()
    if len(without_urls) < 3:
        return False
    # Must contain at least 2 letters or CJK characters
    alpha_or_cjk = len(_CJK_RE.findall(without_urls)) + len(_LATIN_ALPHA_RE.findall(without_urls))
    return alpha_or_cjk >= 2


def extract_structured_blocks_for_bilingual(
    clean_html: Optional[str],
    plain_text: Optional[str] = None,
    max_blocks: int = 80,
) -> list[dict]:
    """
    Extract ordered, structure-preserving editorial blocks (headings, paragraphs, quotes,
    list items, code blocks, and images) for high-fidelity Immersive-Translate-grade rendering.
    """
    blocks: list[dict] = []
    seen_texts: set[str] = set()

    def _append_block(
        kind: str,
        original: str = "",
        src: Optional[str] = None,
        alt: Optional[str] = None,
        translatable: bool = True,
    ) -> None:
        if len(blocks) >= max_blocks:
            return
        if kind != "img":
            norm = original.strip()
            if not norm:
                return
            # Deduplicate immediate repeated text
            if blocks and blocks[-1]["kind"] == kind and blocks[-1]["original"] == norm:
                return
            blocks.append(
                {
                    "index": len(blocks),
                    "kind": kind,
                    "original": norm,
                    "translated": "" if translatable else norm,
                    "translatable": translatable,
                }
            )
            seen_texts.add(norm)
        elif src:
            blocks.append(
                {
                    "index": len(blocks),
                    "kind": "img",
                    "original": "",
                    "translated": "",
                    "src": src,
                    "alt": (alt or "").strip(),
                    "translatable": False,
                }
            )

    if clean_html:
        soup = BeautifulSoup(clean_html, "lxml")
        root = soup.body or soup
        block_tags = {"h1", "h2", "h3", "h4", "p", "blockquote", "li", "pre", "img"}

        def _walk(node) -> None:
            if len(blocks) >= max_blocks:
                return
            for child in getattr(node, "children", []):
                tag_name = getattr(child, "name", None)
                if not tag_name:
                    continue
                tag_name = tag_name.lower()

                if tag_name == "pre":
                    code_txt = child.get_text("\n", strip=False).strip()
                    if code_txt:
                        _append_block("code", original=code_txt[:3000], translatable=False)
                    continue

                if tag_name == "img":
                    src = child.get("src")
                    if src and urlparse(src).scheme in {"http", "https"}:
                        _append_block("img", src=src, alt=child.get("alt"), translatable=False)
                    continue

                if tag_name in {"h1", "h2", "h3", "h4"}:
                    txt = _WHITESPACE_RE.sub(" ", child.get_text(" ", strip=True)).strip()
                    if txt:
                        _append_block(tag_name, original=txt, translatable=_is_translatable_text(txt))
                    continue

                if tag_name == "blockquote":
                    txt = _WHITESPACE_RE.sub(" ", child.get_text(" ", strip=True)).strip()
                    if txt:
                        _append_block("blockquote", original=txt, translatable=_is_translatable_text(txt))
                    continue

                if tag_name == "li":
                    # Avoid duplicating nested lists if they have nested <ul>/<ol>
                    direct_clone = BeautifulSoup(str(child), "lxml")
                    for nested in direct_clone.find_all(["ul", "ol"]):
                        nested.decompose()
                    txt = _WHITESPACE_RE.sub(" ", direct_clone.get_text(" ", strip=True)).strip()
                    if txt:
                        _append_block("li", original=txt, translatable=_is_translatable_text(txt))
                    for sub_list in child.find_all(["ul", "ol"], recursive=False):
                        _walk(sub_list)
                    continue

                if tag_name == "p":
                    # Extract embedded images inside <p> cleanly alongside text
                    imgs = child.find_all("img")
                    txt = _WHITESPACE_RE.sub(" ", child.get_text(" ", strip=True)).strip()
                    if txt:
                        _append_block("p", original=txt, translatable=_is_translatable_text(txt))
                    for img in imgs:
                        src = img.get("src")
                        if src and urlparse(src).scheme in {"http", "https"}:
                            _append_block("img", src=src, alt=img.get("alt"), translatable=False)
                    continue

                # Container element (div, section, article, figure, ul, ol, etc.)
                if child.find(block_tags):
                    _walk(child)
                elif tag_name in {"div", "section", "figcaption"}:
                    txt = _WHITESPACE_RE.sub(" ", child.get_text(" ", strip=True)).strip()
                    if len(txt) >= 16 and txt not in seen_texts:
                        _append_block("p", original=txt, translatable=_is_translatable_text(txt))

        _walk(root)

    if not blocks and plain_text:
        for chunk in re.split(r"\n{2,}|\r\n\r\n", plain_text):
            txt = _WHITESPACE_RE.sub(" ", chunk).strip()
            if len(txt) >= 8:
                _append_block("p", original=txt, translatable=_is_translatable_text(txt))
        if not blocks and plain_text.strip():
            # Single-block fallback split by single newline or sentences
            for line in plain_text.splitlines():
                txt = _WHITESPACE_RE.sub(" ", line).strip()
                if len(txt) >= 8:
                    _append_block("p", original=txt, translatable=_is_translatable_text(txt))

    return blocks


def split_paragraphs_for_bilingual(clean_html: Optional[str], plain_text: Optional[str] = None) -> list[str]:
    """Backward-compatible plain paragraph list extractor."""
    structured = extract_structured_blocks_for_bilingual(clean_html, plain_text, max_blocks=40)
    return [b["original"] for b in structured if b.get("translatable") and b.get("original")]
