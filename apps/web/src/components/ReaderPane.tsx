import { formatRelativeTime, type Article, type BilingualBlock, type Highlight } from '@briefly/domain';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileDown,
  Highlighter,
  Languages,
  Loader2,
  MessageSquareText,
  Send,
  Sparkles,
  Star,
  Trash2,
  Type,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface ReaderPaneProps {
  article: Article | null;
  highlights: Highlight[];
  isLoadingDetail: boolean;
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
  highlights,
  isLoadingDetail,
  onToggleFavorite,
  onToggleRead,
  onArticleUpdated,
  onHighlightCreated,
  onDeleteHighlight,
  onOpenCopilot,
  onNotify,
  bilingualTriggerCount,
}) => {
  const [fontSize, setFontSize] = useState<number>(16.5);
  const [extracting, setExtracting] = useState(false);
  const [streamingSummary, setStreamingSummary] = useState(false);
  const [streamedSummaryText, setStreamedSummaryText] = useState('');
  const [bilingualMode, setBilingualMode] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [bilingualBlocks, setBilingualBlocks] = useState<BilingualBlock[]>([]);
  const [pushing, setPushing] = useState(false);

  // Text selection highlight popover state
  const [selectionQuote, setSelectionQuote] = useState('');
  const [highlightNote, setHighlightNote] = useState('');
  const [highlightColor, setHighlightColor] = useState<'amber' | 'teal' | 'rose' | 'sky'>('amber');
  const [showHighlightBox, setShowHighlightBox] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    setStreamedSummaryText('');
    setStreamingSummary(false);
    setTranslating(false);
    setBilingualMode(false);
    setBilingualBlocks(article?.bilingual_blocks ?? []);
    setShowHighlightBox(false);
    setSelectionQuote('');
    setHighlightNote('');
  }, [article?.id]);

  useEffect(() => {
    if (bilingualTriggerCount > 0 && article) {
      handleToggleBilingual();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bilingualTriggerCount]);

  if (!article) {
    return (
      <div
        className="flex-1 h-full flex flex-col items-center justify-center p-10 text-center"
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
          支持键盘 <kbd className="px-1.5 py-0.5 rounded font-mono-code text-xs" style={{ backgroundColor: 'var(--surface-muted)' }}>J / K</kbd> 极速分诊、
          一键抽取无广告全文、SSE 流式 AI 摘要、沉浸式双语对照翻译与划线批注沉淀。
        </p>
      </div>
    );
  }

  const handleExtractFulltext = async () => {
    setExtracting(true);
    try {
      const updated = await brieflyApi.extractFulltext(article.id);
      onArticleUpdated(updated);
      onNotify('已完成正文全文抓取与安全净化', 'success');
    } catch (err) {
      onNotify((err as Error).message || '全文抓取失败', 'error');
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
      // Also trigger structured triage metadata refresh in background if no key_points yet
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
      setShowHighlightBox(true);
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
      setShowHighlightBox(false);
      setSelectionQuote('');
      setHighlightNote('');
      onHighlightCreated();
      onNotify('划线批注已保存到个人知识库', 'success');
    } catch (err) {
      onNotify((err as Error).message || '保存批注失败', 'error');
    }
  };

  const activeSummary = streamingSummary ? streamedSummaryText : article.summary || streamedSummaryText;

  return (
    <section
      className="flex-1 h-full flex flex-col min-w-0"
      style={{ backgroundColor: 'var(--surface)' }}
    >
      {/* Top Sticky Reader Toolbar */}
      <header
        className="px-5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
      >
        <div className="flex items-center gap-1.5 flex-wrap">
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

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setFontSize((s) => (s >= 19 ? 15 : s + 1.5))}
            title="切换字号"
            className="p-2 rounded-lg border cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
          >
            <Type className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onToggleRead(article)}
            title={article.is_read ? '标为未读' : '标为已读'}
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
            title={article.is_favorite ? '取消收藏' : '永久收藏（清理保护）'}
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
              title="打开原文链接"
              className="p-2 rounded-lg border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </header>

      {/* Scrollable Reading Canvas */}
      <div className="flex-1 overflow-y-auto px-6 md:px-10 py-8">
        <div className="max-w-[740px] mx-auto">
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

          {/* Native Podcast Audio Enclosure */}
          {article.enclosure_url && article.enclosure_type?.includes('audio') && (
            <div
              className="mb-6 p-4 rounded-2xl border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              <div className="text-xs font-semibold mb-2" style={{ color: 'var(--teal)' }}>
                播客音频附件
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
                <p className="font-editorial text-[15px] font-bold mb-2 leading-snug">
                  {article.one_liner}
                </p>
              )}

              {activeSummary && (
                <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {activeSummary}
                  {streamingSummary && <span className="inline-block w-1.5 h-4 ml-1 align-middle animate-pulse" style={{ backgroundColor: 'var(--teal)' }} />}
                </p>
              )}

              {article.key_points && article.key_points.length > 0 && (
                <ul className="mt-3 pt-3 border-t space-y-1.5 text-xs leading-relaxed" style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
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

          {/* Selection-to-Highlight Floating Composer */}
          {showHighlightBox && (
            <div
              className="mb-6 p-4 rounded-2xl border space-y-3"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--accent)',
                boxShadow: '0 14px 36px rgba(180, 83, 9, 0.14)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--accent)' }}>
                  <Highlighter className="w-3.5 h-3.5" />
                  保存划线与思考笔记
                </span>
                <div className="flex items-center gap-1.5">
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
                </div>
              </div>
              <blockquote
                className="text-xs italic pl-3 border-l-2 line-clamp-3"
                style={{ borderColor: 'var(--accent)', color: 'var(--text-secondary)' }}
              >
                “{selectionQuote}”
              </blockquote>
              <textarea
                rows={2}
                value={highlightNote}
                onChange={(e) => setHighlightNote(e.target.value)}
                placeholder="写下你的批注或灵感（可选）…"
                className="w-full px-3 py-2 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowHighlightBox(false)}
                  className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                  style={{ color: 'var(--text-muted)' }}
                >
                  取消
                </button>
                <button
                  onClick={handleSaveHighlight}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  保存高亮
                </button>
              </div>
            </div>
          )}

          {/* Main Article Body: Bilingual Mode vs Sanitized Full HTML */}
          {isLoadingDetail ? (
            <div className="space-y-3 animate-pulse py-6">
              <div className="h-4 w-full rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-4 w-5/6 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
              <div className="h-4 w-4/5 rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
            </div>
          ) : bilingualMode ? (
            <div className="space-y-5" style={{ fontSize: `${fontSize}px` }}>
              <div className="flex items-center justify-between text-xs pb-2 border-b" style={{ borderColor: 'var(--border)', color: 'var(--teal)' }}>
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
                  <p className="leading-relaxed font-medium pl-3 border-l-2" style={{ borderColor: 'var(--teal)', color: 'var(--text)' }}>
                    {blk.translated}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div
              onMouseUp={handleMouseUpInProse}
              className="briefly-prose"
              style={{ fontSize: `${fontSize}px` }}
              dangerouslySetInnerHTML={{
                __html:
                  article.content_html ||
                  (article.content
                    ? article.content
                        .split(/\n+/)
                        .map((p) => `<p>${p.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
                        .join('')
                    : `<p>${(article.description || '正文内容较短，建议点击顶部「抽取全文」自动获取原站完整内容。').replace(/</g, '&lt;')}</p>`),
              }}
            />
          )}

          {/* Tip for selection highlighting */}
          <div
            className="mt-8 pt-4 border-t flex items-center justify-between text-xs"
            style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
          >
            <span>提示：直接用鼠标划选上方任意文字即可创建高亮与批注</span>
            {!article.fulltext_extracted && (
              <button
                onClick={handleExtractFulltext}
                className="underline cursor-pointer"
                style={{ color: 'var(--teal)' }}
              >
                正文不完整？点此抽取原站全文
              </button>
            )}
          </div>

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
        </div>
      </div>
    </section>
  );
};
