// Edge cases of units taking up room (D53), the step guard and the hero behind its soldiers
// (D48), 2026-10-18. Battle mode; classic keeps Phase 1.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { Pathfinder } from '../../src/engine/Pathfinder';
import { COMBAT_RANGE, SIM_STEP } from '../../src/engine/Rules';
import { BATTLE_CONFIG, BehaviorState, Faction, GRID_SIZE, IHero, TerrainType, UnitType } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
type G = TerrainType[][];

function world(grid: G, n: number) {
  let s = 13; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: grid, objective: 'elimination', warriorCount: n, friendlyAI: 'llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  const W = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  const E = bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO);
  const park = () => { for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 5.5 + h.heroIndex * 40 }; };
  const sync = () => bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: () => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(); } };
  return { sm, engine, bf, hero, W, E, park, sync, run };
}
const disc = (list: any[], n: number, cx: number, cy: number, r: number) => list.forEach((u, i) => { if (i >= n) { u.position = { x: u.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 3.5 + (i % 140) }; return; } const rr = Math.sqrt(i / n) * r, a = i * 2.399963; u.position = { x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }; });

// 1. Surrounded: enemies on every side, the middle of the enemies on top of the soldiers' middle
{
  const w = world(open(), 80); w.park();
  w.hero.position = { x: 70.5, y: 75.5 };
  disc(w.W, 40, 70.5, 75.5, 4);
  w.E.forEach((u, i) => { if (i >= 60) { u.position = { x: 146.5, y: 3.5 + (i % 140) }; return; } const a = (i / 60) * 2 * Math.PI; u.position = { x: 70.5 + 12 * Math.cos(a), y: 75.5 + 12 * Math.sin(a) }; });
  w.sync();
  w.engine.issueCommand(w.hero, { type: 'hold', at: { x: 70, y: 75 } }, 'llm');
  let finite = true;
  w.run(5, () => { const p = w.hero.standPoint; if (p && !(Number.isFinite(p.x) && Number.isFinite(p.y))) finite = false; if (!Number.isFinite(w.hero.position.x)) finite = false; });
  check('surrounded: the stand point and the hero stay finite (no NaN)', finite, JSON.stringify(w.hero.standPoint));
}
// 2. Stand point at the map edge or behind a mountain: always a reachable tile
{
  const grid = open();
  for (let y = 60; y <= 90; y++) for (let x = 2; x <= 8; x++) grid[y][x] = TerrainType.MOUNTAIN; // a wall behind the army
  const w = world(grid, 80); w.park();
  w.hero.position = { x: 12.5, y: 75.5 };
  disc(w.W, 40, 13.5, 75.5, 4);
  disc(w.E, 40, 26, 75.5, 4);
  w.sync();
  w.engine.issueCommand(w.hero, { type: 'hold', at: { x: 12, y: 75 } }, 'llm');
  let bad = 0, samples = 0, onBlocked = 0;
  w.run(8, () => { const p = w.hero.standPoint; if (p) { samples++; if ((Pathfinder as any).isBlocked(w.bf.grid, Math.floor(p.x), Math.floor(p.y))) bad++; } if ((Pathfinder as any).isBlocked(w.bf.grid, Math.floor(w.hero.position.x), Math.floor(w.hero.position.y))) onBlocked++; });
  check('stand point against a mountain wall: never on a blocked tile', samples > 0 && bad === 0, `${bad} of ${samples}`);
  check('  ... and the hero never stands on a blocked tile', onBlocked === 0, `${onBlocked} frames`);
}
// 3. lead with no soldiers near: no stand point; the hero does not charge alone either?
{
  const w = world(open(), 20); w.park();
  w.hero.position = { x: 50.5, y: 75.5 };
  disc(w.W, 0, 50, 75, 1);
  disc(w.E, 10, 62, 75.5, 2);
  w.sync();
  w.engine.issueCommand(w.hero, { type: 'lead' }, 'llm');
  w.run(4);
  const d = Math.hypot(w.hero.position.x - 62, w.hero.position.y - 75.5);
  console.log(`INFO  lead with no soldiers: the hero is ${d.toFixed(1)} tiles from the enemy group after 4 s (stand point ${JSON.stringify(w.hero.standPoint)}): it ${d < 6 ? 'charges like attack' : 'stays back'}`);
}
// 4. Pushing must not keep breaking fights: attackers in range keep attacking
{
  const w = world(open(), 300); w.park();
  w.hero.position = { x: 40.5, y: 75.5 };
  disc(w.W, 200, 60, 75.5, 7);
  disc(w.E, 200, 75, 75.5, 7);
  w.sync();
  for (const h of w.sm.getHeroes()) w.engine.issueCommand(h, { type: 'hold', at: { x: Math.floor(h.position.x), y: Math.floor(h.position.y) } }, 'llm');
  let inRange = 0, attacking = 0;
  w.run(20, () => {
    for (const u of w.bf.units) {
      if (u.unitType === UnitType.HERO || u.hp <= 0) continue;
      let near = false;
      w.sm.forEachInRadius(u.position.x, u.position.y, COMBAT_RANGE, (o) => { if (o.faction !== u.faction && o.hp > 0) near = true; });
      if (near) { inRange++; if (u.state === BehaviorState.ATTACK) attacking++; }
    }
  });
  check('units with an enemy in combat range are attacking (pushes do not keep breaking fights)', inRange > 0 && attacking / inRange > 0.9, `${(100 * attacking / Math.max(1, inRange)).toFixed(1)}% of ${inRange} samples`);
}
// 5. A narrow pass: nobody enters the mountains (until P9 at 4x game speed, steps of 0.4 s; since
// the fixed step every speed runs the same 1/60 s steps)
{
  const grid = open();
  for (let y = 0; y < GRID_SIZE; y++) for (let x = 60; x <= 80; x++) if (Math.abs(y - 75) > 4.5) grid[y][x] = TerrainType.MOUNTAIN;
  const w = world(grid, 300); w.park();
  w.hero.position = { x: 45.5, y: 75.5 };
  disc(w.W, 300, 45.5, 75.5, 8);
  w.E.forEach((u) => (u.position = { x: 146.5, y: 3.5 + (Number(u.id.replace(/\D/g, '')) % 140) }));
  w.sync();
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 100, y: 75 } }, 'llm');
  const inside = new Set<string>();
  w.run(90, () => { for (const u of w.bf.units) if (w.bf.grid[Math.floor(u.position.y)]?.[Math.floor(u.position.x)] === TerrainType.MOUNTAIN) inside.add(u.id); });
  const through = w.W.filter((u) => u.hp > 0 && u.position.x > 82).length;
  check('narrow pass (every speed runs the same 1/60 s steps since P9; 0.4 s steps until then): no unit enters a mountain tile', inside.size === 0, `${inside.size} units`);
  check('  ... and the army gets through', through >= 290, `${through}/300`);
}
// 6. Separation cost when a whole battle starts stacked (2000 per side on a few tiles)
{
  const w = world(open(), 2000); w.park();
  w.hero.position = { x: 60.5, y: 75.5 };
  disc(w.W, 2000, 60, 75.5, 3); disc(w.E, 2000, 90, 75.5, 3);
  w.sync();
  const times: number[] = [];
  for (let k = 0; k < 60; k++) { const t0 = performance.now(); w.engine.step(); times.push(performance.now() - t0); }
  const worst = Math.max(...times), avg = times.reduce((a, b) => a + b, 0) / times.length;
  check('4000 units starting stacked: no engine step over 1 s', worst < 1000, `worst ${worst.toFixed(0)} ms, average ${avg.toFixed(1)} ms over 60 steps`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
