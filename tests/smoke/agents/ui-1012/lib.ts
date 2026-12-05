// Shared harness for the UI edge-case tests of 2026-10-12: index.html loaded into the fake DOM
// (dom.ts), a battle engine without drawing, real Jev and LLM controllers whose fetch is a fake
// (no request ever leaves the process), and a stepper that lets their answers arrive.
import { doc, allElements, FElement, stats } from './dom';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { StateManager } from '../../../../src/state/StateManager';
import { SimulationEngine } from '../../../../src/engine/SimulationEngine';
import { JevController } from '../../../../src/ai/JevController';
import { LlmController } from '../../../../src/ai/LlmController';
import { BATTLE_CONFIG, Faction, SimConfig, IHero } from '../../../../src/types/types';
import type { AiSides } from '../../../../src/ui/MatchLog';

// The repository these tests are in: the first folder going up from the built test that has the
// app's index.html and package.json
function findRepo(): string {
  for (let d = __dirname; ; d = dirname(d)) {
    if (existsSync(join(d, 'index.html')) && existsSync(join(d, 'package.json'))) return d;
    if (dirname(d) === d) throw new Error(`no repository above ${__dirname}`);
  }
}
export const REPO = findRepo();
export const INDEX_HTML = readFileSync(`${REPO}/index.html`, 'utf8');
doc.load(INDEX_HTML);
export { doc, allElements, FElement, stats };

console.warn = () => {};

let failed = 0;
let passed = 0;
export const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  else passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
export function done(): void {
  console.log(failed ? `${failed} FAILED` : `ALL PASS (${passed})`);
}

export function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });

export function battle(config: Partial<SimConfig> = {}, s = 7) {
  seed(s);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  const cfg: SimConfig = { ...BATTLE_CONFIG, warriorCount: 60, heroesPerSide: 3, objective: 'elimination', friendlyAI: 'jev+llm', enemyAI: 'jev+llm', friendlyModel: 'haiku', enemyModel: 'opus', aiTiming: 'realtime', ...config } as SimConfig;
  engine.applyConfig(cfg);
  engine.restart();
  engine.stop?.();
  return { sm, engine, cfg, bf: sm.getBattlefield() };
}

export const json = (o: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });

// A Jev answer to a request body: per hero the first option (or `pick`), confidence `conf`
export function jevAnswer(body: any, opts: { pick?: (hero: string, keys: string[]) => string; conf?: number | ((hero: string) => number); model?: unknown; extra?: (answers: any) => void } = {}) {
  const answers: Record<string, unknown> = {};
  for (const [k, q] of Object.entries<any>(body.questions ?? {})) {
    if (q.type === 'choice') {
      const keys = Object.keys(q.criteria ?? {});
      const choice = opts.pick ? opts.pick(k, keys) : keys[0];
      const conf = typeof opts.conf === 'function' ? opts.conf(k) : opts.conf ?? 0.8;
      const probabilities = Object.fromEntries(keys.map((c) => [c, c === choice ? conf : (1 - conf) / Math.max(1, keys.length - 1)]));
      answers[k] = { choice, confidence: conf, probabilities };
    } else if (q.type === 'score') answers[k] = { score: 1 };
    else answers[k] = { noul: k.endsWith('_surrounded') ? 0.2 : 0.6 };
  }
  opts.extra?.(answers);
  return { model: opts.model ?? 'jev-1.13.0', usage: { input_tokens: 3000 }, answers };
}

export type FetchFn = (url: string, init: any) => Promise<Response>;

// Real controllers for one side, with fake fetches
export function controllers(engine: any, sm: StateManager, faction: Faction, ai: 'llm' | 'jev+llm', jevFetch: FetchFn, llmFetch: FetchFn, model: any = 'haiku') {
  const both = ai === 'jev+llm';
  const side: { jev?: JevController; llm?: LlmController } = {};
  if (both) side.jev = new JevController(engine, sm, faction, { fallbackToRules: false, withCommander: true, fetchFn: jevFetch as any });
  side.llm = new LlmController(engine, sm, faction, { model, fallbackToRules: !both, fetchFn: llmFetch as any, jevAssessment: side.jev ? (i) => side.jev!.assessmentFor(i) : null });
  return side;
}

export const tick = () => new Promise<void>((r) => setImmediate(r));
export async function settle(n = 6): Promise<void> {
  for (let i = 0; i < n; i++) await tick();
}

// Steps the simulation like SimulationEngine.loop (no step while paused, waiting for AI in
// paused timing, or finished), letting fake answers arrive between steps
export async function drive(engine: any, sm: StateManager, seconds: number, dt = 0.1, every?: (t: number) => void) {
  const bf = sm.getBattlefield();
  const end = bf.elapsedTime + seconds;
  let guard = 0;
  while (bf.elapsedTime < end - 1e-9 && guard++ < seconds / dt * 50) {
    if (!engine.isPaused() && !engine.isWaitingForAI() && !engine.getResult()) {
      engine.update(dt);
      bf.elapsedTime += dt;
      every?.(bf.elapsedTime);
    }
    await settle(3);
  }
}

export function sidesOf(west: AiSides['west'] = {}, east: AiSides['east'] = {}): AiSides {
  return { west, east };
}

export function heroesOf(sm: StateManager, faction: Faction): IHero[] {
  return sm.getHeroes().filter((h) => h.faction === faction).sort((a, b) => a.heroIndex - b.heroIndex);
}

// Elements and attributes that must never come from AI or server text
export function injected(root: FElement): string[] {
  const bad: string[] = [];
  for (const e of allElements(root)) {
    if (['img', 'script', 'iframe', 'svg', 'object', 'embed', 'a', 'b', 'i', 'u', 'marquee', 'video', 'audio', 'form', 'input', 'style', 'link', 'meta'].includes(e.tagName)) bad.push(`<${e.tagName}>`);
    for (const k of e.attrs.keys()) if (k.startsWith('on') || k === 'href' || k === 'src' || k === 'style') bad.push(`${e.tagName}[${k}]`);
  }
  return bad;
}
