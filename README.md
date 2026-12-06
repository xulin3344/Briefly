<div align="center">

# 📰 Briefly v2.0

### AI 情报引擎 · 沉浸式双语阅读器 · 全端知识雷达

<p>
  <img src="https://img.shields.io/badge/Version-2.0.0-0f766e.svg?style=flat-square" alt="Version 2.0.0">
  <img src="https://img.shields.io/badge/Python-3.11+-3776ab.svg?style=flat-square&logo=python&logoColor=white" alt="Python 3.11+">
  <img src="https://img.shields.io/badge/FastAPI-0.115+-009688.svg?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/React-19-61dafb.svg?style=flat-square&logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/MCP-JSON--RPC%202.0-b45309.svg?style=flat-square" alt="MCP Ready">
  <img src="https://img.shields.io/badge/Tests-56%20Passed-16a34a.svg?style=flat-square" alt="Tests 56 Passed">
  <img src="https://img.shields.io/badge/License-MIT-amber.svg?style=flat-square" alt="MIT License">
</p>

<p>
  <b>告别信息过载与 RSS 刷屏</b><br>
  <sub>全网采集 · 权威发现广场 · 语义去重聚簇 · 4 路并发沉浸双语 · 通勤播客晨报 · 原生 MCP Server · 跨端 Monorepo</sub>
</p>

</div>

---

## 📸 界面预览（Briefly v2.0 暖纸编辑美学工作台）

![Briefly v2.0 旗舰三栏工作台](screenshots/v2-workbench.png)

> 零外网 CDN / 字体依赖，国内秒开；内置 **暖纸（Paper）/ 护眼（Sepia）/ 深墨（Ink）** 三套主题、**60fps 可拖动持久化分栏**、**Zen 专注全屏模式** 与 **键盘极速分诊流**。

---

## ✨ v2.0 核心特性一览

### 1. 🧭 「发现源广场」：不知道 RSS 地址也能一键开读
- **53+ 权威中英文内置目录**：覆盖 AI 与大模型、硬核工程与开源、商业科技与创投、产品设计与效率、前端与独立开发、科技商业播客、深度科学人文等 8 大领域，附权威度评分。
- **自然语言智能推荐**：用大白话输入关注方向（如「大模型与独立开发」），基于中英双语 TF-IDF 语义匹配即时推荐高契合源并附推荐理由。
- **在线自动扩充源库**：一键同步 6 个知名开源 GitHub OPML 清单（`Awesome-RSS-Hub`、`chinese-independent-blogs`、`Engineering Blogs` 等），自动解析去重入库。
- **5 套专题精选订阅包 + 订阅前实时预览**：一键打包订阅整个领域的顶尖源，支持订阅前实时试读最近 5 篇文章。

### 2. ⚡ 工业级全网采集、防盗链代理与故障自诊
- **全协议兼容**：支持 RSS 2.0 / Atom / JSON Feed / Podcast 音频附件、**`rsshub://` 路由自动解析**、**任意域名 Feed 自动探测**、**OPML 2.0 导入/导出**与**网页一键剪藏（稍后阅读）**。
- **高效低耗抓取**：Conditional GET（`ETag` / `Last-Modified` 304 跳过）+ 自适应轮询间隔 + 并发限流 + 离线事件循环解析 + 宽容 `bozo` 容错。
- **站内全文抽取 & WAF 合规保护**：集成 **Trafilatura 全文提取** + **Rust `nh3` 安全 HTML 清洗**（彻底根除存储型 XSS）；自动识别火山引擎 / Cloudflare / CAPTCHA 安全检测页，绝不污染原 RSS 正文并提供一键跳转原文。
- **签名防盗链图片代理 (`/api/v2/media/proxy`)**：HMAC 签名 + SSRF 私有网段拦截 + `.ico` 魔数嗅探与优雅回退，彻底解决微信/知乎/掘金防盗链裂图，并为微信小程序统一域名白名单铺平道路。
- **全链路订阅源编辑与智能诊断**：侧边栏悬停/红叹号、文章列表「源设置」与控制中心三大入口直达 **编辑与诊断弹窗**；支持一键测速、针对 403/404/超时/误填普通网页输出中文排查建议，并自动探测候选 Feed 地址一键替换修复。

