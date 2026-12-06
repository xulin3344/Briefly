import { formatRelativeTime, scoreTier, type Article, type RSSSource } from '@briefly/domain';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  LayoutGrid,
  List,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Star,
  Stethoscope,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';

export type QuickSubFilter = 'all' | 'unread' | 'summarized' | 'high_score';

interface ArticleListProps {
  width: number;
  fullWidth?: boolean;
  sidebarCollapsed?: boolean;
  title: string;
  subtitle?: string;
  activeSource?: RSSSource | null;
  articles: Article[];
  total: number;
  selectedId: number | null;
  isLoading: boolean;
  isFetchingFeed: boolean;
  density: 'magazine' | 'compact';
  sort: 'latest' | 'score';
  subFilter: QuickSubFilter;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSubFilterChange: (f: QuickSubFilter) => void;
  onDensityChange: (d: 'magazine' | 'compact') => void;
  onSortChange: (s: 'latest' | 'score') => void;
  onSelectArticle: (article: Article) => void;
  onToggleFavorite: (article: Article) => void;
  onToggleRead: (article: Article) => void;
  onRefreshFeeds: () => void;
  onMarkAllRead: () => void;
  onEditSource?: (source: RSSSource, autoDiagnose?: boolean) => void;
  onExpandSidebar?: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
}

