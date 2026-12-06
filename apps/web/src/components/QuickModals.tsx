import type { Article, DiscoveredFeed } from '@briefly/domain';
import { AlertTriangle, Link2, Loader2, Plus, Radar, Sparkles, X } from 'lucide-react';
import React, { useState } from 'react';
import { brieflyApi } from '../lib/client';

interface AddFeedModalProps {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const AddFeedModal: React.FC<AddFeedModalProps> = ({ open, onClose, onAdded, onNotify }) => {
  const [urlInput, setUrlInput] = useState('');
  const [folder, setFolder] = useState('AI & 科技');
  const [discovering, setDiscovering] = useState(false);
  const [feeds, setFeeds] = useState<DiscoveredFeed[]>([]);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [addingUrl, setAddingUrl] = useState<string | null>(null);

  if (!open) return null;

  const presets = [
    { name: '少数派', url: 'https://sspai.com/feed', folder: '数字效率' },
    { name: 'Hacker News 精选', url: 'https://hnrss.org/frontpage', folder: 'AI & 科技' },
    { name: 'GitHub Blog', url: 'https://github.blog/feed/', folder: '工程技术' },
    { name: '36氪资讯', url: 'https://www.36kr.com/feed', folder: '商业科技' },
  ];

  const handleDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setDiscovering(true);
    setFeeds([]);
    setProbeError(null);
    try {
      const res = await brieflyApi.discoverFeeds(urlInput.trim());
      if (res.success && res.feeds.length > 0) {
        setFeeds(res.feeds);
      } else {
        const msg = res.message || '未发现有效订阅源，请检查地址';
        setProbeError(msg);
        onNotify(msg, 'error');
      }
    } catch (err) {
      const msg = (err as Error).message || '探测失败';
      setProbeError(msg);
      onNotify(msg, 'error');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSubscribe = async (
    feed: { title: string; url: string; description?: string },
    targetFolder?: string,
    skipValidation = false,
  ) => {
    setAddingUrl(feed.url);
    try {
      const created = await brieflyApi.createSource({
        name: feed.title,
        url: feed.url,
        folder: targetFolder || folder || '默认订阅',
        description: feed.description,
        skip_validation: skipValidation,
      });
      onAdded();
      onNotify(
        skipValidation
          ? `已强制保存「${created.name}」，可随时在「我的订阅」悬停点击铅笔图标修改或诊断`
          : `已订阅「${created.name}」，正在后台抓取文章…`,
        'success',
      );
      if (!skipValidation) {
        brieflyApi.fetchSource(created.id).then(onAdded).catch(() => {});
      }
      onClose();
    } catch (err) {
      const msg = (err as Error).message || '订阅失败';
      setProbeError(msg);
      onNotify(msg, 'error');
    } finally {
      setAddingUrl(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 12, 9, 0.55)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl border p-6 space-y-5 shadow-2xl"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Radar className="w-5 h-5" style={{ color: 'var(--teal)' }} />
            <h2 className="font-editorial text-xl font-bold">发现并订阅信息源</h2>
          </div>
          <button onClick={onClose} className="p-1 cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleDiscover} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1.5">
              输入网站域名、RSS/Atom/JSON Feed 地址，或 <code className="font-mono-code">rsshub://</code> 路由
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="例如：https://sspai.com 或 rsshub://github/trending/daily"
                className="flex-1 px-3.5 py-2.5 rounded-xl text-xs border outline-none"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
              />
              <button
                type="submit"
                disabled={discovering}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                style={{ backgroundColor: 'var(--teal)', color: '#fff' }}
              >
                {discovering ? <Loader2 className="w-4 h-4 animate-spin" /> : '自动探测'}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">归属分组</label>
            <input
              type="text"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
            />
          </div>
        </form>

        {probeError && (
          <div
            className="p-3.5 rounded-2xl border space-y-2 text-xs"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
              <div className="space-y-1">
                <div className="font-bold" style={{ color: 'var(--accent)' }}>
                  探测或验证未通过：{probeError}
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  常见处理办法：① 确认输入的是完整域名或 RSS 链接；② 无原生 RSS 的站点可尝试{' '}
                  <code className="font-mono-code">rsshub://</code> 路由；③ 如果目标源仅暂时超时，可先跳过校验保存，后续随时在侧边栏悬停点铅笔图标进行修改或诊断。
                </p>
              </div>
            </div>
            {urlInput.trim() && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const cleanUrl = urlInput.trim();
                    let fallbackName = cleanUrl;
                    try {
                      fallbackName = new URL(cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`).hostname;
                    } catch {
                      // keep cleanUrl
                    }
                    handleSubscribe({ title: fallbackName, url: cleanUrl }, folder, true);
                  }}
                  disabled={addingUrl === urlInput.trim()}
                  className="px-3 py-1.5 rounded-xl text-[11px] font-semibold border cursor-pointer"
                  style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--accent)', color: 'var(--accent)' }}
                >
                  跳过校验先保存（稍后编辑/诊断）
                </button>
              </div>
            )}
          </div>
        )}

        {feeds.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold" style={{ color: 'var(--teal)' }}>
              探测到以下可用 Feed：
            </div>
            {feeds.map((f) => (
              <div
                key={f.url}
                className="p-3.5 rounded-2xl border flex items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm truncate">{f.title}</div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {f.url} · {f.entry_count} 篇近期文章
                  </div>
                </div>
                <button
                  onClick={() => handleSubscribe(f)}
                  disabled={addingUrl === f.url}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                >
                  {addingUrl === f.url ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>订阅</span>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--border)' }}>
          <div className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
            常用技术/效率源快速测试订阅
          </div>
          <div className="grid grid-cols-2 gap-2">
            {presets.map((p) => (
              <button
                key={p.url}
                onClick={() => handleSubscribe({ title: p.name, url: p.url }, p.folder)}
                disabled={addingUrl === p.url}
                className="text-left p-2.5 rounded-xl border text-xs transition-colors cursor-pointer hover:opacity-85"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
              >
                <div className="font-semibold truncate">{p.name}</div>
                <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                  {p.folder}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ClipUrlModalProps {
  open: boolean;
  onClose: () => void;
  onClipped: (article: Article) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ClipUrlModal: React.FC<ClipUrlModalProps> = ({ open, onClose, onClipped, onNotify }) => {
  const [url, setUrl] = useState('');
  const [clipping, setClipping] = useState(false);

  if (!open) return null;

  const handleClip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setClipping(true);
    try {
      const art = await brieflyApi.clipUrl(url.trim());
      onClipped(art);
      onNotify(`已成功剪藏「${art.title}」并自动净化正文！`, 'success');
      setUrl('');
      onClose();
    } catch (err) {
      onNotify((err as Error).message || '剪藏失败', 'error');
    } finally {
      setClipping(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(15, 12, 9, 0.55)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl border p-6 space-y-4 shadow-2xl"
        style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5" style={{ color: 'var(--accent)' }} />
            <h2 className="font-editorial text-xl font-bold">网页一键剪藏</h2>
          </div>
          <button onClick={onClose} className="p-1 cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          粘贴任意博客、技术文章或资讯链接，服务端通过 Trafilatura 提取无广告正文、代理防盗链图片并永久收藏到你的知识库。
        </p>

        <form onSubmit={handleClip} className="space-y-3">
          <input
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="w-full px-3.5 py-2.5 rounded-xl text-xs border outline-none"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
          <button
            type="submit"
            disabled={clipping}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
          >
            {clipping ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{clipping ? '正在抽取全文并摘要…' : '剪藏并加入稍后阅读'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
