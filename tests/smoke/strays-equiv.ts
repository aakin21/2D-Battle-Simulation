// strayClusters with buckets must return exactly what the original plain scan returned (same
// clusters, same member order, bit-identical centres), so regroup targets and AI reports do not
// change. Many battle states: 3 army sizes × 3 objectives × 4 seeds, sampled at several times.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { strayClusters, isStray, STRAY_LINK_DISTANCE, StrayCluster } from '../../src/engine/Strays';
import { BATTLE_CONFIG, BehaviorState, Faction, IUnit, Objective, UnitType } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
function seed(s: number): void {
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// The original implementation (before pass 5), unchanged
function original(sm: StateManager, faction: Faction): StrayCluster[] {
  const strays = sm.getBattlefield().units.filter((u) => u.faction === faction && u.unitType !== UnitType.HERO && u.hp > 0 && isStray(sm, u));
  const seen = new Set<number>();
  const clusters: StrayCluster[] = [];
  const link2 = STRAY_LINK_DISTANCE * STRAY_LINK_DISTANCE;
  for (let i = 0; i < strays.length; i++) {
    if (seen.has(i)) continue;
    const members: IUnit[] = [];
    const queue = [i];
    seen.add(i);
    while (queue.length > 0) {
      const a = strays[queue.pop()!];
      members.push(a);
      for (let j = 0; j < strays.length; j++) {
        if (seen.has(j)) continue;
        const b = strays[j];
        if ((a.position.x - b.position.x) ** 2 + (a.position.y - b.position.y) ** 2 <= link2) { seen.add(j); queue.push(j); }
      }
    }
    const n = members.length;
    clusters.push({
      center: { x: members.reduce((s, u) => s + u.position.x, 0) / n, y: members.reduce((s, u) => s + u.position.y, 0) / n },
      soldiers: n,
      avgHpPercent: Math.round((100 * members.reduce((s, u) => s + u.hp / u.maxHp, 0)) / n),
      avgCourage: Math.round(members.reduce((s, u) => s + u.courage, 0) / n),
      fleeing: members.filter((u) => u.state === BehaviorState.FLEE).length,
    });
  }
  return clusters.sort((a, b) => b.soldiers - a.soldiers);
}

let checks = 0, mismatches = 0, tOld = 0, tNew = 0;
const samples = [0, 5, 30, 90, 200];
for (const soldiers of [150, 600, 2000]) {
  for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
    for (const s of [1, 2, 3, 4]) {
      seed(7000 + s * 13 + soldiers);
      const sm = new StateManager();
      const engine = new SimulationEngine(sm, stub, stub) as any;
      let ended = false;
      engine.setOnMatchEnd(() => (ended = true));
      engine.applyConfig({ ...BATTLE_CONFIG, warriorCount: soldiers, objective });
      engine.restart();
      const bf = sm.getBattlefield();
      let next = 0;
      for (let t = 0; t <= samples[samples.length - 1] && !ended; t += 0.1) {
        if (next < samples.length && t >= samples[next] - 1e-9) {
          next++;
          for (const f of [Faction.FRIENDLY, Faction.ENEMY]) {
            const a0 = performance.now(); const a = original(sm, f); tOld += performance.now() - a0;
            const b0 = performance.now(); const b = strayClusters(sm, f); tNew += performance.now() - b0;
            checks++;
            if (JSON.stringify(a) !== JSON.stringify(b.map(({ members: _m, ...c }) => c))) { mismatches++; if (mismatches <= 3) console.log(`MISMATCH soldiers=${soldiers} ${objective} seed ${s} t=${t.toFixed(1)} faction ${f}`); }
          }
        }
        engine.update(0.1);
        bf.elapsedTime += 0.1;
      }
    }
  }
}
console.log(`${checks} comparisons, ${mismatches} mismatches; time original ${tOld.toFixed(0)} ms, buckets ${tNew.toFixed(0)} ms`);
console.log(mismatches === 0 && checks > 0 ? 'ALL PASS' : 'FAILED');
