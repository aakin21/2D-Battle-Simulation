// 2026-10-23 security fix: real panel HTML for the sanitizer test in the browser (sanitize.ts).
// A battle with fake AI answers (Jev + LLM west, LLM east, control points) drives the REAL Hud
// and AiPanel on index.html (fake DOM of ui-1012); the HTML of every element a replay keeps
// (PANEL_SELECTORS) is written to out/sec-panels.json at a few times.
import { writeFileSync } from 'node:fs';
import { battle, controllers, drive, json, jevAnswer, doc, settle } from './agents/ui-1012/lib';
import { AiPanel } from '../../src/ui/AiPanel';
import { Hud } from '../../src/ui/Hud';
import { PANEL_SELECTORS } from '../../src/replay/Replay';
import { Faction } from '../../src/types/types';

const stub: any = new Proxy({}, { get: () => () => undefined });
(async () => {
  const { sm, engine, cfg } = battle({ friendlyAI: 'jev+llm', enemyAI: 'llm', objective: 'control' });
  const reply = (side: string) => ({
    situation: `${side}: the enemy holds B2 & C3 with "3 heroes" <- watch out`,
    change: 'none',
    stance: 'aggressive',
    plan: `Long plan text for ${side}. `.repeat(20),
    orders: [
      { hero: 1, command: 'attack', reason: 'closest enemy is weak' },
      { hero: 2, command: 'move', place: 'D4', reason: 'take the point' },
      { hero: 3, command: 'hold', place: 'C3' },
    ],
  });
  const llm = (side: string) => async () => json({ text: JSON.stringify(reply(side)), model: 'claude-haiku-5-5', costUsd: 0.01, inputTokens: 10, outputTokens: 5, modelIds: ['claude-haiku-5-5'] });
  const jev = async (_u: string, init: any) => json(jevAnswer(JSON.parse(init.body)));
  const west = controllers(engine, sm, Faction.FRIENDLY, 'jev+llm', jev, llm('west'));
  const east = controllers(engine, sm, Faction.ENEMY, 'llm', jev, llm('east'));
  engine.setControllers([west.jev, west.llm, east.llm]);
  const sides = { west, east };
  const panel = new AiPanel();
  const hud = new Hud(engine, sm, stub);
  const panels: { t: number; key: string; html: string }[] = [];
  const snap = () => {
    for (const [key, sel] of Object.entries(PANEL_SELECTORS)) {
      const el = doc.querySelector(sel) as any;
      if (el) panels.push({ t: sm.getBattlefield().elapsedTime, key, html: el.innerHTML });
    }
  };
  const upd = () => {
    panel.update(sides as any, cfg, sm.getBattlefield().elapsedTime, sm.getHeroes(), sm);
    hud.update(cfg);
  };
  for (const s of [3, 10, 20]) {
    await drive(engine, sm, s, 0.1, upd);
    await settle();
    upd();
    snap();
  }
  writeFileSync(`${__dirname}/sec-panels.json`, JSON.stringify(panels));
  const empty = panels.filter((p) => !p.html).map((p) => p.key);
  console.log(`${panels.length} panels written (empty: ${empty.join(',') || 'none'}), ${panels.reduce((n, p) => n + p.html.length, 0)} chars`);
  process.exit(0);
})();
