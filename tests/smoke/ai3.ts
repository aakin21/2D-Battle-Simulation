// AI intent (2026-10-10): retreat goes a short way from the enemies (not home); every LLM
// order carries a reason that reaches the hero, the decision log and Jev's request (state,
// "continue" option, "does the order still fit" question); a restated order keeps its age and
// takes the new reason; the rulebook asks for reasons. Fake fetch only.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { LlmController } from '../../src/ai/LlmController';
import { JevController } from '../../src/ai/JevController';
import { llmSystemPrompt, jevGameRules } from '../../src/ai/GameRules';
import { BATTLE_CONFIG, Faction, GRID_SIZE, IHero, TerrainType } from '../../src/types/types';
import { SIM_STEP, STEPS_PER_SECOND } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
const flush = () => new Promise((r) => setTimeout(r, 0));
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
console.warn = () => {};
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
function battle(enemyAI: 'llm' | 'jev+llm') {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'control', enemyAI, warriorCount: 30 });
  engine.restart();
  return { sm, engine };
}
const ok = (b: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => b }) as unknown as Response;

async function main() {
  // --- Retreat ---
  {
    const { sm, engine } = battle('llm');
    const hero = sm.getHeroes().find((h) => h.faction === Faction.ENEMY)! as IHero;
    // The spatial grid moves a unit from its OLD cell, so the old positions are kept first
    const was = new Map(sm.getBattlefield().units.map((u) => [u.id, { ...u.position }]));
    hero.position = { x: 80.5, y: 75.5 };
    for (const u of sm.getBattlefield().units) if (u.faction === Faction.FRIENDLY && u.unitType !== 1) u.position = { x: 90 + (u.position.y % 3), y: 70 + (u.position.y % 10) };
    sm.getBattlefield().units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
    engine.issueCommand(hero, { type: 'retreat' }, 'llm');
    const to = (hero.command as any)?.to;
    const d = to ? Math.hypot(to.x - hero.position.x, to.y - hero.position.y) : -1;
    check('retreat: goes about 10 tiles (5 s of walking), away from the enemies (west of them), not home', !!to && d > 8 && d < 12 && to.x < hero.position.x && Math.hypot(to.x - hero.home.x, to.y - hero.home.y) > 20, `to ${JSON.stringify(to)}, ${d.toFixed(1)} tiles, home ${JSON.stringify(hero.home)}`);
    engine.issueCommand(hero, { type: 'retreat' }, 'llm');
    check('retreat: a restated retreat keeps its point', (hero.command as any)?.to === to);
    const bf = sm.getBattlefield();
    for (let t = 0; t < 12; t += SIM_STEP) { engine.step(); }
    check('retreat: the hero walks there (when not fighting on the way)', Math.hypot(hero.position.x - (to.x + 0.5), hero.position.y - (to.y + 0.5)) < 6 || hero.state !== 0, `at ${hero.position.x.toFixed(1)},${hero.position.y.toFixed(1)}`);
    // Repeated once the hero has arrived (and is not fleeing): it falls back further (live test 2026-10-10)
    if (Math.hypot(hero.position.x - (to.x + 0.5), hero.position.y - (to.y + 0.5)) <= 1.5 && hero.state !== 2) {
      engine.issueCommand(hero, { type: 'retreat' }, 'jev');
      const to3 = (hero.command as any)?.to;
      check('retreat: repeated after arriving, it falls back further (a new point, farther west)', !!to3 && to3 !== to && to3.x < to.x - 5, `${JSON.stringify(to)} → ${JSON.stringify(to3)}`);
    } else check('retreat: the hero reached its point for the repeat test', false, `at ${hero.position.x.toFixed(1)},${hero.position.y.toFixed(1)} state ${hero.state}`);
    // No enemies anywhere: stays
    const { sm: sm2, engine: e2 } = battle('llm');
    for (const u of [...sm2.getBattlefield().units]) if (u.faction === Faction.FRIENDLY) sm2.removeUnit(u.id);
    const h2 = sm2.getHeroes()[0];
    e2.issueCommand(h2, { type: 'retreat' }, 'llm');
    const to2 = (h2.command as any)?.to;
    check('retreat: with no enemy at all the hero stays', to2 && to2.x === Math.floor(h2.position.x) && to2.y === Math.floor(h2.position.y), JSON.stringify(to2));
  }

  // --- Reasons from the LLM to the hero, the log and Jev ---
  {
    const { sm, engine } = battle('jev+llm');
    const jevBodies: any[] = [];
    const jev = new JevController(engine, sm, Faction.ENEMY, { withCommander: true, fallbackToRules: false, fetchFn: (async (_u: string, i: RequestInit) => { jevBodies.push(JSON.parse(i.body as string)); return ok({ answers: {} }); }) as typeof fetch });
    let reply = { stance: 'aggressive', plan: 'p', orders: [{ hero: 1, command: 'move', place: 'A', reason: 'take A before the enemy arrives; pointless if A is already ours' }, { hero: 2, command: 'hold' }] };
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fallbackToRules: false, jevAssessment: (h) => jev.assessmentFor(h), fetchFn: (async () => ok({ text: JSON.stringify(reply), model: 'sonnet' })) as typeof fetch });
    engine.setControllers([jev, llm]);
    const bf = sm.getBattlefield();
    const run = async (s: number) => { for (let t = 0; t < s; t += SIM_STEP) { engine.step(); if (Math.round(t * STEPS_PER_SECOND) % 20 === 0) await flush(); } await flush(); await flush(); };
    await run(5);
    const h1 = sm.getHeroes().find((h) => h.faction === Faction.ENEMY && h.heroIndex === 1)!;
    const h2 = sm.getHeroes().find((h) => h.faction === Faction.ENEMY && h.heroIndex === 2)!;
    check('reason: kept with the hero\'s order from the LLM', h1.lastLlmCommand?.reason?.startsWith('take A') === true, JSON.stringify(h1.lastLlmCommand));
    check('reason: an order without a reason has none', h2.lastLlmCommand !== null && h2.lastLlmCommand.reason === undefined);
    check('reason: in the decision log line', llm.decisions[0]?.orders[0]?.includes('(take A before the enemy arrives') === true, llm.decisions[0]?.orders[0]);
    const last = jevBodies[jevBodies.length - 1];
    check('reason: in Jev\'s state (commander_reason)', last?.state?.hero1?.commander_reason?.startsWith('take A') && last?.state?.hero2?.commander_reason === 'not given', `${last?.state?.hero1?.commander_reason} / ${last?.state?.hero2?.commander_reason}`);
    check('reason: in Jev\'s "continue the commander\'s order" option', /its reason: take A/.test(last?.questions?.hero1?.criteria?.continue_llm?.what ?? ''), last?.questions?.hero1?.criteria?.continue_llm?.what);
    check('reason: in Jev\'s "does the order still fit" question', /given because: take A/.test(JSON.stringify(last?.questions?.hero1_order_fits ?? '')), JSON.stringify(last?.questions?.hero1_order_fits));
    const t0 = h1.lastLlmTime;
    reply = { ...reply, orders: [{ hero: 1, command: 'move', place: 'A', reason: 'hold A until hero 2 arrives' }] };
    await run(21);
    check('reason: a restated order takes the new reason and keeps its age', h1.lastLlmCommand?.reason === 'hold A until hero 2 arrives' && h1.lastLlmTime === t0, `${h1.lastLlmCommand?.reason} age from ${t0} → ${h1.lastLlmTime}`);
  }

  // --- Rulebook ---
  {
    const sys = llmSystemPrompt('east', true, 20, 'control');
    check('rulebook: asks for a reason per order, shows it in the reply format', /Give every order a short "reason"/.test(sys) && /"reason": "<what it is for>"/.test(sys));
    check('rulebook: retreat goes a short way, regroup collects group after group', /retreat: fall back from the enemies near the hero as far as it walks in 5 seconds \(about 10 tiles/.test(sys) && /one group after another/.test(sys));
    check('Jev role: follow the order while its reason holds', /while its reason still holds/.test(jevGameRules(true, 'control').your_role));
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
