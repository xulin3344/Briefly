import { formatRelativeTime, type Highlight } from '@briefly/domain';
import { Download, Highlighter, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { brieflyApi } from '../lib/client';

interface HighlightsViewProps {
  highlights: Highlight[];
  isLoading: boolean;
  onOpenArticle: (articleId: number) => void;
  onDelete: (id: number) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const HighlightsView: React.FC<HighlightsViewProps> = ({
  highlights,
  isLoading,
  onOpenArticle,
  onDelete,
  onNotify,
}) => {
  const [colorFilter, setColorFilter] = useState<string>('all');

  const filtered = colorFilter === 'all' ? highlights : highlights.filter((h) => h.color === colorFilter);

  const handleExportObsidian = async () => {
    try {
      const md = await brieflyApi.exportHighlightsMarkdown();
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `briefly-highlights-${new Date().toISOString().slice(0, 10)}.md`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify('已导出 Obsidian / Notion 兼容 Markdown 笔记！', 'success');
    } catch (err) {
      onNotify((err as Error).message || '导出失败', 'error');
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7" style={{ backgroundColor: 'var(--bg)' }}>
      <div className="max-w-4xl mx-auto space-y-6">
        <div
          className="p-6 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-4"
          style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="space-y-1.5">
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider"
              style={{ color: 'var(--accent)' }}
            >
              <Highlighter className="w-3.5 h-3.5" />
              Personal Knowledge Vault
            </span>
            <h1 className="font-editorial text-2xl font-bold">划线高亮与思考批注库</h1>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              所有带批注的文章永久受清理保护，并支持一键导出为带 YAML Frontmatter 的 Obsidian / Notion Markdown，同时可通过 MCP 被你的 AI Agent 直接检索。
            </p>
          </div>

          <button
            onClick={handleExportObsidian}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
          >
            <Download className="w-4 h-4" />
            <span>导出 Obsidian Markdown</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {(['all', 'amber', 'teal', 'rose', 'sky'] as const).map((c) => (
            <button
              key={c}
              onClick={() => setColorFilter(c)}
              className="px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer"
              style={{
                backgroundColor: colorFilter === c ? 'var(--text)' : 'var(--surface)',
                color: colorFilter === c ? 'var(--surface)' : 'var(--text-secondary)',
                borderColor: 'var(--border)',
              }}
            >
              {c === 'all' ? `全部 (${highlights.length})` : c}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="p-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            正在加载划线库…
          </div>
        ) : filtered.length === 0 ? (
          <div
            className="p-12 rounded-3xl border border-dashed text-center space-y-2"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
          >
            <Highlighter className="w-8 h-8 mx-auto" style={{ color: 'var(--accent)' }} />
            <h3 className="font-editorial text-lg font-bold">暂无划线批注</h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              在阅读任意文章正文时，用鼠标划选一段金句即可立即保存高亮与个人想法。
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((h) => (
              <div
                key={h.id}
                className="p-5 rounded-2xl border space-y-2.5"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => onOpenArticle(h.article_id)}
                    className="font-editorial text-sm font-bold text-left hover:underline cursor-pointer truncate"
                    style={{ color: 'var(--teal)' }}
                  >
                    {h.article_title || `文章 #${h.article_id}`}
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {formatRelativeTime(h.created_at)}
                    </span>
                    <button
                      onClick={() => onDelete(h.id)}
                      className="p-1 rounded cursor-pointer hover:opacity-80"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <blockquote
                  className="p-3.5 rounded-xl text-sm leading-relaxed"
                  style={{ backgroundColor: `var(--highlight-${h.color || 'amber'})` }}
                >
                  “{h.quote}”
                </blockquote>
                {h.note && (
                  <p className="text-xs leading-relaxed pl-1" style={{ color: 'var(--text-secondary)' }}>
                    <strong>批注：</strong>
                    {h.note}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
