// Function by function (pass 5, 2026-10-09): pure helpers checked against their contracts and
// against brute force. Sectors (every name round trip, the spellings an LLM may write), compass,
// saved-map text, objectives at their boundaries, stray clusters (and their cost), the spatial
// grid against a plain scan, the pathfinder's odd inputs, the AI server helpers, the match log.
// Build: esbuild units.ts --bundle --platform=node --define:__APP_VERSION__='"test"'
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import {
  allSectors, positionToSector, positionToSubsector, sectorCenter, sectorTarget, SUBSECTORS,
} from '../../src/engine/Sectors';
import { compass, formatRatio, localForce, groupStats } from '../../src/ai/Observations';
import { decodeGrid, encodeGrid } from '../../src/state/MapStore';
import { objectiveEnd, updateControl, pointCounts } from '../../src/engine/Objectives';
import { strayClusters, regroupTarget } from '../../src/engine/Strays';
import { sameCommand } from '../../src/engine/HeroCommands';
import { Pathfinder } from '../../src/engine/Pathfinder';
import { escapeHtml } from '../../src/ui/format';
import { failureInfo, serverOrigin, transientStatus, unreachableStatus } from '../../src/ai/AiServer';
import { MatchLog } from '../../src/ui/MatchLog';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import {
  BATTLE_CONFIG, BehaviorState, Faction, GRID_SIZE, IHero, SimConfig, TerrainType,
} from '../../src/types/types';

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
let s = 12345;
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function battle(config: Partial<SimConfig> = {}) {
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, presetGrid: decodeGrid(FIXED_MAP)!, ...config });
  engine.restart();
  return { sm, engine };
}

