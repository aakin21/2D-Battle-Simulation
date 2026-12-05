// Robustness fixes 2026-10-23 (hunt 2026-10-22, agents/hunt-1022): the LLM restating its route
// while Jev's order runs, a stale Jev answer, via progress after long detours, the LLM's hero
// numbers, a retreat with a NaN point, a throw while a request is prepared, Jev's tries on a
// lost connection, the LLM's events after it stopped. Orders issued directly, fake fetch only.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { readOrder } from '../../src/ai/LlmReply';
import { JevController } from '../../src/ai/JevController';
import { LlmController } from '../../src/ai/LlmController';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, BehaviorState, Faction, GRID_SIZE, IHero, TerrainType } from '../../src/types/types';
import { SIM_STEP, STEPS_PER_SECOND } from '../../src/engine/Rules';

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
const fmt = (p: any) => (p ? `${p.x},${p.y}` : String(p));
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body }) as unknown as Response;
let unhandled = 0;
process.on('unhandledRejection', (e) => {
  unhandled++;
  console.log(`  (unhandled rejection: ${String(e)})`);
});
function seed(s: number) {
  Math.random = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// One friendly hero at 20.5,75.5 on an open map, everyone else far away (orders-hunt.ts)
function lone() {
  seed(5);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 30, friendlyAI: 'llm', enemyAI: 'none' });
  engine.restart();
  const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const u of bf.units) if (u !== hero) u.position = { x: u.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 3.5 + (Number(u.id.replace(/\D/g, '')) % 140) };
  hero.position = { x: 20.5, y: 75.5 };
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  const moveHero = (x: number, y: number) => {
    const ox = hero.position.x, oy = hero.position.y;
    hero.position = { x, y };
    sm.syncPosition(hero, ox, oy);
  };
  const taskPoint = () => {
    engine.commands.applyAll();
    return hero.taskPoint;
  };
  const tick = (s = 1) => (bf.elapsedTime += s);
  return { sm, engine, bf, hero, moveHero, taskPoint, tick };
}

// The fixed map in battle mode, both sides AI (layers-hunt.ts)
function battle(extra: Record<string, unknown> = {}) {
  seed(7);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, enemyAI: 'llm', friendlyAI: 'jev+llm', objective: 'control', ...extra });
  engine.stop = () => {};
  engine.start = () => {};
  engine.restart();
  return { sm, engine, bf: sm.getBattlefield() };
}
async function step(engine: any, sm: StateManager, seconds: number) {
  for (let t = 0; t < seconds; t += SIM_STEP) {
    if (!engine.isWaitingForAI()) {
      engine.step();
    }
    if (Math.round(t * STEPS_PER_SECOND) % 30 === 0) await flush();
  }
  await flush();
}

const V1 = { x: 40, y: 75 }, V2 = { x: 60, y: 75 }, V3 = { x: 80, y: 75 }, T = { x: 120, y: 75 };
const route = (reason = 'r') => ({ type: 'move' as const, target: T, via: [V1, V2, V3], reason });

