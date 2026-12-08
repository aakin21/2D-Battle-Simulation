// findNearestEnemyAnywhere with the ring search must return exactly the unit the original scan
// returned (same object, ties included), for every unit in many battle states: 4 army sizes ×
// 3 objectives × 3 seeds, sampled at several times, before and after one side loses all its
// heroes. Then the time of both in the case that was slow (2,000 per side, no west heroes).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { findNearestEnemyAnywhere } from '../../src/engine/UnitHelpers';
import { BATTLE_CONFIG, DEFAULT_CONFIG, Faction, IUnit, Objective } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
function seed(s: number): void {
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// The original implementation, unchanged
function original(sm: StateManager, unit: IUnit): IUnit | null {
  let nearest: IUnit | null = null;
  let minD2 = Infinity;
  for (const other of sm.getBattlefield().units) {
    if (other.faction === unit.faction || other.hp <= 0) continue;
    const dx = other.position.x - unit.position.x;
    const dy = other.position.y - unit.position.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < minD2) { minD2 = d2; nearest = other; }
  }
  return nearest;
}

let checks = 0, mismatches = 0, ties = 0;
function compareAll(sm: StateManager, label: string) {
  for (const u of sm.getBattlefield().units) {
    const a = original(sm, u);
    const b = findNearestEnemyAnywhere(sm, u);
    checks++;
    if (sm.wasNearestTied()) ties++;
    if (a !== b) { mismatches++; if (mismatches <= 5) console.log(`MISMATCH ${label} unit ${u.id}: ${a?.id} vs ${b?.id}`); }
  }
}
for (const soldiers of [0, 20, 150, 600]) {
  for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
    for (const s of [1, 2, 3]) {
      seed(9100 + s * 7 + soldiers);
      const sm = new StateManager();
      const engine = new SimulationEngine(sm, stub, stub) as any;
      engine.applyConfig({ ...BATTLE_CONFIG, warriorCount: soldiers, objective });
      engine.restart();
      const bf = sm.getBattlefield();
      for (const [t, killHeroes] of [[0, false], [8, false], [30, true], [45, false], [120, false]] as Array<[number, boolean]>) {
        while (bf.elapsedTime < t && !engine.getResult()) { engine.update(0.1); bf.elapsedTime += 0.1; }
        if (killHeroes) for (const h of [...sm.getHeroes()]) if (h.faction === Faction.FRIENDLY) sm.removeUnit(h.id);
        compareAll(sm, `${soldiers}/side ${objective} seed ${s} t=${t}`);
      }
    }
  }
}
// Classic mode too (warriors, berserker waves)
{
  seed(4242);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...DEFAULT_CONFIG, waveMultiplier: 3 });
  engine.restart();
  const bf = sm.getBattlefield();
  for (const t of [0, 31, 95]) { while (bf.elapsedTime < t) { engine.update(0.1); bf.elapsedTime += 0.1; } compareAll(sm, `classic t=${t}`); }
}
console.log(`${checks} units compared, ${ties} exact ties resolved by the scan, ${mismatches} mismatches`);

// Speed in the slow case
{
  seed(5);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, warriorCount: 2000 });
  engine.restart();
  for (const h of [...sm.getHeroes()]) if (h.faction === Faction.FRIENDLY) sm.removeUnit(h.id);
  const units = sm.getBattlefield().units;
  let t0 = performance.now(); for (const u of units) original(sm, u); const tOld = performance.now() - t0;
  t0 = performance.now(); for (const u of units) findNearestEnemyAnywhere(sm, u); const tNew = performance.now() - t0;
  console.log(`one pass over ${units.length} units: scan ${tOld.toFixed(1)} ms, ring search ${tNew.toFixed(1)} ms`);
}
console.log(mismatches === 0 && checks > 0 ? 'ALL PASS' : 'FAILED');
