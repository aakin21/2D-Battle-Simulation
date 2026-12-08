// D60 (2026-10-22): the tactical layer's regroup_short. It collects one stray group (the one the
// option names), then the hero follows the LLM's latest order again; plain regroup goes on to
// every group. Battle mode, no AI calls: options built by jevOptions, the choice issued as Jev's.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { jevOptions } from '../../src/ai/JevQuestions';
import { strayClusters } from '../../src/engine/Strays';
import { BATTLE_CONFIG, Faction, GRID_SIZE, HeroCommand, IHero, IUnit, TerrainType, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
type P = { x: number; y: number };
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
const d = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

// West hero 1 with 30 soldiers at (60, 75); stray groups of our side at the given places and sizes
function setup(groups: Array<{ at: P; n: number }>, withFollowers = 30) {
  let s = 5; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const total = withFollowers + groups.reduce((a, g) => a + g.n, 0);
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: total, friendlyAI: 'jev+llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 146.5 - h.heroIndex };
  hero.position = { x: 60.5, y: 75.5 };
  const mine = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  let k = 0;
  const place = (u: IUnit, c: P, i: number, n: number) => { const r = Math.sqrt(i / n) * 3, a = i * 2.399963; u.position = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }; };
  for (let i = 0; i < withFollowers; i++) place(mine[k++], { x: 61.5, y: 75.5 }, i, withFollowers);
  const members: IUnit[][] = groups.map((g) => { const list: IUnit[] = []; for (let i = 0; i < g.n; i++) { const u = mine[k++]; place(u, g.at, i, g.n); list.push(u); } return list; });
  bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO).forEach((u, i) => (u.position = { x: 146.5, y: 3.5 + (i % 100) }));
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: () => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(); } };
  const option = (key: string) => jevOptions(sm, hero, strayClusters(sm, Faction.FRIENDLY)).find((o) => o.key === key);
  // Soldiers of a group that still follow no hero
  const strayIn = (g: number) => { const ids = new Set(strayClusters(sm, Faction.FRIENDLY).flatMap((c) => c.members.map((u) => u.id))); return members[g].filter((u) => u.hp > 0 && ids.has(u.id)).length; };
  return { sm, engine, bf, hero, run, option, strayIn, members };
}

// 1. Two groups; the LLM sends the hero east. regroup_short collects the group it names and then
// goes east; the other group is left; plain regroup goes on to it
{
  const groups = [{ at: { x: 35.5, y: 75.5 }, n: 30 }, { at: { x: 60.5, y: 115.5 }, n: 25 }];
  const w = setup(groups);
  const llm: HeroCommand = { type: 'move', target: { x: 110, y: 75 }, reason: 'go east' };
  w.engine.issueCommand(w.hero, llm, 'llm');
  const opt = w.option('regroup_short');
  check('strays in view and a commander order: regroup_short is offered', !!opt, opt?.what);
  const at = (opt?.command as any)?.at as P;
  check('it names the nearer bigger group (25 tiles west)', !!at && d(at, groups[0].at) < 4, JSON.stringify(at));
  w.engine.issueCommand(w.hero, opt!.command, 'jev');
  let collectedAt = -1, headedEast = false;
  w.run(60, () => { if (collectedAt < 0 && w.strayIn(0) === 0) collectedAt = w.bf.elapsedTime; if (collectedAt >= 0 && w.hero.taskPoint && d(w.hero.taskPoint, llm.target) < 1.5) headedEast = true; });
  check('the named group is collected', collectedAt > 0, `at ${collectedAt.toFixed(1)} s`);
  check('then the hero goes on with the LLM\'s order', headedEast && w.hero.position.x > 90, `hero x ${w.hero.position.x.toFixed(1)}`);
  check('the other group is left where it is', w.strayIn(1) === 25, `${w.strayIn(1)} of 25 still strays`);
  const p = setup(groups);
  p.engine.issueCommand(p.hero, llm, 'llm');
  p.engine.issueCommand(p.hero, { type: 'regroup' }, 'jev');
  p.run(60);
  check('plain regroup, the same 60 s: it goes on to the second group', p.strayIn(1) < 25, `${p.strayIn(1)} of 25 still strays, hero x ${p.hero.position.x.toFixed(1)}`);
}

// 2. Offered only with a commander order and strays within the view; never to the LLM
{
  const w = setup([{ at: { x: 35.5, y: 75.5 }, n: 20 }]);
  check('no commander order: not offered (regroup is)', !w.option('regroup_short') && !!w.option('regroup'));
  const far = setup([{ at: { x: 10.5, y: 75.5 }, n: 20 }]);
  far.engine.issueCommand(far.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  check('strays only beyond 40 tiles: not offered', !far.option('regroup_short'));
}

// 3. Chosen again while collecting: the same order (its group's centre moved as soldiers joined)
{
  const w = setup([{ at: { x: 35.5, y: 75.5 }, n: 30 }]);
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  w.engine.issueCommand(w.hero, w.option('regroup_short')!.command, 'jev');
  const t0 = w.hero.commandTime;
  w.run(6);
  const again = w.option('regroup_short');
  if (again) w.engine.issueCommand(w.hero, again.command, 'jev');
  check('chosen again 6 s later: not a new order', !again || w.hero.commandTime === t0, again ? `centre now ${JSON.stringify((again.command as any).at)}, order time ${w.hero.commandTime.toFixed(1)}` : 'group already collected');
}

// 4. The group dies before it is reached: the hero goes back to the LLM's order
{
  const w = setup([{ at: { x: 35.5, y: 75.5 }, n: 20 }]);
  const target = { x: 110, y: 75 };
  w.engine.issueCommand(w.hero, { type: 'move', target }, 'llm');
  w.engine.issueCommand(w.hero, w.option('regroup_short')!.command, 'jev');
  w.run(2);
  for (const u of w.members[0]) { u.hp = 0; w.sm.removeUnit(u.id); } // hp 0 alone: the rest step heals it before the dead are removed
  w.run(1);
  if (process.env.DEBUG) console.log(JSON.stringify(strayClusters(w.sm, Faction.FRIENDLY).map((c) => ({ c: c.center, n: c.soldiers }))), JSON.stringify(w.hero.command), w.hero.position);
  check('the group is gone: the hero follows the LLM\'s order again', !!w.hero.taskPoint && d(w.hero.taskPoint, target) < 1.5, JSON.stringify(w.hero.taskPoint));
}

// 5. After collecting, the LLM's route with via points goes on where it was
{
  const w = setup([{ at: { x: 60.5, y: 100.5 }, n: 20 }]);
  const via = [{ x: 70, y: 75 }, { x: 90, y: 60 }];
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 110, y: 75 }, via }, 'llm');
  w.run(6); // the first via point is reached (10 tiles east)
  w.engine.issueCommand(w.hero, w.option('regroup_short')!.command, 'jev');
  let back = false;
  w.run(40, () => { if (w.strayIn(0) === 0 && w.hero.taskPoint && d(w.hero.taskPoint, via[1]) < 1.5) back = true; });
  check('after collecting: the LLM\'s route goes on at its second via point', back, JSON.stringify(w.hero.taskPoint));
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
