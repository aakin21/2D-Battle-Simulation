// D60 (2026-10-22): a move order with via points. The hero walks them in order, then to its
// target; its soldiers follow its task point, so the army takes the same route. Progress belongs
// to the route: a restated order or Jev going back to it goes on; another route starts over.
// Battle mode, no AI layers (orders given as the LLM through issueCommand).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { sameCommand, viaReached, orderTime, runningCommand } from '../../src/engine/HeroCommands';
import { MAX_VIA, SIM_STEP } from '../../src/engine/Rules';
import { BATTLE_CONFIG, Faction, GRID_SIZE, HeroCommand, IHero, TerrainType, UnitType } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
type Grid = TerrainType[][];
const open = (): Grid => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
// Via points of the route the hero runs that it has reached
const vc = (h: IHero) => { const c = runningCommand(h); return c?.type === 'move' ? viaReached(h, c.via ?? [], orderTime(h)) : -1; };

// West hero 1 with `mine` soldiers around (x, y); every other unit far away in a corner
function setup(grid: Grid, mine = 60, at = { x: 50.5, y: 75.5 }) {
  let s = 7; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: grid, objective: 'elimination', warriorCount: Math.max(mine, 30), friendlyAI: 'llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 140.5 - h.heroIndex };
  hero.position = { ...at };
  bf.units.filter((u) => u.unitType !== UnitType.HERO).forEach((u, i) => {
    if (u.faction !== Faction.FRIENDLY) { u.position = { x: 146.5, y: 146.5 - (i % 8) }; return; }
    const r = Math.sqrt((i % mine) / mine) * 6, a = i * 2.399963; u.position = { x: at.x + 1 + r * Math.cos(a), y: at.y + r * Math.sin(a) };
  });
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: (t: number) => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(bf.elapsedTime); } };
  const soldiers = () => bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO && u.hp > 0 && u.position.x < 140);
  const near = (r = 15) => soldiers().filter((u) => d(u.position, hero.position) <= r).length;
  const order = (c: HeroCommand, source: 'llm' | 'jev' = 'llm') => engine.issueCommand(hero, c, source);
  return { sm, engine, bf, hero, run, soldiers, near, order };
}

// 1. Open ground: two via points to the north, then the target to the east
{
  const w = setup(open());
  const via = [{ x: 60, y: 45 }, { x: 90, y: 45 }], target = { x: 100, y: 75 };
  w.order({ type: 'move', target, via });
  const reached: number[] = []; let soldiersNorth = Infinity;
  w.run(70, (t) => {
    via.forEach((p, i) => { if (reached[i] === undefined && d(w.hero.position, p) <= 5) reached[i] = t; });
    const s = w.soldiers(); soldiersNorth = Math.min(soldiersNorth, s.reduce((a, u) => a + u.position.y, 0) / s.length);
  });
  check('open ground: the hero reaches the via points in order', reached[0] !== undefined && reached[1] !== undefined && reached[0] < reached[1], `at ${reached.map((t) => t?.toFixed(1)).join(' s, ')} s`);
  check('open ground: then it goes on to the target', d(w.hero.position, target) < 4, `${d(w.hero.position, target).toFixed(1)} tiles from it`);
  check('open ground: the soldiers took the route too (mean y went north of 52)', soldiersNorth < 52, `lowest mean y ${soldiersNorth.toFixed(1)}`);
  check('open ground: the army arrives with its hero', w.near() >= 55, `${w.near()} of 60 within 15 tiles`);
}

