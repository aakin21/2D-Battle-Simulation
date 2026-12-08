// What the main view and the minimap draw, as a hash per scenario: every drawing call with its
// arguments and the canvas state it uses (colours, alpha, line width and dash, font, smoothing,
// the path being filled or stroked). Build it against two versions of the code and diff the
// outputs: the same hashes mean the same pixels. State that is set but never used, calls that
// draw nothing (zero-size rectangles) and Path2D vs the context's own path do not count.
// Build: esbuild drawlog.ts --bundle --platform=node --loader:.png=dataurl --outfile=out/drawlog.js
import './fakedom';
import { createHash } from 'node:crypto';
import { Renderer } from '../../src/rendering/Renderer';
import { MinimapRenderer } from '../../src/rendering/MinimapRenderer';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { BATTLE_CONFIG, DEFAULT_CONFIG, Objective, SimConfig } from '../../src/types/types';
import { STEPS_PER_SECOND } from '../../src/engine/Rules';
// A frame of a 30 Hz display at 1x: two fixed steps (SIM_STEP, 1/60 s), then the drawing, as the
// browser's loop runs it (until P9 one step of 1/30 s per frame)
const STEPS_PER_FRAME = STEPS_PER_SECOND / 30;

(globalThis as any).__fakeImagesLoad = process.argv[2] !== 'noart';
console.warn = () => {};
let clock = 1000;
(globalThis as any).performance.now = () => clock; // flashes and markers use real time

// --- A logging 2D context ---
let canvasCount = 0;
const r6 = (v: unknown) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);
class LogPath {
  ops: string[] = [];
  moveTo(...a: number[]) { this.ops.push('M' + a.map(r6).join(',')); }
  lineTo(...a: number[]) { this.ops.push('L' + a.map(r6).join(',')); }
  rect(...a: number[]) { this.ops.push('R' + a.map(r6).join(',')); }
  arc(...a: unknown[]) { this.ops.push('A' + a.map(r6).join(',')); }
  ellipse(...a: unknown[]) { this.ops.push('E' + a.map(r6).join(',')); }
  closePath() { this.ops.push('Z'); }
  quadraticCurveTo(...a: number[]) { this.ops.push('Q' + a.map(r6).join(',')); }
  bezierCurveTo(...a: number[]) { this.ops.push('C' + a.map(r6).join(',')); }
  addPath(p: LogPath) { this.ops.push(...p.ops); }
}
(globalThis as any).Path2D = LogPath;

