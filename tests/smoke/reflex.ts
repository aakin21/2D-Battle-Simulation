// Hero reflex and rest (D45, 2026-10-11, from the author's live control match of 2026-10-10:
// a hero at 30% HP fled from 1 enemy with 6 allies around it, and a hero at 40% never healed,
// so it ran from every enemy it saw for 4 minutes). Battle mode; classic mode keeps Phase 1.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { BATTLE_CONFIG, BehaviorState, Faction, GRID_SIZE, IHero, TerrainType, UnitType } from '../../src/types/types';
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

// West hero 1 at (70, 75) with `allies` of its soldiers next to it and `enemies` enemy soldiers
// 10 tiles east; everyone else far away. friendlyAI 'llm' makes the west heroes AI-controlled.
function setup(heroHp: number, allies: number, enemies: number, mode: 'battle' | 'classic' = 'battle') {
  let seed = 3; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  const base = mode === 'battle' ? BATTLE_CONFIG : { ...BATTLE_CONFIG, mode: 'classic' as const };
  engine.applyConfig({ ...base, presetGrid: open(), objective: 'elimination', warriorCount: 40, friendlyAI: 'llm', enemyAI: 'none' });
  engine.restart();
  const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = (mode === 'battle' ? sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1) : sm.getHero())! as IHero;
  for (const u of bf.units) if (u !== hero) u.position = { x: u.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 3.5 + (Number(u.id.replace(/\D/g, '')) % 140) };
  hero.position = { x: 70.5, y: 75.5 };
  hero.hp = heroHp;
  bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO).slice(0, allies).forEach((u, i) => (u.position = { x: 68.5 + (i % 3), y: 74.5 + Math.floor(i / 3) }));
  bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO).slice(0, enemies).forEach((u, i) => (u.position = { x: 80.5 + (i % 3), y: 74.5 + Math.floor(i / 3) }));
  // the spatial grid moves a unit from its OLD cell
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (s: number) => { for (let t = 0; t < s; t += SIM_STEP) { engine.step(); } };
  return { sm, engine, bf, hero, run };
}

{
  const { hero, run } = setup(60, 6, 1); // 30% HP, 6 allies, 1 enemy (the live case)
  run(0.5);
  check('reflex: a hurt hero (30%) with 6 allies does not run from 1 enemy', hero.state !== BehaviorState.FLEE, `state ${hero.state}`);
}
{
  const { hero, run } = setup(60, 2, 4); // hurt, 4 enemies against 2 allies
  run(0.5);
  check('reflex: a hurt hero runs when more enemies than allies are in sight', hero.state === BehaviorState.FLEE, `state ${hero.state}`);
}
{
  const { hero, run } = setup(200, 2, 6); // healthy, 6 enemies against 2 allies (at least 5, 2 to 1)
  run(0.5);
  check('reflex: a healthy hero still runs when outnumbered 2 to 1 by at least 5', hero.state === BehaviorState.FLEE, `state ${hero.state}`);
}
{
  const { hero, run } = setup(80, 3, 0); // 80 HP (40%), standing, no enemy anywhere near
  run(1);
  const hp1 = hero.hp;
  check('rest: a hero below 100 HP standing with no enemy in sight rests', hero.state === BehaviorState.REST, `state ${hero.state}`);
  run(2);
  check('rest: and heals', hero.hp > hp1 + 15, `${hp1.toFixed(0)} → ${hero.hp.toFixed(0)}`);
}
{
  const { engine, hero, run } = setup(80, 3, 0);
  run(1);
  const x0 = hero.position.x;
  engine.issueCommand(hero, { type: 'move', target: { x: 40, y: 75 } }, 'llm');
  run(1);
  check('rest: an order that sends the hero somewhere ends the rest at once (orders never wait)', hero.state !== BehaviorState.REST && hero.position.x < x0 - 1, `state ${hero.state}, moved ${(x0 - hero.position.x).toFixed(1)} tiles`);
  run(25);
  check('rest: arrived and still below 100 HP, it rests again', hero.hp >= 100 || hero.state === BehaviorState.REST, `hp ${hero.hp.toFixed(0)} state ${hero.state}`);
}
{
  const { hero, run } = setup(120, 3, 0); // 60%: above the hero threshold
  run(1);
  check('rest: a hero at 120 HP does not rest', hero.state !== BehaviorState.REST, `state ${hero.state}`);
}
{
  const { hero, run } = setup(80, 3, 0, 'classic'); // classic mode keeps the Phase 1 rule (rest below 50 HP)
  run(1);
  check('classic mode: the hero rule is unchanged (no rest at 80 HP)', hero.state !== BehaviorState.REST, `state ${hero.state}`);
}
{
  // D47 (2026-10-13): below 25% HP a hero flees from any enemy in sight, whatever its allies
  const { hero, run } = setup(40, 6, 2); // 20% HP, 6 allies, 2 enemies
  run(0.5);
  check('D47: a critically hurt hero (20%) flees even with more allies than enemies', hero.state === BehaviorState.FLEE, `state ${hero.state}`);
}
{
  const { engine, hero, run } = setup(40, 0, 3);
  run(0.3);
  engine.issueCommand(hero, { type: 'move', target: { x: 100, y: 75 } }, 'jev');
  run(0.1);
  check('D47: an order does not end a critical flight', hero.state === BehaviorState.FLEE && !hero.reflexOverridden, `state ${hero.state}, overridden ${hero.reflexOverridden}`);
}
{
  // An order ends a normal flight; the reflex comes back after 5 s if the danger is still there
  const { engine, hero, run } = setup(200, 2, 6); // healthy, outnumbered 6 to 2
  run(0.3);
  const fled = hero.state === BehaviorState.FLEE;
  engine.issueCommand(hero, { type: 'hold', at: { x: 70, y: 75 } }, 'jev');
  run(0.2);
  const stopped = hero.state !== BehaviorState.FLEE && hero.reflexOverridden;
  run(3);
  const stillOff = hero.state !== BehaviorState.FLEE;
  run(2.5);
  check('D47: an order ends a normal flight and the reflex stays off for 5 s, then works again', fled && stopped && stillOff && hero.state === BehaviorState.FLEE, `fled ${fled}, stopped ${stopped}, off at 3.5 s ${stillOff}, state at 6 s ${hero.state}`);
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
