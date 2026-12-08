// D60 robustness (2026-10-22): whole matches with the real Jev/Snap and LLM controllers against
// fake services that answer at random and badly: LLM orders with good and broken via places and
// fallbacks, unknown heroes, broken JSON; Jev/Snap choices of every option offered (and unknown
// ones) with any confidence. Checked every simulated second: no engine error, finite task points
// and positions on the map, bounded via lists; per request: size, Snap's question limit, the time
// to build it. The fakes draw from their own generator, never Math.random (the simulation's).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { LlmController } from '../../src/ai/LlmController';
import { JEV_MAX_REQUEST_SIZE } from '../../src/ai/Limits';
import { SNAP_MAX_QUESTIONS } from '../../src/ai/Snap';
import { MAX_VIA, SIM_STEP } from '../../src/engine/Rules';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction, GRID_SIZE, IHero, Objective } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
console.error = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const flush = () => new Promise((r) => setTimeout(r, 0));

// The fakes' own generator
let fs = 1;
const rnd = () => { fs = (fs * 1103515245 + 12345) >>> 0; return fs / 2 ** 32; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const json = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body }) as unknown as Response;

const PLACES = ['A', 'B', 'point A', 'D4', 'D4-NE', 'J10-SE', 'A1-NW', 'E5-C', 'F8', 'Z9', '', 'D44', 'north'];
const VIAS: unknown[] = [undefined, null, [], ['C5'], ['C5', 'D6-N', 'B'], ['C5', 'C6', 'C7', 'C8'], ['Z99'], 'E4', 5, { a: 1 }, [null], [['C5']], ['A', 'A', 'A']];
const FALLBACKS: unknown[] = [undefined, null, { when: 'a stronger group comes', do: 'regroup' }, { when: 'outnumbered', do: 'retreat' }, { when: 'x', do: 'hold' }, { when: 'x', do: 'attack' }, { do: 'hold' }, 'retreat', { when: '', do: 'hold' }, { when: 'y'.repeat(900), do: 'RETREAT' }];
const COMMANDS = ['move', 'move', 'move', 'hold', 'retreat', 'regroup', 'attack', 'lead', 'attack_hero', 'attack_base', 'fly', undefined];

function llmReply(): string {
  if (rnd() < 0.05) return 'not json at all {';
  const orders: unknown[] = [];
  for (let h = 1; h <= 4; h++) {
    if (rnd() < 0.25) continue;
    if (rnd() < 0.03) { orders.push(rnd() < 0.5 ? 'hero 1 move' : null); continue; }
    // Half the orders are clean moves across the map, so armies meet and ways around are offered
    if (rnd() < 0.5) { orders.push({ hero: h, command: 'move', place: pick(['B2', 'B5', 'B8', 'I2', 'I5', 'I8', 'A', 'B']), reason: 'cross' }); continue; }
    orders.push({ hero: h, command: pick(COMMANDS), place: pick(PLACES), via: pick(VIAS), fallback: pick(FALLBACKS), target_hero: pick([1, 2, 3, 9, 'x']), reason: pick(['take A', '', 'z'.repeat(400)]) });
  }
  return JSON.stringify({ situation: 's', change: 'c', stance: pick(['aggressive', 'defensive', 'regroup', 'odd']), plan: 'p', orders });
}

interface Stats { maxBody: number; maxQuestions: number; maxOptions: number; buildMs: number[]; chosen: Map<string, number>; offered: Map<string, number> }

function tacticalFetch(stats: Stats) {
  return (async (_url: string, init: any) => {
    const body = String(init.body);
    stats.maxBody = Math.max(stats.maxBody, body.length);
    const req = JSON.parse(body);
    const qs = req.questions as Record<string, any>;
    stats.maxQuestions = Math.max(stats.maxQuestions, Object.keys(qs).length);
    const answers: Record<string, unknown> = {};
    for (const [k, q] of Object.entries(qs)) {
      if (rnd() < 0.05) continue; // a missing answer
      if (q.type === 'choice') {
        const keys = Object.keys(q.criteria);
        stats.maxOptions = Math.max(stats.maxOptions, keys.length);
        for (const key of keys) stats.offered.set(key.replace(/_\d+$/, '_n'), (stats.offered.get(key.replace(/_\d+$/, '_n')) ?? 0) + 1);
        // Mostly the new options when offered, so they run a lot; sometimes an unknown key
        const fresh = keys.filter((x) => x === 'continue_around' || x === 'regroup_short');
        const choice = rnd() < 0.03 ? 'no_such_option' : fresh.length && rnd() < 0.5 ? pick(fresh) : pick(keys);
        stats.chosen.set(choice.replace(/_\d+$/, '_n'), (stats.chosen.get(choice.replace(/_\d+$/, '_n')) ?? 0) + 1);
        answers[k] = { choice, confidence: pick([0, 0.2, 0.39, 0.4, 0.7, 1, 1.5, -1, NaN, 'high']), probabilities: { [choice]: 0.7 } };
      } else if (q.type === 'noul') answers[k] = { noul: pick([0, 0.5, 1, 'x']) };
      else answers[k] = { score: pick([0, 1, 2, 3, 9]) };
    }
    return json({ model: 'jev-fake', usage: { input_tokens: 6000 }, answers });
  }) as typeof fetch;
}

const llmFetch = (async () => json({ text: llmReply(), model: 'sonnet' })) as typeof fetch;

