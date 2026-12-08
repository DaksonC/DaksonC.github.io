import type { Config } from './config.js';

/** CORS: the site origin always; http://localhost:<port> and http://127.0.0.1:<port> only when ALLOW_LOCALHOST. */
export function isAllowedOrigin(origin: string | null, config: Pick<Config, 'ALLOWED_ORIGINS' | 'ALLOW_LOCALHOST'>): boolean {
  if (!origin) return false;
  if (config.ALLOWED_ORIGINS.includes(origin)) return true;
  return config.ALLOW_LOCALHOST && /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
}

export function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Jarvis-Session, Authorization',
    // fetch() only exposes these to the site when listed here.
    'Access-Control-Expose-Headers': 'X-Jarvis-Session, X-Request-Id, Retry-After',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers },
  });
}

export function sseHeaders(extra: Record<string, string>): Record<string, string> {
  return {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
}

/** Formats one Server-Sent Event. */
export function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
