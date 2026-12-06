import {
  formatRelativeTime,
  type DiscoveredFeed,
  type RSSSource,
  type SourceDiagnoseResult,
} from '@briefly/domain';
import {
  AlertTriangle,
  CheckCircle2,
  Folder,
  Loader2,
  Radar,
  RefreshCw,
  Save,
  Settings2,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface EditSourceModalProps {
  source: RSSSource | null;
  allFolders: string[];
  autoDiagnose?: boolean;
  onClose: () => void;
  onUpdated: () => void;
  onDeleted: (deletedId: number) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const POLL_OPTIONS = [
  { value: 15, label: '每 15 分钟（高频快讯）' },
  { value: 30, label: '每 30 分钟（推荐默认）' },
  { value: 60, label: '每 1 小时' },
  { value: 180, label: '每 3 小时' },
  { value: 360, label: '每 6 小时（周更博客）' },
  { value: 720, label: '每 12 小时' },
  { value: 1440, label: '每天 1 次' },
];

export const EditSourceModal: React.FC<EditSourceModalProps> = ({
  source,
  allFolders,
  autoDiagnose = false,
  onClose,
  onUpdated,
  onDeleted,
  onNotify,
}) => {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [folder, setFolder] = useState('默认订阅');
  const [description, setDescription] = useState('');
  const [pollInterval, setPollInterval] = useState(30);
  const [enabled, setEnabled] = useState(true);
  const [autoExtract, setAutoExtract] = useState(true);

  const [saving, setSaving] = useState(false);
  const [savingAndFetching, setSavingAndFetching] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagResult, setDiagResult] = useState<SourceDiagnoseResult | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discoveredFeeds, setDiscoveredFeeds] = useState<DiscoveredFeed[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!source) return;
    setName(source.name);
    setUrl(source.url);
    setFolder(source.folder || '默认订阅');
    setDescription(source.description || '');
    setPollInterval(source.poll_interval_minutes || 30);
    setEnabled(source.enabled);
    setAutoExtract(source.auto_extract_fulltext ?? true);
    setDiagResult(null);
    setDiscoveredFeeds([]);
    setConfirmDelete(false);
  }, [source?.id]);

  useEffect(() => {
    if (source && autoDiagnose) {
      runDiagnose(source.url, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.id, autoDiagnose]);

  if (!source) return null;

  const runDiagnose = async (targetUrl?: string, useSavedEndpoint = false) => {
    const checkUrl = (targetUrl ?? url).trim();
    if (!checkUrl) return;
    setDiagnosing(true);
    setDiagResult(null);
    try {
      const res =
        useSavedEndpoint || checkUrl === source.url
          ? await brieflyApi.testSource(source.id)
          : await brieflyApi.diagnoseFeedUrl(checkUrl);
      setDiagResult(res);
      if (res.success) {
        onUpdated();
      }
    } catch (err) {
      setDiagResult({
        success: false,
        entry_count: 0,
        message: (err as Error).message || '诊断请求失败',
        suggestions: ['请检查网络连接或确认订阅地址格式是否正确'],
      });
    } finally {
      setDiagnosing(false);
    }
  };

  const handleDiscoverFix = async () => {
    if (!url.trim()) return;
    setDiscovering(true);
    setDiscoveredFeeds([]);
    try {
      const res = await brieflyApi.discoverFeeds(url.trim());
      if (res.success && res.feeds.length > 0) {
        setDiscoveredFeeds(res.feeds);
        onNotify(`自动探测到 ${res.feeds.length} 个有效订阅地址，点击下方即可一键替换`, 'success');
      } else {
        onNotify(res.message || '未探测到其他 Feed 地址，建议检查域名或改用 rsshub:// 路由', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message || '自动探测失败', 'error');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSave = async (fetchAfter: boolean) => {
    if (!name.trim() || !url.trim()) {
      onNotify('订阅源名称和地址不能为空', 'error');
      return;
    }
    if (fetchAfter) setSavingAndFetching(true);
    else setSaving(true);

    try {
      await brieflyApi.updateSource(source.id, {
        name: name.trim(),
        url: url.trim(),
        folder: folder.trim() || '默认订阅',
        description: description.trim(),
        poll_interval_minutes: pollInterval,
        enabled,
        auto_extract_fulltext: autoExtract,
        reset_errors: true,
      });

      if (fetchAfter) {
        try {
          const r = await brieflyApi.fetchSource(source.id);
          onUpdated();
          onNotify(`配置已保存 · ${r.message}`, 'success');
          onClose();
        } catch (fetchErr) {
          onUpdated();
          onNotify(`配置已保存，但抓取失败：${(fetchErr as Error).message}`, 'error');
          await runDiagnose(url.trim(), true);
        }
      } else {
        onUpdated();
        onNotify(`已保存「${name.trim()}」的配置`, 'success');
        onClose();
      }
    } catch (err) {
      onNotify((err as Error).message || '保存订阅源失败', 'error');
    } finally {
      setSaving(false);
      setSavingAndFetching(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await brieflyApi.deleteSource(source.id);
      onDeleted(source.id);
      onNotify(`已删除订阅源「${source.name}」`, 'success');
      onClose();
    } catch (err) {
      onNotify((err as Error).message || '删除失败', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const candidateFeeds = [
    ...(diagResult?.candidate_feeds ?? []),
    ...discoveredFeeds.filter((d) => !(diagResult?.candidate_feeds ?? []).some((c) => c.url === d.url)),
  ];

  const folderChips = Array.from(new Set(['AI & 科技', '工程技术', '商业科技', '数字效率', '默认订阅', ...allFolders])).slice(0, 8);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 12, 9, 0.58)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-6 py-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: source.fetch_error_count > 0 ? 'rgba(185,28,28,0.12)' : 'var(--teal-soft)',
                color: source.fetch_error_count > 0 ? 'var(--danger)' : 'var(--teal)',
              }}
            >
              <Settings2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-editorial text-lg font-bold truncate">编辑订阅源 & 故障诊断</h2>
                {source.fetch_error_count > 0 && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                    style={{ backgroundColor: 'rgba(185,28,28,0.14)', color: 'var(--danger)' }}
                  >
                    异常 ×{source.fetch_error_count}
                  </span>
                )}
              </div>
              <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                上次抓取：{source.last_fetched ? formatRelativeTime(source.last_fetched) : '尚未抓取'} · ID #{source.id}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* Existing Error Alert */}
          {(source.fetch_error_count > 0 || source.last_error) && !diagResult?.success && (
            <div
              className="p-3.5 rounded-2xl border space-y-2"
              style={{ backgroundColor: 'rgba(185, 28, 28, 0.06)', borderColor: 'rgba(185, 28, 28, 0.35)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 text-xs">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
                  <div>
                    <div className="font-bold" style={{ color: 'var(--danger)' }}>
                      最近抓取出现异常（连续失败 {source.fetch_error_count} 次）
                    </div>
                    <p className="mt-0.5 break-all leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      {source.last_error || '连接或解析失败，点击右侧诊断按钮查看具体原因与修复建议。'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => runDiagnose()}
                  disabled={diagnosing}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--danger)', color: '#fff' }}
                >
                  {diagnosing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Stethoscope className="w-3 h-3" />}
                  <span>诊断排查</span>
                </button>
              </div>
            </div>
          )}

          {/* Live Diagnostic Result Card */}
          {diagResult && (
            <div
              className="p-4 rounded-2xl border space-y-2.5 text-xs"
              style={{
                backgroundColor: diagResult.success ? 'var(--teal-soft)' : 'var(--accent-soft)',
                borderColor: diagResult.success ? 'var(--teal)' : 'var(--accent)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className="font-bold flex items-center gap-1.5"
                  style={{ color: diagResult.success ? 'var(--teal)' : 'var(--accent)' }}
                >
                  {diagResult.success ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{diagResult.message}</span>
                </div>
                {diagResult.latency_ms !== undefined && diagResult.latency_ms > 0 && (
                  <span className="font-mono-code text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {diagResult.latency_ms}ms
                  </span>
                )}
              </div>

              {diagResult.success && diagResult.title && (
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  源标题：<strong>{diagResult.title}</strong> · 可读取 <strong>{diagResult.entry_count}</strong> 篇近期文章
                </div>
              )}

              {!diagResult.success && diagResult.suggestions && diagResult.suggestions.length > 0 && (
                <ul className="space-y-1 pl-4 list-disc text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {diagResult.suggestions.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Auto-discovered Candidate Feeds for 1-click Repair */}
          {candidateFeeds.length > 0 && (
            <div
              className="p-3.5 rounded-2xl border space-y-2"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--teal)' }}
            >
              <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: 'var(--teal)' }}>
                <Radar className="w-3.5 h-3.5" />
                <span>探测到可用 RSS 地址，点击一键替换修复：</span>
              </div>
              {candidateFeeds.map((cand) => (
                <div
                  key={cand.url}
                  className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{cand.title}</div>
                    <div className="text-[11px] font-mono-code truncate" style={{ color: 'var(--text-muted)' }}>
                      {cand.url} ({cand.entry_count} 篇)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUrl(cand.url);
                      if (cand.title && (!name.trim() || name === source.url)) {
                        setName(cand.title);
                      }
                      onNotify('已填入候选订阅地址，点击「保存并立即抓取」即可修复', 'success');
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer"
                    style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
                  >
                    替换此地址
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Edit Form */}
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">订阅源名称</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：少数派"
                  className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">自动抓取频率</label>
                <select
                  value={pollInterval}
                  onChange={(e) => setPollInterval(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  {POLL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                RSS / Atom / JSON Feed 地址（支持 <code className="font-mono-code">rsshub://</code> 协议）
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/feed 或 rsshub://..."
                  className="flex-1 px-3 py-2 rounded-xl text-xs font-mono-code border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
                <button
                  type="button"
                  onClick={handleDiscoverFix}
                  disabled={discovering}
                  title="从当前域名自动重新探测有效的 RSS 地址"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium border cursor-pointer shrink-0 disabled:opacity-50"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--teal)' }}
                >
                  {discovering ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
                  <span>自动探测修正</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 flex items-center gap-1">
                <Folder className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
                <span>归属分组</span>
              </label>
              <input
                type="text"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="输入新分组名或点击下方已有分组"
                className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {folderChips.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFolder(f)}
                    className="px-2.5 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors"
                    style={{
                      backgroundColor: folder === f ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                      borderColor: folder === f ? 'var(--accent)' : 'var(--border)',
                      color: folder === f ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">备注说明（可选）</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="例如：主要追踪 AI 工程与系统架构深度文章"
                className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-1 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>启用定时自动抓取</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={autoExtract} onChange={(e) => setAutoExtract(e.target.checked)} />
                <span>摘要源自动补全站内全文</span>
              </label>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div
          className="px-6 py-3.5 border-t flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {/* Safe 2-step Delete */}
          <div className="flex items-center gap-1.5">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border cursor-pointer"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--danger)' }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>删除源</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--danger)', color: '#fff' }}
                >
                  {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>确认删除？</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1.5 rounded-xl text-xs border cursor-pointer"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  取消
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => runDiagnose()}
              disabled={diagnosing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Stethoscope className="w-3.5 h-3.5" />}
              <span>诊断测试</span>
            </button>

            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={saving || savingAndFetching}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--accent)', color: 'var(--accent)' }}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>保存修改</span>
            </button>

            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving || savingAndFetching}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
            >
              {savingAndFetching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>保存并立即抓取</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
