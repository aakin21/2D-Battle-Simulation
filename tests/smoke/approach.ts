// 2026-10-18: Jev sees the other heroes of its side and can bring a hero to one of them step by
// step ("approach_hero_<n>", about 10 tiles per decision). Fake fetch only.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { toSnapRequest } from '../../src/ai/Snap';
import { Pathfinder } from '../../src/engine/Pathfinder';
import { BATTLE_CONFIG, Faction, GRID_SIZE, TerrainType, SimConfig } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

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

// Seeded, and the enemy heroes parked far away (user-held): rule heroes patrolling at random
// sometimes ran into hero 1 and made the result depend on the run (2026-10-18)
function battle(config: Partial<SimConfig> = {}) {
  let seed = 7; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: open(), objective: 'elimination', warriorCount: 0, friendlyAI: 'jev+llm', ...config });
  engine.restart();
  sm.getHeroes().filter((h) => h.faction !== Faction.FRIENDLY).forEach((h, i) => {
    const old = { ...h.position };
    h.position = { x: 146.5, y: 5.5 + i * 3 };
    sm.syncPosition(h, old.x, old.y);
    h.controller = 'user';
    engine.issueCommand(h, { type: 'hold', at: { x: 146, y: 5 + i * 3 } }, 'user');
  });
  return { sm, engine };
}
const place = (sm: StateManager, hero: any, x: number, y: number) => {
  const old = { ...hero.position };
  hero.position = { x, y };
  sm.syncPosition(hero, old.x, old.y);
};
const dist = (a: any, b: any) => Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);

// A fake Jev that picks, for hero 1, the first option whose key matches `prefer`; else hold
function fakeJev(prefer: RegExp, seen: any[]) {
  return (async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    seen.push(body);
    const answers: Record<string, unknown> = {};
    for (const [key, q] of Object.entries<any>(body.questions)) {
      if (q.type !== 'choice') continue;
      const keys = Object.keys(q.criteria);
      answers[key] = { choice: (key === 'hero1' && keys.find((k) => prefer.test(k))) || 'hold', confidence: 0.9 };
    }
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ answers }) } as unknown as Response;
  }) as typeof fetch;
}

async function run(engine: any, sm: StateManager, from: number, seconds: number) {
  const bf = sm.getBattlefield();
  for (let t = 0; t < seconds; t += SIM_STEP) {
    bf.elapsedTime = from + t;
    engine.step();
    await flush();
  }
}

