// Round-2 bug fixes 2026-10-25 (hunt 2026-10-25: agents/hunt-1025/ai/hunt2.ts F1-F8, detourcap.ts,
// engine/regroupone.ts, engine/determinism.ts): a stale regroup_short, a Jev choice that is the
// LLM's new order, a hero taken over while a request is open, a throw while an answer is applied,
// the layers of a Jev+LLM side failing, continue_around keeping the LLM's via points, D48 with a
// regroupOne whose group is gone, the stray cache across a restart, the request log's applied /
// stale. Orders issued directly, fake fetch only, no network.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { LlmController } from '../../src/ai/LlmController';
import { threatCosts, detourFor } from '../../src/ai/Detour';
import { AiRequestLog } from '../../src/ui/AiRequestLog';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { nearestReachableTile } from '../../src/engine/UnitHelpers';
import { MAX_VIA } from '../../src/engine/Rules';
import { BATTLE_CONFIG, Faction, GRID_SIZE, IHero, IUnit, TerrainType, UnitType } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body }) as unknown as Response;
const refused = (status: number) => (async () => ({ ok: false, status, headers: new Headers(), json: async () => ({}), text: async () => '' })) as unknown as typeof fetch;
const fmt = (p: any) => (p ? `${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}` : String(p));
type P = { x: number; y: number };
const open = () => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(TerrainType.OPEN));
function seed(s: number) {
  Math.random = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// West hero 1 at (60.5,75.5) with 30 followers, one stray group of 12 at (60.5,52.5), enemies far
// east (hunt2.ts)
function setup() {
  seed(5);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 42, friendlyAI: 'jev+llm', enemyAI: 'llm' });
  engine.restart();
  const bf = sm.getBattlefield();
  const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
  const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
  for (const h of sm.getHeroes()) if (h !== hero) h.position = { x: h.faction === Faction.FRIENDLY ? 3.5 : 146.5, y: 146.5 - h.heroIndex };
  hero.position = { x: 60.5, y: 75.5 };
  const mine = bf.units.filter((u) => u.faction === Faction.FRIENDLY && u.unitType !== UnitType.HERO);
  const place = (u: IUnit, c: P, i: number, n: number) => {
    const r = Math.sqrt(i / n) * 3, a = i * 2.399963;
    u.position = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
  };
  mine.forEach((u, i) => (i < 30 ? place(u, { x: 61.5, y: 75.5 }, i, 30) : place(u, { x: 60.5, y: 52.5 }, i - 30, 12)));
  const enemies = bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO);
  enemies.forEach((u, i) => (u.position = { x: 146.5, y: 3.5 + (i % 100) }));
  bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
  return { sm, engine, bf, hero, enemies };
}

// A Jev controller whose request is held until release(answer)
function heldJev(engine: any, sm: StateManager) {
  let release: (r: Response) => void = () => {};
  const jev = new JevController(engine, sm, Faction.FRIENDLY, {
    withCommander: true,
    fallbackToRules: false,
    fetchFn: (() => new Promise<Response>((r) => (release = r))) as typeof fetch,
  }) as any;
  return { jev, release: (b: unknown) => release(ok(b)) };
}

// The LLM gives `first`, Jev is asked, the LLM gives `second` while the request is open, Jev answers `choice`
async function staleCase(second: any, choice: string, before?: (hero: IHero) => void) {
  const { sm, engine, bf, hero } = setup();
  engine.issueCommand(hero, { type: 'move', target: { x: 120, y: 75 }, reason: 'push east' }, 'llm');
  const { jev, release } = heldJev(engine, sm);
  const p = jev.decide(bf.elapsedTime);
  await flush();
  bf.elapsedTime += 2;
  if (second) engine.issueCommand(hero, second, 'llm');
  before?.(hero);
  release({ answers: { hero1: { choice, confidence: 0.9 } } });
  await p;
  engine.commands.applyAll();
  return { hero, d: jev.decisions.at(-1), jev, engine };
}

