import { describe, expect, it, vi } from 'vitest';
import { runChat } from '../src/chat.js';
import { gatewayHeaders, workersAiRunOptions } from '../src/llm/registry.js';
import { shadowCost } from '../src/observability/cost.js';
import { buildOtlp, exportFeedbackScore, exportTrace, shouldTrace, traceIdFor, type TraceInput } from '../src/observability/langfuse.js';
import { chatRequestSchema, type Meta } from '../src/schemas.js';
import { FakeProvider, testConfig } from './helpers.js';

const config = testConfig();
const EMAIL = 'recrutadora.secreta@empresa.com';

async function answered(message: string, history: Array<{ role: 'user' | 'assistant'; content: string }> = []) {
  const stages: TraceInput['stages'] = {};
  let answer = '';
  const startedAt = Date.now();
  const meta = await runChat(
    chatRequestSchema(config).parse({ message, history }),
    {
      config,
      kbVersion: 'v1',
      retriever: {
        retrieve: async () => ({
          query_terms: ['go'],
          chunks: [
            {
              n: 1,
              id: 'c1',
              doc_id: 'skills',
              title: 'Skills',
              heading: 'Skills > Backend',
              source_url: 'https://daksonc.github.io/#skills',
              text: 'Go e Node.js',
              scores: { rrf: 0.03, vector: 0.7, vector_rank: 1, fts_rank: 1, overlap: 1 },
            },
          ],
          sufficient: true,
          degraded: null,
          timings: { embed: 1, vector: 1, fts: 1, fuse: 0, fetch: 1 },
        }),
      },
      classifierProviders: [],
      rewriteProviders: [new FakeProvider('groq', { kind: 'text', pieces: ['Ele usa Go? Escreva para ', EMAIL] })],
      generationProviders: [new FakeProvider('groq', { kind: 'text', pieces: ['Usa Go [1]. Contato: ', EMAIL] }, 'groq-model')],
    },
    { requestId: '0b6f3f2e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', startedAt, rateLimitRemaining: 3, stages, emit: async (t) => void (answer += t) },
  );
  const input: TraceInput = {
    meta,
    message,
    answer,
    historyLength: history.length,
    sessionId: 'sess-1',
    humanVia: 'session',
    env: 'test',
    startedAt,
    endedAt: Date.now(),
    stages,
  };
  return { meta, input };
}

describe('shadow cost', () => {
  it('prices each stage per 1M tokens and lists unpriced models', () => {
    const c = shadowCost(
      [
        { stage: 'generation', model: 'big', tokens: { input: 1_000_000, output: 500_000, estimated: false } },
        { stage: 'classifier', model: 'unknown', tokens: { input: 10, output: 1, estimated: false } },
        { stage: 'rewrite', model: null, tokens: null },
      ],
      { big: { input: 0.33, output: 0.71 } },
    );
    expect(c.usd).toBeCloseTo(0.33 + 0.355, 9);
    expect(c.items[0]).toMatchObject({ input_usd: 0.33, output_usd: 0.355, priced: true });
    expect(c.unpriced).toEqual(['unknown']);
  });

  it('is part of every meta', async () => {
    const { meta } = await answered('Ele usa Go?');
    expect(meta.shadow_cost.items.find((i) => i.stage === 'generation')).toMatchObject({ model: 'groq-model', priced: true });
    expect(meta.shadow_cost.usd).toBeGreaterThan(0);
  });
});

describe('sampling', () => {
  const meta = (outcome: Meta['outcome']) => ({ outcome, generation: null }) as unknown as Meta;
  it('always traces errors, refusals and not-documented; samples answers', () => {
    for (const o of ['error', 'refused_private', 'refused_injection', 'refused_out_of_scope', 'declined_topic', 'not_documented'] as const) {
      expect(shouldTrace(meta(o), 0, () => 0.99).sampled).toBe(true);
    }
    expect(shouldTrace(meta('answered'), 0.25, () => 0.1).sampled).toBe(true);
    expect(shouldTrace(meta('answered'), 0.25, () => 0.3).sampled).toBe(false);
  });
});

