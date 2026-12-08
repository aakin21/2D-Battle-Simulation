// Pass 4 (2026-10-09): how the AI layers handle failed requests and what they record from
// answers, with fake fetch only. LLM: a retryable error is asked again at the next report and
// only 3 failures in a row stop the layer; cost and tokens are kept per decision. Jev: retries
// within a request as TypeSafe's own SDKs do (408/429/5xx and lost connections, twice, 0.5 s
// then 1 s, Retry-After), no retry for 401/422, the Jev version and tokens are kept.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { LlmController } from '../../src/ai/LlmController';
import { JevController } from '../../src/ai/JevController';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction, SimConfig } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
const flush = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
console.warn = () => {};

function battle(config: Partial<SimConfig> = {}) {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective: 'control', ...config });
  engine.restart();
  return { sm, engine };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body }) as unknown as Response;
const html = (status: number) =>
  ({ ok: false, status, headers: new Headers(), json: async () => { throw new SyntaxError('Unexpected token <'); } }) as unknown as Response;
// Runs one decision cycle of the layer: a tick at t, then waits for the answer
async function cycle(engine: any, sm: StateManager, t: number, waitMs = 0) {
  sm.getBattlefield().elapsedTime = t;
  engine.step();
  await flush(); await flush();
  if (waitMs) await sleep(waitMs);
  await flush(); await flush();
}
const llmOk = (extra: Record<string, unknown> = {}) => json(200, { text: '{"stance":"defensive","plan":"p","orders":[]}', model: 'sonnet', ...extra });

