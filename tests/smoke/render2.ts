// Drawing with the art loaded (pass 5): unit sprites, terrain art and objective art take their
// real paths (images "load" with their real sizes in fakedom.ts; pixels read as zeros). Every
// mode with FX on, zoomed out and fully in (sprites), debug and all bars, base and control art;
// no exception, and the simulation stays identical to a run without drawing.
// Build: esbuild render2.ts --bundle --platform=node --loader:.png=dataurl
import './fakedom';
import { createHash } from 'node:crypto';
import { Renderer } from '../../src/rendering/Renderer';
import { MinimapRenderer } from '../../src/rendering/MinimapRenderer';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { BATTLE_CONFIG, DEFAULT_CONFIG, GRID_SIZE, Objective, SimConfig, TerrainType } from '../../src/types/types';
import { STEPS_PER_SECOND } from '../../src/engine/Rules';
// A frame of a 30 Hz display at 1x: two fixed steps (SIM_STEP, 1/60 s), then the drawing, as the
// browser's loop runs it (until P9 one step of 1/30 s per frame)
const STEPS_PER_FRAME = STEPS_PER_SECOND / 30;

(globalThis as any).__fakeImagesLoad = true;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const warnings: string[] = [];
console.warn = (...a: unknown[]) => warnings.push(a.map(String).join(' '));
const realRandom = Math.random;
function seed(s: number): void {
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

async function main() {
  const renderer = new Renderer('battleCanvas');
  const minimap = new MinimapRenderer('minimapCanvas');
  renderer.resize(1400, 900);
  minimap.setViewSize(1400, 900);
  for (let i = 0; i < 10; i++) await settle();
  const r: any = renderer;
  check('art loaded: unit sprites, terrain art, objective art', r.unitSprites.isReady?.() !== false && r.terrainArt.isReady() && r.objectiveArt.isReady(), `sprites=${r.unitSprites.isReady?.()} terrain=${r.terrainArt.isReady()} objectives=${r.objectiveArt.isReady()}; warnings: ${warnings.slice(0, 2).join(' | ')}`);

  const errors: string[] = [];
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, renderer, minimap) as any;
  const draw = () => { renderer.render(sm.getBattlefield()); minimap.render(sm.getBattlefield(), renderer.getCamera(), renderer.getTerrainArt()); };
  const step = (seconds: number) => { for (let t = 0; t < seconds; t += 1 / 30) { for (let k = 0; k < STEPS_PER_FRAME && !engine.getResult(); k++) engine.step(); draw(); } };
  const configs: Array<[string, SimConfig | 'stress']> = [
    ['classic', DEFAULT_CONFIG], ['stress', 'stress'],
    ...(['elimination', 'control', 'base'] as Objective[]).map((o) => [`battle ${o}`, { ...BATTLE_CONFIG, objective: o }] as [string, SimConfig]),
  ];
  for (const [name, config] of configs) {
    for (const debug of [false, true]) {
      try {
        renderer.setEffectsEnabled(true);
        renderer.setDebugMode(debug);
        renderer.setBarsMode(debug ? 'all' : 'smart');
        if (config === 'stress') engine.restartStressTest();
        else { engine.applyConfig(config); engine.restart(); }
        renderer.clearTerrainCache();
        minimap.clearTerrainCache();
        step(config === 'stress' ? 2 : 6);
        for (let i = 0; i < 40; i++) renderer.zoomAt(1, 700, 450); // fully in: sprites
        step(1);
        const u = sm.getBattlefield().units.find((x) => x.unitType === 1) ?? sm.getBattlefield().units[0];
        if (u) { renderer.setSelectedUnit(u.id); renderer.centerOn(u.position.x, u.position.y); }
        step(1);
        for (let i = 0; i < 80; i++) renderer.zoomAt(-1, 700, 450);
        step(0.5);
      } catch (e: any) {
        errors.push(`${name} debug=${debug}: ${e?.stack?.split('\n').slice(0, 3).join(' | ') ?? e}`);
      }
    }
  }
  check('drawing with the art never throws (every mode, zoomed out and in, debug, all bars)', errors.length === 0, errors.slice(0, 2).join(' || '));
  check('terrain art was built for the map', renderer.getTerrainArt() !== null);

  // Terrain art for extreme maps: one terrain everywhere, a wall of mountains, a checkerboard
  {
    const fill = (t: number) => Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(t));
    const wall = fill(TerrainType.OPEN); for (let y = 0; y < GRID_SIZE; y++) for (let x = 73; x < 77; x++) wall[y][x] = TerrainType.MOUNTAIN;
    const checker = Array.from({ length: GRID_SIZE }, (_, y) => Array.from({ length: GRID_SIZE }, (_, x) => ((x + y) % 4) as TerrainType));
    const maps: Record<string, TerrainType[][]> = { 'all open': fill(TerrainType.OPEN), 'all forest': fill(TerrainType.FOREST), 'all swamp': fill(TerrainType.SWAMP), 'all mountain': fill(TerrainType.MOUNTAIN), 'a wall': wall, 'checkerboard of all four': checker };
    const bad: string[] = [];
    for (const [name, grid] of Object.entries(maps)) {
      try {
        engine.applyConfig({ ...BATTLE_CONFIG, objective: 'base', presetGrid: grid });
        engine.restart();
        renderer.clearTerrainCache(); minimap.clearTerrainCache();
        step(0.5);
        if (renderer.getTerrainArt() === null) bad.push(`${name}: no art`);
      } catch (e: any) { bad.push(`${name}: ${e?.message ?? e}`); }
    }
    check('terrain art for extreme maps (one terrain, a wall, a checkerboard of all four)', bad.length === 0, bad.join('; '));
  }

  // The art must not change the simulation either
  const hashOf = () => createHash('sha256').update(JSON.stringify(sm.getBattlefield().units)).digest('hex').slice(0, 12);
  const run = (drawing: boolean) => {
    Math.random = realRandom;
    seed(31337);
    engine.applyConfig({ ...BATTLE_CONFIG });
    engine.restart();
    renderer.clearTerrainCache();
    for (let i = 0; i < 40; i++) renderer.zoomAt(1, 700, 450);
    const bf = sm.getBattlefield();
    for (let t = 0; t < 60 && !engine.getResult(); t += 1 / 30) { for (let k = 0; k < STEPS_PER_FRAME && !engine.getResult(); k++) engine.step(); if (drawing) draw(); }
    return hashOf();
  };
  const plain = run(false);
  const drawn = run(true);
  check('same seed: no drawing and drawing with sprites and art give the same battle', plain === drawn, `${plain} / ${drawn}`);

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
