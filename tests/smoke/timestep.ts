// 2026-11-22 (P9, CASES 34.x): the fixed-step loop. SimulationEngine's real frame(t) is driven with
// synthetic timestamps (ms): the same seeded battle at every speed and frame rate, with jittered
// and slow frames, gives the same battlefield as engine.step() called directly; the P9 duel hits
// 60 times in 60 s everywhere; the accumulator keeps its remainder; the frame-time clamp and the
// step cap; pause, restart, an error in a step, a hidden tab, the first frame after start();
// paused AI timing stops the steps in the frame; nothing after the time limit; onStep per step,
// drawing once per frame; classic and stress under the same loop.
// Usage: node out/timestep.js         the checks
//        node out/timestep.js bench   not a check: the engine's cost per step (150 and 1000 per side)
// Build: esbuild timestep.ts --bundle --platform=node --loader:.png=empty --outfile=out/timestep.js
import { createHash } from 'node:crypto';
import { StateManager } from '../../src/state/StateManager';
import {
  SimulationEngine,
  SPEED_STEPS,
  MAX_FRAME_SECONDS,
  MAX_STEPS_PER_FRAME,
} from '../../src/engine/SimulationEngine';
import {
  SIM_STEP,
  STEPS_PER_SECOND,
  ATTACK_INTERVAL,
  CONTROL_TIME_LIMIT,
  MATCH_TIME_LIMIT,
  CONTROL_CAPTURE_SECONDS,
  CONTROL_POINTS_PER_SEC,
} from '../../src/engine/Rules';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { ReplayRecorder } from '../../src/replay/ReplayRecorder';
import {
  BATTLE_CONFIG,
  DEFAULT_CONFIG,
  Faction,
  GRID_SIZE,
  IUnit,
  SimConfig,
  TerrainType,
  UnitType,
} from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
console.warn = () => {};

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const note = (name: string, extra = '') => console.log(`note  ${name}${extra ? '  (' + extra + ')' : ''}`);

// same.ts's generator and hashing
function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashOf(sm: StateManager, result: unknown): string {
  const bf = sm.getBattlefield();
  const state = JSON.stringify({ units: bf.units, objective: bf.objective, stats: bf.stats, wave: bf.waveNumber, t: bf.elapsedTime, result }, (k, v) => (k === 'viaReached' && v === null ? undefined : v));
  return createHash('sha256').update(state).digest('hex').slice(0, 16);
}
// Frame-time jitter from a generator of its own: the simulation draws from Math.random
function lcg(s: number) {
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

// The renderer and minimap: count the frames drawn (the main view's renders), nothing else
let renders = 0;
const stub: any = new Proxy({}, {
  get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : k === 'render' ? () => { renders++; } : () => undefined),
});
const minimapStub: any = new Proxy({}, { get: () => () => undefined });

interface Run {
  sm: StateManager;
  engine: any;
  steps: () => number;
  result: () => any;
  onStep: (fn: (() => void) | null) => void;
}
// A run of the engine; every step counted (the engine's own onStep, so the observer is the real one)
function run(config: SimConfig | 'stress', s: number, opts: { rules?: boolean; aiTiming?: 'paused' | 'realtime' } = {}): Run {
  seed(s);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, minimapStub) as any;
  let result: any = null;
  engine.setOnMatchEnd((r: any) => (result = r));
  if (config === 'stress') engine.restartStressTest();
  else { engine.applyConfig({ ...config, ...(opts.aiTiming ? { aiTiming: opts.aiTiming } : {}) }); engine.restart(); }
  // Rule heroes on both sides (the West's would be the user's and stand still)
  if (opts.rules !== false) for (const h of sm.getHeroes()) h.controller = 'rule';
  let steps = 0;
  let extra: (() => void) | null = null;
  engine.setOnStep(() => { steps++; extra?.(); });
  return { sm, engine, steps: () => steps, result: () => result, onStep: (fn) => (extra = fn) };
}
// A cheap run for the loop's own checks: heroes only, standing (user heroes, no orders), no time limit
function idle(): Run {
  const r = run({ ...BATTLE_CONFIG, warriorCount: 0, objective: 'control' }, 1, { rules: false });
  r.sm.getBattlefield().objective.timeLimit = null;
  return r;
}
// Drives the loop: the first frame (the time base after start()) at `t0`, then one frame per delta (ms)
function drive(r: Run, deltas: Iterable<number>, t0 = 1000): { perFrame: number[]; t: number } {
  let t = t0;
  r.engine.frame(t);
  const perFrame: number[] = [];
  for (const d of deltas) {
    const before = r.steps();
    t += d;
    r.engine.frame(t);
    perFrame.push(r.steps() - before);
  }
  return { perFrame, t };
}
// One more frame `d` ms after the last one the engine saw
function frameAfter(r: Run, d: number): number {
  const before = r.steps();
  r.engine.frame(r.engine.lastTime + d);
  return r.steps() - before;
}
function* repeat(d: number, n: number) { for (let i = 0; i < n; i++) yield d; }
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const counts = (a: number[]) => { const m = new Map<number, number>(); for (const x of a) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((x, y) => x[0] - y[0]).map(([k, v]) => `${k}:${v}`).join(' '); };
const hz = (f: number) => 1000 / f;

