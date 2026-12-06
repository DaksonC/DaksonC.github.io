/**
 * Signed session token (ADR §3.6): after one Turnstile challenge the visitor gets this token and sends it with the
 * next messages (header X-Jarvis-Session), so there is no challenge per message.
 *
 * Format: base64url(JSON payload) "." base64url(HMAC-SHA256(SESSION_SECRET, payload part)).
 * Stateless: nothing is stored. The payload carries a random session id and the expiry, never the IP or any
 * visitor data. Verification uses crypto.subtle.verify, which compares in constant time.
 */
export interface SessionPayload {
  v: 1;
  /** Random id: groups the traces of one conversation and keys the feedback rows. */
  sid: string;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

const encoder = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keys.set(secret, key);
  }
  return key;
}

function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function signSession(
  secret: string,
  ttlSeconds: number,
  now: number = Date.now(),
): Promise<{ token: string; payload: SessionPayload }> {
  const payload: SessionPayload = { v: 1, sid: crypto.randomUUID(), exp: Math.floor(now / 1000) + ttlSeconds };
  const body = toB64url(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(body)));
  return { token: `${body}.${toB64url(sig)}`, payload };
}

/** Returns the payload of a valid, unexpired token, or null. Never throws. */
export async function verifySession(secret: string, token: string | null | undefined, now: number = Date.now()): Promise<SessionPayload | null> {
  if (!token || token.length > 512) return null;
  const [body, sigPart, extra] = token.split('.');
  if (!body || !sigPart || extra !== undefined) return null;
  const sig = fromB64url(sigPart);
  if (!sig) return null;
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, encoder.encode(body));
  if (!valid) return null;
  const raw = fromB64url(body);
  if (!raw) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(raw)) as Partial<SessionPayload>;
    if (p.v !== 1 || typeof p.sid !== 'string' || typeof p.exp !== 'number') return null;
    if (p.exp <= Math.floor(now / 1000)) return null;
    return { v: 1, sid: p.sid, exp: p.exp };
  } catch {
    return null;
  }
}
