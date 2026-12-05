// D60 (2026-10-22): the tactical layer's continue_around. When the pathfinder's way to the LLM's
// move point passes enemy units, code offers a way around them (a move with via points that keep
// AVOID_TILES from enemy units); the hero and its soldiers walk it. Battle mode, no AI calls: the
// options are built by jevOptions and the chosen one is issued as Jev's.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { jevOptions } from '../../src/ai/JevQuestions';
import { threatCosts, detourFor, AVOID_TILES } from '../../src/ai/Detour';
import { strayClusters } from '../../src/engine/Strays';
import { BATTLE_CONFIG, Faction, GRID_SIZE, HeroCommand, IHero, IUnit, TerrainType, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
type Grid = TerrainType[][];
type P = { x: number; y: number };
const open = (): Grid => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
const d = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

// West hero 1 with `mine` soldiers at `at`; `foes` enemy soldiers (strays: they stay and fight
// what they see) placed by `place`; every other unit far away
function setup(grid: Grid, mine: number, at: P, foes: number, place: (i: number) => P, count = Math.max(mine, foes)) {
  let s = 11; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: grid, objective: 'elimination', warriorCount: count, friendlyAI: 'jev+llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 146.5 - h.heroIndex };
  hero.position = { ...at };
  let w = 0, e = 0;
  for (const u of bf.units) {
    if (u.unitType === UnitType.HERO) continue;
    if (u.faction === Faction.FRIENDLY) {
      if (w < mine) { const r = Math.sqrt(w / mine) * 6, a = w * 2.399963; u.position = { x: at.x + 1 + r * Math.cos(a), y: at.y + r * Math.sin(a) }; }
      else u.position = { x: 3.5, y: 3.5 + (w % 100) };
      w++;
    } else {
      u.position = e < foes ? place(e) : { x: 146.5, y: 3.5 + (e % 100) };
      e++;
    }
  }
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: () => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(); } };
  const mineAlive = () => bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO && u.hp > 0 && u.position.x > 5).length;
  const near = () => bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO && u.hp > 0 && d(u.position, hero.position) <= 15).length;
  const enemies = () => bf.units.filter((u) => u.faction === Faction.ENEMY && u.hp > 0 && u.position.x < 140) as IUnit[];
  const options = () => jevOptions(sm, hero, strayClusters(sm, Faction.FRIENDLY));
  const around = () => options().find((o) => o.key === 'continue_around');
  return { sm, engine, bf, hero, run, mineAlive, near, enemies, options, around };
}
const block = (cx: number, cy: number, cols = 8) => (i: number): P => ({ x: cx - cols / 2 + (i % cols) + 0.5, y: cy - 3 + Math.floor(i / cols) + 0.5 });
// Nearest distance from a way of corners (from `from`) to any of the units, checked every tile
function closest(from: P, corners: P[], units: IUnit[]): number {
  let best = Infinity; let prev = from;
  for (const c of corners) { const len = d(prev, c); for (let t = 0; t <= len; t += 1) { const p = { x: prev.x + ((c.x - prev.x) * t) / Math.max(len, 1e-9), y: prev.y + ((c.y - prev.y) * t) / Math.max(len, 1e-9) }; for (const u of units) best = Math.min(best, d(p, u.position)); } prev = c; }
  return best;
}

// 1. An enemy block in the middle of the way: the way around is offered and keeps away from it
{
  const w = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 75));
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 110, y: 75 }, reason: 'go east' }, 'llm');
  const opt = w.around();
  const c = opt?.command as (HeroCommand & { type: 'move' }) | undefined;
  check('enemies on the way: continue_around is offered', !!opt, opt?.what);
  const far = c ? closest(w.hero.position, [...(c.via ?? []), c.target], w.enemies()) : 0;
  check(`its way keeps about ${AVOID_TILES} tiles from the enemies`, far >= AVOID_TILES - 2.5, `closest ${far.toFixed(1)} tiles, via ${JSON.stringify(c?.via)}`);
  check('it ends at the commander\'s point', !!c && c.target.x === 110 && c.target.y === 75);
  check('it is listed right after continue_llm', w.options().map((o) => o.key).indexOf('continue_around') === 1);
  // Walk it as Jev, and compare with the direct way
  w.engine.issueCommand(w.hero, opt!.command, 'jev');
  let minFoe = Infinity;
  w.run(70, () => { for (const u of w.enemies()) minFoe = Math.min(minFoe, d(u.position, w.hero.position)); });
  const direct = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 75));
  direct.engine.issueCommand(direct.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  direct.run(70);
  check('walked around: the hero arrives', d(w.hero.position, { x: 110, y: 75 }) < 5, `${d(w.hero.position, { x: 110, y: 75 }).toFixed(1)} tiles away`);
  check('walked around: no soldier lost, the army arrives with its hero', w.mineAlive() === 60 && w.near() >= 55, `${w.mineAlive()} alive, ${w.near()} near; direct way: ${direct.mineAlive()} alive, ${direct.near()} near`);
  check('the direct way fights the block (the case is a real one)', direct.mineAlive() < 60, `${direct.mineAlive()} of 60 alive`);
  check('walked around: the hero never came within sight of a soldier\'s fight (10 tiles)', minFoe > 10, `closest enemy ${minFoe.toFixed(1)} tiles`);
}

