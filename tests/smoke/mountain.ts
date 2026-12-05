// Which units end up on mountain tiles in stress mode (seed 3), and how they got there.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { BehaviorState, TerrainType, UnitType } from '../../src/types/types';
(globalThis as any).requestAnimationFrame = () => 0; (globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
function seed(s: number): void { Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
seed(3007);
const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
engine.restartStressTest();
const bf = sm.getBattlefield();
const prev = new Map<string, { x: number; y: number; state: number }>();
const seen = new Set<string>();
let frames = 0, reports = 0;
for (let t = 0; t < 40 && reports < 8; t += 1 / 30) {
  for (const u of bf.units) prev.set(u.id, { x: u.position.x, y: u.position.y, state: u.state });
  engine.update(1 / 30); bf.elapsedTime += 1 / 30; frames++;
  for (const u of bf.units) {
    const tx = Math.floor(u.position.x), ty = Math.floor(u.position.y);
    if (bf.grid[ty]?.[tx] !== TerrainType.MOUNTAIN || seen.has(u.id)) continue;
    seen.add(u.id); reports++;
    const p = prev.get(u.id)!;
    const pt = bf.grid[Math.floor(p.y)]?.[Math.floor(p.x)];
    console.log(`t=${t.toFixed(2)} ${UnitType[u.unitType]} ${u.id} state ${BehaviorState[p.state]}→${BehaviorState[u.state]} from (${p.x.toFixed(2)},${p.y.toFixed(2)}) tile ${TerrainType[pt]} to (${u.position.x.toFixed(2)},${u.position.y.toFixed(2)}) MOUNTAIN, step ${Math.hypot(u.position.x - p.x, u.position.y - p.y).toFixed(3)}`);
  }
}
console.log(`units that ever stood on a mountain tile: ${seen.size} (in ${frames} frames)`);