export const ArticleList: React.FC<ArticleListProps> = ({
  width,
  fullWidth = false,
  sidebarCollapsed = false,
  title,
  subtitle,
  activeSource = null,
  articles,
  total,
  selectedId,
  isLoading,
  isFetchingFeed,
  density,
  sort,
  subFilter,
  searchQuery,
  onSearchChange,
  onSubFilterChange,
  onDensityChange,
  onSortChange,
  onSelectArticle,
  onToggleFavorite,
  onToggleRead,
  onRefreshFeeds,
  onMarkAllRead,
  onEditSource,
  onExpandSidebar,
  hasMore,
  onLoadMore,
}) => {
  const [localInput, setLocalInput] = useState(searchQuery);

  useEffect(() => {
    setLocalInput(searchQuery);
  }, [searchQuery]);

  // 250ms debounced search to avoid spamming backend on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      if (localInput !== searchQuery) {
        onSearchChange(localInput);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [localInput, searchQuery, onSearchChange]);

  const subFilters: Array<{ id: QuickSubFilter; label: string }> = [
    { id: 'all', label: '全部' },
    { id: 'unread', label: '仅未读' },
    { id: 'summarized', label: '已摘要' },
    { id: 'high_score', label: 'AI 7.5+' },
  ];

  return (
    <section
      style={{
        width: fullWidth ? '100%' : `${width}px`,
        backgroundColor: 'var(--bg)',
        borderColor: 'var(--border)',
      }}
      className="shrink-0 h-full flex flex-col border-r overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-3.5 pt-3.5 pb-2.5 border-b space-y-2" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {sidebarCollapsed && onExpandSidebar && (
              <button
                onClick={onExpandSidebar}
                title="展开侧边栏 (快捷键 [)"
                className="p-1.5 rounded-lg border cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                <PanelLeftOpen className="w-3.5 h-3.5" />
              </button>
            )}
            <div className="min-w-0">
              <h2 className="font-editorial text-[17px] font-bold truncate leading-tight">{title}</h2>
              <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                {subtitle || `共 ${total} 篇`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {activeSource && onEditSource && (
              <button
                onClick={() => onEditSource(activeSource, false)}
                title="编辑此订阅源设置、诊断连通性或删除"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer hover:opacity-80"
                style={{
                  backgroundColor: activeSource.fetch_error_count > 0 ? 'rgba(185,28,28,0.1)' : 'var(--surface)',
                  borderColor: activeSource.fetch_error_count > 0 ? 'var(--danger)' : 'var(--border)',
                  color: activeSource.fetch_error_count > 0 ? 'var(--danger)' : 'var(--text-secondary)',
                }}
              >
                <Settings2 className="w-3 h-3" />
                <span>源设置</span>
              </button>
            )}
            <button
              onClick={onMarkAllRead}
              title="全部标为已读"
              className="p-1.5 rounded-lg border transition-colors cursor-pointer hover:opacity-80"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <CheckCheck className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onRefreshFeeds}
              disabled={isFetchingFeed}
              title={activeSource ? `立即抓取「${activeSource.name}」` : '立即抓取最新 RSS + 重新聚类'}
              className="p-1.5 rounded-lg border transition-colors cursor-pointer hover:opacity-80 disabled:opacity-50"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--accent)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingFeed ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Selected Source Health Warning / Paused Banner */}
        {activeSource && (activeSource.fetch_error_count > 0 || !activeSource.enabled) && onEditSource && (
          <div
            className="p-2.5 rounded-xl border text-[11px] space-y-1.5"
            style={{
              backgroundColor: activeSource.fetch_error_count > 0 ? 'rgba(185,28,28,0.07)' : 'var(--accent-soft)',
              borderColor: activeSource.fetch_error_count > 0 ? 'rgba(185,28,28,0.35)' : 'var(--accent)',
            }}
          >
            <div className="flex items-start gap-1.5">
              <AlertTriangle
                className="w-3.5 h-3.5 shrink-0 mt-0.5"
                style={{ color: activeSource.fetch_error_count > 0 ? 'var(--danger)' : 'var(--accent)' }}
              />
              <div className="min-w-0 flex-1">
                <div
                  className="font-bold"
                  style={{ color: activeSource.fetch_error_count > 0 ? 'var(--danger)' : 'var(--accent)' }}
                >
                  {activeSource.fetch_error_count > 0
                    ? `此订阅源抓取异常（失败 ${activeSource.fetch_error_count} 次）`
                    : '此订阅源当前处于已暂停状态'}
                </div>
                {activeSource.last_error && (
                  <p className="truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    {activeSource.last_error}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onEditSource(activeSource, true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
              >
                <Stethoscope className="w-3 h-3" />
                <span>诊断与修改</span>
              </button>
              <button
                onClick={onRefreshFeeds}
                disabled={isFetchingFeed}
                className="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                重试抓取
              </button>
            </div>
          </div>
        )}

        {/* Search + Sort + Density Row */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={localInput}
              onChange={(e) => setLocalInput(e.target.value)}
              placeholder="筛标题、摘要或标签…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg text-xs border outline-none"
              style={{
                backgroundColor: 'var(--surface)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            />
            {localInput && (
              <button
                onClick={() => {
                  setLocalInput('');
                  onSearchChange('');
                }}
                title="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            onClick={() => onSortChange(sort === 'latest' ? 'score' : 'latest')}
            title="切换排序：最新时间 / AI 价值评分优先"
            className="px-2 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 cursor-pointer shrink-0"
            style={{
              backgroundColor: sort === 'score' ? 'var(--accent-soft)' : 'var(--surface)',
              borderColor: sort === 'score' ? 'var(--accent)' : 'var(--border)',
              color: sort === 'score' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Sparkles className="w-3 h-3" />
            <span>{sort === 'score' ? 'AI高分' : '最新'}</span>
          </button>

          <div
            className="flex items-center rounded-lg border p-0.5 shrink-0"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <button
              onClick={() => onDensityChange('magazine')}
              title="杂志卡片"
              className="p-1 rounded cursor-pointer"
              style={{
                backgroundColor: density === 'magazine' ? 'var(--surface-muted)' : 'transparent',
                color: density === 'magazine' ? 'var(--text)' : 'var(--text-muted)',
              }}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onDensityChange('compact')}
              title="紧凑速扫"
              className="p-1 rounded cursor-pointer"
              style={{
                backgroundColor: density === 'compact' ? 'var(--surface-muted)' : 'transparent',
                color: density === 'compact' ? 'var(--text)' : 'var(--text-muted)',
              }}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Instant Sub-Filter Pills */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {subFilters.map((sf) => {
            const active = subFilter === sf.id;
            return (
              <button
                key={sf.id}
                onClick={() => onSubFilterChange(sf.id)}
                className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--text)' : 'var(--surface)',
                  color: active ? 'var(--surface)' : 'var(--text-muted)',
                  borderColor: active ? 'var(--text)' : 'var(--border)',
                }}
              >
                {sf.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Article Stream */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-2">
        {isLoading && articles.length === 0 ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="p-3.5 rounded-2xl border animate-pulse space-y-2"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="h-3 w-1/3 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-4 w-5/6 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-3 w-full rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
            </div>
          ))
        ) : articles.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3">
            <p className="font-editorial text-base font-semibold">当前筛选下没有文章</p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {activeSource
                ? '该订阅源暂未拉取到文章，你可以立即触发抓取，或打开「源设置」诊断地址是否有效。'
                : '可以切换上方筛选标签、点击刷新抓取，或前往左侧「发现源广场」订阅更多权威信息源。'}
            </p>
            {activeSource && onEditSource && (
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  onClick={onRefreshFeeds}
                  disabled={isFetchingFeed}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  立即抓取此源
                </button>
                <button
                  onClick={() => onEditSource(activeSource, true)}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--teal)' }}
                >
                  诊断 / 修改源地址
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {articles.map((article) => {
              const isSelected = article.id === selectedId;
              const tier = scoreTier(article.ai_score);
              const snippet = article.one_liner || article.summary || article.description || '';

              return (
                <article
                  key={article.id}
                  onClick={() => onSelectArticle(article)}
                  className="group relative rounded-2xl border transition-all cursor-pointer"
                  style={{
                    padding: density === 'compact' ? '9px 11px' : '12px 13px',
                    backgroundColor: isSelected ? 'var(--surface)' : 'var(--bg-elevated)',
                    borderColor: isSelected ? 'var(--accent)' : 'var(--border)',
                    boxShadow: isSelected ? '0 8px 24px rgba(180, 83, 9, 0.10)' : 'none',
                    opacity: article.is_read && !isSelected ? 0.72 : 1,
                  }}
                >
                  {/* Top Meta Row */}
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {!article.is_read && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--accent)' }}
                        />
                      )}
                      <span className="font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
                        {article.source_name || `源 #${article.source_id}`}
                      </span>
                      <span>·</span>
                      <span className="shrink-0">{formatRelativeTime(article.published_at)}</span>
                      <span className="shrink-0 flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5" />
                        {article.reading_time_minutes}m
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {article.cluster_size > 1 && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                          style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
                          title={`共 ${article.cluster_size} 家媒体报道同一事件`}
                        >
                          <Layers className="w-2.5 h-2.5" />
                          {article.cluster_size}源
                        </span>
                      )}
                      {article.ai_score !== null && article.ai_score !== undefined && (
                        <span
                          className="px-1.5 py-0.5 rounded-full text-[10px] font-bold"
                          style={{
                            backgroundColor: tier === 'high' ? 'var(--accent-soft)' : 'var(--surface-muted)',
                            color: tier === 'high' ? 'var(--accent)' : 'var(--text-secondary)',
                          }}
                        >
                          {article.ai_score.toFixed(1)}
                        </span>
                      )}

                      {/* Hover Quick Actions */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleRead(article);
                        }}
                        className="p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        style={{ color: article.is_read ? 'var(--teal)' : 'var(--text-muted)' }}
                        title={article.is_read ? '标为未读' : '标为已读'}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </button>

                      {article.link && (
                        <a
                          href={article.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                          style={{ color: 'var(--text-muted)' }}
                          title="新标签页打开原文"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(article);
                        }}
                        className="p-0.5 rounded transition-opacity cursor-pointer"
                        style={{
                          color: article.is_favorite ? '#d97706' : 'var(--text-muted)',
                          opacity: article.is_favorite ? 1 : 0.45,
                        }}
                        title={article.is_favorite ? '取消收藏' : '永久收藏'}
                      >
                        <Star className="w-3.5 h-3.5" fill={article.is_favorite ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>

                  {/* Body + Optional Cover Thumbnail */}
                  <div className="flex items-start gap-2.5">
                    <div className="flex-1 min-w-0">
                      <h3
                        className={`font-editorial leading-snug line-clamp-2 ${
                          density === 'compact' ? 'text-[13.5px]' : 'text-[15px]'
                        } ${article.is_read ? 'font-medium' : 'font-bold'}`}
                      >
                        {article.title}
                      </h3>

                      {density === 'magazine' && snippet && (
                        <p
                          className="mt-1 text-xs leading-relaxed line-clamp-2"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {article.one_liner && (
                            <span className="inline-block mr-1 font-semibold" style={{ color: 'var(--teal)' }}>
                              TL;DR
                            </span>
                          )}
                          {snippet}
                        </p>
                      )}
                    </div>

                    {density === 'magazine' && article.cover_image && (
                      <img
                        src={article.cover_image}
                        alt=""
                        loading="lazy"
                        className="w-15 h-15 rounded-xl object-cover shrink-0 border"
                        style={{ borderColor: 'var(--border)' }}
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                  </div>

                  {/* Tags & Radar Badges */}
                  {density === 'magazine' &&
                    (article.is_filtered || (article.ai_tags && article.ai_tags.length > 0)) && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {article.is_filtered && (
                          <span
                            className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            雷达命中
                          </span>
                        )}
                        {(article.ai_tags || []).slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="px-1.5 py-0.5 rounded-md text-[10px]"
                            style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                </article>
              );
            })}

            {hasMore && (
              <div className="pt-2 pb-4 text-center">
                <button
                  onClick={onLoadMore}
                  className="px-4 py-2 rounded-xl text-xs font-medium border cursor-pointer hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  加载更多文章
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Keyboard Triage Footer Hint */}
      <div
        className="px-3 py-1.5 border-t text-[10px] flex items-center justify-between gap-2 truncate"
        style={{ borderColor: 'var(--border)', color: 'var(--text-muted)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <span className="truncate">J/K 切换 · S 收藏 · M 已读 · F 专注</span>
        <span className="shrink-0">拖动边线可调栏宽</span>
      </div>
    </section>
  );
};
