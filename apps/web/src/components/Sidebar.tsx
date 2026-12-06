import type { ThemeMode } from '@briefly/design-tokens';
import { groupSourcesByFolder, type RSSSource, type Statistics } from '@briefly/domain';
import {
  AlertCircle,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Compass,
  Flame,
  Headphones,
  Highlighter,
  Inbox,
  Layers,
  Link2,
  Moon,
  Newspaper,
  PanelLeftClose,
  Pencil,
  Plus,
  Radar,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SunMedium,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';

export type NavView =
  | 'today'
  | 'unread'
  | 'all'
  | 'radar'
  | 'favorites'
  | 'clusters'
  | 'briefing'
  | 'highlights'
  | 'directory'
  | 'control';

interface SidebarProps {
  width: number;
  activeView: NavView;
  selectedSourceId: number | null;
  selectedFolder: string | null;
  sources: RSSSource[];
  stats?: Statistics;
  directoryCount?: number;
  theme: ThemeMode;
  onSelectView: (view: NavView) => void;
  onSelectSource: (sourceId: number) => void;
  onSelectFolder: (folder: string) => void;
  onCycleTheme: () => void;
  onCollapse: () => void;
  onOpenAddFeed: () => void;
  onOpenClipper: () => void;
  onOpenCommandPalette: () => void;
  onOpenGlobalAsk: () => void;
  onEditSource: (source: RSSSource, autoDiagnose?: boolean) => void;
  onManageSources: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  width,
  activeView,
  selectedSourceId,
  selectedFolder,
  sources,
  stats,
  directoryCount,
  theme,
  onSelectView,
  onSelectSource,
  onSelectFolder,
  onCycleTheme,
  onCollapse,
  onOpenAddFeed,
  onOpenClipper,
  onOpenCommandPalette,
  onOpenGlobalAsk,
  onEditSource,
  onManageSources,
}) => {
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const grouped = useMemo(() => groupSourcesByFolder(sources), [sources]);

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folder]: !prev[folder] }));
  };

  const navItems: Array<{
    id: NavView;
    label: string;
    icon: React.ReactNode;
    badge?: number | string;
    highlight?: boolean;
  }> = [
    { id: 'today', label: '今日必读', icon: <Flame className="w-4 h-4" />, badge: stats?.high_value_articles },
    { id: 'unread', label: '未读收件箱', icon: <Inbox className="w-4 h-4" />, badge: stats?.unread_articles },
    { id: 'all', label: '全部文章', icon: <Newspaper className="w-4 h-4" />, badge: stats?.total_articles },
    { id: 'clusters', label: '热点聚簇', icon: <Layers className="w-4 h-4" />, badge: stats?.story_clusters },
    { id: 'briefing', label: '晨报播客', icon: <Headphones className="w-4 h-4" /> },
    { id: 'radar', label: '关注雷达', icon: <Radar className="w-4 h-4" />, badge: stats?.filtered_articles },
    { id: 'favorites', label: '永久收藏', icon: <Bookmark className="w-4 h-4" />, badge: stats?.favorite_articles },
    { id: 'highlights', label: '划线批注', icon: <Highlighter className="w-4 h-4" />, badge: stats?.highlights_count },
    {
      id: 'directory',
      label: '发现源广场',
      icon: <Compass className="w-4 h-4" />,
      badge: directoryCount ? `${directoryCount}+` : '目录',
      highlight: true,
    },
  ];

  const ThemeIcon = theme === 'ink' ? Moon : theme === 'sepia' ? SunMedium : Sun;
  const themeLabel = theme === 'ink' ? '深墨' : theme === 'sepia' ? '护眼' : '暖纸';

  return (
    <aside
      style={{
        width: `${width}px`,
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border)',
      }}
      className="shrink-0 h-full flex flex-col border-r select-none overflow-hidden"
    >
      {/* Brand Header */}
      <div className="px-3.5 pt-3.5 pb-2.5 flex items-center justify-between gap-1.5">
        <button
          onClick={() => onSelectView('today')}
          className="flex items-center gap-2 text-left group cursor-pointer min-w-0"
        >
          <span
            className="w-3 h-3 rounded-full shrink-0"
            style={{
              background: 'linear-gradient(135deg, var(--accent), var(--teal))',
              boxShadow: '0 0 0 3.5px var(--accent-soft)',
            }}
          />
          <span className="font-editorial text-lg font-bold tracking-tight truncate">Briefly</span>
          <span
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
          >
            v2
          </span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={onCycleTheme}
            title={`切换主题（当前：${themeLabel}）`}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition-colors cursor-pointer hover:opacity-80"
            style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}
          >
            <ThemeIcon className="w-3 h-3" />
            <span>{themeLabel}</span>
          </button>
          <button
            onClick={onCollapse}
            title="收起左侧栏 (快捷键 [)"
            className="p-1.5 rounded-lg transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Command Search & Global RAG */}
      <div className="px-3 pb-2.5 space-y-1.5">
        <button
          onClick={onOpenCommandPalette}
          className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs border transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--border)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">搜索文章、源或命令…</span>
          </span>
          <kbd
            className="px-1.5 py-0.5 rounded text-[10px] font-mono-code shrink-0"
            style={{ backgroundColor: 'var(--surface-muted)' }}
          >
            ⌘K
          </kbd>
        </button>

        <button
          onClick={onOpenGlobalAsk}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-all cursor-pointer hover:opacity-95"
          style={{
            background: 'linear-gradient(135deg, var(--teal), #0d9488)',
            color: '#fff',
          }}
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Ask Your Feed · 全库问答</span>
        </button>
      </div>

      {/* Primary Intelligence Views */}
      <div className="px-2.5 space-y-0.5">
        {navItems.map((item) => {
          const isActive =
            activeView === item.id && selectedSourceId === null && selectedFolder === null;
          return (
            <button
              key={item.id}
              onClick={() => onSelectView(item.id)}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-[13px] font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: isActive
                  ? item.highlight
                    ? 'var(--teal-soft)'
                    : 'var(--accent-soft)'
                  : 'transparent',
                color: isActive
                  ? item.highlight
                    ? 'var(--teal)'
                    : 'var(--accent)'
                  : item.highlight
                    ? 'var(--teal)'
                    : 'var(--text-secondary)',
              }}
            >
              <span className="flex items-center gap-2.5 truncate">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge !== 0 && (
                <span
                  className="text-[10.5px] px-1.5 py-0.5 rounded-full font-semibold shrink-0"
                  style={{
                    backgroundColor: isActive
                      ? item.highlight
                        ? 'var(--teal)'
                        : 'var(--accent)'
                      : item.highlight
                        ? 'var(--teal-soft)'
                        : 'var(--surface-muted)',
                    color: isActive ? '#fff' : item.highlight ? 'var(--teal)' : 'var(--text-muted)',
                  }}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Subscriptions Tree */}
      <div className="mt-3 px-3 flex items-center justify-between gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>
          我的订阅 ({sources.length})
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={onManageSources}
            title="集中管理、编辑与诊断全部订阅源"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer hover:opacity-80"
            style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}
          >
            <SlidersHorizontal className="w-2.5 h-2.5" />
            <span>管理</span>
          </button>
          <button
            onClick={onOpenClipper}
            title="网页剪藏 / 稍后阅读"
            className="p-1 rounded-lg transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenAddFeed}
            title="手动输入域名或 RSS 地址"
            className="p-1 rounded-lg transition-colors cursor-pointer hover:opacity-80"
            style={{ color: 'var(--accent)' }}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-1">
        {grouped.length === 0 ? (
          <div
            className="px-3 py-4 text-xs text-center rounded-xl border border-dashed space-y-2"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border-strong)' }}
          >
            <p>还没有订阅任何源</p>
            <button
              onClick={() => onSelectView('directory')}
              className="px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
            >
              去发现源广场挑选
            </button>
          </div>
        ) : (
          grouped.map(({ folder, sources: folderSources, unread }) => {
            const isCollapsed = !!collapsedFolders[folder];
            const isFolderActive = selectedFolder === folder && selectedSourceId === null;
            return (
              <div key={folder}>
                <div
                  className="flex items-center justify-between px-2 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: isFolderActive ? 'var(--surface-hover)' : 'transparent',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <button
                    onClick={() => toggleFolder(folder)}
                    className="p-0.5 mr-1 cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => onSelectFolder(folder)}
                    className="flex-1 text-left truncate cursor-pointer"
                  >
                    {folder}
                  </button>
                  {unread > 0 && (
                    <span className="text-[11px] ml-1.5 shrink-0" style={{ color: 'var(--text-muted)' }}>
                      {unread}
                    </span>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="pl-4 mt-0.5 space-y-0.5">
                    {folderSources.map((src) => {
                      const isSelected = selectedSourceId === src.id;
                      const hasError = src.fetch_error_count > 0;
                      return (
                        <div
                          key={src.id}
                          onClick={() => onSelectSource(src.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && onSelectSource(src.id)}
                          className="group w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-xs transition-colors cursor-pointer"
                          style={{
                            backgroundColor: isSelected ? 'var(--accent-soft)' : 'transparent',
                            color: isSelected
                              ? 'var(--accent)'
                              : src.enabled
                                ? 'var(--text-secondary)'
                                : 'var(--text-muted)',
                          }}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {src.favicon_url ? (
                              <img
                                src={src.favicon_url}
                                alt=""
                                className="w-3.5 h-3.5 rounded-sm shrink-0 object-cover"
                                onError={(e) => {
                                  (e.target as HTMLImageElement).style.display = 'none';
                                }}
                              />
                            ) : (
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{
                                  backgroundColor: hasError
                                    ? 'var(--danger)'
                                    : src.enabled
                                      ? 'var(--teal)'
                                      : 'var(--border-strong)',
                                }}
                              />
                            )}
                            <span className="truncate">{src.name}</span>
                          </span>
                          <span className="flex items-center gap-1 shrink-0 ml-1">
                            {hasError && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditSource(src, true);
                                }}
                                title={`抓取异常（点击诊断与修复）：${src.last_error || ''}`}
                                className="p-0.5 rounded hover:opacity-80 cursor-pointer"
                              >
                                <AlertCircle className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditSource(src, false);
                              }}
                              title="编辑订阅源设置、诊断或删除"
                              className="p-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            {src.unread_count > 0 && (
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {src.unread_count}
                              </span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer Controls */}
      <div className="p-2.5 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
        <button
          onClick={() => onSelectView('control')}
          className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
          style={{
            backgroundColor: activeView === 'control' ? 'var(--accent-soft)' : 'var(--surface)',
            borderColor: activeView === 'control' ? 'var(--accent)' : 'var(--border)',
            color: activeView === 'control' ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          <Settings className="w-3.5 h-3.5" />
          <span className="truncate">控制中心 & MCP</span>
        </button>
      </div>
    </aside>
  );
};
