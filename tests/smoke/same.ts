// Same seed, same steps: prints a hash of the full battlefield after each case, so two builds
// (main and a branch) can be compared line by line. The second robustness pass must not
// change any simulation result. Usage: node out/same.js > out/same-<build>.txt
// 2026-11-22 (P9): the cases run the browser's fixed steps (engine.step(), SIM_STEP = 1/60 s,
// the clock on the step grid), so each hash is the battle the browser plays with that seed. Until
// then they ran update(1/30) with the clock summed by hand (out/same-main.before-fixed-step.txt).
import { createHash } from 'node:crypto';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, DEFAULT_CONFIG, Objective, SimConfig } from '../../src/types/types';
import { STEPS_PER_SECOND } from '../../src/engine/Rules';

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

const cases: Array<[string, SimConfig | 'stress', number]> = [
  ['classic default', DEFAULT_CONFIG, 120],
  ['classic waves x5', { ...DEFAULT_CONFIG, warriorCount: 800, waveMultiplier: 5 }, 90],
  ['stress', 'stress', 30],
];
for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
  cases.push([`battle ${objective} random`, { ...BATTLE_CONFIG, objective }, 400]);
  cases.push([`battle ${objective} fixed`, { ...BATTLE_CONFIG, objective, presetGrid: decodeGrid(FIXED_MAP)! }, 400]);
}

for (const [name, config, seconds] of cases) {
  for (const s of [1, 2]) {
    seed(4242 * s);
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    let result: unknown = null;
    engine.setOnMatchEnd((r: unknown) => (result = r));
    if (config === 'stress') engine.restartStressTest();
    else { engine.applyConfig(config); engine.restart(); }
    const bf = sm.getBattlefield();
    for (let i = 0; i < seconds * STEPS_PER_SECOND && !result; i++) engine.step();
    // 2026-10-22: a hero's via progress (D60) is left out while unused (null), so builds before and
    // after the field was added can be compared
    const state = JSON.stringify({ units: bf.units, objective: bf.objective, stats: bf.stats, wave: bf.waveNumber, t: bf.elapsedTime, result }, (k, v) => (k === 'viaReached' && v === null ? undefined : v));
    console.log(`${name.padEnd(28)} seed ${s}  ${createHash('sha256').update(state).digest('hex').slice(0, 16)}  units ${bf.units.length}`);
  }
}
