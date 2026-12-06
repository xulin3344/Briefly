/**
 * Typed Briefly v2.0 Cross-Platform SDK.
 * Powers Web (React 19), WeChat Mini Program (Taro 4), and Mobile App (Expo RN) identically.
 */

import type {
  AIConfig,
  AIUsageSummary,
  Article,
  ArticleListResponse,
  DailyBriefing,
  DirectoryFeedItem,
  DirectoryListResponse,
  DiscoveredFeed,
  FeedPreviewResult,
  Highlight,
  KeywordRule,
  MCPInfo,
  RSSSource,
  SourceDiagnoseResult,
  SourceUpdatePayload,
  StarterPack,
  Statistics,
  StoryCluster,
  WebhookConfig,
} from '@briefly/domain';
import { WebFetchTransport, type SSEFrame, type TransportAdapter } from './transport';

export { WebFetchTransport, parseSSEBuffer } from './transport';
export type { RequestOptions, SSEFrame, TransportAdapter } from './transport';
export { WeChatMiniAppTransport } from './adapters';

export interface BrieflyClientConfig {
  baseUrl?: string;
  transport?: TransportAdapter;
  getToken?: () => string | null;
}

export interface ArticleQuery {
  page?: number;
  page_size?: number;
  source_id?: number;
  folder?: string;
  filtered?: boolean;
  include_muted?: boolean;
  has_summary?: boolean;
  is_read?: boolean;
  is_favorite?: boolean;
  min_score?: number;
  tag?: string;
  keyword?: string;
  days?: number;
  sort?: 'latest' | 'score';
}

export class BrieflyClient {
  private readonly baseUrl: string;
  private readonly transport: TransportAdapter;
  private readonly getToken?: () => string | null;

  constructor(config: BrieflyClientConfig = {}) {
    this.baseUrl = (config.baseUrl ?? '').replace(/\/$/, '');
    this.transport = config.transport ?? new WebFetchTransport();
    this.getToken = config.getToken;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {};
    const token = this.getToken?.();
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  }

