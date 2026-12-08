import { termOverlap } from '../../../shared/text.js';
import { NOT_DOCUMENTED_TOKEN } from '../prompt.js';
import { REWRITE_MARKER } from '../rewrite.js';
import { CLASSIFY_MARKER, EXTRACT_MARKER } from '../match/pipeline.js';
import { lexicalRequirements, sanitizeJob } from '../match/sanitize.js';
import { lexicalView } from '../view-intent.js';
import { VIEW_MARKER } from '../view-tool.js';
import { estimateTokens, type CompletionRequest, type LlmProvider, type StreamEvent } from './types.js';

/**
 * Offline, deterministic generator for local development and offline evals (GENERATION_PROVIDERS=mock).
 * It is extractive: it answers with the first sentences of the document that best overlaps the question,
 * cites it, and says NOT_DOCUMENTED when the overlap is weak. It never sees the system prompt's rules, so it
 * says nothing about answer quality of a real model; it exercises the pipeline end to end.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-extractive';

  constructor(
    private readonly minOverlap = 0.5,
    readonly supportsTools = false,
  ) {}

  async *stream(req: CompletionRequest): AsyncGenerator<StreamEvent> {
    const prompt = req.messages.at(-1)?.content ?? '';
    const system = req.messages[0]?.content ?? '';
    if (system.startsWith(VIEW_MARKER)) {
      // set_page_view: keywords stand in for the model (view-intent.ts), as a tool call or in JSON mode.
      const message = /<message>([\s\S]*?)<\/message>/.exec(req.messages[1]?.content ?? '')?.[1] ?? '';
      const call = lexicalView(message);
      const input = req.messages.reduce((n, m) => n + estimateTokens(m.content), 0);
      if (req.tools && this.supportsTools) yield { type: 'tool_call', name: call.tool, arguments: JSON.stringify(call.args) };
      else yield { type: 'text', text: JSON.stringify({ tool: call.tool, arguments: call.args }) };
      yield { type: 'usage', usage: { input, output: 30, estimated: true } };
      return;
    }
    if (system.startsWith(EXTRACT_MARKER) || system.startsWith(CLASSIFY_MARKER)) {
      // Job match: keywords and lexical overlap stand in for the models, in the same closed schemas.
      const user = req.messages[1]?.content ?? '';
      const call = system.startsWith(EXTRACT_MARKER) ? this.extract(user) : this.classifyRequirements(user);
      const input = req.messages.reduce((n, m) => n + estimateTokens(m.content), 0);
      if (req.tools && this.supportsTools) yield { type: 'tool_call', name: call.tool, arguments: JSON.stringify(call.args) };
      else yield { type: 'text', text: JSON.stringify({ tool: call.tool, arguments: call.args }) };
      yield { type: 'usage', usage: { input, output: estimateTokens(JSON.stringify(call.args)), estimated: true } };
      return;
    }
    const isRewrite = req.messages[0]?.content.startsWith(REWRITE_MARKER) ?? false;
    const output = req.json ? '{"intent":"career","topic":null}' : isRewrite ? this.rewrite(prompt) : this.answer(prompt);
    for (const piece of output.match(/\S+\s*/g) ?? []) {
      if (req.signal.aborted) return;
      yield { type: 'text', text: piece };
    }
    const input = req.messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    yield { type: 'usage', usage: { input, output: estimateTokens(output), estimated: true } };
  }

  private extract(user: string) {
    const job = /<job>\n?([\s\S]*?)\n?<\/job>/.exec(user)?.[1] ?? '';
    return { tool: 'list_requirements', args: { requirements: lexicalRequirements(sanitizeJob(job), 15) } };
  }

  /** atende when a document under the requirement covers most of its terms, parcial for some, else nao_atende. */
  private classifyRequirements(user: string) {
    const results = [...user.matchAll(/<requirement id="(\d+)"[^>]*>([\s\S]*?)<\/requirement>\s*<evidence for="\1">([\s\S]*?)<\/evidence>/g)].map((m) => {
      const text = m[2]!;
      let best: { n: number; score: number } | null = null;
      for (const d of m[3]!.matchAll(/<document n="(\d+)"[^>]*>([\s\S]*?)<\/document>/g)) {
        const score = termOverlap(text, d[2]!);
        if (!best || score > best.score) best = { n: Number(d[1]), score };
      }
      const status = !best || best.score < 0.34 ? 'nao_atende' : best.score >= this.minOverlap ? 'atende' : 'parcial';
      return { id: Number(m[1]), status, citations: status === 'nao_atende' || !best ? [] : [best.n] };
    });
    return { tool: 'classify_requirements', args: { results } };
  }

  /** Lexical stand-in for follow-up rewriting: the previous user turn followed by the new message. */
  private rewrite(prompt: string): string {
    const message = /<message>([\s\S]*?)<\/message>/.exec(prompt)?.[1]?.trim() ?? '';
    const turns = [...prompt.matchAll(/<turn role="user">([\s\S]*?)<\/turn>/g)];
    const previous = turns.at(-1)?.[1]?.trim() ?? '';
    return `${previous} ${message}`.replace(/\s+/g, ' ').trim();
  }

  private answer(prompt: string): string {
    const question = /<question>([\s\S]*?)<\/question>/.exec(prompt)?.[1]?.trim() ?? '';
    const docs = [...prompt.matchAll(/<document n="(\d+)"[^>]*>([\s\S]*?)<\/document>/g)].map((m) => {
      const [heading = '', ...rest] = m[2]!.trim().split('\n');
      // The heading path counts for matching (the real model sees it too); the answer quotes only the facts.
      return { n: Number(m[1]), heading, body: rest.join(' ').replace(/\s+/g, ' ').trim() };
    });
    let best: { n: number; body: string; score: number } | null = null;
    for (const d of docs) {
      const score = termOverlap(question, `${d.heading} ${d.body}`);
      if (!best || score > best.score) best = { ...d, score };
    }
    if (!best || best.score < this.minOverlap || !best.body) return NOT_DOCUMENTED_TOKEN;
    // A period followed by a non-space ("J.A.R.V.I.S.", "Node.js") does not end a sentence.
    const sentences = best.body.match(/(?:[^.!?]|[.!?](?=\S))+[.!?]+/g) ?? [best.body];
    return `${sentences.slice(0, 2).join(' ').trim()} [${best.n}]`;
  }
}
