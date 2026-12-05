// Classic mode over a long session (Phase 1 behaviour, D19, measured only): waves never stop, so
// how many units are there after 20 minutes of game time, and what does a frame cost then?
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { DEFAULT_CONFIG } from '../../src/types/types';
(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
for (const mult of [1, 10]) {
  let s = 99;
  Math.random = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  engine.applyConfig({ ...DEFAULT_CONFIG, waveMultiplier: mult });
  engine.restart();
  const bf = sm.getBattlefield();
  const wall0 = Date.now();
  const marks: string[] = [];
  for (let t = 0, k = 0; t < 1200 && Date.now() - wall0 < 240_000; t += 0.1, k++) {
    const t0 = performance.now();
    engine.update(0.1);
    const ms = performance.now() - t0;
    bf.elapsedTime += 0.1;
    if (k % 3000 === 2999) marks.push(`${Math.round(bf.elapsedTime / 60)} min: ${bf.units.length} units (wave ${bf.waveNumber}), ${ms.toFixed(1)} ms/step`);
  }
  console.log(`waves x${mult}: ${marks.join('; ')}${Date.now() - wall0 >= 240_000 ? ' (stopped after 4 min of wall time)' : ''}`);
}