  private url(path: string, query?: Record<string, unknown>): string {
    const full = `${this.baseUrl}${path}`;
    if (!query) return full;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        params.append(k, String(v));
      }
    }
    const qs = params.toString();
    return qs ? `${full}?${qs}` : full;
  }

  // ============ Articles ============

  getArticles(query: ArticleQuery = {}): Promise<ArticleListResponse> {
    return this.transport.request(this.url('/api/articles', query as Record<string, unknown>), {
      headers: this.headers(),
    });
  }

  getArticle(id: number): Promise<Article> {
    return this.transport.request(this.url(`/api/articles/${id}`), { headers: this.headers() });
  }

  getFavorites(page = 1, pageSize = 50): Promise<Article[]> {
    return this.transport.request(this.url('/api/articles/favorites', { page, page_size: pageSize }), {
      headers: this.headers(),
    });
  }

  getStatistics(): Promise<Statistics> {
    return this.transport.request(this.url('/api/articles/statistics'), { headers: this.headers() });
  }

  markRead(id: number): Promise<Article> {
    return this.transport.request(this.url(`/api/articles/${id}/read`), {
      method: 'PUT',
      headers: this.headers(),
    });
  }

  markUnread(id: number): Promise<Article> {
    return this.transport.request(this.url(`/api/articles/${id}/unread`), {
      method: 'PUT',
      headers: this.headers(),
    });
  }

  markAllRead(payload: { source_id?: number; folder?: string } = {}): Promise<{ success: boolean; updated_count: number }> {
    return this.transport.request(this.url('/api/articles/mark-all-read'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  toggleFavorite(id: number): Promise<Article> {
    return this.transport.request(this.url(`/api/articles/${id}/favorite`), {
      method: 'PUT',
      headers: this.headers(),
    });
  }

  extractFulltext(id: number): Promise<Article> {
    return this.transport.request(this.url(`/api/articles/${id}/extract-fulltext`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  summarizeArticle(id: number, force = false): Promise<{
    success: boolean;
    summary: string;
    one_liner?: string;
    key_points?: string[];
    ai_tags?: string[];
    ai_score?: number;
  }> {
    return this.transport.request(this.url(`/api/articles/${id}/summarize`, { force }), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  sendArticleToWebhook(id: number): Promise<{ success: boolean; message: string }> {
    return this.transport.request(this.url(`/api/articles/${id}/webhook`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  // ============ Streaming AI (SSE) ============

  streamSummary(id: number, onFrame: (frame: SSEFrame) => void, signal?: AbortSignal): Promise<void> {
    return this.transport.streamSSE(
      this.url(`/api/v2/articles/${id}/summarize/stream`),
      { method: 'POST', headers: this.headers(), signal },
      onFrame,
    );
  }

  streamBilingual(
    id: number,
    targetLanguage: string,
    onFrame: (frame: SSEFrame) => void,
    signal?: AbortSignal,
    force = false,
  ): Promise<void> {
    return this.transport.streamSSE(
      this.url(`/api/v2/articles/${id}/translate/stream`),
      { method: 'POST', headers: this.headers(), body: { target_language: targetLanguage, force }, signal },
      onFrame,
    );
  }

  streamArticleChat(
    id: number,
    question: string,
    history: Array<{ role: string; content: string }>,
    onFrame: (frame: SSEFrame) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.transport.streamSSE(
      this.url(`/api/v2/articles/${id}/chat/stream`),
      { method: 'POST', headers: this.headers(), body: { question, history }, signal },
      onFrame,
    );
  }

  streamLibraryAsk(
    question: string,
    history: Array<{ role: string; content: string }>,
    days: number,
    onFrame: (frame: SSEFrame) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.transport.streamSSE(
      this.url('/api/v2/ai/ask/stream'),
      { method: 'POST', headers: this.headers(), body: { question, history, days }, signal },
      onFrame,
    );
  }

  // ============ Story Clusters ============

  getClusters(limit = 25): Promise<{ clusters: StoryCluster[]; total: number }> {
    return this.transport.request(this.url('/api/v2/clusters', { limit }), { headers: this.headers() });
  }

  rebuildClusters(hours = 72): Promise<{ success: boolean; clustered_articles: number; multi_source_clusters: number }> {
    return this.transport.request(this.url('/api/v2/clusters/rebuild', { hours }), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  // ============ Daily Briefings & Podcast Audio ============

  getBriefings(limit = 14): Promise<{ briefings: DailyBriefing[]; total: number }> {
    return this.transport.request(this.url('/api/v2/briefings', { limit }), { headers: this.headers() });
  }

  generateBriefing(payload: { edition?: 'morning' | 'evening' | 'custom'; hours?: number; generate_audio?: boolean } = {}): Promise<DailyBriefing> {
    return this.transport.request(this.url('/api/v2/briefings/generate'), {
      method: 'POST',
      headers: this.headers(),
      body: { edition: 'morning', hours: 36, generate_audio: true, ...payload },
    });
  }

  pushBriefing(id: number): Promise<{ success: boolean; message: string }> {
    return this.transport.request(this.url(`/api/v2/briefings/${id}/push`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  // ============ Web Clipper ============

  clipUrl(url: string, title?: string): Promise<Article> {
    return this.transport.request(this.url('/api/v2/clip'), {
      method: 'POST',
      headers: this.headers(),
      body: { url, title, auto_summarize: true },
    });
  }

  // ============ Highlights ============

  getHighlights(articleId?: number): Promise<{ highlights: Highlight[]; total: number }> {
    return this.transport.request(this.url('/api/v2/highlights', { article_id: articleId }), {
      headers: this.headers(),
    });
  }

  createHighlight(payload: { article_id: number; quote: string; note?: string; color?: 'amber' | 'teal' | 'rose' | 'sky' }): Promise<Highlight> {
    return this.transport.request(this.url('/api/v2/highlights'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  deleteHighlight(id: number): Promise<void> {
    return this.transport.request(this.url(`/api/v2/highlights/${id}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
  }

  exportHighlightsMarkdown(articleId?: number): Promise<string> {
    return this.transport.requestText(this.url('/api/v2/highlights/export', { article_id: articleId }), {
      headers: this.headers(),
    });
  }

  // ============ Sources & OPML ============

  getSources(): Promise<RSSSource[]> {
    return this.transport.request(this.url('/api/sources'), { headers: this.headers() });
  }

  discoverFeeds(url: string): Promise<{ success: boolean; message?: string; feeds: DiscoveredFeed[] }> {
    return this.transport.request(this.url('/api/sources/discover'), {
      method: 'POST',
      headers: this.headers(),
      body: { url },
    });
  }

  createSource(payload: {
    name: string;
    url: string;
    folder?: string;
    description?: string;
    auto_extract_fulltext?: boolean;
    skip_validation?: boolean;
  }): Promise<RSSSource> {
    return this.transport.request(this.url('/api/sources'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  updateSource(id: number, payload: SourceUpdatePayload): Promise<RSSSource> {
    return this.transport.request(this.url(`/api/sources/${id}`), {
      method: 'PUT',
      headers: this.headers(),
      body: payload,
    });
  }

  testSource(id: number): Promise<SourceDiagnoseResult> {
    return this.transport.request(this.url(`/api/sources/${id}/test`), {
      headers: this.headers(),
    });
  }

  diagnoseFeedUrl(url: string): Promise<SourceDiagnoseResult> {
    return this.transport.request(this.url('/api/sources/diagnose'), {
      method: 'POST',
      headers: this.headers(),
      body: { url },
    });
  }

  toggleSource(id: number): Promise<RSSSource> {
    return this.transport.request(this.url(`/api/sources/${id}/toggle`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  fetchSource(id: number): Promise<{ success: boolean; message: string; saved?: number }> {
    return this.transport.request(this.url(`/api/sources/${id}/fetch`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  deleteSource(id: number): Promise<void> {
    return this.transport.request(this.url(`/api/sources/${id}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
  }

  importOpml(opmlXml: string): Promise<{ success: boolean; added: number; skipped: number; message: string }> {
    return this.transport.request(this.url('/api/sources/opml/import'), {
      method: 'POST',
      headers: this.headers(),
      body: { opml_xml: opmlXml },
    });
  }

  exportOpml(): Promise<string> {
    return this.transport.requestText(this.url('/api/sources/opml/export'), { headers: this.headers() });
  }

  // ============ Rules (Watchlist & Mute) ============

  getRules(): Promise<KeywordRule[]> {
    return this.transport.request(this.url('/api/keywords'), { headers: this.headers() });
  }

  createRule(payload: {
    keyword: string;
    mode: 'watch' | 'mute';
    is_regex?: boolean;
    auto_favorite?: boolean;
    auto_mark_read?: boolean;
  }): Promise<KeywordRule> {
    return this.transport.request(this.url('/api/keywords'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  toggleRule(id: number): Promise<KeywordRule> {
    return this.transport.request(this.url(`/api/keywords/${id}/toggle`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  deleteRule(id: number): Promise<void> {
    return this.transport.request(this.url(`/api/keywords/${id}`), {
      method: 'DELETE',
      headers: this.headers(),
    });
  }

  applyRules(): Promise<{ success: boolean; filtered_count: number }> {
    return this.transport.request(this.url('/api/keywords/apply-filter'), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  // ============ System, AI Settings, Webhook, MCP ============

  getStatus(): Promise<Record<string, unknown>> {
    return this.transport.request(this.url('/api/status'), { headers: this.headers() });
  }

  triggerFetch(background = false): Promise<Record<string, unknown>> {
    return this.transport.request(this.url('/api/fetch'), {
      method: 'POST',
      headers: this.headers(),
      body: { background, force: true },
    });
  }

  runPipeline(): Promise<Record<string, unknown>> {
    return this.transport.request(this.url('/api/run-pipeline'), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  getAIConfig(): Promise<AIConfig> {
    return this.transport.request(this.url('/api/ai/config'), { headers: this.headers() });
  }

  saveAISettings(payload: Partial<AIConfig> & { api_key?: string }): Promise<{ success: boolean; message: string; config: AIConfig }> {
    return this.transport.request(this.url('/api/ai/settings'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  validateAIKey(): Promise<{ valid: boolean; message: string }> {
    return this.transport.request(this.url('/api/ai/validate'), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  getAIUsage(): Promise<AIUsageSummary> {
    return this.transport.request(this.url('/api/ai/usage'), { headers: this.headers() });
  }

  getWebhookConfig(): Promise<WebhookConfig> {
    return this.transport.request(this.url('/api/webhook/config'), { headers: this.headers() });
  }

  saveWebhookConfig(payload: Partial<WebhookConfig>): Promise<WebhookConfig> {
    return this.transport.request(this.url('/api/webhook/config'), {
      method: 'POST',
      headers: this.headers(),
      body: payload,
    });
  }

  testWebhook(url?: string | null, platform?: string): Promise<{ success: boolean; message: string }> {
    return this.transport.request(this.url('/api/webhook/test'), {
      method: 'POST',
      headers: this.headers(),
      body: { url, platform },
    });
  }

  pushWebhook(): Promise<{ success: boolean; message: string; sent_count?: number }> {
    return this.transport.request(this.url('/api/webhook/push'), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  getMCPInfo(): Promise<MCPInfo> {
    return this.transport.request(this.url('/api/v2/mcp/info'), { headers: this.headers() });
  }

  // ============ RSS Directory & Smart Discovery ============

  getDirectory(params: {
    q?: string;
    category?: string;
    language?: string;
    media_type?: string;
    sort?: 'popular' | 'latest';
    limit?: number;
  } = {}): Promise<DirectoryListResponse> {
    return this.transport.request(this.url('/api/v2/directory', params as Record<string, unknown>), {
      headers: this.headers(),
    });
  }

  getDirectoryPacks(): Promise<{ packs: StarterPack[] }> {
    return this.transport.request(this.url('/api/v2/directory/packs'), { headers: this.headers() });
  }

  recommendDirectoryFeeds(q?: string, limit = 8): Promise<{ basis: string; recommendations: DirectoryFeedItem[] }> {
    return this.transport.request(this.url('/api/v2/directory/recommend', { q, limit }), {
      headers: this.headers(),
    });
  }

  syncDirectoryRegistries(): Promise<{
    success: boolean;
    added: number;
    total_catalog: number;
    registries_ok: number;
    registries_failed: number;
    message: string;
  }> {
    return this.transport.request(this.url('/api/v2/directory/sync'), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  previewDirectoryFeed(url: string): Promise<FeedPreviewResult> {
    return this.transport.request(this.url('/api/v2/directory/preview'), {
      method: 'POST',
      headers: this.headers(),
      body: { url },
    });
  }

  subscribeDirectoryFeed(feedId: number): Promise<{ success: boolean; already_subscribed: boolean; message: string; source: RSSSource }> {
    return this.transport.request(this.url(`/api/v2/directory/${feedId}/subscribe`), {
      method: 'POST',
      headers: this.headers(),
    });
  }

  subscribeStarterPack(packId: string): Promise<{ success: boolean; added: number; skipped: number; message: string }> {
    return this.transport.request(this.url(`/api/v2/directory/packs/${packId}/subscribe`), {
      method: 'POST',
      headers: this.headers(),
    });
  }
}
