import { formatRelativeTime, type Article, type BilingualBlock, type Highlight } from '@briefly/domain';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileDown,
  Highlighter,
  Languages,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Plus,
  Send,
  Sparkles,
  Star,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface ReaderPrefs {
  fontSize: number;
  fontFamily: 'serif' | 'sans';
  maxWidth: 680 | 760 | 920;
}

const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 16.5,
  fontFamily: 'sans',
  maxWidth: 760,
};

interface ReaderPaneProps {
  article: Article | null;
  prevArticle: Article | null;
  nextArticle: Article | null;
  highlights: Highlight[];
  isLoadingDetail: boolean;
  zenMode: boolean;
  isCompactViewport?: boolean;
  onBackToList?: () => void;
  onToggleZen: () => void;
  onNavigateArticle: (article: Article) => void;
  onToggleFavorite: (article: Article) => void;
  onToggleRead: (article: Article) => void;
  onArticleUpdated: (updated: Article) => void;
  onHighlightCreated: () => void;
  onDeleteHighlight: (id: number) => void;
  onOpenCopilot: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  bilingualTriggerCount: number;
}

export const ReaderPane: React.FC<ReaderPaneProps> = ({
  article,
  prevArticle,
  nextArticle,
  highlights,
  isLoadingDetail,
  zenMode,
  isCompactViewport = false,
  onBackToList,
  onToggleZen,
  onNavigateArticle,
  onToggleFavorite,
  onToggleRead,
  onArticleUpdated,
  onHighlightCreated,
  onDeleteHighlight,
  onOpenCopilot,
  onNotify,
  bilingualTriggerCount,
}) => {
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => {
    try {
      const saved = localStorage.getItem('briefly_reader_prefs');
      return saved ? { ...DEFAULT_PREFS, ...JSON.parse(saved) } : DEFAULT_PREFS;
    } catch {
      return DEFAULT_PREFS;
    }
  });
  const [showTypoMenu, setShowTypoMenu] = useState(false);
  const [readProgress, setReadProgress] = useState(0);

  const [extracting, setExtracting] = useState(false);
  const [extractWarning, setExtractWarning] = useState<string | null>(null);
  const [streamingSummary, setStreamingSummary] = useState(false);
  const [streamedSummaryText, setStreamedSummaryText] = useState('');
  const [bilingualMode, setBilingualMode] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [bilingualBlocks, setBilingualBlocks] = useState<BilingualBlock[]>([]);
  const [pushing, setPushing] = useState(false);

  // Floating bottom selection highlight composer
  const [selectionQuote, setSelectionQuote] = useState('');
  const [highlightNote, setHighlightNote] = useState('');
  const [highlightColor, setHighlightColor] = useState<'amber' | 'teal' | 'rose' | 'sky'>('amber');
  const [showHighlightBar, setShowHighlightBar] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('briefly_reader_prefs', JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [prefs]);

  useEffect(() => {
    abortRef.current?.abort();
    setStreamedSummaryText('');
    setStreamingSummary(false);
    setTranslating(false);
    setBilingualMode(false);
    setBilingualBlocks(article?.bilingual_blocks ?? []);
    setShowHighlightBar(false);
    setSelectionQuote('');
    setHighlightNote('');
    setExtractWarning(null);
    setReadProgress(0);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [article?.id]);

  useEffect(() => {
    if (bilingualTriggerCount > 0 && article) {
      handleToggleBilingual();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bilingualTriggerCount]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 20) {
      setReadProgress(100);
      return;
    }
    setReadProgress(Math.min(100, Math.max(0, Math.round((el.scrollTop / maxScroll) * 100))));
  };

  if (!article) {
    return (
      <div
        className="flex-1 h-full flex flex-col items-center justify-center p-10 text-center min-w-0"
        style={{ backgroundColor: 'var(--surface)' }}
      >
        <div
          className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <BookOpen className="w-7 h-7" />
        </div>
        <h2 className="font-editorial text-2xl font-bold mb-2">选择一篇文章，进入沉浸阅读</h2>
        <p className="text-sm max-w-md leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          拖动分栏边线可自由调整栏宽，按{' '}
          <kbd className="px-1.5 py-0.5 rounded font-mono-code text-xs" style={{ backgroundColor: 'var(--surface-muted)' }}>
            J / K
          </kbd>{' '}
          极速切文、按{' '}
          <kbd className="px-1.5 py-0.5 rounded font-mono-code text-xs" style={{ backgroundColor: 'var(--surface-muted)' }}>
            F
          </kbd>{' '}
          进入无干扰专注全屏阅读。
        </p>
      </div>
    );
  }

  const handleExtractFulltext = async () => {
    setExtracting(true);
    setExtractWarning(null);
    try {
      const updated = await brieflyApi.extractFulltext(article.id);
      onArticleUpdated(updated);
      onNotify('已完成正文全文抓取与安全净化', 'success');
    } catch (err) {
      const msg = (err as Error).message || '全文抓取失败';
      setExtractWarning(msg);
      onNotify('目标站点限制自动抓取，已为你保留原 RSS 内容', 'info');
    } finally {
      setExtracting(false);
    }
  };

  const handleStreamSummary = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreamingSummary(true);
    setStreamedSummaryText('');

    try {
      await brieflyApi.streamSummary(
        article.id,
        (frame) => {
          if (frame.event === 'delta') {
            const payload = frame.data as { text?: string };
            if (payload.text) {
              setStreamedSummaryText((prev) => prev + payload.text);
            }
          } else if (frame.event === 'done') {
            const payload = frame.data as { summary?: string };
            if (payload.summary) {
              onArticleUpdated({ ...article, has_summary: true, summary: payload.summary });
            }
          } else if (frame.event === 'error') {
            const payload = frame.data as { message?: string };
            onNotify(payload.message || '流式摘要失败', 'error');
          }
        },
        ctrl.signal,
      );
      if (!article.key_points?.length) {
        try {
          const refreshed = await brieflyApi.getArticle(article.id);
          onArticleUpdated(refreshed);
        } catch {
          // ignore
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onNotify((err as Error).message || '摘要生成失败', 'error');
      }
    } finally {
      setStreamingSummary(false);
    }
  };

  const handleToggleBilingual = async () => {
    if (bilingualMode) {
      setBilingualMode(false);
      return;
    }
    setBilingualMode(true);
    if (bilingualBlocks.length > 0) return;

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setTranslating(true);
    const collected: BilingualBlock[] = [];

    try {
      await brieflyApi.streamBilingual(
        article.id,
        'zh-CN',
        (frame) => {
          if (frame.event === 'block') {
            const blk = frame.data as { original: string; translated: string };
            collected.push({ original: blk.original, translated: blk.translated });
            setBilingualBlocks([...collected]);
          } else if (frame.event === 'error') {
            const payload = frame.data as { message?: string };
            onNotify(payload.message || '双语翻译失败', 'error');
            setBilingualMode(false);
          }
        },
        ctrl.signal,
      );
      if (collected.length > 0) {
        onArticleUpdated({ ...article, bilingual_blocks: collected });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onNotify((err as Error).message || '双语翻译失败', 'error');
      }
    } finally {
      setTranslating(false);
    }
  };

  const handlePushArticle = async () => {
    setPushing(true);
    try {
      const res = await brieflyApi.sendArticleToWebhook(article.id);
      onNotify(res.message || '已推送到 Webhook', res.success ? 'success' : 'error');
    } catch (err) {
      onNotify((err as Error).message || '推送失败', 'error');
    } finally {
      setPushing(false);
    }
  };

  const handleMouseUpInProse = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() || '';
    if (text.length >= 6) {
      setSelectionQuote(text.slice(0, 1000));
      setShowHighlightBar(true);
    }
  };

  const handleSaveHighlight = async () => {
    if (!selectionQuote.trim()) return;
    try {
      await brieflyApi.createHighlight({
        article_id: article.id,
        quote: selectionQuote.trim(),
        note: highlightNote.trim() || undefined,
        color: highlightColor,
      });
      setShowHighlightBar(false);
      setSelectionQuote('');
      setHighlightNote('');
      window.getSelection()?.removeAllRanges();
      onHighlightCreated();
      onNotify('划线批注已保存到个人知识库', 'success');
    } catch (err) {
      onNotify((err as Error).message || '保存批注失败', 'error');
    }
  };

  const activeSummary = streamingSummary ? streamedSummaryText : article.summary || streamedSummaryText;

  return (
    <section
      className="relative flex-1 h-full flex flex-col min-w-0 overflow-hidden"
      style={{ backgroundColor: 'var(--surface)' }}
    >
      {/* Top Sticky Reader Toolbar */}
      <header
        className="px-4 md:px-5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {isCompactViewport && onBackToList && (
            <button
              onClick={onBackToList}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border cursor-pointer"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回列表</span>
            </button>
          )}

          <button
            onClick={handleExtractFulltext}
            disabled={extracting}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: article.fulltext_extracted ? 'var(--teal-soft)' : 'var(--bg-elevated)',
              borderColor: article.fulltext_extracted ? 'var(--teal)' : 'var(--border)',
              color: article.fulltext_extracted ? 'var(--teal)' : 'var(--text-secondary)',
            }}
          >
            {extracting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
            <span>{article.fulltext_extracted ? '已提全文' : '抽全文'}</span>
          </button>

          <button
            onClick={handleStreamSummary}
            disabled={streamingSummary}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
          >
            {streamingSummary ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{activeSummary ? '重算摘要' : 'AI 摘要'}</span>
          </button>

          <button
            onClick={handleToggleBilingual}
            disabled={translating}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer"
            style={{
              backgroundColor: bilingualMode ? 'var(--teal)' : 'var(--bg-elevated)',
              borderColor: bilingualMode ? 'var(--teal)' : 'var(--border)',
              color: bilingualMode ? '#fff' : 'var(--text-secondary)',
            }}
          >
            {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
            <span>{bilingualMode ? '退出双语' : '双语对照'}</span>
          </button>

          <button
            onClick={onOpenCopilot}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            <span>AI 对话</span>
          </button>
        </div>

        <div className="relative flex items-center gap-1 shrink-0">
          {/* Typography Settings Popover Button */}
          <button
            onClick={() => setShowTypoMenu((v) => !v)}
            title="排版设置（字体 / 字号 / 版宽）"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: showTypoMenu ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              borderColor: showTypoMenu ? 'var(--accent)' : 'var(--border)',
              color: showTypoMenu ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Type className="w-3.5 h-3.5" />
            <span>Aa</span>
          </button>

          {showTypoMenu && (
            <div
              className="absolute right-0 top-11 z-40 w-64 p-4 rounded-2xl border shadow-xl space-y-3.5"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">字号 ({prefs.fontSize}px)</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.max(14, p.fontSize - 1) }))}
                    className="p-1.5 rounded-lg border cursor-pointer"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.min(22, p.fontSize + 1) }))}
                    className="p-1.5 rounded-lg border cursor-pointer"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold">正文字体</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: 'sans', label: '现代无衬线' },
                    { id: 'serif', label: '纸媒衬线体' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setPrefs((p) => ({ ...p, fontFamily: f.id }))}
                      className="py-1.5 rounded-lg text-xs border cursor-pointer"
                      style={{
                        backgroundColor: prefs.fontFamily === f.id ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                        borderColor: prefs.fontFamily === f.id ? 'var(--accent)' : 'var(--border)',
                        color: prefs.fontFamily === f.id ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold">阅读版宽</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { w: 680, label: '紧凑' },
                    { w: 760, label: '舒适' },
                    { w: 920, label: '宽幅' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.w}
                      onClick={() => setPrefs((p) => ({ ...p, maxWidth: opt.w }))}
                      className="py-1.5 rounded-lg text-xs border cursor-pointer"
                      style={{
                        backgroundColor: prefs.maxWidth === opt.w ? 'var(--teal-soft)' : 'var(--bg-elevated)',
                        borderColor: prefs.maxWidth === opt.w ? 'var(--teal)' : 'var(--border)',
                        color: prefs.maxWidth === opt.w ? 'var(--teal)' : 'var(--text-secondary)',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <button
            onClick={onToggleZen}
            title={zenMode ? '退出专注阅读 (快捷键 F)' : '专注全屏阅读 (快捷键 F)'}
            className="p-2 rounded-lg border cursor-pointer"
            style={{
              backgroundColor: zenMode ? 'var(--teal-soft)' : 'var(--bg-elevated)',
              borderColor: zenMode ? 'var(--teal)' : 'var(--border)',
              color: zenMode ? 'var(--teal)' : 'var(--text-secondary)',
            }}
          >
            {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={() => onToggleRead(article)}
            title={article.is_read ? '标为未读 (M)' : '标为已读 (M)'}
            className="p-2 rounded-lg border cursor-pointer"
            style={{
              backgroundColor: article.is_read ? 'var(--teal-soft)' : 'var(--bg-elevated)',
              borderColor: 'var(--border)',
              color: article.is_read ? 'var(--teal)' : 'var(--text-secondary)',
            }}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onToggleFavorite(article)}
            title={article.is_favorite ? '取消收藏 (S)' : '永久收藏 (S)'}
            className="p-2 rounded-lg border cursor-pointer"
            style={{
              backgroundColor: article.is_favorite ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              borderColor: 'var(--border)',
              color: article.is_favorite ? '#d97706' : 'var(--text-secondary)',
            }}
          >
            <Star className="w-3.5 h-3.5" fill={article.is_favorite ? 'currentColor' : 'none'} />
          </button>

          <button
            onClick={handlePushArticle}
            disabled={pushing}
            title="推送本篇到 Webhook"
            className="p-2 rounded-lg border cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
          >
            <Send className="w-3.5 h-3.5" />
          </button>

          {article.link && (
            <a
              href={article.link}
              target="_blank"
              rel="noopener noreferrer"
              title="在浏览器中打开原文"
              className="p-2 rounded-lg border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </header>

      {/* Ultra-thin Reading Progress Bar */}
      <div className="h-[2px] w-full shrink-0" style={{ backgroundColor: 'var(--surface-muted)' }}>
        <div
          className="h-full transition-all duration-150"
          style={{
            width: `${readProgress}%`,
            background: 'linear-gradient(90deg, var(--teal), var(--accent))',
          }}
        />
      </div>

      {/* Scrollable Reading Canvas */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        onClick={() => showTypoMenu && setShowTypoMenu(false)}
        className="flex-1 overflow-y-auto px-6 md:px-10 py-8"
      >
        <div style={{ maxWidth: `${prefs.maxWidth}px` }} className="mx-auto pb-16">
          {/* Article Editorial Header */}
          <div className="mb-6">
            <div className="flex flex-wrap items-center gap-2 text-xs mb-3" style={{ color: 'var(--text-muted)' }}>
              <span
                className="px-2 py-0.5 rounded-full font-semibold"
                style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}
              >
                {article.source_name || `源 #${article.source_id}`}
              </span>
              {article.author && <span>作者：{article.author}</span>}
              <span>·</span>
              <span>{formatRelativeTime(article.published_at)}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                约 {article.reading_time_minutes} 分钟阅读
              </span>
              {article.ai_score !== null && article.ai_score !== undefined && (
                <span
                  className="px-2 py-0.5 rounded-full font-bold"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  AI 情报分 {article.ai_score.toFixed(1)} / 10
                </span>
              )}
            </div>

            <h1 className="font-editorial text-2xl md:text-[30px] font-bold leading-snug tracking-tight">
              {article.title}
            </h1>
          </div>

          {/* Anti-Bot / WAF Protection Notice Banner (e.g., 36kr Volcengine check) */}
          {extractWarning && (
            <div
              className="mb-6 p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
              }}
            >
              <div className="flex items-start gap-2.5 text-xs leading-relaxed">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
                <div>
                  <div className="font-bold mb-0.5" style={{ color: 'var(--accent)' }}>
                    原站启用了安全检测/反爬验证，已保护原 RSS 正文不被覆盖
                  </div>
                  <p style={{ color: 'var(--text-secondary)' }}>{extractWarning}</p>
                </div>
              </div>
              {article.link && (
                <a
                  href={article.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  <span>浏览器打开原文</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          {/* Native Podcast Audio Enclosure */}
          {article.enclosure_url && article.enclosure_type?.includes('audio') && (
            <div
              className="mb-6 p-4 rounded-2xl border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="text-xs font-semibold mb-2" style={{ color: 'var(--teal)' }}>
                播客音频附件（支持站内直接收听）
              </div>
              <audio controls src={article.enclosure_url} className="w-full" />
            </div>
          )}

          {/* AI Structured Insights Card */}
          {(activeSummary || (article.key_points && article.key_points.length > 0)) && (
            <div
              className="mb-7 p-5 rounded-2xl border"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--teal)',
                boxShadow: '0 10px 30px rgba(15, 118, 110, 0.07)',
              }}
            >
              <div className="flex items-center justify-between mb-2.5">
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--teal)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  AI 情报精读卡片
                </span>
                {article.ai_tags && article.ai_tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {article.ai_tags.map((t) => (
                      <span
                        key={t}
                        className="px-2 py-0.5 rounded-full text-[11px]"
                        style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {article.one_liner && (
                <p className="font-editorial text-[15px] font-bold mb-2 leading-snug">{article.one_liner}</p>
              )}

              {activeSummary && (
                <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {activeSummary}
                  {streamingSummary && (
                    <span
                      className="inline-block w-1.5 h-4 ml-1 align-middle animate-pulse"
                      style={{ backgroundColor: 'var(--teal)' }}
                    />
                  )}
                </p>
              )}

              {article.key_points && article.key_points.length > 0 && (
                <ul
                  className="mt-3 pt-3 border-t space-y-1.5 text-xs leading-relaxed"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  {article.key_points.map((pt, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="font-bold shrink-0" style={{ color: 'var(--accent)' }}>
                        0{idx + 1}
                      </span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Main Article Body */}
          {isLoadingDetail ? (
            <div className="space-y-3 animate-pulse py-6">
              <div className="h-4 w-full rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-4 w-5/6 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-4 w-4/5 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
            </div>
          ) : bilingualMode ? (
            <div
              className="space-y-5"
              style={{
                fontSize: `${prefs.fontSize}px`,
                fontFamily: prefs.fontFamily === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)',
              }}
            >
              <div
                className="flex items-center justify-between text-xs pb-2 border-b"
                style={{ borderColor: 'var(--border)', color: 'var(--teal)' }}
              >
                <span>沉浸式段落双语对照模式（支持实时流式翻译与持久化缓存）</span>
                {translating && (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> 翻译中…
                  </span>
                )}
              </div>
              {bilingualBlocks.map((blk, i) => (
                <div
                  key={i}
                  className="p-4 rounded-2xl border space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                >
                  <p className="leading-relaxed" style={{ color: 'var(--text-secondary)', fontSize: '0.94em' }}>
                    {blk.original}
                  </p>
                  <p
                    className="leading-relaxed font-medium pl-3 border-l-2"
                    style={{ borderColor: 'var(--teal)', color: 'var(--text)' }}
                  >
                    {blk.translated}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div
              onMouseUp={handleMouseUpInProse}
              className="briefly-prose"
              style={{
                fontSize: `${prefs.fontSize}px`,
                fontFamily: prefs.fontFamily === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)',
              }}
              dangerouslySetInnerHTML={{
                __html:
                  article.content_html ||
                  (article.content
                    ? article.content
                        .split(/\n+/)
                        .map((p) => `<p>${p.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
                        .join('')
                    : `<p>${(article.description || '正文内容较短，建议点击顶部「抽全文」或右上角访问原文。').replace(/</g, '&lt;')}</p>`),
              }}
            />
          )}

          {/* Article Highlights Section */}
          {highlights.length > 0 && (
            <div className="mt-8 pt-6 border-t space-y-3" style={{ borderColor: 'var(--border)' }}>
              <h3 className="font-editorial text-base font-bold flex items-center gap-2">
                <Highlighter className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                <span>本篇划线批注 ({highlights.length})</span>
              </h3>
              {highlights.map((h) => (
                <div
                  key={h.id}
                  className="p-3.5 rounded-xl border flex items-start justify-between gap-3"
                  style={{
                    backgroundColor: `var(--highlight-${h.color || 'amber'})`,
                    borderColor: 'var(--border)',
                  }}
                >
                  <div className="space-y-1.5 min-w-0">
                    <p className="text-sm leading-relaxed">“{h.quote}”</p>
                    {h.note && (
                      <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                        笔记：{h.note}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => onDeleteHighlight(h.id)}
                    className="p-1 rounded hover:opacity-80 cursor-pointer shrink-0"
                    style={{ color: 'var(--text-muted)' }}
                    title="删除高亮"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Ergonomic Prev / Next / Back-to-Top Navigation Footer */}
          <div
            className="mt-10 pt-6 border-t grid grid-cols-1 sm:grid-cols-2 gap-3"
            style={{ borderColor: 'var(--border)' }}
          >
            {prevArticle ? (
              <button
                onClick={() => onNavigateArticle(prevArticle)}
                className="text-left p-3.5 rounded-2xl border transition-colors cursor-pointer hover:opacity-85"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center gap-1 text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                  <ArrowLeft className="w-3 h-3" />
                  <span>上一篇 (K)</span>
                </div>
                <div className="font-editorial text-sm font-semibold line-clamp-1">{prevArticle.title}</div>
              </button>
            ) : (
              <div />
            )}

            {nextArticle ? (
              <button
                onClick={() => onNavigateArticle(nextArticle)}
                className="text-right p-3.5 rounded-2xl border transition-colors cursor-pointer hover:opacity-85"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-center justify-end gap-1 text-[11px] mb-1" style={{ color: 'var(--teal)' }}>
                  <span>下一篇 (J)</span>
                  <ArrowRight className="w-3 h-3" />
                </div>
                <div className="font-editorial text-sm font-semibold line-clamp-1">{nextArticle.title}</div>
              </button>
            ) : (
              <div className="flex items-center justify-end">
                <button
                  onClick={() => scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs border cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span>回到顶部</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Fixed Bottom Floating Selection-to-Highlight Bar (Always Visible While Scrolled!) */}
      {showHighlightBar && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(560px,calc(100%-32px))]">
          <div
            className="p-4 rounded-2xl border shadow-2xl space-y-2.5"
            style={{
              backgroundColor: 'var(--surface)',
              borderColor: 'var(--accent)',
              backdropFilter: 'blur(12px)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--accent)' }}>
                <Highlighter className="w-3.5 h-3.5" />
                保存划词高亮与笔记
              </span>
              <div className="flex items-center gap-2">
                {(['amber', 'teal', 'rose', 'sky'] as const).map((c) => (
                  <button
                    key={c}
                    onClick={() => setHighlightColor(c)}
                    className="w-4 h-4 rounded-full cursor-pointer"
                    style={{
                      backgroundColor: `var(--highlight-${c})`,
                      border: highlightColor === c ? '2px solid var(--text)' : '1px solid var(--border-strong)',
                    }}
                  />
                ))}
                <button
                  onClick={() => setShowHighlightBar(false)}
                  className="p-1 cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <blockquote
              className="text-xs italic pl-2.5 border-l-2 line-clamp-2"
              style={{ borderColor: 'var(--accent)', color: 'var(--text-secondary)' }}
            >
              “{selectionQuote}”
            </blockquote>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveHighlight()}
                placeholder="补充批注或灵感（可选，回车立即保存）…"
                className="flex-1 px-3 py-1.5 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
              <button
                onClick={handleSaveHighlight}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
              >
                保存高亮
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
