// D48 (2026-10-17): with enemies near, a hero stays behind its soldiers unless its order is
// attack, attack_hero, attack_base or retreat; "lead" sends the soldiers at the nearest enemy
// with the hero behind, "attack" puts the hero in front. Battle mode only.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { llmSystemPrompt, jevGameRules } from '../../src/ai/GameRules';
import { BATTLE_CONFIG, Faction, GRID_SIZE, HeroCommand, IHero, TerrainType, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));

// West hero 1 with `mine` soldiers around it at x=50; `foes` enemy strays at x=75; others far
function setup(mine: number, foes: number, mode: 'battle' | 'classic' = 'battle', shift = 0) {
  let s = 21; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  const base = mode === 'battle' ? BATTLE_CONFIG : { ...BATTLE_CONFIG, mode: 'classic' as const };
  engine.applyConfig({ ...base, presetGrid: open(), objective: 'elimination', warriorCount: Math.max(mine, foes, 3), friendlyAI: 'llm', enemyAI: 'llm' });
  engine.restart(); const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = (mode === 'battle' ? sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1) : sm.getHero())! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 5.5 + h.heroIndex * 40 };
  hero.position = { x: 50.5, y: 75.5 };
  const W = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  const E = bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO);
  W.forEach((u, i) => { if (i >= mine) { u.position = { x: 3.5, y: 3.5 + (i % 140) }; return; } const r = Math.sqrt(i / mine) * 6, a = i * 2.399963; u.position = { x: 52 + r * Math.cos(a), y: 75.5 + r * Math.sin(a) }; });
  E.forEach((u, i) => { if (i >= foes) { u.position = { x: 146.5, y: 3.5 + (i % 140) }; return; } const r = Math.sqrt(i / Math.max(foes, 1)) * 6, a = i * 2.399963; u.position = { x: 66 + shift + r * Math.cos(a), y: 75.5 + r * Math.sin(a) }; });
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const run = (sec: number, each?: () => void) => { for (let t = 0; t < sec; t += SIM_STEP) { engine.step(); each?.(); } };
  const soldiersX = () => { const w = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO && u.hp > 0 && Math.abs(u.position.x - hero.position.x) < 20); return w.reduce((a, u) => a + u.position.x, 0) / Math.max(1, w.length); };
  // Behind (D48): farther from the middle of the enemies near than the middle of its soldiers near
  // (within 20 tiles). 2026-11-22: until then "west of its soldiers", which assumed the enemies stay
  // east of them; once a fight moves they can be on any side, and D48 then rightly puts the hero east
  const behind = () => {
    const near = (f: Faction, soldiersOnly: boolean) => bf.units.filter((u) => u.faction === f && u.hp > 0 && (!soldiersOnly || u.unitType !== UnitType.HERO) && Math.hypot(u.position.x - hero.position.x, u.position.y - hero.position.y) < 20);
    const mid = (l: typeof bf.units) => ({ x: l.reduce((a, u) => a + u.position.x, 0) / l.length, y: l.reduce((a, u) => a + u.position.y, 0) / l.length });
    const S = near(Faction.FRIENDLY, true), E = near(Faction.ENEMY, false);
    if (!S.length || !E.length) return null;
    const sm_ = mid(S), em = mid(E);
    return Math.hypot(hero.position.x - em.x, hero.position.y - em.y) > Math.hypot(sm_.x - em.x, sm_.y - em.y);
  };
  return { sm, engine, bf, hero, run, soldiersX, behind };
}

