// AI layers against bad, missing and slow answers (fake fetch, no real AI calls).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { LlmController } from '../../src/ai/LlmController';
import { JevController } from '../../src/ai/JevController';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction } from '../../src/types/types';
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

function setup(timing: 'realtime' | 'paused' = 'realtime') {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, enemyAI: 'llm', friendlyAI: 'jev', objective: 'control', aiTiming: timing });
  engine.stop = () => {}; engine.start = () => {};
  engine.restart();
  return { sm, engine };
}
const ok = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body } as unknown as Response);
const llmReply = (obj: unknown) => ok({ text: typeof obj === 'string' ? obj : JSON.stringify(obj) });
async function step(engine: any, sm: StateManager, seconds: number) {
  for (let t = 0; t < seconds; t += SIM_STEP) {
    if (!engine.isWaitingForAI()) { engine.step(); }
    if (Math.round(t * STEPS_PER_SECOND) % 30 === 0) await flush();
  }
  await flush();
}

async function llmCase(name: string, reply: () => Promise<Response>, expect: (llm: LlmController) => [boolean, string]) {
  const { sm, engine } = setup();
  const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (async () => reply()) as typeof fetch });
  engine.setControllers([llm]);
  let threw = '';
  try { await step(engine, sm, 0.2); } catch (e) { threw = String(e); }
  const [good, info] = expect(llm);
  check(`LLM: ${name}`, !threw && good, threw || info);
}