async function main() {
  // --- LLM: retryable errors ---
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const replies = [json(500, { error: 'API Error: Repeated 529 Overloaded errors', retryable: true }), llmOk({ costUsd: 0.012, inputTokens: 3100, outputTokens: 180, cacheReadTokens: 0, cacheWriteTokens: 2900, apiMs: 1700, modelIds: ['claude-sonnet-5-5'] })];
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => replies.shift() ?? llmOk()) as typeof fetch });
    engine.setControllers([llm]);
    await cycle(engine, sm, 0);
    check('LLM: an overloaded API (retryable) does not stop the layer', llm.failure === null && llm.failedRequests === 1 && /529/.test(llm.lastError ?? ''), `failure=${llm.failure} failed=${llm.failedRequests} last=${llm.lastError}`);
    const heroesStillAi = sm.getHeroes().filter((h) => h.faction === Faction.ENEMY).every((h) => h.controller === 'ai');
    check('LLM: its heroes stay with the AI after a retryable error', heroesStillAi);
    await cycle(engine, sm, 20);
    const d = llm.decisions[llm.decisions.length - 1];
    check('LLM: the next report is answered and clears the last error', llm.decisions.length === 1 && llm.lastError === null, `decisions=${llm.decisions.length} last=${llm.lastError}`);
    check('LLM: cost, tokens, API time and model id are kept with the decision', d?.usage?.costUsd === 0.012 && d.usage.inputTokens === 3100 && d.usage.cacheWriteTokens === 2900 && d.usage.apiMs === 1700 && d.usage.modelIds[0] === 'claude-sonnet-5-5', JSON.stringify(d?.usage));
    await cycle(engine, sm, 40);
    check('LLM: an answer without figures has usage null', llm.decisions[1]?.usage === null, JSON.stringify(llm.decisions[1]?.usage));
  }
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => json(500, { error: 'API Error: Request rejected (429)', retryable: true })) as typeof fetch });
    engine.setControllers([llm]);
    for (const t of [0, 20, 40]) await cycle(engine, sm, t);
    check('LLM: three retryable failures in a row stop the layer, and say so', llm.failure !== null && /3 failed requests in a row/.test(llm.failure) && llm.failedRequests === 3, String(llm.failure));
    check('LLM: after stopping, its heroes go to the rule layer', sm.getHeroes().filter((h) => h.faction === Faction.ENEMY).every((h) => h.controller === 'rule'));
  }
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => json(500, { error: "You've hit your session limit · resets 3:45pm", retryable: false })) as typeof fetch });
    engine.setControllers([llm]);
    await cycle(engine, sm, 0);
    check('LLM: a plan limit (not retryable) stops the layer at once with its text', llm.failure !== null && /session limit/.test(llm.failure) && llm.failedRequests === 0, String(llm.failure));
  }
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    let n = 0;
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => { n++; if (n <= 2) throw new TypeError('Failed to fetch'); return llmOk(); }) as typeof fetch });
    engine.setControllers([llm]);
    for (const t of [0, 20, 40]) await cycle(engine, sm, t);
    check('LLM: two lost connections, then an answer: the layer keeps going', llm.failure === null && llm.failedRequests === 2 && llm.decisions.length === 1, `failure=${llm.failure} failed=${llm.failedRequests} decisions=${llm.decisions.length}`);
  }
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => json(401, { error: 'wrong AI password' }, { 'x-ai-access': 'denied' })) as typeof fetch });
    engine.setControllers([llm]);
    await cycle(engine, sm, 0);
    check('LLM: a refused password is never retried', llm.failure !== null && llm.failedRequests === 0 && /password/.test(llm.failure), String(llm.failure));
  }
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => html(530)) as typeof fetch });
    engine.setControllers([llm]);
    for (const t of [0, 20, 40]) await cycle(engine, sm, t);
    check('LLM: a dead tunnel address (530) is tried 3 times, then stops with the hint', llm.failure !== null && llm.failedRequests === 3 && /Is the dev server running|Cannot reach/.test(llm.failure), String(llm.failure));
  }

  // --- LLM: a report that never reached the LLM is not forgotten (pass 5) ---
  {
    const { sm, engine } = battle({ enemyAI: 'llm' });
    const prompts: any[] = [];
    let n = 0;
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async (_u: string, init: RequestInit) => {
      prompts.push(JSON.parse(JSON.parse(init.body as string).prompt));
      n++;
      return n === 2 ? json(500, { error: 'API Error: Repeated 529 Overloaded errors', retryable: true }) : llmOk();
    }) as typeof fetch });
    engine.setControllers([llm]);
    await cycle(engine, sm, 0); // report 1 answered
    const westHero = sm.getHeroes().find((h) => h.faction === Faction.FRIENDLY)!;
    sm.removeUnit(westHero.id); // an enemy hero dies
    for (const u of sm.getBattlefield().units.filter((x) => x.faction === Faction.ENEMY && x.unitType !== 1).slice(0, 4)) sm.removeUnit(u.id);
    await cycle(engine, sm, 20); // report 2 fails
    await cycle(engine, sm, 40); // report 3 answered
    const killed = (p: any) => p.events_since_last_report.some((e: string) => /enemy hero \d was killed/.test(e));
    check('LLM: an event in a report that failed is sent again in the next one', killed(prompts[1]) && killed(prompts[2]), JSON.stringify(prompts.map((p) => p.events_since_last_report)));
    check('LLM: losses are counted from the last report the LLM saw', prompts[2].armies.your_soldiers_lost_since_last_report === 4, `report 3 says ${prompts[2].armies.your_soldiers_lost_since_last_report} lost (4 since report 1)`);
  }

  // --- LLM: orders as a model may write them (pass 6) ---
  {
    const parse = async (objective: 'control' | 'elimination', orders: unknown[]) => {
      const { sm, engine } = battle({ enemyAI: 'llm', objective });
      const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => llmOk({ text: JSON.stringify({ stance: 'aggressive', plan: 'p', orders }) })) as typeof fetch });
      engine.setControllers([llm]);
      await cycle(engine, sm, 0);
      return llm.decisions[0];
    };
    const ok1 = await parse('control', [
      { hero: '1', command: 'MOVE', place: 'point A' },
      { hero: 2, command: ' Regroup ' },
      { hero: 3, command: 'move', place: 'D4 – NE' },
    ]);
    check('LLM orders: "MOVE" to "point A", " Regroup ", "D4 – NE" are all understood', ok1?.orders.length === 3 && ok1.rejected.length === 0, `orders=${JSON.stringify(ok1?.orders)} rejected=${JSON.stringify(ok1?.rejected)}`);
    const ok2 = await parse('control', [{ hero: 1, command: 'attack_hero', target_hero: ' 2 ' }, { hero: 2, command: 'move', place: 'b' }]);
    check('LLM orders: target_hero " 2 " and place "b" are understood', ok2?.orders.length === 2, `orders=${JSON.stringify(ok2?.orders)} rejected=${JSON.stringify(ok2?.rejected)}`);
    const bad = await parse('elimination', [{ hero: 1, command: 'move', place: 'point A' }, { hero: 2, command: 'move', place: 'D4-NE-X' }, { hero: 3, command: 'charge' }]);
    check('LLM orders: "point A" without points, "D4-NE-X" and an unknown command are refused with reasons', bad?.orders.length === 0 && bad.rejected.length === 3, `rejected=${JSON.stringify(bad?.rejected)}`);
  }

  // --- Jev: the regroup option describes the group the order leads to (pass 6) ---
  {
    const { sm, engine } = battle({ friendlyAI: 'jev', warriorCount: 0 });
    const heroes = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    const hero = heroes[1];
    const add = (n: number, dx: number, dy: number) => {
      for (let i = 0; i < n; i++) sm.addUnit({ id: `s${dx}_${dy}_${i}`, position: { x: hero.position.x + dx + (i % 5) * 0.8, y: hero.position.y + dy + Math.floor(i / 5) * 0.8 }, hp: 110, maxHp: 110, courage: 70, unitType: 0, faction: Faction.FRIENDLY, state: 0, sight: 10, baseSpeed: 2, damage: 20, path: [], target: null, attackCooldown: 0, groupId: '' } as any);
    };
    add(3, 17, 0); // small group, nearer
    add(30, 16, 16); // big group, farther (~23 tiles), out of every hero's sight
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => json(200, {})) as typeof fetch });
    const option = (jev as any).optionsFor(hero).find((o: any) => o.key === 'regroup');
    engine.issueCommand(hero, option.command, 'jev');
    (engine as any).commands.applyAll();
    const goesTo = hero.taskPoint!;
    // the hero walks to the big group's nearest soldier (its corner at +16,+16), not its centre (regroup.ts)
    const big = { x: hero.position.x + 16, y: hero.position.y + 16 };
    check('Jev: the regroup option names the group the hero then walks to (30 soldiers, not the nearer 3)', /group of 30 soldiers/.test(option.what) && Math.hypot(goesTo.x - big.x, goesTo.y - big.y) < 2, `${option.what.slice(0, 100)}… → task point ${JSON.stringify(goesTo)}, hero ${JSON.stringify(hero.position)}`);
  }

  // --- Jev: the local map shows every cell that holds a mountain tile (pass 6) ---
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => json(200, {})) as typeof fetch });
    const grid = sm.getBattlefield().grid;
    let wrong = 0, cells = 0, mountains = 0;
    for (const hero of sm.getHeroes()) {
      // Move the hero next to mountains to make the test meaningful
      outer: for (let y = 20; y < 130; y++) for (let x = 20; x < 130; x++) if (grid[y][x] === 3) { hero.position = { x: x + 4.5, y: y + 3.5 }; break outer; }
      const rows: string[] = (jev as any).localMap(hero).rows;
      const half = 7, hx = Math.floor(hero.position.x / 2), hy = Math.floor(hero.position.y / 2);
      rows.forEach((row, ry) => [...row].forEach((ch, rx) => {
        const cx = hx - half + rx, cy = hy - half + ry;
        if (ch === 'H' || ch === 'e' || ch === 'a' || ch === '#') return;
        const tiles = [grid[cy * 2]?.[cx * 2], grid[cy * 2]?.[cx * 2 + 1], grid[cy * 2 + 1]?.[cx * 2], grid[cy * 2 + 1]?.[cx * 2 + 1]];
        cells++;
        const hasMountain = tiles.includes(3);
        if (hasMountain) mountains++;
        if (hasMountain !== (ch === 'M')) wrong++;
      }));
      break;
    }
    check('Jev local map: "M" exactly where a cell holds a mountain tile', wrong === 0 && mountains > 0, `${cells} cells, ${mountains} with a mountain, ${wrong} wrong`);
  }

  // --- Jev: retries within a request ---
  const jevAnswer = (body: any, extra: Record<string, unknown> = {}) => {
    const answers: Record<string, unknown> = {};
    for (const k of Object.keys(body.questions)) if (/^hero\d$/.test(k)) answers[k] = { choice: 'hold', confidence: 0.9, probabilities: { hold: 0.9, retreat: 0.1 } };
    return json(200, { model: 'jev-1.13.0', usage: { input_tokens: 3400, output_tokens: 0 }, answers, ...extra });
  };
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    const seen: number[] = [];
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async (_u: string, init: RequestInit) => { seen.push(Date.now()); n++; return n === 1 ? json(529, { error: 'overloaded' }) : jevAnswer(JSON.parse(init.body as string)); }) as typeof fetch });
    engine.setControllers([jev]);
    let draws = 0;
    const realRandom = Math.random;
    Math.random = () => { draws++; return realRandom(); };
    await cycle(engine, sm, 0, 900);
    Math.random = realRandom;
    const gap = seen.length > 1 ? seen[1] - seen[0] : -1;
    check('Jev: a 529 is retried within the request and the answer is used', jev.failure === null && jev.failedRequests === 0 && jev.decisions.length === 3 && n === 2, `failure=${jev.failure} decisions=${jev.decisions.length} fetches=${n}`);
    check('Jev: the retry waits 0.375–0.5 s (0.5 s minus up to 25% jitter)', gap >= 370 && gap <= 560, `${gap} ms`);
    check('Jev: the jitter draws nothing from Math.random', draws === 0, `${draws} draws`);
    const d = jev.decisions[0];
    check('Jev: the version that answered, the tokens and the number of tries are kept', d?.model === 'jev-1.13.0' && d.inputTokens === 3400 && d.attempts === 2 && jev.exchanges[0].attempts === 2, JSON.stringify({ model: d?.model, tokens: d?.inputTokens, attempts: d?.attempts }));
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    const seen: number[] = [];
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async (_u: string, init: RequestInit) => { seen.push(Date.now()); return seen.length === 1 ? json(429, { error: 'rate limited' }, { 'retry-after-ms': '1200' }) : jevAnswer(JSON.parse(init.body as string)); }) as typeof fetch });
    engine.setControllers([jev]);
    await cycle(engine, sm, 0, 1500);
    const gap = seen.length > 1 ? seen[1] - seen[0] : -1;
    check('Jev: a 429 with retry-after-ms waits as told', gap >= 1150 && gap <= 1400 && jev.decisions.length === 3, `${gap} ms, decisions ${jev.decisions.length}`);
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { n++; return json(401, { error: 'invalid key' }); }) as typeof fetch });
    engine.setControllers([jev]);
    await cycle(engine, sm, 0, 300);
    check('Jev: a 401 is not retried and stops the layer', n === 1 && jev.failure !== null && /401: invalid key/.test(jev.failure), `fetches=${n} failure=${jev.failure}`);
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { n++; return json(422, { error: 'criteria: expected a map' }); }) as typeof fetch });
    engine.setControllers([jev]);
    await cycle(engine, sm, 0, 300);
    check('Jev: a 422 (malformed request) is not retried and names the field', n === 1 && jev.failure !== null && /422: criteria/.test(jev.failure), `fetches=${n} failure=${jev.failure}`);
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { n++; return json(529, { error: 'overloaded' }); }) as typeof fetch });
    engine.setControllers([jev]);
    await cycle(engine, sm, 0, 1800);
    check('Jev: an overload that lasts: 3 tries in the request, then counted, layer goes on', n === 3 && jev.failure === null && jev.failedRequests === 1 && /after 3 tries/.test(jev.lastError ?? ''), `fetches=${n} failed=${jev.failedRequests} last=${jev.lastError}`);
    await cycle(engine, sm, 4, 1800);
    await cycle(engine, sm, 8, 1800);
    check('Jev: three failed requests in a row stop the layer', jev.failure !== null && jev.failedRequests === 3 && n === 9, `fetches=${n} failure=${jev.failure}`);
    check('Jev: an overload (529) is not mistaken for an unreachable tunnel', !/dev server running|Cannot reach/.test(jev.failure ?? ''), String(jev.failure));
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { n++; throw new TypeError('Failed to fetch'); }) as typeof fetch });
    engine.setControllers([jev]);
    sm.getBattlefield().elapsedTime = 0;
    engine.step();
    await sleep(200); // inside the first backoff
    engine.setControllers([]); // restart: dispose
    await sleep(1800);
    check('Jev: a restart during the backoff stops the retries at once', n === 1, `fetches=${n}`);
  }
  {
    const { sm, engine } = battle({ friendlyAI: 'jev' });
    let n = 0;
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async () => { n++; return json(200, {}); }) as typeof fetch });
    (jev as any).describeHero = () => ({ note: 'x'.repeat(60_000) });
    engine.setControllers([jev]);
    await cycle(engine, sm, 0);
    check('Jev: a request over 100 KB is not sent, the layer says why', n === 0 && jev.failure !== null && /request too large/.test(jev.failure), `fetches=${n} failure=${jev.failure}`);
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
