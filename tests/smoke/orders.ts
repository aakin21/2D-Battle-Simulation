// Order edge cases (2026-10-11): how a restated order behaves when Jev follows the LLM's order
// ("continue_llm", stored as `continueLlm`), and retreats that cannot fall back any further.
// Found by reading HeroCommands.issue: it compared a new order with `hero.command`, which is
// `continueLlm` while Jev follows the LLM, not with the order actually running. Battle mode,
// commands issued directly (no AI requests at all).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { runningCommand } from '../../src/engine/HeroCommands';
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
const fmt = (p: { x: number; y: number } | null | undefined) => (p ? `${p.x},${p.y}` : String(p));

// West hero 1 (AI-controlled, no AI layer attached) at `at`, `enemies` enemy soldiers 8 tiles
// east of it, everyone else far away.
function setup(at = { x: 70.5, y: 75.5 }, enemies = 3) {
  let seed = 5; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 30, friendlyAI: 'llm', enemyAI: 'none' });
  engine.restart();
  const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const u of bf.units) if (u !== hero) u.position = { x: u.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 3.5 + (Number(u.id.replace(/\D/g, '')) % 140) };
  hero.position = { ...at };
  bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO).slice(0, enemies).forEach((u, i) => (u.position = { x: at.x + 8 + (i % 3), y: at.y - 1 + Math.floor(i / 3) }));
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const moveHero = (x: number, y: number) => { const ox = hero.position.x, oy = hero.position.y; hero.position = { x, y }; sm.syncPosition(hero, ox, oy); };
  const taskPoint = () => { engine.commands.applyAll(); return hero.taskPoint; };
  const run = (s: number) => { for (let t = 0; t < s; t += SIM_STEP) { engine.step(); } };
  return { sm, engine, bf, hero, moveHero, taskPoint, run };
}

// 1. Jev retreats, the LLM then orders a retreat too (a restatement: the hero already retreats),
// and Jev then follows the LLM's order: the hero must keep its short retreat, not walk home.
{
  const { engine, hero, taskPoint } = setup();
  engine.issueCommand(hero, { type: 'retreat' }, 'jev');
  const to = (hero.command as any)?.to;
  engine.issueCommand(hero, { type: 'retreat', reason: 'outnumbered' }, 'llm');
  check('LLM retreat restating Jev\'s retreat is kept with its fall-back point', !!(hero.lastLlmCommand as any)?.to, `lastLlmCommand ${JSON.stringify(hero.lastLlmCommand)}`);
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  const tp = taskPoint();
  check('then Jev follows the LLM: the hero keeps its short retreat (not its start position)', !!tp && !!to && tp.x === to.x && tp.y === to.y, `task point ${fmt(tp)}, retreat point ${fmt(to)}, home ${fmt(hero.home)}`);
}

// 2. The LLM retreats, Jev follows it, the hero walks part of the way and the LLM restates its
// retreat: "given again while it is still on its way, it changes nothing" (rulebook, D39).
{
  const { engine, bf, hero, moveHero, taskPoint } = setup();
  engine.issueCommand(hero, { type: 'retreat', reason: 'r1' }, 'llm');
  const to = (hero.command as any).to;
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  moveHero(hero.position.x - 3, hero.position.y); // 3 of its ~10 tiles
  bf.elapsedTime = 20;
  engine.issueCommand(hero, { type: 'retreat', reason: 'r2' }, 'llm');
  const tp = taskPoint();
  check('LLM restates its retreat while Jev follows it, on the way: the point stays', !!tp && tp.x === to.x && tp.y === to.y, `before ${fmt(to)}, now ${fmt(tp)}`);
  check('  ... and the restated order keeps its age and takes the new reason', hero.lastLlmTime === 0 && hero.lastLlmCommand?.reason === 'r2', `lastLlmTime ${hero.lastLlmTime}, reason ${hero.lastLlmCommand?.reason}`);
  // Arrived: now a restated retreat falls back further
  moveHero(to.x + 0.5, to.y + 0.5);
  bf.elapsedTime = 40;
  engine.issueCommand(hero, { type: 'retreat', reason: 'r3' }, 'llm');
  const tp2 = taskPoint();
  check('LLM restates its retreat after the hero arrived (Jev following): it falls back further', !!tp2 && tp2.x < to.x - 5, `${fmt(to)} → ${fmt(tp2)}`);
}

// 3. A restated LLM move keeps its age while Jev follows it (Jev reads the age as
// commander_order_age_seconds; the panel shows it).
{
  const { engine, bf, hero } = setup();
  engine.issueCommand(hero, { type: 'move', target: { x: 40, y: 75 }, reason: 'm1' }, 'llm');
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  bf.elapsedTime = 20;
  engine.issueCommand(hero, { type: 'move', target: { x: 40, y: 75 }, reason: 'm2' }, 'llm');
  check('LLM restates its move while Jev follows it: the order keeps its age', hero.lastLlmTime === 0, `lastLlmTime ${hero.lastLlmTime}`);
  check('  ... and it is not given again as a new order', hero.commandTime === 0, `command ${hero.command?.type} from ${hero.commandSource}, commandTime ${hero.commandTime}`);
  check('  ... and it takes the new reason', hero.lastLlmCommand?.reason === 'm2', String(hero.lastLlmCommand?.reason));
  // A changed LLM order still takes over at once (D15)
  engine.issueCommand(hero, { type: 'move', target: { x: 100, y: 75 } }, 'llm');
  check('a changed LLM order still takes over from Jev', hero.command?.type === 'move' && hero.commandSource === 'llm' && hero.lastLlmTime === 20);
}