### 3. 🧠 四级漏斗 AI 情报大脑与 4 路并发沉浸式双语
- **L1 双模中英文规则引擎**：彻底修复中文词边界失效问题；拆分 **「关注雷达 (Watch)」** 与 **「降噪屏蔽 (Mute)」**，支持正则与自动标已读/收藏。
- **L2 语义去重与热点事件聚簇 (`StoryCluster`)**：将多家媒体同题报道自动归并为 1 张事件全景卡，支持零 API Key 的双语 Bigram TF-IDF 余弦聚簇及 Embedding 升级。
- **L3 分层模型路由 + 结构化情报卡 + 成本账本**：高速轻量模型批量产出 `one_liner`（TL;DR）、摘要、3–5 条要点、AI 标签与 `1–10` 价值分，同内容哈希全局复用缓存并记录 `AIUsageLog` Token/成本统计。
- **L4 4 路并发流式沉浸式双语对照**：
  - **智能语种识别防重译**：精准区分中/英/日/韩，中文文章点击双语 **< 5ms 自动跳过中文重复翻译**（零 Token 浪费），支持一键切换「中译英 (ZH → EN)」或 `简体中文 / English / 日本語`。
  - **首屏提速 4–6 倍**：高速非推理模型 + 首屏小批次优先 + 4 路并发 `stream=True` + `<<<ID>>>` 实时流式输出，20ms 内先展现完整结构，首段秒出并支持随时停止/重译。
  - **高保真三布局**：完整保留标题、子标题、引用块、列表、代码块与图片，并同步翻译文章主标题；支持 **沉浸对照 / 左右双栏 / 纯净译文（悬停看原文）** 一键切换。
- **AI 副驾驶 & 通勤语音播客晨报**：
  - 单篇流式问答 + **Ask Your Feed 全库 RAG 问答（附可点击文章引用）**。
  - **每日 AI 早/晚报 + Neural Edge-TTS 免费神经中文语音播客 MP3**（底部常驻倍速播放器）。

### 4. 🤖 原生 MCP Server & 跨端 Monorepo 生态底座
- **原生 MCP Server (`/mcp`)**：标准 JSON-RPC 2.0 端点，内置 `search_articles`、`get_story_clusters`、`get_daily_briefing`、`get_article_fulltext`、`list_highlights`、`list_subscriptions` 工具，直接挂载至 Claude Desktop、Cursor、Antigravity 或 OpenClaw。
- **PKM 知识沉淀**：正文/双语模式下随时划词高亮加笔记，一键导出 Obsidian / Notion 兼容 Markdown（含 YAML Frontmatter）。
- **去重多渠道 Webhook 推送**：支持飞书（交互卡片/简洁文本）、企业微信、钉钉、Telegram 与通用 Markdown，`DeliveryLog` 彻底杜绝重复刷屏。
- **跨端共享内核 (`packages/*`)**：零 DOM 依赖 TypeScript 内核 + 可插拔网络传输层（已内置微信小程序 `WeChatMiniAppTransport` chunked 流式适配器）+ 多租户 JWT / 微信 `wx.login` / `/api/v2/auth/sync` 增量同步接口，平滑支撑 Web、微信小程序与移动 App。

---

## 🏗️ 系统架构

```mermaid
flowchart TB
    subgraph Clients["跨端客户端矩阵 (共享 packages/*)"]
        WEB["Web 旗舰工作台\nReact 19 + Vite 6 + Tailwind v4"]
        WX["微信小程序 (Phase 3)\nTaro 4 + WeChatMiniAppTransport"]
        APP["移动 App (Phase 4)\nExpo / React Native New Arch"]
        MCP["AI Agents\nClaude / Cursor / Antigravity"]
    end

    subgraph Backend["FastAPI v2 后端服务 (app/)"]
        API["REST & SSE Streaming API\nJWT / 单机免密双模 · SSRF 防护 · nh3 净化"]
        DIR["发现源广场引擎\n53+ 权威源 · OPML 在线同步 · TF-IDF 推荐"]
        AI["四级漏斗 AI 引擎\n规则 · 语义聚簇 · 分层分诊 · 4路并发双语 · 播客晨报"]
        PROXY["签名防盗链媒体代理\n/api/v2/media/proxy · /audio"]
        MCPSRV["原生 MCP Server\nPOST /mcp (JSON-RPC 2.0)"]
    end

    subgraph Data["数据与持久化"]
        DB[("SQLite WAL (单机零依赖)\n/ PostgreSQL 16 (云端多租户)")]
        CACHE["本地磁盘 / 对象存储\n代理图片与播客 MP3 缓存"]
    end

    WEB & WX & APP --> API & PROXY
    MCP --> MCPSRV
    API & DIR & AI & MCPSRV --> DB
    PROXY & AI --> CACHE
```

---

## 📁 Monorepo 项目结构

```text
Briefly/
├── app/                              # FastAPI v2 后端 + MCP Server + 统一异步调度器
│   ├── config.py                     # Pydantic Settings（安全默认值，永久保护收藏）
│   ├── main.py                       # 应用入口、中间件挂载与 SPA 托管
│   ├── core/                         # auth / security / sanitizer(nh3) / url_safety(SSRF) / serializers
│   ├── models/                       # User / RSSSource / Article / StoryCluster / Highlight / DailyBriefing / DirectoryFeed 等
│   ├── services/                     # rss_service / directory_service / keyword_service / clustering_service / ai_service / briefing_service / media_proxy_service / webhook_service
│   └── routes/                       # sources / articles / keywords / webhook / system / v2_auth / v2_directory / v2_intelligence / v2_media / v2_mcp
├── packages/                         # 零 DOM 依赖跨端共享内核
│   ├── design-tokens/                # 暖纸 / 护眼 / 深墨跨端视觉令牌
│   ├── domain/                       # 共享 TypeScript 领域模型与纯工具函数
│   └── api-client/                   # 强类型 SDK + WebFetch / WeChatMiniApp 流式适配器
├── apps/
│   └── web/                          # React 19 + Vite 6 + Tailwind CSS v4 旗舰工作台
├── tests/                            # 56 项自动化安全、功能与接口测试
├── Dockerfile                        # Node 22 + Python 3.11 多阶段构建（非 root 单 worker）
└── docker-compose.yml                # Docker 一键部署编排
```

