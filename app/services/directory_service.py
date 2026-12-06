"""
Authoritative RSS Directory, Live Auto-Sync, Smart Recommendation & Preview Service.

Helps users who don't know a single RSS URL discover, preview, and 1-click subscribe to the best
Chinese & global information sources across AI, Engineering, Product, Business, Science, Finance,
Podcasts, and RSSHub hotlists.
"""

import asyncio
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import feedparser
import httpx
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.sanitizer import html_to_plain_text
from app.core.url_safety import UnsafeURLError, resolve_rsshub_url, validate_external_url
from app.models import AISettings, Article, DirectoryFeed, RSSSource
from app.services import clustering_service, rss_service

logger = get_logger(__name__)

# ============ Curated Authoritative Seed Catalog (55+ verified high-signal feeds) ============

CURATED_DIRECTORY_FEEDS: List[Dict[str, Any]] = [
    # --- AI 与大模型 ---
    {
        "name": "OpenAI News",
        "url": "https://openai.com/news/rss.xml",
        "site_url": "https://openai.com/news",
        "category": "AI 与大模型",
        "description": "OpenAI 官方新闻与最新前沿研究发布（GPT、推理模型、安全与产品动态）。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI", "LLM", "OpenAI", "大模型", "前沿研究"],
        "authority_score": 99,
        "is_featured": True,
    },
    {
        "name": "Hugging Face Blog",
        "url": "https://huggingface.co/blog/feed.xml",
        "site_url": "https://huggingface.co/blog",
        "category": "AI 与大模型",
        "description": "全球开源大模型生态中心，深度解析开源权重、微调、推理优化与多模态工具。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI", "开源大模型", "HuggingFace", "工程实践"],
        "authority_score": 97,
        "is_featured": True,
    },
    {
        "name": "Simon Willison's Weblog",
        "url": "https://simonwillison.net/atom/everything/",
        "site_url": "https://simonwillison.net",
        "category": "AI 与大模型",
        "description": "Django 联合创始人、顶级 AI Agent 与 LLM 工程实践观察者，更新密集、含金量极高。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI Agent", "LLM", "独立开发", "Python", "工程实战"],
        "authority_score": 98,
        "is_featured": True,
    },
    {
        "name": "机器之心",
        "url": "https://www.jiqizhixin.com/rss",
        "site_url": "https://www.jiqizhixin.com",
        "category": "AI 与大模型",
        "description": "国内领先的人工智能专业媒体，追踪全球顶会论文、大模型发布与产业应用。",
        "language": "zh",
        "media_type": "article",
        "tags": ["AI", "人工智能", "论文解读", "中文权威"],
        "authority_score": 95,
        "is_featured": True,
    },
    {
        "name": "量子位",
        "url": "https://www.qbitai.com/feed",
        "site_url": "https://www.qbitai.com",
        "category": "AI 与大模型",
        "description": "聚焦人工智能、大模型、具身智能与前沿科技产业的中文高频快讯与深度报道。",
        "language": "zh",
        "media_type": "article",
        "tags": ["AI", "具身智能", "大模型", "中文科技"],
        "authority_score": 93,
        "is_featured": True,
    },
    {
        "name": "宝玉的分享 (Baoyu Blog)",
        "url": "https://baoyu.io/feed.xml",
        "site_url": "https://baoyu.io",
        "category": "AI 与大模型",
        "description": "高质量海外 AI 一手技术文章翻译、Prompt 工程与大模型研发心得。",
        "language": "zh",
        "media_type": "article",
        "tags": ["AI", "翻译精选", "Prompt", "独立博客"],
        "authority_score": 94,
        "is_featured": True,
    },
    {
        "name": "Google DeepMind Blog",
        "url": "https://deepmind.google/blog/rss.xml",
        "site_url": "https://deepmind.google/blog",
        "category": "AI 与大模型",
        "description": "DeepMind 官方研究动态：Gemini、AlphaFold、强化学习与科学智能突破。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI", "DeepMind", "Gemini", "AI4Science"],
        "authority_score": 97,
        "is_featured": False,
    },
    {
        "name": "MIT Technology Review",
        "url": "https://www.technologyreview.com/feed/",
        "site_url": "https://www.technologyreview.com",
        "category": "AI 与大模型",
        "description": "麻省理工科技评论，深度剖析 AI、生物技术、新能源与计算架构的长期影响。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI", "MIT", "深度评论", "硬科技"],
        "authority_score": 96,
        "is_featured": False,
    },
    {
        "name": "arXiv CS.AI 最新论文",
        "url": "https://rss.arxiv.org/rss/cs.AI",
        "site_url": "https://arxiv.org/list/cs.AI/recent",
        "category": "AI 与大模型",
        "description": "每日同步 arXiv 人工智能领域最新学术预印本，适合科研与算法工程师。",
        "language": "en",
        "media_type": "article",
        "tags": ["论文", "arXiv", "科研", "AI"],
        "authority_score": 92,
        "is_featured": False,
    },
    {
        "name": "Latent Space (AI Engineering)",
        "url": "https://www.latent.space/feed",
        "site_url": "https://www.latent.space",
        "category": "AI 与大模型",
        "description": "硅谷最具影响力的 AI Engineer 社区专栏与播客，覆盖模型推理、Agent 架构与评测。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI Engineer", "Agent", "硅谷", "架构"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "Import AI (Jack Clark)",
        "url": "https://importai.substack.com/feed",
        "site_url": "https://importai.substack.com",
        "category": "AI 与大模型",
        "description": "Anthropic 联合创始人 Jack Clark 撰写的高密度 AI 政策、技术与安全周报。",
        "language": "en",
        "media_type": "article",
        "tags": ["AI", "Anthropic", "周报", "前沿洞察"],
        "authority_score": 94,
        "is_featured": False,
    },
    # --- 工程技术与开源 ---
    {
        "name": "Hacker News 精选",
        "url": "https://hnrss.org/frontpage",
        "site_url": "https://news.ycombinator.com",
        "category": "工程技术与开源",
        "description": "全球程序员与创业者最高信噪比风向标，第一时间捕捉开源项目、架构深度文与创业讨论。",
        "language": "en",
        "media_type": "radar",
        "tags": ["HackerNews", "开源", "编程", "硅谷"],
        "authority_score": 99,
        "is_featured": True,
    },
    {
        "name": "GitHub Blog",
        "url": "https://github.blog/feed/",
        "site_url": "https://github.blog",
        "category": "工程技术与开源",
        "description": "GitHub 官方博客：工程架构、安全漏洞研究、AI 编程工具与全球开源趋势。",
        "language": "en",
        "media_type": "article",
        "tags": ["GitHub", "开源", "工程", "安全"],
        "authority_score": 97,
        "is_featured": True,
    },
    {
        "name": "阮一峰的网络日志",
        "url": "https://www.ruanyifeng.com/blog/atom.xml",
        "site_url": "https://www.ruanyifeng.com/blog/",
        "category": "工程技术与开源",
        "description": "中文互联网最具口碑的《科技爱好者周刊》与前端/全栈技术专栏，全文输出体验极佳。",
        "language": "zh",
        "media_type": "article",
        "tags": ["周刊", "开源工具", "前端", "中文必读"],
        "authority_score": 98,
        "is_featured": True,
    },
    {
        "name": "Cloudflare Blog",
        "url": "https://blog.cloudflare.com/rss/",
        "site_url": "https://blog.cloudflare.com",
        "category": "工程技术与开源",
        "description": "全球顶尖网络基础设施工程博客：分布式系统、边缘计算、Rust 与网络攻防实战。",
        "language": "en",
        "media_type": "article",
        "tags": ["分布式", "网络", "Rust", "边缘计算"],
        "authority_score": 96,
        "is_featured": True,
    },
    {
        "name": "美团技术团队",
        "url": "https://tech.meituan.com/feed/",
        "site_url": "https://tech.meituan.com",
        "category": "工程技术与开源",
        "description": "国内公认高水准大厂工程博客，深入拆解高并发架构、算法推荐、移动端与大模型落地。",
        "language": "zh",
        "media_type": "article",
        "tags": ["后端架构", "高并发", "大厂技术", "中文权威"],
        "authority_score": 95,
        "is_featured": True,
    },
    {
        "name": "InfoQ 中文",
        "url": "https://www.infoq.cn/feed",
        "site_url": "https://www.infoq.cn",
        "category": "工程技术与开源",
        "description": "面向架构师与研发团队的软件工程资讯，涵盖云原生、前端框架、AI 工程化。",
        "language": "zh",
        "media_type": "article",
        "tags": ["架构", "云原生", "软件工程", "中文"],
        "authority_score": 91,
        "is_featured": False,
    },
    {
        "name": "Vercel Blog",
        "url": "https://vercel.com/atom",
        "site_url": "https://vercel.com/blog",
        "category": "工程技术与开源",
        "description": "现代 Web 前端与全栈开发前沿：React、Next.js、AI SDK 与高性能渲染架构。",
        "language": "en",
        "media_type": "article",
        "tags": ["React", "前端", "Web", "AI SDK"],
        "authority_score": 93,
        "is_featured": False,
    },
    {
        "name": "Rust Official Blog",
        "url": "https://blog.rust-lang.org/feed.xml",
        "site_url": "https://blog.rust-lang.org",
        "category": "工程技术与开源",
        "description": "Rust 语言官方发布日志、编译器性能演进与系统编程生态动态。",
        "language": "en",
        "media_type": "article",
        "tags": ["Rust", "系统编程", "开源"],
        "authority_score": 94,
        "is_featured": False,
    },
    {
        "name": "Lobsters 编程社区",
        "url": "https://lobste.rs/rss",
        "site_url": "https://lobste.rs",
        "category": "工程技术与开源",
        "description": "邀请制硬核技术社区，比 HN 更纯粹聚焦系统底层、编程语言与软件工程。",
        "language": "en",
        "media_type": "radar",
        "tags": ["硬核编程", "系统", "社区精选"],
        "authority_score": 92,
        "is_featured": False,
    },
    {
        "name": "Martin Fowler",
        "url": "https://martinfowler.com/feed.atom",
        "site_url": "https://martinfowler.com",
        "category": "工程技术与开源",
        "description": "软件架构大师经典站点：重构、领域驱动设计、微服务与 AI 时代软件开发模式。",
        "language": "en",
        "media_type": "article",
        "tags": ["软件架构", "DDD", "工程方法论"],
        "authority_score": 96,
        "is_featured": False,
    },
    {
        "name": "The Pragmatic Engineer",
        "url": "https://newsletter.pragmaticengineer.com/feed",
        "site_url": "https://newsletter.pragmaticengineer.com",
        "category": "工程技术与开源",
        "description": "全球订阅量第一的软件工程内幕通讯，剖析硅谷一线公司工程文化与技术选型。",
        "language": "en",
        "media_type": "article",
        "tags": ["工程管理", "硅谷内幕", "架构"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "V2EX 最新热议",
        "url": "https://www.v2ex.com/index.xml",
        "site_url": "https://www.v2ex.com",
        "category": "工程技术与开源",
        "description": "中文创意工作者与开发者高频交流社区，发现独立作品、效率工具与行业动态。",
        "language": "zh",
        "media_type": "radar",
        "tags": ["开发者", "独立作品", "中文社区"],
        "authority_score": 89,
        "is_featured": False,
    },
    # --- 产品设计与效率 ---
    {
        "name": "少数派",
        "url": "https://sspai.com/feed",
        "site_url": "https://sspai.com",
        "category": "产品设计与效率",
        "description": "国内高品质数字生活、效率工具、独立应用评测与工作流方法论社区，RSS 体验极佳。",
        "language": "zh",
        "media_type": "article",
        "tags": ["效率工具", "数字生活", "App评测", "中文必读"],
        "authority_score": 97,
        "is_featured": True,
    },
    {
        "name": "爱范儿",
        "url": "https://www.ifanr.com/feed",
        "site_url": "https://www.ifanr.com",
        "category": "产品设计与效率",
        "description": "聚焦消费电子、智能硬件、新能源车与创新产品设计的前沿报道。",
        "language": "zh",
        "media_type": "article",
        "tags": ["消费电子", "产品设计", "智能硬件", "中文"],
        "authority_score": 91,
        "is_featured": False,
    },
    {
        "name": "小众软件",
        "url": "https://www.appinn.com/feed/",
        "site_url": "https://www.appinn.com",
        "category": "产品设计与效率",
        "description": "深耕 18 年的实用工具发掘站，每日推荐免费、轻巧、高效率的跨平台软件与插件。",
        "language": "zh",
        "media_type": "article",
        "tags": ["效率软件", "工具推荐", "开源软件", "中文"],
        "authority_score": 92,
        "is_featured": True,
    },
    {
        "name": "Product Hunt Daily",
        "url": "https://www.producthunt.com/feed",
        "site_url": "https://www.producthunt.com",
        "category": "产品设计与效率",
        "description": "全球新产品首发阵地，每日捕获最新 AI 应用、SaaS 工具与独立开发者创意。",
        "language": "en",
        "media_type": "radar",
        "tags": ["新品首发", "SaaS", "独立开发", "AI产品"],
        "authority_score": 95,
        "is_featured": True,
    },
    {
        "name": "Smashing Magazine",
        "url": "https://www.smashingmagazine.com/feed/",
        "site_url": "https://www.smashingmagazine.com",
        "category": "产品设计与效率",
        "description": "全球 UI/UX 设计、交互体验、CSS 工程与可用性研究权威杂志。",
        "language": "en",
        "media_type": "article",
        "tags": ["UI", "UX", "交互设计", "前端设计"],
        "authority_score": 94,
        "is_featured": False,
    },
    {
        "name": "Nielsen Norman Group (NN/g)",
        "url": "https://www.nngroup.com/feed/rss/",
        "site_url": "https://www.nngroup.com",
        "category": "产品设计与效率",
        "description": "人机交互与用户体验研究界圣经，以实证数据拆解交互心理学与 AI 界面设计准则。",
        "language": "en",
        "media_type": "article",
        "tags": ["人机交互", "UX研究", "设计原则"],
        "authority_score": 96,
        "is_featured": False,
    },
    {
        "name": "异次元软件世界",
        "url": "https://www.iplaysoft.com/feed",
        "site_url": "https://www.iplaysoft.com",
        "category": "产品设计与效率",
        "description": "高人气中文软件与数字工具精选站，覆盖 Windows、macOS、移动端与 AI 工具。",
        "language": "zh",
        "media_type": "article",
        "tags": ["软件", "效率", "中文"],
        "authority_score": 88,
        "is_featured": False,
    },
    # --- 商业科技与创投 ---
    {
        "name": "36氪",
        "url": "https://www.36kr.com/feed",
        "site_url": "https://36kr.com",
        "category": "商业科技与创投",
        "description": "国内头部新经济与科技创投媒体（注：其 RSS 已带完整摘要，外链页面带防爬检测建议直读 RSS 或点原文）。",
        "language": "zh",
        "media_type": "article",
        "tags": ["创投", "商业", "科技新闻", "中文"],
        "authority_score": 92,
        "is_featured": False,
    },
    {
        "name": "极客公园",
        "url": "https://www.geekpark.net/rss",
        "site_url": "https://www.geekpark.net",
        "category": "商业科技与创投",
        "description": "深度追踪科技创始人、AI 商业化、智能汽车与互联网产品演进。",
        "language": "zh",
        "media_type": "article",
        "tags": ["科技商业", "创始人访谈", "AI商业", "中文"],
        "authority_score": 91,
        "is_featured": True,
    },
    {
        "name": "虎嗅网",
        "url": "https://www.huxiu.com/rss/0.xml",
        "site_url": "https://www.huxiu.com",
        "category": "商业科技与创投",
        "description": "有视角的商业资讯与深度商业分析，覆盖科技、消费、出海与资本市场。",
        "language": "zh",
        "media_type": "article",
        "tags": ["商业分析", "出海", "消费", "中文"],
        "authority_score": 90,
        "is_featured": False,
    },
    {
        "name": "TechCrunch",
        "url": "https://techcrunch.com/feed/",
        "site_url": "https://techcrunch.com",
        "category": "商业科技与创投",
        "description": "全球创投、独角兽融资与科技新品快讯第一手来源。",
        "language": "en",
        "media_type": "article",
        "tags": ["创投", "融资", "硅谷", "科技"],
        "authority_score": 96,
        "is_featured": True,
    },
    {
        "name": "The Verge",
        "url": "https://www.theverge.com/rss/index.xml",
        "site_url": "https://www.theverge.com",
        "category": "商业科技与创投",
        "description": "兼具视觉品味与深度的全球科技文化与消费产品媒体，RSS 原文排版完整。",
        "language": "en",
        "media_type": "article",
        "tags": ["科技媒体", "消费电子", "AI", "深度评测"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "Ars Technica",
        "url": "https://feeds.arstechnica.com/arstechnica/index",
        "site_url": "https://arstechnica.com",
        "category": "商业科技与创投",
        "description": "以硬核技术深度著称的英文科技媒体，擅长芯片、太空、安全与前沿政策剖析。",
        "language": "en",
        "media_type": "article",
        "tags": ["芯片", "硬核科技", "航天", "安全"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "Stratechery (Ben Thompson)",
        "url": "https://stratechery.com/feed/",
        "site_url": "https://stratechery.com",
        "category": "商业科技与创投",
        "description": "硅谷科技战略分析天花板，从商业模式与聚合理论视角拆解科技巨头竞争。",
        "language": "en",
        "media_type": "article",
        "tags": ["商业战略", "科技巨头", "深度分析"],
        "authority_score": 97,
        "is_featured": False,
    },
    # --- 科学与前沿探索 ---
    {
        "name": "Nature News",
        "url": "https://www.nature.com/nature.rss",
        "site_url": "https://www.nature.com",
        "category": "科学与前沿探索",
        "description": "《自然》杂志官方最新科研新闻与重磅论文速递。",
        "language": "en",
        "media_type": "article",
        "tags": ["科学", "Nature", "前沿科研"],
        "authority_score": 99,
        "is_featured": True,
    },
    {
        "name": "Quanta Magazine",
        "url": "https://api.quantamagazine.org/feed/",
        "site_url": "https://www.quantamagazine.org",
        "category": "科学与前沿探索",
        "description": "全球口碑最高的数学、物理、生命科学与理论计算机科普深度长文。",
        "language": "en",
        "media_type": "article",
        "tags": ["数学", "物理", "计算机理论", "科普长文"],
        "authority_score": 97,
        "is_featured": False,
    },
    {
        "name": "NASA Breaking News",
        "url": "https://www.nasa.gov/rss/dyn/breaking_news.rss",
        "site_url": "https://www.nasa.gov",
        "category": "科学与前沿探索",
        "description": "美国国家航空航天局官方深空探索、火星任务与空间站最新进展。",
        "language": "en",
        "media_type": "article",
        "tags": ["航天", "深空", "NASA", "科学"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "ScienceDaily Top News",
        "url": "https://www.sciencedaily.com/rss/top.xml",
        "site_url": "https://www.sciencedaily.com",
        "category": "科学与前沿探索",
        "description": "汇总全球顶尖大学与实验室每日发布的自然科学与医学研究突破。",
        "language": "en",
        "media_type": "article",
        "tags": ["医学", "科研突破", "科学"],
        "authority_score": 91,
        "is_featured": False,
    },
    # --- 财经与深度思考 ---
    {
        "name": "Paul Graham Essays",
        "url": "http://www.aaronsw.com/2002/feeds/pgessays.rss",
        "site_url": "https://paulgraham.com/articles.html",
        "category": "财经与深度思考",
        "description": "YC 教父 Paul Graham 经典创业、独立思考与技术趋势随笔。",
        "language": "en",
        "media_type": "article",
        "tags": ["创业", "YC", "深度思考", "方法论"],
        "authority_score": 98,
        "is_featured": True,
    },
    {
        "name": "Farnam Street (心智模型)",
        "url": "https://fs.blog/feed/",
        "site_url": "https://fs.blog",
        "category": "财经与深度思考",
        "description": "专注决策科学、跨学科心智模型、长期主义投资与认知升级的高质量专栏。",
        "language": "en",
        "media_type": "article",
        "tags": ["心智模型", "决策", "投资哲学", "长期主义"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "Wait But Why",
        "url": "https://waitbutwhy.com/feed",
        "site_url": "https://waitbutwhy.com",
        "category": "财经与深度思考",
        "description": "以极强第一性原理与幽默插图著称的万字深度长文（AI、脑机接口、太空移民）。",
        "language": "en",
        "media_type": "article",
        "tags": ["第一性原理", "深度长文", "思维方式"],
        "authority_score": 95,
        "is_featured": False,
    },
    {
        "name": "竹白 / 独立思考中文精选 (月光博客)",
        "url": "https://www.williamlong.info/rss.xml",
        "site_url": "https://www.williamlong.info",
        "category": "财经与深度思考",
        "description": "专注互联网趋势、数字安全、行业观察的中文资深独立博客。",
        "language": "zh",
        "media_type": "article",
        "tags": ["互联网观察", "独立博客", "中文"],
        "authority_score": 87,
        "is_featured": False,
    },
    # --- 精选播客 ---
    {
        "name": "硬地骇客 (独立开发播客)",
        "url": "https://feeds.fireside.fm/indiehacker/rss",
        "site_url": "https://indiehacker.fireside.fm",
        "category": "精选播客",
        "description": "国内极具人气的独立开发、出海 SaaS 与一人公司实战中文播客，支持站内直接收听。",
        "language": "zh",
        "media_type": "podcast",
        "tags": ["播客", "独立开发", "出海", "商业变现"],
        "authority_score": 94,
        "is_featured": True,
    },
    {
        "name": "科技早知道 (声动活泼)",
        "url": "https://feeds.fireside.fm/sv101/rss",
        "site_url": "https://sv101.fireside.fm",
        "category": "精选播客",
        "description": "直击硅谷与全球科技资本一线，高质量科技商业访谈播客。",
        "language": "zh",
        "media_type": "podcast",
        "tags": ["播客", "硅谷", "科技商业", "中文"],
        "authority_score": 96,
        "is_featured": True,
    },
    {
        "name": "Lex Fridman Podcast",
        "url": "https://lexfridman.com/feed/podcast/",
        "site_url": "https://lexfridman.com/podcast",
        "category": "精选播客",
        "description": "与全球顶级 AI 科学家、科技 CEO 与思想家的深度长对话。",
        "language": "en",
        "media_type": "podcast",
        "tags": ["播客", "AI科学家", "深度访谈"],
        "authority_score": 97,
        "is_featured": False,
    },
    {
        "name": "Changelog 开源播客",
        "url": "https://changelog.com/podcast/feed",
        "site_url": "https://changelog.com/podcast",
        "category": "精选播客",
        "description": "软件开发者与开源维护者访谈，追踪软件工程最前沿工具与社区故事。",
        "language": "en",
        "media_type": "podcast",
        "tags": ["播客", "开源", "软件工程"],
        "authority_score": 92,
        "is_featured": False,
    },
    # --- 全网热榜 (RSSHub) ---
    {
        "name": "GitHub Trending 每日热门",
        "url": "rsshub://github/trending/daily/any",
        "site_url": "https://github.com/trending",
        "category": "全网热榜 (RSSHub)",
        "description": "通过 RSSHub 每日追踪 GitHub 全球飙升开源项目（可在环境变量自定义自建 RSSHUB_BASE_URL）。",
        "language": "en",
        "media_type": "radar",
        "tags": ["GitHub", "热榜", "开源发现", "RSSHub"],
        "authority_score": 96,
        "is_featured": True,
    },
    {
        "name": "知乎日报精选",
        "url": "rsshub://zhihu/daily",
        "site_url": "https://daily.zhihu.com",
        "category": "全网热榜 (RSSHub)",
        "description": "知乎每日高赞深度问答与科普精选，通过 RSSHub 一键转标准订阅流。",
        "language": "zh",
        "media_type": "radar",
        "tags": ["知乎", "热榜", "科普", "RSSHub"],
        "authority_score": 90,
        "is_featured": False,
    },
    {
        "name": "B站全站热门榜",
        "url": "rsshub://bilibili/ranking/0/3/1",
        "site_url": "https://www.bilibili.com/v/popular/rank/all",
        "category": "全网热榜 (RSSHub)",
        "description": "Bilibili 每日高热优质视频追踪，结合 AI 摘要快速筛选值得看的内容。",
        "language": "zh",
        "media_type": "radar",
        "tags": ["B站", "视频热榜", "RSSHub"],
        "authority_score": 89,
        "is_featured": False,
    },
    {
        "name": "Hacker News Best (高分精华)",
        "url": "https://hnrss.org/best",
        "site_url": "https://news.ycombinator.com/best",
        "category": "全网热榜 (RSSHub)",
        "description": "仅保留 Hacker News 社区投票最高的长尾精华，彻底告别低质噪音。",
        "language": "en",
        "media_type": "radar",
        "tags": ["HN精华", "高信噪比", "技术"],
        "authority_score": 97,
        "is_featured": False,
    },
]

# ============ Curated One-Click Starter Packs ============

STARTER_PACKS: List[Dict[str, Any]] = [
    {
        "id": "ai-engineer",
        "name": "🤖 AI 工程师每日必读包",
        "subtitle": "中英双语一手前沿：从模型发布、论文到 Agent 工程落地",
        "badge": "最受欢迎",
        "folder": "AI 与大模型",
        "feed_urls": [
            "https://openai.com/news/rss.xml",
            "https://huggingface.co/blog/feed.xml",
            "https://simonwillison.net/atom/everything/",
            "https://www.jiqizhixin.com/rss",
            "https://www.qbitai.com/feed",
            "https://baoyu.io/feed.xml",
        ],
    },
    {
        "id": "indie-product",
        "name": "🚀 独立开发与效率工具包",
        "subtitle": "新品灵感、工具方法论与一人公司实战",
        "badge": "中文友好",
        "folder": "产品设计与效率",
        "feed_urls": [
            "https://sspai.com/feed",
            "https://www.ruanyifeng.com/blog/atom.xml",
            "https://www.appinn.com/feed/",
            "https://www.producthunt.com/feed",
            "https://feeds.fireside.fm/indiehacker/rss",
        ],
    },
    {
        "id": "hardcore-eng",
        "name": "⚙️ 全球硬核工程与架构包",
        "subtitle": "一线大厂工程博客 + 全球顶级开发者社区",
        "badge": "高信噪比",
        "folder": "工程技术与开源",
        "feed_urls": [
            "https://hnrss.org/best",
            "https://github.blog/feed/",
            "https://blog.cloudflare.com/rss/",
            "https://tech.meituan.com/feed/",
            "https://martinfowler.com/feed.atom",
        ],
    },
    {
        "id": "biz-macro",
        "name": "💼 商业科技与战略洞察包",
        "subtitle": "创投风向、科技巨头战略与深度思维模型",
        "badge": "决策参考",
        "folder": "商业科技与创投",
        "feed_urls": [
            "https://www.geekpark.net/rss",
            "https://techcrunch.com/feed/",
            "https://stratechery.com/feed/",
            "https://fs.blog/feed/",
            "https://www.theverge.com/rss/index.xml",
        ],
    },
    {
        "id": "commute-podcast",
        "name": "🎙️ 通勤精选科技商业播客包",
        "subtitle": "支持站内直接播放音频附件，上下班路上听完硅谷与出海趋势",
        "badge": "通勤必听",
        "folder": "精选播客",
        "feed_urls": [
            "https://feeds.fireside.fm/indiehacker/rss",
            "https://feeds.fireside.fm/sv101/rss",
            "https://lexfridman.com/feed/podcast/",
            "https://changelog.com/podcast/feed",
        ],
    },
]

# Open-source authoritative OPML registries for live online catalog auto-sync
REMOTE_OPML_REGISTRIES: List[Dict[str, str]] = [
    {
        "name": "Awesome RSS Feeds — Tech",
        "url": "https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master/recommended/with_category/Tech.opml",
        "category": "工程技术与开源",
        "language": "en",
    },
    {
        "name": "Awesome RSS Feeds — Programming",
        "url": "https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master/recommended/with_category/Programming.opml",
        "category": "工程技术与开源",
        "language": "en",
    },
    {
        "name": "Awesome RSS Feeds — Science",
        "url": "https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master/recommended/with_category/Science.opml",
        "category": "科学与前沿探索",
        "language": "en",
    },
    {
        "name": "Awesome RSS Feeds — UI/UX",
        "url": "https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master/recommended/with_category/UI%20-%20UX.opml",
        "category": "产品设计与效率",
        "language": "en",
    },
    {
        "name": "Awesome RSS Feeds — Business",
        "url": "https://raw.githubusercontent.com/plenaryapp/awesome-rss-feeds/master/recommended/with_category/Business%20%26%20Economy.opml",
        "category": "商业科技与创投",
        "language": "en",
    },
    {
        "name": "Chinese Independent Blogs OPML",
        "url": "https://raw.githubusercontent.com/timqian/chinese-independent-blogs/master/feed.opml",
        "category": "工程技术与开源",
        "language": "zh",
    },
]


def _serialize_directory_feed(
    feed: DirectoryFeed,
    subscribed_urls: set[str],
    reason: Optional[str] = None,
    match_score: Optional[float] = None,
) -> dict:
    resolved_url = resolve_rsshub_url(feed.url)
    tags = []
    if feed.tags_json:
        try:
            tags = json.loads(feed.tags_json)
        except ValueError:
            tags = []

    data: dict = {
        "id": feed.id,
        "name": feed.name,
        "url": feed.url,
        "resolved_url": resolved_url,
        "site_url": feed.site_url,
        "category": feed.category,
        "description": feed.description or "",
        "language": feed.language,
        "media_type": feed.media_type,
        "tags": tags,
        "authority_score": feed.authority_score,
        "is_featured": bool(feed.is_featured),
        "origin": feed.origin,
        "is_healthy": bool(feed.is_healthy),
        "is_subscribed": (feed.url in subscribed_urls or resolved_url in subscribed_urls),
    }
    if reason:
        data["reason"] = reason
    if match_score is not None:
        data["match_score"] = match_score
    return data


async def ensure_directory_seeded(db: AsyncSession) -> int:
    """Idempotently seed the built-in 50+ authoritative directory catalog on first access."""
    existing_urls = set((await db.execute(select(DirectoryFeed.url))).scalars().all())
    added = 0
    for item in CURATED_DIRECTORY_FEEDS:
        if item["url"] in existing_urls:
            continue
        db.add(
            DirectoryFeed(
                name=item["name"],
                url=item["url"],
                site_url=item.get("site_url"),
                category=item["category"],
                description=item.get("description", ""),
                language=item.get("language", "zh"),
                media_type=item.get("media_type", "article"),
                tags_json=json.dumps(item.get("tags", []), ensure_ascii=False),
                authority_score=item.get("authority_score", 85),
                is_featured=bool(item.get("is_featured", False)),
                origin="curated",
                is_healthy=True,
            )
        )
        existing_urls.add(item["url"])
        added += 1

    if added > 0:
        await db.commit()
        logger.info("Seeded %s authoritative feeds into RSS directory", added)
    return added


async def list_directory_feeds(
    db: AsyncSession,
    q: Optional[str] = None,
    category: Optional[str] = None,
    language: Optional[str] = None,
    media_type: Optional[str] = None,
    sort: str = "popular",
    limit: int = 100,
) -> Dict[str, Any]:
    await ensure_directory_seeded(db)

    subscribed_urls = set((await db.execute(select(RSSSource.url))).scalars().all())

    query = select(DirectoryFeed).where(DirectoryFeed.is_healthy == True)
    if category and category != "all":
        query = query.where(DirectoryFeed.category == category)
    if language and language != "all":
        query = query.where(DirectoryFeed.language == language)
    if media_type and media_type != "all":
        query = query.where(DirectoryFeed.media_type == media_type)
    if q and q.strip():
        pat = f"%{q.strip()}%"
        query = query.where(
            or_(
                DirectoryFeed.name.ilike(pat),
                DirectoryFeed.description.ilike(pat),
                DirectoryFeed.tags_json.ilike(pat),
                DirectoryFeed.category.ilike(pat),
                DirectoryFeed.url.ilike(pat),
            )
        )

    if sort == "latest":
        query = query.order_by(DirectoryFeed.created_at.desc(), DirectoryFeed.authority_score.desc())
    else:
        query = query.order_by(DirectoryFeed.is_featured.desc(), DirectoryFeed.authority_score.desc(), DirectoryFeed.id.asc())

    feeds = list((await db.execute(query.limit(limit))).scalars().all())

    cat_rows = (
        await db.execute(
            select(DirectoryFeed.category, func.count(DirectoryFeed.id))
            .where(DirectoryFeed.is_healthy == True)
            .group_by(DirectoryFeed.category)
        )
    ).all()
    categories = [
        {"name": row[0], "count": int(row[1])}
        for row in sorted(cat_rows, key=lambda r: r[1], reverse=True)
    ]

    total_catalog = sum(c["count"] for c in categories)
    return {
        "feeds": [_serialize_directory_feed(f, subscribed_urls) for f in feeds],
        "total": len(feeds),
        "total_catalog": total_catalog,
        "categories": categories,
    }


async def recommend_directory_feeds(
    db: AsyncSession,
    query: Optional[str] = None,
    limit: int = 8,
) -> Dict[str, Any]:
    """
    Smart recommendation engine:
    - If user types a natural-language intent ("我想了解大模型架构和独立开发"), matches semantically.
    - Otherwise builds a personalized interest vector from user's AI interest_profile, existing
      subscribed folders/sources, and favorited articles, recommending high-authority unsubscribed feeds!
    """
    await ensure_directory_seeded(db)

    subscribed_sources = list((await db.execute(select(RSSSource))).scalars().all())
    subscribed_urls = {s.url for s in subscribed_sources}

    all_feeds = list(
        (await db.execute(select(DirectoryFeed).where(DirectoryFeed.is_healthy == True))).scalars().all()
    )
    candidates = [
        f
        for f in all_feeds
        if f.url not in subscribed_urls and resolve_rsshub_url(f.url) not in subscribed_urls
    ]
    if not candidates:
        candidates = all_feeds

    intent_parts: List[str] = []
    basis_label = ""
    if query and query.strip():
        intent_parts.append(query.strip())
        basis_label = f"基于你的目标「{query.strip()[:30]}」智能匹配"
    else:
        ai_cfg = (await db.execute(select(AISettings).where(AISettings.id == 1))).scalar_one_or_none()
        if ai_cfg and ai_cfg.interest_profile:
            intent_parts.append(ai_cfg.interest_profile)
        if subscribed_sources:
            intent_parts.extend(f"{s.name} {s.folder}" for s in subscribed_sources[:10])
        fav_titles = list(
            (
                await db.execute(
                    select(Article.title).where(Article.is_favorite == True).order_by(Article.id.desc()).limit(10)
                )
            )
            .scalars()
            .all()
        )
        intent_parts.extend(fav_titles)
        basis_label = (
            "结合你的订阅偏好与收藏历史为你个性化推荐"
            if intent_parts
            else "精选全球与中文领域权威高信噪比信息源"
        )

    intent_text = " ".join(intent_parts).strip()
    intent_feats = clustering_service.extract_bilingual_features(intent_text) if intent_text else {}
    intent_vec = {k: float(v) for k, v in intent_feats.items()}

    scored: List[tuple[DirectoryFeed, float, str]] = []
    for feed in candidates:
        tags_list = []
        try:
            tags_list = json.loads(feed.tags_json or "[]")
        except ValueError:
            pass
        doc_text = f"{feed.name} {feed.category} {' '.join(tags_list)} {feed.description or ''}"
        doc_feats = clustering_service.extract_bilingual_features(doc_text)
        doc_vec = {k: float(v) for k, v in doc_feats.items()}

        sim = clustering_service.sparse_cosine_similarity(intent_vec, doc_vec) if intent_vec else 0.0
        # Exact keyword bonus for explicit query tokens
        if query and query.strip():
            q_lower = query.strip().lower()
            if q_lower in doc_text.lower():
                sim += 0.45
            for tok in q_lower.replace("、", " ").replace("，", " ").replace(",", " ").split():
                if len(tok) >= 2 and tok in doc_text.lower():
                    sim += 0.20

        authority_norm = (feed.authority_score or 80) / 100.0
        final_score = sim * 0.72 + authority_norm * 0.28 + (0.05 if feed.is_featured else 0.0)

        matched_tags = [t for t in tags_list if intent_text and t.lower() in intent_text.lower()]
        if matched_tags:
            reason = f"精准命中关注主题「{' · '.join(matched_tags[:2])}」 · 权威指数 {feed.authority_score}"
        elif sim >= 0.12:
            reason = f"与你的阅读方向高度相关（{feed.category}）· 权威指数 {feed.authority_score}"
        else:
            reason = f"{feed.category}领域高口碑权威源 · 权威指数 {feed.authority_score}"

        scored.append((feed, round(final_score, 3), reason))

    scored.sort(key=lambda x: x[1], reverse=True)
    top = scored[:limit]

    return {
        "basis": basis_label,
        "recommendations": [
            _serialize_directory_feed(f, subscribed_urls, reason=reason, match_score=score)
            for f, score, reason in top
        ],
    }


async def sync_remote_opml_registries(db: AsyncSession, max_per_registry: int = 25) -> Dict[str, Any]:
    """
    Auto-fetch fresh popular & authoritative RSS feeds from open-source GitHub OPML registries
    and merge them into the local directory catalog.
    """
    await ensure_directory_seeded(db)
    existing_urls = set((await db.execute(select(DirectoryFeed.url))).scalars().all())

    added = 0
    registries_ok = 0
    registries_failed = 0

    async with httpx.AsyncClient(
        timeout=15,
        follow_redirects=True,
        headers={"User-Agent": rss_service.USER_AGENT},
    ) as client:
        for reg in REMOTE_OPML_REGISTRIES:
            try:
                safe_url = validate_external_url(reg["url"])
                resp = await client.get(safe_url)
                resp.raise_for_status()
                entries = rss_service.parse_opml(resp.text)
                registries_ok += 1

                count_here = 0
                for item in entries:
                    if count_here >= max_per_registry:
                        break
                    raw_url = item["url"]
                    try:
                        valid_url = validate_external_url(raw_url, resolve_dns=False)
                    except UnsafeURLError:
                        continue
                    if valid_url in existing_urls:
                        continue

                    name = item["name"] or urlparse(valid_url).netloc
                    folder = item.get("folder") or reg["category"]
                    tags = [reg["category"], "开源收录"]
                    if folder and folder != reg["category"] and folder != "默认订阅":
                        tags.append(folder[:20])

                    db.add(
                        DirectoryFeed(
                            name=name[:255],
                            url=valid_url,
                            site_url=item.get("site_url") or None,
                            category=reg["category"],
                            description=f"自动同步自开源权威源清单《{reg['name']}》（{urlparse(valid_url).netloc}）。",
                            language=reg["language"],
                            media_type="article",
                            tags_json=json.dumps(tags, ensure_ascii=False),
                            authority_score=84,
                            is_featured=False,
                            origin="opml-sync",
                            is_healthy=True,
                            last_verified_at=datetime.now(timezone.utc),
                        )
                    )
                    existing_urls.add(valid_url)
                    added += 1
                    count_here += 1
            except Exception as exc:
                registries_failed += 1
                logger.warning("Remote OPML registry sync skipped [%s]: %s", reg["name"], exc)

    if added > 0:
        await db.commit()

    total_now = (await db.execute(select(func.count(DirectoryFeed.id)))).scalar() or 0
    return {
        "success": True,
        "added": added,
        "total_catalog": int(total_now),
        "registries_ok": registries_ok,
        "registries_failed": registries_failed,
        "message": (
            f"目录自动更新完成：新增 {added} 个权威源，当前总目录共 {total_now} 个源"
            if added > 0
            else f"当前已收录最新目录（共 {total_now} 个权威源，成功连通 {registries_ok} 个线上源清单）"
        ),
    }


async def preview_feed_live(url: str, max_items: int = 5) -> Dict[str, Any]:
    """Fetch a live preview of the latest 5 articles from a feed BEFORE subscribing."""
    try:
        safe_url = validate_external_url(url)
    except UnsafeURLError as exc:
        return {"success": False, "message": str(exc), "items": []}

    try:
        async with httpx.AsyncClient(
            timeout=18,
            follow_redirects=True,
            headers={"User-Agent": rss_service.USER_AGENT},
        ) as client:
            resp = await client.get(safe_url)
            resp.raise_for_status()
            payload = resp.content

        feed = await asyncio.to_thread(feedparser.parse, payload)
        entries = getattr(feed, "entries", None) or []
        if feed.bozo and not entries:
            return {"success": False, "message": "无法解析该 RSS 源内容", "items": []}

        feed_info = getattr(feed, "feed", {}) or {}
        items = []
        for entry in entries[:max_items]:
            parsed = rss_service.extract_entry_data(entry)
            if not parsed:
                continue
            items.append(
                {
                    "title": parsed["title"],
                    "link": parsed["link"],
                    "snippet": (parsed["description"] or parsed["content"] or "")[:160],
                    "published_at": parsed["published_at"].isoformat() if parsed.get("published_at") else None,
                    "reading_time_minutes": parsed.get("reading_time_minutes", 1),
                }
            )

        return {
            "success": True,
            "title": feed_info.get("title") or urlparse(safe_url).netloc,
            "description": html_to_plain_text(feed_info.get("subtitle") or feed_info.get("description") or "", 200),
            "entry_count": len(entries),
            "items": items,
        }
    except Exception as exc:
        return {"success": False, "message": f"实时预览失败（可能受网络波动影响）：{exc}", "items": []}


async def get_starter_packs_with_status(db: AsyncSession) -> List[Dict[str, Any]]:
    await ensure_directory_seeded(db)
    subscribed_urls = set((await db.execute(select(RSSSource.url))).scalars().all())
    dir_feeds = {
        f.url: f
        for f in (await db.execute(select(DirectoryFeed))).scalars().all()
    }

    result = []
    for pack in STARTER_PACKS:
        members = []
        sub_count = 0
        for u in pack["feed_urls"]:
            resolved = resolve_rsshub_url(u)
            is_sub = u in subscribed_urls or resolved in subscribed_urls
            if is_sub:
                sub_count += 1
            df = dir_feeds.get(u)
            members.append(
                {
                    "name": df.name if df else urlparse(resolved).netloc,
                    "url": u,
                    "is_subscribed": is_sub,
                }
            )
        result.append(
            {
                "id": pack["id"],
                "name": pack["name"],
                "subtitle": pack["subtitle"],
                "badge": pack["badge"],
                "folder": pack["folder"],
                "total_feeds": len(members),
                "subscribed_count": sub_count,
                "feeds": members,
            }
        )
    return result
