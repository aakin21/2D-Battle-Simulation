// Render cost benchmark (not a pass/fail test): a 1000 vs 1000 battle, drawn every step by
// several renderers at once (FX off/on, zoom levels, bars), each into a counting 2D context.
// Reports ms of JS work per render() and per minimap render, canvas calls and state changes per
// frame (and how many state changes set the value already set), and bytes allocated per render.
// Build: esbuild bench-render.ts --bundle --platform=node --loader:.png=dataurl --outfile=out/bench-render.js
// Run:   node --expose-gc --max-semi-space-size=256 out/bench-render.js [seconds]
import './fakedom';
import { Renderer } from '../../src/rendering/Renderer';
import { MinimapRenderer } from '../../src/rendering/MinimapRenderer';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { BATTLE_CONFIG } from '../../src/types/types';

(globalThis as any).__fakeImagesLoad = true; // sprites and art take their real paths
console.warn = () => {};

// --- A counting 2D context ---
const STATE = [
  'fillStyle', 'strokeStyle', 'globalAlpha', 'lineWidth', 'font', 'textAlign', 'textBaseline',
  'imageSmoothingEnabled', 'imageSmoothingQuality', 'globalCompositeOperation', 'lineJoin', 'lineCap',
] as const;
const CALLS = [
  'fillRect', 'strokeRect', 'clearRect', 'drawImage', 'beginPath', 'closePath', 'moveTo', 'lineTo',
  'rect', 'arc', 'ellipse', 'fill', 'stroke', 'fillText', 'strokeText', 'save', 'restore',
  'translate', 'rotate', 'scale', 'setTransform', 'resetTransform', 'setLineDash', 'putImageData',
  'quadraticCurveTo', 'bezierCurveTo', 'clip',
] as const;
type Stats = Record<string, number>;
const newStats = (): Stats => Object.fromEntries([...CALLS, ...STATE, ...STATE.map((s) => s + '=same')].map((k) => [k, 0]));

function countingContext(canvas: any): any {
  const stats = newStats();
  const values: Record<string, unknown> = {
    fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, lineWidth: 1, font: '10px sans-serif',
    textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
    globalCompositeOperation: 'source-over', lineJoin: 'miter', lineCap: 'butt',
  };
  const ctx: any = { canvas, __stats: stats };
  for (const c of CALLS) ctx[c] = () => { stats[c]++; };
  for (const s of STATE) {
    const same = s + '=same';
    Object.defineProperty(ctx, s, {
      get: () => values[s],
      set: (v) => { stats[s]++; if (values[s] === v) stats[same]++; values[s] = v; },
    });
  }
  const imageData = (w: number, h: number) => {
    const width = Math.max(1, Math.floor(w)), height = Math.max(1, Math.floor(h));
    return { data: new Uint8ClampedArray(4 * width * height), width, height };
  };
  ctx.getImageData = (_x: number, _y: number, w: number, h: number) => imageData(w, h);
  ctx.createImageData = (w: any, h?: number) => (typeof w === 'object' ? imageData(w.width, w.height) : imageData(w, h ?? 1));
  ctx.measureText = () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
  ctx.createLinearGradient = ctx.createRadialGradient = ctx.createPattern = () => ({ addColorStop() {} });
  ctx.getTransform = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  ctx.isPointInPath = () => false;
  ctx.getLineDash = () => [];
  return ctx;
}
function countingCanvas(): any {
  const canvas: any = { width: 300, height: 150, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }) };
  let ctx: any = null;
  canvas.getContext = () => (ctx ??= countingContext(canvas));
  canvas.addEventListener = () => {};
  canvas.toDataURL = () => 'data:,';
  return canvas;
}
const doc = (globalThis as any).document;
const byId = new Map<string, any>();
doc.getElementById = (id: string) => { if (!byId.has(id)) byId.set(id, countingCanvas()); return byId.get(id); };
const offscreen: any[] = [];
doc.createElement = (tag: string) => {
  if (tag !== 'canvas') return { style: {}, appendChild() {}, remove() {}, click() {} };
  const c = countingCanvas();
  offscreen.push(c);
  return c;
};