async function main() {
  // --- Fix 1: the LLM restating its route while Jev's order runs ---
  {
    const { engine, hero, moveHero, taskPoint, tick } = lone();
    engine.issueCommand(hero, route(), 'llm');
    const given = hero.lastLlmTime;
    moveHero(40.5, 75.5); tick(); taskPoint(); // V1 reached
    moveHero(50.5, 75.5); tick();
    check('route: after V1 the task point is V2', fmt(taskPoint()) === fmt(V2), fmt(hero.taskPoint));
    engine.issueCommand(hero, { type: 'hold', at: { x: 50, y: 75 } }, 'jev'); tick();
    engine.issueCommand(hero, route('restated'), 'llm');
    const tp = taskPoint();
    check('LLM restates its route while Jev holds: the LLM order runs again (D15)', hero.commandSource === 'llm' && hero.command?.type === 'move', `${hero.commandSource} ${hero.command?.type}`);
    check('LLM restates its route while Jev holds: route goes on at V2 (not back to V1)', fmt(tp) === fmt(V2), `task point ${fmt(tp)}`);
    check('LLM restates its route: the order keeps its age and takes the new reason', hero.lastLlmTime === given && hero.lastLlmCommand?.reason === 'restated', `lastLlmTime ${hero.lastLlmTime} (given ${given}), reason ${hero.lastLlmCommand?.reason}`);
    // A different LLM order is a new order: age reset, its route starts over
    tick();
    engine.issueCommand(hero, { type: 'move', target: T, via: [V1, V3] }, 'llm');
    check('a different LLM route is a new order: new age, starts at its first point', hero.lastLlmTime > given && fmt(taskPoint()) === fmt(V1), `lastLlmTime ${hero.lastLlmTime}, task point ${fmt(hero.taskPoint)}`);
  }
  {
    const { engine, hero, moveHero, taskPoint, tick } = lone();
    engine.issueCommand(hero, route(), 'llm');
    moveHero(40.5, 75.5); tick(); taskPoint();
    moveHero(45.5, 75.5); tick();
    engine.issueCommand(hero, { type: 'move', target: T, via: [{ x: 50, y: 90 }, V2, V3] }, 'jev'); tick();
    hero.state = BehaviorState.ATTACK;
    engine.issueCommand(hero, route('again'), 'llm');
    const tp = taskPoint();
    // 2026-12-05 (CASES 23.2 fixed): the restatement no longer takes the hero off the tactical
    // layer's way around; before, the LLM's order ran again (the direct way, at V2)
    check("LLM restates its route during Jev's way around: the hero stays on Jev's way (its next point), does not break off the fight, and the order takes the new reason", hero.commandSource === 'jev' && fmt(tp) === '50,90' && !hero.disengaging && hero.lastLlmCommand?.reason === 'again', `command from ${hero.commandSource}, task point ${fmt(tp)}, disengaging ${hero.disengaging}, reason ${hero.lastLlmCommand?.reason}`);
    engine.issueCommand(hero, { type: 'move', target: T, via: [V1, V3] }, 'llm');
    check("a different LLM order during Jev's way around takes over as before (D15)", hero.commandSource === 'llm', `command from ${hero.commandSource}`);
  }
  {
    const { engine, hero, taskPoint, tick } = lone();
    engine.issueCommand(hero, route(), 'llm'); tick();
    engine.issueCommand(hero, { type: 'regroupOne', at: { x: 30, y: 60 } }, 'jev'); tick();
    engine.issueCommand(hero, route('again'), 'llm'); taskPoint();
    check('LLM restates its order while Jev collects one stray group: the hero goes on collecting', hero.commandSource === 'jev' && hero.command?.type === 'regroupOne' && hero.lastLlmCommand?.reason === 'again', `${hero.commandSource} ${hero.command?.type}`);
    engine.issueCommand(hero, { type: 'hold', at: { x: 50, y: 75 } }, 'jev'); tick();
    engine.issueCommand(hero, route('third'), 'llm');
    check('LLM restates its order while Jev runs an order of its own (hold): the LLM order runs again (D15, unchanged)', hero.commandSource === 'llm' && hero.command?.type === 'move', `${hero.commandSource} ${hero.command?.type}`);
  }

  // --- Fix 3: via progress after long detours (VIA_REACHED_KEPT was 16) ---
  {
    const { engine, hero, moveHero, taskPoint, tick } = lone();
    engine.issueCommand(hero, route(), 'llm');
    moveHero(40.5, 75.5); tick(); taskPoint(); // V1
    for (let d = 0; d < 2; d++) {
      const via = Array.from({ length: 8 }, (_, i) => ({ x: 42 + i * 2, y: 60 + d * 30 + i }));
      engine.issueCommand(hero, { type: 'move', target: T, via }, 'jev'); tick();
      for (const p of via) { moveHero(p.x + 0.5, p.y + 0.5); tick(0.1); taskPoint(); }
    }
    moveHero(52.5, 75.5); tick();
    engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
    const tp = taskPoint();
    check('after 16 detour points, following the LLM goes on at V2', fmt(tp) === fmt(V2), `task point ${fmt(tp)}, reached kept ${hero.viaReached?.length}`);
    check('reached points that can no longer count are not kept', (hero.viaReached?.length ?? 0) <= 9, `kept ${hero.viaReached?.length}`);
  }
  {
    // commands.ts 5: the engine running, two Jev detours of 8 points each
    seed(7);
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 10, heroesPerSide: 1, friendlyAI: 'llm', enemyAI: 'llm' });
    engine.restart();
    const bf = sm.getBattlefield();
    const place = (u: any, x: number, y: number) => { const ox = u.position.x, oy = u.position.y; u.position = { x, y }; sm.syncPosition(u, ox, oy); };
    const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY)!;
    const eh = sm.getHeroes().find((h) => h.faction === Faction.ENEMY)!;
    for (const u of [...bf.units]) if (u !== hero && u !== eh) sm.removeUnit(u.id);
    place(eh, 140.5, 140.5);
    place(hero, 10.5, 10.5);
    const run = (s: number, stop?: () => boolean) => { for (let i = 0; i < Math.round(s * STEPS_PER_SECOND); i++) { engine.step(); if (stop?.()) return; } };
    const llmVia = Array.from({ length: 8 }, (_, i) => ({ x: 20 + i * 10, y: 10 }));
    engine.issueCommand(hero, { type: 'move', target: { x: 120, y: 10 }, via: llmVia }, 'llm');
    run(60, () => (hero.viaReached?.length ?? 0) >= 5);
    const reachedLlm = hero.viaReached!.length;
    for (let k = 0; k < 2; k++) {
      const here = { x: Math.floor(hero.position.x), y: Math.floor(hero.position.y) };
      const jevVia = Array.from({ length: 8 }, (_, i) => ({ x: here.x + (i % 2), y: here.y + 1 + k }));
      engine.issueCommand(hero, { type: 'move', target: { x: here.x, y: here.y + 2 }, via: jevVia }, 'jev');
      run(1);
    }
    engine.issueCommand(hero, { type: 'continueLlm' } as any, 'jev');
    run(SIM_STEP);
    const tp = hero.taskPoint!;
    check('engine: after two Jev detours, "follow the LLM" goes on from the next LLM via point', tp && tp.x === llmVia[reachedLlm]?.x, `reached ${reachedLlm} LLM points; task point ${fmt(tp)}`);
  }

  // --- Fix 5: hero numbers in the LLM's orders ---
  {
    const w = lone();
    const heroes = w.sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    for (const v of [true, [1], '0x1', '1e0', '1.0', '', ' ', '-1', 1.5, null]) {
      const r = readOrder(w.sm, heroes, { hero: v, command: 'hold' });
      check(`hero ${JSON.stringify(v)} is not taken for a hero`, typeof r === 'string', typeof r === 'string' ? r : `commanded hero ${r.hero.heroIndex}`);
    }
    for (const v of [1, '1', ' 1 ', '01']) {
      const r = readOrder(w.sm, heroes, { hero: v, command: 'hold' });
      check(`hero ${JSON.stringify(v)} is hero 1`, typeof r !== 'string' && r.hero.heroIndex === 1, typeof r === 'string' ? r : '');
    }
    for (const v of [true, [1], null, '1.0', '0x1']) {
      const r = readOrder(w.sm, heroes, { hero: 1, command: 'attack_hero', target_hero: v });
      check(`target_hero ${JSON.stringify(v)} refused`, typeof r === 'string', typeof r === 'string' ? r : JSON.stringify(r.command));
    }
    const r = readOrder(w.sm, heroes, { hero: '1', command: 'attack_hero', target_hero: '1' });
    check('target_hero "1" is enemy hero 1', typeof r !== 'string' && r.command.type === 'attackHero' && r.command.heroIndex === 1, typeof r === 'string' ? r : JSON.stringify(r.command));
  }

  // --- Fix 6: a retreat with a NaN point is refused like move and hold ---
  {
    const { engine, hero, taskPoint } = lone();
    engine.issueCommand(hero, { type: 'retreat', to: { x: NaN, y: NaN } } as any, 'user');
    const tp = taskPoint();
    check('retreat with to = NaN is refused', hero.command === null || Number.isFinite(tp?.x as number), `command ${JSON.stringify(hero.command)}, task point ${JSON.stringify(tp)}`);
    engine.issueCommand(hero, { type: 'retreat', to: { x: 30, y: 75 } }, 'user');
    check('retreat with a finite point is taken', hero.command?.type === 'retreat', JSON.stringify(hero.command));
  }

  // --- Fix 2: a stale Jev answer (the LLM's order changed while the request was open) ---
  for (const pick of ['continue_around', 'hold', 'continue_llm']) {
    const { sm, engine } = battle();
    const h = sm.getHeroes().find((x) => x.faction === Faction.FRIENDLY)!;
    engine.issueCommand(h, { type: 'move', target: { x: 130, y: h.position.y < 75 ? 30 : 120 }, reason: 'old' }, 'llm');
    const enemies = sm.getBattlefield().units.filter((u) => u.faction === Faction.ENEMY);
    for (const [i, u] of enemies.entries()) {
      const ox = u.position.x, oy = u.position.y;
      u.position = { x: 60 + (i % 10), y: h.position.y + (Math.floor(i / 10) % 10) - 5 };
      sm.syncPosition(u, ox, oy);
    }
    let release: (r: Response) => void = () => {};
    let offered: string[] = [];
    const jev = new JevController(engine, sm, Faction.FRIENDLY, {
      withCommander: true,
      fallbackToRules: false,
      fetchFn: ((_u: string, init: any) => {
        offered = Object.keys(JSON.parse(init.body).questions[`hero${h.heroIndex}`].criteria);
        return new Promise<Response>((r) => (release = r));
      }) as typeof fetch,
    }) as any;
    const p = jev.decide(0);
    await flush();
    if (pick === 'continue_around') check('stale answer setup: continue_around is offered', offered.includes('continue_around'), offered.join(','));
    sm.getBattlefield().elapsedTime += 0.5;
    engine.issueCommand(h, { type: 'move', target: { x: 75, y: 45 }, reason: 'new' }, 'llm');
    release(ok({ answers: { [`hero${h.heroIndex}`]: { choice: pick, confidence: 0.9 } } }));
    await p;
    const t = (h.command as any)?.target ?? (h.command as any)?.at;
    const d = jev.decisions[jev.decisions.length - 1];
    if (pick === 'continue_llm')
      check('stale answer continue_llm is applied: the hero runs the new order', d.applied && !d.stale && (h.command?.type === 'continueLlm' || (t?.x === 75 && t?.y === 45)), `${h.command?.type} to ${fmt(t)}, applied ${d.applied}`);
    else
      check(`stale Jev answer (${pick}) is not applied: the hero keeps the LLM's new order`, h.commandSource === 'llm' && t?.x === 75 && t?.y === 45 && !d.applied && d.stale === true, `hero runs ${h.command?.type} to ${fmt(t)} from ${h.commandSource}; decision applied ${d.applied} stale ${d.stale}`);
  }
  {
    // The LLM restating the same order while the request is open: the answer is not stale
    const { sm, engine } = battle();
    const h = sm.getHeroes().find((x) => x.faction === Faction.FRIENDLY)!;
    const order = { type: 'move' as const, target: { x: 75, y: 45 }, reason: 'same' };
    engine.issueCommand(h, order, 'llm');
    let release: (r: Response) => void = () => {};
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: (() => new Promise<Response>((r) => (release = r))) as typeof fetch }) as any;
    const p = jev.decide(0);
    await flush();
    sm.getBattlefield().elapsedTime += 0.5;
    engine.issueCommand(h, { ...order, reason: 'same, restated' }, 'llm');
    release(ok({ answers: { [`hero${h.heroIndex}`]: { choice: 'hold', confidence: 0.9 } } }));
    await p;
    check('LLM restating its order during a Jev request: the answer is still applied', h.command?.type === 'hold' && h.commandSource === 'jev', `${h.command?.type} from ${h.commandSource}`);
  }

  // --- Fix 4: a throw while a request is prepared ---
  {
    const { sm, engine, bf } = battle({ aiTiming: 'paused' });
    let calls = 0;
    const llm = new LlmController(engine, sm, Faction.FRIENDLY, {
      fetchFn: (async () => { calls++; return ok({ text: '{}' }); }) as typeof fetch,
      jevAssessment: () => { throw new Error('assessment failed'); },
    });
    engine.setControllers([llm]);
    await step(engine, sm, 3);
    check('LLM: report() throwing does not freeze paused AI timing', !engine.isWaitingForAI() && bf.elapsedTime > 2.5, `waiting ${engine.isWaitingForAI()}, elapsed ${bf.elapsedTime.toFixed(2)}`);
    check('LLM: report() throwing stops the layer and says why', /assessment failed/.test(llm.failure ?? '') && calls === 0, `failure ${llm.failure}, fetch calls ${calls}`);
  }
  {
    const { sm, engine } = battle({ aiTiming: 'paused' });
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: (async () => ok({ answers: {} })) as typeof fetch }) as any;
    jev.optionsFor = () => { throw new Error('options failed'); };
    const before = unhandled;
    jev.tick(0);
    await flush(); await flush();
    check('Jev: a throw while preparing is no unhandled rejection and stops the layer', unhandled === before && /options failed/.test(jev.failure ?? '') && !jev.isWaiting(), `unhandled ${unhandled - before}, failure ${jev.failure}`);
  }

  // --- Fix 10: Jev's tries on a lost connection; the LLM's events after it stopped ---
  {
    const { sm, engine } = battle();
    let calls = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: (async () => { calls++; throw new TypeError('Failed to fetch'); }) as typeof fetch }) as any;
    await jev.decide(0);
    const ex = jev.exchanges[0];
    check('Jev: lost connection after retries: the exchange records the tries', calls === 3 && ex.attempts === calls, `fetch calls ${calls}, attempts ${ex.attempts}`);
  }
  {
    const { sm, engine, bf } = battle();
    const llm = new LlmController(engine, sm, Faction.FRIENDLY, { fallbackToRules: false, fetchFn: (async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({}) })) as unknown as typeof fetch }) as any;
    llm.tick(0);
    await flush(); await flush();
    const h = sm.getHeroes()[0];
    for (let i = 0; i < 1000; i++) {
      h.state = i % 2 ? BehaviorState.IDLE : BehaviorState.FLEE;
      bf.elapsedTime += 0.1;
      llm.tick(bf.elapsedTime);
    }
    check('LLM stopped: events no longer collected', llm.failure !== null && llm.events.length === 0, `events kept ${llm.events.length}`);
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