// 2. Restating the same order after the first via point goes on from there
{
  const w = setup(open());
  const via = [{ x: 60, y: 45 }, { x: 90, y: 45 }], target = { x: 100, y: 75 };
  w.order({ type: 'move', target, via, reason: 'first' });
  w.run(20, () => {}); // past the first via point (reached ~13 s in case 1)
  const before = vc(w.hero) ?? 0;
  w.order({ type: 'move', target, via, reason: 'restated' });
  w.run(0.1);
  check('restated order: progress kept, the reason updated', before >= 1 && vc(w.hero) === before && w.hero.command?.reason === 'restated', `count ${before} -> ${vc(w.hero)}, reason ${w.hero.command?.reason}`);
  check('restated order: the hero keeps heading for the second via point', d(w.hero.taskPoint!, via[1]) < 1.5, JSON.stringify(w.hero.taskPoint));
  // Another route starts over
  const other = [{ x: 70, y: 100 }];
  w.order({ type: 'move', target, via: other });
  w.run(0.1);
  check('another route: starts at its first via point', vc(w.hero) === 0 && d(w.hero.taskPoint!, other[0]) < 1.5, JSON.stringify(w.hero.taskPoint));
}

// 2b. The same route given again after another order is a new order: it starts over
{
  const w = setup(open());
  const via = [{ x: 60, y: 45 }, { x: 90, y: 45 }], target = { x: 100, y: 75 };
  w.order({ type: 'move', target, via });
  w.run(20);
  w.order({ type: 'hold', at: { x: Math.floor(w.hero.position.x), y: Math.floor(w.hero.position.y) } });
  w.run(1);
  w.order({ type: 'move', target, via });
  w.run(0.1);
  check('the same route ordered anew after a hold: starts at its first via point', vc(w.hero) === 0 && d(w.hero.taskPoint!, via[0]) < 1.5, JSON.stringify(w.hero.taskPoint));
}

// 3. Jev overrides the order, then follows the LLM again: the route goes on
{
  const w = setup(open());
  const via = [{ x: 60, y: 45 }, { x: 90, y: 45 }], target = { x: 100, y: 75 };
  w.order({ type: 'move', target, via });
  w.run(20);
  const count = vc(w.hero);
  w.order({ type: 'hold', at: { x: Math.floor(w.hero.position.x), y: Math.floor(w.hero.position.y) } }, 'jev');
  w.run(2);
  w.order({ type: 'continueLlm' }, 'jev');
  w.run(0.1);
  check('Jev holds, then follows the LLM: the route goes on', count !== undefined && count >= 1 && vc(w.hero) === count && d(w.hero.taskPoint!, via[1]) < 1.5, `count ${count} -> ${vc(w.hero)}, task ${JSON.stringify(w.hero.taskPoint)}`);
}

// 4. Bad and odd via lists
{
  const w = setup(open());
  w.order({ type: 'move', target: { x: 80, y: 75 } });
  w.order({ type: 'move', target: { x: 90, y: 75 }, via: [{ x: NaN, y: 3 }] });
  check('a via point that is not a number: the order is ignored', w.hero.command?.type === 'move' && w.hero.command.target.x === 80);
  const many = Array.from({ length: 10 }, (_, i) => ({ x: 55 + i * 4, y: 70 }));
  w.order({ type: 'move', target: { x: 100, y: 75 }, via: many });
  const kept = w.hero.command?.type === 'move' ? w.hero.command.via?.length : -1;
  check(`more than ${MAX_VIA} via points: the first ${MAX_VIA} are kept`, kept === MAX_VIA, `${kept} kept`);
  w.order({ type: 'move', target: { x: 100, y: 75 }, via: [] });
  check('an empty via list is a plain move', w.hero.command?.type === 'move' && w.hero.command.via === undefined);
  w.order({ type: 'move', target: { x: 100, y: 75 }, via: [{ x: 50, y: 75 }] });
  w.run(0.1);
  check('a via point where the hero stands is passed at once', vc(w.hero) === 1 && d(w.hero.taskPoint!, { x: 100, y: 75 }) < 1.5, JSON.stringify(w.hero.taskPoint));
}