function loggingContext(canvas: any): any {
  const st: Record<string, unknown> = {
    fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, lineWidth: 1, font: '10px sans-serif',
    textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
    globalCompositeOperation: 'source-over', lineJoin: 'miter', lineCap: 'butt', dash: '',
  };
  let path = new LogPath();
  let stack: Array<Record<string, unknown>> = [];
  let transform = '1,0,0,1,0,0';
  // Offscreen canvases (blood layer, minimap layer, art) log into whichever view is drawing
  const log = (s: string) => (canvas.__log ?? (globalThis as any).__offLog)?.update(canvas.__id + ' ' + s + '\n');
  const id = (img: any) => img?.__id ?? (img?.src ? 'img:' + String(img.src).slice(-40) : '?');
  // A rectangle wholly outside the canvas (identity transform only) draws nothing
  const outside = (x: number, y: number, w: number, h: number) =>
    transform === '1,0,0,1,0,0' && w > 0 && h > 0 && (x + w <= 0 || y + h <= 0 || x >= canvas.width || y >= canvas.height);
  const common = () => `${st.globalAlpha}|${st.globalCompositeOperation}|${transform}`;
  const ctx: any = {
    canvas,
    save() { stack.push({ ...st, transform }); },
    restore() { const s = stack.pop(); if (s) { transform = s.transform as string; delete s.transform; Object.assign(st, s); } },
    translate(x: number, y: number) { transform += `|T${r6(x)},${r6(y)}`; },
    rotate(a: number) { transform += `|R${r6(a)}`; },
    scale(x: number, y: number) { transform += `|S${r6(x)},${r6(y)}`; },
    setTransform(...a: number[]) { transform = a.map(r6).join(','); },
    resetTransform() { transform = '1,0,0,1,0,0'; },
    setLineDash(d: number[]) { st.dash = d.map(r6).join(','); },
    getLineDash() { return String(st.dash).split(',').filter(Boolean).map(Number); },
    beginPath() { path = new LogPath(); },
    clip() { log(`clip ${path.ops.join(' ')}`); },
    fill(p?: any) { log(`fill ${st.fillStyle} ${common()} ${(p instanceof LogPath ? p : path).ops.join(' ')}`); },
    stroke(p?: any) { log(`stroke ${st.strokeStyle} ${st.lineWidth} ${st.dash} ${st.lineJoin} ${st.lineCap} ${common()} ${(p instanceof LogPath ? p : path).ops.join(' ')}`); },
    fillRect(x: number, y: number, w: number, h: number) { if (w && h && !outside(x, y, w, h)) log(`fillRect ${st.fillStyle} ${common()} ${[x, y, w, h].map(r6)}`); },
    strokeRect(x: number, y: number, w: number, h: number) { log(`strokeRect ${st.strokeStyle} ${st.lineWidth} ${st.dash} ${st.lineJoin} ${common()} ${[x, y, w, h].map(r6)}`); },
    clearRect(...a: number[]) { log(`clearRect ${transform} ${a.map(r6)}`); },
    fillText(t: string, x: number, y: number) { log(`fillText ${st.fillStyle} ${st.font} ${st.textAlign} ${st.textBaseline} ${common()} ${t} ${r6(x)},${r6(y)}`); },
    strokeText(t: string, x: number, y: number) { log(`strokeText ${st.strokeStyle} ${st.lineWidth} ${st.lineJoin} ${st.font} ${st.textAlign} ${st.textBaseline} ${common()} ${t} ${r6(x)},${r6(y)}`); },
    drawImage(img: any, ...a: number[]) { if (a.length === 8 ? outside(a[4], a[5], a[6], a[7]) : a.length === 4 && outside(a[0], a[1], a[2], a[3])) return; log(`drawImage ${id(img)} ${st.imageSmoothingEnabled}${st.imageSmoothingEnabled ? st.imageSmoothingQuality : ''} ${common()} ${a.map(r6)}`); },
    putImageData(d: any, x: number, y: number) { log(`putImageData ${createHash('md5').update(d.data).digest('hex')} ${x},${y}`); },
    getImageData(_x: number, _y: number, w: number, h: number) { return imageData(w, h); },
    createImageData(w: any, h?: number) { return typeof w === 'object' ? imageData(w.width, w.height) : imageData(w, h ?? 1); },
    measureText: () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
  };
  for (const k of ['moveTo', 'lineTo', 'rect', 'arc', 'ellipse', 'closePath', 'quadraticCurveTo', 'bezierCurveTo'])
    ctx[k] = (...a: any[]) => (path as any)[k](...a);
  for (const k of Object.keys(st)) if (k !== 'dash') Object.defineProperty(ctx, k, { get: () => st[k], set: (v) => { st[k] = v; } });
  return ctx;
}
function imageData(w: number, h: number) {
  const width = Math.max(1, Math.floor(w)), height = Math.max(1, Math.floor(h));
  return { data: new Uint8ClampedArray(4 * width * height), width, height };
}
function loggingCanvas(): any {
  const canvas: any = { __id: 'c' + canvasCount++, width: 300, height: 150, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }) };
  let ctx: any = null;
  canvas.getContext = () => (ctx ??= loggingContext(canvas));
  canvas.addEventListener = () => {};
  canvas.toDataURL = () => 'data:,';
  return canvas;
}
const doc = (globalThis as any).document;
const byId = new Map<string, any>();
doc.getElementById = (id: string) => { if (!byId.has(id)) byId.set(id, loggingCanvas()); return byId.get(id); };
doc.createElement = (tag: string) => (tag === 'canvas' ? loggingCanvas() : { style: {}, appendChild() {}, remove() {}, click() {} });

