import type { Article } from '@briefly/domain';
import {
  Compass,
  Headphones,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenArticle: (article: Article) => void;
  onAction: (action: 'fetch' | 'clusters' | 'briefing' | 'directory' | 'ask' | 'add_feed' | 'clip') => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onOpenArticle,
  onAction,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Article[]>([]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      if (!query.trim()) {
        setResults([]);
        return;
      }
      try {
        const res = await brieflyApi.getArticles({ keyword: query.trim(), page_size: 8 });
        setResults(res.articles);
      } catch {
        // ignore
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const actions = [
    { id: 'directory' as const, label: '打开 RSS 发现源广场（权威目录 + 智能推荐 + 一键订阅包）', icon: <Compass className="w-4 h-4" /> },
    { id: 'ask' as const, label: '打开 Ask Your Feed（全库 AI 问答）', icon: <Sparkles className="w-4 h-4" /> },
    { id: 'add_feed' as const, label: '手动添加 RSS 源 / 站点自动发现 / RSSHub', icon: <Plus className="w-4 h-4" /> },
    { id: 'clip' as const, label: '网页剪藏（粘贴任意文章链接抽取全文）', icon: <Link2 className="w-4 h-4" /> },
    { id: 'fetch' as const, label: '立即抓取全部订阅源并聚类', icon: <RefreshCw className="w-4 h-4" /> },
    { id: 'clusters' as const, label: '查看跨源热点事件聚簇', icon: <Layers className="w-4 h-4" /> },
    { id: 'briefing' as const, label: '查看 / 生成今日 AI 晨报与语音播客', icon: <Headphones className="w-4 h-4" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      style={{ backgroundColor: 'rgba(15, 12, 9, 0.55)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-3xl border overflow-hidden shadow-2xl"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <Search className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入关键词秒搜文章，或选择下方快捷指令…"
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: 'var(--text)' }}
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded font-mono-code" style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}>
            ESC
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-3 space-y-3">
          {results.length > 0 && (
            <div>
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                匹配文章 ({results.length})
              </div>
              <div className="space-y-1">
                {results.map((art) => (
                  <button
                    key={art.id}
                    onClick={() => {
                      onOpenArticle(art);
                      onClose();
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer hover:opacity-85"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <div className="font-editorial text-sm font-semibold truncate">{art.title}</div>
                    <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {art.source_name} · {art.one_liner || art.description || ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              快捷指令
            </div>
            <div className="space-y-1">
              {actions.map((act) => (
                <button
                  key={act.id}
                  onClick={() => {
                    onAction(act.id);
                    onClose();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-colors"
                  style={{ color: 'var(--text-secondary)' }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--surface-hover)')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <span style={{ color: 'var(--teal)' }}>{act.icon}</span>
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
