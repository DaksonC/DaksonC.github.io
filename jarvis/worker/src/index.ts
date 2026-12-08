import { sameSecret } from '../../shared/hash.js';
import { runChat, type ChatDeps } from './chat.js';
import { loadConfig, type Config } from './config.js';
import type { Env } from './env.js';
import { checkHuman, isTurnstileTestSecret, TurnstileVerifier, type HumanCheck } from './guard.js';
import { corsHeaders, isAllowedOrigin, json, sseEvent, sseHeaders } from './http.js';
import { buildProviders, workersAiRunOptions } from './llm/registry.js';
import { D1SessionQuota } from './quota.js';
import { D1RateLimiter } from './ratelimit.js';
import { maskPii } from '../../shared/mask.js';
import { matchRequestSchema, runMatch, type MatchDeps } from './match/pipeline.js';
import { exportFeedbackScore, exportMatchTrace, exportTrace, shouldTrace, type LangfuseOptions } from './observability/langfuse.js';
import { MockEmbedder, WorkersAiEmbedder, type QueryEmbedder } from './retrieval/embeddings.js';
import { HybridRetriever } from './retrieval/hybrid.js';
import { getKbMeta } from './retrieval/store.js';
import { MemoryIndex, VectorizeIndex, type VectorIndex } from './retrieval/vector.js';
import { publicMatchMeta, publicMeta } from './public-meta.js';
import { chatRequestSchema, FeedbackRequest, type Meta } from './schemas.js';
import { stats, statsGeo, visit, VISIT_MAX_BYTES } from './stats/handlers.js';
import { recordChat } from './stats/store.js';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let config: Config;
    try {
      config = loadConfig(env);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: String(err) }));
      return json({ error: 'misconfigured' }, 500);
    }

    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = isAllowedOrigin(origin, config);
    const cors = allowed && origin ? corsHeaders(origin) : {};

    if (request.method === 'OPTIONS') {
      return allowed ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 403 });
    }
    if (url.pathname === '/health') {
      return request.method === 'GET' ? health(env, config, cors) : json({ error: 'method_not_allowed' }, 405, cors);
    }
    if (url.pathname === '/chat') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
      if (!allowed) return json({ error: 'origin_not_allowed' }, 403);
      return chat(request, env, ctx, config, cors);
    }
    if (url.pathname === '/match') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
      if (!allowed) return json({ error: 'origin_not_allowed' }, 403);
      return match(request, env, ctx, config, cors);
    }
    if (url.pathname === '/feedback') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
      if (!allowed) return json({ error: 'origin_not_allowed' }, 403);
      return feedback(request, env, ctx, config, cors);
    }
    if (url.pathname === '/visit') {
      if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
      if (!allowed) return json({ error: 'origin_not_allowed' }, 403);
      return visit(request, env, config, cors);
    }
    if (url.pathname === '/stats') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, cors);
      if (!allowed) return json({ error: 'origin_not_allowed' }, 403);
      return stats(request, env, config, cors);
    }
    return json({ error: 'not_found' }, 404, cors);
  },
} satisfies ExportedHandler<Env>;

async function health(env: Env, config: Config, cors: Record<string, string>): Promise<Response> {
  try {
    const meta = await getKbMeta(env.DB);
    return json(
      {
        status: 'ok',
        env: config.JARVIS_ENV,
        kb_version: meta.kb_version ?? null,
        kb_chunk_count: meta.kb_chunk_count ? Number(meta.kb_chunk_count) : 0,
        kb_updated_at: meta.kb_updated_at ?? null,
      },
      200,
      cors,
    );
  } catch {
    return json({ status: 'degraded', env: config.JARVIS_ENV, kb_version: null }, 503, cors);
  }
}

