import { formatRelativeTime, type Article, type BilingualBlock, type Highlight } from '@briefly/domain';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Clock,
  Columns2,
  ExternalLink,
  Eye,
  FileDown,
  Highlighter,
  Info,
  Languages,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
  Rows3,
  Send,
  Sparkles,
  Square,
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
  bilingualLayout: 'stacked' | 'split' | 'translated_only';
}

const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 16.5,
  fontFamily: 'sans',
  maxWidth: 760,
  bilingualLayout: 'stacked',
};

const LANG_LABEL_MAP: Record<string, string> = {
  zh: '中文',
  'zh-CN': '简体中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
};

function isLikelyChineseArticle(article: Article | null): boolean {
  if (!article) return false;
  const sample = `${article.title || ''} ${(article.content || article.description || '').slice(0, 600)}`;
  const hanCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
  const kanaCount = (sample.match(/[\u3040-\u30ff]/g) || []).length;
  if (kanaCount >= 6) return false;
  if (hanCount >= 10) return true;
  if (hanCount === 0 && sample.length > 20) return false;
  return (article.language || '').toLowerCase().startsWith('zh');
}

interface SameLanguageNotice {
  message: string;
  sourceLanguage: string;
  suggestedTarget: 'zh-CN' | 'en' | 'ja';
}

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

  // High-speed structured bilingual state
  const [bilingualMode, setBilingualMode] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [bilingualBlocks, setBilingualBlocks] = useState<BilingualBlock[]>([]);
  const [translatedTitle, setTranslatedTitle] = useState('');
  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState<'zh-CN' | 'en' | 'ja'>('zh-CN');
  const [totalTranslatable, setTotalTranslatable] = useState(0);
  const [completedCount, setCompletedCount] = useState(0);
  const [sameLangNotice, setSameLangNotice] = useState<SameLanguageNotice | null>(null);
  const [peekOriginalMap, setPeekOriginalMap] = useState<Record<number, boolean>>({});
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
    setTranslatedTitle(article?.bilingual_meta?.translated_title ?? '');
    setSourceLang(article?.bilingual_meta?.source_language ?? article?.language ?? 'en');
    setTargetLang((article?.bilingual_meta?.target_language as 'zh-CN' | 'en' | 'ja') || 'zh-CN');
    setTotalTranslatable(0);
    setCompletedCount(0);
    setSameLangNotice(null);
    setPeekOriginalMap({});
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

  const isChinese = isLikelyChineseArticle(article);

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

  const startBilingualTranslation = async (
    requestedTarget: 'auto' | 'zh-CN' | 'en' | 'ja' = 'auto',
    force = false,
  ) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setSameLangNotice(null);
    setTranslating(true);

    let workingBlocks: BilingualBlock[] = [];
    let finalTranslatedTitle = '';
    let finalSrcLang = sourceLang;
    let finalTgtLang: 'zh-CN' | 'en' | 'ja' = requestedTarget === 'auto' ? 'zh-CN' : requestedTarget;
    const doneIndices = new Set<string>();

    try {
      await brieflyApi.streamBilingual(
        article.id,
        requestedTarget,
        (frame) => {
          if (frame.event === 'same_language') {
            const payload = frame.data as {
              message: string;
              source_language: string;
              suggested_target?: string;
            };
            const suggested = (payload.suggested_target === 'en' || payload.suggested_target === 'ja'
              ? payload.suggested_target
              : 'zh-CN') as 'zh-CN' | 'en' | 'ja';
            setSameLangNotice({
              message: payload.message,
              sourceLanguage: payload.source_language,
              suggestedTarget: suggested,
            });
            setBilingualMode(false);
            setTranslating(false);
            return;
          }

          if (frame.event === 'init') {
            const payload = frame.data as {
              cached?: boolean;
              source_language?: string;
              target_language?: string;
              translated_title?: string;
              blocks?: BilingualBlock[];
              total_translatable?: number;
            };
            workingBlocks = (payload.blocks ?? []).map((b, idx) => ({
              ...b,
              index: b.index ?? idx,
              kind: b.kind ?? 'p',
            }));
            finalSrcLang = payload.source_language || article.language || 'en';
            finalTgtLang = (payload.target_language as 'zh-CN' | 'en' | 'ja') || 'zh-CN';
            finalTranslatedTitle = payload.translated_title || '';
            setSourceLang(finalSrcLang);
            setTargetLang(finalTgtLang);
            setTranslatedTitle(finalTranslatedTitle);
            setBilingualBlocks(workingBlocks);
            setTotalTranslatable(payload.total_translatable ?? workingBlocks.filter((b) => b.translatable).length);
            setCompletedCount(payload.cached ? (payload.total_translatable ?? workingBlocks.length) : 0);
            setBilingualMode(true);
            return;
          }

          if (frame.event === 'title') {
            const payload = frame.data as { translated_title?: string; streaming?: boolean };
            if (payload.translated_title !== undefined) {
              finalTranslatedTitle = payload.translated_title;
              setTranslatedTitle(payload.translated_title);
              if (!payload.streaming) {
                doneIndices.add('TITLE');
                setCompletedCount(doneIndices.size);
              }
            }
            return;
          }

          if (frame.event === 'block') {
            const payload = frame.data as { index: number; translated?: string; original?: string; streaming?: boolean };
            const idx = payload.index;
            if (idx >= 0 && idx < workingBlocks.length) {
              workingBlocks = workingBlocks.map((b, i) =>
                i === idx
                  ? {
                      ...b,
                      translated: payload.translated ?? b.translated,
                      streaming: !!payload.streaming,
                    }
                  : b,
              );
              setBilingualBlocks(workingBlocks);
            } else if (payload.original) {
              workingBlocks = [
                ...workingBlocks,
                { index: idx, kind: 'p', original: payload.original, translated: payload.translated || '', translatable: true },
              ];
              setBilingualBlocks(workingBlocks);
            }
            if (!payload.streaming) {
              doneIndices.add(String(idx));
              setCompletedCount(doneIndices.size);
            }
            return;
          }

          if (frame.event === 'done') {
            const payload = frame.data as {
              translated_title?: string;
              source_language?: string;
              target_language?: string;
            };
            if (payload.translated_title) {
              finalTranslatedTitle = payload.translated_title;
              setTranslatedTitle(payload.translated_title);
            }
            // Clear any lingering streaming flags
            workingBlocks = workingBlocks.map((b) => (b.streaming ? { ...b, streaming: false } : b));
            setBilingualBlocks(workingBlocks);
            if (workingBlocks.length > 0) {
              onArticleUpdated({
                ...article,
                language: payload.source_language || finalSrcLang,
                bilingual_blocks: workingBlocks,
                bilingual_meta: {
                  source_language: payload.source_language || finalSrcLang,
                  target_language: payload.target_language || finalTgtLang,
                  translated_title: finalTranslatedTitle,
                },
              });
            }
            return;
          }

          if (frame.event === 'error') {
            const payload = frame.data as { message?: string };
            onNotify(payload.message || '双语翻译失败', 'error');
            if (workingBlocks.length === 0) setBilingualMode(false);
          }
        },
        ctrl.signal,
        force,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onNotify((err as Error).message || '双语翻译失败', 'error');
      }
    } finally {
      setTranslating(false);
    }
  };

  const handleToggleBilingual = async () => {
    if (bilingualMode) {
      abortRef.current?.abort();
      setTranslating(false);
      setBilingualMode(false);
      return;
    }

    // If we already have valid cached v2 blocks for a non-same-language target, show instantly
    const cachedTarget = article.bilingual_meta?.target_language;
    const cachedBlocks = bilingualBlocks.length > 0 ? bilingualBlocks : article.bilingual_blocks ?? [];
    if (
      cachedBlocks.length > 0 &&
      cachedTarget &&
      !(isChinese && cachedTarget.startsWith('zh'))
    ) {
      setSameLangNotice(null);
      setBilingualBlocks(cachedBlocks);
      setBilingualMode(true);
      return;
    }

    await startBilingualTranslation('auto', false);
  };

  const handleStopTranslation = () => {
    abortRef.current?.abort();
    setTranslating(false);
    setBilingualBlocks((prev) => prev.map((b) => (b.streaming ? { ...b, streaming: false } : b)));
    onNotify('已停止继续翻译（已译段落已保留）', 'info');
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
  const effectiveMaxWidth =
    bilingualMode && prefs.bilingualLayout === 'split'
      ? Math.max(prefs.maxWidth, 1020)
      : prefs.maxWidth;
  const progressPct =
    totalTranslatable > 0 ? Math.min(100, Math.round((completedCount / totalTranslatable) * 100)) : 0;

  const renderTranslatedShimmer = () => (
    <div className="space-y-1.5 py-1 animate-pulse">
      <div className="h-3.5 w-11/12 rounded" style={{ backgroundColor: 'var(--teal-soft)' }} />
      <div className="h-3.5 w-2/3 rounded" style={{ backgroundColor: 'var(--teal-soft)' }} />
    </div>
  );

  const renderBilingualBlock = (blk: BilingualBlock, i: number) => {
    const kind = blk.kind || 'p';

    // Preserve native images in exact reading flow
    if (kind === 'img' && blk.src) {
      return (
        <figure key={i} className="my-5">
          <img
            src={blk.src}
            alt={blk.alt || ''}
            loading="lazy"
            className="max-w-full h-auto rounded-2xl mx-auto"
          />
          {blk.alt && (
            <figcaption className="text-center text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
              {blk.alt}
            </figcaption>
          )}
        </figure>
      );
    }

    // Preserve code blocks untouched
    if (kind === 'code') {
      return (
        <pre
          key={i}
          className="my-4 p-4 rounded-2xl overflow-x-auto font-mono-code text-[13px] leading-relaxed"
          style={{ backgroundColor: '#1d1916', color: '#f4ebe0' }}
        >
          <code>{blk.original}</code>
        </pre>
      );
    }

    const isHeading = kind === 'h1' || kind === 'h2' || kind === 'h3' || kind === 'h4';
    const isQuote = kind === 'blockquote';
    const isList = kind === 'li';
    const isPending = blk.translatable && !blk.translated && translating;
    const translatedContent = blk.translated || (blk.translatable ? '' : blk.original);
    const sameAsOrig = translatedContent.trim() === blk.original.trim();

    const headingScale =
      kind === 'h1'
        ? 'text-[1.45em] font-bold font-editorial mt-7'
        : kind === 'h2'
          ? 'text-[1.28em] font-bold font-editorial mt-6'
          : 'text-[1.12em] font-bold font-editorial mt-5';

    // Layout 1: Pure Translated Mode (with click-to-peek original)
    if (prefs.bilingualLayout === 'translated_only') {
      const peeking = !!peekOriginalMap[i];
      return (
        <div
          key={i}
          className={`group relative ${isHeading ? headingScale : isQuote ? 'pl-4 py-2 border-l-3 rounded-r-xl' : isList ? 'pl-5 relative' : 'my-3.5'}`}
          style={
            isQuote
              ? { borderColor: 'var(--accent)', backgroundColor: 'var(--surface-muted)' }
              : undefined
          }
        >
          {isList && (
            <span className="absolute left-1 top-2 w-1.5 h-1.5 rounded-full" style={{ backgroundColor: 'var(--teal)' }} />
          )}

          {isPending ? (
            renderTranslatedShimmer()
          ) : (
            <div className="leading-[1.85]" style={{ color: 'var(--text)' }}>
              <span>{translatedContent || blk.original}</span>
              {blk.streaming && (
                <span
                  className="inline-block w-1.5 h-4 ml-1 align-middle animate-pulse"
                  style={{ backgroundColor: 'var(--teal)' }}
                />
              )}
              {!sameAsOrig && (
                <button
                  type="button"
                  onClick={() => setPeekOriginalMap((m) => ({ ...m, [i]: !m[i] }))}
                  title="展开/收起原文"
                  className="ml-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] align-middle opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}
                >
                  <Eye className="w-3 h-3" />
                  <span>{peeking ? '藏原文' : '原文'}</span>
                </button>
              )}
            </div>
          )}

          {peeking && !sameAsOrig && (
            <p
              className="mt-1.5 text-[0.88em] leading-relaxed pl-3 border-l-2"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
            >
              {blk.original}
            </p>
          )}
        </div>
      );
    }

    // Layout 2: Side-by-Side 2-Column Split View
    if (prefs.bilingualLayout === 'split') {
      return (
        <div
          key={i}
          className={`grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-7 py-3 border-b ${isHeading ? 'pt-5' : ''}`}
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className={`${isHeading ? headingScale.replace(/mt-\d/, '') : 'leading-[1.82]'} ${isQuote ? 'pl-3 border-l-2 italic' : ''}`}
            style={{ color: 'var(--text-secondary)', borderColor: isQuote ? 'var(--border-strong)' : undefined }}
          >
            {isList && <span className="mr-1.5" style={{ color: 'var(--text-muted)' }}>•</span>}
            {blk.original}
          </div>

          <div
            className={`${isHeading ? headingScale.replace(/mt-\d/, '') : 'leading-[1.85]'} ${isQuote ? 'pl-3 border-l-2' : ''}`}
            style={{ color: 'var(--text)', borderColor: isQuote ? 'var(--teal)' : undefined }}
          >
            {isPending ? (
              renderTranslatedShimmer()
            ) : (
              <>
                {isList && <span className="mr-1.5" style={{ color: 'var(--teal)' }}>•</span>}
                <span>{translatedContent || blk.original}</span>
                {blk.streaming && (
                  <span
                    className="inline-block w-1.5 h-4 ml-1 align-middle animate-pulse"
                    style={{ backgroundColor: 'var(--teal)' }}
                  />
                )}
              </>
            )}
          </div>
        </div>
      );
    }

    // Layout 3 (Default): Immersive Translate Flow — clean editorial prose, zero bulky outer cards!
    return (
      <div
        key={i}
        className={`${isHeading ? 'mt-7 mb-3' : isQuote ? 'my-4 pl-4 py-2.5 border-l-3 rounded-r-xl' : isList ? 'my-2.5 pl-5 relative' : 'my-4'}`}
        style={
          isQuote
            ? { borderColor: 'var(--accent)', backgroundColor: 'var(--surface-muted)' }
            : undefined
        }
      >
        {isList && (
          <span
            className="absolute left-1 top-[0.72em] w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: 'var(--teal)' }}
          />
        )}

        {/* Original text */}
        <div
          className={isHeading ? `${headingScale.replace(/mt-\d/, '')}` : 'leading-[1.78]'}
          style={{
            color: isHeading ? 'var(--text-secondary)' : 'var(--text-secondary)',
            fontSize: isHeading ? undefined : '0.94em',
          }}
        >
          {blk.original}
        </div>

        {/* Flowing Immersive Translation directly below */}
        {!sameAsOrig && (
          <div
            className={`mt-1.5 pl-3 border-l-2 rounded-r-lg py-1 ${isHeading ? headingScale.replace(/mt-\d/, '') : 'leading-[1.86]'}`}
            style={{
              borderColor: 'var(--teal)',
              backgroundColor: isHeading ? 'transparent' : 'var(--teal-soft)',
              color: 'var(--text)',
            }}
          >
            {isPending ? (
              renderTranslatedShimmer()
            ) : (
              <>
                <span>{translatedContent}</span>
                {blk.streaming && (
                  <span
                    className="inline-block w-1.5 h-4 ml-1 align-middle animate-pulse"
                    style={{ backgroundColor: 'var(--teal)' }}
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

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
            title={
              isChinese
                ? '本文已是中文，点击可智能识别（不会重复译为中文，支持按需中译英）'
                : '开启沉浸式双语对照翻译 (快捷键 T)'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer"
            style={{
              backgroundColor: bilingualMode ? 'var(--teal)' : 'var(--bg-elevated)',
              borderColor: bilingualMode ? 'var(--teal)' : 'var(--border)',
              color: bilingualMode ? '#fff' : 'var(--text-secondary)',
            }}
          >
            {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
            <span>{bilingualMode ? '退出双语' : isChinese ? '双语 / 中译英' : '双语对照'}</span>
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

      {/* Bilingual Sticky Control Strip (Mode Switcher + Target Language + Live Speed Progress) */}
      {bilingualMode && (
        <div
          className="px-4 md:px-5 py-2 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold text-[11px]"
              style={{ backgroundColor: 'var(--teal-soft)', color: 'var(--teal)' }}
            >
              <Languages className="w-3 h-3" />
              <span>
                {LANG_LABEL_MAP[sourceLang] || sourceLang.toUpperCase()} → {LANG_LABEL_MAP[targetLang] || targetLang}
              </span>
            </span>

            <select
              value={targetLang}
              onChange={(e) => {
                const nextLang = e.target.value as 'zh-CN' | 'en' | 'ja';
                setTargetLang(nextLang);
                startBilingualTranslation(nextLang, false);
              }}
              aria-label="选择目标语言"
              className="px-2 py-1 rounded-lg text-[11px] border outline-none cursor-pointer"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              <option value="zh-CN">目标：简体中文</option>
              <option value="en">目标：English</option>
              <option value="ja">目标：日本語</option>
            </select>

            <div
              className="inline-flex items-center rounded-lg border p-0.5"
              style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              {([
                { id: 'stacked', label: '沉浸对照', icon: <Rows3 className="w-3 h-3" /> },
                { id: 'split', label: '左右双栏', icon: <Columns2 className="w-3 h-3" /> },
                { id: 'translated_only', label: '纯净译文', icon: <Eye className="w-3 h-3" /> },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, bilingualLayout: m.id }))}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                  style={{
                    backgroundColor: prefs.bilingualLayout === m.id ? 'var(--teal)' : 'transparent',
                    color: prefs.bilingualLayout === m.id ? '#fff' : 'var(--text-muted)',
                  }}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {translating ? (
              <>
                <span className="text-[11px] font-mono-code" style={{ color: 'var(--teal)' }}>
                  并发流式翻译中 {completedCount}/{totalTranslatable || '?'} ({progressPct}%)
                </span>
                <button
                  type="button"
                  onClick={handleStopTranslation}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border cursor-pointer"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--danger)', color: 'var(--danger)' }}
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>停止</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => startBilingualTranslation(targetLang, true)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border cursor-pointer"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
              >
                <RotateCw className="w-3 h-3" />
                <span>重新翻译</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Ultra-thin Reading Progress Bar */}
      <div className="h-[2px] w-full shrink-0" style={{ backgroundColor: 'var(--surface-muted)' }}>
        <div
          className="h-full transition-all duration-150"
          style={{
            width: `${translating ? progressPct : readProgress}%`,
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
        <div style={{ maxWidth: `${effectiveMaxWidth}px` }} className="mx-auto pb-16 transition-[max-width] duration-200">
          {/* Same-Language Smart Protection Notice (Prevents Chinese -> Chinese waste) */}
          {sameLangNotice && (
            <div
              className="mb-6 p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              style={{ backgroundColor: 'var(--teal-soft)', borderColor: 'var(--teal)' }}
            >
              <div className="flex items-start gap-2.5 text-xs leading-relaxed">
                <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--teal)' }} />
                <div>
                  <div className="font-bold mb-0.5" style={{ color: 'var(--teal)' }}>
                    已自动跳过同语种重复翻译
                  </div>
                  <p style={{ color: 'var(--text-secondary)' }}>{sameLangNotice.message}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => startBilingualTranslation(sameLangNotice.suggestedTarget, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
                >
                  <Languages className="w-3.5 h-3.5" />
                  <span>
                    切换为{sameLangNotice.suggestedTarget === 'en' ? '中译英 (ZH → EN)' : '译为中文'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSameLangNotice(null)}
                  className="p-1.5 rounded-lg cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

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
              <span
                className="px-1.5 py-0.5 rounded text-[10px] font-mono-code"
                style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}
              >
                {isChinese ? '中文' : (article.language || 'EN').toUpperCase()}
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

            {/* Bilingual Translated Title */}
            {bilingualMode && (translatedTitle || translating) && translatedTitle !== article.title && (
              <div
                className="mt-2.5 pl-3.5 border-l-3 font-editorial text-xl md:text-[23px] font-bold leading-snug"
                style={{ borderColor: 'var(--teal)', color: 'var(--teal)' }}
              >
                {translatedTitle ? (
                  translatedTitle
                ) : (
                  <span className="inline-block h-6 w-2/3 rounded animate-pulse" style={{ backgroundColor: 'var(--teal-soft)' }} />
                )}
              </div>
            )}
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
              onMouseUp={handleMouseUpInProse}
              style={{
                fontSize: `${prefs.fontSize}px`,
                fontFamily: prefs.fontFamily === 'serif' ? 'var(--font-serif)' : 'var(--font-sans)',
              }}
            >
              {bilingualBlocks.length === 0 && translating ? (
                <div className="space-y-4 py-4">
                  <div className="text-xs flex items-center gap-2" style={{ color: 'var(--teal)' }}>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>正在拆解文章排版结构并启动并发翻译…</span>
                  </div>
                  {renderTranslatedShimmer()}
                  {renderTranslatedShimmer()}
                </div>
              ) : (
                bilingualBlocks.map((blk, i) => renderBilingualBlock(blk, i))
              )}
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
