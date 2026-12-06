import type { Article } from '@briefly/domain';
import { BookOpen, Library, Loader2, Send, Sparkles, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { brieflyApi } from '../lib/client';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  citations?: Array<{ id: number; title: string; link: string; score: number }>;
}

interface CopilotDrawerProps {
  width: number;
  open: boolean;
  mode: 'article' | 'library';
  article: Article | null;
  onModeChange: (m: 'article' | 'library') => void;
  onClose: () => void;
  onOpenArticleById: (articleId: number) => void;
}

export const CopilotDrawer: React.FC<CopilotDrawerProps> = ({
  width,
  open,
  mode,
  article,
  onModeChange,
  onClose,
  onOpenArticleById,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages([]);
  }, [mode, article?.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (!open) return null;

  const quickPrompts =
    mode === 'article'
      ? ['提炼本文 3 个最具价值的反常识洞察', '这篇文章对我有什么可执行的行动建议？', '用通俗类比解释文中的核心技术']
      : ['总结最近订阅中最值得关注的 3 个核心趋势', '本周 AI 与大模型领域有哪些关键发布？', '找出最近高分文章中的共同机会点'];

  const handleSend = async (customText?: string) => {
    const q = (customText ?? input).trim();
    if (!q || isStreaming) return;
    if (mode === 'article' && !article) return;

    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: q }, { role: 'assistant', content: '' }]);
    setIsStreaming(true);

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    let latestCitations: ChatMessage['citations'];

    const handleFrame = (frame: { event: string; data: unknown }) => {
      if (frame.event === 'citations') {
        const d = frame.data as { articles?: ChatMessage['citations'] };
        latestCitations = d.articles;
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, citations: latestCitations };
          }
          return next;
        });
      } else if (frame.event === 'delta') {
        const d = frame.data as { text?: string };
        if (d.text) {
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant') {
              next[next.length - 1] = { ...last, content: last.content + d.text };
            }
            return next;
          });
        }
      } else if (frame.event === 'error') {
        const d = frame.data as { message?: string };
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: 'assistant', content: `⚠️ ${d.message || '请求失败'}` };
          return next;
        });
      }
    };

    try {
      if (mode === 'article' && article) {
        await brieflyApi.streamArticleChat(article.id, q, history, handleFrame, ctrl.signal);
      } else {
        await brieflyApi.streamLibraryAsk(q, history, 14, handleFrame, ctrl.signal);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: 'assistant', content: `⚠️ ${(err as Error).message}` };
          return next;
        });
      }
    } finally {
      setIsStreaming(false);
    }
  };

  return (
    <aside
      className="shrink-0 h-full border-l flex flex-col overflow-hidden"
      style={{ width: `${width}px`, backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
    >
      {/* Header */}
      <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4" style={{ color: 'var(--teal)' }} />
          <span className="font-editorial font-bold text-sm">AI 阅读副驾驶</span>
        </div>
        <button onClick={onClose} className="p-1 rounded-lg cursor-pointer" style={{ color: 'var(--text-muted)' }}>
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="p-3 border-b" style={{ borderColor: 'var(--border)' }}>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl" style={{ backgroundColor: 'var(--surface-muted)' }}>
          <button
            onClick={() => onModeChange('article')}
            disabled={!article}
            className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: mode === 'article' ? 'var(--surface)' : 'transparent',
              color: mode === 'article' ? 'var(--text)' : 'var(--text-muted)',
            }}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>追问本篇</span>
          </button>
          <button
            onClick={() => onModeChange('library')}
            className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: mode === 'library' ? 'var(--surface)' : 'transparent',
              color: mode === 'library' ? 'var(--teal)' : 'var(--text-muted)',
            }}
          >
            <Library className="w-3.5 h-3.5" />
            <span>全库 RAG</span>
          </button>
        </div>
        {mode === 'article' && article && (
          <p className="mt-2 text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
            上下文：{article.title}
          </p>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
        {messages.length === 0 ? (
          <div className="space-y-3 pt-4">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {mode === 'article'
                ? '基于当前文章完整正文即时流式问答：'
                : '跨近 14 天所有订阅文章进行语义检索与引用式综合回答：'}
            </p>
            <div className="space-y-2">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  onClick={() => handleSend(p)}
                  className="w-full text-left px-3 py-2.5 rounded-xl text-xs border transition-colors cursor-pointer hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className="max-w-[92%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap"
                style={{
                  backgroundColor: m.role === 'user' ? 'var(--accent)' : 'var(--surface)',
                  color: m.role === 'user' ? '#fff' : 'var(--text)',
                  border: m.role === 'assistant' ? '1px solid var(--border)' : 'none',
                }}
              >
                {m.content || (isStreaming && idx === messages.length - 1 ? '思考中…' : '')}
              </div>

              {m.citations && m.citations.length > 0 && (
                <div className="mt-2 w-full space-y-1">
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    引用情报来源
                  </div>
                  {m.citations.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => onOpenArticleById(c.id)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] border truncate cursor-pointer hover:opacity-85"
                      style={{
                        backgroundColor: 'var(--bg)',
                        borderColor: 'var(--border)',
                        color: 'var(--teal)',
                      }}
                    >
                      [#{c.id}] {c.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="p-3 border-t flex items-center gap-2"
        style={{ borderColor: 'var(--border)' }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={mode === 'article' ? '针对本文提问…' : '向整个订阅情报库提问…'}
          className="flex-1 px-3 py-2 rounded-xl text-xs border outline-none"
          style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text)' }}
        />
        <button
          type="submit"
          disabled={isStreaming || !input.trim()}
          className="p-2 rounded-xl cursor-pointer disabled:opacity-40"
          style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
        >
          {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </form>
    </aside>
  );
};
