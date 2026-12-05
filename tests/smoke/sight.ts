// D55 (2026-10-18): attack and lead go for the nearest enemy within the hero's sight (15 tiles,
// less in forest and swamp); with none in sight the hero stays where it is, unless it is after an
// enemy it went for, which it chases out of sight until it dies or is more than 30 tiles away
// (target lock, cleared by a new order). attackHero with a dead target falls back to the same
// rule; rule heroes attack enemies in sight and stay on a locked target. Control mode is decided
// on whole points alone at the time limit (equal: a draw), base and elimination on total HP.
// The rulebooks say so. Battle mode, fake Jev only (no network).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { goalText, llmSystemPrompt, jevGameRules } from '../../src/ai/GameRules';
import { objectiveEnd } from '../../src/engine/Objectives';
import { effectiveSight, findNearestEnemy } from '../../src/engine/UnitHelpers';
import {
  BATTLE_CONFIG, Faction, GRID_SIZE, HeroCommand, IHero, IUnit, Objective, Position, TERRAIN_SIGHT, TerrainType, UnitType, UNIT_STATS,
} from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
const flush = () => new Promise((r) => setTimeout(r, 0));
const f1 = (n: number) => n.toFixed(1);
const SIGHT = UNIT_STATS.HERO.sight;
const HX = 50.5, HY = 75.5; // where the tested hero stands

// West hero 1 at (HX, HY) with `mine` soldiers next to it; `foes` enemy soldiers around `foeAt`
// (spread `spread` tiles); every other unit parked at the map edges, far from everything.
// The other heroes have no orders (AI side with no controller attached).
function world(o: { mine?: number; foes?: number; foeAt?: Position; spread?: number; grid?: TerrainType[][]; objective?: Objective } = {}) {
  const mine = o.mine ?? 0, foes = o.foes ?? 1, foeAt = o.foeAt ?? { x: HX + 40, y: HY }, spread = o.spread ?? 0;
  let s = 55; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: o.grid ?? open(), objective: o.objective ?? 'elimination', warriorCount: Math.max(mine, foes, 3), friendlyAI: 'llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 5.5 + h.heroIndex * 40 };
  hero.position = { x: HX, y: HY };
  const W = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  const E = bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO);
  W.forEach((u, i) => { if (i >= mine) { u.position = { x: 3.5, y: 3.5 + (i % 140) }; return; } const r = Math.sqrt(i / mine) * 4, a = i * 2.399963; u.position = { x: HX + 1.5 + r * Math.cos(a), y: HY + r * Math.sin(a) }; });
  E.forEach((u, i) => { if (i >= foes) { u.position = { x: 146.5, y: 3.5 + (i % 140) }; return; } const r = Math.sqrt(i / Math.max(foes, 1)) * spread, a = i * 2.399963; u.position = { x: foeAt.x + r * Math.cos(a), y: foeAt.y + r * Math.sin(a) }; });
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: () => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(); } };
  const place = (u: IUnit, x: number, y: number) => { const old = { ...u.position }; u.position = { x, y }; sm.syncPosition(u, old.x, old.y); };
  const foe = E[0];
  const soldiersX = () => { const w = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO && u.hp > 0 && Math.abs(u.position.x - hero.position.x) < 20); return w.reduce((a, u) => a + u.position.x, 0) / Math.max(1, w.length); };
  const order = (c: HeroCommand) => engine.issueCommand(hero, c, 'llm');
  return { sm, engine, bf, hero, run, place, foe, E, W, soldiersX, order };
}
const d = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y);
// Path walked and net displacement of the hero over `sec` seconds
function track(w: ReturnType<typeof world>, sec: number, each?: () => void) {
  const start = { ...w.hero.position }; let prev = { ...start }, path = 0, nullTask = 0, frames = 0;
  w.run(sec, () => { path += d(prev, w.hero.position); prev = { ...w.hero.position }; frames++; if (w.hero.taskPoint === null) nullTask++; each?.(); });
  return { path, net: d(start, w.hero.position), nullShare: nullTask / Math.max(1, frames) };
}

