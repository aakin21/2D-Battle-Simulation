// Extreme maps: all mountain, all open, all swamp, and a map split in two by a wall of
// mountains (the armies can never meet). No exceptions; battles must still end.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { decodeGrid, encodeGrid } from '../../src/state/MapStore';
import { BATTLE_CONFIG, DEFAULT_CONFIG, GRID_SIZE, Objective, TerrainType } from '../../src/types/types';
import { SIM_STEP, STEPS_PER_SECOND } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const fill = (t: TerrainType) => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(t));
const split = fill(TerrainType.OPEN); for (let y = 0; y < GRID_SIZE; y++) for (let x = 73; x < 77; x++) split[y][x] = TerrainType.MOUNTAIN;
const maps: Record<string, TerrainType[][]> = { 'all mountain': fill(TerrainType.MOUNTAIN), 'all open': fill(TerrainType.OPEN), 'all swamp': fill(TerrainType.SWAMP), 'split by a wall': split };

for (const [name, grid] of Object.entries(maps)) {
  check(`${name}: survives encode/decode`, JSON.stringify(decodeGrid(encodeGrid(grid))) === JSON.stringify(grid));
  for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    let ended: any = null;
    engine.setOnMatchEnd((r: any) => (ended = r));
    let err = '';
    try {
      engine.applyConfig({ ...BATTLE_CONFIG, objective, presetGrid: grid });
      engine.restart();
      const bf = sm.getBattlefield();
      for (let t = 0; t < 505 && !ended; t += SIM_STEP) engine.step();
    } catch (e: any) { err = e?.stack?.split('\n').slice(0, 2).join(' | ') ?? String(e); }
    const units = sm.getBattlefield().units.length;
    check(`${name} / ${objective}: no exception, match ends`, !err && !!ended, err || `units ${units}, ${ended ? `${ended.winner ?? 'draw'} ${ended.reason} @${ended.time.toFixed(0)}s` : 'not ended'}`);
  }
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  let err = '';
  try { engine.applyConfig({ ...DEFAULT_CONFIG, presetGrid: grid }); engine.restart(); for (let i = 0; i < 30 * STEPS_PER_SECOND; i++) engine.step(); } catch (e: any) { err = String(e); }
  check(`${name} / classic: no exception`, !err, err || `units ${sm.getBattlefield().units.length}`);
}
// Damaged saved maps
const bad = ['v1;150;01000000000', 'v1;150;' + Array(150).fill('0150').join('/') + 'x', '', 'v2;150;0150', 123 as unknown as string, null as unknown as string];
for (const text of bad) {
  let res: unknown = 'threw';
  const t0 = Date.now();
  try { res = decodeGrid(text); } catch { /* reported below */ }
  check(`damaged map ${JSON.stringify(String(text).slice(0, 24))} is refused quickly`, res === null && Date.now() - t0 < 1000, `${res === 'threw' ? 'threw' : res === null ? 'null' : 'decoded'} in ${Date.now() - t0} ms`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