async function chat(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  config: Config,
  corsIn: Record<string, string>,
): Promise<Response> {
  const startedAt = Date.now();
  let cors = corsIn;
  const body = await readJson(request, config, cors);
  if (body instanceof Response) return body;
  const parsed = chatRequestSchema(config).safeParse(body.value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return json({ error: 'invalid_request', issues }, 400, cors);
  }

  const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
  const isEval = await sameSecret(request.headers.get('X-Eval-Token'), config.EVAL_TOKEN);
  const human = await verifyHuman(config, {
    isEval,
    sessionToken: request.headers.get('X-Jarvis-Session'),
    turnstileToken: parsed.data.turnstileToken,
    ip,
  });
  if (!human.ok) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'verification', error: human.error, reason: human.reason }));
    return json({ error: human.error }, human.status, cors);
  }
  if (human.issuedToken) cors = { ...cors, 'X-Jarvis-Session': human.issuedToken };

  const limiter = new D1RateLimiter(env.DB, config.RATE_LIMIT_MAX, config.RATE_LIMIT_WINDOW_SECONDS, config.IP_HASH_SALT ?? '');
  const rate = isEval ? { allowed: true, remaining: config.RATE_LIMIT_MAX, retryAfter: 0 } : await limiter.check(ip);
  if (Math.random() < 0.02) ctx.waitUntil(limiter.cleanup().catch(() => {}));
  if (!rate.allowed) {
    return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(rate.retryAfter) });
  }

  const kbVersion = (await getKbMeta(env.DB).catch(() => ({}) as Record<string, string>)).kb_version ?? null;
  const deps = buildDeps(env, config, kbVersion);
  const requestId = crypto.randomUUID();
  const quota = new D1SessionQuota(env.DB, config.IP_HASH_SALT ?? '');
  if (Math.random() < 0.02) ctx.waitUntil(quota.cleanup().catch(() => {}));

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event: string, data: unknown) => writer.write(encoder.encode(sseEvent(event, data)));

  const stages: NonNullable<Parameters<typeof runChat>[2]['stages']> = {};
  let answer = '';
  const pipeline = (async (): Promise<Meta | null> => {
    try {
      const meta = await runChat(parsed.data, deps, {
        requestId,
        startedAt,
        rateLimitRemaining: rate.remaining,
        stages,
        emit: (text) => {
          answer += text;
          return send('token', { text });
        },
        emitView: (data) => send('view', data),
        // Per session (signed token) or, with verification off, per IP; never for the evals.
        ...(isEval ? {} : { viewQuota: () => quota.take('view', human.session?.sid ?? `ip:${ip}`, config.VIEW_MAX_PER_SESSION, config.SESSION_TTL_SECONDS) }),
      });
      // The public contract (public-meta.ts): error codes instead of provider messages, no internal ids.
      await send('meta', publicMeta(meta));
      if (meta.generation?.interrupted) {
        // The answer broke mid-stream (StreamInterruptedError): the site shows "incomplete answer" + retry.
        await send('error', { error: 'stream_interrupted', partial: true, request_id: requestId });
      } else {
        await send('done', {});
      }
      // Structured log without the visitor's text (ADR §3.2: what the recruiter types is personal data).
      console.log(
        JSON.stringify({
          level: 'info',
          msg: 'chat',
          request_id: requestId,
          intent: meta.intent.label,
          outcome: meta.outcome,
          provider: meta.generation?.provider ?? null,
          fallback: meta.generation?.fallback_used ?? false,
          tokens: meta.tokens.total,
          rewrite: meta.rewrite?.source ?? null,
          human: human.via,
          timings_ms: meta.timings_ms,
          shadow_cost_usd: meta.shadow_cost.usd,
        }),
      );
      return meta;
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'chat failed', request_id: requestId, error: String(err) }));
      await send('error', { error: 'internal_error', partial: false, request_id: requestId }).catch(() => {});
      return null;
    } finally {
      await writer.close().catch(() => {});
    }
  })();

  // Anonymous chat statistics (ADR §3.10): intent, outcome, language, country and state. Never the text or the
  // city, and never the evals. After the stream, so it never delays the answer.
  if (!isEval) {
    const geo = statsGeo(request, config);
    ctx.waitUntil(
      pipeline.then(async (meta) => {
        if (!meta) return;
        await recordChat(env.DB, { lang: meta.lang, intent: meta.intent.label, outcome: meta.outcome }, geo).catch((err: unknown) =>
          console.error(JSON.stringify({ level: 'error', msg: 'chat stats write failed', error: String(err).slice(0, 200) })),
        );
      }),
    );
  }

  // The trace goes out after the stream is closed, so it never delays the visitor (ADR §3.8).
  const langfuse = langfuseOptions(config);
  ctx.waitUntil(
    pipeline.then(async (meta) => {
      if (!meta || !langfuse) return;
      const sample = shouldTrace(meta, config.LANGFUSE_SAMPLE_RATE);
      if (!sample.sampled) return;
      await exportTrace(
        langfuse,
        {
          meta,
          message: parsed.data.message,
          answer,
          historyLength: parsed.data.history.length,
          sessionId: human.session?.sid ?? null,
          humanVia: human.via,
          env: config.JARVIS_ENV,
          startedAt,
          endedAt: Date.now(),
          stages,
        },
        sample.reason,
      );
    }),
  );

  return new Response(readable, { status: 200, headers: sseHeaders({ ...cors, 'X-Request-Id': requestId }) });
}