function bench(): void {
  for (const n of [150, 1000]) {
    const r = run({ ...BATTLE_CONFIG, warriorCount: n, presetGrid: decodeGrid(FIXED_MAP)! }, 1);
    const ms: number[] = [];
    // 120 s of the battle (marching, then fighting); every step timed
    for (let i = 0; i < 120 * STEPS_PER_SECOND && !r.result(); i++) { const t0 = performance.now(); r.engine.step(); ms.push(performance.now() - t0); }
    const fight = ms.slice(ms.length / 2);
    const avg = sum(ms) / ms.length, avgFight = sum(fight) / fight.length;
    const sorted = [...ms].sort((a, b) => a - b);
    note(`${n} per side: ${ms.length} steps`, `mean ${avg.toFixed(3)} ms, second half (fighting) ${avgFight.toFixed(3)} ms, p99 ${sorted[Math.floor(sorted.length * 0.99)].toFixed(2)} ms, max ${sorted[sorted.length - 1].toFixed(1)} ms; ${(1000 / avgFight).toFixed(0)} steps/s sustained (${(1000 / avgFight / STEPS_PER_SECOND).toFixed(1)}x real time), units left ${r.sm.getBattlefield().units.length}`);
    for (const sp of SPEED_STEPS) note(`  ${n} per side at ${sp}x on 60 Hz`, `${sp} steps a frame, ${(sp * avgFight).toFixed(2)} ms of the 16.7 ms frame (${((100 * sp * avgFight) / hz(60)).toFixed(0)}%) for the simulation`);
  }
}