async function main() {
  // --- Enemy inside sight: the hero walks to it ---
  for (const type of ['attack', 'lead'] as const) {
    const w = world({ foeAt: { x: HX + 12, y: HY } });
    w.order({ type });
    w.run(0.1);
    const t = w.hero.taskPoint;
    check(`${type}: an enemy 12 tiles away (in sight) becomes the target`, !!t && Math.abs(t.x - Math.floor(w.foe.position.x)) <= 1 && Math.abs(t.y - Math.floor(w.foe.position.y)) <= 1, JSON.stringify(t));
    w.run(6);
    check(`${type}: the hero (no soldiers) walks up to the enemy`, d(w.hero.position, w.foe.position) <= 3 || w.foe.hp <= 0, `distance ${f1(d(w.hero.position, w.foe.position))}, enemy HP ${w.foe.hp}`);
  }
  // With soldiers: attack in front (walks into the fight itself), lead behind (keeps back)
  const closest = (w: ReturnType<typeof world>) => w.E.filter((u) => u.hp > 0).reduce((m, u) => Math.min(m, d(u.position, w.hero.position)), Infinity);
  const withSoldiers = (type: 'attack' | 'lead') => {
    const w = world({ mine: 20, foes: 10, foeAt: { x: HX + 11, y: HY }, spread: 2.5 });
    w.order({ type });
    let stand = 0, behind = 0, samples = 0, task = 0, minD = Infinity;
    w.run(6, () => { samples++; if (w.hero.taskPoint) task++; if (w.hero.standPoint) { stand++; if (w.hero.position.x < w.soldiersX()) behind++; } minD = Math.min(minD, closest(w)); });
    return { stand, behind, samples, task, minD, w };
  };
  {
    const a = withSoldiers('attack'), l = withSoldiers('lead');
    check('attack with 20 soldiers, enemies in sight: no stand-behind point, the hero walks into the fight', a.stand === 0 && a.minD <= 2.5, `stand ${a.stand}/${a.samples}, closest enemy ${f1(a.minD)}`);
    check('lead with 20 soldiers, enemies in sight: the hero stands behind its soldiers, the group has a target', l.stand > 60 && l.behind / l.stand > 0.9 && l.task > 100 && l.w.soldiersX() > HX + 3, `behind ${l.behind}/${l.stand}, soldiers' x ${f1(l.w.soldiersX())}`);
    check('lead keeps the hero farther from the enemies than attack', l.minD > a.minD + 1, `closest enemy lead ${f1(l.minD)} vs attack ${f1(a.minD)}`);
  }

  // --- Enemy just outside sight: no target, the hero stays ---
  for (const type of ['attack', 'lead'] as const) {
    const w = world({ foeAt: { x: HX + SIGHT + 0.5, y: HY } });
    w.order({ type });
    const m = track(w, 5);
    check(`${type}: an enemy at ${SIGHT + 0.5} tiles (just outside sight ${SIGHT}): task point null, the hero does not move`, m.nullShare === 1 && m.path < 0.01, `null ${(100 * m.nullShare).toFixed(0)}%, walked ${m.path.toFixed(3)}`);
  }
  {
    const w = world({ foeAt: { x: HX + SIGHT - 0.5, y: HY } });
    w.order({ type: 'attack' });
    w.run(0.1);
    check(`attack: an enemy at ${SIGHT - 0.5} tiles (just inside sight) is a target`, w.hero.taskPoint !== null, JSON.stringify(w.hero.taskPoint));
  }

  // --- Enemy entering sight later: the hero then goes ---
  {
    const w = world({ foeAt: { x: HX + 30, y: HY } });
    w.order({ type: 'attack' });
    const before = track(w, 3);
    w.place(w.foe, HX + 12, HY);
    w.run(0.1);
    const t = w.hero.taskPoint;
    const after = track(w, 3);
    check('attack: no enemy in sight for 3 s, the hero waits', before.nullShare === 1 && before.path < 0.01, `walked ${before.path.toFixed(3)}`);
    check('attack: an enemy entering sight later becomes the target and the hero goes', !!t && after.net > 3 && w.hero.position.x > HX + 3, `task ${JSON.stringify(t)}, moved ${f1(after.net)}`);
  }

  // --- Target lock (D55): an enemy the hero went for is chased out of sight up to ATTACK_CHASE_TILES ---
  for (const type of ['attack', 'lead'] as const) {
    const w = world({ foeAt: { x: HX + 13, y: HY } });
    w.order({ type });
    w.run(1.2);
    const chased = w.hero.position.x - HX;
    // the enemy steps out of sight (teleported 18 tiles beyond the hero, same direction)
    w.place(w.foe, w.hero.position.x + 18, HY);
    const d0 = d(w.hero.position, w.foe.position);
    w.run(0.1);
    const locked = w.hero.taskPoint, foeX = w.foe.position.x;
    let reversals = 0, lastDx = 0, prevX = w.hero.position.x;
    const m = track(w, 10, () => { const dx = w.hero.position.x - prevX; prevX = w.hero.position.x; if (Math.abs(dx) > 1e-6) { if (lastDx && Math.sign(dx) !== Math.sign(lastDx)) reversals++; lastDx = dx; } });
    check(`${type}: enemy steps out of sight (${f1(d0)} tiles) mid-chase: the hero keeps after it, straight (path ≈ net, no reversals over 10 s)`, chased > 1 && !!locked && Math.abs(locked.x - Math.floor(foeX)) <= 1 && m.net > 8 && m.path <= m.net + 0.5 && reversals === 0, `chased ${f1(chased)}, then walked ${m.path.toFixed(2)}, net ${m.net.toFixed(2)}, reversals ${reversals}, enemy HP ${w.foe.hp}`);
  }
  {
    const w = world({ foeAt: { x: HX + 13, y: HY } });
    w.order({ type: 'attack' });
    w.run(1.2);
    w.place(w.foe, w.hero.position.x + 31, HY); // beyond ATTACK_CHASE_TILES (30)
    w.run(0.1);
    const m = track(w, 10);
    check('attack: the enemy it went for jumps more than 30 tiles away: the hero stops and stays (no back and forth)', m.nullShare === 1 && m.path < 0.01, `null ${(100 * m.nullShare).toFixed(0)}%, walked ${m.path.toFixed(3)}`);
  }
  {
    // An enemy running away faster than the hero (2.5 vs 2 tiles/s): chased until 30 tiles, then the hero stops
    const w = world({ foeAt: { x: 24.5, y: HY } });
    w.place(w.hero, 10.5, HY);
    w.order({ type: 'attack' });
    let stopAt = -1, t = 0, reversals = 0, lastDx = 0, prevX = w.hero.position.x, path = 0, maxGap = 0;
    const start = w.hero.position.x;
    w.run(40, () => {
      t += SIM_STEP;
      w.place(w.foe, w.foe.position.x + 2.5 * SIM_STEP, HY);
      const gap = d(w.hero.position, w.foe.position);
      if (stopAt < 0 && w.hero.taskPoint === null) { stopAt = t; maxGap = gap; }
      const dx = w.hero.position.x - prevX; path += Math.abs(dx); prevX = w.hero.position.x;
      if (Math.abs(dx) > 1e-6) { if (lastDx && Math.sign(dx) !== Math.sign(lastDx)) reversals++; lastDx = dx; }
    });
    const stopX = w.hero.position.x;
    const after = track(w, 5, () => w.place(w.foe, w.foe.position.x + 2.5 * SIM_STEP, HY));
    check('attack: an enemy outrunning the hero is chased out of sight, the hero stops once it is more than 30 tiles away', stopAt > 10 && maxGap > 30 && maxGap < 31.5 && stopX - start > 15 && after.path < 0.01, `stopped after ${f1(stopAt)} s at a gap of ${f1(maxGap)}, chased ${f1(stopX - start)} tiles`);
    check('attack: that chase has no back and forth (path = net)', reversals === 0 && Math.abs(path - (stopX - start)) < 0.3, `path ${f1(path)}, net ${f1(stopX - start)}, reversals ${reversals}`);
  }
  {
    // The lock ends with a new order; an enemy never seen out of sight is not chased
    const w = world({ foeAt: { x: HX + 13, y: HY } });
    w.order({ type: 'attack' });
    w.run(1.2);
    w.place(w.foe, w.hero.position.x + 20, HY);
    w.run(0.1);
    const lockedBefore = w.hero.taskPoint !== null;
    w.order({ type: 'hold', at: { x: Math.floor(w.hero.position.x), y: Math.floor(w.hero.position.y) } });
    w.run(0.1);
    w.order({ type: 'attack' });
    const m = track(w, 3);
    check('attack: a new order clears the lock: attack given again does not chase the enemy out of sight', lockedBefore && m.nullShare === 1 && m.path < 0.01, `locked before ${lockedBefore}, null ${(100 * m.nullShare).toFixed(0)}%, walked ${m.path.toFixed(3)}`);
  }
  {
    // The locked enemy dies out of sight: no target any more
    const w = world({ foeAt: { x: HX + 13, y: HY } });
    w.order({ type: 'attack' });
    w.run(1.2);
    w.place(w.foe, w.hero.position.x + 20, HY);
    w.run(0.1);
    w.foe.hp = 0;
    w.run(0.2);
    const m = track(w, 3);
    check('attack: the chased enemy dies out of sight: the hero stays', m.nullShare === 1 && m.path < 0.01, `null ${(100 * m.nullShare).toFixed(0)}%, walked ${m.path.toFixed(3)}`);
  }
  // An enemy flickering across the edge of sight: the hero only ever closes in, never backs off
  {
    const w = world({ foeAt: { x: HX + SIGHT + 0.5, y: HY } });
    w.order({ type: 'attack' });
    let back = 0, prev = { ...w.hero.position }, k = 0;
    const m = track(w, 10, () => {
      if (++k % 15 === 0) w.place(w.foe, w.hero.position.x + (k % 30 === 0 ? SIGHT + 0.5 : SIGHT - 0.5), HY);
      if (w.hero.position.x < prev.x - 1e-6) back++;
      prev = { ...w.hero.position };
    });
    check('attack: an enemy flickering in and out of sight: the hero never walks back (path = net)', back === 0 && Math.abs(m.path - m.net) < 0.3 && m.net > 5, `walked ${m.path.toFixed(2)}, net ${m.net.toFixed(2)}, frames backwards ${back}`);
  }

  // --- Terrain reduces the hero's sight ---
  {
    const patch = (t: TerrainType) => { const g = open(); for (let y = HY - 2.5; y <= HY + 2.5; y++) for (let x = HX - 2.5; x <= HX + 2.5; x++) g[Math.floor(y)][Math.floor(x)] = t; return g; };
    const sightIn = (t: TerrainType, dist: number) => {
      const w = world({ grid: t === TerrainType.OPEN ? open() : patch(t), foeAt: { x: HX + dist, y: HY } });
      w.order({ type: 'attack' });
      const m = track(w, 2);
      return { sight: effectiveSight(w.sm, w.hero), seen: !!findNearestEnemy(w.sm, w.hero), m };
    };
    const forestSight = SIGHT * TERRAIN_SIGHT.FOREST, swampSight = SIGHT * TERRAIN_SIGHT.SWAMP;
    // 10 tiles is within forest sight (12) and swamp sight (10.5): 13 and 11 tiles separate them
    const o13 = sightIn(TerrainType.OPEN, 13), f13 = sightIn(TerrainType.FOREST, 13);
    check(`terrain: an enemy at 13 tiles is seen on open ground (sight ${o13.sight})`, o13.seen && o13.m.nullShare < 0.05 && o13.m.net > 2, `moved ${f1(o13.m.net)}`);
    check(`terrain: the same enemy is not seen from forest (sight ${forestSight}): the hero stays`, f13.sight === forestSight && !f13.seen && f13.m.nullShare === 1 && f13.m.path < 0.01, `sight ${f13.sight}, walked ${f13.m.path.toFixed(3)}`);
    const f11 = sightIn(TerrainType.FOREST, 11), s11 = sightIn(TerrainType.SWAMP, 11);
    check(`terrain: at 11 tiles forest still sees it, swamp (sight ${swampSight}) does not`, f11.seen && f11.m.net > 1 && s11.sight === swampSight && !s11.seen && s11.m.path < 0.01, `forest moved ${f1(f11.m.net)}, swamp walked ${s11.m.path.toFixed(3)}`);
    const f10 = sightIn(TerrainType.FOREST, 10);
    check('terrain: at 10 tiles the enemy is in sight even from forest (12 > 10)', f10.seen, `sight ${f10.sight}`);
  }

  // --- attackHero whose target is dead ---
  {
    const w = world({ foeAt: { x: HX + 40, y: HY } });
    const target = w.sm.getHeroes().find((h) => h.faction === Faction.ENEMY && h.heroIndex === 2)!;
    w.place(target, HX + 10, HY);
    w.order({ type: 'attackHero', heroIndex: 2 });
    w.run(0.1);
    const t0 = w.hero.taskPoint;
    target.hp = 0;
    w.run(0.2);
    const m = track(w, 4);
    check('attackHero: an enemy hero in sight is the target', !!t0 && Math.abs(t0.x - (HX + 10)) <= 2, JSON.stringify(t0));
    check('attackHero: target dead, no enemy in sight (other enemies 40 tiles away): the hero stays', m.nullShare === 1 && m.path < 0.01, `null ${(100 * m.nullShare).toFixed(0)}%, walked ${m.path.toFixed(3)}`);
    w.place(w.foe, w.hero.position.x + 12, HY);
    w.run(0.1);
    check('attackHero: target dead, an enemy comes into sight: the hero goes for it (as attack)', w.hero.taskPoint !== null && Math.abs(w.hero.taskPoint.x - Math.floor(w.foe.position.x)) <= 1, JSON.stringify(w.hero.taskPoint));
  }
  {
    const w = world({ foeAt: { x: HX + 40, y: HY } });
    const target = w.sm.getHeroes().find((h) => h.faction === Faction.ENEMY && h.heroIndex === 3)!;
    w.order({ type: 'attackHero', heroIndex: 3 }); // alive, far away: followed anywhere
    w.run(0.1);
    check('attackHero: a living enemy hero is followed even out of sight', w.hero.taskPoint !== null && Math.abs(w.hero.taskPoint.x - Math.floor(target.position.x)) <= 2, `${JSON.stringify(w.hero.taskPoint)} target ${JSON.stringify(target.position)}`);
  }

  // --- Rule heroes ---
  {
    const w = world({ foeAt: { x: HX + 12, y: HY } });
    w.hero.controller = 'rule';
    w.run(0.1);
    const c = w.hero.command, src = w.hero.commandSource;
    w.run(8);
    check('rule hero: an enemy in sight is attacked', c?.type === 'attack' && src === 'rule', `${JSON.stringify(c)} from ${src}`);
    check('rule hero: it walks up and fights it', w.foe.hp < UNIT_STATS.WARRIOR.hp, `enemy HP ${w.foe.hp}, distance ${f1(d(w.hero.position, w.foe.position))}`);
  }
  {
    const w = world({ foeAt: { x: HX + SIGHT + 3, y: HY } });
    w.hero.controller = 'rule';
    w.run(0.1);
    check('rule hero: no enemy in sight: no attack order (patrols instead)', w.hero.command?.type === 'move', JSON.stringify(w.hero.command));
  }

  {
    // Rule hero keeps attacking its locked target out of sight (up to 30 tiles), then patrols
    const w = world({ foeAt: { x: HX + 12, y: HY } });
    w.hero.controller = 'rule';
    w.run(0.5);
    w.place(w.foe, w.hero.position.x + 22, HY);
    w.run(0.2);
    const c1 = w.hero.command?.type, t1 = w.hero.taskPoint;
    w.place(w.foe, w.hero.position.x + 40, HY);
    w.run(0.2);
    const c2 = w.hero.command?.type;
    check('rule hero: stays on attack while its target is out of sight but within 30 tiles', c1 === 'attack' && !!t1 && Math.abs(t1.x - Math.floor(w.hero.position.x + 22)) <= 3, `${c1} ${JSON.stringify(t1)}`);
    check('rule hero: target more than 30 tiles away: back to patrolling', c2 === 'move', String(c2));
  }

  // --- Match end at the time limit ---
  const lowerFriendlyHp = (w: ReturnType<typeof world>) => { for (const u of w.bf.units) if (u.faction === Faction.FRIENDLY) u.hp = 1; };
  const hp = (w: ReturnType<typeof world>, f: Faction) => w.bf.units.filter((u) => u.faction === f).reduce((a, u) => a + u.hp, 0);
  {
    const w = world({ objective: 'control' });
    const o = w.bf.objective;
    o.scores.friendly = 40; o.scores.enemy = 40;
    lowerFriendlyHp(w);
    w.bf.elapsedTime = o.timeLimit!;
    const end = objectiveEnd(w.sm);
    w.engine.step();
    const r = w.engine.getResult();
    check('control: exactly equal points at the time limit are a draw (winner null, reason points), whatever the HP', end?.winner === null && end.reason === 'points' && r?.winner === null && r?.reason === 'points', `${JSON.stringify(end)}, result ${JSON.stringify(r && { winner: r.winner, reason: r.reason })}, HP west ${hp(w, Faction.FRIENDLY)} east ${hp(w, Faction.ENEMY)}`);
  }
  {
    const w = world({ objective: 'control' });
    const o = w.bf.objective;
    o.scores.friendly = 41; o.scores.enemy = 40;
    lowerFriendlyHp(w);
    w.bf.elapsedTime = o.timeLimit!;
    const end = objectiveEnd(w.sm);
    o.scores.friendly = 39;
    const end2 = objectiveEnd(w.sm);
    check('control: more points win although that side has far less HP', end?.winner === Faction.FRIENDLY && end.reason === 'points' && end2?.winner === Faction.ENEMY, `${JSON.stringify(end)} / ${JSON.stringify(end2)}, HP west ${hp(w, Faction.FRIENDLY)} east ${hp(w, Faction.ENEMY)}`);
    w.bf.elapsedTime = o.timeLimit! - 0.01;
    check('control: not ended before the time limit', objectiveEnd(w.sm) === null);
  }
  {
    // Whole points decide (wholePoints, as shown): 300.9 vs 300.2 is a draw, 301.0 vs 300.9 a win
    const w = world({ objective: 'control' });
    const o = w.bf.objective;
    w.bf.elapsedTime = o.timeLimit!;
    o.scores.friendly = 300.9; o.scores.enemy = 300.2;
    const a = objectiveEnd(w.sm);
    o.scores.friendly = 301; o.scores.enemy = 300.9;
    const b = objectiveEnd(w.sm);
    o.scores.friendly = 300.2; o.scores.enemy = 300.9;
    w.engine.step();
    const r = w.engine.getResult();
    check('control: whole points decide (300.9 vs 300.2 is a draw, 301.0 vs 300.9 wins)', a?.winner === null && a.reason === 'points' && b?.winner === Faction.FRIENDLY, `${JSON.stringify(a)} / ${JSON.stringify(b)}`);
    check('control: the result is a draw with the whole points shown (300 : 300)', r?.winner === null && r?.reason === 'points' && r?.scores?.friendly === 300 && r?.scores?.enemy === 300, JSON.stringify(r && { winner: r.winner, scores: r.scores }));
  }
  for (const objective of ['base', 'elimination'] as const) {
    const w = world({ objective });
    const o = w.bf.objective;
    w.bf.elapsedTime = o.timeLimit!;
    lowerFriendlyHp(w);
    const a = objectiveEnd(w.sm);
    for (const u of w.bf.units) u.hp = u.faction === Faction.FRIENDLY ? u.maxHp : 1;
    const b = objectiveEnd(w.sm);
    check(`${objective}: time up is still decided by total HP (reason time)`, a?.winner === Faction.ENEMY && a.reason === 'time' && b?.winner === Faction.FRIENDLY && b.reason === 'time', `${JSON.stringify(a)} / ${JSON.stringify(b)}`);
  }

  // --- Rulebooks ---
  {
    const g = goalText('control');
    check('rulebook: control goal says equal points are a draw and units/HP/heroes left do not change the result', g.includes('equal points are a draw') && g.includes('Only points decide the match: the units, HP and heroes left at the end do not change the result.'), g);
    check('rulebook: control goal no longer says "more total HP left"', !g.includes('more total HP left'));
    check('rulebook: base and elimination goals still decide on total HP', goalText('base').includes('more total HP left') && goalText('elimination').includes('more total HP left'));
    const p = llmSystemPrompt('west', true, 15, 'control');
    const goalLine = p.split('\n').find((l) => l.startsWith('GOAL:')) ?? '';
    check('LLM prompt (control): the goal has the draw rule and no HP tie-break', goalLine.includes('equal points are a draw') && !goalLine.includes('more total HP left'), goalLine.slice(0, 80));
    check('LLM prompt: move/hold say soldiers fight on the way / at the place by themselves',
      p.includes('Its soldiers fight the enemies they meet on the way and at the place by themselves') && p.includes('its soldiers fight the enemies that come into their sight by themselves'));
    const att = p.split('\n').find((l) => l.startsWith('- attack:')) ?? '', lead = p.split('\n').find((l) => l.startsWith('- lead:')) ?? '';
    check('LLM prompt: attack goes for the nearest enemy within its sight, keeps after it up to 30 tiles, else stays', att.includes('within its sight') && att.includes('until it dies or is more than 30 tiles away') && att.includes('it stays where it is'), att);
    check("LLM prompt: lead goes for the nearest enemy within the hero's sight, keeps after it up to 30 tiles, else stays", lead.includes("within the hero's sight") && lead.includes('until it dies or is more than 30 tiles away') && lead.includes('it stays where it is'), lead);
    check("Jev's game rules (control): the same goal", jevGameRules(true, 'control').goal === g && jevGameRules(false, 'control').goal === g);
  }

  // --- Jev's attack and lead options mention sight ---
  {
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 0, friendlyAI: 'jev+llm' });
    engine.restart();
    // an enemy hero 8 tiles from hero 1; heroes 2 and 3 have no enemy in sight
    const fh = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    const eh = sm.getHeroes().find((h) => h.faction === Faction.ENEMY)!;
    const old = { ...eh.position };
    eh.position = { x: fh[0].position.x + 8, y: fh[0].position.y };
    sm.syncPosition(eh, old.x, old.y);
    const seen: any[] = [];
    const fetchFn = (async (_url: string, init: any) => {
      const body = JSON.parse(init.body); seen.push(body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) if (body.questions[k].type === 'choice') answers[k] = { choice: 'hold', confidence: 0.9 };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ answers }) } as unknown as Response;
    }) as typeof fetch;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn, withCommander: true });
    engine.setControllers([jev]);
    const bf = sm.getBattlefield();
    for (let t = 0; t < 0.2; t += SIM_STEP) { bf.elapsedTime = t; engine.step(); await flush(); }
    const c = seen[0]?.questions?.hero1?.criteria ?? {};
    check("Jev: the attack option says the nearest enemy in the hero's sight, kept after up to 30 tiles", /in the hero's sight/.test(c.attack?.what ?? '') && /more than 30 tiles away/.test(c.attack?.what ?? ''), c.attack?.what);
    check("Jev: the lead option says the nearest enemy in the hero's sight", /in the hero's sight/.test(c.lead?.what ?? ''), c.lead?.what);
    const far = seen[0]?.questions?.[`hero${fh[1].heroIndex}`]?.criteria ?? {};
    check('Jev: with no enemy in sight (none chased), attack and lead are not offered', Object.keys(far).length > 0 && !('attack' in far) && !('lead' in far), Object.keys(far).join(','));
    jev.dispose();
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
main();
