import { formatRelativeTime, scoreTier, type Article } from '@briefly/domain';
import {
  CheckCheck,
  Clock,
  Layers,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import React from 'react';

interface ArticleListProps {
  title: string;
  subtitle?: string;
  articles: Article[];
  total: number;
  selectedId: number | null;
  isLoading: boolean;
  isFetchingFeed: boolean;
  density: 'magazine' | 'compact';
  sort: 'latest' | 'score';
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onDensityChange: (d: 'magazine' | 'compact') => void;
  onSortChange: (s: 'latest' | 'score') => void;
  onSelectArticle: (article: Article) => void;
  onToggleFavorite: (article: Article) => void;
  onRefreshFeeds: () => void;
  onMarkAllRead: () => void;
  hasMore: boolean;
  onLoadMore: () => void;
}

export const ArticleList: React.FC<ArticleListProps> = ({
  title,
  subtitle,
  articles,
  total,
  selectedId,
  isLoading,
  isFetchingFeed,
  density,
  sort,
  searchQuery,
  onSearchChange,
  onDensityChange,
  onSortChange,
  onSelectArticle,
  onToggleFavorite,
  onRefreshFeeds,
  onMarkAllRead,
  hasMore,
  onLoadMore,
}) => {
  return (
    <section
      className="w-[390px] xl:w-[430px] shrink-0 h-full flex flex-col border-r"
      style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
    >
      {/* Header Bar */}
      <div className="px-4 pt-4 pb-3 border-b space-y-2.5" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-editorial text-lg font-bold truncate">{title}</h2>
            <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
              {subtitle || `共 ${total} 篇`}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={onMarkAllRead}
              title="全部标为已读"
              className="p-2 rounded-lg border transition-colors cursor-pointer hover:opacity-80"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <CheckCheck className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onRefreshFeeds}
              disabled={isFetchingFeed}
              title="立即抓取最新 RSS + 重新聚类"
              className="p-2 rounded-lg border transition-colors cursor-pointer hover:opacity-80 disabled:opacity-50"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--accent)' }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFetchingFeed ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Inline Filter & Sort Row */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="筛标题、摘要或标签…"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs border outline-none"
              style={{
                backgroundColor: 'var(--surface)',
                borderColor: 'var(--border)',
                color: 'var(--text)',
              }}
            />
          </div>

          <button
            onClick={() => onSortChange(sort === 'latest' ? 'score' : 'latest')}
            title="切换排序：最新时间 / AI 价值评分优先"
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 cursor-pointer shrink-0"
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
          <div className="py-16 px-6 text-center">
            <p className="font-editorial text-base font-semibold mb-1.5">信息流已清零</p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              当前视图下没有匹配的文章。你可以点击右上角刷新抓取，或从左侧添加订阅源与剪藏网页。
            </p>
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
                    padding: density === 'compact' ? '10px 12px' : '13px 14px',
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
                            backgroundColor:
                              tier === 'high' ? 'var(--accent-soft)' : 'var(--surface-muted)',
                            color: tier === 'high' ? 'var(--accent)' : 'var(--text-secondary)',
                          }}
                        >
                          {article.ai_score.toFixed(1)}
                        </span>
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
                        <Star
                          className="w-3.5 h-3.5"
                          fill={article.is_favorite ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Body + Optional Cover Thumbnail */}
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <h3
                        className={`font-editorial leading-snug line-clamp-2 ${
                          density === 'compact' ? 'text-[14px]' : 'text-[15.5px]'
                        } ${article.is_read ? 'font-medium' : 'font-bold'}`}
                      >
                        {article.title}
                      </h3>

                      {density === 'magazine' && snippet && (
                        <p
                          className="mt-1.5 text-xs leading-relaxed line-clamp-2"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {article.one_liner && (
                            <span
                              className="inline-block mr-1 font-semibold"
                              style={{ color: 'var(--teal)' }}
                            >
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
                        className="w-16 h-16 rounded-xl object-cover shrink-0 border"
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
        className="px-3.5 py-2 border-t text-[10.5px] flex items-center justify-between"
        style={{ borderColor: 'var(--border)', color: 'var(--text-muted)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <span>J/K 切换 · S 收藏 · M 已读</span>
        <span>T 双语 · A 问AI · ⌘K 搜索</span>
      </div>
    </section>
  );
};
