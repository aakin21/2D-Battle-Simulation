// D60 (2026-10-22): an LLM order's "fallback" {"when", "do"}: a hint for the tactical layer, which
// sees it in its state and on the option it names, and judges the condition itself. The engine
// ignores it; a bad fallback refuses the order (never guessed).
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { readOrder } from '../../src/ai/LlmReply';
import { llmSystemPrompt, jevGameRules } from '../../src/ai/GameRules';
import { jevOptions } from '../../src/ai/JevQuestions';
import { JevController } from '../../src/ai/JevController';
import { strayClusters } from '../../src/engine/Strays';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction, HeroCommand } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };

function world(seed = 3) {
  let s = seed; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective: 'control', warriorCount: 120, friendlyAI: 'jev+llm', enemyAI: 'llm' });
  engine.restart();
  const heroes = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
  return { sm, engine, heroes, bf: sm.getBattlefield() };
}
const w = world();
const read = (entry: unknown) => readOrder(w.sm, w.heroes, entry);
const fb = (r: ReturnType<typeof read>) => (typeof r === 'string' ? r : r.command.fallback);

async function main() {
// Reading it
const ok = read({ hero: 1, command: 'move', place: 'A', reason: 'take A', fallback: { when: 'a stronger group comes', do: 'Regroup ' } });
check('fallback read, its order in any case', typeof ok !== 'string' && JSON.stringify(fb(ok)) === JSON.stringify({ when: 'a stronger group comes', do: 'regroup' }), JSON.stringify(fb(ok)));
check('no fallback, or null: none', [undefined, null].every((f) => { const r = read({ hero: 1, command: 'hold', fallback: f }); return typeof r !== 'string' && r.command.fallback === undefined; }));
for (const [bad, why] of [[{ when: 'x', do: 'attack' }, 'an order not allowed'], [{ do: 'retreat' }, 'no "when"'], [{ when: '  ', do: 'hold' }, 'an empty "when"'], ['retreat', 'not an object'], [{ when: 3, do: 'hold' }, 'a "when" that is not text']] as const) {
  const r = read({ hero: 1, command: 'move', place: 'A', fallback: bad });
  check(`fallback with ${why}: the order is refused`, typeof r === 'string' && r.startsWith('hero 1:'), String(r));
}
const long = read({ hero: 1, command: 'hold', fallback: { when: 'x'.repeat(500), do: 'hold' } });
check('a long "when" is cut to 200 characters', typeof long !== 'string' && long.command.fallback!.when.length === 200);

// The tactical layer sees it: in the state and on the option it names
if (typeof ok !== 'string') {
  const hero = ok.hero;
  w.engine.issueCommand(hero, ok.command, 'llm');
  for (let t = 0; t < 1; t += SIM_STEP) { w.engine.step(); }
  const opts = jevOptions(w.sm, hero, strayClusters(w.sm, Faction.FRIENDLY));
  const marked = opts.filter((o) => o.what.includes("The commander's fallback"));
  check('regroup fallback: marked on regroup_short when it is offered', marked.length === 1 && marked[0].key === (opts.some((o) => o.key === 'regroup_short') ? 'regroup_short' : 'regroup'), marked.map((o) => o.key).join(', '));
  check('the mark says when', marked[0]?.what.endsWith('choose this when a stronger group comes.'), marked[0]?.what);
  const retreat = read({ hero: 1, command: 'move', place: 'A', reason: 'take A', fallback: { when: 'outnumbered', do: 'retreat' } });
  if (typeof retreat !== 'string') w.engine.issueCommand(hero, retreat.command, 'llm');
  const o2 = jevOptions(w.sm, hero, strayClusters(w.sm, Faction.FRIENDLY));
  check('the same order restated with another fallback: the new one is used', o2.find((o) => o.key === 'retreat')!.what.includes('choose this when outnumbered') && !o2.some((o) => o.key.startsWith('regroup') && o.what.includes('fallback')));
  check('restated: the order keeps its age', hero.lastLlmTime === 0, `given at ${hero.lastLlmTime}`);
  // The request itself (Jev and Snap)
  for (const model of ['jev', 'snap'] as const) {
    let body = '';
    const fetchFn = (async (_u: string, init: any) => { body = String(init.body); return { ok: true, status: 200, headers: new Headers(), json: async () => ({ answers: {} }) } as unknown as Response; }) as typeof fetch;
    const jev = new JevController(w.engine, w.sm, Faction.FRIENDLY, { fetchFn, withCommander: true, fallbackToRules: false, model }) as any;
    await jev.decide(w.bf.elapsedTime);
    check(`${model}: the request carries the fallback`, body.includes('"commander_fallback":"retreat when outnumbered"') || body.includes('commander_fallback: retreat when outnumbered') || body.includes('retreat when outnumbered'), body.slice(body.indexOf('commander_fallback') - 5, body.indexOf('commander_fallback') + 60));
    jev.dispose();
  }
}

// The engine ignores it: the same match with and without a fallback runs the same
function runWith(order: HeroCommand): string {
  const v = world(9);
  const h = v.heroes[0];
  v.engine.issueCommand(h, order, 'llm');
  for (let t = 0; t < 30; t += SIM_STEP) { v.engine.step(); }
  return JSON.stringify(v.bf.units.map((u) => [Math.round(u.position.x * 100), Math.round(u.position.y * 100), u.hp]));
}
const plain = runWith({ type: 'move', target: { x: 75, y: 45 } });
const withFb = runWith({ type: 'move', target: { x: 75, y: 45 }, fallback: { when: 'x', do: 'retreat' } });
check('the engine ignores the fallback (30 s with and without: identical)', plain === withFb);

// The rulebooks
const lj = llmSystemPrompt('west', true, 15, 'control', 'Snap'), la = llmSystemPrompt('west', false, 15, 'control', 'Jev');
check('LLM rulebook with a tactical layer: fallback described, with its name', lj.includes('"fallback": {"when": "<condition>", "do": "retreat|regroup|hold"}') && lj.includes('Snap reads it'));
check('LLM rulebook without one: no fallback', !la.includes('"fallback"'));
check('the reason example no longer says "pointless if A is already ours"', !lj.includes('pointless if A is already ours') && lj.includes('pointless if a stronger enemy group gets there first'));
check('Jev rulebook: commander_fallback explained', jevGameRules(true, 'control').your_role.includes('commander_fallback'));

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
main();
