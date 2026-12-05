// Rendering in node with a fake canvas (fakedom.ts): (A) drawing must never change the
// simulation: same seed with no renderer, renderer with FX off and with FX on must give the same
// battlefield; (B) drawing never throws across modes, toggles, zoom levels, sizes and odd
// states; (C) effect state stays bounded and in step with the units.
// Build: esbuild render.ts --bundle --platform=node --loader:.png=empty --outfile=out/render.js
import './fakedom';
import { createHash } from 'node:crypto';
import { Renderer } from '../../src/rendering/Renderer';
import { MinimapRenderer } from '../../src/rendering/MinimapRenderer';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, DEFAULT_CONFIG, Faction, Objective, SimConfig } from '../../src/types/types';
import { LlmController } from '../../src/ai/LlmController';
import { JevController } from '../../src/ai/JevController';
import { STEPS_PER_SECOND } from '../../src/engine/Rules';
// A frame of a 30 Hz display at 1x: two fixed steps (SIM_STEP, 1/60 s), then the drawing, as the
// browser's loop runs it (until P9 one step of 1/30 s per frame)
const STEPS_PER_FRAME = STEPS_PER_SECOND / 30;

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
console.warn = () => {}; // "sprites not loaded" etc.: images never load here

const realRandom = Math.random;
function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashOf = (sm: StateManager) => {
  const bf = sm.getBattlefield();
  return createHash('sha256').update(JSON.stringify({ u: bf.units, o: bf.objective, s: bf.stats, w: bf.waveNumber })).digest('hex').slice(0, 12);
};

type Draw = 'none' | 'fx-off' | 'fx-on';
function run(config: SimConfig | 'stress', draw: Draw, seconds: number, s: number) {
  Math.random = realRandom;
  const renderer = new Renderer('battleCanvas');
  const minimap = new MinimapRenderer('minimapCanvas');
  renderer.resize(1200, 800);
  minimap.setViewSize(1200, 800);
  renderer.setEffectsEnabled(draw === 'fx-on');
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, renderer, minimap) as any;
  seed(s); // after the renderer exists, as in the page (it is created at load)
  if (config === 'stress') engine.restartStressTest();
  else { engine.applyConfig(config); engine.restart(); }
  renderer.clearTerrainCache(); // the UI does this on every start and restart
  const bf = sm.getBattlefield();
  const dt = 1 / 30;
  for (let t = 0; t < seconds; t += dt) {
    if (engine.getResult()) break;
    for (let k = 0; k < STEPS_PER_FRAME && !engine.getResult(); k++) engine.step();
    if (draw !== 'none') {
      renderer.render(bf);
      minimap.render(bf, renderer.getCamera(), renderer.getTerrainArt());
    }
  }
  return { hash: hashOf(sm), sm, renderer, engine };
}

// --- A: drawing must not change the simulation ---
const fixed = decodeGrid(FIXED_MAP)!;
const cases: Array<[string, SimConfig | 'stress', number]> = [
  ['classic default (waves)', DEFAULT_CONFIG, 90],
  ['battle elimination, rule east', { ...BATTLE_CONFIG, presetGrid: fixed }, 120],
  ['battle control, rule east', { ...BATTLE_CONFIG, objective: 'control', presetGrid: fixed }, 120],
  ['stress', 'stress', 15],
];
for (const [name, config, seconds] of cases) {
  const none = run(config, 'none', seconds, 99).hash;
  const off = run(config, 'fx-off', seconds, 99).hash;
  const on = run(config, 'fx-on', seconds, 99).hash;
  check(`A: ${name}: same result with no drawing, FX off and FX on`, none === off && off === on, `none ${none}, FX off ${off}, FX on ${on}`);
}

// --- A2: attaching AI layers must not draw from the simulation's randomness either ---
{
  Math.random = realRandom;
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, new Renderer('c3'), new MinimapRenderer('m3')) as any;
  engine.applyConfig({ ...BATTLE_CONFIG, friendlyAI: 'jev+llm', enemyAI: 'jev+llm' });
  engine.restart();
  let draws = 0;
  Math.random = () => { draws++; return realRandom(); };
  const never = (() => new Promise<Response>(() => {})) as typeof fetch;
  const jev = new JevController(engine, sm, Faction.FRIENDLY, { fetchFn: never });
  const llm = new LlmController(engine, sm, Faction.ENEMY, { fetchFn: never, jevAssessment: (i) => jev.assessmentFor(i) });
  engine.setControllers([jev, llm]);
  engine.step(); // first tick sends both requests
  engine.setControllers([]);
  Math.random = realRandom;
  check('A2: creating, ticking and disposing Jev and LLM controllers draws nothing from Math.random', draws === 0, `${draws} draws`);
}