// --- Seeded simulation ---
function seed(s: number): void {
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

interface Scenario { name: string; fx: boolean; zoom: number; bars: 'smart' | 'all'; select?: boolean }
const SCENARIOS: Scenario[] = [
  { name: 'FX off, full map', fx: false, zoom: 0, bars: 'smart' },
  { name: 'FX off, zoom 12', fx: false, zoom: 12, bars: 'smart' },
  { name: 'FX off, zoom 40', fx: false, zoom: 40, bars: 'smart' },
  { name: 'FX on,  full map', fx: true, zoom: 0, bars: 'smart' },
  { name: 'FX on,  zoom 12', fx: true, zoom: 12, bars: 'smart' },
  { name: 'FX on,  zoom 40', fx: true, zoom: 40, bars: 'smart' },
  { name: 'FX on,  full, all bars, hero selected', fx: true, zoom: 0, bars: 'all', select: true },
];
const W = 1440, H = 900;

async function main() {
  const seconds = Number(process.argv[2] ?? 150);
  const only = process.env.BENCH_ONLY?.split(',').map(Number);
  const runs = SCENARIOS.filter((_, i) => !only || only.includes(i)).map((sc, i) => {
    const renderer = new Renderer(`main${i}`);
    const minimap = new MinimapRenderer(`mini${i}`);
    renderer.resize(W, H);
    minimap.setViewSize(W, H);
    const mc = doc.getElementById(`mini${i}`); mc.width = mc.height = 220;
    return { sc, renderer, minimap, main: doc.getElementById(`main${i}`).getContext('2d'), mini: mc.getContext('2d'),
      ms: [0, 0], mms: [0, 0], frames: [0, 0], alloc: [0, 0], calls: [newStats(), newStats()] };
  });
  for (let i = 0; i < 10; i++) await settle(); // images load

  const sm = new StateManager();
  const engine = new SimulationEngine(sm, runs[0].renderer, runs[0].minimap) as any;
  seed(4242);
  engine.applyConfig({ ...BATTLE_CONFIG, warriorCount: 1000 });
  engine.restart();
  const bf = sm.getBattlefield();
  for (const r of runs) {
    r.renderer.clearTerrainCache();
    r.minimap.clearTerrainCache();
    r.renderer.setBattleMode(true);
    r.renderer.setEffectsEnabled(r.sc.fx);
    r.renderer.setBarsMode(r.sc.bars);
    if (r.sc.zoom) while (r.renderer.getCamera().zoom < r.sc.zoom - 1e-6) r.renderer.zoomAt(1, W / 2, H / 2);
    if (r.sc.select) {
      const hero = bf.units.find((u) => u.unitType === 1);
      if (hero) r.renderer.setSelectedUnit(hero.id);
    }
  }
  const counts = { units: [0, 0] };
  const dt = 1 / 30;
  const split = 85; // seconds: the armies meet at ~85 s (east rule heroes attack, west waits)
  const gc = (globalThis as any).gc as (() => void) | undefined;
  for (let t = 0, frame = 0; t < seconds && !engine.getResult(); t += dt, frame++) {
    engine.update(dt);
    bf.elapsedTime += dt;
    if (frame % 60 === 0) gc?.();
    // The front: the west unit nearest to the centre of the east army
    let ex = 0, ey = 0, en = 0;
    for (const u of bf.units) if (u.faction === 1) { ex += u.position.x; ey += u.position.y; en++; }
    ex /= Math.max(1, en); ey /= Math.max(1, en);
    let cx = 75, cy = 75, best = Infinity;
    for (const u of bf.units) {
      if (u.faction !== 0) continue;
      const d = (u.position.x - ex) ** 2 + (u.position.y - ey) ** 2;
      if (d < best) { best = d; cx = u.position.x; cy = u.position.y; }
    }
    const phase = t < split ? 0 : 1;
    if (t >= 3) counts.units[phase] += bf.units.length;
    for (const r of runs) {
      if (r.sc.zoom) r.renderer.centerOn(cx, cy);
      const before = { ...r.main.__stats };
      const h0 = process.memoryUsage().heapUsed;
      const t0 = performance.now();
      r.renderer.render(bf);
      const t1 = performance.now();
      const h1 = process.memoryUsage().heapUsed;
      r.minimap.render(bf, r.renderer.getCamera(), r.renderer.getTerrainArt());
      const t2 = performance.now();
      if (t < 3) continue; // warm-up
      r.ms[phase] += t1 - t0;
      r.mms[phase] += t2 - t1;
      r.frames[phase]++;
      if (h1 > h0) r.alloc[phase] += h1 - h0;
      const cs = r.calls[phase];
      for (const k in cs) cs[k] += r.main.__stats[k] - before[k];
    }
  }
  const f = (n: number, d = 3) => n.toFixed(d);
  for (const phase of [0, 1]) {
    const n = runs[0].frames[phase];
    if (!n) continue;
    console.log(`\n== ${phase ? `battle (${split}–${seconds} s)` : `approach (3–${split} s)`}: ${n} frames, ${Math.round(counts.units[phase] / n)} units avg`);
    console.log('scenario'.padEnd(40) + 'render ms  minimap ms  KB alloc  drawImage fillRect  fill  stroke  style sets (same)');
    for (const r of runs) {
      const c = r.calls[phase];
      const per = (k: string) => Math.round(c[k] / n);
      const styleSets = ['fillStyle', 'strokeStyle', 'globalAlpha', 'lineWidth', 'font', 'imageSmoothingEnabled'].reduce((a, k) => a + c[k], 0);
      const same = ['fillStyle', 'strokeStyle', 'globalAlpha', 'lineWidth', 'font', 'imageSmoothingEnabled'].reduce((a, k) => a + c[k + '=same'], 0);
      console.log(r.sc.name.padEnd(40) + f(r.ms[phase] / n).padStart(9) + f(r.mms[phase] / n).padStart(11) + f(r.alloc[phase] / n / 1024, 1).padStart(10)
        + String(per('drawImage')).padStart(11) + String(per('fillRect')).padStart(9) + String(per('fill')).padStart(6) + String(per('stroke')).padStart(8)
        + `  ${Math.round(styleSets / n)} (${Math.round(same / n)})`);
    }
  }
}
void main();