/**
 * POST /match (modo vaga): same CORS, Turnstile/session and rate limit as /chat, plus MATCH_MAX_PER_SESSION analyses
 * per session. The job description is the visitor's data (ADR §3.3, §3.6): never logged, never written to D1, sent to
 * Langfuse only as counts, and used for nothing but this answer.
 */
async function match(request: Request, env: Env, ctx: ExecutionContext, config: Config, corsIn: Record<string, string>): Promise<Response> {
  const startedAt = Date.now();
  let cors = corsIn;
  const body = await readJson(request, config, cors, config.MATCH_MAX_BODY_BYTES);
  if (body instanceof Response) return body;
  const parsed = matchRequestSchema(config).safeParse(body.value);
  if (!parsed.success) {
    // Only paths and codes: a Zod message could quote the text.
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
    const tooLong = parsed.error.issues.some((i) => i.path[0] === 'jobDescription' && i.code === 'too_big');
    return json({ error: tooLong ? 'job_too_long' : 'invalid_request', max_chars: config.MATCH_MAX_CHARS, issues }, 400, cors);
  }

  const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
  const isEval = await sameSecret(request.headers.get('X-Eval-Token'), config.EVAL_TOKEN);
  const human = await verifyHuman(config, {
    isEval,
    sessionToken: request.headers.get('X-Jarvis-Session'),
    turnstileToken: parsed.data.turnstileToken,
    ip,
  });
  if (!human.ok) return json({ error: human.error }, human.status, cors);
  if (human.issuedToken) cors = { ...cors, 'X-Jarvis-Session': human.issuedToken };

  const limiter = new D1RateLimiter(env.DB, config.RATE_LIMIT_MAX, config.RATE_LIMIT_WINDOW_SECONDS, config.IP_HASH_SALT ?? '');
  const rate = isEval ? { allowed: true, remaining: config.RATE_LIMIT_MAX, retryAfter: 0 } : await limiter.check(ip);
  if (!rate.allowed) return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(rate.retryAfter) });
  const quota = new D1SessionQuota(env.DB, config.IP_HASH_SALT ?? '');
  const taken = isEval
    ? { allowed: true, remaining: config.MATCH_MAX_PER_SESSION }
    : await quota.take('match', human.session?.sid ?? `ip:${ip}`, config.MATCH_MAX_PER_SESSION, config.SESSION_TTL_SECONDS);
  if (!taken.allowed) return json({ error: 'match_limit', max: config.MATCH_MAX_PER_SESSION }, 429, cors);

  const kbVersion = (await getKbMeta(env.DB).catch(() => ({}) as Record<string, string>)).kb_version ?? null;
  const chatDeps = buildDeps(env, config, kbVersion);
  const deps: MatchDeps = {
    config,
    kbVersion,
    retriever: chatDeps.retriever,
    extractProviders: buildProviders(config.MATCH_EXTRACT_PROVIDERS, 'small', config, env.AI).providers,
    matchProviders: buildProviders(config.MATCH_PROVIDERS, 'large', config, env.AI).providers,
  };
  const requestId = crypto.randomUUID();
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event: string, data: unknown) => writer.write(encoder.encode(sseEvent(event, data)));

  const pipeline = (async () => {
    try {
      const { meta } = await runMatch(parsed.data, deps, { requestId, startedAt, rateLimitRemaining: rate.remaining, sessionRemaining: taken.remaining, send });
      await send('meta', publicMatchMeta(meta));
      await send('done', {});
      // Counts only: never the description or the requirements (visitor data).
      console.log(
        JSON.stringify({
          level: 'info',
          msg: 'match',
          request_id: requestId,
          outcome: meta.outcome,
          counts: meta.counts,
          removed: meta.removed,
          extraction: meta.extraction.source,
          tokens: meta.tokens.total,
          timings_ms: meta.timings_ms,
          human: human.via,
        }),
      );
      return meta;
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'match failed', request_id: requestId, error: String(err).slice(0, 200) }));
      await send('error', { error: 'internal_error', partial: false, request_id: requestId }).catch(() => {});
      return null;
    } finally {
      await writer.close().catch(() => {});
    }
  })();

  const langfuse = langfuseOptions(config);
  ctx.waitUntil(
    pipeline.then(async (meta) => {
      if (!meta || !langfuse) return;
      await exportMatchTrace(langfuse, {
        meta,
        jobChars: parsed.data.jobDescription.length,
        sessionId: human.session?.sid ?? null,
        env: config.JARVIS_ENV,
        startedAt,
        endedAt: Date.now(),
      });
    }),
  );

  return new Response(readable, { status: 200, headers: sseHeaders({ ...cors, 'X-Request-Id': requestId }) });
}

