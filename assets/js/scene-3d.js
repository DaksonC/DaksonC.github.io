/*
 * The J.A.R.V.I.S. core (ADR-001 §3.5, phase 3): a wireframe icosahedron with an inner one and short "data lines"
 * around it, drawn only with lines in the theme's colors, like an old terminal showing the future. No textures, no
 * models, no lights. Loaded by assets/js/scene.js with import() only when it is allowed and visible.
 *
 * buildCore() is also run by jarvis/scripts/build-vendor.ts, in Node, to draw the static frame
 * (assets/img/jarvis-core.svg) from the same geometry: what the static version shows is this scene, frozen.
 */
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from '../vendor/three-subset.min.js';

/** Everything that defines the picture. The static frame uses the same numbers. */
export const CORE = {
  seed: 7,
  outer: { radius: 1, detail: 1 },
  inner: { radius: 0.5, detail: 0 },
  rays: 48,
  camera: { fov: 35, z: 5.8 },
  /** The pose of the static frame. */
  pose: { x: 0.35, y: 0.55 },
  /** Radians per second. */
  speed: { idle: 0.22, waiting: 0.22, streaming: 1.1, refused: 0.22 },
  maxFps: 30,
  maxPixelRatio: 1.5,
};

/** Small seeded PRNG (mulberry32): the same rays in the browser and in the static frame. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Geometries only (no materials): outer and inner shells as edges, and the rays as line segments. */
export function buildCoreGeometry() {
  const outer = new EdgesGeometry(new IcosahedronGeometry(CORE.outer.radius, CORE.outer.detail));
  const inner = new EdgesGeometry(new IcosahedronGeometry(CORE.inner.radius, CORE.inner.detail));
  const rnd = random(CORE.seed);
  const points = [];
  for (let i = 0; i < CORE.rays; i++) {
    // Uniform direction on the sphere.
    const z = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    const d = [r * Math.cos(a), r * Math.sin(a), z];
    const start = 1.15 + rnd() * 0.2;
    const end = start + 0.1 + rnd() * 0.3;
    points.push(d[0] * start, d[1] * start, d[2] * start, d[0] * end, d[1] * end, d[2] * end);
  }
  const rays = new BufferGeometry();
  rays.setAttribute('position', new Float32BufferAttribute(points, 3));
  return { outer, inner, rays };
}

function cssColor(el, name, fallback) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  try {
    return new Color(v || fallback);
  } catch {
    return new Color(fallback);
  }
}

/**
 * Starts the scene inside `host` (a sized, aria-hidden box). Returns { setState, pause, resume, dispose }.
 * Throws if WebGL is unavailable: the caller keeps the static frame.
 */
export function createScene(host) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CORE.maxPixelRatio));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'jarvis-scene-canvas';

  const scene = new Scene();
  const camera = new PerspectiveCamera(CORE.camera.fov, 1, 0.1, 100);
  camera.position.z = CORE.camera.z;

  const fg = cssColor(host, '--fg', '#33ff66');
  const accent = cssColor(host, '--accent', '#ffcc00');
  const geo = buildCoreGeometry();
  const mat = {
    outer: new LineBasicMaterial({ color: fg, transparent: true, opacity: 0.9 }),
    // A second, slightly larger copy added on top: the phosphor glow, without a post-processing pass.
    glow: new LineBasicMaterial({ color: fg, transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false }),
    inner: new LineBasicMaterial({ color: fg, transparent: true, opacity: 0.6 }),
    rays: new LineBasicMaterial({ color: fg, transparent: true, opacity: 0.45 }),
  };
  const group = new Group();
  const outer = new LineSegments(geo.outer, mat.outer);
  const glow = new LineSegments(geo.outer, mat.glow);
  glow.scale.setScalar(1.035);
  const inner = new LineSegments(geo.inner, mat.inner);
  const rays = new LineSegments(geo.rays, mat.rays);
  group.add(outer, glow, inner, rays);
  group.rotation.set(CORE.pose.x, CORE.pose.y, 0);
  scene.add(group);

  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  host.append(canvas);

  let state = 'idle';
  let speed = CORE.speed.idle;
  let refusedUntil = 0;
  let frame = 0;
  let last = 0;
  let t = 0;
  let running = false;

  function paint(color) {
    for (const m of Object.values(mat)) m.color.copy(color);
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < 1000 / CORE.maxFps - 1) return; // at most 30 frames per second
    const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    t += dt;
    // Eases toward the target speed: no jumps.
    speed += (CORE.speed[state] - speed) * Math.min(1, dt * 3);
    group.rotation.y += speed * dt;
    inner.rotation.y -= speed * 1.6 * dt;
    inner.rotation.x += speed * 0.7 * dt;
    rays.rotation.y -= speed * 0.35 * dt;
    // Waiting for the first token: a slow 1 Hz breath of the size, far below 3 flashes per second.
    const breath = state === 'waiting' ? 1 + 0.05 * Math.sin(t * Math.PI * 2) : 1;
    group.scale.setScalar(breath);
    if (refusedUntil && now > refusedUntil) {
      refusedUntil = 0;
      paint(fg);
      state = 'idle';
    }
    renderer.render(scene, camera);
  }

  function resume() {
    if (running) return;
    running = true;
    last = 0;
    frame = requestAnimationFrame(tick);
  }

  function pause() {
    running = false;
    cancelAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  renderer.render(scene, camera);
  resume();

  return {
    canvas,
    setState(next) {
      if (next === 'refused') {
        // One color change for a moment (not a flash), then back to the theme color.
        state = 'refused';
        paint(accent);
        refusedUntil = performance.now() + 2400;
        return;
      }
      if (refusedUntil) return;
      state = next === 'waiting' || next === 'streaming' ? next : 'idle';
    },
    pause,
    resume,
    dispose() {
      pause();
      window.removeEventListener('resize', resize);
      for (const g of Object.values(geo)) g.dispose();
      for (const m of Object.values(mat)) m.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