// --- B: drawing never throws ---
const errors: string[] = [];
function tryDraw(label: string, fn: () => void) {
  try { fn(); } catch (e: any) { errors.push(`${label}: ${e?.stack?.split('\n').slice(0, 3).join(' | ') ?? e}`); }
}
{
  Math.random = realRandom;
  const renderer = new Renderer('battleCanvas2');
  const minimap = new MinimapRenderer('minimapCanvas2');
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, renderer, minimap) as any;
  const draw = () => { renderer.render(sm.getBattlefield()); minimap.render(sm.getBattlefield(), renderer.getCamera(), renderer.getTerrainArt()); };
  const step = (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 30) { for (let k = 0; k < STEPS_PER_FRAME && !engine.getResult(); k++) engine.step(); draw(); } };

  // Before any restart: the page draws the backdrop run straight after load
  tryDraw('backdrop before restart', () => { sm.reset(DEFAULT_CONFIG); draw(); });
  const configs: Array<[string, SimConfig | 'stress']> = [
    ['classic', DEFAULT_CONFIG], ['stress', 'stress'],
    ...(['elimination', 'control', 'base'] as Objective[]).map((o) => [`battle ${o}`, { ...BATTLE_CONFIG, objective: o }] as [string, SimConfig]),
    ['battle 0 soldiers', { ...BATTLE_CONFIG, warriorCount: 0 }],
  ];
  for (const [name, config] of configs) {
    for (const fx of [true, false]) {
      for (const debug of [false, true]) {
        tryDraw(`${name} fx=${fx} debug=${debug}`, () => {
          renderer.setEffectsEnabled(fx);
          renderer.setDebugMode(debug);
          renderer.setBarsMode(debug ? 'all' : 'smart');
          if (config === 'stress') engine.restartStressTest();
          else { engine.applyConfig(config); engine.restart(); }
          renderer.clearTerrainCache();
          minimap.clearTerrainCache();
          step(config === 'stress' ? 3 : 8);
          // Zoom all the way in and out around corners, pan past the edges, select a unit
          for (let i = 0; i < 40; i++) renderer.zoomAt(1, 0, 0);
          step(0.2);
          renderer.pan(-1e6, -1e6); step(0.1);
          renderer.pan(1e6, 1e6); step(0.1);
          for (let i = 0; i < 80; i++) renderer.zoomAt(-1, 600, 400);
          const u = sm.getBattlefield().units[0];
          renderer.setSelectedUnit(u?.id ?? 'nobody');
          renderer.centerOn(75, 75, true); step(1);
          renderer.setSelectedUnit('unit_that_does_not_exist'); step(0.1);
        });
      }
    }
  }
  // Odd sizes and states
  tryDraw('resize 1x1', () => { renderer.resize(1, 1); minimap.setViewSize(1, 1); step(0.5); });
  tryDraw('resize 0x0 and negative', () => { renderer.resize(0, 0); renderer.resize(-50, -50); step(0.2); });
  tryDraw('resize 5000x3000', () => { renderer.resize(5000, 3000); minimap.setViewSize(5000, 3000); step(0.5); });
  tryDraw('zoom/pan with NaN', () => { renderer.zoomAt(NaN, NaN, NaN); renderer.pan(NaN, NaN); renderer.centerOn(NaN, NaN); step(0.2); });
  tryDraw('all units removed', () => { engine.applyConfig(BATTLE_CONFIG); engine.restart(); for (const u of [...sm.getBattlefield().units]) sm.removeUnit(u.id); step(0.5); });
  tryDraw('match ended (paused) for a while', () => { engine.applyConfig({ ...BATTLE_CONFIG, warriorCount: 0 }); engine.restart(); step(1); });
  tryDraw('portrait of each unit type', () => {
    engine.applyConfig(BATTLE_CONFIG); engine.restart();
    const target: any = (globalThis as any).document.createElement('canvas').getContext('2d');
    for (const u of sm.getBattlefield().units.slice(0, 20)) renderer.drawPortrait(target, u);
  });
  const cam = renderer.getCamera();
  check('B: drawing never throws (backdrop, every mode × FX × debug, zoom/pan extremes, odd sizes, empty field)', errors.length === 0, errors.slice(0, 3).join(' || '));
  check('B: camera stays finite after NaN zoom/pan/center', Number.isFinite(cam.x) && Number.isFinite(cam.y) && Number.isFinite(cam.zoom) && cam.zoom > 0, JSON.stringify(cam));
}

// --- C: effect state stays bounded and follows the units ---
{
  const r = run('stress', 'fx-on', 40, 5);
  const fx = (r.renderer as any).effects;
  const units = r.sm.getBattlefield().units.length;
  check('C: one animation snapshot per living unit after 40 s of stress mode', fx.snapshots.size === units, `snapshots ${fx.snapshots.size}, units ${units}`);
  check('C: hit flashes only for units that exist', [...fx.flashes.keys()].every((id: string) => r.sm.getUnitById(id)), `${fx.flashes.size} flashes`);
  const r2 = run({ ...BATTLE_CONFIG, presetGrid: fixed }, 'fx-on', 60, 6);
  r2.engine.restart();
  r2.renderer.clearTerrainCache();
  const fx2 = (r2.renderer as any).effects;
  check('C: a restart clears the effects (no corpses or blood from the last match)', fx2.snapshots.size === 0 && fx2.corpses.pool.size === 0, `snapshots ${fx2.snapshots.size}, corpses ${fx2.corpses.pool.size}`);
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
