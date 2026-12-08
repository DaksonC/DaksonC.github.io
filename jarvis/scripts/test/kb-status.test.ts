import { describe as group, expect, it } from 'vitest';
import { compareKb, describe } from '../kb-status.js';

group('kb:status (phase 5): is the deployed knowledge base this one?', () => {
  it('in sync, behind or unknown, from the public /health only', () => {
    expect(compareKb('be9cb6f0ec97', { kb_version: 'be9cb6f0ec97' }).state).toBe('in_sync');
    const behind = compareKb('be9cb6f0ec97', { kb_version: '647daca61b47', kb_updated_at: '2026-12-08T09:49:09.900Z' });
    expect(behind).toEqual({ state: 'behind', local: 'be9cb6f0ec97', deployed: '647daca61b47', updated_at: '2026-12-08T09:49:09.900Z' });
    expect(describe(behind)).toMatch(/647daca61b47[\s\S]*be9cb6f0ec97[\s\S]*deploy/);
    expect(compareKb('x', { kb_version: null }).state).toBe('behind');
    expect(compareKb('x', null, 'HTTP 503')).toEqual({ state: 'unknown', local: 'x', reason: 'HTTP 503' });
  });
});
