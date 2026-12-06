"""
Hybrid Semantic Deduplication, Event Story Clustering & Local RAG Retrieval Engine.

Works 100% out-of-the-box with zero API keys via bilingual CJK-bigram + Latin-token TF-IDF cosine
similarity, AND seamlessly upgrades to dense vector cosine similarity whenever embedding vectors
are populated via an OpenAI-compatible embedding model.
"""

import json
import math
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models import Article, StoryCluster

logger = get_logger(__name__)

_TOKEN_RE = re.compile(r"[a-z0-9]{2,}|[\u4e00-\u9fff]+")
_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have",
    "has", "had", "not", "but", "you", "your", "about", "into", "new", "how", "why",
    "what", "when", "will", "can", "all", "more", "out", "over", "after", "one", "two",
}


def extract_bilingual_features(text: str) -> Counter:
    """
    Tokenize mixed Chinese/English text into normalized unigram (Latin) + overlapping bigram (CJK)
    term counts so cross-source Chinese & English news headlines cluster accurately without jieba.
    """
    if not text:
        return Counter()
    lowered = text.lower()
    counts: Counter = Counter()
    for match in _TOKEN_RE.findall(lowered):
        if match[0].isascii():
            if match not in _STOPWORDS:
                counts[match] += 1
        else:
            # Generate overlapping CJK bigrams + single chars for short spans
            n = len(match)
            if n == 1:
                counts[match] += 1
            else:
                for i in range(n - 1):
                    counts[match[i : i + 2]] += 1
    return counts


def sparse_cosine_similarity(vec_a: Dict[str, float], vec_b: Dict[str, float]) -> float:
    if not vec_a or not vec_b:
        return 0.0
    if len(vec_a) > len(vec_b):
        vec_a, vec_b = vec_b, vec_a
    dot = sum(val * vec_b.get(k, 0.0) for k, val in vec_a.items())
    if dot <= 0.0:
        return 0.0
    norm_a = math.sqrt(sum(v * v for v in vec_a.values()))
    norm_b = math.sqrt(sum(v * v for v in vec_b.values()))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def dense_cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def _article_sparse_vector(article: Article, idf: Dict[str, float]) -> Dict[str, float]:
    # Weight title 2.5x stronger than description snippet for high-precision event matching
    title_feats = extract_bilingual_features(article.title or "")
    desc_feats = extract_bilingual_features((article.description or "")[:300])
    combined: Dict[str, float] = {}
    for term, cnt in title_feats.items():
        combined[term] = combined.get(term, 0.0) + cnt * 2.5
    for term, cnt in desc_feats.items():
        combined[term] = combined.get(term, 0.0) + cnt * 0.8
    return {t: (1.0 + math.log(w)) * idf.get(t, 1.0) for t, w in combined.items() if w > 0}


def _parse_dense_embedding(raw: Optional[str]) -> Optional[List[float]]:
    if not raw:
        return None
    try:
        arr = json.loads(raw)
        if isinstance(arr, list) and arr and isinstance(arr[0], (int, float)):
            return [float(x) for x in arr]
    except (ValueError, TypeError):
        pass
    return None


def _build_idf(articles: List[Article]) -> Dict[str, float]:
    n_docs = max(1, len(articles))
    df: Counter = Counter()
    for art in articles:
        feats = extract_bilingual_features(f"{art.title or ''} {(art.description or '')[:300]}")
        for term in feats.keys():
            df[term] += 1
    return {term: math.log((n_docs + 1.0) / (freq + 1.0)) + 1.0 for term, freq in df.items()}


def semantic_rank_articles(
    query: str,
    articles: List[Article],
    top_k: int = 8,
) -> List[Tuple[Article, float]]:
    """Rank candidate articles by bilingual semantic/TF-IDF relevance to a natural language query."""
    if not query or not articles:
        return []
    idf = _build_idf(articles)
    q_feats = extract_bilingual_features(query)
    q_vec = {t: (1.0 + math.log(w)) * idf.get(t, 1.5) for t, w in q_feats.items()}

    scored: List[Tuple[Article, float]] = []
    for art in articles:
        a_vec = _article_sparse_vector(art, idf)
        sim = sparse_cosine_similarity(q_vec, a_vec)
        if query.lower() in (art.title or "").lower():
            sim += 0.35
        if sim > 0.02:
            scored.append((art, round(sim, 4)))

    scored.sort(key=lambda pair: pair[1], reverse=True)
    return scored[:top_k]


