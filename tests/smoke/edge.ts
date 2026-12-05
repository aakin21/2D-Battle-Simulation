// Edge cases of the second robustness pass (2026-10-08): the frame loop (a frame that starts
// before start(), an exception in a simulation step, a drawing error), hero orders to
// impossible places, odd configurations, many restarts in a row, and Jev answers with values
// of the wrong type. No real AI calls. Usage: node out/edge.js
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { LlmController } from '../../src/ai/LlmController';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import {
  BATTLE_CONFIG, DEFAULT_CONFIG, Faction, GRID_SIZE, IHero, SimConfig, TerrainType,
} from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

let frames = 0;
(globalThis as any).requestAnimationFrame = () => ++frames;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
const flush = () => new Promise((r) => setTimeout(r, 0));
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const quiet = <T>(fn: () => T): T => {
  const e = console.error;
  console.error = () => {};
  try { return fn(); } finally { console.error = e; }
};

function battle(config: Partial<SimConfig> = {}, renderer: any = stub) {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, renderer, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, ...config });
  engine.restart();
  return { sm, engine };
}
const finite = (sm: StateManager) =>
  sm.getBattlefield().units.every((u) => Number.isFinite(u.position.x) && Number.isFinite(u.position.y) && Number.isFinite(u.hp));
const onMap = (sm: StateManager) =>
  sm.getBattlefield().units.every((u) => u.position.x >= 0 && u.position.y >= 0 && u.position.x < GRID_SIZE && u.position.y < GRID_SIZE);

