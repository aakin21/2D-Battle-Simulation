// Headless smoke test of the simulation (D24). Runs many
// configurations with seeded randomness and checks invariants while they run:
// finite numbers, units inside the map and off mountains, HP in range, matches that end,
// and the engine time per step. Usage: node out/engine.js [quick | seed <n>]
// 2026-11-22 (P9): every case runs the browser's fixed steps (engine.step(), 1/60 s). The cases
// "dt 0.4 (4x speed)" are gone: at every speed the simulation now takes the same 1/60 s steps, so
// a 4x match is the 1x match (timestep.ts checks the loop at every speed and frame rate).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import {
  BATTLE_CONFIG, DEFAULT_CONFIG, Faction, GRID_SIZE, IHero, Objective, SimConfig, TerrainDensity,
  TerrainType, UnitType,
} from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';
import { spawn } from 'node:child_process';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });

function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Case { name: string; config?: SimConfig; stress?: boolean; seconds: number; mustEnd?: number }

const quick = process.argv[2] === 'quick';
const oneSeed = process.argv[2] === 'seed' ? Number(process.argv[3]) : null;
const fixed = decodeGrid(FIXED_MAP)!;
const cases: Case[] = [];
for (const terrain of ['light', 'normal', 'dense'] as TerrainDensity[]) {
  cases.push({ name: `classic default ${terrain}`, config: { ...DEFAULT_CONFIG, terrainDensity: terrain }, seconds: 120 });
}
cases.push({ name: 'classic 0 warriors', config: { ...DEFAULT_CONFIG, warriorCount: 0 }, seconds: 60 });
cases.push({ name: 'classic 2000 warriors, waves x10', config: { ...DEFAULT_CONFIG, warriorCount: 2000, waveMultiplier: 10 }, seconds: 40 });
cases.push({ name: 'stress', stress: true, seconds: 40 });
for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
  for (const terrain of ['light', 'normal', 'dense'] as TerrainDensity[]) {
    const limit = objective === 'control' ? 480 : 500;
    cases.push({ name: `battle ${objective} ${terrain} random`, config: { ...BATTLE_CONFIG, objective, terrainDensity: terrain }, seconds: limit + 5, mustEnd: limit + 1 });
  }
  const limit = objective === 'control' ? 480 : 500;
  cases.push({ name: `battle ${objective} fixed map`, config: { ...BATTLE_CONFIG, objective, presetGrid: fixed }, seconds: limit + 5, mustEnd: limit + 1 });
  cases.push({ name: `battle ${objective} 0 soldiers`, config: { ...BATTLE_CONFIG, objective, warriorCount: 0 }, seconds: limit + 5, mustEnd: limit + 1 });
  cases.push({ name: `battle ${objective} 1 soldier`, config: { ...BATTLE_CONFIG, objective, warriorCount: 1 }, seconds: limit + 5, mustEnd: limit + 1 });
}
cases.push({ name: 'battle elimination 2000/side', config: { ...BATTLE_CONFIG, warriorCount: 2000 }, seconds: quick ? 30 : 120 });
const seeds = quick ? [1] : oneSeed !== null ? [oneSeed] : [1, 2, 3];