function seed(s: number): void {
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

interface Scenario { config: SimConfig | 'stress'; seconds: number; fx: boolean; bars: 'smart' | 'all'; debug?: boolean; zooms: number[]; select?: boolean }
const battle = (o: Objective, n = 300): SimConfig => ({ ...BATTLE_CONFIG, objective: o, warriorCount: n });
const SCENARIOS: Record<string, Scenario> = {
  'classic fx off': { config: DEFAULT_CONFIG, seconds: 40, fx: false, bars: 'smart', zooms: [0, 12, 40] },
  'classic fx on': { config: DEFAULT_CONFIG, seconds: 40, fx: true, bars: 'smart', zooms: [0, 12, 40], select: true },
  'battle elim fx off debug': { config: battle('elimination'), seconds: 60, fx: false, bars: 'smart', debug: true, zooms: [0, 9, 25] },
  'battle elim fx on': { config: battle('elimination'), seconds: 60, fx: true, bars: 'smart', zooms: [0, 9, 25, 40], select: true },
  'battle elim fx on all bars debug': { config: battle('elimination'), seconds: 60, fx: true, bars: 'all', debug: true, zooms: [0, 14] },
  'battle control fx on': { config: battle('control', 150), seconds: 45, fx: true, bars: 'smart', zooms: [0, 12] },
  'battle control fx off': { config: battle('control', 150), seconds: 45, fx: false, bars: 'smart', zooms: [0, 12] },
  'battle base fx on': { config: battle('base', 150), seconds: 45, fx: true, bars: 'smart', zooms: [0, 12], select: true },
  'battle base fx off': { config: battle('base', 150), seconds: 45, fx: false, bars: 'all', zooms: [0, 12], select: true },
  'stress fx on': { config: 'stress', seconds: 12, fx: true, bars: 'smart', zooms: [0, 20] },
  'stress fx off': { config: 'stress', seconds: 12, fx: false, bars: 'all', zooms: [0] },
};

async function main() {
  const renderer = new Renderer('main');
  const minimap = new MinimapRenderer('mini');
  renderer.resize(1440, 900);
  minimap.setViewSize(1440, 900);
  const mc = doc.getElementById('mini');
  mc.width = mc.height = 220;
  const main = doc.getElementById('main');
  for (let i = 0; i < 10; i++) await settle();
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, renderer, minimap) as any;
  // DRAWLOG_DUMP=<scenario> DRAWLOG_OUT=<file>: also write that scenario's main-view log as text
  const dump = process.env.DRAWLOG_DUMP;
  for (const [name, sc] of Object.entries(SCENARIOS)) {
    if (dump && name !== dump) continue;
    const lines: string[] = [];
    const sha = createHash('sha256');
    const h = dump ? { update: (s: string) => { lines.push(s); sha.update(s); }, digest: (e: 'hex') => sha.digest(e) } : sha;
    const hm = createHash('sha256');
    let frames = 0;
    seed(777);
    renderer.setEffectsEnabled(sc.fx);
    renderer.setBarsMode(sc.bars);
    renderer.setDebugMode(!!sc.debug);
    if (sc.config === 'stress') engine.restartStressTest();
    else { engine.applyConfig(sc.config); engine.restart(); }
    renderer.clearTerrainCache();
    minimap.clearTerrainCache();
    const bf = sm.getBattlefield();
    const hero = bf.units.find((u) => u.unitType === 1);
    const dt = 1 / 30;
    for (let t = 0, f = 0; t < sc.seconds && !engine.getResult(); t += dt, f++) {
      for (let k = 0; k < STEPS_PER_FRAME && !engine.getResult(); k++) engine.step();
      clock += 1000 / 30;
      // Cycle the zoom levels every 3 s, centred on the hero or the middle; select the hero
      const z = sc.zooms[Math.floor(t / 3) % sc.zooms.length];
      if (f % 90 === 0) {
        for (let i = 0; i < 60; i++) renderer.zoomAt(-1, 720, 450);
        if (z) while (renderer.getCamera().zoom < z) renderer.zoomAt(1, 720, 450);
        if (sc.select && hero) renderer.setSelectedUnit(f % 180 === 0 ? hero.id : null);
      }
      if (z) {
        const target = hero && sm.getUnitById(hero.id) ? hero.position : { x: 75, y: 75 };
        renderer.centerOn(target.x, target.y);
      }
      const g = globalThis as any;
      main.__log = g.__offLog = h;
      renderer.render(bf);
      main.__log = undefined;
      mc.__log = g.__offLog = hm;
      minimap.render(bf, renderer.getCamera(), renderer.getTerrainArt());
      mc.__log = g.__offLog = undefined;
      frames++;
    }
    if (dump) (await import('node:fs')).writeFileSync(process.env.DRAWLOG_OUT ?? 'drawlog-dump.txt', lines.join(''));
    console.log(`${name.padEnd(34)} ${frames} frames  main ${h.digest('hex').slice(0, 16)}  minimap ${hm.digest('hex').slice(0, 16)}`);
  }
}
void main();
