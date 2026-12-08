import { Meta } from '../../worker/src/schemas.js';
import type { Case } from './dataset.js';

export interface ChatRun {
  status: number;
  text: string;
  meta: Meta | null;
  error: string | null;
  ttftMs: number | null;
  totalMs: number;
}

/** Calls POST /chat like the site would, and reads the SSE stream (token*, meta, done | error). */
export async function runCase(
  baseUrl: string,
  c: Case,
  opts: { origin: string; evalToken?: string | undefined; turnstileToken?: string | undefined; timeoutMs: number },
): Promise<ChatRun> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  let ttftMs: number | null = null;
  let text = '';
  let meta: Meta | null = null;
  let error: string | null = null;
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Origin: opts.origin,
        ...(opts.evalToken ? { 'X-Eval-Token': opts.evalToken } : {}),
      },
      body: JSON.stringify({
        message: c.question,
        history: c.history,
        lang: c.lang,
        ...(opts.turnstileToken ? { turnstileToken: opts.turnstileToken } : {}),
      }),
    });
    if (!res.ok || !res.body) {
      return { status: res.status, text: '', meta: null, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, ttftMs, totalMs: performance.now() - started };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!event || data === undefined) continue;
        const payload: unknown = JSON.parse(data);
        if (event === 'token') {
          ttftMs ??= performance.now() - started;
          text += (payload as { text: string }).text;
        } else if (event === 'meta') {
          const parsed = Meta.safeParse(payload);
          if (parsed.success) meta = parsed.data;
          else error = `invalid meta: ${parsed.error.issues[0]?.message}`;
        } else if (event === 'error') {
          error = `stream error: ${JSON.stringify(payload)}`;
        }
      }
    }
    if (!meta && !error) error = 'stream ended without meta';
    return { status: res.status, text, meta, error, ttftMs, totalMs: performance.now() - started };
  } catch (err) {
    return { status: 0, text, meta, error: String(err), ttftMs, totalMs: performance.now() - started };
  } finally {
    clearTimeout(timer);
  }
}