async def cluster_recent_articles(
    db: AsyncSession,
    hours: int = 72,
    sparse_threshold: float = 0.40,
    dense_threshold: float = 0.84,
) -> dict:
    """
    Cluster semantically duplicate/related news stories published within the last `hours`
    into StoryCluster records so users see 1 consolidated Story Card instead of 10 duplicate posts.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
    result = await db.execute(
        select(Article)
        .where(Article.published_at >= cutoff, Article.is_muted == False)
        .order_by(Article.published_at.desc())
        .limit(400)
    )
    articles = list(result.scalars().all())

    if len(articles) < 2:
        return {"clustered_articles": 0, "multi_source_clusters": 0}

    idf = _build_idf(articles)
    sparse_vecs = {art.id: _article_sparse_vector(art, idf) for art in articles}
    dense_vecs = {art.id: _parse_dense_embedding(art.embedding_json) for art in articles}

    # Greedy single-pass clustering ordered newest-first
    groups: List[List[Article]] = []
    group_reps: List[Article] = []

    for art in articles:
        best_idx = -1
        best_sim = 0.0
        art_dense = dense_vecs[art.id]
        art_sparse = sparse_vecs[art.id]

        for idx, rep in enumerate(group_reps):
            rep_dense = dense_vecs[rep.id]
            if art_dense and rep_dense:
                sim = dense_cosine_similarity(art_dense, rep_dense)
                threshold = dense_threshold
            else:
                sim = sparse_cosine_similarity(art_sparse, sparse_vecs[rep.id])
                threshold = sparse_threshold

            if sim >= threshold and sim > best_sim:
                best_sim = sim
                best_idx = idx

        if best_idx >= 0:
            groups[best_idx].append(art)
        else:
            groups.append([art])
            group_reps.append(art)

    multi_source_clusters = 0
    clustered_articles = 0

    for group in groups:
        if len(group) < 2:
            continue

        # Pick best primary article (prefer highest ai_score, then longest content, then newest)
        group.sort(
            key=lambda a: (
                a.ai_score if a.ai_score is not None else -1.0,
                1 if a.has_summary else 0,
                len(a.content or ""),
            ),
            reverse=True,
        )
        primary = group[0]

        # Reuse existing cluster if primary or any member already belongs to one
        existing_cluster_id = next((a.cluster_id for a in group if a.cluster_id), None)
        cluster: Optional[StoryCluster] = None
        if existing_cluster_id:
            cluster = await db.get(StoryCluster, existing_cluster_id)

        scores = [a.ai_score for a in group if a.ai_score is not None]
        avg_score = round(sum(scores) / len(scores), 2) if scores else 0.0

        tags_counter: Counter = Counter()
        for a in group:
            if a.ai_tags_json:
                try:
                    for tag in json.loads(a.ai_tags_json):
                        tags_counter[str(tag)] += 1
                except ValueError:
                    pass
        top_tags = [t for t, _ in tags_counter.most_common(5)]

        def _to_utc(dt: datetime) -> datetime:
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)

        pub_dates = [_to_utc(a.published_at) for a in group if a.published_at]
        first_pub = min(pub_dates) if pub_dates else datetime.now(timezone.utc)
        last_pub = max(pub_dates) if pub_dates else datetime.now(timezone.utc)

        if cluster is None:
            cluster = StoryCluster(
                title=primary.title,
                summary=primary.summary or primary.one_liner or primary.description,
                primary_article_id=primary.id,
                article_count=len(group),
                avg_score=avg_score,
                tags_json=json.dumps(top_tags, ensure_ascii=False),
                first_published_at=first_pub,
                last_published_at=last_pub,
            )
            db.add(cluster)
            await db.flush()
        else:
            cluster.title = primary.title
            cluster.summary = primary.summary or primary.one_liner or primary.description
            cluster.primary_article_id = primary.id
            cluster.article_count = len(group)
            cluster.avg_score = avg_score
            cluster.tags_json = json.dumps(top_tags, ensure_ascii=False)
            cluster.first_published_at = first_pub
            cluster.last_published_at = last_pub

        for art in group:
            art.cluster_id = cluster.id

        multi_source_clusters += 1
        clustered_articles += len(group)

    await db.commit()
    logger.info(
        "Story clustering complete: %s clusters covering %s articles",
        multi_source_clusters,
        clustered_articles,
    )
    return {
        "clustered_articles": clustered_articles,
        "multi_source_clusters": multi_source_clusters,
    }