function runCases(): void {
let failures = 0;
const rows: string[] = [];
for (const c of cases) {
  for (const s of seeds) {
    seed(1000 * s + 7);
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    let ended: any = null;
    engine.setOnMatchEnd((r: any) => { ended = r; });
    const problems: string[] = [];
    try {
      if (c.stress) engine.restartStressTest();
      else { engine.applyConfig(c.config!); engine.restart(); }
    } catch (e) { problems.push(`setup threw: ${e}`); }
    const bf = sm.getBattlefield();
    let maxMs = 0, totalMs = 0, frames = 0, offMap = 0, onMountain = 0, badNum = 0, badHp = 0;
    const startUnits = bf.units.length;
    for (let t = 0; t < c.seconds && !ended && problems.length === 0; t += SIM_STEP) {
      const t0 = performance.now();
      try { engine.step(); } catch (e: any) { problems.push(`step threw at t=${t.toFixed(1)}: ${e?.stack?.split('\n').slice(0, 3).join(' | ')}`); break; }
      const ms = performance.now() - t0; totalMs += ms; frames++; if (ms > maxMs) maxMs = ms;
      if (frames % 10 !== 0) continue;
      for (const u of bf.units) {
        const { x, y } = u.position;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(u.hp) || !Number.isFinite(u.courage)) badNum++;
        if (x < 0 || y < 0 || x >= GRID_SIZE || y >= GRID_SIZE) { offMap++; continue; }
        if (bf.grid[Math.floor(y)][Math.floor(x)] === TerrainType.MOUNTAIN) onMountain++;
        if (u.hp > u.maxHp + 1e-9 || u.hp <= 0) badHp++;
        if (u.unitType === UnitType.HERO) {
          const tp = (u as IHero).taskPoint;
          if (tp && (!Number.isFinite(tp.x) || !Number.isFinite(tp.y))) badNum++;
        }
      }
    }
    if (badNum) problems.push(`${badNum} non-finite values`);
    if (offMap) problems.push(`${offMap} unit samples off the map`);
    if (badHp) problems.push(`${badHp} unit samples with HP out of range`);
    if (c.mustEnd !== undefined && !ended) problems.push(`no result by ${c.seconds} s`);
    if (ended && c.mustEnd !== undefined && ended.time > c.mustEnd) problems.push(`ended late at ${ended.time.toFixed(1)} s`);
    // P9: a match that ends on its time limit ends exactly there, the clock with it (nothing past it)
    const limit = bf.objective.timeLimit;
    if (ended && (ended.reason === 'time' || ended.reason === 'points') && !(ended.time === limit && bf.elapsedTime === limit)) problems.push(`time-limit end at ${ended.time} s, clock ${bf.elapsedTime} s (limit ${limit})`);
    const end = ended ? `${ended.winner === null ? 'draw' : ended.winner === Faction.FRIENDLY ? 'west' : 'east'} ${ended.reason} @${ended.time.toFixed(0)}s` : `running @${bf.elapsedTime.toFixed(0)}s`;
    const note = onMountain ? ` mountainSamples=${onMountain}` : '';
    if (problems.length) failures++;
    rows.push(`${problems.length ? 'FAIL' : 'ok  '}  ${c.name.padEnd(38)} seed ${s}  units ${String(startUnits).padStart(4)}→${String(bf.units.length).padStart(4)}  ${end.padEnd(26)} avg ${(totalMs / Math.max(1, frames)).toFixed(2)} ms max ${maxMs.toFixed(1)} ms${note}${problems.length ? '  ' + problems.join('; ') : ''}`);
    console.log(rows[rows.length - 1]);
  }
}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
}

// 2026-11-22: all three seeds run in three processes at once (`seed <n>` each); with the browser's
// 1/60 s steps the suite took about 6 minutes in one. Their rows one seed after another, then the
// last line for all.
if (quick || oneSeed !== null) runCases();
else {
  const outs: string[] = [];
  let left = seeds.length;
  seeds.forEach((s, i) => {
    const child = spawn(process.execPath, ['--no-warnings', process.argv[1], 'seed', String(s)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => {
      outs[i] = out.trimEnd() + (code ? `\nseed ${s}: exited with ${code}` : '');
      if (--left > 0) return;
      let failed = 0;
      for (const o of outs) {
        const lines = o.split('\n');
        const last = lines.pop();
        if (lines.length) console.log(lines.join('\n'));
        const n = /^(\d+) FAILED$/.exec(last ?? '');
        if (last !== 'ALL PASS') failed += n ? Number(n[1]) : 1;
        if (last !== 'ALL PASS' && !n) console.log(last);
      }
      console.log(failed ? `${failed} FAILED` : 'ALL PASS');
    });
  });
}
