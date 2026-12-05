// Regroup (2026-10-10, author's live test): hero 3 stood for ~3 minutes on a regroup order next
// to "146 strays" that never joined. A stray cluster spread around the hero has its centre next
// to the hero while every soldier is out of its sight; the hero walked to the centre and stayed.
// Now it walks to the cluster's nearest soldier and sweeps the cluster.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { strayClusters } from '../../src/engine/Strays';
import { BATTLE_CONFIG, Faction, GRID_SIZE, TerrainType, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));

function ring(radius: number) {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 120, friendlyAI: 'llm', enemyAI: 'none' });
  engine.restart();
  const bf = sm.getBattlefield();
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)!;
  // the other west heroes far away in the south-east corner area; enemies far east
  for (const h of sm.getHeroes()) if (h !== hero && h.faction === Faction.FRIENDLY) h.position = { x: 60.5, y: 140.5 + h.heroIndex };
  hero.position = { x: 40.5, y: 75.5 };
  const west = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  west.forEach((u, i) => {
    const a = (2 * Math.PI * i) / west.length;
    u.position = { x: 40.5 + radius * Math.cos(a), y: 75.5 + radius * Math.sin(a) };
  });
  for (const u of bf.units) if (u.faction === Faction.ENEMY) u.position = { x: 140.5, y: u.position.y };
  bf.units.forEach((u) => sm.syncPosition(u, u.position.x, u.position.y));
  return { sm, engine, bf, hero };
}

{
  const { sm, engine, bf, hero } = ring(20);
  const before = strayClusters(sm, Faction.FRIENDLY);
  const c = before[0];
  check('setup: one stray cluster around the hero, centre next to it, all out of sight', before.length === 1 && Math.hypot(c.center.x - hero.position.x, c.center.y - hero.position.y) < 2 && c.soldiers === 120, `${before.length} clusters, ${c?.soldiers} soldiers, centre ${Math.hypot(c.center.x - hero.position.x, c.center.y - hero.position.y).toFixed(1)} tiles away`);
  engine.issueCommand(hero, { type: 'regroup' }, 'llm');
  const start = { ...hero.position };
  for (let t = 0; t < 4; t += SIM_STEP) { engine.step(); }
  check('regroup: the hero walks toward the cluster\'s soldiers (does not stand at the centre)', Math.hypot(hero.position.x - start.x, hero.position.y - start.y) > 3, `moved ${Math.hypot(hero.position.x - start.x, hero.position.y - start.y).toFixed(1)} tiles in 4 s`);
  let t = 4;
  for (; t < 120 && strayClusters(sm, Faction.FRIENDLY).length > 0; t += SIM_STEP) { engine.step(); }
  const left = strayClusters(sm, Faction.FRIENDLY).reduce((s, x) => s + x.soldiers, 0);
  check('regroup: every stray of the ring is collected', left === 0, `${left} strays left after ${t.toFixed(0)} s`);
}
{
  // a compact cluster: the hero still goes to it and collects it
  const { sm, engine, bf, hero } = ring(0.1);
  for (const u of bf.units) if (u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO) { u.position = { x: 80.5 + (u.position.x % 3), y: 75.5 + (u.position.y % 3) }; sm.syncPosition(u, u.position.x, u.position.y); }
  engine.issueCommand(hero, { type: 'regroup' }, 'llm');
  let t = 0;
  for (; t < 60 && strayClusters(sm, Faction.FRIENDLY).length > 0; t += SIM_STEP) { engine.step(); }
  check('regroup: a compact cluster 40 tiles away is collected', strayClusters(sm, Faction.FRIENDLY).length === 0, `${t.toFixed(0)} s`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
