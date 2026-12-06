import { formatRelativeTime, type StoryCluster } from '@briefly/domain';
import { ChevronDown, ChevronUp, Layers, Loader2, RefreshCw } from 'lucide-react';
import React, { useState } from 'react';
import { brieflyApi } from '../lib/client';

interface ClustersViewProps {
  clusters: StoryCluster[];
  isLoading: boolean;
  onRebuilt: () => void;
  onOpenArticle: (articleId: number) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ClustersView: React.FC<ClustersViewProps> = ({
  clusters,
  isLoading,
  onRebuilt,
  onOpenArticle,
  onNotify,
}) => {
  const [rebuilding, setRebuilding] = useState(false);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const handleRebuild = async () => {
    setRebuilding(true);
    try {
      const res = await brieflyApi.rebuildClusters(72);
      onRebuilt();
      onNotify(
        `语义聚类完成：将 ${res.clustered_articles} 篇重复报道合并为 ${res.multi_source_clusters} 个跨源热点事件`,
        'success',
      );
    } catch (err) {
      onNotify((err as Error).message || '聚簇失败', 'error');
    } finally {
      setRebuilding(false);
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
              style={{ color: 'var(--teal)' }}
            >
              <Layers className="w-3.5 h-3.5" />
              Semantic Event Deduplication
            </span>
            <h1 className="font-editorial text-2xl font-bold">跨源热点事件聚簇</h1>
            <p className="text-xs leading-relaxed max-w-xl" style={{ color: 'var(--text-muted)' }}>
              通过双语语义相似度引擎，将多家媒体重复报道的同一热点自动合并为 1 张事件全景卡，对比不同媒体视角，直接消灭 70% 刷屏噪音。
            </p>
          </div>

          <button
            onClick={handleRebuild}
            disabled={rebuilding}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-60"
            style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
          >
            {rebuilding ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span>重新计算语义聚簇</span>
          </button>
        </div>

        {isLoading ? (
          <div className="p-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            正在加载事件聚簇…
          </div>
        ) : clusters.length === 0 ? (
          <div
            className="p-12 rounded-3xl border border-dashed text-center space-y-2"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
          >
            <Layers className="w-9 h-9 mx-auto" style={{ color: 'var(--teal)' }} />
            <h3 className="font-editorial text-lg font-bold">当前暂无多源重复事件</h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              当你订阅多个同类资讯源并抓取文章后，点击上方「重新计算语义聚簇」即可自动合并同题报道。
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {clusters.map((cluster) => {
              const isOpen = expanded[cluster.id] ?? true;
              return (
                <div
                  key={cluster.id}
                  className="p-5 rounded-3xl border space-y-3"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className="px-2 py-0.5 rounded-full font-bold"
                          style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
                        >
                          {cluster.article_count} 家媒体同题报道
                        </span>
                        {cluster.avg_score > 0 && (
                          <span
                            className="px-2 py-0.5 rounded-full font-bold"
                            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            均分 {cluster.avg_score.toFixed(1)}
                          </span>
                        )}
                        <span style={{ color: 'var(--text-muted)' }}>
                          最近更新 {formatRelativeTime(cluster.last_published_at)}
                        </span>
                      </div>
                      <h2 className="font-editorial text-lg font-bold leading-snug">{cluster.title}</h2>
                      {cluster.summary && (
                        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {cluster.summary}
                        </p>
                      )}
                    </div>

                    <button
                      onClick={() => setExpanded((p) => ({ ...p, [cluster.id]: !isOpen }))}
                      className="p-2 rounded-xl border cursor-pointer shrink-0"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>

                  {isOpen && (
                    <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--border)' }}>
                      {cluster.articles.map((art) => (
                        <button
                          key={art.id}
                          onClick={() => onOpenArticle(art.id)}
                          className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-left transition-colors cursor-pointer hover:opacity-85"
                          style={{ backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <div className="min-w-0 flex-1">
                            <span
                              className="text-[11px] font-semibold mr-2"
                              style={{ color: 'var(--accent)' }}
                            >
                              {art.source_name || `源 #${art.source_id}`}
                            </span>
                            <span className="text-xs font-medium">{art.title}</span>
                          </div>
                          <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                            {formatRelativeTime(art.published_at)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
