import type { z } from 'zod';
import type { Attempt, Tokens } from '../schemas.js';
import { estimateTokens, type ChatMessage, type LlmProvider, type ToolSpec } from './types.js';

/**
 * A model call whose only acceptable output is one of a few closed schemas (ADR §3.5: "o LLM escolhe, o site
 * renderiza"). Used by set_page_view and by the job-match pipeline.
 *
 * - Providers with tool calling (TOOL_CALLING_PROVIDERS) get `tools` and must call one; the others get JSON mode
 *   with the same JSON Schemas in the prompt and must answer {"tool": ..., "arguments": ...}.
 * - The arguments are validated with Zod. An invalid answer gets exactly one more try, with the validation error;
 *   a second invalid answer ends the call as `invalid` (the caller then says it could not and offers the buttons).
 * - A provider that fails (HTTP error, timeout) is skipped for the next one; that is a fallback, not a retry.
 * - The model's text is never used: only validated arguments leave this function.
 */
export interface StructuredTool<T = unknown> {
  spec: ToolSpec;
  schema: z.ZodType<T>;
}

export type StructuredResult =
  | { status: 'ok'; tool: string; value: unknown }
  | { status: 'invalid'; error: string }
  | { status: 'error'; error: string };

export interface StructuredCall {
  result: StructuredResult;
  provider: string | null;
  model: string | null;
  /** tools: native tool calling; json: JSON mode fallback. */
  mode: 'tools' | 'json' | null;
  attempts: Attempt[];
  usage: Tokens | null;
}

export interface StructuredOptions {
  messages: ChatMessage[];
  tools: StructuredTool[];
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
  /** Invalid answers accepted before giving up (1 = one retry). */
  maxRetries?: number;
}

export const JSON_MODE_MARKER = 'Tool calling is not available in this conversation.';

function jsonModeInstruction(tools: readonly StructuredTool[]): string {
  return [
    JSON_MODE_MARKER,
    'Reply with exactly one JSON object and nothing else: {"tool": "<name>", "arguments": { ... }}.',
    'The tools and the JSON Schema of their arguments:',
    ...tools.map((t) => `- ${t.spec.name}: ${t.spec.description}\n  arguments schema: ${JSON.stringify(t.spec.parameters)}`),
  ].join('\n');
}

export function extractJsonObject(text: string): unknown {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return undefined;
  try {
    return JSON.parse(m[0]);
  } catch {
    return undefined;
  }
}

function addUsage(a: Tokens | null, b: Tokens | null): Tokens | null {
  if (!a) return b;
  if (!b) return a;
  return { input: a.input + b.input, output: a.output + b.output, estimated: a.estimated || b.estimated };
}

/** Validates one candidate call against the tools. Returns the clean value or an error to feed back to the model. */
function check(tools: readonly StructuredTool[], name: string, args: unknown): { ok: true; tool: string; value: unknown } | { ok: false; error: string } {
  const tool = tools.find((t) => t.spec.name === name);
  if (!tool) return { ok: false, error: `unknown tool "${String(name).slice(0, 40)}"; use one of ${tools.map((t) => t.spec.name).join(', ')}` };
  const parsed = tool.schema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    return { ok: false, error: `invalid arguments for ${name}: ${issues.join('; ')}` };
  }
  return { ok: true, tool: name, value: parsed.data };
}

export async function callStructured(providers: readonly LlmProvider[], opts: StructuredOptions): Promise<StructuredCall> {
  const out: StructuredCall = { result: { status: 'error', error: 'no provider' }, provider: null, model: null, mode: null, attempts: [], usage: null };
  const maxRetries = opts.maxRetries ?? 1;
  let invalid = 0;
  let lastInvalid = '';

  for (const provider of providers) {
    const mode: 'tools' | 'json' = provider.supportsTools ? 'tools' : 'json';
    const base: ChatMessage[] =
      mode === 'tools'
        ? opts.messages
        : [{ role: 'system', content: `${opts.messages[0]?.content ?? ''}\n\n${jsonModeInstruction(opts.tools)}` }, ...opts.messages.slice(1)];
    let messages = base;

    for (;;) {
      const started = Date.now();
      const attempt: Attempt = { provider: provider.name, model: provider.model, ok: false, ms: 0 };
      out.attempts.push(attempt);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
      let text = '';
      let call: { name: string; arguments: string } | null = null;
      let usage: Tokens | null = null;
      try {
        for await (const ev of provider.stream({
          messages,
          maxTokens: opts.maxTokens,
          temperature: opts.temperature,
          json: mode === 'json',
          ...(mode === 'tools' ? { tools: opts.tools.map((t) => t.spec), toolChoice: 'required' as const } : {}),
          signal: controller.signal,
        })) {
          if (ev.type === 'text') text += ev.text;
          else if (ev.type === 'usage') usage = ev.usage;
          else if (ev.type === 'tool_call' && !call) call = { name: ev.name, arguments: ev.arguments };
        }
        if (controller.signal.aborted) throw new Error('timeout');
      } catch (err) {
        clearTimeout(timer);
        attempt.error = controller.signal.aborted ? 'timeout' : (err instanceof Error ? err.message : String(err)).slice(0, 200);
        attempt.ms = Date.now() - started;
        out.usage = addUsage(out.usage, usage);
        break; // provider failed: next provider
      }
      clearTimeout(timer);
      attempt.ms = Date.now() - started;
      out.usage = addUsage(
        out.usage,
        usage ?? {
          input: messages.reduce((n, m) => n + estimateTokens(m.content), 0),
          output: estimateTokens(text + (call?.arguments ?? '')),
          estimated: true,
        },
      );
      out.provider = provider.name;
      out.model = provider.model;
      out.mode = mode;

      // Tool call, or (models that answer in text anyway) {"tool": ..., "arguments": ...} in the text.
      let verdict: ReturnType<typeof check>;
      if (call) {
        let args: unknown;
        try {
          args = call.arguments.trim() ? JSON.parse(call.arguments) : {};
        } catch {
          args = undefined;
        }
        verdict = args === undefined ? { ok: false, error: 'the arguments are not valid JSON' } : check(opts.tools, call.name, args);
      } else {
        const obj = extractJsonObject(text) as { tool?: unknown; arguments?: unknown } | undefined;
        verdict =
          obj && typeof obj === 'object' && typeof obj.tool === 'string'
            ? check(opts.tools, obj.tool, obj.arguments ?? {})
            : { ok: false, error: 'no tool call and no {"tool": ..., "arguments": ...} object' };
      }

      if (verdict.ok) {
        attempt.ok = true;
        out.result = { status: 'ok', tool: verdict.tool, value: verdict.value };
        return out;
      }
      attempt.error = `invalid: ${verdict.error}`.slice(0, 200);
      lastInvalid = verdict.error;
      invalid++;
      if (invalid > maxRetries) {
        out.result = { status: 'invalid', error: lastInvalid };
        return out;
      }
      // One more try, same provider, with the reason. The model's previous text is not echoed back.
      messages = [
        ...base,
        {
          role: 'user',
          content: `Your previous answer was rejected: ${verdict.error}. Call exactly one tool, using only the allowed values.`,
        },
      ];
    }
  }
  out.result = invalid ? { status: 'invalid', error: lastInvalid } : { status: 'error', error: out.attempts.map((a) => `${a.provider}(${a.error ?? 'error'})`).join(', ') || 'no provider' };
  return out;
}
