/**
 * npm run build:vendor [-- --check]
 *
 * The one exception to "no build in the deploy" (ADR §3.5, phase 3): the three.js subset the 3D core uses is
 * generated here, committed, and checked by the CI. Writes:
 *
 *   assets/vendor/three-subset.min.js   ESM, minified, only the classes in scripts/vendor/three-subset.js
 *   assets/vendor/three.LICENSE.txt     three.js MIT license (the minified file carries a pointer to it)
 *   assets/img/jarvis-core.svg          the static frame: the scene's own geometry, projected (used with reduced
 *                                       motion, without WebGL, on small or slow devices, and before the 3D loads)
 *
 * --check builds in memory and fails if any committed file differs (the CI runs it), and if the subset grows past
 * the size budget.
 *
 * The bundle is built from three's sources (three/src), not from the prebuilt build/three.module.js, so esbuild can
 * drop what is not used; and the GLSL shader chunks lose their comments, indentation and blank lines (line breaks
 * stay: the GLSL preprocessor needs them). Both are checked below so a three.js update cannot silently break them.
 */
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const JARVIS = join(import.meta.dirname, '..');
const REPO = join(JARVIS, '..');
const require = createRequire(import.meta.url);
// three's "exports" hides package.json: resolve the main entry (build/three.cjs) and go up one level.
const THREE_PKG = dirname(dirname(require.resolve('three')));
const THREE_VERSION = (JSON.parse(await readFile(join(THREE_PKG, 'package.json'), 'utf8')) as { version: string }).version;

/** Ceiling from the phase 3 spec: the subset may not pass ~135 KB gzip. */
export const GZIP_BUDGET = 135_000;

const OUT = {
  vendor: 'assets/vendor/three-subset.min.js',
  license: 'assets/vendor/three.LICENSE.txt',
  frame: 'assets/img/jarvis-core.svg',
};

/** Strips comments, indentation and blank lines from the GLSL inside a .glsl.js module. Keeps every line break. */
export function stripGlsl(source: string, file = 'glsl'): string {
  return source.replace(/`([\s\S]*?)`/g, (_m, body: string) => {
    if (body.includes('${')) throw new Error(`${file}: template interpolation in GLSL; the stripper does not handle it`);
    if (/\\\s*$/m.test(body)) throw new Error(`${file}: GLSL line continuation; the stripper does not handle it`);
    const lines = body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter(Boolean);
    return `\`${lines.join('\n')}\n\``;
  });
}

async function buildVendor(): Promise<string> {
  const src = join(THREE_PKG, 'src', 'Three.js');
  const result = await esbuild.build({
    entryPoints: [join(JARVIS, 'scripts', 'vendor', 'three-subset.js')],
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2020',
    write: false,
    legalComments: 'none',
    banner: {
      js: `/*! three.js ${THREE_VERSION}, subset for daksonc.github.io (jarvis/scripts/build-vendor.ts). MIT License, Copyright © 2010-2025 three.js authors: see three.LICENSE.txt */`,
    },
    plugins: [
      {
        name: 'three-from-source',
        setup(b) {
          b.onResolve({ filter: /^three$/ }, () => ({ path: src }));
          b.onLoad({ filter: /[\\/]renderers[\\/]shaders[\\/].*\.glsl\.js$/ }, async (a) => ({
            contents: stripGlsl(await readFile(a.path, 'utf8'), a.path),
            loader: 'js',
          }));
        },
      },
    ],
  });
  return `${new TextDecoder().decode(result.outputFiles[0]!.contents).trimEnd()}\n`;
}

/** Projects the scene's geometry (assets/js/scene-3d.js) with the scene's camera and pose, as SVG lines. */
async function buildFrame(): Promise<string> {
  // three ships no types and @types/three would be one more dependency for four calls: a minimal shape is enough.
  const spec = 'three';
  const THREE = (await import(spec)) as {
    PerspectiveCamera: new (fov: number, aspect: number, near: number, far: number) => {
      position: { z: number };
      updateMatrixWorld(): void;
      updateProjectionMatrix(): void;
    };
    Matrix4: new () => { makeRotationFromEuler(e: unknown): unknown };
    Euler: new (x: number, y: number, z: number) => unknown;
    Vector3: new (x?: number, y?: number, z?: number) => { applyMatrix4(m: unknown): { project(c: unknown): { x: number; y: number } } };
  };
  const { buildCoreGeometry, CORE } = (await import(pathToFileURL(join(REPO, 'assets/js/scene-3d.js')).href)) as {
    buildCoreGeometry: () => Record<'outer' | 'inner' | 'rays', { getAttribute(n: string): { array: ArrayLike<number> } }>;
    CORE: { camera: { fov: number; z: number }; pose: { x: number; y: number } };
  };
  const geo = buildCoreGeometry();
  const camera = new THREE.PerspectiveCamera(CORE.camera.fov, 1, 0.1, 100);
  camera.position.z = CORE.camera.z;
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const pose = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(CORE.pose.x, CORE.pose.y, 0));
  const S = 200;
  const r = (n: number) => Math.round(n * 10) / 10;
  const path = (key: 'outer' | 'inner' | 'rays') => {
    const a = geo[key].getAttribute('position').array;
    const parts: string[] = [];
    for (let i = 0; i < a.length; i += 6) {
      const p = [0, 3].map((o) => new THREE.Vector3(a[i + o], a[i + o + 1], a[i + o + 2]).applyMatrix4(pose).project(camera));
      parts.push(`M${r(((p[0]!.x + 1) / 2) * S)} ${r(((1 - p[0]!.y) / 2) * S)}L${r(((p[1]!.x + 1) / 2) * S)} ${r(((1 - p[1]!.y) / 2) * S)}`);
    }
    return parts.join('');
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" fill="none" stroke="#fff" stroke-linecap="round">`,
    '<!-- Static frame of the J.A.R.V.I.S. core, generated from assets/js/scene-3d.js by jarvis/scripts/build-vendor.ts. Used as a CSS mask, so it takes the theme color. -->',
    `<path stroke-width="0.9" d="${path('outer')}"/>`,
    `<path stroke-width="0.7" stroke-opacity="0.65" d="${path('inner')}"/>`,
    `<path stroke-width="0.6" stroke-opacity="0.5" d="${path('rays')}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

async function main() {
  const check = process.argv.includes('--check');
  const vendor = await buildVendor();
  const gz = gzipSync(vendor, { level: 9 }).length;
  if (gz > GZIP_BUDGET) throw new Error(`three-subset is ${gz} bytes gzip, over the ${GZIP_BUDGET} budget`);

  // The frame imports scene-3d.js, which imports the vendor file: write it first (or, in --check, compare first).
  const files: Array<[string, string | (() => Promise<string>)]> = [
    [OUT.vendor, vendor],
    [OUT.license, await readFile(join(THREE_PKG, 'LICENSE'), 'utf8')],
    [OUT.frame, buildFrame],
  ];
  const stale: string[] = [];
  for (const [rel, make] of files) {
    const want = typeof make === 'string' ? make : await make();
    const path = join(REPO, rel);
    const have = await readFile(path, 'utf8').catch(() => null);
    if (have === want) continue;
    if (check) stale.push(rel);
    else {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, want);
    }
  }
  const sizes = `three ${THREE_VERSION} subset: ${vendor.length} bytes, ${gz} gzip (budget ${GZIP_BUDGET})`;
  if (stale.length) {
    console.error(`build-vendor: out of date (run npm run build:vendor): ${stale.join(', ')}`);
    process.exit(1);
  }
  console.log(`build-vendor: ${sizes}; ${check ? 'up to date' : 'written'}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