async function main() {
  const heroes = (llm: LlmController) => (llm as any).myHeroes().length;
  await llmCase('reply is not JSON', async () => llmReply('Sorry, I cannot help with that.'), (l) => [l.failure === null && l.decisions[0]?.rejected[0] === 'reply was not valid JSON', `failure=${l.failure} rejected=${l.decisions[0]?.rejected}`]);
  await llmCase('orders is not a list', async () => llmReply({ stance: 'defensive', plan: 'x', orders: { hero: 1 } }), (l) => [l.failure === null && l.decisions[0].rejected.includes('no "orders" list'), `${l.decisions[0]?.rejected}`]);
  await llmCase('null and junk entries in orders', async () => llmReply({ stance: 'aggressive', plan: 'x', orders: [null, 7, 'move', { hero: 1, command: 'hold' }] }), (l) => [l.failure === null && l.decisions[0]?.orders.length === 1, `failure=${l.failure} orders=${l.decisions[0]?.orders} rejected=${l.decisions[0]?.rejected}`]);
  await llmCase('bad places, dead targets, unknown commands', async () => llmReply({ stance: 'regroup', plan: 'x', orders: [{ hero: 1, command: 'move', place: 'Z99' }, { hero: 2, command: 'attack_hero', target_hero: 9 }, { hero: 3, command: 'fly' }, { hero: '2', command: 'move', place: 'f4-nw' }, { hero: 3, command: 'move', place: 'a' }] }), (l) => [l.failure === null && l.decisions[0].orders.length === 2 && l.decisions[0].rejected.length === 3, `orders=${l.decisions[0]?.orders} rejected=${l.decisions[0]?.rejected}`]);
  // Since pass 4 (2026-10-09) a failure that may pass is asked again at the next report; three
  // in a row stop the layer (tests/smoke/ai2.ts). One failure: counted, the layer goes on.
  await llmCase('HTTP 500: counted, asked again at the next report', async () => ({ ok: false, status: 500, headers: new Headers(), json: async () => ({}) } as unknown as Response), (l) => [l.failure === null && l.failedRequests === 1 && heroes(l) === 3, `failure=${l.failure} failed=${l.failedRequests}`]);
  await llmCase('network error: counted, asked again', async () => { throw new TypeError('Failed to fetch'); }, (l) => [l.failure === null && l.failedRequests === 1, `failure=${l.failure} failed=${l.failedRequests}`]);
  await llmCase('200 with a non-JSON body: counted, asked again', async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError('Unexpected token <'); } } as unknown as Response), (l) => [l.failure === null && l.failedRequests === 1, `failure=${l.failure} failed=${l.failedRequests}`]);
  await llmCase('1 MB reply with the JSON at the end', async () => llmReply('x'.repeat(1_000_000) + JSON.stringify({ stance: 'defensive', plan: 'p', orders: [{ hero: 1, command: 'hold' }] })), (l) => [l.failure === null && l.decisions[0]?.orders.length === 1, `orders=${l.decisions[0]?.orders}`]);

  // An answer that never comes: real time keeps running and counts skipped requests; paused
  // mode must not freeze the battle forever.
  {
    const { sm, engine } = setup('realtime');
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (() => new Promise<Response>(() => {})) as typeof fetch });
    engine.setControllers([llm]);
    await step(engine, sm, 45);
    check('LLM: no answer in real time keeps the battle running', sm.getBattlefield().elapsedTime > 44, `t=${sm.getBattlefield().elapsedTime.toFixed(1)} skipped=${llm.skippedRequests} failure=${llm.failure}`);
  }
  {
    const { sm, engine } = setup('paused');
    const llm = new LlmController(engine, sm, Faction.ENEMY, { timeoutMs: 3000, fetchFn: ((_u: string, init?: RequestInit) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as typeof fetch });
    engine.setControllers([llm]);
    const wall = Date.now();
    // wait (in real time) for a timeout, up to 3 minutes
    while (Date.now() - wall < 180_000 && engine.isWaitingForAI() === false) await step(engine, sm, 0.1);
    const t0 = sm.getBattlefield().elapsedTime;
    let waitedMs = 0;
    while (engine.isWaitingForAI() && waitedMs < 180_000) { await new Promise((r) => setTimeout(r, 1000)); waitedMs += 1000; }
    await step(engine, sm, 1);
    check('LLM: no answer in paused mode ends with a timeout instead of freezing', !engine.isWaitingForAI() && sm.getBattlefield().elapsedTime > t0, `waited ${waitedMs / 1000} s, still waiting=${engine.isWaitingForAI()}, failure=${llm.failure}`);
  }

  // Restart while a request is open: the late answer must not touch the new match
  {
    const { sm, engine } = setup();
    let release: (r: Response) => void = () => {};
    const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: (() => new Promise<Response>((r) => (release = r))) as typeof fetch });
    engine.setControllers([llm]);
    await step(engine, sm, 0.2);
    engine.restart();
    const fresh = sm.getHeroes().filter((h) => h.faction === Faction.ENEMY).map((h) => h.command);
    release(llmReply({ stance: 'aggressive', plan: 'x', orders: [{ hero: 1, command: 'retreat' }] }));
    await flush(); await flush();
    const after = sm.getHeroes().filter((h) => h.faction === Faction.ENEMY).map((h) => h.command);
    check('LLM: an answer arriving after a restart does not change the new match', JSON.stringify(fresh) === JSON.stringify(after), `before=${JSON.stringify(fresh)} after=${JSON.stringify(after)}`);
  }

  // Jev
  async function jevCase(name: string, reply: (body: any) => Promise<Response>, expect: (j: JevController) => [boolean, string]) {
    const { sm, engine } = setup();
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: (async (_u: string, init: RequestInit) => reply(JSON.parse(init.body as string))) as typeof fetch });
    engine.setControllers([jev]);
    let threw = '';
    try { await step(engine, sm, 0.2); } catch (e) { threw = String(e); }
    const [good, info] = expect(jev);
    check(`Jev: ${name}`, !threw && good, threw || info);
  }
  await jevCase('no answers field', async () => ok({}), (j) => [j.failure === null && j.decisions.length === 0, `failure=${j.failure}`]);
  await jevCase('unknown choices, NaN and string confidence', async (b) => ok({ answers: Object.fromEntries(Object.keys(b.questions).filter((k) => /^hero\d$/.test(k)).map((k, i) => [k, i === 0 ? { choice: 'teleport', confidence: 0.9 } : i === 1 ? { choice: 'hold', confidence: NaN } : { choice: 'hold', confidence: '0.8' }])) }), (j) => [j.failure === null && j.decisions.length === 2, `decisions=${JSON.stringify(j.decisions.map((d) => [d.choice, d.confidence, d.applied]))}`]);
  await jevCase('HTTP 401 stops the layer', async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({}) } as unknown as Response), (j) => [j.failure !== null, `failure=${j.failure}`]);

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
