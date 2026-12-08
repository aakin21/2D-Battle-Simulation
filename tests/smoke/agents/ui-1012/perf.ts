// Performance of the AI panels (2026-10-12): the page calls AiPanel.update every 100 ms (the UI
// refresh, not every frame); it rebuilds each column's HTML as a string and sets innerHTML when
// it differs. Measured here: update() cost with 2 sides × 5 heroes and long texts (the fake DOM
// does not parse in timing mode, so this is the panel's own work), and how often each column's
// innerHTML is rewritten per second of a real fight (1× speed: 10 refreshes per sim second).
import { battle, controllers, drive, json, jevAnswer, check, done, settle, stats, doc } from './lib';
import { AiPanel } from '../../../../src/ui/AiPanel';
import { Faction } from '../../../../src/types/types';

const LONG = (n: number, w = 'flank ') => w.repeat(Math.ceil(n / w.length)).slice(0, n);

(async () => {
  const { sm, engine, cfg, bf } = battle({ friendlyAI: 'jev+llm', enemyAI: 'jev+llm', heroesPerSide: 5, warriorCount: 300 }, 17);
  const jevFetch = async (_u: string, init: any) => json(jevAnswer(JSON.parse(init.body), { model: 'jev-1.13.0' }));
  const llmFetch = async () => json({
    text: JSON.stringify({
      situation: LONG(5000, 'enemy masses near the centre; '),
      change: 'x', stance: 'aggressive', plan: LONG(5000, 'push through the middle then turn north; '),
      orders: [
        ...[1, 2, 3, 4, 5].map((hero) => ({ hero, command: 'attack', reason: LONG(400, 'their line is thin here; ') })),
        ...Array.from({ length: 10 }, (_, i) => ({ hero: 10 + i, command: 'move', place: LONG(200, 'Z') })),
      ],
    }),
    costUsd: 0.01,
  });
  const west = controllers(engine, sm, Faction.FRIENDLY, 'jev+llm', jevFetch, llmFetch);
  const east = controllers(engine, sm, Faction.ENEMY, 'jev+llm', jevFetch, llmFetch);
  engine.setControllers([west.jev, west.llm, east.jev, east.llm]);
  const sides = { west, east };
  const panel = new AiPanel();
  const mainW = doc.getElementById('ai-col-west')!.querySelector('.ai-col-main')!;
  const mainE = doc.getElementById('ai-col-east')!.querySelector('.ai-col-main')!;
  mainW.key = 'west';
  mainE.key = 'east';
  stats.parse = false; // timing mode: innerHTML stored, not parsed

  const times: number[] = [];
  const perSecond: number[] = [];
  let lastSec = 0;
  let writesAtSec = 0;
  const SECONDS = 150;
  await drive(engine, sm, SECONDS, 0.1, () => {
    const t = performance.now();
    panel.update(sides, cfg, bf.elapsedTime, sm.getHeroes(), sm);
    times.push(performance.now() - t);
    const sec = Math.floor(bf.elapsedTime + 1e-9);
    if (sec !== lastSec) {
      const w = (stats.writesByKey.get('west') ?? 0) + (stats.writesByKey.get('east') ?? 0);
      perSecond.push(w - writesAtSec);
      writesAtSec = w;
      lastSec = sec;
    }
  });
  await settle();
  const sorted = [...times].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const wW = stats.writesByKey.get('west') ?? 0;
  const wE = stats.writesByKey.get('east') ?? 0;
  const sizeW = mainW.innerHTML.length;
  const alive = sm.getHeroes().length;
  console.log(`INFO  ${times.length} updates over ${SECONDS} s (10 per sim second): update() mean ${mean.toFixed(3)} ms, p95 ${q(0.95).toFixed(3)} ms, max ${q(1).toFixed(2)} ms`);
  console.log(`INFO  innerHTML rewrites: west ${wW} (${(wW / SECONDS).toFixed(1)}/s), east ${wE} (${(wE / SECONDS).toFixed(1)}/s); per sim second (both columns) median ${[...perSecond].sort((a, b) => a - b)[perSecond.length >> 1]}, max ${Math.max(...perSecond)}; west column HTML ${(sizeW / 1024).toFixed(1)} KB; ${(stats.innerHtmlChars / 1024 / 1024 / SECONDS).toFixed(2)} MB of HTML written per sim second`);
  console.log(`INFO  ${alive} heroes alive at the end; result ${JSON.stringify(engine.getResult()?.reason ?? null)}`);
  check('update() under 1 ms on average (2 sides × 5 heroes, long texts)', mean < 1, `${mean.toFixed(3)} ms`);
  check('update() never above 8 ms (half a frame)', q(1) < 8, `max ${q(1).toFixed(2)} ms (first refreshes include groupStats)`);

  // The same with nothing changing: the panel must not rewrite a column whose text is unchanged
  stats.writesByKey.clear();
  engine.pause();
  for (let i = 0; i < 50; i++) panel.update(sides, cfg, bf.elapsedTime, sm.getHeroes(), sm);
  const idle = (stats.writesByKey.get('west') ?? 0) + (stats.writesByKey.get('east') ?? 0);
  check('paused, nothing changes: no rewrites', idle === 0, `${idle} rewrites in 50 refreshes`);
  done();
})();