async function main() {
  // --- 1. Stale regroup_short (F1), a choice that is the LLM's new order (F2), a hero taken over (F7) ---
  {
    const { hero, d } = await staleCase({ type: 'retreat', reason: 'army of 300 incoming' }, 'regroup_short');
    check('F1 LLM now retreats: a regroup_short chosen for its move is stale, the retreat runs', d?.stale === true && !d.applied && hero.command?.type === 'retreat' && hero.commandSource === 'llm', `${hero.command?.type}/${hero.commandSource} applied=${d?.applied} stale=${d?.stale}`);
  }
  {
    const { hero, d } = await staleCase({ type: 'hold', at: { x: 60, y: 75 }, reason: 'ambush north' }, 'regroup_short');
    check('F1 LLM now holds: the regroup_short is stale, the hold runs', d?.stale === true && hero.command?.type === 'hold' && hero.commandSource === 'llm', `${hero.command?.type}/${hero.commandSource}, task ${fmt(hero.taskPoint)}`);
  }
  {
    const { hero, d } = await staleCase({ type: 'regroup', reason: 'gather' }, 'regroup_short');
    check('F1 LLM order type changed (move -> regroup): the regroup_short is stale', d?.stale === true && hero.commandSource === 'llm', `${hero.command?.type}/${hero.commandSource}`);
  }
  {
    const { hero, d } = await staleCase({ type: 'move', target: { x: 120, y: 40 }, reason: 'push north-east' }, 'regroup_short');
    check('F1 LLM gives a new move: the regroup_short still leads on to a move, applied', d?.applied === true && !d.stale && hero.command?.type === 'regroupOne' && hero.commandSource === 'jev', `${hero.command?.type}/${hero.commandSource} stale=${d?.stale}`);
  }
  {
    const { hero, d } = await staleCase({ type: 'regroup' }, 'regroup');
    check('F2 Jev regroup = the LLM\'s new regroup: follows the LLM, applied, not stale', d?.applied === true && !d.stale && hero.command?.type === 'regroup' && hero.commandSource === 'llm', `${hero.command?.type} applied=${d?.applied} stale=${d?.stale}`);
  }
  {
    const { hero, d } = await staleCase({ type: 'hold', at: { x: 60, y: 75 } }, 'step_north');
    check('a Jev step chosen for the old order is still stale', d?.stale === true && hero.command?.type === 'hold', `${hero.command?.type} stale=${d?.stale}`);
  }
  {
    const { hero, d, jev } = await staleCase(null, 'step_north', (h) => (h.controller = 'user'));
    check('F7 hero taken over by the user while Jev was asked: Jev\'s choice is not applied', hero.commandSource === 'llm' && hero.command?.type === 'move' && jev.decisions.length === 0, `${hero.command?.type}/${hero.commandSource}, decisions ${jev.decisions.length}, last ${d?.choice}`);
  }

  // --- 2. A throw while an answer is applied stops the layer at once ---
  {
    const { sm, engine, bf, hero } = setup();
    engine.issueCommand(hero, { type: 'move', target: { x: 120, y: 75 } }, 'llm');
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: (async () => ok({ answers: { hero1: { choice: 'step_north', confidence: 0.9 } } })) as typeof fetch }) as any;
    engine.issueCommand = () => {
      throw new Error('bug in issue');
    };
    await jev.decide(bf.elapsedTime);
    const stopped = !!jev.failure;
    await jev.decide(bf.elapsedTime + 4); // a stopped layer asks no more (tick); decide directly would, so check the state
    check('Jev: a throw while applying stops the layer with the error, not counted as a lost connection', stopped && jev.failedRequests === 0 && /error while applying the answer: Error: bug in issue/.test(jev.failure) && jev.lastError === null, `failure ${jev.failure}; failedRequests ${jev.failedRequests}`);
    check('Jev: the exchange keeps the answer and records the error', /error while applying/.test(jev.exchanges[0].error ?? '') && jev.exchanges[0].response !== null);
  }
  {
    const { sm, engine, bf } = setup();
    const llm = new LlmController(engine, sm, Faction.FRIENDLY, { fallbackToRules: true, fetchFn: (async () => ok({ text: JSON.stringify({ orders: [{ hero: 1, command: 'hold', place: 'D4', reason: 'r' }] }) })) as typeof fetch }) as any;
    engine.issueCommand = () => {
      throw new Error('bug in issue');
    };
    await llm.decide(bf.elapsedTime);
    const ctl = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY).map((h) => h.controller);
    check('LLM: a throw while applying stops the layer at the first answer, heroes to the rule layer', /error while applying the answer/.test(llm.failure ?? '') && llm.failedRequests === 0 && ctl.every((c) => c === 'rule') && /error while applying/.test(llm.exchanges[0].error ?? ''), `failure ${llm.failure}; controllers ${ctl.join(',')}`);
  }

  // --- 3. A Jev+LLM side whose layers fail (as UIController wires them: neither falls back itself) ---
  const side = () => {
    const w = setup();
    let jevFetch: typeof fetch = refused(401);
    let llmFetch: typeof fetch = refused(401);
    const jev = new JevController(w.engine, w.sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: ((...a: Parameters<typeof fetch>) => jevFetch(...a)) as typeof fetch }) as any;
    const llm = new LlmController(w.engine, w.sm, Faction.FRIENDLY, { fallbackToRules: false, jevAssessment: (i) => jev.assessmentFor(i), fetchFn: ((...a: Parameters<typeof fetch>) => llmFetch(...a)) as typeof fetch }) as any;
    const east = new LlmController(w.engine, w.sm, Faction.ENEMY, { fallbackToRules: true, fetchFn: (() => new Promise(() => {})) as any }) as any;
    w.engine.setControllers([jev, llm, east]);
    const west = () => w.sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY).map((h) => h.controller);
    const eastCtl = () => w.sm.getHeroes().filter((h) => h.faction === Faction.ENEMY).map((h) => h.controller);
    return { ...w, jev, llm, east, west, eastCtl, setJev: (f: typeof fetch) => (jevFetch = f), setLlm: (f: typeof fetch) => (llmFetch = f) };
  };
  {
    const s = side();
    await s.llm.decide(0);
    check('F5 the LLM fails: its tactical layer stops too and the heroes go to the rule layer', !!s.llm.failure && !!s.jev.failure && s.west().every((c) => c === 'rule'), `LLM "${s.llm.failure}" | Jev "${s.jev.failure}" | ${s.west().join(',')}`);
    check('F5 ... the other side is untouched', s.eastCtl().every((c) => c === 'ai') && !s.east.failure);
    check('F5 ... the LLM says the tactical layer stopped with it', /tactical layer with it/.test(s.llm.failure) && /heroes switched to rule-based control/.test(s.llm.failure));
  }
  {
    const s = side();
    s.setLlm(async () => ok({ text: '{}' }));
    await s.jev.decide(0);
    check('F5 the tactical layer fails: the LLM goes on, heroes stay with the AI', !!s.jev.failure && !s.llm.failure && s.west().every((c) => c === 'ai'), `Jev "${s.jev.failure}" | ${s.west().join(',')}`);
    s.setLlm(refused(401));
    await s.llm.decide(15);
    check('F5 ... then the LLM fails too: heroes go to the rule layer', !!s.llm.failure && s.west().every((c) => c === 'rule'), `LLM "${s.llm.failure}" | ${s.west().join(',')}`);
  }
  {
    const s = side();
    let release: (r: Response) => void = () => {};
    s.setJev((() => new Promise<Response>((r) => (release = r))) as typeof fetch);
    s.engine.issueCommand(s.hero, { type: 'move', target: { x: 120, y: 75 } }, 'llm');
    const pj = s.jev.decide(0);
    await flush();
    await s.llm.decide(0); // 401
    release(ok({ answers: { hero1: { choice: 'step_north', confidence: 0.9 } } }));
    await pj;
    check('F5 a Jev request open when the LLM fails: it is dropped, not applied', s.jev.decisions.length === 0 && !s.jev.isWaiting() && s.hero.commandSource === 'llm' && s.hero.controller === 'rule', `decisions ${s.jev.decisions.length}, source ${s.hero.commandSource}`);
  }
  {
    // The LLM alone (no tactical layer) keeps its own fallbackToRules
    const w = setup();
    const llm = new LlmController(w.engine, w.sm, Faction.FRIENDLY, { fallbackToRules: false, fetchFn: refused(401) }) as any;
    w.engine.setControllers([llm]);
    await llm.decide(0);
    const ctl = w.sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY).map((h) => h.controller);
    check('an LLM alone with fallbackToRules false keeps its heroes (as before)', ctl.every((c) => c === 'ai') && /strategic layer stopped$/.test(llm.failure.split('. ')[0]), `${llm.failure}`);
  }

  // --- 4. continue_around keeps all of the LLM's via points (detourcap.ts) ---
  {
    let fs = 3;
    const rnd = () => {
      fs = (fs * 1103515245 + 12345) >>> 0;
      return fs / 2 ** 32;
    };
    seed(5);
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective: 'elimination', warriorCount: 300, friendlyAI: 'jev+llm', enemyAI: 'llm' });
    engine.restart();
    const bf = sm.getBattlefield();
    const hero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)! as IHero;
    const enemies = bf.units.filter((u) => u.faction === Faction.ENEMY && u.unitType !== UnitType.HERO);
    const others = bf.units.filter((u) => u !== hero && !enemies.includes(u));
    let offered = 0, dropped = 0, tooMany = 0, outOfOrder = 0, reused = 0, reusedWrong = 0, renewed = 0;
    for (let t = 0; t < 400; t++) {
      const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
      for (const u of others) u.position = { x: 2.5, y: 2.5 + (Number(u.id.replace(/\D/g, '')) % 140) };
      hero.position = nearestReachableTile(sm, { x: 10 + rnd() * 30, y: 10 + rnd() * 130 });
      const blocks = 2 + Math.floor(rnd() * 4);
      const centres = Array.from({ length: blocks }, () => ({ x: 40 + rnd() * 70, y: 15 + rnd() * 120 }));
      enemies.forEach((u, i) => {
        const c = centres[i % blocks];
        const k = Math.floor(i / blocks);
        u.position = { x: c.x + (k % 8), y: c.y + Math.floor(k / 8) };
      });
      bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
      const target = { x: 130 + Math.floor(rnd() * 10), y: Math.floor(15 + rnd() * 120) };
      const via = [0, 1, 2].map((i) => ({ x: Math.floor(hero.position.x + ((target.x - hero.position.x) * (i + 1)) / 4), y: Math.floor(15 + rnd() * 120) }));
      hero.command = null;
      hero.lastLlmCommand = null;
      hero.viaReached = [];
      engine.issueCommand(hero, { type: 'move', target, via }, 'llm');
      const order = hero.lastLlmCommand as any;
      const costs = threatCosts(sm, Faction.FRIENDLY);
      const det = detourFor(sm, hero, costs);
      if (!det) continue;
      offered++;
      const dv = det.command.via ?? [];
      if (dv.length > MAX_VIA) tooMany++;
      const tail = dv.slice(dv.length - order.via.length);
      if (order.via.some((p: P) => !dv.some((q) => q.x === p.x && q.y === p.y))) dropped++;
      else if (tail.some((q, i) => q.x !== order.via[i].x || q.y !== order.via[i].y)) outOfOrder++;
      // Jev takes it: offered again, it is the same order (no new one every request)
      engine.issueCommand(hero, det.command, 'jev');
      const again = detourFor(sm, hero, costs);
      if (again) {
        if (again.command === hero.command) reused++;
        else reusedWrong++;
      }
      // The LLM changes its route (same target, other via points): the way around is worked out anew
      const via2 = [{ x: via[0].x, y: Math.min(140, via[0].y + 9) }, via[1]];
      engine.issueCommand(hero, { type: 'move', target, via: via2 }, 'llm');
      engine.issueCommand(hero, det.command, 'jev');
      const third = detourFor(sm, hero, costs);
      if (third && third.command !== hero.command) {
        const v3 = third.command.via ?? [];
        const llmVia = (hero.lastLlmCommand as any).via as P[];
        if (llmVia.every((p) => v3.some((q) => q.x === p.x && q.y === p.y))) renewed++;
      } else if (third) reusedWrong++;
    }
    check('detour: offered in the random trials', offered > 30, `${offered} of 400`);
    check('detour: no LLM via point dropped, none out of order, never more than MAX_VIA', dropped === 0 && outOfOrder === 0 && tooMany === 0, `dropped ${dropped}, out of order ${outOfOrder}, too many ${tooMany} of ${offered}`);
    check('detour: the way around the hero walks is offered again unchanged while the LLM\'s route is the same', reused > 0 && reusedWrong === 0, `reused ${reused}, wrongly reused ${reusedWrong}`);
    check('detour: after the LLM changes its route (same target), a new way around with its via points', renewed > 0, `renewed ${renewed}`);
  }

  // --- 5. D48 with a regroupOne whose group is gone: the hero stands as for the LLM's order (regroupone.ts) ---
  for (const llmOrder of [{ type: 'attack' }, { type: 'retreat' }, { type: 'move', target: { x: 120, y: 75 } }] as any[]) {
    const res: Record<string, { stand: unknown; task: unknown }> = {};
    for (const jevOrder of [{ type: 'continueLlm' }, { type: 'regroupOne', at: { x: 5, y: 5 } }] as any[]) {
      const { sm, engine, bf, hero, enemies } = setup();
      const was = new Map(bf.units.map((u) => [u.id, { ...u.position }]));
      enemies.slice(0, 6).forEach((u, i) => (u.position = { x: 70.5, y: 73.5 + i }));
      bf.units.forEach((u) => sm.syncPosition(u, was.get(u.id)!.x, was.get(u.id)!.y));
      engine.issueCommand(hero, llmOrder, 'llm');
      engine.issueCommand(hero, jevOrder, 'jev');
      for (let i = 0; i < 3; i++) {
        engine.step();
      }
      res[jevOrder.type] = { stand: hero.standPoint, task: hero.taskPoint };
    }
    check(`D48 LLM ${llmOrder.type}: regroupOne with no group stands like continueLlm`, (res.continueLlm.stand === null) === (res.regroupOne.stand === null) && JSON.stringify(res.continueLlm.task) === JSON.stringify(res.regroupOne.task), JSON.stringify(res));
  }

  // --- 6. The stray cache across a restart (determinism.ts) ---
  {
    const run = (s: number, first?: number) => {
      seed(first ?? s);
      const sm = new StateManager();
      const engine = new SimulationEngine(sm, stub, stub) as any;
      engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective: 'elimination', warriorCount: 200, friendlyAI: 'llm', enemyAI: 'llm' });
      engine.restart();
      const heroOf = () => sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY && h.heroIndex === 1)!;
      if (first !== undefined) {
        engine.issueCommand(heroOf(), { type: 'regroup' }, 'llm');
        engine.step(); // caches the strays at elapsed 0
        seed(s);
        engine.restart();
      }
      engine.issueCommand(heroOf(), { type: 'regroup' }, 'llm');
      engine.step();
      return JSON.stringify(heroOf().taskPoint);
    };
    const fresh = run(4);
    const restarted = run(4, 3);
    check('regroup right after a restart uses the new match\'s strays (stray cache cleared)', fresh === restarted, `${restarted} vs fresh ${fresh}`);
  }

  // --- 7. The request log names a choice that was not applied ---
  {
    const { sm, engine, bf, hero } = setup();
    const west = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    const second = west.find((h) => h !== hero)!;
    engine.issueCommand(hero, { type: 'move', target: { x: 120, y: 75 } }, 'llm');
    engine.issueCommand(second, { type: 'move', target: { x: 20, y: 140 } }, 'llm');
    const { jev, release } = heldJev(engine, sm);
    const p = jev.decide(bf.elapsedTime);
    await flush();
    bf.elapsedTime += 2;
    engine.issueCommand(hero, { type: 'hold', at: { x: 60, y: 75 } }, 'llm');
    const answers: Record<string, unknown> = { hero1: { choice: 'step_north', confidence: 0.9 } };
    answers[`hero${second.heroIndex}`] = { choice: 'hold', confidence: 0.2 };
    release({ answers });
    await p;
    const log = new AiRequestLog('west', { querySelector: () => ({}) } as any) as any;
    const source = { side: 'west', layer: 'jev', controller: jev };
    const html: string = log.summaryHtml(source, jev.exchanges[0]);
    check('request log: a stale choice says not applied (stale)', /H1 step north 90% not applied \(stale/.test(html), html.replace(/<[^>]+>/g, ''));
    check('request log: a choice below the threshold says not applied (below 40%)', new RegExp(`H${second.heroIndex} hold 20% not applied \\(below 40%\\)`).test(html));
    const details: string = log.jevDetails(jev, jev.exchanges[0]);
    check('request log: the details say it too', /not applied \(stale/.test(details) && /not applied \(below 40%\)/.test(details));
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