function fight(command: HeroCommand, mine = 60, foes = 60, shift = 0) {
  const w = setup(mine, foes, 'battle', shift);
  w.engine.issueCommand(w.hero, command, 'llm');
  let behind = 0, samples = 0, minHp = w.hero.hp;
  w.run(40, () => { if (w.hero.hp > 0 && w.hero.standPoint) { const b = w.behind(); if (b !== null) { samples++; if (b) behind++; } } minHp = Math.min(minHp, w.hero.hp); });
  return { hero: w.hero, behindShare: samples ? behind / samples : 0, samples, minHp, behind };
}
// 2026-11-22: five fights (the enemies' block shifted by up to 0.2 tiles), not one: a single fight
// is chaotic (R19), and with the browser's 1/60 s steps the one fight of before stood behind 87% of
// the time (100% with 1/30 s steps); over 30 such fights 87-100% with either step, 98% on average
const SHIFTS = [-0.2, -0.1, 0, 0.1, 0.2];
const fights = (command: HeroCommand) => {
  const all = SHIFTS.map((sh) => fight(command, 60, 60, sh));
  const samples = all.reduce((a, f) => a + f.samples, 0);
  return { all, samples, behindShare: all.reduce((a, f) => a + f.behind, 0) / Math.max(1, samples), worst: Math.min(...all.map((f) => f.behindShare)) };
};
const lead = fights({ type: 'lead' });
const attack = fight({ type: 'attack' });
const move = fights({ type: 'move', target: { x: 90, y: 75 } });
check('lead: the hero stays behind its soldiers while enemies are near (5 fights: over 90% of the time in all, over 80% in each)', lead.samples > 150 && lead.behindShare > 0.9 && lead.worst > 0.8, `behind in ${(100 * lead.behindShare).toFixed(0)}% of ${lead.samples} samples; per fight ${lead.all.map((f) => (100 * f.behindShare).toFixed(0)).join(', ')}%`);
check('attack: the hero goes in front (no stand-behind point)', attack.samples === 0, `${attack.samples} samples with a stand point`);
// 2026-10-18 (D55): attack/lead target only enemies in the hero's sight. At 40 vs 90 both heroes
// now flee by their reflex and, with no enemy left in sight, stay away (before, attack walked
// back to an enemy anywhere and died), so the comparison is made where the heroes do fight:
// a few outnumbered fights, in total less HP lost with lead than with attack. 2026-10-20: not
// per fight any more: after the rout rule (D57) one small fight went the other way (40 vs 50:
// lead 100, attack 120), a single seeded fight is chaotic (R19).
const sizes: [number, number][] = [[40, 50], [50, 60], [60, 75]];
const hard = sizes.map(([m, f]) => ({ m, f, lead: fight({ type: 'lead' }, m, f).minHp, attack: fight({ type: 'attack' }, m, f).minHp }));
const lostLead = hard.reduce((a, r) => a + 200 - r.lead, 0), lostAttack = hard.reduce((a, r) => a + 200 - r.attack, 0);
check('outnumbered: lead keeps the hero healthier than attack', lostLead < lostAttack, `HP lost: lead ${lostLead.toFixed(0)}, attack ${lostAttack.toFixed(0)}; ` + hard.map((r) => `${r.m} vs ${r.f}: lead ${r.lead.toFixed(0)}, attack ${r.attack.toFixed(0)}`).join('; '));
check('move toward the enemy: the hero stays behind its soldiers too (5 fights, as lead)', move.samples > 150 && move.behindShare > 0.9 && move.worst > 0.8, `behind in ${(100 * move.behindShare).toFixed(0)}% of ${move.samples}; per fight ${move.all.map((f) => (100 * f.behindShare).toFixed(0)).join(', ')}%`);
{
  const w = setup(60, 0);
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 80, y: 75 } }, 'llm');
  w.run(20);
  check('no enemy near: the hero walks to its target itself', !w.hero.standPoint && w.hero.position.x > 75, `x ${w.hero.position.x.toFixed(1)}, stand ${JSON.stringify(w.hero.standPoint)}`);
}
{
  const w = setup(2, 30);
  w.engine.issueCommand(w.hero, { type: 'hold', at: { x: 50, y: 75 } }, 'llm');
  w.run(1);
  check('fewer than 3 soldiers near: no stand-behind point', !w.hero.standPoint);
}
{
  const w = setup(60, 60);
  w.engine.issueCommand(w.hero, { type: 'lead' }, 'llm');
  w.run(3);
  const soldiersMoved = w.soldiersX() > 54;
  check('lead: the soldiers go on to the enemy while the hero stands behind', soldiersMoved, `soldiers' mean x ${w.soldiersX().toFixed(1)} (started ~52)`);
}
{
  const w = setup(60, 60, 'classic');
  w.engine.issueCommand(w.hero, { type: 'move', target: { x: 90, y: 75 } }, 'user');
  w.run(5);
  check('classic mode: no stand-behind point', !w.hero.standPoint);
}
const prompt = llmSystemPrompt('west', true, 15, 'control');
check('rulebook: the LLM has lead and the stand-behind rule', prompt.includes('- lead:') && prompt.includes('HERO BEHIND ITS SOLDIERS'));
check("rulebook: Jev's game rules have the stand-behind rule", 'hero_behind_soldiers' in jevGameRules(true, 'control'));
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
