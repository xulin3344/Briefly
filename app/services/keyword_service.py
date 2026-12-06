"""
v2 Dual-Mode Keyword & Rule Engine:
- Fixes CJK matching bug (no longer breaks Chinese substrings with \\b word boundaries!)
- Smart ASCII boundary matching (?<![A-Za-z0-9_]) so "ai" matches "最新AI进展" & "AI news" but NOT "email"
- Supports dual rule modes:
    * watch (关注雷达): marks is_filtered=True + optional auto_favorite / auto_push
    * mute  (降噪屏蔽): marks is_muted=True + optional auto_mark_read
- Batch-updates match counts in a single DB commit (fixes N+1 commit bottleneck)
"""

import json
import re
from typing import List, Optional, Set, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models import Article, KeywordConfig

logger = get_logger(__name__)

_ASCII_WORD_RE = re.compile(r"^[A-Za-z0-9_+#.\- ]+$")


def compile_keyword_pattern(keyword: str, is_regex: bool = False) -> re.Pattern:
    """
    Build a safe case-insensitive regex that works cleanly for both English/ASCII and CJK scripts.
    - Pure ASCII terms use ASCII alphanumeric boundaries so "ai" won't match "email" while STILL
      matching Chinese-adjacent text like "最新AI发展".
    - CJK / mixed scripts use direct substring matching.
    """
    cleaned = keyword.strip()
    if is_regex:
        try:
            return re.compile(cleaned, re.IGNORECASE)
        except re.error:
            logger.warning("Invalid regex rule '%s', falling back to literal match", cleaned)

    escaped = re.escape(cleaned)
    if _ASCII_WORD_RE.match(cleaned):
        return re.compile(rf"(?<![A-Za-z0-9_]){escaped}(?![A-Za-z0-9_])", re.IGNORECASE)
    return re.compile(escaped, re.IGNORECASE)


class KeywordFilter:
    def __init__(self, keywords: Optional[List[str]] = None, min_length: int = 1):
        self._keywords: Set[str] = set()
        self._patterns: List[re.Pattern] = []
        self._original_keywords: List[str] = []
        self._min_length = min_length

        if keywords:
            self.add_keywords(keywords)

    def add_keywords(self, keywords: List[str], is_regex: bool = False):
        for keyword in keywords:
            if keyword and keyword.strip():
                keyword_clean = keyword.strip()
                if len(keyword_clean) < self._min_length:
                    continue
                if keyword_clean.lower() in self._keywords:
                    continue
                self._keywords.add(keyword_clean.lower())
                self._original_keywords.append(keyword_clean)
                self._patterns.append(compile_keyword_pattern(keyword_clean, is_regex=is_regex))

    def clear(self):
        self._keywords.clear()
        self._patterns.clear()
        self._original_keywords.clear()

    def matches(self, text: str, title: Optional[str] = None) -> Tuple[bool, List[str], bool]:
        if not text or not self._patterns:
            return False, [], False

        matched: List[str] = []
        title_match = False
        title_target = title if title is not None else text

        for i, pattern in enumerate(self._patterns):
            if pattern.search(text):
                matched.append(self._original_keywords[i])
                if pattern.search(title_target):
                    title_match = True

        return (len(matched) > 0, matched, title_match)

    def filter_articles(self, articles: List[Article]) -> Tuple[List[Article], List[Article]]:
        matched = []
        unmatched = []

        for article in articles:
            title = article.title or ""
            description = article.description or ""
            content = article.content or ""
            text_to_check = f"{title} {description} {content}"
            is_match, _, _ = self.matches(text_to_check, title=title)
            if is_match:
                matched.append(article)
            else:
                unmatched.append(article)

        return matched, unmatched

    @property
    def keyword_count(self) -> int:
        return len(self._keywords)


async def load_keywords_from_db(db: AsyncSession) -> List[str]:
    result = await db.execute(select(KeywordConfig).where(KeywordConfig.enabled == True))
    return [kw.keyword for kw in result.scalars().all()]


