import {
  formatRelativeTime,
  type AIConfig,
  type AIUsageSummary,
  type KeywordRule,
  type MCPInfo,
  type RSSSource,
  type WebhookConfig,
} from '@briefly/domain';
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  Copy,
  Download,
  Filter,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Send,
  ShieldCheck,
  Stethoscope,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface ControlCenterProps {
  sources: RSSSource[];
  onRefreshAll: () => void;
  onOpenAddFeed: () => void;
  onEditSource: (source: RSSSource, autoDiagnose?: boolean) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type TabKey = 'sources' | 'rules' | 'ai' | 'webhook' | 'mcp';

export const ControlCenter: React.FC<ControlCenterProps> = ({
  sources,
  onRefreshAll,
  onOpenAddFeed,
  onEditSource,
  onNotify,
}) => {
  const [tab, setTab] = useState<TabKey>('sources');
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'healthy' | 'error' | 'paused'>('all');
  const [fetchingSourceId, setFetchingSourceId] = useState<number | null>(null);
  const [testingSourceId, setTestingSourceId] = useState<number | null>(null);
  const [rules, setRules] = useState<KeywordRule[]>([]);
  const [newRuleText, setNewRuleText] = useState('');
  const [newRuleMode, setNewRuleMode] = useState<'watch' | 'mute'>('watch');
  const [newRuleRegex, setNewRuleRegex] = useState(false);

  const [aiCfg, setAiCfg] = useState<AIConfig | null>(null);
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiUsage, setAiUsage] = useState<AIUsageSummary | null>(null);
  const [savingAi, setSavingAi] = useState(false);
  const [validatingAi, setValidatingAi] = useState(false);

  const [whCfg, setWhCfg] = useState<WebhookConfig | null>(null);
  const [savingWh, setSavingWh] = useState(false);
  const [mcpInfo, setMcpInfo] = useState<MCPInfo | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [runningPipeline, setRunningPipeline] = useState(false);
  const opmlFileRef = useRef<HTMLInputElement | null>(null);

  const loadRules = async () => {
    try {
      setRules(await brieflyApi.getRules());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadRules();
    brieflyApi.getAIConfig().then(setAiCfg).catch(() => {});
    brieflyApi.getAIUsage().then(setAiUsage).catch(() => {});
    brieflyApi.getWebhookConfig().then(setWhCfg).catch(() => {});
    brieflyApi.getMCPInfo().then(setMcpInfo).catch(() => {});
  }, []);

  const handleOpmlImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const xml = await file.text();
      const res = await brieflyApi.importOpml(xml);
      onRefreshAll();
      onNotify(res.message, 'success');
    } catch (err) {
      onNotify((err as Error).message || 'OPML 导入失败', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleOpmlExport = async () => {
    try {
      const xml = await brieflyApi.exportOpml();
      const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'briefly-subscriptions.opml';
      a.click();
      URL.revokeObjectURL(url);
      onNotify('已导出 OPML 2.0 订阅文件', 'success');
    } catch (err) {
      onNotify((err as Error).message || '导出失败', 'error');
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleText.trim()) return;
    try {
      await brieflyApi.createRule({
        keyword: newRuleText.trim(),
        mode: newRuleMode,
        is_regex: newRuleRegex,
        auto_mark_read: newRuleMode === 'mute',
      });
      setNewRuleText('');
      await brieflyApi.applyRules();
      await loadRules();
      onRefreshAll();
      onNotify(`已添加${newRuleMode === 'watch' ? '关注雷达' : '降噪屏蔽'}规则并即时生效`, 'success');
    } catch (err) {
      onNotify((err as Error).message || '添加规则失败', 'error');
    }
  };

  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiCfg) return;
    setSavingAi(true);
    try {
      const res = await brieflyApi.saveAISettings({
        api_key: aiApiKey.trim() || undefined,
        base_url: aiCfg.base_url || undefined,
        model: aiCfg.model,
        smart_model: aiCfg.smart_model,
        embedding_model: aiCfg.embedding_model,
        max_summary_length: aiCfg.max_summary_length,
        interest_profile: aiCfg.interest_profile,
        tts_voice: aiCfg.tts_voice,
        enabled: aiCfg.enabled,
      });
      setAiCfg(res.config);
      setAiApiKey('');
      onNotify('AI 分层路由与偏好设置已保存（Key 已加盐加密）', 'success');
    } catch (err) {
      onNotify((err as Error).message || '保存失败', 'error');
    } finally {
      setSavingAi(false);
    }
  };

  const handleValidateAI = async () => {
    setValidatingAi(true);
    try {
      const res = await brieflyApi.validateAIKey();
      onNotify(res.message, res.valid ? 'success' : 'error');
    } catch (err) {
      onNotify((err as Error).message || '验证失败', 'error');
    } finally {
      setValidatingAi(false);
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whCfg) return;
    setSavingWh(true);
    try {
      const updated = await brieflyApi.saveWebhookConfig(whCfg);
      setWhCfg(updated);
      onNotify('Webhook 推送配置与去重调度已保存', 'success');
    } catch (err) {
      onNotify((err as Error).message || '保存失败', 'error');
    } finally {
      setSavingWh(false);
    }
  };

  const handleRunPipeline = async () => {
    setRunningPipeline(true);
    try {
      await brieflyApi.runPipeline();
      onRefreshAll();
      brieflyApi.getAIUsage().then(setAiUsage).catch(() => {});
      onNotify('全链路流水线执行完成（抓取 + 规则 + 聚簇 + AI 摘要）', 'success');
    } catch (err) {
      onNotify((err as Error).message || '执行失败', 'error');
    } finally {
      setRunningPipeline(false);
    }
  };

  const errorSourceCount = useMemo(() => sources.filter((s) => s.fetch_error_count > 0).length, [sources]);
  const pausedSourceCount = useMemo(() => sources.filter((s) => !s.enabled).length, [sources]);

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return sources.filter((s) => {
      if (sourceFilter === 'error' && s.fetch_error_count <= 0) return false;
      if (sourceFilter === 'paused' && s.enabled) return false;
      if (sourceFilter === 'healthy' && (!s.enabled || s.fetch_error_count > 0)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q) ||
        (s.folder || '').toLowerCase().includes(q)
      );
    });
  }, [sources, sourceSearch, sourceFilter]);

  const tabs: Array<{ id: TabKey; label: string; icon: React.ReactNode }> = [
    {
      id: 'sources',
      label: errorSourceCount > 0 ? `订阅源管理 (${errorSourceCount} 异常)` : `订阅源管理 (${sources.length})`,
      icon: <Rss className="w-3.5 h-3.5" />,
    },
    { id: 'rules', label: '双模规则引擎', icon: <Filter className="w-3.5 h-3.5" /> },
    { id: 'ai', label: 'AI 分层与账本', icon: <Bot className="w-3.5 h-3.5" /> },
    { id: 'webhook', label: 'Webhook 去重推送', icon: <Bell className="w-3.5 h-3.5" /> },
    { id: 'mcp', label: 'MCP & 多端生态', icon: <Terminal className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7" style={{ backgroundColor: 'var(--bg)' }}>
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Top Banner */}
        <div
          className="p-6 rounded-3xl border flex flex-col md:flex-row md:items-center justify-between gap-4"
          style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--teal)' }}>
              Briefly v2.0 Control Center
            </span>
            <h1 className="font-editorial text-2xl font-bold mt-0.5">情报引擎控制中心</h1>
            <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              集中管理订阅源、OPML 导入导出、中英文双模规则、分层 AI 模型成本账本、增量去重推送与 MCP Server。
            </p>
          </div>
          <button
            onClick={handleRunPipeline}
            disabled={runningPipeline}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
          >
            {runningPipeline ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            <span>运行完整流水线</span>
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold border cursor-pointer transition-all"
              style={{
                backgroundColor: tab === t.id ? 'var(--text)' : 'var(--surface)',
                color: tab === t.id ? 'var(--surface)' : 'var(--text-secondary)',
                borderColor: tab === t.id ? 'var(--text)' : 'var(--border)',
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: Sources & OPML & Diagnostics */}
        {tab === 'sources' && (
          <div className="p-6 rounded-3xl border space-y-4" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-editorial text-lg font-bold">订阅源管理、修改与健康诊断</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  支持随时修改源名称、RSS 地址（含 rsshub://）、分组与抓取频率；遇到异常源可一键诊断排查或自动探测修复。
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <input ref={opmlFileRef} type="file" accept=".opml,.xml" onChange={handleOpmlImportFile} className="hidden" />
                <button
                  onClick={() => opmlFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>导入 OPML</span>
                </button>
                <button
                  onClick={handleOpmlExport}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs border cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出 OPML</span>
                </button>
                <button
                  onClick={onOpenAddFeed}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>发现并添加源</span>
                </button>
              </div>
            </div>

            {/* Search & Health Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={sourceSearch}
                  onChange={(e) => setSourceSearch(e.target.value)}
                  placeholder="搜索订阅源名称、URL 或分组…"
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {([
                  { id: 'all', label: `全部 (${sources.length})` },
                  { id: 'healthy', label: `正常 (${sources.length - errorSourceCount - pausedSourceCount})` },
                  { id: 'error', label: `存在异常 (${errorSourceCount})` },
                  { id: 'paused', label: `已暂停 (${pausedSourceCount})` },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSourceFilter(f.id)}
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer"
                    style={{
                      backgroundColor:
                        sourceFilter === f.id
                          ? f.id === 'error'
                            ? 'var(--danger)'
                            : 'var(--text)'
                          : 'var(--bg-elevated)',
                      color:
                        sourceFilter === f.id
                          ? '#fff'
                          : f.id === 'error' && errorSourceCount > 0
                            ? 'var(--danger)'
                            : 'var(--text-secondary)',
                      borderColor: sourceFilter === f.id ? 'transparent' : 'var(--border)',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredSources.length === 0 ? (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  当前筛选下没有匹配的订阅源。
                </div>
              ) : (
                filteredSources.map((src) => {
                  const hasError = src.fetch_error_count > 0;
                  return (
                    <div
                      key={src.id}
                      className="p-4 rounded-2xl border space-y-2.5"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: hasError ? 'rgba(185,28,28,0.4)' : 'var(--border)',
                      }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm truncate">{src.name}</span>
                            <span className="px-2 py-0.5 rounded-full text-[10px]" style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}>
                              {src.folder}
                            </span>
                            {hasError ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold"
                                style={{ backgroundColor: 'rgba(185,28,28,0.12)', color: 'var(--danger)' }}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                抓取异常 ×{src.fetch_error_count}
                              </span>
                            ) : (
                              <span
                                className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                                style={{
                                  backgroundColor: src.enabled ? 'var(--teal-soft)' : 'var(--surface-muted)',
                                  color: src.enabled ? 'var(--teal)' : 'var(--text-muted)',
                                }}
                              >
                                {src.enabled ? '运行中' : '已暂停'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] truncate mt-1 font-mono-code" style={{ color: 'var(--text-muted)' }}>
                            {src.url}
                          </p>
                          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            周期 {src.poll_interval_minutes}m · 上次抓取 {src.last_fetched ? formatRelativeTime(src.last_fetched) : '尚未抓取'} · 未读 {src.unread_count} 篇
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <button
                            onClick={() => onEditSource(src, hasError)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer"
                            style={{
                              backgroundColor: hasError ? 'var(--danger)' : 'var(--surface)',
                              borderColor: hasError ? 'var(--danger)' : 'var(--teal)',
                              color: hasError ? '#fff' : 'var(--teal)',
                            }}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{hasError ? '诊断修复' : '编辑设置'}</span>
                          </button>

                          <button
                            onClick={async () => {
                              setTestingSourceId(src.id);
                              try {
                                const r = await brieflyApi.testSource(src.id);
                                onRefreshAll();
                                onNotify(r.message, r.success ? 'success' : 'error');
                                if (!r.success) onEditSource(src, true);
                              } catch (err) {
                                onNotify((err as Error).message, 'error');
                              } finally {
                                setTestingSourceId(null);
                              }
                            }}
                            disabled={testingSourceId === src.id}
                            title="测试连接连通性"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs border cursor-pointer disabled:opacity-50"
                            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                          >
                            {testingSourceId === src.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Stethoscope className="w-3 h-3" />
                            )}
                            <span>测试</span>
                          </button>

                          <button
                            onClick={async () => {
                              setFetchingSourceId(src.id);
                              try {
                                const r = await brieflyApi.fetchSource(src.id);
                                onRefreshAll();
                                onNotify(r.message, 'success');
                              } catch (err) {
                                onRefreshAll();
                                onNotify((err as Error).message, 'error');
                              } finally {
                                setFetchingSourceId(null);
                              }
                            }}
                            disabled={fetchingSourceId === src.id}
                            title="立即抓取"
                            className="p-2 rounded-xl border cursor-pointer disabled:opacity-50"
                            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--teal)' }}
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${fetchingSourceId === src.id ? 'animate-spin' : ''}`} />
                          </button>

                          <button
                            onClick={async () => {
                              await brieflyApi.toggleSource(src.id);
                              onRefreshAll();
                            }}
                            className="px-2.5 py-1.5 rounded-xl text-xs border cursor-pointer"
                            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                          >
                            {src.enabled ? '暂停' : '启用'}
                          </button>

                          <button
                            onClick={async () => {
                              if (!confirm(`确认删除「${src.name}」及其所有未收藏文章？`)) return;
                              await brieflyApi.deleteSource(src.id);
                              onRefreshAll();
                              onNotify('已删除订阅源', 'success');
                            }}
                            title="删除订阅源"
                            className="p-2 rounded-xl border cursor-pointer"
                            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--danger)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {src.last_error && (
                        <div
                          className="px-3 py-2 rounded-xl text-[11px] flex items-center justify-between gap-2"
                          style={{ backgroundColor: 'rgba(185,28,28,0.07)', color: 'var(--danger)' }}
                        >
                          <span className="truncate">最近错误：{src.last_error}</span>
                          <button
                            type="button"
                            onClick={() => onEditSource(src, true)}
                            className="underline font-semibold shrink-0 cursor-pointer"
                          >
                            查看排查建议
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Dual-Mode Watch/Mute Rules */}
        {tab === 'rules' && (
          <div className="p-6 rounded-3xl border space-y-5" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
            <div>
              <h2 className="font-editorial text-lg font-bold">双模中英文智能规则引擎</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                已修复中文词边界匹配缺陷：同时精准支持中文子串、英文词界（如 AI 不误匹配 email）与正则表达式。
                <strong>「关注雷达」</strong>将高价值文章标入雷达流；<strong>「降噪屏蔽」</strong>自动隐藏水文/广告并标已读。
              </p>
            </div>

            <form onSubmit={handleAddRule} className="flex flex-wrap items-center gap-2.5">
              <select
                value={newRuleMode}
                onChange={(e) => setNewRuleMode(e.target.value as 'watch' | 'mute')}
                className="px-3 py-2.5 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                <option value="watch">🎯 关注雷达 (Watch)</option>
                <option value="mute">🔇 降噪屏蔽 (Mute)</option>
              </select>

              <input
                type="text"
                value={newRuleText}
                onChange={(e) => setNewRuleText(e.target.value)}
                placeholder="输入关键词，例如：人工智能 / Agent / DeepSeek / 推广加盟"
                className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />

              <label className="inline-flex items-center gap-1.5 text-xs px-2 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                <input type="checkbox" checked={newRuleRegex} onChange={(e) => setNewRuleRegex(e.target.checked)} />
                <span>正则</span>
              </label>

              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
              >
                添加并应用
              </button>
            </form>

            <div className="space-y-2">
              {rules.map((r) => (
                <div
                  key={r.id}
                  className="p-3.5 rounded-2xl border flex items-center justify-between gap-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                      style={{
                        backgroundColor: r.mode === 'mute' ? 'rgba(185,28,28,0.12)' : 'var(--teal-soft)',
                        color: r.mode === 'mute' ? 'var(--danger)' : 'var(--teal)',
                      }}
                    >
                      {r.mode === 'mute' ? '屏蔽 Mute' : '雷达 Watch'}
                    </span>
                    <span className="font-mono-code text-xs font-semibold">{r.keyword}</span>
                    {r.is_regex && <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>REGEX</span>}
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      命中 {r.match_count} 次
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        await brieflyApi.toggleRule(r.id);
                        await brieflyApi.applyRules();
                        loadRules();
                        onRefreshAll();
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs border cursor-pointer"
                      style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      {r.enabled ? '启用中' : '已禁用'}
                    </button>
                    <button
                      onClick={async () => {
                        await brieflyApi.deleteRule(r.id);
                        await brieflyApi.applyRules();
                        loadRules();
                        onRefreshAll();
                      }}
                      className="p-1.5 rounded-lg cursor-pointer"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: AI Tiered Models & Token Usage Ledger */}
        {tab === 'ai' && aiCfg && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form
              onSubmit={handleSaveAI}
              className="lg:col-span-2 p-6 rounded-3xl border space-y-4"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-editorial text-lg font-bold">分层模型路由 & 个人兴趣画像</h2>
                <span
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold"
                  style={{
                    backgroundColor: aiCfg.has_api_key ? 'var(--teal-soft)' : 'var(--accent-soft)',
                    color: aiCfg.has_api_key ? 'var(--teal)' : 'var(--accent)',
                  }}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {aiCfg.has_api_key ? 'API Key 已加密配置' : '待配置 API Key'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold mb-1">API Key（留空保持现有不变）</label>
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={aiCfg.has_api_key ? '••••••••（已加密存储）' : '输入 OpenAI / 智谱 / DeepSeek / 通义 Key'}
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">API Base URL</label>
                  <input
                    type="url"
                    value={aiCfg.base_url || ''}
                    onChange={(e) => setAiCfg({ ...aiCfg, base_url: e.target.value })}
                    placeholder="https://open.bigmodel.cn/api/paas/v4"
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">轻量高速模型（批量分诊 / 实时双语翻译 / TL;DR）</label>
                  <input
                    type="text"
                    value={aiCfg.model}
                    onChange={(e) => setAiCfg({ ...aiCfg, model: e.target.value })}
                    placeholder="glm-4-flash / deepseek-chat / gpt-4o-mini"
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">强推理模型（深度 AI 对话 / 全库 RAG / 每日晨报）</label>
                  <input
                    type="text"
                    value={aiCfg.smart_model}
                    onChange={(e) => setAiCfg({ ...aiCfg, smart_model: e.target.value })}
                    placeholder="glm-4-plus / gpt-4o / deepseek-reasoner"
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">播客语音主播 (Edge-TTS 免费神经语音)</label>
                  <select
                    value={aiCfg.tts_voice}
                    onChange={(e) => setAiCfg({ ...aiCfg, tts_voice: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  >
                    <option value="zh-CN-XiaoxiaoNeural">晓晓 (自然知性女声)</option>
                    <option value="zh-CN-YunxiNeural">云希 (沉稳播客男声)</option>
                    <option value="zh-CN-YunjianNeural">云健 (新闻主播男声)</option>
                    <option value="zh-CN-XiaoyiNeural">晓伊 (轻快叙事女声)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">目标摘要字数上限</label>
                  <input
                    type="number"
                    min={60}
                    max={500}
                    value={aiCfg.max_summary_length}
                    onChange={(e) => setAiCfg({ ...aiCfg, max_summary_length: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">个人情报兴趣画像（直接驱动 AI 价值打分 1–10 分）</label>
                <textarea
                  rows={3}
                  value={aiCfg.interest_profile}
                  onChange={(e) => setAiCfg({ ...aiCfg, interest_profile: e.target.value })}
                  placeholder="例如：重点关注 AI Agent 架构、硬核系统工程、独立产品增长与量化研究；降低营销软文、标题党与公关通稿的评分。"
                  className="w-full px-3.5 py-2.5 rounded-xl text-xs border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiCfg.enabled}
                    onChange={(e) => setAiCfg({ ...aiCfg, enabled: e.target.checked })}
                  />
                  <span>启用 AI 情报引擎</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleValidateAI}
                    disabled={validatingAi}
                    className="px-3.5 py-2 rounded-xl text-xs border cursor-pointer"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                  >
                    {validatingAi ? '验证中…' : '测试连通性'}
                  </button>
                  <button
                    type="submit"
                    disabled={savingAi}
                    className="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                  >
                    {savingAi ? '保存中…' : '保存 AI 配置'}
                  </button>
                </div>
              </div>
            </form>

            {/* Token Cost Ledger */}
            <div className="p-6 rounded-3xl border space-y-4" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              <h3 className="font-editorial text-lg font-bold">Token 消耗与成本账本</h3>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                同内容哈希自动复用缓存，避免多端/重复文章产生冗余费用。
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>累计调用</div>
                  <div className="text-xl font-bold mt-1">{aiUsage?.calls ?? 0}</div>
                </div>
                <div className="p-3.5 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>预估成本 (USD)</div>
                  <div className="text-xl font-bold mt-1" style={{ color: 'var(--teal)' }}>
                    ${(aiUsage?.estimated_cost_usd ?? 0).toFixed(4)}
                  </div>
                </div>
                <div className="col-span-2 p-3.5 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>总计 Tokens</div>
                  <div className="text-lg font-bold mt-1 font-mono-code">
                    {(aiUsage?.total_tokens ?? 0).toLocaleString()}
                  </div>
                  <div className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    Prompt {(aiUsage?.prompt_tokens ?? 0).toLocaleString()} / Completion {(aiUsage?.completion_tokens ?? 0).toLocaleString()}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Webhook */}
        {tab === 'webhook' && whCfg && (
          <form
            onSubmit={handleSaveWebhook}
            className="p-6 rounded-3xl border space-y-4 max-w-2xl"
            style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <div>
              <h2 className="font-editorial text-lg font-bold">去重多渠道 Webhook 推送</h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                所有推送通过 DeliveryLog 自动去重，支持飞书交互卡片、企业微信、钉钉与 Telegram，并支持每日定时晨报卡片推送。
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1">平台格式</label>
                <select
                  value={whCfg.platform}
                  onChange={(e) => setWhCfg({ ...whCfg, platform: e.target.value as WebhookConfig['platform'] })}
                  className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  <option value="feishu-card">飞书（交互卡片版）</option>
                  <option value="feishu">飞书（简洁文本版）</option>
                  <option value="wecom">企业微信机器人</option>
                  <option value="dingtalk">钉钉机器人</option>
                  <option value="telegram">Telegram Bot</option>
                  <option value="generic">通用 Markdown</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">定时推送频率</label>
                <div className="flex gap-2">
                  <select
                    value={whCfg.schedule_frequency}
                    onChange={(e) => setWhCfg({ ...whCfg, schedule_frequency: e.target.value as WebhookConfig['schedule_frequency'] })}
                    className="flex-1 px-3 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  >
                    <option value="daily">每天</option>
                    <option value="hourly">每小时</option>
                    <option value="weekly">每周</option>
                    <option value="monthly">每月</option>
                  </select>
                  <input
                    type="time"
                    value={whCfg.schedule_time}
                    onChange={(e) => setWhCfg({ ...whCfg, schedule_time: e.target.value })}
                    className="px-2.5 py-2 rounded-xl text-xs border outline-none"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Webhook URL</label>
              <input
                type="url"
                value={whCfg.url || ''}
                onChange={(e) => setWhCfg({ ...whCfg, url: e.target.value })}
                placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                className="w-full px-3.5 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={whCfg.enabled} onChange={(e) => setWhCfg({ ...whCfg, enabled: e.target.checked })} />
                <span>启用 Webhook</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={whCfg.schedule_enabled} onChange={(e) => setWhCfg({ ...whCfg, schedule_enabled: e.target.checked })} />
                <span>开启定时推送</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={whCfg.push_briefing} onChange={(e) => setWhCfg({ ...whCfg, push_briefing: e.target.checked })} />
                <span>推送 AI 晨报</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={whCfg.push_favorites} onChange={(e) => setWhCfg({ ...whCfg, push_favorites: e.target.checked })} />
                <span>推送新收藏</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={whCfg.push_filtered} onChange={(e) => setWhCfg({ ...whCfg, push_filtered: e.target.checked })} />
                <span>推送雷达命中</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="submit"
                disabled={savingWh}
                className="px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
              >
                {savingWh ? '保存中…' : '保存配置'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const r = await brieflyApi.testWebhook(whCfg.url, whCfg.platform);
                  onNotify(r.message, r.success ? 'success' : 'error');
                }}
                className="px-3.5 py-2 rounded-xl text-xs border cursor-pointer"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                发送测试消息
              </button>
              <button
                type="button"
                onClick={async () => {
                  const r = await brieflyApi.pushWebhook();
                  onNotify(r.message, r.success ? 'success' : 'error');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs border cursor-pointer"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--teal)' }}
              >
                <Send className="w-3.5 h-3.5" />
                <span>立即去重推送</span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 5: Native MCP Server & Multi-Platform Architecture */}
        {tab === 'mcp' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-6 rounded-3xl border space-y-4" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between">
                <h2 className="font-editorial text-lg font-bold">原生 MCP Server 接入</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold" style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}>
                  JSON-RPC 2.0 Ready
                </span>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                将 Briefly 直接挂载为 Claude Desktop、Cursor、Antigravity 或 OpenClaw 的外部工具，让你的 AI 助手实时检索你的订阅情报、热点聚簇、每日晨报与个人划线笔记。
              </p>

              {mcpInfo && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {mcpInfo.tools.map((t) => (
                      <span
                        key={t}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-mono-code"
                        style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--teal)' }}
                      >
                        {t}
                      </span>
                    ))}
                  </div>

                  <div className="relative">
                    <pre
                      className="p-4 rounded-2xl text-[11px] overflow-x-auto font-mono-code"
                      style={{ backgroundColor: '#1d1916', color: '#f3e9dc' }}
                    >
                      {JSON.stringify(mcpInfo.client_config_example, null, 2)}
                    </pre>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(JSON.stringify(mcpInfo.client_config_example, null, 2));
                        setCopiedMcp(true);
                        setTimeout(() => setCopiedMcp(false), 2000);
                      }}
                      className="absolute top-3 right-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] cursor-pointer"
                      style={{ backgroundColor: 'rgba(255,255,255,0.12)', color: '#fff' }}
                    >
                      {copiedMcp ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedMcp ? '已复制' : '复制配置'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="p-6 rounded-3xl border space-y-4" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
              <h2 className="font-editorial text-lg font-bold">微信小程序 & 移动 App 跨端底座就绪度</h2>
              <ul className="space-y-3 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                <li className="p-3 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <strong style={{ color: 'var(--teal)' }}>1. 共享 TypeScript 内核 (<code className="font-mono-code">packages/*</code>)</strong>
                  <p className="mt-1" style={{ color: 'var(--text-muted)' }}>
                    <code className="font-mono-code">@briefly/domain</code>、<code className="font-mono-code">@briefly/design-tokens</code> 与 <code className="font-mono-code">@briefly/api-client</code> 零 DOM 依赖，已内置微信小程序 <code className="font-mono-code">WeChatMiniAppTransport</code> 流式适配器。
                  </p>
                </li>
                <li className="p-3 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <strong style={{ color: 'var(--teal)' }}>2. 微信登录 & 跨端离线增量同步</strong>
                  <p className="mt-1" style={{ color: 'var(--text-muted)' }}>
                    后端已就绪 <code className="font-mono-code">/api/v2/auth/wechat-login</code>（支持 UnionID 打通小程序与 App）与 <code className="font-mono-code">/api/v2/auth/sync</code> 离线游标同步接口。
                  </p>
                </li>
                <li className="p-3 rounded-2xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}>
                  <strong style={{ color: 'var(--teal)' }}>3. 站内全文抽取 + 防盗链签名图片代理</strong>
                  <p className="mt-1" style={{ color: 'var(--text-muted)' }}>
                    所有外链图片经由 <code className="font-mono-code">/api/v2/media/proxy</code> 统一域名输出，配合 Trafilatura 全文抽取与 MP3 播客流，完美规避微信小程序外链与合法域名白名单限制。
                  </p>
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