function heroOk(h: IHero): string | null {
  const inMap = (p: { x: number; y: number }) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x < GRID_SIZE && p.y < GRID_SIZE;
  if (!inMap(h.position)) return `position ${JSON.stringify(h.position)}`;
  if (h.taskPoint && !inMap(h.taskPoint)) return `task point ${JSON.stringify(h.taskPoint)}`;
  if ((h.viaReached?.length ?? 0) > 2 * MAX_VIA) return `viaReached ${h.viaReached!.length}`;
  const c = h.command;
  if (c?.type === 'move' && (c.via?.length ?? 0) > MAX_VIA) return `via ${c.via!.length}`;
  if (!Number.isFinite(h.hp)) return `hp ${h.hp}`;
  return null;
}

async function match(objective: Objective, grid: 'fixed' | 'random', perSide: number, model: 'jev' | 'snap', seconds: number, restartAt = -1) {
  let s = 17 + perSide; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, ...(grid === 'fixed' ? { presetGrid: decodeGrid(FIXED_MAP)! } : {}), objective, warriorCount: perSide, friendlyAI: 'jev+llm', enemyAI: 'jev+llm' });
  engine.restart();
  const stats: Stats = { maxBody: 0, maxQuestions: 0, maxOptions: 0, buildMs: [], chosen: new Map(), offered: new Map() };
  const attach = () => {
    const cs = [Faction.FRIENDLY, Faction.ENEMY].flatMap((f) => {
      const jev = new JevController(engine, sm, f, { fetchFn: tacticalFetch(stats), withCommander: true, fallbackToRules: false, model }) as any;
      // Time to build a request: from decide() to the fetch (the synchronous part)
      const decide = jev.decide.bind(jev);
      jev.decide = (t: number) => { const t0 = performance.now(); const p = decide(t); stats.buildMs.push(performance.now() - t0); return p; };
      const llm = new LlmController(engine, sm, f, { fetchFn: llmFetch, model: 'sonnet', fallbackToRules: false, jevAssessment: (i: number) => jev.assessmentFor(i), tacticalName: model === 'snap' ? 'Snap' : 'Jev' });
      return [jev, llm];
    });
    engine.setControllers(cs);
    return cs;
  };
  let controllers = attach();
  const bf = sm.getBattlefield();
  let problem: string | null = null;
  let steps = 0;
  for (let t = 0; t < seconds && !problem; t += SIM_STEP) {
    if (restartAt > 0 && Math.abs(t - restartAt) < SIM_STEP / 2) { engine.restart(); controllers = attach(); }
    engine.step();
    await flush();
    if (++steps % 60 === 0) {
      if (engine.getError?.()) problem = `engine error: ${engine.getError()}`;
      for (const h of sm.getHeroes()) { if (h.hp <= 0) continue; const why = heroOk(h); if (why) { problem = `t=${bf.elapsedTime.toFixed(1)} hero ${h.heroIndex} ${why}`; break; } }
    }
  }
  controllers.forEach((c: any) => c.dispose?.());
  const ms = stats.buildMs.sort((a, b) => a - b);
  const p95 = ms[Math.floor(ms.length * 0.95)] ?? 0;
  const name = `${objective} ${grid} ${perSide}/side ${model}${restartAt > 0 ? ' restart' : ''}`;
  check(`${name}: ${seconds} s with random and broken answers, no error, heroes valid`, !problem, problem ?? `${stats.buildMs.length} tactical requests`);
  check(`${name}: requests within limits`, stats.maxBody < JEV_MAX_REQUEST_SIZE && (model !== 'snap' || stats.maxQuestions <= SNAP_MAX_QUESTIONS), `largest ${(stats.maxBody / 1024).toFixed(1)} KB, ${stats.maxQuestions} questions, up to ${stats.maxOptions} options`);
  return { name, p95, max: ms[ms.length - 1] ?? 0, stats };
}

async function main() {
  const results = [];
  results.push(await match('control', 'fixed', 300, 'jev', 150));
  results.push(await match('control', 'fixed', 300, 'snap', 150, 60));
  results.push(await match('elimination', 'random', 300, 'jev', 150));
  results.push(await match('base', 'fixed', 300, 'snap', 150));
  const big = await match('control', 'fixed', 1000, 'jev', 90);
  results.push(big);
  for (const r of results) console.log(`      ${r.name}: request built in p95 ${r.p95.toFixed(1)} ms, max ${r.max.toFixed(1)} ms`);
  check('1,000 per side: a tactical request is built in under 25 ms (p95)', big.p95 < 25, `p95 ${big.p95.toFixed(1)} ms, max ${big.max.toFixed(1)} ms`);
  const all = results.reduce((acc, r) => { for (const [k, v] of r.stats.chosen) acc.set(k, (acc.get(k) ?? 0) + v); return acc; }, new Map<string, number>());
  const offered = results.reduce((acc, r) => { for (const [k, v] of r.stats.offered) acc.set(k, (acc.get(k) ?? 0) + v); return acc; }, new Map<string, number>());
  console.log(`      offered: continue_around ${offered.get('continue_around') ?? 0}, regroup_short ${offered.get('regroup_short') ?? 0}; chosen: continue_around ${all.get('continue_around') ?? 0}, regroup_short ${all.get('regroup_short') ?? 0}`);
  check('the new options were offered and run in these matches', (all.get('continue_around') ?? 0) > 0 && (all.get('regroup_short') ?? 0) > 0);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
main();
