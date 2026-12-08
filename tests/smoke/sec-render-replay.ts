// 2026-10-22 hunt: replay files edited by hand, opened with the real decodeReplay and drawn by
// the real ReplayPlayer + Renderer + MinimapRenderer on a canvas that throws where a browser's
// does (sec-strict.ts). For each edit: refused with a message, or accepted and drawn (FX on/off,
// selected hero, debug, minimap) at several seek times without throwing.
import './sec-imgload';
import './sec-strict';
import { Renderer } from '../../src/rendering/Renderer';
import { MinimapRenderer } from '../../src/rendering/MinimapRenderer';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { ReplayRecorder } from '../../src/replay/ReplayRecorder';
import { ReplayPlayer } from '../../src/replay/ReplayPlayer';
import { decodeReplay, encodeReplay } from '../../src/replay/Replay';
import { BATTLE_CONFIG, SimConfig, UnitType } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';

console.warn = () => {};
let failed = 0, passed = 0;
const check = (name: string, ok: boolean, extra = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`); };
const el = (): any => ({ style: {}, hidden: false, innerHTML: '', textContent: '', value: '0', title: '', dataset: {},
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
  addEventListener() {}, appendChild() {}, remove() {}, querySelector: () => el(), querySelectorAll: () => [] });
const doc = (globalThis as any).document;
const byId = doc.getElementById; doc.getElementById = (id: string) => (id === 'canvas-area' ? el() : byId(id));
const ce = doc.createElement; doc.createElement = (tag: string) => (tag === 'canvas' ? ce(tag) : el());
function seed(s: number) { Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });

function record(objective: SimConfig['objective'], seconds: number) {
  seed(3);
  const sm = new StateManager();
  const engine: any = new SimulationEngine(sm, stub, stub);
  const cfg = { ...BATTLE_CONFIG, warriorCount: 80, heroesPerSide: 3, objective } as SimConfig;
  engine.applyConfig(cfg); engine.restart();
  const bf = sm.getBattlefield();
  const rec = new ReplayRecorder(cfg, 'random', bf);
  for (let t = 0; t < seconds; t += SIM_STEP) { engine.step(); rec.sample(); }
  return rec.replay();
}
const clone = (r: any) => ({ ...r, header: JSON.parse(JSON.stringify(r.header)), frames: r.frames.map((f: any) => ({ ...f, heroes: JSON.parse(JSON.stringify(f.heroes)), objective: JSON.parse(JSON.stringify(f.objective)) })) });

async function draw(replay: any): Promise<string> {
  const renderer = new Renderer('battleCanvas');
  const minimap = new MinimapRenderer('minimapCanvas');
  if ((globalThis as any).__fakeImagesLoad) { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 50)); if (!(renderer as any).unitSprites.isReady()) return 'THROWS: sprites never loaded (test setup)'; }
  renderer.resize(1200, 800); minimap.setViewSize(1200, 800);
  renderer.setBattleMode(true);
  const player = new ReplayPlayer(replay, { exit() {}, seekReset: () => renderer.resetHistory() });
  player.pause();
  const hero = replay.header.units.find((u: any) => u.type === UnitType.HERO);
  try {
    for (const t of [0, -5, NaN, Infinity, 1, player.duration / 2, player.duration, player.duration + 99]) {
      for (const fx of [true, false]) {
        player.seek(t);
        renderer.setEffectsEnabled(fx);
        renderer.setDebugMode(!fx);
        renderer.setSelectedUnit(hero?.id ?? null);
        for (const z of [0, 40]) {
          renderer.zoomAt(z ? 1 : -1, 600, 400);
          for (let i = 0; i < 3; i++) { const bf = player.battlefield(); renderer.render(bf); minimap.render(bf, renderer.getCamera()); }
        }
      }
    }
    const bf = player.battlefield();
    const bad = bf.units.filter((u) => !Number.isFinite(u.position.x) || !Number.isFinite(u.position.y)).length;
    return bad ? `drawn, ${bad} units at non-finite positions, time ${bf.elapsedTime}` : `drawn ok (time ${bf.elapsedTime}, duration ${player.duration})`;
  } catch (e) {
    return `THROWS: ${(e as Error).message.split('\n')[0]}`;
  } finally { player.dispose(); }
}

(async () => {
  const base = record('control', 20);
  const baseB = record('base', 10);
  check('base replay draws', /drawn ok/.test(await draw(await decodeReplay(await encodeReplay(base)))));
  const heroIdx = base.header.units.findIndex((u: any) => u.type === UnitType.HERO);
  type Edit = [string, (r: any) => void, 'refuse' | 'either'];
  const edits: Edit[] = [
    ['unit faction 7', (r) => { r.header.units.forEach((u: any) => (u.faction = 7)); }, 'either'],
    ['unit type 9 (unknown)', (r) => { r.header.units.forEach((u: any) => (u.type = 9)); }, 'either'],
    ['unit type "hero" (string)', (r) => { r.header.units[heroIdx].type = 'hero'; }, 'either'],
    ['hero heroIndex 0 / -3 / 1e9', (r) => { const hs = r.header.units.filter((u: any) => u.type === UnitType.HERO); hs[0].heroIndex = 0; hs[1].heroIndex = -3; hs[2].heroIndex = 1e9; }, 'either'],
    ['unit maxHp 0', (r) => { r.header.units.forEach((u: any) => (u.maxHp = 0)); }, 'either'],
    ['unit maxHp null', (r) => { r.header.units.forEach((u: any) => (u.maxHp = null)); }, 'either'],
    ['hero sight -10', (r) => { r.header.units.forEach((u: any) => (u.sight = -10)); }, 'either'],
    ['hero charismaRadius -10', (r) => { r.header.units.forEach((u: any) => (u.charismaRadius = -10)); }, 'either'],
    ['objective point null', (r) => { r.header.objective.points[0] = null; }, 'refuse'],
    ['objective point without position', (r) => { delete r.header.objective.points[0].position; }, 'refuse'],
    ['base without position', (r) => { r.header.objective.bases = [{ faction: 0, maxHp: 100 }]; }, 'refuse'],
    ['frame holder 5 / "x"', (r) => { r.frames.forEach((f: any) => (f.objective.holders = [5, 'x', 2])); }, 'either'],
    ['frame scores {}', (r) => { r.frames.forEach((f: any) => (f.objective.scores = {})); }, 'either'],
    ['hero taskPoint "abc"', (r) => { r.frames.forEach((f: any) => f.heroes.forEach((h: any) => (h.taskPoint = 'abc'))); }, 'either'],
    ['hero taskPoint {x:null,y:null}', (r) => { r.frames.forEach((f: any) => f.heroes.forEach((h: any) => (h.taskPoint = { x: null, y: null }))); }, 'either'],
    ['hero taskPoint far off the map (1e7)', (r) => { r.frames.forEach((f: any) => f.heroes.forEach((h: any) => (h.taskPoint = { x: 1e7, y: -1e7 }))); }, 'either'],
    ['hero command regroupOne / via / unknown, commandTime changing every frame', (r) => { r.frames.forEach((f: any, i: number) => f.heroes.forEach((h: any, k: number) => { h.command = [{ type: 'regroupOne', at: { x: 5, y: 5 } }, { type: 'move', target: { x: 9, y: 9 }, via: [{ x: 1, y: 1 }, 'x', null] }, { type: 'zzz' }, 'move', 42][k % 5]; h.commandTime = i; })); }, 'either'],
    ['frame t in reverse order', (r) => { const ts = r.frames.map((f: any) => f.t).reverse(); r.frames.forEach((f: any, i: number) => (f.t = ts[i])); }, 'either'],
    ['frame t NaN (last frame)', (r) => { r.frames[r.frames.length - 1].t = NaN; }, 'either'],
    ['all frame t = 0', (r) => { r.frames.forEach((f: any) => (f.t = 0)); }, 'either'],
    ['no frames (frameCount 0)', (r) => { r.frames = []; }, 'either'],
    ['one frame with 0 units', (r) => { r.frames = [{ ...r.frames[0], idx: new Uint16Array(0), x: new Int16Array(0), y: new Int16Array(0), hp: new Uint16Array(0), state: new Uint8Array(0), courage: new Uint8Array(0), heroes: [] }]; }, 'either'],
    ['unit state 200', (r) => { r.frames.forEach((f: any) => f.state.fill(200)); }, 'either'],
    ['positions at Int16 extremes (off the map)', (r) => { r.frames.forEach((f: any) => { f.x.fill(32767); f.y.fill(-32768); }); }, 'either'],
    ['hp 0 for every unit (all dead but listed)', (r) => { r.frames.forEach((f: any) => f.hp.fill(0)); }, 'either'],
    ['version "abc" (string)', (r) => { r.header.version = 'abc'; }, 'refuse'],
    ['version 0', (r) => { r.header.version = 0; }, 'either'],
    ['version missing', (r) => { delete r.header.version; }, 'refuse'],
    ['objective.mode "zzz"', (r) => { r.header.objective.mode = 'zzz'; }, 'either'],
    ['timeLimit "abc"', (r) => { r.header.objective.timeLimit = 'abc'; }, 'either'],
  ];
  for (const [name, edit, want] of edits) {
    const r = clone(name.startsWith('base without') ? baseB : base);
    edit(r);
    let decoded: any = null, msg = '';
    try { decoded = await decodeReplay(await encodeReplay(r)); } catch (e) { msg = (e as Error).message; }
    if (!decoded) { check(`${name}: refused`, /replay/i.test(msg), msg); continue; }
    const res = await draw(decoded);
    check(`${name}: ${want === 'refuse' ? 'should be refused' : 'accepted, drawn without throwing'}`, want !== 'refuse' && !/THROWS/.test(res), `accepted; ${res}`);
  }
  // Bytes: JSON syntax error inside the header, gzip of garbage, a header length past the end
  const raw = async (bytes: Uint8Array) => decodeReplay(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).blob()).then(() => 'opened', (e) => (e as Error).message);
  const hdr = new TextEncoder().encode('{"format":"battle-replay",');
  const buf = new Uint8Array(4 + hdr.length); new DataView(buf.buffer).setUint32(0, hdr.length, true); buf.set(hdr, 4);
  const m1 = await raw(buf);
  check('header that is not JSON: refused with a replay message', /replay/i.test(m1), m1);
  const m2 = await raw(new Uint8Array([255, 255, 255, 127, 1, 2]));
  check('header length past the end: refused', /cut short/.test(m2), m2);
  const m3 = await raw(new Uint8Array(0));
  check('empty (gzip of nothing): refused', /cut short|replay/i.test(m3), m3);
  const nulls = new TextEncoder().encode('null');
  const b4 = new Uint8Array(8); new DataView(b4.buffer).setUint32(0, 4, true); b4.set(nulls, 4);
  const m4 = await raw(b4);
  check('header JSON null: refused with a replay message', /replay/i.test(m4), m4);
  console.log(failed ? `${failed} FAILED` : `ALL PASS (${passed})`);
})();
