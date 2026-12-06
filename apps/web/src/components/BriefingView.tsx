import type { DailyBriefing } from '@briefly/domain';
import {
  FileText,
  Headphones,
  Loader2,
  Play,
  Send,
  Sparkles,
  Volume2,
} from 'lucide-react';
import React, { useState } from 'react';
import { brieflyApi } from '../lib/client';

interface BriefingViewProps {
  briefings: DailyBriefing[];
  isLoading: boolean;
  onCreated: () => void;
  onOpenArticle: (articleId: number) => void;
  onPlayPodcast: (briefing: DailyBriefing) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const BriefingView: React.FC<BriefingViewProps> = ({
  briefings,
  isLoading,
  onCreated,
  onOpenArticle,
  onPlayPodcast,
  onNotify,
}) => {
  const [generating, setGenerating] = useState(false);
  const [withAudio, setWithAudio] = useState(true);
  const [edition, setEdition] = useState<'morning' | 'evening'>('morning');
  const [showScriptId, setShowScriptId] = useState<number | null>(null);
  const [pushingId, setPushingId] = useState<number | null>(null);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const created = await brieflyApi.generateBriefing({
        edition,
        hours: 36,
        generate_audio: withAudio,
      });
      onCreated();
      onNotify(
        created.audio_url
          ? '已生成每日情报晨报并合成通勤播客音频！'
          : '已生成每日情报晨报！',
        'success',
      );
    } catch (err) {
      onNotify((err as Error).message || '生成晨报失败', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handlePush = async (id: number) => {
    setPushingId(id);
    try {
      const res = await brieflyApi.pushBriefing(id);
      onNotify(res.message || '晨报已推送', res.success ? 'success' : 'error');
    } catch (err) {
      onNotify((err as Error).message || '推送失败', 'error');
    } finally {
      setPushingId(null);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7" style={{ backgroundColor: 'var(--bg)' }}>
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Hero Generator Card */}
        <div
          className="p-6 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-5"
          style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="space-y-1.5">
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider"
              style={{ color: 'var(--teal)' }}
            >
              <Headphones className="w-3.5 h-3.5" />
              Daily Intelligence & Commute Podcast
            </span>
            <h1 className="font-editorial text-2xl font-bold">每日 AI 情报晨报与通勤播客</h1>
            <p className="text-xs leading-relaxed max-w-xl" style={{ color: 'var(--text-muted)' }}>
              自动去重聚簇近 36 小时高分情报，一键提炼宏观总览、精选洞察，并合成 3 分钟自然中文语音播客（支持 Web、微信小程序与 App 后台听读）。
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <select
              value={edition}
              onChange={(e) => setEdition(e.target.value as 'morning' | 'evening')}
              className="px-3 py-2 rounded-xl text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              <option value="morning">早报模式</option>
              <option value="evening">晚报模式</option>
            </select>

            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border cursor-pointer" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={withAudio}
                onChange={(e) => setWithAudio(e.target.checked)}
              />
              <span>合成语音播客</span>
            </label>

            <button
              onClick={handleGenerate}
              disabled={generating}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span>{generating ? '正在合成…' : '立即生成本期'}</span>
            </button>
          </div>
        </div>

        {/* Briefing Feed */}
        {isLoading ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            正在加载情报晨报…
          </div>
        ) : briefings.length === 0 ? (
          <div
            className="p-12 rounded-3xl border border-dashed text-center space-y-2"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
          >
            <Volume2 className="w-9 h-9 mx-auto" style={{ color: 'var(--accent)' }} />
            <h3 className="font-editorial text-lg font-bold">还没有生成过情报晨报</h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              点击右上角「立即生成本期」，30 秒内为你整理最新跨源精华并生成可收听的播客音频。
            </p>
          </div>
        ) : (
          briefings.map((b) => (
            <article
              key={b.id}
              className="p-6 rounded-3xl border space-y-4"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs mb-1" style={{ color: 'var(--text-muted)' }}>
                    <span
                      className="px-2 py-0.5 rounded-full font-semibold"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {b.briefing_date}
                    </span>
                    <span>精选 {b.article_count} 条核心情报</span>
                    {b.audio_duration_seconds && <span>· 播客约 {Math.ceil(b.audio_duration_seconds / 60)} 分钟</span>}
                  </div>
                  <h2 className="font-editorial text-xl font-bold">{b.title}</h2>
                </div>

                <div className="flex items-center gap-2">
                  {b.audio_url && (
                    <button
                      onClick={() => onPlayPodcast(b)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                      style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>收听语音播客</span>
                    </button>
                  )}
                  {b.podcast_script && (
                    <button
                      onClick={() => setShowScriptId(showScriptId === b.id ? null : b.id)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs border cursor-pointer"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>口播稿</span>
                    </button>
                  )}
                  <button
                    onClick={() => handlePush(b.id)}
                    disabled={pushingId === b.id}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs border cursor-pointer"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>推送</span>
                  </button>
                </div>
              </div>

              <p
                className="p-4 rounded-2xl text-sm leading-relaxed"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
              >
                {b.executive_summary}
              </p>

              {showScriptId === b.id && b.podcast_script && (
                <div
                  className="p-4 rounded-2xl border text-xs leading-relaxed whitespace-pre-wrap"
                  style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <div className="font-bold mb-1.5" style={{ color: 'var(--teal)' }}>
                    播客口播文稿
                  </div>
                  {b.podcast_script}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {b.stories.map((s, idx) => (
                  <button
                    key={`${b.id}-${s.article_id}-${idx}`}
                    onClick={() => onOpenArticle(s.article_id)}
                    className="text-left p-4 rounded-2xl border transition-all cursor-pointer hover:opacity-90"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-semibold" style={{ color: 'var(--teal)' }}>
                        0{idx + 1} · {s.source_name}
                      </span>
                      {s.cluster_size > 1 && <span>{s.cluster_size} 家媒体同报</span>}
                    </div>
                    <h4 className="font-editorial text-sm font-bold leading-snug mb-1.5">{s.title}</h4>
                    <p className="text-xs leading-relaxed line-clamp-3" style={{ color: 'var(--text-secondary)' }}>
                      {s.takeaway}
                    </p>
                  </button>
                ))}
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
};