// 1b. Chosen again a decision later: the same way, so no new order (a fighting hero would break
// off every time, D27)
{
  const w = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 75));
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  w.engine.issueCommand(w.hero, w.around()!.command, 'jev');
  const t0 = w.hero.commandTime;
  w.run(4);
  const again = w.around();
  const same = !!again && JSON.stringify(again.command) === JSON.stringify(w.hero.command);
  if (again) w.engine.issueCommand(w.hero, again.command, 'jev');
  check('chosen again 4 s later: the same way, not a new order', same && w.hero.commandTime === t0, again ? `same route ${same}, order time ${w.hero.commandTime.toFixed(1)}` : 'not offered any more');
}

// 2. No enemy near the way, or no move order: not offered
{
  const w = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 20));
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  check('no enemy near the way: not offered', !w.around());
  w.engine.issueCommand(w.hero, { type: 'hold', at: { x: 40, y: 75 } }, 'llm');
  check('the commander\'s order is no move: not offered', !w.around());
  const v = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 75));
  check('no commander order at all: not offered', !v.around());
}

// 3. The commander's route has via points: the way around goes to its next one and keeps the rest;
// after it, following the commander again goes on without walking back. (With the enemies only
// 20 tiles away the soldiers see them at once and fight: that is a retreat's case, not this one)
{
  const w = setup(open(), 60, { x: 30.5, y: 75.5 }, 48, block(65, 75));
  const llm: HeroCommand = { type: 'move', target: { x: 110, y: 110 }, via: [{ x: 90, y: 75 }, { x: 105, y: 100 }] };
  w.engine.issueCommand(w.hero, llm, 'llm');
  const opt = w.around();
  const c = opt?.command as (HeroCommand & { type: 'move' }) | undefined;
  const tail = c?.via?.slice(-2);
  check('commander\'s via points: kept at the end of the way around', !!c && JSON.stringify(tail) === JSON.stringify([{ x: 90, y: 75 }, { x: 105, y: 100 }]) && c.target.x === 110, JSON.stringify(c));
  w.engine.issueCommand(w.hero, opt!.command, 'jev');
  let passed = false; const track: string[] = [];
  let k = 0;
  w.run(60, () => { if (d(w.hero.position, { x: 90, y: 75 }) <= 8) passed = true; if (k++ % 90 === 0) track.push(`${w.hero.position.x.toFixed(0)},${w.hero.position.y.toFixed(0)}->${w.hero.taskPoint?.x},${w.hero.taskPoint?.y}${w.hero.standPoint ? 'S' : ''} st${w.hero.state}`); });
  if (process.env.DEBUG) console.log(JSON.stringify(opt!.command), track.join(' | '));
  w.engine.issueCommand(w.hero, { type: 'continueLlm' }, 'jev');
  w.run(0.1);
  check('after the way around, following the commander does not walk back to a passed point', passed && d(w.hero.taskPoint!, { x: 90, y: 75 }) > 1, `passed ${passed}, task ${JSON.stringify(w.hero.taskPoint)}`);
}

// 4. Odd places: the hero inside the enemies' reach, the target inside the enemy block, an enemy
// line across the whole map, a mountain next to the way
{
  const inside = setup(open(), 60, { x: 66.5, y: 75.5 }, 48, block(75, 75));
  inside.engine.issueCommand(inside.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  const a = inside.around();
  check('hero already near the enemies: no error, a way is offered or not', true, a ? `offered: ${a.what}` : 'not offered');
  const target = setup(open(), 60, { x: 40.5, y: 75.5 }, 48, block(75, 75));
  target.engine.issueCommand(target.hero, { type: 'move', target: { x: 75, y: 75 } }, 'llm');
  const t = target.around();
  check('target inside the enemy block: if offered, it still ends there', !t || ((t.command as any).target.x === 75 && (t.command as any).target.y === 75), t ? t.what : 'not offered');
  const line = setup(open(), 60, { x: 40.5, y: 75.5 }, 150, (i) => ({ x: 75.5, y: i + 0.5 }), 150);
  line.engine.issueCommand(line.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  const l = line.around();
  check('enemy line across the map (no way around): not offered', !l, l ? l.what : 'not offered');
  const g = open();
  for (let y = 40; y <= 70; y++) for (let x = 60; x <= 64; x++) g[y][x] = TerrainType.MOUNTAIN;
  const m = setup(g, 60, { x: 40.5, y: 75.5 }, 48, block(75, 85));
  m.engine.issueCommand(m.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  const mo = m.around();
  const via = ((mo?.command as any)?.via ?? []) as P[];
  check('mountain next to the way: the way around uses reachable tiles only', via.every((p) => m.sm.isInMainRegion(p.x, p.y)), JSON.stringify(via));
}

// 5. Cost: the threat map and the way around with 1,000 enemy soldiers on the map
{
  const w = setup(open(), 60, { x: 20.5, y: 75.5 }, 1000, (i) => ({ x: 60.5 + (i % 40), y: 20.5 + Math.floor(i / 40) * 4 }), 1000);
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 130, y: 75 } }, 'llm');
  const t0 = performance.now();
  const costs = threatCosts(w.sm, Faction.FRIENDLY);
  const t1 = performance.now();
  detourFor(w.sm, w.hero, costs);
  const t2 = performance.now();
  check('1,000 enemies: threat map and way around under 30 ms', t2 - t0 < 30, `threat map ${(t1 - t0).toFixed(1)} ms, way ${(t2 - t1).toFixed(1)} ms`);
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
