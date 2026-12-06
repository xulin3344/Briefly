import {
  formatRelativeTime,
  type DirectoryFeedItem,
  type FeedPreviewResult,
  type StarterPack,
} from '@briefly/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Compass,
  ExternalLink,
  Eye,
  Globe,
  Headphones,
  Loader2,
  PackagePlus,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface DirectoryViewProps {
  onSubscribed: () => void;
  onOpenAddCustomFeed: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DirectoryView: React.FC<DirectoryViewProps> = ({
  onSubscribed,
  onOpenAddCustomFeed,
  onNotify,
}) => {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [language, setLanguage] = useState('all');
  const [mediaType, setMediaType] = useState('all');

  const [intentInput, setIntentInput] = useState('');
  const [activeIntent, setActiveIntent] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [subscribingId, setSubscribingId] = useState<number | null>(null);
  const [subscribingPackId, setSubscribingPackId] = useState<string | null>(null);

  // Live Preview Modal state
  const [previewTarget, setPreviewTarget] = useState<DirectoryFeedItem | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<FeedPreviewResult | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data: dirData, isLoading: loadingDir } = useQuery({
    queryKey: ['directory', debouncedQuery, category, language, mediaType],
    queryFn: () =>
      brieflyApi.getDirectory({
        q: debouncedQuery || undefined,
        category: category === 'all' ? undefined : category,
        language: language === 'all' ? undefined : language,
        media_type: mediaType === 'all' ? undefined : mediaType,
        limit: 150,
      }),
  });

  const { data: packsData } = useQuery({
    queryKey: ['directory-packs'],
    queryFn: () => brieflyApi.getDirectoryPacks(),
  });

  const { data: recData, isFetching: loadingRec } = useQuery({
    queryKey: ['directory-recommend', activeIntent],
    queryFn: () => brieflyApi.recommendDirectoryFeeds(activeIntent || undefined, 6),
  });

  const refreshDirectory = () => {
    queryClient.invalidateQueries({ queryKey: ['directory'] });
    queryClient.invalidateQueries({ queryKey: ['directory-packs'] });
    queryClient.invalidateQueries({ queryKey: ['directory-recommend'] });
    onSubscribed();
  };

  const handleSyncOnline = async () => {
    setSyncing(true);
    try {
      const res = await brieflyApi.syncDirectoryRegistries();
      refreshDirectory();
      onNotify(res.message, 'success');
    } catch (err) {
      onNotify((err as Error).message || '在线目录同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleSubscribeOne = async (feed: DirectoryFeedItem) => {
    setSubscribingId(feed.id);
    try {
      const res = await brieflyApi.subscribeDirectoryFeed(feed.id);
      refreshDirectory();
      onNotify(res.message, 'success');
    } catch (err) {
      onNotify((err as Error).message || '订阅失败', 'error');
    } finally {
      setSubscribingId(null);
    }
  };

  const handleSubscribePack = async (pack: StarterPack) => {
    setSubscribingPackId(pack.id);
    try {
      const res = await brieflyApi.subscribeStarterPack(pack.id);
      refreshDirectory();
      onNotify(res.message, 'success');
    } catch (err) {
      onNotify((err as Error).message || '一键订阅包失败', 'error');
    } finally {
      setSubscribingPackId(null);
    }
  };

  const handleOpenPreview = async (feed: DirectoryFeedItem) => {
    setPreviewTarget(feed);
    setPreviewData(null);
    setPreviewLoading(true);
    try {
      const res = await brieflyApi.previewDirectoryFeed(feed.resolved_url || feed.url);
      setPreviewData(res);
    } catch (err) {
      setPreviewData({ success: false, message: (err as Error).message, items: [] });
    } finally {
      setPreviewLoading(false);
    }
  };

  const intentPresets = [
    'AI 大模型与 Agent 工程',
    '独立开发与效率工具',
    '前端架构与开源趋势',
    '科技商业创投分析',
    '通勤必听中文播客',
    '前沿科学与深度思考',
  ];

  const feeds = dirData?.feeds ?? [];
  const categories = dirData?.categories ?? [];
  const packs = packsData?.packs ?? [];
  const recommendations = recData?.recommendations ?? [];

  return (
    <div className="flex-1 h-full overflow-y-auto px-6 md:px-8 py-7" style={{ backgroundColor: 'var(--bg)' }}>
      <div className="max-w-6xl mx-auto space-y-7 pb-10">
        {/* Hero Smart Finder Banner */}
        <section
          className="p-6 rounded-3xl border space-y-4"
          style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider"
                style={{ color: 'var(--teal)' }}
              >
                <Compass className="w-3.5 h-3.5" />
                Authoritative RSS Discovery Directory · 收录 {dirData?.total_catalog ?? 50}+ 权威源
              </span>
              <h1 className="font-editorial text-2xl font-bold">发现高质量信息源，无需背诵 RSS 地址</h1>
              <p className="text-xs leading-relaxed max-w-2xl" style={{ color: 'var(--text-muted)' }}>
                用大白话告诉我你想追踪的领域，自动从全球与中文权威目录中为你匹配最值得订阅的信息源；支持实时预览最新文章、一键订阅专题包，或在线自动同步 GitHub 开源权威 RSS 清单。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={handleSyncOnline}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--teal)' }}
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>{syncing ? '正在抓取线上目录…' : '在线自动扩充权威源库'}</span>
              </button>
              <button
                onClick={onOpenAddCustomFeed}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>手动添加任意网站/RSS</span>
              </button>
            </div>
          </div>

          {/* Natural Language Smart Recommender Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActiveIntent(intentInput.trim());
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Sparkles
                className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--teal)' }}
              />
              <input
                type="text"
                value={intentInput}
                onChange={(e) => setIntentInput(e.target.value)}
                placeholder="告诉我你想关注什么，例如：大模型架构、独立开发出海、效率软件、科技播客…"
                className="w-full pl-10 pr-8 py-2.5 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
              {intentInput && (
                <button
                  type="button"
                  onClick={() => {
                    setIntentInput('');
                    setActiveIntent('');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
              style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
            >
              智能匹配推荐
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>
              热门方向：
            </span>
            {intentPresets.map((preset) => (
              <button
                key={preset}
                onClick={() => {
                  setIntentInput(preset);
                  setActiveIntent(preset);
                }}
                className="px-2.5 py-1 rounded-full text-[11px] border transition-colors cursor-pointer"
                style={{
                  backgroundColor: activeIntent === preset ? 'var(--teal-soft)' : 'var(--bg-elevated)',
                  borderColor: activeIntent === preset ? 'var(--teal)' : 'var(--border)',
                  color: activeIntent === preset ? 'var(--teal)' : 'var(--text-secondary)',
                }}
              >
                {preset}
              </button>
            ))}
          </div>
        </section>

        {/* Smart Personalized Recommendations */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-editorial text-lg font-bold flex items-center gap-2">
                <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>为你智能推荐</span>
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {recData?.basis || '结合你的兴趣与高信噪比权威度筛选'}
              </p>
            </div>
            {loadingRec && <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--teal)' }} />}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {recommendations.map((feed) => (
              <DirectoryFeedCard
                key={`rec-${feed.id}`}
                feed={feed}
                subscribing={subscribingId === feed.id}
                onSubscribe={() => handleSubscribeOne(feed)}
                onPreview={() => handleOpenPreview(feed)}
              />
            ))}
          </div>
        </section>

        {/* Curated One-Click Starter Packs */}
        {packs.length > 0 && (
          <section className="space-y-3">
            <div>
              <h2 className="font-editorial text-lg font-bold flex items-center gap-2">
                <PackagePlus className="w-4 h-4" style={{ color: 'var(--teal)' }} />
                <span>专题精选订阅包（一键打包入手）</span>
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                按职业与阅读场景精心搭配的零噪音源组合，适合一键快速起步。
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {packs.map((pack) => {
                const allSubscribed = pack.subscribed_count >= pack.total_feeds;
                return (
                  <div
                    key={pack.id}
                    className="p-4 rounded-2xl border flex flex-col justify-between gap-3"
                    style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          {pack.badge}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          已订 {pack.subscribed_count}/{pack.total_feeds}
                        </span>
                      </div>
                      <h3 className="font-editorial text-base font-bold">{pack.name}</h3>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {pack.subtitle}
                      </p>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {pack.feeds.map((mf) => (
                          <span
                            key={mf.url}
                            className="px-2 py-0.5 rounded-md text-[10.5px]"
                            style={{
                              backgroundColor: mf.is_subscribed ? 'var(--teal-soft)' : 'var(--surface-muted)',
                              color: mf.is_subscribed ? 'var(--teal)' : 'var(--text-secondary)',
                            }}
                          >
                            {mf.is_subscribed ? '✓ ' : ''}
                            {mf.name}
                          </span>
                        ))}
                      </div>
                    </div>

                    <button
                      onClick={() => handleSubscribePack(pack)}
                      disabled={allSubscribed || subscribingPackId === pack.id}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-55"
                      style={{
                        backgroundColor: allSubscribed ? 'var(--teal-soft)' : 'var(--text)',
                        color: allSubscribed ? 'var(--teal)' : 'var(--surface)',
                      }}
                    >
                      {subscribingPackId === pack.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : allSubscribed ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <PackagePlus className="w-3.5 h-3.5" />
                      )}
                      <span>{allSubscribed ? '已全部订阅' : '一键打包订阅全部'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Complete Searchable & Filterable Directory */}
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="font-editorial text-lg font-bold">全部权威 RSS 目录 ({feeds.length})</h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                按分类、语言或介质精细检索，支持先实时预览最新文章再决定是否订阅。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="搜源名称、域名或标签…"
                  className="pl-8 pr-7 py-2 rounded-xl text-xs border outline-none w-52"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
                {searchInput && (
                  <button
                    onClick={() => setSearchInput('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                <option value="all">全部语言</option>
                <option value="zh">仅中文源</option>
                <option value="en">仅英文源</option>
              </select>

              <select
                value={mediaType}
                onChange={(e) => setMediaType(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                <option value="all">全部类型</option>
                <option value="article">深度文章</option>
                <option value="podcast">音频播客</option>
                <option value="radar">热点雷达</option>
              </select>
            </div>
          </div>

          {/* Category Filter Chips */}
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setCategory('all')}
              className="px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer"
              style={{
                backgroundColor: category === 'all' ? 'var(--text)' : 'var(--surface)',
                color: category === 'all' ? 'var(--surface)' : 'var(--text-secondary)',
                borderColor: category === 'all' ? 'var(--text)' : 'var(--border)',
              }}
            >
              全部领域 ({dirData?.total_catalog ?? 0})
            </button>
            {categories.map((cat) => (
              <button
                key={cat.name}
                onClick={() => setCategory(cat.name)}
                className="px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: category === cat.name ? 'var(--accent)' : 'var(--surface)',
                  color: category === cat.name ? '#fff' : 'var(--text-secondary)',
                  borderColor: category === cat.name ? 'var(--accent)' : 'var(--border)',
                }}
              >
                {cat.name} ({cat.count})
              </button>
            ))}
          </div>

          {loadingDir ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
              正在加载权威 RSS 目录…
            </div>
          ) : feeds.length === 0 ? (
            <div
              className="p-10 rounded-3xl border border-dashed text-center space-y-2"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
            >
              <p className="font-editorial text-base font-bold">没有找到匹配的目录源</p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                你可以放宽筛选条件，或点击右上角「手动添加任意网站/RSS」自动探测任意博客！
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {feeds.map((feed) => (
                <DirectoryFeedCard
                  key={feed.id}
                  feed={feed}
                  subscribing={subscribingId === feed.id}
                  onSubscribe={() => handleSubscribeOne(feed)}
                  onPreview={() => handleOpenPreview(feed)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Live Feed Preview Modal */}
      {previewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(15, 12, 9, 0.55)', backdropFilter: 'blur(6px)' }}
          onClick={() => setPreviewTarget(null)}
        >
          <div
            className="w-full max-w-xl rounded-3xl border p-6 space-y-4 shadow-2xl max-h-[82vh] flex flex-col"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[11px] font-bold" style={{ color: 'var(--teal)' }}>
                  实时试读预览 · {previewTarget.category}
                </span>
                <h3 className="font-editorial text-xl font-bold truncate mt-0.5">{previewTarget.name}</h3>
                <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                  {previewTarget.url}
                </p>
              </div>
              <button onClick={() => setPreviewTarget(null)} className="p-1 cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {previewLoading ? (
                <div className="py-12 flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--teal)' }} />
                  <span>正在实时连接该 RSS 源获取最新 5 篇文章…</span>
                </div>
              ) : previewData?.success && previewData.items.length > 0 ? (
                previewData.items.map((item, idx) => (
                  <a
                    key={idx}
                    href={item.link || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block p-3.5 rounded-2xl border transition-opacity hover:opacity-85"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-editorial text-sm font-bold line-clamp-1">{item.title}</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    </div>
                    {item.snippet && (
                      <p className="text-xs line-clamp-2 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {item.snippet}
                      </p>
                    )}
                    <div className="text-[10.5px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                      {formatRelativeTime(item.published_at)} · 约 {item.reading_time_minutes} 分钟阅读
                    </div>
                  </a>
                ))
              ) : (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  {previewData?.message || '暂无可预览文章'}
                </div>
              )}
            </div>

            <div className="pt-3 border-t flex items-center justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {previewData?.entry_count ? `该源当前共返回 ${previewData.entry_count} 条近期更新` : '确认内容符合口味再订阅'}
              </span>
              <button
                onClick={() => {
                  handleSubscribeOne(previewTarget);
                  setPreviewTarget(null);
                }}
                disabled={previewTarget.is_subscribed}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
              >
                {previewTarget.is_subscribed ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{previewTarget.is_subscribed ? '已在订阅中' : '立即订阅该源'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface DirectoryFeedCardProps {
  feed: DirectoryFeedItem;
  subscribing: boolean;
  onSubscribe: () => void;
  onPreview: () => void;
}

const DirectoryFeedCard: React.FC<DirectoryFeedCardProps> = ({
  feed,
  subscribing,
  onSubscribe,
  onPreview,
}) => {
  return (
    <div
      className="p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-all"
      style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}
              >
                {feed.category}
              </span>
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
              >
                {feed.media_type === 'podcast' ? (
                  <Headphones className="w-2.5 h-2.5" />
                ) : feed.media_type === 'radar' ? (
                  <Radar className="w-2.5 h-2.5" />
                ) : (
                  <Globe className="w-2.5 h-2.5" />
                )}
                {feed.language === 'zh' ? '中文' : 'EN'}
              </span>
            </div>
            <h3 className="font-editorial text-[15px] font-bold leading-snug">{feed.name}</h3>
          </div>

          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            title="权威度与信噪比评分"
          >
            权威 {feed.authority_score}
          </span>
        </div>

        <p className="text-xs leading-relaxed line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
          {feed.description}
        </p>

        {feed.reason && (
          <div
            className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium"
            style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
          >
            ✨ {feed.reason}
          </div>
        )}

        {feed.tags && feed.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {feed.tags.slice(0, 4).map((t) => (
              <span
                key={t}
                className="px-1.5 py-0.5 rounded text-[10px]"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
              >
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 pt-1">
        <button
          onClick={onPreview}
          className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl text-xs border cursor-pointer hover:opacity-85"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>预览最新</span>
        </button>

        <button
          onClick={onSubscribe}
          disabled={feed.is_subscribed || subscribing}
          className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-65"
          style={{
            backgroundColor: feed.is_subscribed ? 'var(--teal-soft)' : 'var(--accent)',
            color: feed.is_subscribed ? 'var(--teal)' : '#fff',
          }}
        >
          {subscribing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : feed.is_subscribed ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Plus className="w-3.5 h-3.5" />
          )}
          <span>{feed.is_subscribed ? '已订阅' : '一键订阅'}</span>
        </button>
      </div>
    </div>
  );
};
