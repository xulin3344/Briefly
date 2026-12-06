/**
 * Shared Domain Models & Pure Utilities (0 DOM dependencies — runs identically on
 * Web, WeChat Mini Program Taro 4, React Native, and HarmonyOS).
 */

export interface RSSSource {
  id: number;
  name: string;
  url: string;
  site_url?: string | null;
  favicon_url?: string | null;
  folder: string;
  description?: string | null;
  enabled: boolean;
  poll_interval_minutes: number;
  auto_extract_fulltext: boolean;
  last_fetched?: string | null;
  fetch_error_count: number;
  last_error?: string | null;
  unread_count: number;
  created_at?: string | null;
}

export interface DiscoveredFeed {
  title: string;
  url: string;
  description?: string;
  site_url?: string | null;
  favicon_url?: string | null;
  entry_count: number;
}

export interface SourceUpdatePayload {
  name?: string;
  url?: string;
  description?: string;
  folder?: string;
  enabled?: boolean;
  poll_interval_minutes?: number;
  auto_extract_fulltext?: boolean;
  reset_errors?: boolean;
}

export interface SourceDiagnoseResult {
  success: boolean;
  error_type?: string;
  status_code?: number;
  latency_ms?: number;
  message: string;
  title?: string;
  description?: string;
  resolved_url?: string;
  site_url?: string | null;
  favicon_url?: string | null;
  entry_count: number;
  suggestions?: string[];
  candidate_feeds?: DiscoveredFeed[];
}

export type BilingualBlockKind = 'h1' | 'h2' | 'h3' | 'h4' | 'p' | 'blockquote' | 'li' | 'code' | 'img';

export interface BilingualBlock {
  index?: number;
  kind?: BilingualBlockKind;
  original: string;
  translated: string;
  src?: string;
  alt?: string;
  translatable?: boolean;
  streaming?: boolean;
}

export interface BilingualMeta {
  source_language?: string | null;
  target_language?: string | null;
  translated_title?: string | null;
}

export interface Article {
  id: number;
  source_id: number;
  source_name?: string | null;
  source_favicon?: string | null;
  cluster_id?: number | null;
  cluster_size: number;
  guid: string;
  title: string;
  link: string;
  description?: string | null;
  content_preview?: string | null;
  content?: string | null;
  content_html?: string | null;
  content_markdown?: string | null;
  cover_image?: string | null;
  author?: string | null;
  published_at?: string | null;
  reading_time_minutes: number;
  language: string;
  fulltext_extracted: boolean;
  enclosure_url?: string | null;
  enclosure_type?: string | null;
  is_filtered: boolean;
  is_muted: boolean;
  is_ai_filtered: boolean;
  matched_rules: string[];
  has_summary: boolean;
  one_liner?: string | null;
  summary?: string | null;
  key_points: string[];
  ai_tags: string[];
  ai_score?: number | null;
  bilingual_blocks?: BilingualBlock[] | null;
  bilingual_meta?: BilingualMeta | null;
  is_read: boolean;
  is_favorite: boolean;
  fetched_at?: string | null;
  created_at?: string | null;
}

export interface ArticleListResponse {
  articles: Article[];
  total: number;
  page: number;
  page_size: number;
}

export interface StoryCluster {
  id: number;
  title: string;
  summary?: string | null;
  primary_article_id?: number | null;
  article_count: number;
  avg_score: number;
  tags: string[];
  first_published_at?: string | null;
  last_published_at?: string | null;
  articles: Article[];
}

export interface KeywordRule {
  id: number;
  keyword: string;
  mode: 'watch' | 'mute';
  is_regex: boolean;
  source_id?: number | null;
  auto_favorite: boolean;
  auto_push: boolean;
  auto_mark_read: boolean;
  enabled: boolean;
  match_count: number;
  created_at?: string | null;
}