async function main() {
  // --- Sectors ---
  {
    const bad: string[] = [];
    for (const name of allSectors()) {
      const c = sectorCenter(name)!;
      if (!c || positionToSector(c) !== name) bad.push(name);
      for (const sub of SUBSECTORS) {
        const t = sectorTarget(`${name}-${sub}`);
        if (!t || positionToSubsector(t) !== `${name}-${sub}`) bad.push(`${name}-${sub}`);
      }
    }
    check('sectors: all 100 sectors and 900 sub-sectors name the tile they lead to', bad.length === 0, bad.slice(0, 5).join(','));
    check('sectors: "D4" is the centre of D4 ("D4-C")', JSON.stringify(sectorTarget('D4')) === JSON.stringify(sectorTarget('D4-C')));
    const same = (a: string) => JSON.stringify(sectorTarget(a)) === JSON.stringify(sectorTarget('D4-NE'));
    check('sectors: case and outer spaces are accepted (" d4-ne ")', same(' d4-ne '));
    check('sectors: spaces around the dash are accepted ("D4 - NE")', same('D4 - NE'), JSON.stringify(sectorTarget('D4 - NE')));
    check('sectors: a typographic dash is accepted ("D4–NE", "D4—NE")', same('D4–NE') && same('D4—NE'), `${JSON.stringify(sectorTarget('D4–NE'))}`);
    const invalid = ['K1', 'A0', 'A11', 'D', '4D', '', '-', 'D4-', 'D4-XX', 'D4-NE-X', 'DD4', 'D 4', 'D04', 'D4NE'];
    const accepted = invalid.filter((n) => sectorTarget(n) !== null);
    check('sectors: invalid names are refused (K1, A0, A11, D, 4D, "", D4-XX, D4-NE-X, D04, D4NE, ...)', accepted.length === 0, `accepted: ${accepted.join(', ')}`);
    const edges = [{ x: 0, y: 0 }, { x: 149.999, y: 149.999 }, { x: -3, y: 200 }, { x: 150, y: 0 }];
    const names = edges.map(positionToSubsector);
    check('sectors: map corners and points outside give valid names (clamped)', names.every((n) => sectorTarget(n) !== null), names.join(' '));
  }

  // --- Compass and ratios ---
  {
    const o = { x: 50, y: 50 };
    const dirs: Array<[number, number, string]> = [[1, 0, 'east'], [1, 1, 'south-east'], [0, 1, 'south'], [-1, 1, 'south-west'], [-1, 0, 'west'], [-1, -1, 'north-west'], [0, -1, 'north'], [1, -1, 'north-east']];
    const wrong = dirs.filter(([dx, dy, d]) => compass(o, { x: 50 + dx * 10, y: 50 + dy * 10 }) !== d);
    check('compass: all eight directions (y grows to the south)', wrong.length === 0, wrong.map((w) => w[2]).join(','));
    check('formatRatio: Infinity → "no enemies near", 1.236 → 1.24', formatRatio(Infinity) === 'no enemies near' && formatRatio(1.236) === 1.24);
  }

  // --- Saved map text ---
  {
    let bad = 0;
    for (let i = 0; i < 40; i++) {
      const grid = Array.from({ length: GRID_SIZE }, () => Array.from({ length: GRID_SIZE }, () => Math.floor(rand() * 4) as TerrainType));
      if (JSON.stringify(decodeGrid(encodeGrid(grid))) !== JSON.stringify(grid)) bad++;
    }
    check('map text: 40 random grids survive encode/decode', bad === 0, `${bad} differ`);
    const row = (n: number) => `0${n}`;
    const make = (rows: string[]) => `v1;150;${rows.join('/')}`;
    check('map text: a row of 149 or 151 tiles is refused', decodeGrid(make([row(149), ...Array(149).fill(row(150))])) === null && decodeGrid(make([row(151), ...Array(149).fill(row(150))])) === null);
    check('map text: 149 or 151 rows are refused', decodeGrid(make(Array(149).fill(row(150)))) === null && decodeGrid(make(Array(151).fill(row(150)))) === null);
    check('map text: an unknown terrain digit (4–9) is refused', decodeGrid(make(['4150', ...Array(149).fill(row(150))])) === null);
  }

  // --- Objectives at their boundaries ---
  {
    const { sm } = battle({ objective: 'control' });
    const bf = sm.getBattlefield();
    for (const u of [...bf.units]) sm.removeUnit(u.id);
    const p = bf.objective.points[0];
    updateControl(sm, 1);
    check('control: an empty point is held by nobody and scores nothing', p.holder === null && bf.objective.scores.friendly === 0 && bf.objective.scores.enemy === 0);
    // One unit of each side at the point: a tie
    const mk = (faction: Faction, state = BehaviorState.IDLE) => {
      const u: any = { id: `t${faction}${state}${Math.random()}`, position: { x: p.position.x + 0.5, y: p.position.y + 0.5 }, hp: 50, maxHp: 110, courage: 50, unitType: 0, faction, state, sight: 10, baseSpeed: 2, damage: 20, path: [], target: null, attackCooldown: 0, groupId: '' };
      sm.addUnit(u);
      return u;
    };
    mk(Faction.FRIENDLY); mk(Faction.ENEMY);
    updateControl(sm, 1);
    check('control: a tie is held by nobody', p.holder === null && bf.objective.scores.friendly === 0);
    mk(Faction.ENEMY, BehaviorState.FLEE);
    updateControl(sm, 1);
    check('control: a fleeing unit does not count', p.holder === null, JSON.stringify(pointCounts(sm, p)));
    mk(Faction.ENEMY);
    // 2026-10-18: a point is taken after 3 s of majority in a row (CONTROL_CAPTURE_SECONDS)
    bf.elapsedTime = 10;
    updateControl(sm, 0.5);
    check('control: a new majority does not hold the point at once', p.holder === null && p.leader === Faction.ENEMY && bf.objective.scores.enemy === 0, `${p.holder} ${p.leader} ${bf.objective.scores.enemy}`);
    bf.elapsedTime = 12.9;
    updateControl(sm, 0.5);
    check('control: still not held after 2.9 s', p.holder === null && bf.objective.scores.enemy === 0);
    bf.elapsedTime = 13;
    updateControl(sm, 0.5);
    check('control: after 3 s the majority holds and scores per second held', p.holder === Faction.ENEMY && bf.objective.scores.enemy === 0.5, `${p.holder} ${bf.objective.scores.enemy}`);
    const extra = [mk(Faction.FRIENDLY), mk(Faction.FRIENDLY)];
    bf.elapsedTime = 13.5;
    updateControl(sm, 0.5);
    check('control: losing the majority ends the hold at once (the other side waits 3 s)', p.holder === null && p.leader === Faction.FRIENDLY && bf.objective.scores.enemy === 0.5 && bf.objective.scores.friendly === 0, `${p.holder} ${p.leader}`);
    for (const u of extra) sm.removeUnit(u.id);
    bf.elapsedTime = 14;
    updateControl(sm, 0.5);
    check('control: a majority back starts its 3 s again', p.holder === null && p.leader === Faction.ENEMY);
    bf.elapsedTime = 17;
    updateControl(sm, 0.5);
    bf.objective.scores.enemy = 0.5; bf.objective.scores.friendly = 0;
    bf.elapsedTime = bf.objective.timeLimit! - 1e-9;
    check('time limit: not ended a moment before', objectiveEnd(sm) === null);
    bf.elapsedTime = bf.objective.timeLimit!;
    // 2026-10-18: whole points decide (wholePoints); 0.5 points held are 0 shown, so give 1.5
    bf.objective.scores.enemy = 1.5;
    const end = objectiveEnd(sm);
    check('time limit: ends exactly at the limit, on points', end?.reason === 'points' && end.winner === Faction.ENEMY, JSON.stringify(end));
    bf.objective.scores.friendly = bf.objective.scores.enemy;
    const tie = objectiveEnd(sm);
    bf.objective.scores.friendly = 1.9;
    const wholeTie = objectiveEnd(sm);
    check('time limit: 1.9 vs 1.5 points is a draw (whole points decide)', wholeTie?.reason === 'points' && wholeTie.winner === null, JSON.stringify(wholeTie));
    // D55 (2026-10-18): only points decide control; equal points are a draw whatever the HP
    check('time limit: equal points are a draw (HP does not break the tie)', tie?.reason === 'points' && tie.winner === null, JSON.stringify(tie));
  }
  {
    const { sm } = battle({ objective: 'base' });
    const o = sm.getBattlefield().objective;
    o.bases[0].hp = 0; o.bases[1].hp = 0;
    check('base: both bases falling in the same frame is a draw', JSON.stringify(objectiveEnd(sm)) === JSON.stringify({ winner: null, reason: 'base' }));
    o.bases[1].hp = 1;
    check('base: the side whose base stands wins', objectiveEnd(sm)?.winner === Faction.ENEMY);
  }

  // --- Commands ---
  {
    // 2026-10-18: holds are the same only within 2 tiles (HOLD_SAME_TILES): a hold restated where
    // the hero holds keeps its spot, a hold elsewhere is a new order
    check('sameCommand: two holds within 2 tiles are the same order (a repeated hold keeps its spot)', sameCommand({ type: 'hold', at: { x: 1, y: 1 } }, { type: 'hold', at: { x: 2, y: 2 } }) && sameCommand({ type: 'hold', at: { x: 1, y: 1 } }, { type: 'hold', at: { x: 3, y: 1 } }));
    check('sameCommand: two holds more than 2 tiles apart differ', !sameCommand({ type: 'hold', at: { x: 1, y: 1 } }, { type: 'hold', at: { x: 9, y: 9 } }) && !sameCommand({ type: 'hold', at: { x: 1, y: 1 } }, { type: 'hold', at: { x: 3, y: 2 } }));
    check('sameCommand: attack hero 1 and 2 differ, moves to different tiles differ', !sameCommand({ type: 'attackHero', heroIndex: 1 }, { type: 'attackHero', heroIndex: 2 }) && !sameCommand({ type: 'move', target: { x: 1, y: 1 } }, { type: 'move', target: { x: 1, y: 2 } }));
  }

  // --- Stray clusters: grouping and cost ---
  {
    const { sm } = battle({ warriorCount: 2000 });
    const t0 = performance.now();
    const c = strayClusters(sm, Faction.FRIENDLY);
    const ms = performance.now() - t0;
    const total = c.reduce((a, x) => a + x.soldiers, 0);
    check(`strays: 2000 soldiers per side at the start: ${total} strays in ${c.length} clusters`, total > 0 && c.every((x, i) => i === 0 || c[i - 1].soldiers >= x.soldiers), `${ms.toFixed(1)} ms per call`);
    console.log(`INFO  strayClusters with ${total} strays: ${ms.toFixed(1)} ms per call (called by regroup orders at most every 0.5 s, by Jev every 4 s)`);
    const hero = sm.getHeroes()[0] as IHero;
    const near = { center: { x: hero.position.x + 8, y: hero.position.y }, soldiers: 1, avgHpPercent: 100, avgCourage: 70, fleeing: 0 };
    const big = { center: { x: hero.position.x + 20, y: hero.position.y }, soldiers: 10, avgHpPercent: 100, avgCourage: 70, fleeing: 0 };
    check('regroup: a group of 10 at 20 tiles beats 1 soldier at 8 (distance / √size)', regroupTarget([near, big], hero) === big);
    check('regroup: no clusters, no target', regroupTarget([], hero) === null);
  }

  // --- Spatial grid against a plain scan ---
  {
    const { sm } = battle({ warriorCount: 600 });
    const units = sm.getBattlefield().units;
    let mismatches = 0;
    const centres = [{ x: 0, y: 0 }, { x: 149.999, y: 149.999 }, { x: -5, y: 75 }, { x: 75, y: 155 }, ...Array.from({ length: 200 }, () => ({ x: rand() * 150, y: rand() * 150 }))];
    for (const c of centres) for (const r of [0, 0.5, 3, 10, 15.5, 40, 300]) {
      const got = new Set(sm.getUnitsInRadius(c.x, c.y, r).map((u) => u.id));
      const want = units.filter((u) => (u.position.x - c.x) ** 2 + (u.position.y - c.y) ** 2 <= r * r).map((u) => u.id);
      if (want.length !== got.size || !want.every((id) => got.has(id))) mismatches++;
      const counts = new Int32Array(2);
      sm.countByFactionInRadius(c.x, c.y, r, counts);
      const wf = units.filter((u) => u.hp > 0 && u.faction === 0 && (u.position.x - c.x) ** 2 + (u.position.y - c.y) ** 2 <= r * r).length;
      const we = units.filter((u) => u.hp > 0 && u.faction === 1 && (u.position.x - c.x) ** 2 + (u.position.y - c.y) ** 2 <= r * r).length;
      if (counts[0] !== wf || counts[1] !== we) mismatches++;
    }
    check('spatial grid: radius queries and faction counts equal a plain scan (204 centres incl. corners and outside, 7 radii)', mismatches === 0, `${mismatches} mismatches`);
  }

  // --- Pathfinder odd inputs ---
  {
    const grid = decodeGrid(FIXED_MAP)!;
    const cases: Array<[string, any, any]> = [['NaN start', { x: NaN, y: 3 }, { x: 70, y: 70 }], ['NaN end', { x: 20, y: 20 }, { x: NaN, y: NaN }], ['end off the map', { x: 20, y: 20 }, { x: 400, y: -9 }], ['start off the map', { x: -30, y: 20 }, { x: 70, y: 70 }], ['same tile', { x: 20.2, y: 20.7 }, { x: 20.9, y: 20.1 }]];
    const out = cases.map(([n, a, b]) => { try { const p = Pathfinder.findPath(grid, a, b); return p.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y) && q.x >= 0 && q.y >= 0 && q.x < 150 && q.y < 150) ? null : `${n}: bad path`; } catch (e) { return `${n}: threw ${e}`; } }).filter(Boolean);
    check('pathfinder: NaN, off-map and same-tile inputs give a valid (often empty) path', out.length === 0, out.join('; '));
  }

  // --- AI server helpers ---
  {
    const res = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers), json: async () => (body instanceof Error ? Promise.reject(body) : body) }) as unknown as Response;
    const infos = await Promise.all([failureInfo(res(500, null)), failureInfo(res(500, [1, 2])), failureInfo(res(500, { error: 42 })), failureInfo(res(500, new SyntaxError('x'))), failureInfo(res(500, { error: 'e', retryable: 'yes' }))]);
    check('failureInfo: null, a list, a numeric error, a non-JSON page, retryable as text → no detail, retryable unknown', infos.slice(0, 4).every((i) => i.detail === '' && i.retryable === null) && infos[4].detail === ': e' && infos[4].retryable === null, JSON.stringify(infos));
    const t = (status: number, h: Record<string, string> = {}) => transientStatus(res(status, null, h));
    check('transientStatus: 408 429 500 503 529 yes; 400 401 404 422 no; a refused password no', t(408) && t(429) && t(500) && t(503) && t(529) && !t(400) && !t(401) && !t(404) && !t(422) && !t(503, { 'x-ai-access': 'denied' }));
    check('unreachableStatus: 502 503 504 520 527 530 yes; 500 528 529 no', [502, 503, 504, 520, 527, 530].every(unreachableStatus) && ![500, 528, 529].some(unreachableStatus));
  }

  // --- The AI server address from the demo link or storage (pass 5) ---
  {
    const cases: Array<[unknown, string]> = [
      ['', ''], ['   ', ''], [123, ''], [null, ''], [{ a: 1 }, ''],
      ['https://abc.trycloudflare.com/', 'https://abc.trycloudflare.com'],
      ['abc.trycloudflare.com', 'https://abc.trycloudflare.com'],
      ['https://abc.trycloudflare.com/api', 'https://abc.trycloudflare.com'],
      ['https://abc.trycloudflare.com/api/llm?x=1', 'https://abc.trycloudflare.com'],
      ['  https://x.ngrok-free.app:443  ', 'https://x.ngrok-free.app'],
      ['localhost:5173', 'http://localhost:5173'], ['127.0.0.1:5173/', 'http://127.0.0.1:5173'],
      ['http://localhost:5173', 'http://localhost:5173'],
      ['javascript:alert(1)', ''], ['ftp://files.example', ''], ['https://', ''], ['http://exa mple.com', ''],
    ];
    const wrong = cases.filter(([given, want]) => serverOrigin(given) !== want).map(([g, w]) => `${JSON.stringify(g)} → ${JSON.stringify(serverOrigin(g))} (want ${JSON.stringify(w)})`);
    check('serverOrigin: scheme added (https, http for localhost), path dropped, non-http and junk refused', wrong.length === 0, wrong.join('; '));
  }

  // --- Escaping ---
  check('escapeHtml: & < > " \' are all escaped', escapeHtml(`&<>"'`) === '&amp;&lt;&gt;&quot;&#39;');

  // --- Match log ---
  {
    const { sm, engine } = battle({ objective: 'control', friendlyAI: 'jev' });
    const sides: any = { west: { jev: { decisions: [], skippedRequests: 0, failedRequests: 0, failure: null, exchanges: [
      { seq: 1, time: 0, latencyMs: 300, request: { model: 'jev-latest', state: { game_rules: 'RULES', hero1: {} }, questions: {} }, response: { answers: {} }, error: null },
      { seq: 2, time: 4, latencyMs: 300, request: { model: 'jev-latest', state: { game_rules: 'OTHER RULES' }, questions: {} }, response: null, error: 'HTTP 529' },
    ] } }, east: {} };
    const log = new MatchLog({ ...BATTLE_CONFIG, objective: 'control', friendlyAI: 'jev' }, 'fixed', sides);
    let built: any = log.build(sm, null);
    check('match log: before any sample, the timeline has the current moment', built.timeline.length === 1 && built.result === 'not finished');
    const jev = built.ai.west.jev;
    check('match log: Jev rules kept once, replaced in requests that repeat them, kept where they differ', jev.rulebook === 'RULES' && jev.exchanges[0].request.state.game_rules === '(same as rulebook)' && jev.exchanges[1].request.state.game_rules === 'OTHER RULES', JSON.stringify(jev.exchanges.map((x: any) => x.request.state.game_rules)));
    check('match log: the controller\'s own records are not changed by the elision', sides.west.jev.exchanges[0].request.state.game_rules === 'RULES');
    built = log.build(sm, null, 'boom');
    check('match log: a stopped run records the error', built.result?.stoppedByError === 'boom');
    for (let t = 0; t < 3.05; t += 0.1) { sm.getBattlefield().elapsedTime = t; log.sample(sm); }
    built = log.build(sm, null);
    // Samples fall where the UI's 100 ms refresh lands, at most one per simulation second
    const ts: number[] = built.timeline.map((x: any) => x.t);
    const seconds = ts.map(Math.floor);
    check('match log: one sample per simulation second, no duplicate at the end', ts.length === 4 && new Set(seconds).size === 4 && seconds.every((v, i) => v === i), JSON.stringify(ts));
    check('match log: it is valid JSON (no circular references)', (() => { try { JSON.stringify(built); return true; } catch { return false; } })());
    void engine;
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
