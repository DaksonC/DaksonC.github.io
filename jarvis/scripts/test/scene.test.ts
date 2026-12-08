import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { GZIP_BUDGET, stripGlsl } from '../build-vendor.js';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFile(join(REPO, p), 'utf8');

type Env = { webgl: boolean; reducedMotion: boolean; saveData: boolean; animationsOff: boolean; effectsOff: boolean; smallScreen: boolean; cores: number };
const sandbox: { JarvisScene?: { decide: (e: Env) => { mode: string; reason: string } } } = {};
runInNewContext(readFileSync(join(REPO, 'assets/js/scene.js'), 'utf8'), sandbox);
const decide = sandbox.JarvisScene!.decide;
const OK: Env = { webgl: true, reducedMotion: false, saveData: false, animationsOff: false, effectsOff: false, smallScreen: false, cores: 8 };

describe('3D load decision (assets/js/scene.js)', () => {
  it('animates only when everything allows it', () => {
    expect(decide(OK)).toEqual({ mode: 'animate', reason: 'ok' });
  });
  it.each([
    ['reducedMotion', true, 'reduced-motion'],
    ['saveData', true, 'save-data'],
    ['webgl', false, 'no-webgl'],
    ['smallScreen', true, 'small-screen'],
    ['cores', 4, 'few-cores'],
    ['cores', 2, 'few-cores'],
    ['animationsOff', true, 'animations-off'],
    ['effectsOff', true, 'effects-off'],
  ] as const)('%s=%s -> static (%s)', (key, value, reason) => {
    expect(decide({ ...OK, [key]: value })).toEqual({ mode: 'static', reason });
  });
  it('reduced motion wins over everything, and WebGL is checked last (creating a context costs)', () => {
    expect(decide({ ...OK, reducedMotion: true, webgl: false, saveData: true }).reason).toBe('reduced-motion');
    let probed = false;
    const lazy = { ...OK, cores: 2, get webgl() { probed = true; return true; } };
    expect(decide(lazy).reason).toBe('few-cores');
    expect(probed).toBe(false);
  });
  it('unknown core count does not block', () => {
    expect(decide({ ...OK, cores: undefined as unknown as number }).mode).toBe('animate');
  });
});

describe('three.js stays off the critical path', () => {
  it.each(['index.html', 'pt/index.html'])('%s loads only scene.js (deferred), never three or scene-3d', async (page) => {
    const html = await read(page);
    expect(html).toMatch(/<script src="(\.\.\/)?assets\/js\/scene\.js" defer><\/script>/);
    expect(html).not.toMatch(/three-subset|scene-3d|modulepreload/);
    // The hero box is decorative.
    expect(html).toContain('<div class="jarvis-scene jarvis-scene--hero" aria-hidden="true"></div>');
  });
  it('scene.js loads the module with import() after `load`, in an idle callback', async () => {
    const js = await read('assets/js/scene.js');
    expect(js).toMatch(/addEventListener\('load', whenIdle/);
    expect(js).toContain('requestIdleCallback');
    expect(js).toContain('IntersectionObserver');
    expect(js).toContain('import(moduleUrl)');
    expect(js).toMatch(/visibilitychange/);
  });
  it('scene-3d.js caps the pixel ratio at 1.5 and the frame rate at 30, and disposes of everything', async () => {
    const js = await read('assets/js/scene-3d.js');
    expect(js).toContain('maxFps: 30');
    expect(js).toContain('maxPixelRatio: 1.5');
    for (const call of ['g.dispose()', 'm.dispose()', 'renderer.dispose()', 'forceContextLoss()']) expect(js).toContain(call);
    expect(js).toContain("setAttribute('aria-hidden', 'true')");
    // No pulse faster than 3 per second (WCAG 2.3.1): the only periodic change is a 1 Hz breath.
    expect(js).toMatch(/Math\.sin\(t \* Math\.PI \* 2\)/);
  });
});

describe('vendor subset (npm run build:vendor; the CI runs --check)', () => {
  it('is within the gzip budget, carries the license pointer, and the license is there', async () => {
    const vendor = await read('assets/vendor/three-subset.min.js');
    expect(gzipSync(vendor, { level: 9 }).length).toBeLessThanOrEqual(GZIP_BUDGET);
    expect(vendor.startsWith('/*! three.js 0.187.0')).toBe(true);
    expect(vendor).toContain('three.LICENSE.txt');
    expect(await read('assets/vendor/three.LICENSE.txt')).toMatch(/The MIT License[\s\S]*three\.js authors/);
  });
  it('the three version is pinned', async () => {
    const pkg = JSON.parse(await read('jarvis/package.json')) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies.three).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devDependencies.esbuild).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('the static frame is the generated SVG', async () => {
    const svg = await read('assets/img/jarvis-core.svg');
    expect(svg).toContain('generated from assets/js/scene-3d.js');
    expect(svg.match(/<path /g)).toHaveLength(3);
  });
  it('stripGlsl drops comments and indentation, keeps line breaks, refuses what it cannot handle', () => {
    expect(stripGlsl('export default /* glsl */`\n  #ifdef X // c\n    a = b; /* d */\n\n  #endif\n`;')).toBe('export default /* glsl */`#ifdef X\na = b;\n#endif\n`;');
    expect(() => stripGlsl('`a ${b}`')).toThrow(/interpolation/);
    expect(() => stripGlsl('`#define A \\\n 1`')).toThrow(/continuation/);
  });
});