export interface Highlight {
  id: number;
  article_id: number;
  article_title?: string | null;
  article_link?: string | null;
  quote: string;
  note?: string | null;
  color: 'amber' | 'teal' | 'rose' | 'sky';
  location?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface BriefingStory {
  article_id: number;
  title: string;
  source_name: string;
  link: string;
  score?: number | null;
  cluster_size: number;
  takeaway: string;
}

export interface DailyBriefing {
  id: number;
  briefing_date: string;
  edition: 'morning' | 'evening' | 'custom';
  title: string;
  executive_summary: string;
  stories: BriefingStory[];
  podcast_script?: string | null;
  audio_url?: string | null;
  audio_duration_seconds?: number | null;
  article_count: number;
  created_at?: string | null;
}

export interface Statistics {
  total_articles: number;
  unread_articles: number;
  filtered_articles: number;
  muted_articles: number;
  articles_with_summary: number;
  favorite_articles: number;
  high_value_articles: number;
  story_clusters: number;
  highlights_count: number;
  total_sources: number;
  enabled_sources: number;
}

export interface AIConfig {
  model: string;
  smart_model: string;
  embedding_model: string;
  max_summary_length: number;
  base_url?: string | null;
  has_api_key: boolean;
  enabled: boolean;
  interest_profile: string;
  target_language: string;
  auto_triage: boolean;
  tts_provider: string;
  tts_voice: string;
}

export interface AIUsageSummary {
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface WebhookConfig {
  id: number;
  enabled: boolean;
  url?: string | null;
  platform: 'wecom' | 'dingtalk' | 'feishu' | 'feishu-card' | 'feishu-flow' | 'telegram' | 'generic';
  name?: string | null;
  description?: string | null;
  schedule_enabled: boolean;
  schedule_frequency: 'hourly' | 'daily' | 'weekly' | 'monthly';
  schedule_time: string;
  schedule_day_of_week: number;
  schedule_day_of_month: number;
  push_favorites: boolean;
  push_filtered: boolean;
  push_briefing: boolean;
}

export interface MCPInfo {
  name: string;
  version: string;
  protocol_version: string;
  endpoint: string;
  tools: string[];
  client_config_example: Record<string, unknown>;
}

export interface DirectoryFeedItem {
  id: number;
  name: string;
  url: string;
  resolved_url: string;
  site_url?: string | null;
  category: string;
  description: string;
  language: 'zh' | 'en' | string;
  media_type: 'article' | 'podcast' | 'radar' | string;
  tags: string[];
  authority_score: number;
  is_featured: boolean;
  origin: string;
  is_healthy: boolean;
  is_subscribed: boolean;
  reason?: string;
  match_score?: number;
}

export interface DirectoryListResponse {
  feeds: DirectoryFeedItem[];
  total: number;
  total_catalog: number;
  categories: Array<{ name: string; count: number }>;
}

export interface StarterPack {
  id: string;
  name: string;
  subtitle: string;
  badge: string;
  folder: string;
  total_feeds: number;
  subscribed_count: number;
  feeds: Array<{ name: string; url: string; is_subscribed: boolean }>;
}

export interface FeedPreviewResult {
  success: boolean;
  message?: string;
  title?: string;
  description?: string;
  entry_count?: number;
  items: Array<{
    title: string;
    link: string;
    snippet: string;
    published_at?: string | null;
    reading_time_minutes: number;
  }>;
}

/** Pure relative time formatter compatible across Web, MiniApp, and React Native. */
export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '刚刚';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function scoreTier(score?: number | null): 'high' | 'mid' | 'low' | 'none' {
  if (score === null || score === undefined) return 'none';
  if (score >= 8.0) return 'high';
  if (score >= 6.0) return 'mid';
  return 'low';
}

export function groupSourcesByFolder(sources: RSSSource[]): Array<{ folder: string; sources: RSSSource[]; unread: number }> {
  const map = new Map<string, RSSSource[]>();
  for (const s of sources) {
    const key = s.folder || '默认订阅';
    const arr = map.get(key) ?? [];
    arr.push(s);
    map.set(key, arr);
  }
  return Array.from(map.entries()).map(([folder, list]) => ({
    folder,
    sources: list,
    unread: list.reduce((sum, item) => sum + (item.unread_count || 0), 0),
  }));
}
