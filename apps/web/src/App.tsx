import type { ThemeMode } from '@briefly/design-tokens';
import type { Article, DailyBriefing, RSSSource } from '@briefly/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Headphones, PanelLeftOpen, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArticleList, type QuickSubFilter } from './components/ArticleList';
import { BriefingView } from './components/BriefingView';
import { ClustersView } from './components/ClustersView';
import { CommandPalette } from './components/CommandPalette';
import { ControlCenter } from './components/ControlCenter';
import { CopilotDrawer } from './components/CopilotDrawer';
import { DirectoryView } from './components/DirectoryView';
import { EditSourceModal } from './components/EditSourceModal';
import { HighlightsView } from './components/HighlightsView';
import { AddFeedModal, ClipUrlModal } from './components/QuickModals';
import { ReaderPane } from './components/ReaderPane';
import { ResizeHandle } from './components/ResizeHandle';
import { Sidebar, type NavView } from './components/Sidebar';
import { brieflyApi } from './lib/client';

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface PaneWidths {
  sidebar: number;
  list: number;
  copilot: number;
}

const DEFAULT_WIDTHS: PaneWidths = {
  sidebar: 248,
  list: 390,
  copilot: 380,
};

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export default function App() {
  const queryClient = useQueryClient();

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return (localStorage.getItem('briefly_theme') as ThemeMode) || 'paper';
    } catch {
      return 'paper';
    }
  });

  // Draggable, persisted pane widths + responsive viewport detection
  const [paneWidths, setPaneWidths] = useState<PaneWidths>(() => {
    try {
      const saved = localStorage.getItem('briefly_pane_widths');
      return saved ? { ...DEFAULT_WIDTHS, ...JSON.parse(saved) } : DEFAULT_WIDTHS;
    } catch {
      return DEFAULT_WIDTHS;
    }
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() => window.innerWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [zenMode, setZenMode] = useState(false);

  const [activeView, setActiveView] = useState<NavView>('today');
  const [selectedSourceId, setSelectedSourceId] = useState<number | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedArticleId, setSelectedArticleId] = useState<number | null>(null);
  const [density, setDensity] = useState<'magazine' | 'compact'>('magazine');
  const [sort, setSort] = useState<'latest' | 'score'>('latest');
  const [subFilter, setSubFilter] = useState<QuickSubFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState(30);
  const [isFetchingFeed, setIsFetchingFeed] = useState(false);

  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotMode, setCopilotMode] = useState<'article' | 'library'>('article');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [addFeedOpen, setAddFeedOpen] = useState(false);
  const [clipperOpen, setClipperOpen] = useState(false);
  const [editingSourceState, setEditingSourceState] = useState<{
    source: RSSSource;
    autoDiagnose?: boolean;
  } | null>(null);
  const [bilingualTrigger, setBilingualTrigger] = useState(0);

  // Persistent Commute Podcast Audio Bar
  const [playingBriefing, setPlayingBriefing] = useState<DailyBriefing | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Toast Notifications
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('briefly_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('briefly_pane_widths', JSON.stringify(paneWidths));
    } catch {
      // ignore
    }
  }, [paneWidths]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, playingBriefing?.id]);

  // Responsive layout bounds: guarantee ReaderPane always gets comfortable room
  const isCompactViewport = viewportWidth < 980;
  const effectiveSidebarWidth = useMemo(
    () => clamp(paneWidths.sidebar, 196, Math.min(340, Math.floor(viewportWidth * 0.28))),
    [paneWidths.sidebar, viewportWidth],
  );
  const effectiveListWidth = useMemo(() => {
    const reserved = (sidebarCollapsed ? 0 : effectiveSidebarWidth) + (copilotOpen ? 320 : 0) + 380;
    const maxAllowed = Math.max(290, Math.min(620, viewportWidth - reserved));
    return clamp(paneWidths.list, 280, maxAllowed);
  }, [paneWidths.list, viewportWidth, sidebarCollapsed, effectiveSidebarWidth, copilotOpen]);
  const effectiveCopilotWidth = useMemo(
    () => clamp(paneWidths.copilot, 320, Math.min(560, Math.floor(viewportWidth * 0.42))),
    [paneWidths.copilot, viewportWidth],
  );

  // Core Queries
  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: () => brieflyApi.getStatistics(),
  });

  const { data: sources = [] } = useQuery({
    queryKey: ['sources'],
    queryFn: () => brieflyApi.getSources(),
  });

  const { data: directoryMeta } = useQuery({
    queryKey: ['directory-meta'],
    queryFn: () => brieflyApi.getDirectory({ limit: 1 }),
    staleTime: 120_000,
  });

  const isStreamView = ['today', 'unread', 'all', 'radar', 'favorites'].includes(activeView);

  const articleQueryParams = useMemo(() => {
    const effectiveSort = activeView === 'today' ? 'score' : sort;
    const isReadFilter =
      activeView === 'unread' || subFilter === 'unread' ? false : undefined;
    return {
      page: 1,
      page_size: pageSize,
      source_id: selectedSourceId ?? undefined,
      folder: selectedFolder ?? undefined,
      is_read: isReadFilter,
      filtered: activeView === 'radar' ? true : undefined,
      is_favorite: activeView === 'favorites' ? true : undefined,
      has_summary: subFilter === 'summarized' ? true : undefined,
      min_score: subFilter === 'high_score' ? 7.5 : undefined,
      keyword: searchQuery.trim() || undefined,
      sort: effectiveSort,
    };
  }, [activeView, selectedSourceId, selectedFolder, searchQuery, sort, subFilter, pageSize]);

  const { data: articleListData, isLoading: isLoadingArticles } = useQuery({
    queryKey: ['articles', articleQueryParams],
    queryFn: () => brieflyApi.getArticles(articleQueryParams),
    enabled: isStreamView,
  });

  const articles = articleListData?.articles ?? [];
  const totalArticles = articleListData?.total ?? 0;

  const { data: selectedArticleDetail, isLoading: isLoadingDetail } = useQuery({
    queryKey: ['article', selectedArticleId],
    queryFn: () => brieflyApi.getArticle(selectedArticleId!),
    enabled: selectedArticleId !== null,
  });

  const { data: articleHighlightsData } = useQuery({
    queryKey: ['highlights', selectedArticleId],
    queryFn: () => brieflyApi.getHighlights(selectedArticleId!),
    enabled: selectedArticleId !== null,
  });

  const { data: allHighlightsData, isLoading: isLoadingHighlights } = useQuery({
    queryKey: ['highlights', 'all'],
    queryFn: () => brieflyApi.getHighlights(),
    enabled: activeView === 'highlights',
  });

  const { data: clustersData, isLoading: isLoadingClusters } = useQuery({
    queryKey: ['clusters'],
    queryFn: () => brieflyApi.getClusters(30),
    enabled: activeView === 'clusters',
  });

  const { data: briefingsData, isLoading: isLoadingBriefings } = useQuery({
    queryKey: ['briefings'],
    queryFn: () => brieflyApi.getBriefings(14),
    enabled: activeView === 'briefing',
  });

  const activeArticle: Article | null =
    selectedArticleDetail ?? articles.find((a) => a.id === selectedArticleId) ?? null;

  const activeIndex = useMemo(
    () => articles.findIndex((a) => a.id === selectedArticleId),
    [articles, selectedArticleId],
  );
  const prevArticle = activeIndex > 0 ? articles[activeIndex - 1] : null;
  const nextArticle = activeIndex >= 0 && activeIndex < articles.length - 1 ? articles[activeIndex + 1] : null;

  const refreshAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['articles'] });
    queryClient.invalidateQueries({ queryKey: ['stats'] });
    queryClient.invalidateQueries({ queryKey: ['sources'] });
    queryClient.invalidateQueries({ queryKey: ['clusters'] });
    queryClient.invalidateQueries({ queryKey: ['briefings'] });
    queryClient.invalidateQueries({ queryKey: ['highlights'] });
    queryClient.invalidateQueries({ queryKey: ['directory-meta'] });
  }, [queryClient]);

  const handleSelectArticle = useCallback(
    async (art: Article) => {
      setSelectedArticleId(art.id);
      if (!art.is_read) {
        try {
          await brieflyApi.markRead(art.id);
          queryClient.invalidateQueries({ queryKey: ['stats'] });
          queryClient.invalidateQueries({ queryKey: ['sources'] });
          queryClient.invalidateQueries({ queryKey: ['articles'] });
        } catch {
          // non-fatal
        }
      }
    },
    [queryClient],
  );

  const handleToggleFavorite = useCallback(
    async (art: Article) => {
      try {
        const updated = await brieflyApi.toggleFavorite(art.id);
        queryClient.setQueryData(['article', art.id], (old: Article | undefined) =>
          old ? { ...old, is_favorite: updated.is_favorite } : old,
        );
        queryClient.invalidateQueries({ queryKey: ['articles'] });
        queryClient.invalidateQueries({ queryKey: ['stats'] });
        notify(updated.is_favorite ? '已永久收藏（受防清理保护）' : '已取消收藏', 'success');
      } catch (err) {
        notify((err as Error).message || '操作失败', 'error');
      }
    },
    [queryClient, notify],
  );

  const handleToggleRead = useCallback(
    async (art: Article) => {
      try {
        const updated = art.is_read ? await brieflyApi.markUnread(art.id) : await brieflyApi.markRead(art.id);
        queryClient.setQueryData(['article', art.id], (old: Article | undefined) =>
          old ? { ...old, is_read: updated.is_read } : old,
        );
        queryClient.invalidateQueries({ queryKey: ['articles'] });
        queryClient.invalidateQueries({ queryKey: ['stats'] });
        queryClient.invalidateQueries({ queryKey: ['sources'] });
      } catch (err) {
        notify((err as Error).message || '更新状态失败', 'error');
      }
    },
    [queryClient, notify],
  );

  const activeSource = useMemo(
    () => (selectedSourceId ? sources.find((s) => s.id === selectedSourceId) ?? null : null),
    [selectedSourceId, sources],
  );

  const allFolders = useMemo(
    () => Array.from(new Set(sources.map((s) => s.folder || '默认订阅'))),
    [sources],
  );

  const handleOpenEditSource = useCallback((source: RSSSource, autoDiagnose = false) => {
    setEditingSourceState({ source, autoDiagnose });
  }, []);

  const handleRefreshFeeds = useCallback(async () => {
    setIsFetchingFeed(true);
    try {
      if (activeSource) {
        const res = await brieflyApi.fetchSource(activeSource.id);
        refreshAll();
        notify(res.message || `「${activeSource.name}」抓取完成`, 'success');
      } else {
        const res = await brieflyApi.triggerFetch(false);
        refreshAll();
        const added = Number((res as { new_articles?: number }).new_articles ?? 0);
        notify(added > 0 ? `抓取完成，新增 ${added} 篇文章并已完成聚类` : '抓取完成，当前已是最新状态', 'success');
      }
    } catch (err) {
      refreshAll();
      notify((err as Error).message || '抓取失败', 'error');
    } finally {
      setIsFetchingFeed(false);
    }
  }, [activeSource, refreshAll, notify]);

  const handleMarkAllRead = useCallback(async () => {
    try {
      const res = await brieflyApi.markAllRead({
        source_id: selectedSourceId ?? undefined,
        folder: selectedFolder ?? undefined,
      });
      refreshAll();
      notify(`已将 ${res.updated_count} 篇文章标为已读`, 'success');
    } catch (err) {
      notify((err as Error).message || '批量标记失败', 'error');
    }
  }, [selectedSourceId, selectedFolder, refreshAll, notify]);

  const handleOpenArticleById = useCallback(
    (id: number) => {
      setSelectedArticleId(id);
      if (!isStreamView) {
        setActiveView('today');
        setSelectedSourceId(null);
        setSelectedFolder(null);
      }
    },
    [isStreamView],
  );

  // Power-User Keyboard Triage Shortcuts (J/K/S/M/T/A/F/[/Cmd+K)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setCmdOpen(false);
        setAddFeedOpen(false);
        setClipperOpen(false);
        setEditingSourceState(null);
        if (zenMode) setZenMode(false);
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'j' || e.key === 'k') {
        if (!articles.length) return;
        const idx = articles.findIndex((a) => a.id === selectedArticleId);
        const nextIdx =
          e.key === 'j'
            ? Math.min(articles.length - 1, idx + 1)
            : Math.max(0, idx <= 0 ? 0 : idx - 1);
        handleSelectArticle(articles[nextIdx]);
      } else if (e.key === 's' && activeArticle) {
        handleToggleFavorite(activeArticle);
      } else if (e.key === 'm' && activeArticle) {
        handleToggleRead(activeArticle);
      } else if (e.key === 't' && activeArticle) {
        setBilingualTrigger((n) => n + 1);
      } else if (e.key === 'f' && activeArticle) {
        setZenMode((v) => !v);
      } else if (e.key === '[') {
        setSidebarCollapsed((v) => !v);
      } else if (e.key === 'a') {
        setCopilotOpen((v) => !v);
        if (!activeArticle) setCopilotMode('library');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [articles, selectedArticleId, activeArticle, zenMode, handleSelectArticle, handleToggleFavorite, handleToggleRead]);

  const viewTitle = useMemo(() => {
    if (selectedSourceId) {
      return sources.find((s) => s.id === selectedSourceId)?.name || '订阅源';
    }
    if (selectedFolder) return `分组 · ${selectedFolder}`;
    const map: Record<NavView, string> = {
      today: '今日必读',
      unread: '未读收件箱',
      all: '全部文章',
      radar: '关注雷达',
      favorites: '永久收藏',
      clusters: '热点聚簇',
      briefing: '晨报播客',
      highlights: '划线批注',
      directory: '发现源广场',
      control: '控制中心',
    };
    return map[activeView];
  }, [activeView, selectedSourceId, selectedFolder, sources]);

  const showSidebar = !zenMode && !sidebarCollapsed;
  const showListPane = isStreamView && !zenMode && (!isCompactViewport || selectedArticleId === null);
  const showReaderPane = isStreamView && (!isCompactViewport || selectedArticleId !== null);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}
    >
      {/* Main Resizable Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Collapsed Sidebar Floating Reopen Button (when not in stream view or in Zen) */}
        {!showSidebar && (!isStreamView || zenMode) && (
          <button
            onClick={() => {
              setZenMode(false);
              setSidebarCollapsed(false);
            }}
            title="展开导航侧栏 (快捷键 [)"
            className="fixed left-3 top-3 z-30 p-2 rounded-xl border shadow-md cursor-pointer"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)', color: 'var(--text)' }}
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        {showSidebar && (
          <>
            <Sidebar
              width={effectiveSidebarWidth}
              activeView={activeView}
              selectedSourceId={selectedSourceId}
              selectedFolder={selectedFolder}
              sources={sources}
              stats={stats}
              directoryCount={directoryMeta?.total_catalog}
              theme={theme}
              onSelectView={(v) => {
                setActiveView(v);
                setSelectedSourceId(null);
                setSelectedFolder(null);
                setSubFilter('all');
                if (isCompactViewport) setSelectedArticleId(null);
              }}
              onSelectSource={(sid) => {
                setActiveView('all');
                setSelectedSourceId(sid);
                setSelectedFolder(null);
                if (isCompactViewport) setSelectedArticleId(null);
              }}
              onSelectFolder={(folder) => {
                setActiveView('all');
                setSelectedFolder(folder);
                setSelectedSourceId(null);
                if (isCompactViewport) setSelectedArticleId(null);
              }}
              onCycleTheme={() =>
                setTheme((t) => (t === 'paper' ? 'sepia' : t === 'sepia' ? 'ink' : 'paper'))
              }
              onCollapse={() => setSidebarCollapsed(true)}
              onOpenAddFeed={() => setAddFeedOpen(true)}
              onOpenClipper={() => setClipperOpen(true)}
              onOpenCommandPalette={() => setCmdOpen(true)}
              onOpenGlobalAsk={() => {
                setCopilotMode('library');
                setCopilotOpen(true);
              }}
              onEditSource={handleOpenEditSource}
              onManageSources={() => {
                setActiveView('control');
                setSelectedSourceId(null);
                setSelectedFolder(null);
              }}
            />
            <ResizeHandle
              title="拖动调整侧边栏宽度，双击恢复默认"
              onDragDelta={(dx) =>
                setPaneWidths((p) => ({ ...p, sidebar: clamp(p.sidebar + dx, 196, 340) }))
              }
              onReset={() => setPaneWidths((p) => ({ ...p, sidebar: DEFAULT_WIDTHS.sidebar }))}
            />
          </>
        )}

        {isStreamView ? (
          <>
            {showListPane && (
              <>
                <ArticleList
                  width={effectiveListWidth}
                  fullWidth={isCompactViewport}
                  sidebarCollapsed={!showSidebar}
                  title={viewTitle}
                  subtitle={
                    activeView === 'today'
                      ? `AI 评分 + 时效智能排序 · 共 ${totalArticles} 篇`
                      : `共 ${totalArticles} 篇`
                  }
                  activeSource={activeSource}
                  articles={articles}
                  total={totalArticles}
                  selectedId={selectedArticleId}
                  isLoading={isLoadingArticles}
                  isFetchingFeed={isFetchingFeed}
                  density={density}
                  sort={activeView === 'today' ? 'score' : sort}
                  subFilter={subFilter}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  onSubFilterChange={setSubFilter}
                  onDensityChange={setDensity}
                  onSortChange={(s) => {
                    if (activeView === 'today') setActiveView('all');
                    setSort(s);
                  }}
                  onSelectArticle={handleSelectArticle}
                  onToggleFavorite={handleToggleFavorite}
                  onToggleRead={handleToggleRead}
                  onRefreshFeeds={handleRefreshFeeds}
                  onMarkAllRead={handleMarkAllRead}
                  onEditSource={handleOpenEditSource}
                  onExpandSidebar={() => setSidebarCollapsed(false)}
                  hasMore={articles.length < totalArticles}
                  onLoadMore={() => setPageSize((n) => n + 25)}
                />
                {!isCompactViewport && (
                  <ResizeHandle
                    title="拖动调整文章列表与正文区比例，双击恢复默认"
                    onDragDelta={(dx) =>
                      setPaneWidths((p) => ({ ...p, list: clamp(p.list + dx, 280, 620) }))
                    }
                    onReset={() => setPaneWidths((p) => ({ ...p, list: DEFAULT_WIDTHS.list }))}
                  />
                )}
              </>
            )}

            {showReaderPane && (
              <ReaderPane
                article={activeArticle}
                prevArticle={prevArticle}
                nextArticle={nextArticle}
                highlights={articleHighlightsData?.highlights ?? []}
                isLoadingDetail={isLoadingDetail}
                zenMode={zenMode}
                isCompactViewport={isCompactViewport}
                onBackToList={() => setSelectedArticleId(null)}
                onToggleZen={() => setZenMode((v) => !v)}
                onNavigateArticle={handleSelectArticle}
                onToggleFavorite={handleToggleFavorite}
                onToggleRead={handleToggleRead}
                onArticleUpdated={(updated) => {
                  queryClient.setQueryData(['article', updated.id], updated);
                  queryClient.invalidateQueries({ queryKey: ['articles'] });
                }}
                onHighlightCreated={() => {
                  queryClient.invalidateQueries({ queryKey: ['highlights'] });
                  queryClient.invalidateQueries({ queryKey: ['stats'] });
                }}
                onDeleteHighlight={async (hid) => {
                  await brieflyApi.deleteHighlight(hid);
                  queryClient.invalidateQueries({ queryKey: ['highlights'] });
                  queryClient.invalidateQueries({ queryKey: ['stats'] });
                  notify('已删除批注', 'info');
                }}
                onOpenCopilot={() => {
                  setCopilotMode('article');
                  setCopilotOpen(true);
                }}
                onNotify={notify}
                bilingualTriggerCount={bilingualTrigger}
              />
            )}
          </>
        ) : activeView === 'directory' ? (
          <DirectoryView
            onSubscribed={refreshAll}
            onOpenAddCustomFeed={() => setAddFeedOpen(true)}
            onNotify={notify}
          />
        ) : activeView === 'clusters' ? (
          <ClustersView
            clusters={clustersData?.clusters ?? []}
            isLoading={isLoadingClusters}
            onRebuilt={refreshAll}
            onOpenArticle={handleOpenArticleById}
            onNotify={notify}
          />
        ) : activeView === 'briefing' ? (
          <BriefingView
            briefings={briefingsData?.briefings ?? []}
            isLoading={isLoadingBriefings}
            onCreated={refreshAll}
            onOpenArticle={handleOpenArticleById}
            onPlayPodcast={(b) => setPlayingBriefing(b)}
            onNotify={notify}
          />
        ) : activeView === 'highlights' ? (
          <HighlightsView
            highlights={allHighlightsData?.highlights ?? []}
            isLoading={isLoadingHighlights}
            onOpenArticle={handleOpenArticleById}
            onDelete={async (hid) => {
              await brieflyApi.deleteHighlight(hid);
              refreshAll();
              notify('已删除批注', 'info');
            }}
            onNotify={notify}
          />
        ) : (
          <ControlCenter
            sources={sources}
            onRefreshAll={refreshAll}
            onOpenAddFeed={() => setAddFeedOpen(true)}
            onEditSource={handleOpenEditSource}
            onNotify={notify}
          />
        )}

        {copilotOpen && (
          <>
            <ResizeHandle
              title="拖动调整 AI 副驾驶宽度，双击恢复默认"
              onDragDelta={(dx) =>
                setPaneWidths((p) => ({ ...p, copilot: clamp(p.copilot - dx, 320, 560) }))
              }
              onReset={() => setPaneWidths((p) => ({ ...p, copilot: DEFAULT_WIDTHS.copilot }))}
            />
            <CopilotDrawer
              width={effectiveCopilotWidth}
              open={copilotOpen}
              mode={copilotMode}
              article={activeArticle}
              onModeChange={setCopilotMode}
              onClose={() => setCopilotOpen(false)}
              onOpenArticleById={handleOpenArticleById}
            />
          </>
        )}
      </div>

      {/* Persistent Commute Podcast Audio Bar */}
      {playingBriefing && playingBriefing.audio_url && (
        <div
          className="px-6 py-2.5 border-t flex items-center justify-between gap-4 shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
            >
              <Headphones className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">{playingBriefing.title}</div>
              <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                Briefly Commute Podcast · Neural Edge-TTS
              </div>
            </div>
          </div>

          <audio
            ref={audioRef}
            controls
            autoPlay
            src={playingBriefing.audio_url}
            className="flex-1 max-w-lg h-8"
          />

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() =>
                setPlaybackRate((r) => (r === 1.0 ? 1.25 : r === 1.25 ? 1.5 : 1.0))
              }
              className="px-2 py-1 rounded-lg text-[11px] font-mono-code border cursor-pointer"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              {playbackRate}x
            </button>
            <button
              onClick={() => setPlayingBriefing(null)}
              className="p-1.5 rounded-lg cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modals */}
      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onOpenArticle={(art) => {
          setActiveView('today');
          setSelectedSourceId(null);
          setSelectedFolder(null);
          handleSelectArticle(art);
        }}
        onAction={(action) => {
          if (action === 'fetch') handleRefreshFeeds();
          else if (action === 'directory') setActiveView('directory');
          else if (action === 'clusters') setActiveView('clusters');
          else if (action === 'briefing') setActiveView('briefing');
          else if (action === 'ask') {
            setCopilotMode('library');
            setCopilotOpen(true);
          } else if (action === 'add_feed') setAddFeedOpen(true);
          else if (action === 'clip') setClipperOpen(true);
        }}
      />

      <AddFeedModal
        open={addFeedOpen}
        onClose={() => setAddFeedOpen(false)}
        onAdded={refreshAll}
        onNotify={notify}
      />

      <EditSourceModal
        source={
          editingSourceState
            ? sources.find((s) => s.id === editingSourceState.source.id) ?? editingSourceState.source
            : null
        }
        allFolders={allFolders}
        autoDiagnose={editingSourceState?.autoDiagnose}
        onClose={() => setEditingSourceState(null)}
        onUpdated={refreshAll}
        onDeleted={(deletedId) => {
          if (selectedSourceId === deletedId) setSelectedSourceId(null);
          refreshAll();
        }}
        onNotify={notify}
      />

      <ClipUrlModal
        open={clipperOpen}
        onClose={() => setClipperOpen(false)}
        onClipped={(art) => {
          refreshAll();
          setActiveView('favorites');
          setSelectedArticleId(art.id);
        }}
        onNotify={notify}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-5 right-5 z-[90] space-y-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="px-4 py-2.5 rounded-2xl text-xs font-medium text-white shadow-xl"
            style={{
              backgroundColor:
                t.type === 'success' ? '#0f766e' : t.type === 'error' ? '#b91c1c' : '#b45309',
            }}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
