import type { Config, ProviderName } from '../config.js';
import type { AiLike } from '../env.js';
import { MockProvider } from './mock.js';
import { OpenAiCompatibleProvider } from './openai-compatible.js';
import type { LlmProvider } from './types.js';
import { WorkersAiProvider } from './workers-ai.js';

export type ModelSize = 'small' | 'large';

/**
 * AI Gateway (ADR §3.8) is configuration only: point GROQ_BASE_URL at
 * https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_id}/groq and set AI_GATEWAY_ID for the Workers AI
 * binding. An authenticated gateway also needs AI_GATEWAY_TOKEN, sent only to gateway URLs.
 * Gemini stays direct: the gateway documents only Gemini's native API, not the OpenAI-compatible one used here.
 */
export function gatewayHeaders(baseUrl: string, token: string | undefined): Record<string, string> {
  return token && baseUrl.startsWith('https://gateway.ai.cloudflare.com/') ? { 'cf-aig-authorization': `Bearer ${token}` } : {};
}

export function workersAiRunOptions(config: Pick<Config, 'AI_GATEWAY_ID'>) {
  return config.AI_GATEWAY_ID ? { gateway: { id: config.AI_GATEWAY_ID } } : {};
}

/**
 * Builds the provider chain for a role from config. Providers that cannot run (no API key, no AI binding)
 * are skipped and reported, so a missing secret degrades to the next fallback instead of failing.
 */
export function buildProviders(
  names: readonly ProviderName[],
  size: ModelSize,
  config: Config,
  ai: AiLike | undefined,
): { providers: LlmProvider[]; skipped: string[] } {
  const providers: LlmProvider[] = [];
  const skipped: string[] = [];
  const tools = (name: ProviderName) => config.TOOL_CALLING_PROVIDERS.includes(name);
  for (const name of names) {
    switch (name) {
      case 'groq':
        if (!config.GROQ_API_KEY) skipped.push('groq: GROQ_API_KEY not set');
        else
          providers.push(
            new OpenAiCompatibleProvider({
              name,
              baseUrl: config.GROQ_BASE_URL,
              apiKey: config.GROQ_API_KEY,
              extraHeaders: gatewayHeaders(config.GROQ_BASE_URL, config.AI_GATEWAY_TOKEN),
              model: size === 'small' ? config.GROQ_MODEL_SMALL : config.GROQ_MODEL_LARGE,
              extraBody: size === 'large' ? config.GROQ_LARGE_EXTRA_BODY : config.GROQ_SMALL_EXTRA_BODY,
              supportsTools: tools(name),
            }),
          );
        break;
      case 'gemini':
        if (!config.GEMINI_API_KEY) skipped.push('gemini: GEMINI_API_KEY not set');
        else
          providers.push(
            new OpenAiCompatibleProvider({
              name,
              baseUrl: config.GEMINI_BASE_URL,
              apiKey: config.GEMINI_API_KEY,
              extraHeaders: gatewayHeaders(config.GEMINI_BASE_URL, config.AI_GATEWAY_TOKEN),
              model: size === 'small' ? config.GEMINI_MODEL_SMALL : config.GEMINI_MODEL_LARGE,
              supportsTools: tools(name),
            }),
          );
        break;
      case 'ollama':
        providers.push(
          new OpenAiCompatibleProvider({
            name,
            baseUrl: config.OLLAMA_BASE_URL,
            model: size === 'small' ? config.OLLAMA_MODEL_SMALL : config.OLLAMA_MODEL_LARGE,
            supportsTools: tools(name),
          }),
        );
        break;
      case 'workers-ai':
        if (!ai) skipped.push('workers-ai: no AI binding');
        else
          providers.push(
            new WorkersAiProvider(ai, size === 'small' ? config.WORKERS_AI_MODEL_SMALL : config.WORKERS_AI_MODEL_LARGE, workersAiRunOptions(config), config.WORKERS_AI_EXTRA_BODY),
          );
        break;
      case 'mock':
        providers.push(new MockProvider(0.5, tools(name)));
        break;
    }
  }
  return { providers, skipped };
}