async def create_filter_from_db(db: AsyncSession) -> KeywordFilter:
    keywords = await load_keywords_from_db(db)
    return KeywordFilter(keywords)


async def filter_articles_by_keywords(
    db: AsyncSession,
    article_ids: Optional[List[int]] = None,
    recompute_all: bool = False,
) -> List[int]:
    """
    Evaluate all enabled Watchlist & Mute rules against articles in one efficient pass
    with a single batch DB commit.
    """
    rules_result = await db.execute(select(KeywordConfig).where(KeywordConfig.enabled == True))
    rules = list(rules_result.scalars().all())

    if not rules:
        if recompute_all:
            res = await db.execute(select(Article))
            for art in res.scalars().all():
                art.is_filtered = False
                art.is_muted = False
                art.matched_rules_json = None
            await db.commit()
        return []

    compiled_rules = [
        (rule, compile_keyword_pattern(rule.keyword, is_regex=bool(rule.is_regex)))
        for rule in rules
    ]

    query = select(Article)
    if article_ids:
        query = query.where(Article.id.in_(article_ids))
    elif not recompute_all:
        query = query.where(Article.is_filtered == False, Article.is_muted == False)

    result = await db.execute(query)
    articles = list(result.scalars().all())

    affected_ids: List[int] = []
    rule_hit_increments: dict[int, int] = {r.id: 0 for r in rules}

    for article in articles:
        text_to_check = f"{article.title or ''} {article.description or ''} {article.content or ''}"
        watch_hits: List[str] = []
        mute_hits: List[str] = []
        auto_fav = False
        auto_read = False

        for rule, pattern in compiled_rules:
            if rule.source_id is not None and rule.source_id != article.source_id:
                continue
            if pattern.search(text_to_check):
                rule_hit_increments[rule.id] += 1
                if (rule.mode or "watch") == "mute":
                    mute_hits.append(rule.keyword)
                    if rule.auto_mark_read:
                        auto_read = True
                else:
                    watch_hits.append(rule.keyword)
                    if rule.auto_favorite:
                        auto_fav = True

        if watch_hits or mute_hits:
            article.is_filtered = len(watch_hits) > 0
            article.is_muted = len(mute_hits) > 0
            article.matched_rules_json = json.dumps(watch_hits + mute_hits, ensure_ascii=False)
            if auto_fav:
                article.is_favorite = True
            if auto_read:
                article.is_read = True
            affected_ids.append(article.id)
        elif recompute_all:
            article.is_filtered = False
            article.is_muted = False
            article.matched_rules_json = None

    for rule in rules:
        inc = rule_hit_increments.get(rule.id, 0)
        if recompute_all:
            rule.match_count = inc
        elif inc > 0:
            rule.match_count = (rule.match_count or 0) + inc

    await db.commit()
    return affected_ids


async def get_filtered_articles(db: AsyncSession, limit: int = 50, offset: int = 0) -> List[Article]:
    result = await db.execute(
        select(Article)
        .where(Article.is_filtered == True)
        .order_by(Article.published_at.desc())
        .offset(offset)
        .limit(limit)
    )
    return list(result.scalars().all())


async def get_unfiltered_articles(db: AsyncSession, limit: int = 50, offset: int = 0) -> List[Article]:
    result = await db.execute(
        select(Article)
        .where(Article.is_filtered == False, Article.is_muted == False)
        .order_by(Article.published_at.desc())
        .offset(offset)
        .limit(limit)
    )
    return list(result.scalars().all())


async def check_keyword_exists(db: AsyncSession, keyword: str) -> bool:
    result = await db.execute(
        select(KeywordConfig.id).where(KeywordConfig.keyword == keyword.lower().strip())
    )
    return result.scalar_one_or_none() is not None


def test_keyword_match(keyword: str, text: str, is_regex: bool = False) -> tuple:
    filter_obj = KeywordFilter()
    filter_obj.add_keywords([keyword], is_regex=is_regex)
    return filter_obj.matches(text)