async function main() {
  // --- What Jev sees: every other hero of its side ---
  {
    const { sm, engine } = battle();
    const [h1, h2, h3] = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    place(sm, h1, 30.5, 30.5); place(sm, h2, 70.5, 30.5); place(sm, h3, 34.5, 33.5);
    const seen: any[] = [];
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: fakeJev(/^hold$/, seen), withCommander: true });
    engine.setControllers([jev]);
    await run(engine, sm, 0, 0.1);
    const st = seen[0]?.state;
    const allies1 = st?.hero1?.allied_heroes;
    check('request: hero 1 sees heroes 2 and 3 with distance, direction, soldiers and enemies near them',
      Array.isArray(allies1) && allies1.length === 2 && /^hero 2, 40 tiles to the east in .+, 100% HP, 0 soldiers, no enemies near it$/.test(allies1[0]) && /^hero 3, 5 tiles/.test(allies1[1]),
      JSON.stringify(allies1));
    const q1 = Object.keys(seen[0]?.questions?.hero1?.criteria ?? {});
    check('options: approach hero 2 (40 tiles) is offered, hero 3 (5 tiles, already together) is not',
      q1.includes('approach_hero_2') && !q1.includes('approach_hero_3'), q1.join(','));
    const opt = seen[0]?.questions?.hero1?.criteria?.approach_hero_2;
    check('option text: about 10 tiles toward hero 2, with its distance and direction', /^Move about 10 tiles toward our hero 2 \(40 tiles to the east\)/.test(opt?.what ?? ''), opt?.what);
    const snap = toSnapRequest({ state: st, questions: seen[0].questions }) as any;
    check('Snap gets the same option (one text) and the allied heroes', typeof snap.questions.hero1.criteria.approach_hero_2 === 'string' && /toward our hero 2/.test(snap.questions.hero1.criteria.approach_hero_2) && snap.state.hero1.allied_heroes.length === 2);
    h2.hp = 0; h3.hp = 0;
    seen.length = 0;
    await run(engine, sm, 4, 0.1);
    check('a dead ally is not listed; the last hero sees "none"', /^none/.test(String(seen[0]?.state?.hero1?.allied_heroes)) && !Object.keys(seen[0]?.questions?.hero1?.criteria ?? {}).some((k) => k.startsWith('approach_')), JSON.stringify(seen[0]?.state?.hero1?.allied_heroes));
  }

  // --- Approaching step by step, also when the ally moves ---
  {
    const { sm, engine } = battle();
    const [h1, h2, h3] = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    place(sm, h1, 20.5, 75.5); place(sm, h2, 100.5, 75.5); place(sm, h3, 20.5, 140.5);
    // heroes 2 and 3 stay where they are (their choices are hold)
    const seen: any[] = [];
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: fakeJev(/^approach_hero_2$/, seen), withCommander: true });
    engine.setControllers([jev]);
    const d0 = dist(h1, h2);
    await run(engine, sm, 0, 0.1);
    const t1 = { ...h1.taskPoint! };
    check('one choice moves the task point about 10 tiles toward hero 2', Math.abs(Math.hypot(t1.x - h1.position.x, t1.y - h1.position.y) - 10) < 1.5 && t1.x > h1.position.x, `task ${JSON.stringify(t1)} from ${JSON.stringify(h1.position)}`);
    await run(engine, sm, 0.1, 20);
    const d20 = dist(h1, h2);
    check('in 20 s (5 decisions) hero 1 closes in by about 40 tiles', d0 - d20 > 30 && d0 - d20 < 52, `${d0.toFixed(0)} → ${d20.toFixed(0)} tiles`);
    // hero 2 moves north (taken by the user and held there): the next steps head for its new place
    place(sm, h2, h2.position.x, 30.5);
    h2.controller = 'user';
    // a move: hero 2 is parked by the user's order alone (before 2026-10-18 a hold here was taken
    // for its earlier hold at y 75 and it walked back, which made this case depend on timing)
    engine.issueCommand(h2, { type: 'move', target: { x: Math.floor(h2.position.x), y: 30 } }, 'user');
    const before = { ...h1.position };
    await run(engine, sm, 20.1, 8);
    const moved = { x: h1.position.x - before.x, y: h1.position.y - before.y };
    check('after hero 2 moves north, hero 1 turns toward its new place', moved.y < -3, `moved ${JSON.stringify(moved)}`);
    await run(engine, sm, 28.1, 40);
    const dEnd = dist(h1, h2);
    const last = jev.decisions.filter((d) => d.heroIndex === 1).slice(-1)[0]?.choice;
    check('hero 1 reaches hero 2 and the option is no longer offered (it holds there)', dEnd <= 12 && last === 'hold', `distance ${dEnd.toFixed(1)}, last choice ${last}`);
    check('hero 3 was never moved by the other heroes\' choices', Math.abs(h3.position.y - 140.5) < 1, JSON.stringify(h3.position));
  }

  // --- A step that would end on a mountain goes to the nearest walkable tile ---
  {
    const grid = open();
    for (let y = 60; y < 90; y++) for (let x = 28; x < 34; x++) grid[y][x] = TerrainType.MOUNTAIN;
    const { sm, engine } = battle({ presetGrid: grid });
    const [h1, h2, h3] = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
    place(sm, h1, 20.5, 75.5); place(sm, h2, 60.5, 75.5); place(sm, h3, 20.5, 20.5);
    const seen: any[] = [];
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: fakeJev(/^approach_hero_2$/, seen), withCommander: true });
    engine.setControllers([jev]);
    await run(engine, sm, 0, 0.1);
    const t = h1.taskPoint!;
    check('a step into a mountain is moved to a walkable tile', t && !Pathfinder.isBlocked(sm.getBattlefield().grid, Math.floor(t.x), Math.floor(t.y)), JSON.stringify(t));
    await run(engine, sm, 0.1, 40);
    check('hero 1 gets around the mountain to hero 2', dist(h1, h2) <= 14, `distance ${dist(h1, h2).toFixed(1)}`);
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
main();