/** Content type, size limit and JSON parsing shared by the POST endpoints. */
async function readJson(
  request: Request,
  config: Config,
  cors: Record<string, string>,
  maxBytes: number = config.MAX_BODY_BYTES,
): Promise<{ value: unknown } | Response> {
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) {
    return json({ error: 'unsupported_media_type' }, 415, cors);
  }
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > maxBytes) return json({ error: 'payload_too_large' }, 413, cors);
  const raw = await request.arrayBuffer();
  if (raw.byteLength > maxBytes) return json({ error: 'payload_too_large' }, 413, cors);
  try {
    return { value: JSON.parse(new TextDecoder().decode(raw)) };
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
}

/**
 * POST /feedback { request_id, rating: "up" | "down", comment? } (ADR §3.8). Same CORS and rate limit as /chat, and
 * it needs the chat session (X-Jarvis-Session), so only someone who got an answer can vote. Stored in D1 with the
 * comment masked; also sent to Langfuse as a score on the trace when the keys exist.
 */
async function feedback(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  config: Config,
  cors: Record<string, string>,
): Promise<Response> {
  const body = await readJson(request, config, cors);
  if (body instanceof Response) return body;
  const parsed = FeedbackRequest.safeParse(body.value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return json({ error: 'invalid_request', issues }, 400, cors);
  }

  const ip = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
  const isEval = await sameSecret(request.headers.get('X-Eval-Token'), config.EVAL_TOKEN);
  const human = await verifyHuman(config, {
    isEval,
    sessionToken: request.headers.get('X-Jarvis-Session'),
    turnstileToken: undefined,
    ip,
  });
  if (!human.ok) return json({ error: human.error }, human.status, cors);

  if (!isEval) {
    const limiter = new D1RateLimiter(env.DB, config.RATE_LIMIT_MAX, config.RATE_LIMIT_WINDOW_SECONDS, config.IP_HASH_SALT ?? '');
    const rate = await limiter.check(ip);
    if (!rate.allowed) return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': String(rate.retryAfter) });
  }

  const { request_id, rating } = parsed.data;
  const comment = parsed.data.comment ? maskPii(parsed.data.comment) : null;
  const now = new Date().toISOString();
  try {
    await env.DB.prepare(
      'INSERT INTO feedback (request_id, session_id, rating, comment, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ' +
        'ON CONFLICT(request_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, updated_at = excluded.updated_at',
    )
      .bind(request_id, human.session?.sid ?? null, rating, comment, now)
      .run();
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', msg: 'feedback write failed', request_id, error: String(err) }));
    return json({ error: 'unavailable' }, 503, cors);
  }

  const langfuse = langfuseOptions(config);
  if (langfuse) ctx.waitUntil(exportFeedbackScore(langfuse, { requestId: request_id, rating, comment, env: config.JARVIS_ENV }));
  console.log(JSON.stringify({ level: 'info', msg: 'feedback', request_id, rating, has_comment: comment !== null }));
  return json({ ok: true }, 200, cors);
}

/** Langfuse is optional: without both keys nothing is traced and the chat works the same. */
export function langfuseOptions(config: Config): LangfuseOptions | null {
  if (!config.LANGFUSE_PUBLIC_KEY || !config.LANGFUSE_SECRET_KEY) return null;
  return { host: config.LANGFUSE_HOST, publicKey: config.LANGFUSE_PUBLIC_KEY, secretKey: config.LANGFUSE_SECRET_KEY };
}

/**
 * Turnstile + session token (ADR §3.6). Production refuses Cloudflare's dummy secrets, so a copy of the local
 * config can never switch the protection off by accident.
 */
export async function verifyHuman(
  config: Config,
  input: Parameters<typeof checkHuman>[0],
  fetchImpl: typeof fetch = fetch,
): Promise<HumanCheck> {
  if (config.HUMAN_VERIFICATION === 'off') return checkHuman(input, { verifier: null, sessionSecret: null, sessionTtlSeconds: 0 });
  const secret = config.TURNSTILE_SECRET;
  const usable = secret && !(config.JARVIS_ENV === 'production' && isTurnstileTestSecret(secret));
  if (!usable && !input.isEval) {
    return { ok: false, status: 503, error: 'verification_unavailable', reason: secret ? 'test secret in production' : 'TURNSTILE_SECRET not set' };
  }
  return checkHuman(input, {
    verifier: new TurnstileVerifier(secret ?? '', config.TURNSTILE_TIMEOUT_MS, fetchImpl),
    sessionSecret: config.SESSION_SECRET ?? null,
    sessionTtlSeconds: config.SESSION_TTL_SECONDS,
  });
}

function buildDeps(env: Env, config: Config, kbVersion: string | null): ChatDeps {
  const unavailable = (what: string) => ({
    name: what,
    embed: async (): Promise<number[]> => {
      throw new Error(`${what} binding missing`);
    },
    query: async (): Promise<never> => {
      throw new Error(`${what} binding missing`);
    },
  });

  const embedder: QueryEmbedder =
    config.EMBEDDINGS_BACKEND === 'mock'
      ? new MockEmbedder()
      : env.AI
        ? new WorkersAiEmbedder(env.AI, config.EMBEDDING_MODEL, workersAiRunOptions(config))
        : unavailable('AI');
  const index: VectorIndex =
    config.VECTOR_BACKEND === 'memory'
      ? new MemoryIndex(env.DB, kbVersion ?? 'none')
      : env.VECTORIZE
        ? new VectorizeIndex(env.VECTORIZE)
        : unavailable('VECTORIZE');

  const classifier = buildProviders(config.CLASSIFIER_PROVIDERS, 'small', config, env.AI);
  const rewrite = buildProviders(config.REWRITE_PROVIDERS, 'small', config, env.AI);
  const generation = buildProviders(config.GENERATION_PROVIDERS, 'large', config, env.AI);
  const view = buildProviders(config.VIEW_PROVIDERS, 'large', config, env.AI);
  for (const s of [...classifier.skipped, ...rewrite.skipped, ...generation.skipped, ...view.skipped]) {
    console.warn(JSON.stringify({ level: 'warn', msg: 'provider skipped', reason: s }));
  }

  return {
    config,
    kbVersion,
    retriever: new HybridRetriever(env.DB, embedder, index, {
      candidates: config.RETRIEVAL_CANDIDATES,
      topK: config.RETRIEVAL_TOP_K,
      rrfK: config.RRF_K,
      minVectorScore: config.MIN_VECTOR_SCORE,
      minTermOverlap: config.MIN_TERM_OVERLAP,
    }),
    classifierProviders: classifier.providers,
    rewriteProviders: rewrite.providers,
    generationProviders: generation.providers,
    viewProviders: view.providers,
  };
}
