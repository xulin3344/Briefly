/**
 * Pluggable Cross-Platform HTTP & SSE Stream Transport Contracts.
 * Web uses Fetch + ReadableStream; WeChat Mini Program plugs in wx.request({ enableChunked: true });
 * React Native plugs in fetch / XMLHttpRequest progressive chunks.
 */

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface SSEFrame {
  event: string;
  data: unknown;
}

export interface TransportAdapter {
  request<T>(url: string, options?: RequestOptions): Promise<T>;
  requestText(url: string, options?: RequestOptions): Promise<string>;
  streamSSE(
    url: string,
    options: RequestOptions,
    onFrame: (frame: SSEFrame) => void,
  ): Promise<void>;
}

/** Parse raw SSE text buffer into complete frames and leftover remainder. */
export function parseSSEBuffer(buffer: string): { frames: SSEFrame[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const frames: SSEFrame[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      const raw = dataLines.join('\n');
      try {
        frames.push({ event: eventName, data: JSON.parse(raw) });
      } catch {
        frames.push({ event: eventName, data: raw });
      }
    }
  }
  return { frames, remainder };
}

/** Default Web Browser / Node 22 Fetch Transport Adapter. */
export class WebFetchTransport implements TransportAdapter {
  async request<T>(url: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let body: BodyInit | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
    });

    if (!res.ok) {
      let msg = `请求失败 (${res.status})`;
      try {
        const err = await res.json();
        msg = err.detail || err.message || msg;
      } catch {
        // keep status text
      }
      throw new Error(msg);
    }

    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return undefined as T;
    }

    const text = await res.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async requestText(url: string, options: RequestOptions = {}): Promise<string> {
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      signal: options.signal,
    });
    if (!res.ok) throw new Error(`请求失败 (${res.status})`);
    return res.text();
  }

  async streamSSE(
    url: string,
    options: RequestOptions,
    onFrame: (frame: SSEFrame) => void,
  ): Promise<void> {
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      ...(options.headers ?? {}),
    };
    let body: BodyInit | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch(url, {
      method: options.method ?? 'POST',
      headers,
      body,
      signal: options.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`流式连接失败 (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, remainder } = parseSSEBuffer(buffer);
      buffer = remainder;
      for (const f of frames) {
        onFrame(f);
      }
    }

    if (buffer.trim()) {
      const { frames } = parseSSEBuffer(buffer + '\n\n');
      for (const f of frames) onFrame(f);
    }
  }
}