describe('OTLP trace for Langfuse', () => {
  it('has one span per stage, masks the visitor text and never sends the history', async () => {
    const history = [
      { role: 'user' as const, content: 'Meu telefone é (48) 99999-1234' },
      { role: 'assistant' as const, content: 'ok' },
    ];
    const { input } = await answered(`Ele usa Go? Me responda em ${EMAIL}`, history);
    const body = buildOtlp(input, 'sampled') as { resourceSpans: Array<{ scopeSpans: Array<{ spans: Array<Record<string, unknown>> }> }> };
    const spans = body.resourceSpans[0]!.scopeSpans[0]!.spans;
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(EMAIL);
    expect(raw).not.toContain('99999-1234');
    expect(raw).toContain('[email]');
    expect(spans.map((s) => s.name)).toEqual(['chat', 'classify', 'rewrite', 'classify_rewrite', 'retrieve', 'generate', 'guardrails']);
    expect(new Set(spans.map((s) => s.traceId))).toEqual(new Set([traceIdFor(input.meta.request_id)]));
    expect(traceIdFor(input.meta.request_id)).toMatch(/^[0-9a-f]{32}$/);

    const attrs = (name: string) =>
      Object.fromEntries(
        (spans.find((s) => s.name === name)!.attributes as Array<{ key: string; value: Record<string, unknown> }>).map((a) => [
          a.key,
          Object.values(a.value)[0],
        ]),
      );
    const gen = attrs('generate');
    expect(gen['langfuse.observation.type']).toBe('generation');
    expect(gen['langfuse.observation.model.name']).toBe('groq-model');
    expect(JSON.parse(String(gen['langfuse.observation.usage_details']))).toEqual({ input: 10, output: 2 });
    expect(JSON.parse(String(gen['langfuse.observation.cost_details']))).toMatchObject({ total: expect.any(Number) });
    expect(gen['langfuse.observation.completion_start_time']).toMatch(/^\d{4}-/);
    const ret = attrs('retrieve');
    expect(ret['langfuse.observation.type']).toBe('retriever');
    expect(JSON.parse(String(ret['langfuse.observation.output']))[0]).toMatchObject({ doc_id: 'skills', scores: { vector: 0.7 } });
    expect(attrs('guardrails')['langfuse.observation.type']).toBe('guardrail');
    expect(attrs('chat')['langfuse.session.id']).toBe('sess-1');
  });

  it('posts OTLP JSON with basic auth and the v4 ingestion header; failures resolve to false', async () => {
    const { input } = await answered('Ele usa Go?');
    const fetchImpl = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('{}', { status: 200 }));
    const o = { host: 'https://cloud.langfuse.com/', publicKey: 'pk-lf-1', secretKey: 'sk-lf-2', fetchImpl: fetchImpl as unknown as typeof fetch };
    expect(await exportTrace(o, input, 'sampled')).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://cloud.langfuse.com/api/public/otel/v1/traces');
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${btoa('pk-lf-1:sk-lf-2')}`);
    expect(headers['x-langfuse-ingestion-version']).toBe('4');

    const down = { ...o, fetchImpl: (async () => { throw new TypeError('x'); }) as unknown as typeof fetch };
    expect(await exportTrace(down, input, 'sampled')).toBe(false);
  });

  it('sends feedback as a BOOLEAN score on the trace, with the comment masked', async () => {
    const fetchImpl = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('{}', { status: 202 }));
    const o = { host: 'https://cloud.langfuse.com', publicKey: 'p', secretKey: 's', fetchImpl: fetchImpl as unknown as typeof fetch };
    await exportFeedbackScore(o, { requestId: '0b6f3f2e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', rating: 'down', comment: `errado, me liga ${EMAIL}`, env: 'production' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://cloud.langfuse.com/api/public/scores');
    expect(JSON.parse(String(init!.body))).toEqual([
      {
        id: 'feedback-0b6f3f2e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
        traceId: '0b6f3f2e1c2d4e5f8a9b0c1d2e3f4a5b',
        name: 'user-feedback',
        value: 0,
        dataType: 'BOOLEAN',
        comment: 'errado, me liga [email]',
        environment: 'production',
      },
    ]);
  });
});

describe('AI Gateway', () => {
  it('sends cf-aig-authorization only to gateway URLs', () => {
    expect(gatewayHeaders('https://gateway.ai.cloudflare.com/v1/acc/gw/groq', 't')).toEqual({ 'cf-aig-authorization': 'Bearer t' });
    expect(gatewayHeaders('https://api.groq.com/openai/v1', 't')).toEqual({});
    expect(gatewayHeaders('https://gateway.ai.cloudflare.com/v1/acc/gw/groq', undefined)).toEqual({});
  });

  it('passes the gateway id to the Workers AI binding when configured', () => {
    expect(workersAiRunOptions({ AI_GATEWAY_ID: '' })).toEqual({});
    expect(workersAiRunOptions({ AI_GATEWAY_ID: 'jarvis' })).toEqual({ gateway: { id: 'jarvis' } });
  });
});
