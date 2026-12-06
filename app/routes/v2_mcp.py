"""
Native Model Context Protocol (MCP) Server Endpoint (JSON-RPC 2.0 over HTTP).
Allows Claude Desktop, Cursor, Antigravity, and OpenClaw to directly search and cite the user's
curated Briefly intelligence feed, story clusters, daily briefings, and personal highlights.
"""

import json
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.models import Article, DailyBriefing, Highlight, RSSSource, StoryCluster, User, get_db
from app.services import clustering_service

router = APIRouter(tags=["v2 MCP Server"])

MCP_TOOLS = [
    {
        "name": "search_articles",
        "description": "在用户订阅的 Briefly 情报库中按关键词或自然语言语义检索最新文章，返回标题、AI 摘要、评分与原文链接。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "搜索关键词或自然语言问题"},
                "limit": {"type": "integer", "default": 8, "minimum": 1, "maximum": 30},
            },
            "required": ["query"],
        },
    },
    {
        "name": "get_story_clusters",
        "description": "获取最近去重聚簇后的跨源热点事件列表（将多家媒体报道的同一事件合并为 1 条）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "default": 10, "minimum": 1, "maximum": 30},
            },
        },
    },
    {
        "name": "get_daily_briefing",
        "description": "获取最新一期 Briefly AI 每日情报晨报（含宏观总览、精选条目与播客口播稿）。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "get_article_fulltext",
        "description": "按文章 ID 获取净化后的正文全文、AI 结构化要点与标签。",
        "inputSchema": {
            "type": "object",
            "properties": {"article_id": {"type": "integer"}},
            "required": ["article_id"],
        },
    },
    {
        "name": "get_highlights",
        "description": "获取用户在 Briefly 阅读过程中保存的划线高亮与个人批注笔记。",
        "inputSchema": {
            "type": "object",
            "properties": {"limit": {"type": "integer", "default": 20}},
        },
    },
    {
        "name": "list_subscriptions",
        "description": "列出当前所有启用的 RSS 订阅源、分组与抓取状态。",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


@router.get("/api/v2/mcp/info")
async def get_mcp_info(request: Request):
    base_url = str(request.base_url).rstrip("/")
    return {
        "name": "briefly-intelligence-mcp",
        "version": "2.0.0",
        "protocol_version": "2024-11-05",
        "endpoint": f"{base_url}/mcp",
        "tools": [t["name"] for t in MCP_TOOLS],
        "client_config_example": {
            "mcpServers": {
                "briefly": {
                    "url": f"{base_url}/mcp",
                    "headers": {"Authorization": "Bearer <YOUR_TOKEN_OR_EMPTY_IN_SINGLE_USER>"},
                }
            }
        },
    }


async def _execute_mcp_tool(
    name: str,
    arguments: Dict[str, Any],
    db: AsyncSession,
) -> Dict[str, Any]:
    if name == "search_articles":
        query = str(arguments.get("query", "")).strip()
        limit = min(30, max(1, int(arguments.get("limit", 8))))
        res = await db.execute(
            select(Article, RSSSource.name)
            .join(RSSSource, Article.source_id == RSSSource.id)
            .where(Article.is_muted == False)
            .order_by(Article.published_at.desc())
            .limit(250)
        )
        rows = list(res.all())
        source_map = {a.id: sname for a, sname in rows}
        ranked = clustering_service.semantic_rank_articles(query, [a for a, _ in rows], top_k=limit)
        items = [
            {
                "id": a.id,
                "title": a.title,
                "source": source_map.get(a.id),
                "published_at": a.published_at.isoformat() if a.published_at else None,
                "ai_score": a.ai_score,
                "one_liner": a.one_liner,
                "summary": a.summary or (a.description or "")[:240],
                "link": a.link,
                "relevance": score,
            }
            for a, score in ranked
        ]
        return {"query": query, "count": len(items), "articles": items}

    if name == "get_story_clusters":
        limit = min(30, max(1, int(arguments.get("limit", 10))))
        res = await db.execute(
            select(StoryCluster).order_by(StoryCluster.last_published_at.desc()).limit(limit)
        )
        clusters = [
            {
                "id": c.id,
                "title": c.title,
                "article_count": c.article_count,
                "avg_score": c.avg_score,
                "summary": c.summary,
                "primary_article_id": c.primary_article_id,
                "last_published_at": c.last_published_at.isoformat() if c.last_published_at else None,
            }
            for c in res.scalars().all()
        ]
        return {"count": len(clusters), "clusters": clusters}

    if name == "get_daily_briefing":
        res = await db.execute(select(DailyBriefing).order_by(DailyBriefing.created_at.desc()).limit(1))
        b = res.scalar_one_or_none()
        if not b:
            return {"message": "尚未生成每日晨报"}
        return {
            "id": b.id,
            "date": b.briefing_date,
            "title": b.title,
            "executive_summary": b.executive_summary,
            "stories": json.loads(b.stories_json or "[]"),
            "podcast_script": b.podcast_script,
        }

    if name == "get_article_fulltext":
        art_id = int(arguments.get("article_id", 0))
        art = await db.get(Article, art_id)
        if not art:
            return {"error": f"Article {art_id} not found"}
        return {
            "id": art.id,
            "title": art.title,
            "link": art.link,
            "author": art.author,
            "published_at": art.published_at.isoformat() if art.published_at else None,
            "one_liner": art.one_liner,
            "summary": art.summary,
            "key_points": json.loads(art.key_points_json or "[]"),
            "ai_tags": json.loads(art.ai_tags_json or "[]"),
            "content": art.content or art.description or "",
        }

    if name == "get_highlights":
        limit = min(50, max(1, int(arguments.get("limit", 20))))
        res = await db.execute(
            select(Highlight, Article.title, Article.link)
            .join(Article, Highlight.article_id == Article.id)
            .order_by(Highlight.created_at.desc())
            .limit(limit)
        )
        items = [
            {
                "id": h.id,
                "article_id": h.article_id,
                "article_title": title,
                "article_link": link,
                "quote": h.quote,
                "note": h.note,
                "color": h.color,
            }
            for h, title, link in res.all()
        ]
        return {"count": len(items), "highlights": items}

    if name == "list_subscriptions":
        res = await db.execute(select(RSSSource).where(RSSSource.enabled == True).order_by(RSSSource.folder, RSSSource.name))
        items = [
            {
                "id": s.id,
                "name": s.name,
                "folder": s.folder,
                "url": s.url,
                "last_fetched": s.last_fetched.isoformat() if s.last_fetched else None,
            }
            for s in res.scalars().all()
        ]
        return {"count": len(items), "subscriptions": items}

    raise ValueError(f"Unknown MCP tool: {name}")


@router.post("/mcp")
async def mcp_jsonrpc_endpoint(
    payload: Dict[str, Any],
    _user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    req_id = payload.get("id")
    method = payload.get("method", "")
    params = payload.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "briefly-intelligence-mcp", "version": "2.0.0"},
            },
        }

    if method == "notifications/initialized":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": MCP_TOOLS}}

    if method == "tools/call":
        tool_name = params.get("name", "")
        arguments = params.get("arguments") or {}
        try:
            data = await _execute_mcp_tool(tool_name, arguments, db)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Tool execution error: {exc}"}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }
