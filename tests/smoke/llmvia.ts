// D60 (2026-10-22): the LLM's move order with "via" places. Read by readOrder: up to MAX_LLM_VIA
// places, each a sector, sub-sector or control point; one bad place refuses the order (never
// guessed). The rulebook describes it; the hero's order is shown with its route.
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { readOrder } from '../../src/ai/LlmReply';
import { llmSystemPrompt } from '../../src/ai/GameRules';
import { describeCommand } from '../../src/ai/Describe';
import { MAX_LLM_VIA } from '../../src/engine/Rules';
import { sectorTarget } from '../../src/engine/Sectors';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction } from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };

const sm = new StateManager(); const engine = new SimulationEngine(sm, stub, stub) as any;
engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, objective: 'control', warriorCount: 50, friendlyAI: 'llm', enemyAI: 'llm' });
engine.restart();
const heroes = sm.getHeroes().filter((h) => h.faction === Faction.FRIENDLY);
const read = (entry: unknown) => readOrder(sm, heroes, entry);
const via = (r: ReturnType<typeof read>) => (typeof r !== 'string' && r.command.type === 'move' ? r.command.via : undefined);

const ok = read({ hero: 1, command: 'move', place: 'F4', via: ['C5', 'D6-N', 'B'], reason: 'r' });
check('move with three via places (sector, sub-sector, control point)', typeof ok !== 'string' && via(ok)?.length === 3, JSON.stringify(ok));
const pointB = sm.getBattlefield().objective.points.find((p) => p.name === 'B')!.position;
check('the via places are their positions, in order', JSON.stringify(via(ok)) === JSON.stringify([sectorTarget('C5'), sectorTarget('D6-N'), pointB]));
check('no via: a plain move, as before', (() => { const r = read({ hero: 1, command: 'move', place: 'F4' }); return typeof r !== 'string' && r.command.type === 'move' && r.command.via === undefined; })());
check('via null or []: a plain move', [null, []].every((v) => { const r = read({ hero: 1, command: 'move', place: 'F4', via: v }); return typeof r !== 'string' && via(r) === undefined; }));
check('via as one string: one place', via(read({ hero: 1, command: 'move', place: 'F4', via: 'C5' }))?.length === 1);
const many = read({ hero: 1, command: 'move', place: 'F4', via: ['C5', 'C6', 'C7', 'C8'] });
check(`more than ${MAX_LLM_VIA} via places: refused with a reason`, typeof many === 'string' && many.includes(`at most ${MAX_LLM_VIA}`), String(many));
const bad = read({ hero: 1, command: 'move', place: 'F4', via: ['C5', 'Z99'] });
check('one bad via place: the order is refused, not guessed', typeof bad === 'string' && bad.includes('Z99'), String(bad));
const wrong = read({ hero: 1, command: 'move', place: 'F4', via: { a: 1 } });
check('via of the wrong type: refused', typeof wrong === 'string', String(wrong));
const numbers = read({ hero: 1, command: 'move', place: 'F4', via: [5] });
check('a via place that is not text: refused', typeof numbers === 'string', String(numbers));
const badPlace = read({ hero: 1, command: 'move', place: 'nowhere', via: ['C5'] });
check('a bad place with good via places: refused for its place', typeof badPlace === 'string' && badPlace.includes('invalid place'), String(badPlace));
check('via on another command is ignored', (() => { const r = read({ hero: 1, command: 'hold', via: ['C5'] }); return typeof r !== 'string' && r.command.type === 'hold'; })());

// Issued: the hero walks the route; the order is described with it for both layers
if (typeof ok !== 'string') {
  engine.issueCommand(ok.hero, ok.command, 'llm');
  const shown = describeCommand(ok.hero.command!, 'llm');
  check('the LLM sees its order with the route', shown === 'move F4-C via C5-C, D6-N, F8-NW', shown);
  check('Jev sees it too', describeCommand(ok.hero.command!, 'jev').startsWith('move to F4-C via C5-C'), describeCommand(ok.hero.command!, 'jev'));
}

// The rulebook: the via field as a mechanic, and the tactical layer's two new options
const withJev = llmSystemPrompt('west', true, 15, 'control', 'Jev');
const alone = llmSystemPrompt('west', false, 15, 'control', 'Jev');
check('rulebook: move describes via places', withJev.includes(`up to ${MAX_LLM_VIA} places walked to first`) && alone.includes('"via"'));
check('rulebook: the tactical layer can go around enemies and collect one group', withJev.includes('a way that keeps away from enemy units') && withJev.includes('collect one nearby group of strays'));
check('rulebook without a tactical layer: those options are not mentioned', !alone.includes('a way that keeps away from enemy units'));

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