// 4. A retreat that cannot go anywhere (no enemy at all, or pinned at the map edge): repeating
// it changes nothing, so the order keeps its age.
{
  const { sm, engine, bf, hero } = setup({ x: 70.5, y: 75.5 }, 0);
  for (const u of [...bf.units]) if (u.faction === Faction.ENEMY) sm.removeUnit(u.id);
  engine.issueCommand(hero, { type: 'retreat' }, 'llm');
  bf.elapsedTime = 20;
  engine.issueCommand(hero, { type: 'retreat' }, 'llm');
  check('no enemy anywhere: a repeated retreat changes nothing (keeps its age)', hero.commandTime === 0 && hero.lastLlmTime === 0, `commandTime ${hero.commandTime}, lastLlmTime ${hero.lastLlmTime}`);
}
{
  const { engine, bf, hero } = setup({ x: 1.5, y: 75.5 }, 3); // west edge, enemies to the east
  engine.issueCommand(hero, { type: 'retreat' }, 'jev');
  const to = (hero.command as any).to;
  bf.elapsedTime = 4;
  engine.issueCommand(hero, { type: 'retreat' }, 'jev');
  const to2 = (hero.command as any).to;
  check('pinned at the map edge: a repeated retreat keeps the same point and its age', to2.x === to.x && to2.y === to.y && hero.commandTime === 0, `${fmt(to)} → ${fmt(to2)}, commandTime ${hero.commandTime}`);
}

// 5. Jev choosing its own retreat while it follows the LLM's retreat, on the way: the same order
// (nothing changes); after arriving it falls back further.
{
  const { engine, hero, moveHero, taskPoint } = setup();
  engine.issueCommand(hero, { type: 'retreat' }, 'llm');
  const to = (hero.command as any).to;
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  moveHero(hero.position.x - 3, hero.position.y);
  engine.issueCommand(hero, { type: 'retreat' }, 'jev');
  const tp = taskPoint();
  check('Jev picks retreat while following the LLM\'s retreat, on the way: the point stays', !!tp && tp.x === to.x && tp.y === to.y, `before ${fmt(to)}, now ${fmt(tp)}`);
}

// 6. Behaviour unchanged elsewhere: a restated LLM order while the LLM's own order runs keeps its
// age; a different Jev order overrides; a repeated Jev order changes nothing.
{
  const { engine, bf, hero } = setup();
  engine.issueCommand(hero, { type: 'move', target: { x: 40, y: 75 } }, 'llm');
  bf.elapsedTime = 20;
  engine.issueCommand(hero, { type: 'move', target: { x: 40, y: 75 } }, 'llm');
  check('LLM restates its own running move: keeps its age', hero.lastLlmTime === 0 && hero.commandTime === 0);
  engine.issueCommand(hero, { type: 'hold', at: { x: 70, y: 75 } }, 'jev');
  check('a different Jev order overrides the LLM', hero.command?.type === 'hold' && hero.commandSource === 'jev');
  bf.elapsedTime = 24;
  engine.issueCommand(hero, { type: 'hold', at: { x: 69, y: 75 } }, 'jev');
  check('a repeated Jev hold keeps its first position and time', (hero.command as any).at.x === 70 && hero.commandTime === 20);
}

// 7. The survival reflex is not ended by a restated order while Jev follows the LLM (only a
// different order ends it, D18).
{
  const { engine, hero, run } = setup({ x: 70.5, y: 75.5 }, 6);
  engine.issueCommand(hero, { type: 'move', target: { x: 100, y: 75 } }, 'llm');
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  run(0.2);
  const fleeing = hero.state === BehaviorState.FLEE;
  engine.issueCommand(hero, { type: 'move', target: { x: 100, y: 75 } }, 'llm');
  check('reflex: a restated LLM order (Jev following it) does not end the flight', !fleeing || hero.state === BehaviorState.FLEE, `fleeing before ${fleeing}, state now ${hero.state}`);
}

// 8. Jev following the LLM's order while that order runs is a repeat: a fighting hero does not
// break off (D27). Jev's own different order and then "follow the LLM" again is a change: the
// hero resumes the LLM's order and breaks off.
{
  const { engine, hero, run } = setup({ x: 70.5, y: 75.5 }, 2);
  engine.issueCommand(hero, { type: 'move', target: { x: 110, y: 75 } }, 'llm');
  run(2.5); // walks east into the 2 enemies and fights them
  const fighting = hero.state === BehaviorState.ATTACK;
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  check('Jev follows the LLM\'s running move while the hero fights: no break-off', fighting && !hero.disengaging && hero.commandSource === 'llm', `fighting ${fighting}, disengaging ${hero.disengaging}, source ${hero.commandSource}`);
  engine.issueCommand(hero, { type: 'hold', at: { x: 72, y: 75 } }, 'jev');
  engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
  check('Jev overrides, then follows the LLM again: the LLM\'s order runs again', hero.command?.type === 'continueLlm' && runningCommand(hero, hero.command)?.type === 'move');
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
