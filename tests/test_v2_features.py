"""
Briefly v2.0 Comprehensive Regression & Feature Test Suite.
Covers security hardening (XSS, SSRF), data safety (no favorite wipe), CJK rules,
story clustering, OPML, multi-tenant JWT auth, highlights, briefings, media proxy, and MCP.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.core.sanitizer import html_to_plain_text, sanitize_html
from app.core.security import sign_proxy_url
from app.core.url_safety import UnsafeURLError, resolve_rsshub_url, sanitize_link_url, validate_external_url
from app.services.keyword_service import KeywordFilter


@pytest.fixture(scope="module")
def v2_client():
    from app.main import app

    with TestClient(app) as client:
        yield client


class TestSecurityAndSanitization:
    def test_stored_xss_stripped_by_nh3(self):
        dirty = (
            '<p>Hello <strong>World</strong></p>'
            '<script>alert("xss")</script>'
            '<img src="https://example.com/a.jpg" onerror="fetch(\'https://evil.com\')">'
            '<a href="javascript:alert(1)">click</a>'
        )
        clean = sanitize_html(dirty, base_url="https://example.com/post/1")
        assert "<script>" not in clean
        assert "onerror" not in clean
        assert "javascript:" not in clean
        assert "<strong>World</strong>" in clean
        assert "https://example.com/a.jpg" in clean

    def test_plain_text_strips_html_tags_and_entities(self):
        raw = "<p>2026 &amp; AI &nbsp; <b>突破</b></p>"
        assert html_to_plain_text(raw) == "2026 & AI 突破"

    def test_ssrf_blocks_private_and_metadata_hosts(self):
        for bad in (
            "http://127.0.0.1:8000/api/status",
            "http://localhost/admin",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/secret",
            "http://192.168.1.1/router",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ):
            with pytest.raises(UnsafeURLError):
                validate_external_url(bad, resolve_dns=False)

    def test_rsshub_protocol_resolution(self):
        resolved = resolve_rsshub_url("rsshub://github/trending/daily")
        assert resolved.endswith("/github/trending/daily")
        assert resolved.startswith("http")

    def test_sanitize_link_blocks_javascript(self):
        assert sanitize_link_url("javascript:alert(1)") == ""
        assert sanitize_link_url("https://example.com/a") == "https://example.com/a"

    def test_auto_reset_disabled_by_default(self):
        assert settings.AUTO_RESET_ENABLED is False
        assert settings.FETCH_TODAY_ONLY is False

    def test_media_proxy_rejects_bad_signature_and_ssrf(self, v2_client):
        r1 = v2_client.get("/api/v2/media/proxy?url=https://example.com/a.png&sig=bad")
        assert r1.status_code == 403

        ssrf_url = "http://127.0.0.1/internal.png"
        valid_sig = sign_proxy_url(ssrf_url)
        r2 = v2_client.get(f"/api/v2/media/proxy?url={ssrf_url}&sig={valid_sig}")
        assert r2.status_code == 403


class TestCJKKeywordAndDualModeRules:
    def test_cjk_and_smart_ascii_matching(self):
        kf = KeywordFilter(["人工智能", "AI", "DeepSeek"])
        assert kf.matches("最新人工智能大模型突破")[0] is True
        assert kf.matches("最新AI大模型发布")[0] is True
        assert kf.matches("AI and Machine Learning")[0] is True
        assert kf.matches("Check your daily email inbox")[0] is False  # 'ai' in daily/email must NOT match
        assert kf.matches("深度解析 DeepSeek-R1 推理架构")[0] is True


class TestDataSafetyClusteringAndAPIs:
    @pytest.mark.asyncio
    async def test_favorites_protected_from_cleanup_and_age_cutoff(self, v2_client):
        from app.models import Article, AsyncSessionLocal, Highlight, RSSSource
        from app.services.cleanup_service import cleanup_old_articles

        old_date = datetime.now(timezone.utc) - timedelta(days=90)
        async with AsyncSessionLocal() as db:
            src = RSSSource(name="Safety Source", url=f"https://example.com/{uuid4()}/rss")
            db.add(src)
            await db.flush()

            fav_art = Article(
                source_id=src.id,
                guid=f"fav-{uuid4()}",
                title="Old Favorite Article",
                link="https://example.com/fav",
                description="Protected favorite",
                content="Full favorite content body",
                content_html="<p>Full favorite content body</p>",
                published_at=old_date,
                is_favorite=True,
            )
            hl_art = Article(
                source_id=src.id,
                guid=f"hl-{uuid4()}",
                title="Old Highlighted Article",
                link="https://example.com/hl",
                description="Protected highlight",
                published_at=old_date,
                is_favorite=False,
            )
            stale_art = Article(
                source_id=src.id,
                guid=f"stale-{uuid4()}",
                title="Old Disposable Article",
                link="https://example.com/stale",
                published_at=old_date,
                is_favorite=False,
            )
            db.add_all([fav_art, hl_art, stale_art])
            await db.flush()

            db.add(Highlight(user_id=1, article_id=hl_art.id, quote="Important quote", color="amber"))
            await db.commit()

            fav_id, hl_id, stale_id = fav_art.id, hl_art.id, stale_art.id

            await cleanup_old_articles(db, days=30)

            assert await db.get(Article, fav_id) is not None
            assert await db.get(Article, hl_id) is not None
            assert await db.get(Article, stale_id) is None

        # Favorites API must still return 90-day-old favorite
        fav_resp = v2_client.get("/api/articles/favorites")
        assert fav_resp.status_code == 200
        fav_ids = [a["id"] for a in fav_resp.json()]
        assert fav_id in fav_ids

        # Article detail API must return full content + content_html + source_name
        detail = v2_client.get(f"/api/articles/{fav_id}")
        assert detail.status_code == 200
        payload = detail.json()
        assert payload["content"] == "Full favorite content body"
        assert payload["content_html"] == "<p>Full favorite content body</p>"
        assert payload["source_name"] == "Safety Source"

    @pytest.mark.asyncio
    async def test_semantic_story_clustering_groups_duplicate_news(self, v2_client):
        from app.models import Article, AsyncSessionLocal, RSSSource
        from app.services.clustering_service import cluster_recent_articles

        now = datetime.now(timezone.utc)
        async with AsyncSessionLocal() as db:
            s1 = RSSSource(name="Tech Media A", url=f"https://example.com/{uuid4()}/a.xml")
            s2 = RSSSource(name="Tech Media B", url=f"https://example.com/{uuid4()}/b.xml")
            db.add_all([s1, s2])
            await db.flush()

            a1 = Article(
                source_id=s1.id,
                guid=f"c1-{uuid4()}",
                title="OpenAI 正式发布新一代推理模型，代码与数学能力大幅跃升",
                link="https://example.com/news-a",
                description="OpenAI 今日发布新一代推理模型，显著提升复杂编程与数学推理表现。",
                published_at=now,
                ai_score=9.2,
            )
            a2 = Article(
                source_id=s2.id,
                guid=f"c2-{uuid4()}",
                title="快讯：OpenAI 正式发布新一代推理模型，编程数学能力跃升",
                link="https://example.com/news-b",
                description="OpenAI 今日推出新一代推理模型，在复杂代码和数学评测中刷新纪录。",
                published_at=now,
                ai_score=8.4,
            )
            db.add_all([a1, a2])
            await db.commit()

            stats = await cluster_recent_articles(db, hours=48)
            assert stats["multi_source_clusters"] >= 1
            await db.refresh(a1)
            await db.refresh(a2)
            assert a1.cluster_id is not None
            assert a1.cluster_id == a2.cluster_id

        resp = v2_client.get("/api/v2/clusters")
        assert resp.status_code == 200
        assert resp.json()["total"] >= 1


class TestOPMLAuthHighlightsBriefingAndMCP:
    def test_opml_import_and_export(self, v2_client):
        uid = uuid4().hex[:8]
        opml = f"""<?xml version="1.0" encoding="UTF-8"?>
        <opml version="2.0">
          <head><title>Test</title></head>
          <body>
            <outline text="AI 前沿" title="AI 前沿">
              <outline type="rss" text="Feed {uid}" title="Feed {uid}" xmlUrl="https://example.com/opml-{uid}.xml"/>
            </outline>
          </body>
        </opml>"""
        imp = v2_client.post("/api/sources/opml/import", json={"opml_xml": opml})
        assert imp.status_code == 200
        assert imp.json()["added"] == 1

        exp = v2_client.get("/api/sources/opml/export")
        assert exp.status_code == 200
        assert f"opml-{uid}.xml" in exp.text

    def test_multi_tenant_auth_and_sync_flow(self, v2_client):
        uname = f"reader_{uuid4().hex[:6]}"
        reg = v2_client.post(
            "/api/v2/auth/register",
            json={"username": uname, "email": f"{uname}@example.com", "password": "Password123!"},
        )
        assert reg.status_code == 201
        tokens = reg.json()
        access = tokens["access_token"]
        refresh = tokens["refresh_token"]

        me = v2_client.get("/api/v2/auth/me", headers={"Authorization": f"Bearer {access}"})
        assert me.status_code == 200
        assert me.json()["username"] == uname

        ref = v2_client.post("/api/v2/auth/refresh", json={"refresh_token": refresh})
        assert ref.status_code == 200
        assert "access_token" in ref.json()

        sync = v2_client.get("/api/v2/auth/sync", headers={"Authorization": f"Bearer {access}"})
        assert sync.status_code == 200
        assert "next_cursor" in sync.json()

    def test_briefing_generation_and_mcp_server(self, v2_client):
        brief = v2_client.post(
            "/api/v2/briefings/generate",
            json={"edition": "morning", "hours": 48, "generate_audio": False},
        )
        assert brief.status_code == 201
        assert "title" in brief.json()

        # MCP initialize & tools/list & tools/call
        init_res = v2_client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert init_res.status_code == 200
        assert init_res.json()["result"]["serverInfo"]["name"] == "briefly-intelligence-mcp"

        tools_res = v2_client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tool_names = [t["name"] for t in tools_res.json()["result"]["tools"]]
        assert "search_articles" in tool_names
        assert "get_daily_briefing" in tool_names
        assert "get_story_clusters" in tool_names

        call_res = v2_client.post(
            "/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "get_daily_briefing", "arguments": {}},
            },
        )
        assert call_res.status_code == 200
        assert call_res.json()["result"]["isError"] is False

    def test_root_serves_built_react_v2_spa(self, v2_client):
        res = v2_client.get("/")
        assert res.status_code == 200
        assert "Briefly v2.0" in res.text
        assert "/assets/" in res.text

    def test_antibot_waf_challenge_detection(self):
        from app.services.rss_service import is_antibot_or_challenge_page

        volc_waf = "<html><body>火山引擎 正在进行安全检测... 为保障您的访问安全，系统正在检测当前网络环境，该过程通常需要几秒钟，请耐心等待</body></html>"
        assert is_antibot_or_challenge_page(volc_waf, "火山引擎 正在进行安全检测", 200) is True

        cf_waf = "<html><title>Just a moment...</title><div>Checking your browser before accessing</div></html>"
        assert is_antibot_or_challenge_page(cf_waf, "Just a moment...", 503) is True

        normal_article = "<article><h1>深度解析 AI Agent 架构</h1><p>" + ("这是一篇正常的高质量技术文章内容。" * 40) + "</p></article>"
        assert is_antibot_or_challenge_page(normal_article, "这是一篇正常的高质量技术文章内容。" * 40, 200) is False

    def test_rss_directory_search_recommend_and_packs(self, v2_client):
        dir_res = v2_client.get("/api/v2/directory")
        assert dir_res.status_code == 200
        data = dir_res.json()
        assert data["total_catalog"] >= 45
        assert len(data["categories"]) >= 6

        # Search Chinese & English feeds
        zh_res = v2_client.get("/api/v2/directory?q=少数派&language=zh")
        assert zh_res.status_code == 200
        assert any("少数派" in f["name"] for f in zh_res.json()["feeds"])

        # Natural-language smart recommender
        rec_res = v2_client.get("/api/v2/directory/recommend?q=大模型与独立开发效率工具&limit=6")
        assert rec_res.status_code == 200
        recs = rec_res.json()["recommendations"]
        assert len(recs) == 6
        assert all(r.get("reason") for r in recs)

        # Starter packs
        packs_res = v2_client.get("/api/v2/directory/packs")
        assert packs_res.status_code == 200
        assert len(packs_res.json()["packs"]) >= 4

    def test_bilingual_language_detection_and_structured_blocks(self):
        from app.core.sanitizer import (
            detect_dominant_language,
            extract_structured_blocks_for_bilingual,
        )
        from app.services.ai_service import (
            _build_translation_batches,
            _parse_tagged_translations,
            is_same_language,
        )

        assert detect_dominant_language("这是一篇介绍人工智能和大模型架构的中文深度文章。") == "zh"
        assert detect_dominant_language("OpenSSH adds composite post-quantum ML-DSA key exchange support.") == "en"
        assert detect_dominant_language("人工知能と大規模言語モデルの最新動向について解説します。") == "ja"
        assert is_same_language("zh", "zh-CN") is True
        assert is_same_language("zh", "en") is False

        html = """
        <h2>Architecture Overview</h2>
        <p>First paragraph explaining the new streaming translation pipeline.</p>
        <pre><code>const x = 42;</code></pre>
        <blockquote>Important insight from the paper.</blockquote>
        <p><img src="https://example.com/diagram.png" alt="Architecture" /></p>
        """
        blocks = extract_structured_blocks_for_bilingual(html)
        kinds = [b["kind"] for b in blocks]
        assert kinds == ["h2", "p", "code", "blockquote", "img"]
        # Code and image blocks must be preserved non-translatable
        assert blocks[2]["translatable"] is False
        assert blocks[4]["translatable"] is False
        assert blocks[0]["translatable"] is True

        # Delimiter parser & compact first-batch scheduler
        parsed = _parse_tagged_translations("<<<TITLE>>>\n架构总览\n\n<<<0>>>\n第一段译文", ["TITLE", "0"])
        assert parsed == {"TITLE": "架构总览", "0": "第一段译文"}
        batches = _build_translation_batches([(str(i), f"Sentence {i} content.") for i in range(10)])
        assert len(batches[0]) <= 3
        assert sum(len(b) for b in batches) == 10

    def test_chinese_article_skips_redundant_zh_translation_immediately(self, v2_client):
        from app.models import Article, AsyncSessionLocal, RSSSource

        async def _seed_zh():
            uid = uuid4().hex[:8]
            async with AsyncSessionLocal() as db:
                src = RSSSource(name="中文科技源", url=f"https://example.com/zh-rss-{uid}.xml", enabled=True)
                db.add(src)
                await db.flush()
                art = Article(
                    source_id=src.id,
                    guid=f"zh-skip-{uid}",
                    title="深度剖析国产大模型端侧部署与推理加速实践",
                    link=f"https://example.com/zh-{uid}",
                    content="本文全面梳理了国产开源大模型在消费级显卡和移动端芯片上的量化加速与内存优化经验。",
                    content_html="<p>本文全面梳理了国产开源大模型在消费级显卡和移动端芯片上的量化加速与内存优化经验。</p>",
                    language="zh",
                )
                db.add(art)
                await db.commit()
                return art.id

        art_id = asyncio.run(_seed_zh())
        res = v2_client.post(f"/api/v2/articles/{art_id}/translate/stream", json={"target_language": "auto"})
        assert res.status_code == 200
        assert "event: same_language" in res.text
        assert '"suggested_target": "en"' in res.text

    def test_source_update_and_diagnose_endpoints(self, v2_client):
        from app.models import AsyncSessionLocal, RSSSource

        uid = uuid4().hex[:8]

        async def _seed_broken_source():
            async with AsyncSessionLocal() as db:
                src = RSSSource(
                    name="异常测试源",
                    url=f"https://example.com/old-feed-{uid}.xml",
                    folder="默认订阅",
                    enabled=True,
                    fetch_error_count=3,
                    last_error="HTTP 404 Not Found",
                )
                db.add(src)
                await db.commit()
                await db.refresh(src)
                return src.id

        src_id = asyncio.run(_seed_broken_source())

        # Full update including poll interval, folder, rsshub URL resolution & error reset
        upd = v2_client.put(
            f"/api/sources/{src_id}",
            json={
                "name": "已修复的测试源",
                "url": f"https://example.com/new-feed-{uid}.xml",
                "folder": "工程技术",
                "poll_interval_minutes": 60,
                "auto_extract_fulltext": False,
                "reset_errors": True,
            },
        )
        assert upd.status_code == 200
        body = upd.json()
        assert body["name"] == "已修复的测试源"
        assert body["folder"] == "工程技术"
        assert body["poll_interval_minutes"] == 60
        assert body["auto_extract_fulltext"] is False
        assert body["fetch_error_count"] == 0
        assert body["last_error"] is None

        # Diagnose endpoint blocks private SSRF URLs cleanly with actionable suggestions
        diag = v2_client.post("/api/sources/diagnose", json={"url": "http://127.0.0.1:8000/secret"})
        assert diag.status_code == 200
        djson = diag.json()
        assert djson["success"] is False
        assert djson["error_type"] == "invalid_url"
        assert len(djson["suggestions"]) >= 1