function main(): void {
  // --- 34.1 The constants ---
  check('34.1 SIM_STEP is 1/60 s; the time limits and ATTACK_INTERVAL are whole numbers of steps', SIM_STEP === 1 / 60 && STEPS_PER_SECOND === 60 && Number.isInteger(CONTROL_TIME_LIMIT * STEPS_PER_SECOND) && Number.isInteger(MATCH_TIME_LIMIT * STEPS_PER_SECOND) && Number.isInteger(ATTACK_INTERVAL * STEPS_PER_SECOND) && Number.isInteger(CONTROL_CAPTURE_SECONDS * STEPS_PER_SECOND), `${SIM_STEP}, ${CONTROL_TIME_LIMIT} s, ${MATCH_TIME_LIMIT} s`);
  const top = Math.max(...SPEED_STEPS);
  check('34.1 the step cap covers the highest speed at 60 Hz and at 30 Hz, with headroom; the frame clamp is 0.1 s', MAX_STEPS_PER_FRAME >= 2 * top && MAX_STEPS_PER_FRAME > top * (STEPS_PER_SECOND / 30) && MAX_FRAME_SECONDS === 0.1, `cap ${MAX_STEPS_PER_FRAME}, highest speed ${top}x`);

  // --- 34.2 The same battle at every speed and frame rate ---
  // The reference: engine.step() called directly; the state hashed at the end of these steps
  const CHECK_AT = [600, 1800, 3600]; // 10, 30, 60 s
  const reference = (config: SimConfig | 'stress', s: number, at: number[]): string[] => {
    const r = run(config, s);
    const out: string[] = [];
    r.onStep(() => { if (at.includes(r.steps())) out.push(hashOf(r.sm, r.result())); });
    while (r.steps() < at[at.length - 1]) r.engine.step();
    return out;
  };
  // Through the loop: frames of `frameMs()` at `speed()` until the last checkpoint
  const looped = (config: SimConfig | 'stress', s: number, at: number[], frameMs: () => number, speed: () => number): { hashes: string[]; frames: number; perFrame: number[] } => {
    const r = run(config, s);
    const out: string[] = [];
    r.onStep(() => { if (at.includes(r.steps())) out.push(hashOf(r.sm, r.result())); });
    let t = 5000;
    r.engine.frame(t);
    const perFrame: number[] = [];
    // A frame cap, so a loop that stops stepping fails the check instead of running forever
    while (r.steps() < at[at.length - 1] && perFrame.length < 50 * at[at.length - 1]) {
      r.engine.setSpeed(speed());
      const before = r.steps();
      t += frameMs();
      r.engine.frame(t);
      perFrame.push(r.steps() - before);
    }
    return { hashes: out, frames: perFrame.length, perFrame };
  };
  const jit = lcg(42);
  const variants: Array<[string, () => number, () => number]> = [
    ['60 Hz 0.5x', () => hz(60), () => 0.5],
    ['60 Hz 1x', () => hz(60), () => 1],
    ['60 Hz 2x', () => hz(60), () => 2],
    ['60 Hz 4x', () => hz(60), () => 4],
    ['30 Hz 1x', () => hz(30), () => 1],
    ['30 Hz 4x', () => hz(30), () => 4],
    ['144 Hz 1x', () => hz(144), () => 1],
    ['144 Hz 4x', () => hz(144), () => 4],
    ['60 Hz jittered (10–24 ms) 1x', () => 10 + 14 * jit(), () => 1],
    ['60 Hz jittered (10–24 ms) 4x', () => 10 + 14 * jit(), () => 4],
    ['slow frames 0.1 s 1x', () => 100, () => 1],
    ['slow frames 0.1 s 2x (12 steps a frame, the cap)', () => 100, () => 2],
    ['slow frames 0.25 s 4x (clamped, capped)', () => 250, () => 4],
    ['random frames 1–150 ms, speed changing', () => 1 + 149 * jit(), () => SPEED_STEPS[Math.floor(jit() * SPEED_STEPS.length)]],
  ];
  const fixedMap = decodeGrid(FIXED_MAP)!;
  const battles: Array<[string, SimConfig | 'stress', number[]]> = [
    ['battle elimination, fixed map, rule heroes', { ...BATTLE_CONFIG, objective: 'elimination', presetGrid: fixedMap }, CHECK_AT],
    ['classic (waves)', { ...DEFAULT_CONFIG }, CHECK_AT],
  ];
  for (const [name, config, at] of battles) {
    const ref = reference(config, 7, at);
    const bad: string[] = [];
    for (const [vname, frameMs, speed] of variants) {
      const v = looped(config, 7, at, frameMs, speed);
      if (v.hashes.join() !== ref.join()) bad.push(`${vname}: ${v.hashes.join(',')}`);
    }
    check(`34.2 ${name}: the battlefield at 10, 30 and 60 s is identical through the loop at every speed and frame rate (${variants.length} ways) and with engine.step() called directly`, bad.length === 0 && ref.length === 3, bad.length ? bad.join(' | ') : `reference ${ref.join(', ')}`);
  }
  {
    // The stress test (about 4000 units): 5 s, directly and at 4x on 30 Hz
    const at = [300];
    const ref = reference('stress', 3, at);
    const v = looped('stress', 3, at, () => hz(30), () => 4);
    check('34.2 the stress test: identical at 5 s through the loop (4x, 30 Hz) and directly', v.hashes.join() === ref.join() && ref.length === 1, `${v.hashes} vs ${ref}`);
  }

  // --- 34.3 P9's duel: hits in 60 s of simulation ---
  const duelCases: Array<[string, number, number]> = [
    ['144 Hz 1x', hz(144), 1], ['60 Hz 1x', hz(60), 1], ['60 Hz 0.5x', hz(60), 0.5], ['30 Hz 1x', hz(30), 1],
    ['60 Hz 4x', hz(60), 4], ['slow frames 1x (0.1 s)', 100, 1], ['slow frames 4x (0.1 s, capped)', 100, 4],
  ];
  const duel: string[] = [];
  let duelOk = true;
  for (const [name, ms, sp] of duelCases) {
    const r = run({ ...BATTLE_CONFIG, warriorCount: 5, heroesPerSide: 1, presetGrid: Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN)) }, 7, { rules: false });
    const bf = r.sm.getBattlefield();
    const a = bf.units.find((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO)!;
    const b = bf.units.find((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO)!;
    for (const u of [...bf.units]) if (u !== a && u !== b) r.sm.removeUnit(u.id);
    const place = (u: IUnit, x: number, y: number) => { const ox = u.position.x, oy = u.position.y; u.position = { x, y }; r.sm.syncPosition(u, ox, oy); };
    place(a, 70.5, 70.5); place(b, 71.5, 70.5);
    for (const u of [a, b]) { u.maxHp = 1e9; u.hp = 1e9; }
    let at60 = -1;
    r.onStep(() => { if (r.steps() === 60 * STEPS_PER_SECOND) at60 = (1e9 - b.hp) / a.damage; });
    r.engine.setSpeed(sp);
    let t = 0;
    r.engine.frame(t);
    for (let f = 0; r.steps() < 60 * STEPS_PER_SECOND && f < 500000; f++) { t += ms; r.engine.frame(t); }
    duel.push(`${name}: ${at60}`);
    if (at60 !== 60) duelOk = false;
  }
  check('34.3 P9\'s duel: exactly 60 hits in 60 s of simulation at every frame rate and speed (P9: 60, 59 at the tests\' 1/30 s, 57 at 4x, 50 at 4x with slow frames)', duelOk, duel.join(', '));

  // --- 34.4 The accumulator keeps the remainder ---
  {
    const r = idle();
    const rnd = lcg(7);
    let t = 0;
    r.engine.frame(t);
    let fed = 0;
    let worst = 0;
    let maxPerFrame = 0;
    for (let i = 0; i < 20000; i++) {
      const sp = SPEED_STEPS[Math.floor(rnd() * SPEED_STEPS.length)];
      r.engine.setSpeed(sp);
      const d = 2 + 38 * rnd(); // 2–40 ms: never clamped, at most 9.6 steps (no cap)
      t += d;
      const before = r.steps();
      r.engine.frame(t);
      maxPerFrame = Math.max(maxPerFrame, r.steps() - before);
      fed += (d / 1000) * sp;
      worst = Math.max(worst, Math.abs(r.steps() * SIM_STEP - fed));
    }
    const left = r.engine.accumulator;
    check('34.4 20 000 frames of 2–40 ms at random speeds: steps × SIM_STEP equals the time fed (real time × speed) within one step all along, the clock is the steps, the remainder below a step', worst < SIM_STEP && left >= 0 && left < SIM_STEP && r.sm.getBattlefield().elapsedTime === r.steps() / STEPS_PER_SECOND && maxPerFrame <= MAX_STEPS_PER_FRAME, `${r.steps()} steps, fed ${fed.toFixed(6)} s, steps ${(r.steps() * SIM_STEP).toFixed(6)} s, largest gap ${(worst * 1000).toFixed(3)} ms, remainder ${(left * 1000).toFixed(3)} ms, clock ${r.sm.getBattlefield().elapsedTime}`);
  }
  {
    // Exactly one step per call for frames 1000/60 ms apart, from 0 and from a large clock; with
    // timestamps off by up to ±2 ms (not adding up)
    const one = (t0: number, jitterMs: number) => {
      const r = idle();
      const rnd = lcg(3);
      r.engine.lastTime = t0; // a caller that sets the time base itself (frontend.ts)
      const per: number[] = [];
      for (let k = 1; k <= 10000; k++) {
        const before = r.steps();
        r.engine.frame(t0 + k * (1000 / 60) + (k > 0 ? (2 * rnd() - 1) * jitterMs : 0));
        per.push(r.steps() - before);
      }
      return per;
    };
    const fromZero = one(0, 0), fromLarge = one(987654.321, 0), jittered = one(0, 2);
    let t = 0;
    const r = idle();
    r.engine.lastTime = 0;
    const summed: number[] = [];
    for (let k = 0; k < 10000; k++) { const before = r.steps(); t += 1000 / 60; r.engine.frame(t); summed.push(r.steps() - before); }
    check('34.4 timestamps 1000/60 ms apart: exactly one step per frame() call (10 000 calls each: from 0, from 987654.321 ms, t += 1000/60 summed, ±2 ms jitter in the timestamps)', [fromZero, fromLarge, jittered, summed].every((p) => p.every((x) => x === 1)), `steps per call: ${counts(fromZero)} / ${counts(fromLarge)} / ${counts(summed)} / ${counts(jittered)}`);
    // Other cadences
    const cad = (ms: number, sp: number, n: number) => { const r2 = idle(); r2.engine.setSpeed(sp); return drive(r2, repeat(ms, n)).perFrame; };
    const p30 = cad(hz(30), 1, 3000), p4 = cad(hz(60), 4, 3000), p05 = cad(hz(60), 0.5, 3000), p120 = cad(hz(120), 1, 3000), p144 = cad(hz(144), 1, 1440);
    const alternates = (p: number[]) => p.every((x, i) => x === (i % 2 === 0 ? 0 : 1));
    check('34.4 cadences: 30 Hz 1x two steps a frame, 60 Hz 4x four, 60 Hz 0.5x and 120 Hz 1x one every other frame (evenly)', p30.every((x) => x === 2) && p4.every((x) => x === 4) && alternates(p05) && alternates(p120), `${counts(p30)} / ${counts(p4)} / ${counts(p05)} / ${counts(p120)}`);
    // 144 Hz: 2.4 frames per step, so steps land 2 or 3 frames apart (no interpolation)
    const gaps: number[] = [];
    let last = -1;
    p144.forEach((x, i) => { if (x > 0) { if (last >= 0) gaps.push(i - last); last = i; } });
    note('144 Hz 1x: frames between steps', `${counts(gaps)} (1440 frames, ${sum(p144)} steps): each step shown 2 or 3 frames, an uneven cadence a 144 Hz screen shows as judder without interpolation`);
  }

  // --- 34.5 The frame-time clamp; 34.6 the step cap ---
  {
    const r = idle();
    drive(r, repeat(hz(60), 30));
    const long = frameAfter(r, 5000);
    const next = frameAfter(r, hz(60));
    check('34.5 a 5 s frame at 1x counts as 0.1 s: 6 steps, then one a frame again', long === 6 && next === 1, `${long}, then ${next}`);
    r.engine.setSpeed(4);
    const t0 = r.sm.getBattlefield().elapsedTime;
    const longFast = frameAfter(r, 5000);
    const left = r.engine.accumulator;
    const after = [frameAfter(r, hz(60)), frameAfter(r, hz(60)), frameAfter(r, hz(60))];
    check('34.6 a 5 s frame at 4x: 0.4 s asked, the cap\'s 12 steps run, the rest dropped (remainder below a step), then 4 a frame: no catch-up burst', longFast === MAX_STEPS_PER_FRAME && left < SIM_STEP && after.every((x) => x === 4) && Math.abs(r.sm.getBattlefield().elapsedTime - t0 - 24 * SIM_STEP) < 1e-9, `${longFast} steps, remainder ${(left * 1000).toFixed(2)} ms, then ${after}`);
    const slow = drive(r, repeat(100, 50)).perFrame; // 0.1 s frames at 4x: 24 asked each, 12 run
    const back = drive(r, repeat(hz(60), 60)).perFrame;
    check('34.6 slow frames (0.1 s) at 4x: never more than the cap a frame, and back at 60 Hz 4 a frame at once', slow.every((x) => x === MAX_STEPS_PER_FRAME) && back.every((x) => x === 4), `${counts(slow)} / ${counts(back)}`);
  }

  // --- 34.7 Pause and resume ---
  {
    const r = idle();
    drive(r, repeat(hz(60), 30));
    const t0 = r.sm.getBattlefield().elapsedTime;
    const acc0 = r.engine.accumulator;
    r.engine.pause();
    const r0 = renders;
    const paused = drive(r, repeat(hz(60), 600), r.engine.lastTime).perFrame; // 10 s paused, frames go on
    const tPaused = r.sm.getBattlefield().elapsedTime;
    const accPaused = r.engine.accumulator;
    r.engine.resume();
    const first = frameAfter(r, hz(60));
    const next = drive(r, repeat(hz(60), 10), r.engine.lastTime).perFrame;
    check('34.7 paused: no step and no time in for 600 frames (drawing goes on), the remainder kept; resumed: one step a frame at once, no burst', sum(paused) === 0 && tPaused === t0 && accPaused === acc0 && first === 1 && next.every((x) => x === 1) && Math.abs(r.sm.getBattlefield().elapsedTime - t0 - 11 * SIM_STEP) < 1e-9 && renders - r0 >= 600, `steps while paused ${sum(paused)}, then ${first}, ${counts(next)}, remainder ${(acc0 * 1000).toFixed(3)} → ${(accPaused * 1000).toFixed(3)} ms, drawn ${renders - r0}`);
    // The page's view stopped and started again (the front end over the run): the first frame only sets the time base
    r.engine.stop();
    r.engine.start();
    const base = frameAfter(r, 60000); // the first frame after start(), a minute later
    const then = [frameAfter(r, hz(60)), frameAfter(r, hz(60))];
    check('34.7 stop() and start() (the menu over the run): the first frame after start() runs nothing however late it comes, then one a frame', base === 0 && then.every((x) => x === 1), `${base}, then ${then}`);
  }

  // --- 34.8 Restart ---
  {
    const r = idle();
    r.engine.setSpeed(4);
    drive(r, repeat(23, 40)); // a remainder of some size at 4x
    r.engine.restart();
    r.sm.getBattlefield().objective.timeLimit = null;
    const per = drive(r, repeat(hz(60), 20), 50).perFrame;
    check('34.8 restart: the clock at 0, speed 1x, nothing carried over: the first frame sets the time base, then exactly one step a frame', per.every((x) => x === 1) && r.sm.getBattlefield().elapsedTime === 20 / STEPS_PER_SECOND && r.engine.getSpeed() === 1, `${counts(per)}, clock ${r.sm.getBattlefield().elapsedTime}`);
  }

  // --- 34.9 An error in a step ---
  {
    const r = idle();
    drive(r, repeat(hz(60), 10));
    let reported: string | null = null;
    r.engine.setOnError((m: string) => (reported = m));
    r.engine.setSpeed(4);
    const t0 = r.sm.getBattlefield().elapsedTime;
    let calls = 0;
    r.engine.update = () => { calls++; throw new Error('boom'); };
    const err = console.error; console.error = () => {};
    let threw = false;
    let n = -1;
    try { n = frameAfter(r, hz(60)); } catch { threw = true; }
    const later = drive(r, repeat(hz(60), 30), r.engine.lastTime).perFrame;
    console.error = err;
    delete r.engine.update; // the engine's own update again
    check('34.9 an error in a step at 4x: the frame does not throw, no further step in that frame or later, the clock where the failing step began, the run stopped with the error', !threw && n === 0 && calls === 1 && sum(later) === 0 && r.sm.getBattlefield().elapsedTime === t0 && r.engine.isPaused() && reported === 'boom', `steps ${n}, update called ${calls}, later ${sum(later)}, clock ${t0} → ${r.sm.getBattlefield().elapsedTime}`);
    r.engine.restart();
    r.sm.getBattlefield().objective.timeLimit = null;
    const per = drive(r, repeat(hz(60), 10), 0).perFrame;
    check('34.9 after a restart the run steps again, one a frame (no time kept from the failed run)', per.every((x) => x === 1) && r.engine.getError() === null, counts(per));
  }

  // --- 34.10 A hidden tab; 34.11 the first frame after start() ---
  {
    const r = idle();
    drive(r, repeat(hz(60), 60));
    const gap1 = frameAfter(r, 30000);
    const after1 = frameAfter(r, hz(60));
    r.engine.setSpeed(4);
    const gap4 = frameAfter(r, 30000);
    const after4 = frameAfter(r, hz(60));
    check('34.10 a tab hidden for 30 s: the first frame back counts 0.1 s (6 steps at 1x; at 4x the cap\'s 12), then one (4x: four) a frame, no catch-up', gap1 === 6 && after1 === 1 && gap4 === MAX_STEPS_PER_FRAME && after4 === 4, `1x ${gap1} then ${after1}; 4x ${gap4} then ${after4}`);
  }
  {
    const r = idle();
    r.engine.lastTime = 1000;
    const early = frameAfter(r, -5); // a frame that began 5 ms before the last one
    r.engine.frame(NaN);
    const nan = r.steps();
    const acc = r.engine.accumulator;
    const after = drive(r, repeat(hz(60), 10), 2000).perFrame;
    check('34.11 a frame that began before the last one, and a NaN timestamp: no step, no time backwards, the accumulator stays a number; the loop goes on', early === 0 && nan === 0 && Number.isFinite(acc) && r.sm.getBattlefield().elapsedTime === 10 / STEPS_PER_SECOND && after.every((x) => x === 1), `${early}, ${nan}, accumulator ${acc}, then ${counts(after)}`);
  }

  // --- 34.12 Paused AI timing stops the steps in the frame ---
  for (const timing of ['paused', 'realtime'] as const) {
    const r = run({ ...BATTLE_CONFIG, warriorCount: 0, objective: 'control' }, 1, { rules: false, aiTiming: timing });
    r.sm.getBattlefield().objective.timeLimit = null;
    // A layer that asks once, in the step that begins at 61/60 s, and waits until answered
    const layer = { waiting: false, asked: -1, ticks: 0, tick(e: number) { this.ticks++; if (this.asked < 0 && e >= 61 / 60) { this.asked = r.steps() + 1; this.waiting = true; } }, isWaiting() { return this.waiting; }, dispose() {} };
    r.engine.setControllers([layer]);
    r.engine.setSpeed(4);
    const per = drive(r, repeat(hz(60), 16)).perFrame; // frame 16 runs steps 61–64
    const clockAsked = r.sm.getBattlefield().elapsedTime;
    const r0 = renders;
    const waiting = drive(r, repeat(hz(60), 120), r.engine.lastTime).perFrame; // 2 s of waiting
    const ticksWaiting = layer.ticks;
    const drawnWaiting = renders - r0;
    layer.waiting = false; // the answer is in
    const resumed = drive(r, repeat(hz(60), 5), r.engine.lastTime).perFrame;
    if (timing === 'paused') {
      check('34.12 paused AI timing at 4x: the step in which the layer asks (the 2nd of its frame) is the last; no step while it waits (drawing goes on); answered, 4 a frame at once, nothing caught up', layer.asked === 62 && per[15] === 2 && clockAsked === 62 / STEPS_PER_SECOND && sum(waiting) === 0 && drawnWaiting === 121 && resumed.every((x) => x === 4) && ticksWaiting === 62, `asked in step ${layer.asked}, frame 16 ran ${per[15]}, clock ${clockAsked}, while waiting ${sum(waiting)} steps, ${drawnWaiting} frames drawn, then ${resumed}`);
    } else {
      check('34.12 real-time AI timing: the same layer waiting stops nothing (4 a frame throughout)', per.every((x) => x === 4) && waiting.every((x) => x === 4) && layer.asked === 62, `frame 16 ran ${per[15]}, while waiting ${counts(waiting)}`);
    }
  }

  // --- 34.13 Nothing after the time limit ---
  for (const [name, ms, sp] of [['60 Hz 4x', hz(60), 4], ['7 steps a frame at 4x (the end inside a frame)', 7000 / (4 * STEPS_PER_SECOND), 4], ['slow frames 0.1 s 2x', 100, 2]] as Array<[string, number, number]>) {
    // P9's probe: three West soldiers on a control point from the start, one East soldier far away
    const r = run({ ...BATTLE_CONFIG, objective: 'control', warriorCount: 20, heroesPerSide: 1, presetGrid: Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN)) }, 7, { rules: false });
    const bf = r.sm.getBattlefield();
    const p = bf.objective.points[0];
    const keep = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO).slice(0, 3);
    const e = bf.units.find((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO)!;
    for (const u of [...bf.units]) if (!keep.includes(u) && u !== e) r.sm.removeUnit(u.id);
    const place = (u: IUnit, x: number, y: number) => { const ox = u.position.x, oy = u.position.y; u.position = { x, y }; r.sm.syncPosition(u, ox, oy); };
    keep.forEach((u, i) => place(u, p.position.x + 0.5 + i * 0.95, p.position.y + 0.5));
    place(e, 140.5, 140.5);
    r.engine.setSpeed(sp);
    let t = 0;
    r.engine.frame(t);
    let endFrame = -1;
    let frames = 0;
    while (!r.result() && frames < 100000) { t += ms; const before = r.steps(); r.engine.frame(t); frames++; if (r.result()) endFrame = r.steps() - before; }
    const stepsAtEnd = r.steps();
    const after = drive(r, repeat(ms, 20), t).perFrame;
    const held = (CONTROL_TIME_LIMIT - CONTROL_CAPTURE_SECONDS) * CONTROL_POINTS_PER_SEC;
    const res = r.result();
    check(`34.13 control, ${name}: the match ends exactly at ${CONTROL_TIME_LIMIT} s (step ${CONTROL_TIME_LIMIT * STEPS_PER_SECOND}, the clock too), scores ${held} (held from 3 s to the limit, nothing past it), no step after`, res?.time === CONTROL_TIME_LIMIT && bf.elapsedTime === CONTROL_TIME_LIMIT && stepsAtEnd === CONTROL_TIME_LIMIT * STEPS_PER_SECOND && Math.abs(bf.objective.scores.friendly - held) < 1e-6 && res?.scores?.friendly === held && sum(after) === 0, `ended ${res?.time} (${res?.reason}), clock ${bf.elapsedTime}, ${stepsAtEnd} steps (${endFrame} in the last frame), score ${bf.objective.scores.friendly.toFixed(9)}, shown ${res?.scores?.friendly}, steps after ${sum(after)}`);
  }
  {
    // Elimination and base end on their time limit at exactly 500 s too (heroes only, standing)
    for (const objective of ['elimination', 'base'] as const) {
      const r = run({ ...BATTLE_CONFIG, warriorCount: 0, objective }, 1, { rules: false });
      for (const h of r.sm.getHeroes()) h.controller = 'user'; // nobody moves: no base falls
      while (!r.result() && r.steps() < 40000) r.engine.step();
      const res = r.result();
      check(`34.13 ${objective}: ends on its time limit at exactly ${MATCH_TIME_LIMIT} s, the clock too`, res?.time === MATCH_TIME_LIMIT && r.sm.getBattlefield().elapsedTime === MATCH_TIME_LIMIT && res?.reason === 'time' && r.steps() === MATCH_TIME_LIMIT * STEPS_PER_SECOND, `${res?.reason} at ${res?.time}, ${r.steps()} steps`);
    }
  }

  // --- 34.14 onStep per step, the recorder per simulated time, drawing once per frame ---
  {
    const record = (ms: number, sp: number) => {
      const r = run({ ...BATTLE_CONFIG, objective: 'elimination', presetGrid: fixedMap }, 5);
      const rec = new ReplayRecorder({ ...BATTLE_CONFIG }, 'fixed', r.sm.getBattlefield());
      let observed = 0;
      r.onStep(() => { observed++; rec.sample(); });
      r.engine.setSpeed(sp);
      const r0 = renders;
      let t = 0, frames = 0;
      r.engine.frame(t);
      while (r.steps() < 30 * STEPS_PER_SECOND && frames < 100000) { t += ms; r.engine.frame(t); frames++; }
      const times = (rec.replay().frames as any[]).map((f) => f.t);
      return { observed, steps: r.steps(), frames: frames + 1, drawn: renders - r0, times, hash: hashOf(r.sm, null) };
    };
    const a = record(hz(60), 1), b = record(hz(60), 4), c = record(hz(144), 4);
    check('34.14 onStep runs once per step (60 Hz 1x, 60 Hz 4x, 144 Hz 4x)', a.observed === a.steps && b.observed === b.steps && c.observed === c.steps, `${a.observed}/${a.steps}, ${b.observed}/${b.steps}, ${c.observed}/${c.steps}`);
    check('34.14 the replay recorder keeps 3 frames per simulated second whatever the speed: the same frames at the same times at 1x and 4x (not 4 per drawn frame)', a.times.length === b.times.length && JSON.stringify(a.times) === JSON.stringify(b.times) && JSON.stringify(a.times) === JSON.stringify(c.times) && a.times.length >= 90 && a.times.length <= 92, `${a.times.length} / ${b.times.length} / ${c.times.length} frames in 30 s`);
    check('34.14 drawing runs once per frame, not per step (4x: a quarter as many frames drawn as steps)', a.drawn === a.frames && b.drawn === b.frames && b.frames * 4 <= b.steps + 4 && a.hash === b.hash && b.hash === c.hash, `1x ${a.drawn} drawn / ${a.steps} steps; 4x ${b.drawn} / ${b.steps}; 144 Hz 4x ${c.drawn} / ${c.steps}`);
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}

if (process.argv[2] === 'bench') bench();
else main();
