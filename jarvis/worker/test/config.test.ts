import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigSchema, flattenSettings, loadConfig } from '../src/config.js';

/** Workers Free: at most 64 variables per Worker, secrets included (a deploy with 75 failed with code 10055). */
const FREE_PLAN_MAX_VARS = 64;

/** The [vars] tables of wrangler.toml, read line by line (only the simple forms this file uses). */
function readVars(section: 'vars' | 'env.local.vars'): Record<string, unknown> {
  const toml = readFileSync(join(import.meta.dirname, '..', 'wrangler.toml'), 'utf8');
  const top: Record<string, unknown> = {};
  const settings: Record<string, string> = {};
  let current: Record<string, unknown> | Record<string, string> | null = null;
  for (const raw of toml.split('\n')) {
    const line = raw.trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      current = header[1] === section ? top : header[1] === `${section}.SETTINGS` ? settings : null;
      continue;
    }
    if (!current || !line || line.startsWith('#')) continue;
    const kv = /^([A-Z0-9_]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line);
    if (!kv) throw new Error(`unparsed line in [${section}]: ${line}`);
    (current as Record<string, string>)[kv[1]!] = kv[2] ?? kv[3] ?? '';
  }
  if (Object.keys(settings).length) top.SETTINGS = settings;
  return top;
}

/** Secrets are optional strings in the schema; every one of them counts toward the limit once it is set. */
const SECRETS = Object.entries(ConfigSchema.shape)
  .filter(([key]) => /(_KEY|_TOKEN|_SECRET|_SALT)$/.test(key))
  .map(([key]) => key);

describe('wrangler.toml vars', () => {
  for (const section of ['vars', 'env.local.vars'] as const) {
    it(`[${section}] parses into a valid configuration through SETTINGS`, () => {
      const vars = readVars(section);
      expect(vars.SETTINGS).toBeTruthy();
      expect(() => loadConfig({ ...vars })).not.toThrow();
    });
  }

  it('production stays under the Workers Free limit of 64 variables, counting every secret', () => {
    const vars = readVars('vars');
    expect(SECRETS.length).toBeGreaterThanOrEqual(9);
    expect(Object.keys(vars).length + SECRETS.length).toBeLessThanOrEqual(FREE_PLAN_MAX_VARS);
  });
});

describe('flattenSettings', () => {
  it('puts SETTINGS keys at the top level, and a top-level var with the same name wins', () => {
    const flat = flattenSettings({ A: '1', SETTINGS: { B: '2', A: 'x', N: 3 } });
    expect(flat).toEqual({ A: '1', B: '2', N: '3' });
  });

  it('leaves an env without SETTINGS as it is, and rejects a SETTINGS that is not an object', () => {
    const env = { A: '1' };
    expect(flattenSettings(env)).toBe(env);
    expect(() => flattenSettings({ SETTINGS: 'x' })).toThrow(/SETTINGS/);
  });
});
