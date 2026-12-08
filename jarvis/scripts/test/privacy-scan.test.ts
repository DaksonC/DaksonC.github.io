import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanPaths } from '../privacy-scan.js';

const FIX = join(import.meta.dirname, '..', '__fixtures__');
const KNOWLEDGE = join(import.meta.dirname, '..', '..', 'knowledge');
const opts = { allowedEmails: ['daksonc@gmail.com'], privateTerms: ['Fulano Beltrano', 'Escola Imaginária'] };

describe('privacy scan', () => {
  it('fails on a file with forbidden data and reports every rule', async () => {
    const report = await scanPaths([join(FIX, 'forbidden.md')], opts);
    const rules = new Set(report.findings.map((f) => f.rule));
    for (const rule of ['address', 'cep', 'phone', 'cpf', 'email', 'health', 'finance', 'private-term']) {
      expect(rules, `rule ${rule}`).toContain(rule);
    }
  });

  it('masks private terms in the report', async () => {
    const report = await scanPaths([join(FIX, 'forbidden.md')], opts);
    const terms = report.findings.filter((f) => f.rule === 'private-term').map((f) => f.match);
    expect(terms.join(' ')).not.toContain('Beltrano');
  });

  it('passes on a clean file (allowed email, numbers that are not phones)', async () => {
    const report = await scanPaths([join(FIX, 'clean.md')], opts);
    expect(report.findings).toEqual([]);
  });

  it('passes on the real knowledge base', async () => {
    const report = await scanPaths([KNOWLEDGE], { allowedEmails: ['daksonc@gmail.com'], privateTerms: [] });
    expect(report.files).toBeGreaterThan(0);
    expect(report.findings).toEqual([]);
  });
});