// 5. A via point the hero cannot reach (inside a closed ring of mountains) is moved to the nearest
// tile of the main region, as a move target is; the hero never enters the ring and walks on
{
  const g = open();
  for (let y = 20; y <= 40; y++) for (let x = 20; x <= 40; x++) if (y === 20 || y === 40 || x === 20 || x === 40) g[y][x] = TerrainType.MOUNTAIN;
  const w = setup(g);
  w.order({ type: 'move', target: { x: 80, y: 75 }, via: [{ x: 30, y: 30 }, { x: 65, y: 90 }] });
  const snapped = w.hero.command?.type === 'move' ? w.hero.command.via![0] : null;
  let inRing = false;
  w.run(110, () => { if (w.hero.position.x > 20 && w.hero.position.x < 40 && w.hero.position.y > 20 && w.hero.position.y < 40) inRing = true; });
  check('unreachable via point: moved out of the ring, then the route goes on to the target', !!snapped && w.sm.isInMainRegion(snapped.x, snapped.y) && !inRing && d(w.hero.position, { x: 80, y: 75 }) < 4 && vc(w.hero) === 2, `via ${JSON.stringify(snapped)}, at ${w.hero.position.x.toFixed(1)}, ${w.hero.position.y.toFixed(1)}, count ${vc(w.hero)}`);
}

// 6. A wall with two gaps: the shortest way is the south gap; a via point takes the army north
{
  const g = open();
  for (let y = 0; y < GRID_SIZE; y++) if (!(y >= 8 && y <= 16) && !(y >= 120 && y <= 128)) for (let x = 74; x <= 76; x++) g[y][x] = TerrainType.MOUNTAIN;
  const plain = setup(g, 60, { x: 50.5, y: 100.5 });
  plain.order({ type: 'move', target: { x: 100, y: 100 } });
  let plainCrossY = -1;
  plain.run(80, () => { if (plainCrossY < 0 && plainCrossY !== -2 && plain.hero.position.x > 77) plainCrossY = plain.hero.position.y; });
  const w = setup(g, 60, { x: 50.5, y: 100.5 });
  w.order({ type: 'move', target: { x: 100, y: 100 }, via: [{ x: 75, y: 12 }] });
  let crossY = -1;
  w.run(110, () => { if (crossY < 0 && w.hero.position.x > 77) crossY = w.hero.position.y; });
  check('two gaps: without via the hero takes the nearer south gap', plainCrossY > 110, `crossed at y ${plainCrossY.toFixed(1)}`);
  check('two gaps: the via point takes it through the north gap', crossY > 0 && crossY < 25, `crossed at y ${crossY.toFixed(1)}`);
  check('two gaps: the army came through with its hero', w.near() >= 50, `${w.near()} of 60 within 15 tiles, ${plain.near()} without via`);
}

// 7. Enemies near a via point: the hero stands behind its soldiers there (D48), 3.5 tiles back;
// the via point still counts as reached and the route goes on
{
  const w = setup(open());
  const foes = w.bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO).slice(0, 24);
  foes.forEach((u, i) => { const old = { ...u.position }; u.position = { x: 56.5 + (i % 6), y: 35.5 + Math.floor(i / 6) }; w.sm.syncPosition(u, old.x, old.y); });
  w.order({ type: 'move', target: { x: 100, y: 75 }, via: [{ x: 60, y: 45 }, { x: 90, y: 45 }] });
  let stood = 0;
  w.run(90, () => { if (w.hero.standPoint) stood++; });
  check('enemies near a via point: the hero stood behind its soldiers and still went on', stood > 0 && (vc(w.hero) ?? 0) === 2 && d(w.hero.position, { x: 100, y: 75 }) < 5, `${(stood * SIM_STEP).toFixed(1)} s behind, count ${vc(w.hero)}, ${d(w.hero.position, { x: 100, y: 75 }).toFixed(1)} tiles from the target`);
}

// 8. Comparing orders
{
  const a: HeroCommand = { type: 'move', target: { x: 100, y: 75 }, via: [{ x: 60, y: 45 }] };
  check('same target, other via points: different orders', !sameCommand(a, { type: 'move', target: { x: 100, y: 75 }, via: [{ x: 61, y: 45 }] }));
  check('same target, with and without via: different orders', !sameCommand(a, { type: 'move', target: { x: 100, y: 75 } }));
  check('same route: the same order', sameCommand(a, { type: 'move', target: { x: 100, y: 75 }, via: [{ x: 60, y: 45 }], reason: 'x' }));
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