async function main() {
  // --- Frame loop ---
  {
    const { sm, engine } = battle();
    engine.lastTime = 1000;
    engine.loop(995); // the frame began 5 ms before start() ran
    check('loop: a frame timestamp before start() does not run time backwards', sm.getBattlefield().elapsedTime >= 0, `elapsed ${sm.getBattlefield().elapsedTime}`);
  }
  {
    const { sm, engine } = battle();
    let reported: string | null = null;
    engine.setOnError((m: string) => (reported = m));
    engine.loop(16);
    const update = engine.update;
    engine.update = () => { throw new Error('boom in update'); };
    const before = frames;
    let threw = false;
    try { quiet(() => engine.loop(32)); } catch { threw = true; }
    check('loop: an exception in a step does not escape the frame loop', !threw);
    check('loop: the next frame is still requested (drawing goes on)', frames > before, `rAF calls ${before} → ${frames}`);
    check('loop: the run stops and the error is reported', engine.isPaused() && reported === 'boom in update' && engine.getError() === 'boom in update', `paused=${engine.isPaused()} reported=${reported}`);
    engine.update = update;
    engine.resume();
    engine.togglePause();
    check('loop: a stopped run cannot be resumed or unpaused', engine.isPaused());
    const t = sm.getBattlefield().elapsedTime;
    engine.loop(48);
    check('loop: a stopped run does not advance', sm.getBattlefield().elapsedTime === t);
    engine.restart();
    engine.loop(64); engine.loop(80);
    check('loop: restart clears the error and runs again', engine.getError() === null && !engine.isPaused() && sm.getBattlefield().elapsedTime > 0, `error=${engine.getError()} t=${sm.getBattlefield().elapsedTime}`);
  }
  {
    const badRenderer: any = new Proxy({}, { get: (_t, k) => (k === 'render' ? () => { throw new Error('canvas lost'); } : k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
    const { sm, engine } = battle({}, badRenderer);
    let threw = false;
    const errors: unknown[] = [];
    const e = console.error;
    console.error = (...a: unknown[]) => errors.push(a);
    try { for (let i = 1; i <= 30; i++) engine.loop(i * 16); } catch { threw = true; }
    console.error = e;
    check('loop: a drawing error does not stop the simulation', !threw && sm.getBattlefield().elapsedTime > 0.3 && engine.getError() === null, `t=${sm.getBattlefield().elapsedTime.toFixed(2)}`);
    check('loop: a repeated drawing error is logged once', errors.length === 1, `${errors.length} console errors`);
  }

  // --- Orders to impossible places (every source goes through issueCommand) ---
  {
    const targets: Array<[string, any]> = [
      ['NaN', { x: NaN, y: NaN }], ['Infinity', { x: Infinity, y: -Infinity }], ['far off the map', { x: -500, y: 9000 }],
      ['inside a mountain', null], ['exactly on the edge', { x: 150, y: 150 }],
    ];
    for (const [name, target] of targets) {
      const { sm, engine } = battle({ objective: 'elimination' });
      const bf = sm.getBattlefield();
      let to = target;
      if (!to) {
        outer: for (let y = 0; y < GRID_SIZE; y++) for (let x = 0; x < GRID_SIZE; x++) if (bf.grid[y][x] === TerrainType.MOUNTAIN) { to = { x: x + 0.5, y: y + 0.5 }; break outer; }
      }
      let err = '';
      try {
        for (const h of sm.getHeroes()) engine.issueCommand(h, { type: 'move', target: to }, 'user');
        for (const h of sm.getHeroes()) engine.issueCommand(h, { type: 'hold', at: to }, 'llm');
        for (let t = 0; t < 30; t += SIM_STEP) { engine.step(); }
      } catch (e: any) { err = e?.stack?.split('\n').slice(0, 2).join(' | ') ?? String(e); }
      const heroes = sm.getHeroes() as IHero[];
      const badTask = heroes.filter((h) => h.taskPoint && (!Number.isFinite(h.taskPoint.x) || !Number.isFinite(h.taskPoint.y)));
      check(`orders: move/hold to ${name} keeps units finite and on the map, no NaN task point`, !err && finite(sm) && onMap(sm) && badTask.length === 0, err || `heroes with a non-finite task point: ${badTask.length}`);
    }
    // Orders to dead heroes and attack orders for heroes that do not exist
    const { sm, engine } = battle();
    const bf = sm.getBattlefield();
    const hero = sm.getHeroes()[0];
    let err = '';
    try {
      engine.issueCommand(hero, { type: 'attackHero', heroIndex: 99 }, 'llm');
      engine.issueCommand(hero, { type: 'attackHero', heroIndex: NaN }, 'jev');
      engine.issueCommand(hero, { type: 'attackBase' }, 'llm'); // elimination mode: no base
      engine.issueCommand(hero, { type: 'continueLlm' }, 'jev');
      hero.hp = 0;
      for (let t = 0; t < 2; t += SIM_STEP) { engine.step(); }
      engine.issueCommand(hero, { type: 'move', target: { x: 75, y: 75 } }, 'user'); // removed hero
      for (let t = 0; t < 2; t += SIM_STEP) { engine.step(); }
    } catch (e: any) { err = String(e); }
    check('orders: unknown enemy hero, missing base, dead hero', !err && finite(sm), err);
  }

  // --- Odd configurations (only code can set these; the menu's controls are bounded) ---
  const odd: Array<[string, Partial<SimConfig>]> = [
    ['soldiers NaN', { warriorCount: NaN }], ['soldiers -5', { warriorCount: -5 }], ['soldiers 1e9', { warriorCount: 1e9 }],
    ['0 heroes per side', { heroesPerSide: 0 }], ['NaN heroes per side', { heroesPerSide: NaN }], ['12 heroes per side', { heroesPerSide: 12 }],
    ['unknown objective', { objective: 'king-of-the-hill' as any }], ['unknown terrain density', { terrainDensity: 'swampy' as any, presetGrid: undefined }],
    ['unknown AI timing', { aiTiming: 'later' as any }],
  ];
  for (const [name, cfg] of odd) {
    let err = '';
    let ended: any = null;
    const t0 = Date.now();
    let sm: StateManager | null = null;
    try {
      const b = battle(cfg);
      sm = b.sm;
      b.engine.setOnMatchEnd((r: any) => (ended = r));
      const bf = b.sm.getBattlefield();
      for (let t = 0; t < 505 && !ended && Date.now() - t0 < 60_000; t += SIM_STEP) b.engine.step();
    } catch (e: any) { err = e?.stack?.split('\n').slice(0, 2).join(' | ') ?? String(e); }
    check(`config: ${name} — no exception, units finite`, !err && !!sm && finite(sm), err || `units ${sm?.getBattlefield().units.length}, ${ended ? `${ended.reason} @${ended.time.toFixed(0)}s` : 'not ended'} in ${Date.now() - t0} ms`);
  }
  {
    let err = '';
    try {
      const sm = new StateManager();
      const engine = new SimulationEngine(sm, stub, stub) as any;
      engine.applyConfig({ ...DEFAULT_CONFIG, waveMultiplier: NaN, warriorCount: -1 });
      engine.restart();
      for (let t = 0; t < 100; t += SIM_STEP) engine.step();
      if (!finite(sm)) err = 'non-finite units';
    } catch (e: any) { err = String(e); }
    check('config: classic with NaN waves and -1 warriors', !err, err);
  }

  // --- Many restarts in a row (holding R used to do this) ---
  {
    const { sm, engine } = battle();
    const counts = new Set<number>();
    const heroCounts = new Set<number>();
    const t0 = Date.now();
    for (let i = 0; i < 100; i++) {
      engine.restart();
      counts.add(sm.getBattlefield().units.length);
      heroCounts.add(sm.getHeroes().length);
      engine.step();
    }
    check('restart x100: same armies every time, nothing left over', counts.size === 1 && heroCounts.size === 1, `unit counts ${[...counts]}, hero counts ${[...heroCounts]}, ${Date.now() - t0} ms`);
  }

  // --- Jev answers with values of the wrong type ---
  {
    const { sm, engine } = battle({ friendlyAI: 'jev', objective: 'control' });
    const evil = '<img src=x onerror=alert(1)>';
    const jev = new JevController(engine, sm, Faction.FRIENDLY, {
      fetchFn: (async (_u: string, init: RequestInit) => {
        const q = JSON.parse(init.body as string).questions;
        const answers: Record<string, unknown> = {};
        for (const k of Object.keys(q)) {
          if (/^hero\d$/.test(k)) answers[k] = { choice: 'hold', confidence: k === 'hero1' ? '0.95' : k === 'hero2' ? Infinity : 0.9 };
          else if (k.endsWith('_threat')) answers[k] = { score: evil };
          else answers[k] = { noul: 'yes' };
        }
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ answers }) } as unknown as Response;
      }) as typeof fetch,
    });
    engine.setControllers([jev]);
    engine.step();
    await flush(); await flush();
    const d = jev.decisions;
    const byHero = (i: number) => d.find((x) => x.heroIndex === i);
    check('Jev: a threat that is not a number is dropped', d.length > 0 && d.every((x) => x.threat === undefined && x.surrounded === undefined), JSON.stringify(d.map((x) => x.threat)));
    check('Jev: a confidence given as text or Infinity is not applied', byHero(1)?.applied === false && byHero(2)?.applied === false && byHero(3)?.applied === true, JSON.stringify(d.map((x) => [x.heroIndex, x.confidence, x.applied])));
  }

  // --- Why an AI layer stopped, as shown in the AI panel (pass 3) ---
  {
    const html = (status: number) => (async () => ({ ok: false, status, headers: new Headers(), json: async () => { throw new SyntaxError('Unexpected token <'); } }) as unknown as Response) as typeof fetch;
    const jsonError = (status: number, error: string) => (async () => ({ ok: false, status, headers: new Headers(), json: async () => ({ error }) }) as unknown as Response) as typeof fetch;
    // Failures that may pass are asked again (pass 4): three in a row stop the layer
    const cases: Array<[string, 'llm' | 'jev', typeof fetch, RegExp]> = [
      ['LLM: a dead tunnel address (Cloudflare 530 page)', 'llm', html(530), /^HTTP 530 \(3 failed requests in a row\); .*Is the dev server running/],
      ['LLM: the server\'s own error text (500 with { error })', 'llm', jsonError(500, 'LLM error: error_during_execution'), /^HTTP 500: LLM error: error_during_execution \(3 failed/],
      ['LLM: a very long server error is cut to 200 characters', 'llm', jsonError(500, 'x'.repeat(5000)), /^HTTP 500: x{200} \(3 failed/],
      ['Jev: proxy cannot reach TypeSafe (502)', 'jev', html(502), /^HTTP 502 after 3 tries \(3 failed requests in a row\); .*Is the dev server running/],
      ['Jev: TypeSafe refuses the key (401)', 'jev', jsonError(401, 'invalid key'), /^HTTP 401: invalid key; .*TYPESAFE_API_KEY/],
    ];
    for (const [name, layer, fetchFn, expected] of cases) {
      const { sm, engine } = battle({ friendlyAI: layer === 'jev' ? 'jev' : 'none', enemyAI: layer === 'llm' ? 'llm' : 'none' });
      const warn = console.warn; console.warn = () => {};
      const c = layer === 'llm' ? new LlmController(engine, sm, Faction.ENEMY, { fetchFn }) : new JevController(engine, sm, Faction.FRIENDLY, { fetchFn });
      engine.setControllers([c]);
      for (let i = 0; i < 3 && !c.failure; i++) {
        sm.getBattlefield().elapsedTime = i * (layer === 'llm' ? 20 : 4);
        engine.step();
        await new Promise((r) => setTimeout(r, layer === 'jev' ? 1800 : 0)); // Jev retries within a request
        await flush(); await flush(); await flush();
      }
      console.warn = warn;
      check(`failure text: ${name}`, !!c.failure && expected.test(c.failure), String(c.failure).slice(0, 160));
    }
  }

  // --- D15: the LLM's order is remembered even when Jev already gave the same one (pass 4) ---
  {
    const { sm, engine } = battle({ enemyAI: 'jev+llm', objective: 'control' });
    const hero = sm.getHeroes().find((h) => h.faction === Faction.ENEMY)!;
    const a = sm.getBattlefield().objective.points[0].position;
    engine.issueCommand(hero, { type: 'move', target: a }, 'jev');
    engine.issueCommand(hero, { type: 'move', target: a }, 'llm');
    check('D15: an LLM order equal to the hero\'s Jev order is still remembered as the commander\'s', hero.lastLlmCommand?.type === 'move' && hero.commandSource === 'jev', `lastLlm=${JSON.stringify(hero.lastLlmCommand)} source=${hero.commandSource}`);
    const t0 = hero.lastLlmTime;
    sm.getBattlefield().elapsedTime += 20;
    engine.issueCommand(hero, { type: 'move', target: a }, 'llm');
    check('D15: the LLM restating the same order does not reset its age', hero.lastLlmTime === t0, `${t0} → ${hero.lastLlmTime}`);
  }

  // --- Request log records (pass 4) ---
  {
    const { sm, engine } = battle({ enemyAI: 'jev+llm', friendlyAI: 'jev', objective: 'control' });
    let release: (r: Response) => void = () => {};
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (() => new Promise<Response>((r) => (release = r))) as typeof fetch });
    const jevFail = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch });
    const warn = console.warn; console.warn = () => {};
    engine.setControllers([llm, jevFail]);
    engine.step();
    await flush();
    const waiting = llm.exchanges[0];
    check('log: an open LLM request is recorded as waiting with its report', llm.exchanges.length === 1 && waiting.latencyMs === null && typeof (waiting.request as any).prompt === 'object' && !('system' in waiting.request), JSON.stringify(Object.keys(waiting?.request ?? {})));
    release({ ok: true, status: 200, headers: new Headers(), json: async () => ({ text: '{"stance":"defensive","plan":"p","orders":[]}', model: 'haiku' }) } as unknown as Response);
    await new Promise((r) => setTimeout(r, 1800)); // Jev retries a lost connection twice first
    await flush(); await flush();
    check('log: the answer fills the same record', waiting.latencyMs !== null && (waiting.response as any)?.model === 'haiku' && waiting.error === null);
    check('log: a failed Jev request is recorded with its error', jevFail.exchanges.length === 1 && jevFail.exchanges[0].error === 'TypeError: Failed to fetch' && jevFail.exchanges[0].response === null, JSON.stringify(jevFail.exchanges[0]?.error));
    console.warn = warn;
    // A reply whose text is not a string: rejected as not JSON, the layer goes on
    const odd = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ text: 42 }) }) as unknown as Response) as typeof fetch });
    engine.setControllers([odd]);
    sm.getBattlefield().elapsedTime += 1;
    engine.step();
    await flush(); await flush();
    check('LLM: a reply whose text is not a string is rejected, the layer goes on', odd.failure === null && odd.decisions[0]?.rejected[0] === 'reply was not valid JSON', `failure=${odd.failure} rejected=${odd.decisions[0]?.rejected}`);
    const seqs = [...llm.exchanges, ...jevFail.exchanges, ...odd.exchanges].map((x) => x.seq);
    check('log: every record has its own sequence number', new Set(seqs).size === seqs.length, String(seqs));
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
