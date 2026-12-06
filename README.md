# Briefly v2.0 — AI 情报引擎 · 沉浸式双语阅读器 · 全端知识雷达

> 从「单机 RSS 列表」全面重构为面向 **Web + 微信小程序 + 移动 App + AI Agent (MCP)** 的下一代情报消化与知识操作系统。

## ✨ v2.0 核心十倍升级特性

### 1. 工业级全网采集与内容净化引擎
- **协议与生态**：原生支持 RSS 2.0 / Atom / JSON Feed / Podcast 音频附件 + **`rsshub://` 路由自动解析** + **任意站点 Feed 自动发现** + **OPML 2.0 一键导入/导出** + **网页一键剪藏（稍后阅读）**。
- **高效低耗抓取**：Conditional GET (`ETag` / `Last-Modified` 304 跳过) + 自适应抓取周期 + 并发信号量限流 + 离线事件循环解析 + 宽容 `bozo` 容错。
- **站内全文 & 多端防裂图生命线**：集成 **Trafilatura 全文提取** + **Rust `nh3` 安全 HTML 清洗**（彻底根除存储型 XSS）+ **HMAC 签名防盗链图片代理 (`/api/v2/media/proxy`)**，天然满足微信小程序禁止任意外链与合法域名白名单要求。

### 2. 四级漏斗 AI 情报大脑
- **L1 双模中英文规则引擎**：彻底修复中文词边界失效问题；拆分 **「关注雷达 (Watch)」** 与 **「降噪屏蔽 (Mute)」**，支持正则与自动标已读/收藏。
- **L2 语义去重与跨源热点聚簇 (`StoryCluster`)**：将多家媒体重复报道的同一事件自动合并为 1 张事件全景卡（支持零 API Key 的双语 Bigram TF-IDF 余弦聚簇及 Embedding 升级）。
- **L3 分层模型路由 + 结构化情报卡 + 成本账本**：高速轻量模型批量产出 `one_liner` / 摘要 / 3–5 条要点 / AI 标签 / `1–10` 价值分，强推理模型负责精读与对话；同内容哈希全局复用缓存 + `AIUsageLog` Token/成本统计。
- **L4 SSE 流式副驾驶 & 通勤播客晨报**：
  - 流式 AI 摘要、**沉浸式段落双语对照翻译**、单篇对话 + **Ask Your Feed 全库 RAG 问答（附可点击文章引用）**。
  - **每日 AI 情报早/晚报 + Neural Edge-TTS 通勤语音播客 MP3**（带倍速播放与口播稿）。

### 3. 旗舰级 Web 工作台 + 跨端 Monorepo 底座
- **React 19 + Vite 6 + Tailwind CSS v4 + TanStack Query**：零外部 CDN/字体依赖（国内秒开），三栏编辑工作台，暖纸 / 护眼 / 深墨三套主题，键盘极速分诊（`J/K/S/M/T/A/⌘K`），划词高亮批注 + Obsidian Markdown 导出。
- **原生 MCP Server (`/mcp`)**：标准 JSON-RPC 2.0 端点，直接挂载到 Claude Desktop / Cursor / Antigravity / OpenClaw。
- **多端共享内核 (`packages/*`)**：
  - `@briefly/design-tokens`：跨端暖纸/护眼/深墨设计令牌。
  - `@briefly/domain`：零 DOM 依赖领域模型与纯工具函数。
  - `@briefly/api-client`：强类型 SDK + 可插拔传输层，内置 `WebFetchTransport` 与微信小程序 `WeChatMiniAppTransport (wx.request enableChunked)` 流式适配器。
- **多租户 & 跨端同步**：支持 `single_user`（本地免密极简模式）与 `multi_tenant`（JWT + 微信 `wx.login` UnionID + `/api/v2/auth/sync` 离线游标同步）。

---

## 📁 Monorepo 项目结构

```text
Briefly/
├── app/                         # FastAPI v2 后端 + 原生 MCP Server + 统一异步调度器
│   ├── core/                    # SSRF 防护、nh3 清洗、加盐加密/JWT、统一序列化
│   ├── models/                  # 多租户 User、StoryCluster、Highlight、DailyBriefing、DeliveryLog 等
│   ├── services/                # RSS/Trafilatura、规则引擎、语义聚簇、分层 AI/SSE、播客晨报、图片代理
│   └── routes/                  # v1 兼容增强路由 + v2 认证/情报/媒体/MCP 路由
├── packages/
│   ├── design-tokens/           # 共享视觉主题令牌
│   ├── domain/                  # 跨端共享 TypeScript 领域类型与工具
│   └── api-client/              # 跨端 SDK（含微信小程序 chunked 流式适配器）
├── apps/
│   └── web/                     # React 19 + Vite + Tailwind v4 旗舰工作台（编译至 app/static/dist）
└── tests/                       # 51 项自动化安全、功能与接口测试
```

---

## 🚀 快速启动

### 本地运行（推荐）

```bash
# 1. 创建隔离 Python 环境并安装后端依赖
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt

# 2. 构建前端生产包（仅修改前端时需要）
npm install
npm run build:web

# 3. 启动服务（或直接双击 run.bat）
.\.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

访问：
- **Briefly v2.0 旗舰工作台**：http://localhost:8000/
- **OpenAPI 交互文档**：http://localhost:8000/docs
- **原生 MCP Server 端点**：`POST http://localhost:8000/mcp`（接入指南见应用内「控制中心 → MCP & 多端生态」）

### 运行测试

```bash
.\.venv\Scripts\pytest -v
npm run typecheck
```
