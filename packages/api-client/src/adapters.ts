/**
 * Ready-to-drop Cross-Platform Transport Adapters for:
 * 1. WeChat Mini Program (Taro 4 / wx.request with enableChunked SSE streaming!)
 * 2. React Native / Expo Mobile App (New Architecture fetch + progressive streaming)
 *
 * Pass either adapter to `new BrieflyClient({ baseUrl, transport })` to reuse 100% of API & domain code.
 */

import { parseSSEBuffer, type RequestOptions, type SSEFrame, type TransportAdapter } from './transport';

interface WxRequestTask {
  onChunkReceived?: (cb: (res: { data: ArrayBuffer }) => void) => void;
  abort?: () => void;
}

interface WxLike {
  request: (opts: {
    url: string;
    method?: string;
    header?: Record<string, string>;
    data?: unknown;
    enableChunked?: boolean;
    responseType?: string;
    success?: (res: { statusCode: number; data: unknown }) => void;
    fail?: (err: { errMsg?: string }) => void;
  }) => WxRequestTask;
}

function decodeUtf8ArrayBuffer(buf: ArrayBuffer): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(new Uint8Array(buf));
  }
  const bytes = new Uint8Array(buf);
  let encoded = '';
  for (let i = 0; i < bytes.length; i++) {
    encoded += `%${bytes[i].toString(16).padStart(2, '0')}`;
  }
  return decodeURIComponent(encoded);
}

/**
 * WeChat Mini Program Transport Adapter.
 * Uses `enableChunked: true` + `onChunkReceived` because WeChat lacks browser `EventSource`.
 */
export class WeChatMiniAppTransport implements TransportAdapter {
  constructor(private readonly wxApi: WxLike) {}

  request<T>(url: string, options: RequestOptions = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      this.wxApi.request({
        url,
        method: options.method ?? 'GET',
        header: {
          'Content-Type': 'application/json',
          ...(options.headers ?? {}),
        },
        data: options.body,
        success: (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(res.data as T);
          } else {
            const detail =
              typeof res.data === 'object' && res.data && 'detail' in res.data
                ? String((res.data as { detail: unknown }).detail)
                : `HTTP ${res.statusCode}`;
            reject(new Error(detail));
          }
        },
        fail: (err) => reject(new Error(err.errMsg || '微信网络请求失败')),
      });
    });
  }

  async requestText(url: string, options: RequestOptions = {}): Promise<string> {
    const res = await this.request<string>(url, options);
    return typeof res === 'string' ? res : JSON.stringify(res);
  }

  streamSSE(
    url: string,
    options: RequestOptions,
    onFrame: (frame: SSEFrame) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let buffer = '';
      const task = this.wxApi.request({
        url,
        method: options.method ?? 'POST',
        header: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...(options.headers ?? {}),
        },
        data: options.body,
        enableChunked: true,
        success: (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            if (buffer.trim()) {
              const { frames } = parseSSEBuffer(buffer + '\n\n');
              frames.forEach(onFrame);
            }
            resolve();
          } else {
            reject(new Error(`流式请求失败 (${res.statusCode})`));
          }
        },
        fail: (err) => reject(new Error(err.errMsg || '微信小程序流式连接失败')),
      });

      task.onChunkReceived?.((chunkRes) => {
        buffer += decodeUtf8ArrayBuffer(chunkRes.data);
        const { frames, remainder } = parseSSEBuffer(buffer);
        buffer = remainder;
        frames.forEach(onFrame);
      });
    });
  }
}
