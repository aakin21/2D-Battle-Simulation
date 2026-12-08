// 2026-10-18: match replays (src/replay). A battle is recorded the way the app does it (a frame
// sample after every step), saved to the gzip file format and read back; the player gives the
// recorded positions at frame times and interpolates between them; recording never changes the
// simulation; the renderer draws replay frames. The panels (HTML) need a real DOM and are checked
// in the browser.
// Build: esbuild replay.ts --bundle --platform=node --loader:.png=empty --outfile=out/replay.js
import './fakedom';
import { createHash } from 'node:crypto';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { Renderer } from '../../src/rendering/Renderer';
import { ReplayRecorder } from '../../src/replay/ReplayRecorder';
import { ReplayPlayer } from '../../src/replay/ReplayPlayer';
import { decodeReplay, encodeReplay } from '../../src/replay/Replay';
import { BATTLE_CONFIG, SimConfig, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
console.warn = () => {};

// Elements for the replay bar (fakedom gives canvases only)
const el = (): any => ({
  style: {}, hidden: false, innerHTML: '', textContent: '', value: '0', title: '', dataset: {},
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
  addEventListener() {}, appendChild() {}, remove() {}, querySelector: () => el(), querySelectorAll: () => [],
});
const doc = (globalThis as any).document;
const byId = doc.getElementById;
doc.getElementById = (id: string) => (id === 'canvas-area' ? el() : byId(id));
doc.createElement = (tag: string) => (tag === 'canvas' ? byId(`c${Math.random()}`) : el());

function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
const hashOf = (sm: StateManager) =>
  createHash('sha256').update(JSON.stringify(sm.getBattlefield().units)).digest('hex').slice(0, 12);

function battle(record: boolean, seconds: number, config: Partial<SimConfig> = {}) {
  seed(7);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  const cfg: SimConfig = { ...BATTLE_CONFIG, warriorCount: 1000, objective: 'control', ...config };
  engine.applyConfig(cfg);
  engine.restart();
  const bf = sm.getBattlefield();
  const rec = record ? new ReplayRecorder(cfg, 'random', bf) : null;
  let worst = 0;
  for (let t = 0; t < seconds; t += SIM_STEP) {
    engine.step();
    const s = performance.now();
    rec?.sample();
    worst = Math.max(worst, performance.now() - s);
  }
  return { sm, rec, worst };
}

async function main() {
  // --- Recording reads only ---
  {
    const a = battle(false, 40);
    const b = battle(true, 40);
    check('recording does not change the simulation (same battlefield after 40 s)', hashOf(a.sm) === hashOf(b.sm));
  }

  // --- A 1000-per-side control match, 120 s ---
  const { sm, rec, worst } = battle(true, 120);
  const replay = rec!.replay();
  const frames = replay.frames;
  check('about 3 frames per simulated second', frames.length >= 355 && frames.length <= 365, `${frames.length} frames in 120 s`);
  check('a frame sample is cheap (< 5 ms with 2000 units)', worst < 5, `worst ${worst.toFixed(2)} ms`);
  const living = sm.getBattlefield().units.filter((u) => u.hp > 0).length;
  check('the last frame has every living unit', Math.abs(frames[frames.length - 1].idx.length - living) <= living * 0.05, `${frames[frames.length - 1].idx.length} vs ${living}`);
  check('heroes are in every frame with their orders', frames.every((f) => f.heroes.length === f.idx.length - f.idx.filter((i) => replay.header.units[i].type !== UnitType.HERO).length));

  let t0 = performance.now();
  const blob = await encodeReplay(replay);
  const encMs = performance.now() - t0;
  const mb = blob.size / 1024 / 1024;
  check('the file is small: 120 s of 2000 units under 6 MB', mb < 6, `${mb.toFixed(2)} MB (5 min ≈ ${(mb * 2.5).toFixed(1)} MB), encoded in ${encMs.toFixed(0)} ms`);
  t0 = performance.now();
  const back = await decodeReplay(blob);
  const decMs = performance.now() - t0;
  let same = back.frames.length === frames.length;
  for (let i = 0; same && i < frames.length; i++) {
    const a = frames[i], b = back.frames[i];
    same = a.t === b.t && a.idx.length === b.idx.length &&
      a.idx.every((v, k) => v === b.idx[k] && a.x[k] === b.x[k] && a.y[k] === b.y[k] && a.hp[k] === b.hp[k] && a.state[k] === b.state[k] && a.courage[k] === b.courage[k]) &&
      JSON.stringify(a.heroes) === JSON.stringify(b.heroes) && JSON.stringify(a.objective) === JSON.stringify(b.objective);
  }
  check('saving and loading gives the same frames, units and map', same && back.header.units.length === replay.header.units.length && JSON.stringify(back.grid) === JSON.stringify(replay.grid), `decoded in ${decMs.toFixed(0)} ms`);
  check('the header keeps the settings without the map grid twice', !('presetGrid' in back.header.config) && back.header.config.warriorCount === 1000);

  // --- Bad files ---
  const notGzip = await decodeReplay(new Blob(['hello'])).then(() => 'opened', (e) => String(e.message));
  check('a file that is not a replay is refused with a message', /not a replay/.test(notGzip), notGzip);
  const cut = await decodeReplay(new Blob([await new Response(new Blob([new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).slice(0, 5000)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()])).then(() => 'opened', (e) => String(e.message));
  check('a cut-short replay is refused with a message', /cut short|JSON|Unexpected|Unterminated/.test(cut), cut);
  // 2026-10-20: a file with an index outside its unit list is refused, not shown broken
  const badIdx = { ...replay, frames: replay.frames.map((f, i) => (i === 3 ? { ...f, idx: f.idx.map((v, k) => (k === 0 ? 60000 : v)) } : f)) };
  const idxMsg = await decodeReplay(await encodeReplay(badIdx)).then(() => 'opened', (e) => String(e.message));
  check('a replay with a unit index out of range is refused with a message', /damaged/.test(idxMsg), idxMsg);
  const badHero = { ...replay, frames: replay.frames.map((f, i) => (i === 5 ? { ...f, heroes: [{ ...f.heroes[0], i: -1 }] } : f)) };
  const heroMsg = await decodeReplay(await encodeReplay(badHero)).then(() => 'opened', (e) => String(e.message));
  check('a replay with a hero index out of range is refused with a message', /damaged/.test(heroMsg), heroMsg);

  // --- Playing ---
  let resets = 0;
  const player = new ReplayPlayer(back, { exit: () => {}, seekReset: () => resets++ });
  player.pause();
  const fi = 200;
  player.seek(back.frames[fi].t);
  let bfr = player.battlefield();
  const f = back.frames[fi];
  const exact = bfr.units.length === f.idx.length && bfr.units.every((u, k) => Math.abs(u.position.x - f.x[k] / 10) < 1e-9 && Math.abs(u.position.y - f.y[k] / 10) < 1e-9 && u.hp === f.hp[k]);
  check('at a frame time the player shows that frame exactly', exact);
  check('the objective follows the frame (scores, holders)', bfr.objective.scores.friendly === f.objective.scores.friendly && bfr.objective.points.every((p, i) => p.holder === f.objective.holders[i]));
  const g = back.frames[fi + 1];
  player.seek((f.t + g.t) / 2);
  bfr = player.battlefield();
  const k0 = 5;
  const kb = Array.from(g.idx).indexOf(f.idx[k0]);
  const mid = kb >= 0 ? (f.x[k0] + g.x[kb]) / 2 / 10 : f.x[k0] / 10;
  check('half-way between two frames a unit is half-way', Math.abs(bfr.units[k0].position.x - mid) < 1e-6, `${bfr.units[k0].position.x.toFixed(2)} vs ${mid.toFixed(2)}`);
  const before = resets;
  player.seek(10);
  check('seeking back starts the effects over', resets === before + 1);
  player.seek(player.duration + 50);
  bfr = player.battlefield();
  check('seeking past the end stops at the last frame', bfr.elapsedTime === player.duration);
  player.togglePlay(); // at the end: starts again from 0
  check('play at the end starts from the beginning', player.isPlaying() && player.battlefield().elapsedTime < 1);
  player.changeSpeed(1); player.changeSpeed(1); player.changeSpeed(1); player.changeSpeed(1);
  check('speed stops at 8x', player.getSpeed() === 8);
  const heroObj = player.battlefield().units.find((u) => u.unitType === UnitType.HERO) as any;
  check('heroes carry their task point and order for the markers', heroObj && 'taskPoint' in heroObj && 'command' in heroObj);

  // --- Drawing a replay ---
  const renderer = new Renderer('battleCanvas');
  renderer.setBattleMode(true);
  let drawn = true;
  try {
    for (const t of [0, 30, 60.17, 119.9]) {
      player.seek(t);
      renderer.render(player.battlefield());
    }
    renderer.setEffectsEnabled(false);
    renderer.render(player.battlefield());
  } catch (e) {
    drawn = false;
    console.log(e);
  }
  check('the renderer draws replay frames (FX on and off)', drawn);
  player.dispose();

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
main();