---

## 🚀 快速启动

### 方式一：本地运行（推荐）

**前置要求**：Python 3.10+（推荐 3.11）、Node.js 20+

```bash
# 1. 克隆仓库
git clone https://github.com/xulin3344/Briefly.git
cd Briefly

# 2. 创建虚拟环境并安装 Python 依赖
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\pip install -r requirements.txt
# macOS / Linux:
# source .venv/bin/activate && pip install -r requirements.txt

# 3. 准备环境变量（可选，也可启动后在界面「控制中心 → AI 分层与账本」中直接配置）
cp .env.example .env

# 4. 安装前端依赖并构建 Web 旗舰工作台
npm install
npm run build:web

# 5. 启动服务（Windows 也可直接双击 run.bat）
.\.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

启动完成后在浏览器访问：
- **Briefly v2.0 旗舰工作台**：http://localhost:8000/
- **OpenAPI 交互文档**：http://localhost:8000/docs
- **原生 MCP Server 端点**：`POST http://localhost:8000/mcp`
- **旧版 v1 兼容页**：http://localhost:8000/legacy

### 方式二：Docker Compose 一键部署

```bash
cp .env.example .env
# 按需编辑 .env 配置 AI API Key、SECRET_KEY 等
docker compose up -d --build
```

---

## ⌨️ 桌面工作台快捷键

| 快捷键 | 功能 |
| :---: | :--- |
| `J` / `K` | 下一篇 / 上一篇极速切文 |
| `S` | 永久收藏 / 取消收藏（受防清理保护） |
| `M` | 标记已读 / 未读 |
| `T` | 开启 / 退出沉浸式双语对照 |
| `A` | 唤起 / 收起 AI 副驾驶抽屉 |
| `F` | 进入 / 退出 Zen 专注全屏阅读 |
| `[` | 折叠 / 展开左侧导航栏 |
| `Cmd / Ctrl + K` | 打开全局命令面板（秒搜文章与快捷动作） |
| `拖动分栏线 / 双击` | 自由调整栏宽（自动记忆） / 双击恢复默认宽度 |

---

## 🤖 接入 AI 模型与 MCP Server

### 配置 AI 模型
打开应用左下角 **「控制中心 & MCP → AI 分层与账本」**，填入任意 OpenAI 兼容接口（智谱 GLM / DeepSeek / 通义千问 / OpenAI / 硅基流动等）：
- **轻量高速模型**（如 `glm-4-flash`、`deepseek-chat`、`gpt-4o-mini`）：用于批量分诊打分、TL;DR 摘要与 4 路并发实时双语翻译；
- **强推理模型**（如 `glm-4-plus`、`gpt-4o`、`deepseek-reasoner`）：用于深度单篇对话、全库 RAG 问答与每日情报晨报。
- 所有 API Key 均采用随机盐值加密落库，支持实时查看 Token 用量与预估成本。

### 挂载原生 MCP Server
在 Claude Desktop / Cursor / Antigravity 的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "briefly": {
      "url": "http://127.0.0.1:8000/mcp",
      "headers": {
        "Content-Type": "application/json"
      }
    }
  }
}
```

---

## 🧪 开发与自动化测试

```bash
# 运行全部 56 项后端安全、单测与集成测试
.\.venv\Scripts\pytest -v

# 前端 TypeScript 严格类型检查
npm run typecheck

# 前端开发热更新模式（代理后端 8000 端口）
npm run dev:web
```

---

## 🗺️ 演进路线图

- [x] **Phase 0 · 止血与安全加固**：`nh3` XSS 清洗、SSRF 防护、永久收藏防删保护、中文关键词修复、统一异步调度器
- [x] **Phase 1 · v2 后端引擎**：多租户架构、条件 GET 抓取、Trafilatura 全文提取与 WAF 防护、防盗链媒体代理、53+ 权威 RSS 目录与故障诊断 API
- [x] **Phase 2 · AI 情报大脑 + 旗舰 Web**：Monorepo 共享内核、React 19 可拖动三栏工作台、语义热点聚簇、4 路并发沉浸式双语对照、播客晨报、发现源广场、原生 MCP Server
- [ ] **Phase 3 · 微信小程序移植 (`apps/miniapp`)**：基于 Taro 4 (React) 直接复用 `packages/*`，打通微信登录、站内全文阅读与后台播客播放
- [ ] **Phase 4 · 移动 App 复制 (`apps/mobile`)**：基于 Expo / React Native 新架构落地离线 SQLite、手势分诊、系统分享剪藏与鸿蒙适配

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎 Star、Issue 与 Pull Request。
