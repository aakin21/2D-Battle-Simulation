// 2026-10-19: everything the AI layers are sent, printed so that two builds can be diffed
// (a refactor must not change a single character the LLM, Jev or Snap sees). Seeded battles,
// fake fetch that records each request body; the LLM's random match id is masked.
// Usage: node out/prompts.js > out/prompts-<build>.txt
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { JevController } from '../../src/ai/JevController';
import { LlmController } from '../../src/ai/LlmController';
import { llmSystemPrompt, jevGameRules, goalText } from '../../src/ai/GameRules';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction, Objective } from '../../src/types/types';
import { STEPS_PER_SECOND } from '../../src/engine/Rules';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
const flush = () => new Promise((r) => setTimeout(r, 0));
function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const out = (s: string) => process.stdout.write(s + '\n');

async function main() {
  // The rulebooks
  for (const objective of ['elimination', 'control', 'base'] as Objective[]) {
    out(`=== goal ${objective}\n${goalText(objective)}`);
    for (const withJev of [false, true]) for (const name of ['Jev', 'Snap'])
      out(`=== llm system ${objective} jev=${withJev} ${name}\n${llmSystemPrompt('west', withJev, 15, objective, name)}`);
    for (const withCommander of [false, true]) out(`=== jev rules ${objective} commander=${withCommander}\n${JSON.stringify(jevGameRules(withCommander, objective))}`);
  }
  // Requests sent during seeded battles (both models of the tactical layer)
  for (const objective of ['elimination', 'control', 'base'] as Objective[]) for (const model of ['jev', 'snap'] as const) {
    seed(42);
    const sm = new StateManager();
    const engine = new SimulationEngine(sm, stub, stub) as any;
    engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective, warriorCount: 300, friendlyAI: 'jev+llm', enemyAI: 'jev+llm' });
    engine.restart();
    const bodies: string[] = [];
    const fetchFn = (async (_url: string, init: any) => {
      bodies.push(String(init.body).replace(/"matchId":"[^"]*"/g, '"matchId":"<id>"'));
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ answers: {}, text: '{"stance":"defensive","plan":"p","orders":[]}', model: 'sonnet' }) } as unknown as Response;
    }) as typeof fetch;
    const controllers = [Faction.FRIENDLY, Faction.ENEMY].flatMap((f) => {
      const jev = new JevController(engine, sm, f, { fetchFn, withCommander: true, fallbackToRules: false, model });
      const llm = new LlmController(engine, sm, f, { fetchFn, model: 'sonnet', fallbackToRules: false, jevAssessment: (i: number) => jev.assessmentFor(i), tacticalName: model === 'snap' ? 'Snap' : 'Jev' });
      return [jev, llm];
    });
    engine.setControllers(controllers);
    // The browser's fixed steps (P9; until then update(1/30) with the clock set by hand)
    for (let i = 0; i < 40 * STEPS_PER_SECOND; i++) {
      engine.step();
      await flush();
    }
    bodies.forEach((b, i) => out(`=== request ${objective} ${model} #${i}\n${b}`));
    controllers.forEach((c: any) => c.dispose?.());
  }
}
main();
