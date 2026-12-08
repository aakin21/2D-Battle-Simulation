// Match log (2026-10-12): the new fields (order reasons, model ids, exchanges) are in it, it
// always serialises (no cycles, no silently lost numbers), and how big a long match gets: both
// sides Jev + LLM for the full 500 s (fake answers: everyone holds, so the time limit ends it),
// ~125 Jev and ~25 LLM exchanges per side. `node out/matchlog.js 572` for the author's army size.
import { battle, controllers, drive, json, jevAnswer, check, done, settle } from './lib';
import { MatchLog } from '../../../../src/ui/MatchLog';
import { AiPanel } from '../../../../src/ui/AiPanel';
import { Faction } from '../../../../src/types/types';

const soldiers = Number(process.argv[2] ?? 300);

(async () => {
  const t0 = performance.now();
  const { sm, engine, cfg, bf } = battle({ friendlyAI: 'jev+llm', enemyAI: 'jev+llm', warriorCount: soldiers, objective: 'elimination' }, 13);
  const jevFetch = async (_u: string, init: any) => json(jevAnswer(JSON.parse(init.body), { pick: (_h, keys) => (keys.includes('hold') ? 'hold' : keys[0]), model: 'jev-1.13.0' }));
  let n = 0;
  const llmFetch = async (_u: string, init: any) => {
    const side = JSON.parse(init.body).side;
    n++;
    const orders = [1, 2, 3].map((hero) => ({ hero, command: 'hold', reason: `keep the ${side} line at hero ${hero}; report ${n} (a reason of about this length)` }));
    const text = JSON.stringify({ situation: 'Both armies hold their ground; no contact yet. '.repeat(3), change: 'none', stance: 'defensive', plan: 'Hold, wait for the enemy to come into range, then counter. '.repeat(2), orders });
    return json({ text, model: 'haiku', costUsd: 0.004, inputTokens: 5200, outputTokens: 310, cacheReadTokens: 4000, apiMs: 4100, modelIds: ['claude-haiku-5-5'] });
  };
  const west = controllers(engine, sm, Faction.FRIENDLY, 'jev+llm', jevFetch, llmFetch);
  const east = controllers(engine, sm, Faction.ENEMY, 'jev+llm', jevFetch, llmFetch);
  engine.setControllers([west.jev, west.llm, east.jev, east.llm]);
  const sides = { west, east };
  const log = new MatchLog(cfg, 'random', sides);
  const panel = new AiPanel();
  let ui = 0;
  await drive(engine, sm, 520, 0.1, () => {
    log.sample(sm);
    if (++ui % 10 === 0) panel.update(sides, cfg, bf.elapsedTime, sm.getHeroes(), sm); // keeps the request log in step, as the page does
  });
  await settle();
  const result = engine.getResult();
  const simMs = performance.now() - t0;

  const tb = performance.now();
  const built = log.build(sm, result, engine.getError());
  let text = '';
  let threw = '';
  try { text = JSON.stringify(built, null, 2); } catch (e) { threw = String(e); }
  const ms = performance.now() - tb;
  check('match ran to the time limit', !!result && result.reason !== undefined && Math.round(result.time) >= 499, `result ${JSON.stringify(result && { reason: result.reason, time: result.time })}, ${(simMs / 1000).toFixed(1)} s to simulate`);
  check('JSON.stringify does not throw', !threw, threw);
  const counts = `west: Jev ${west.jev!.exchanges.length} / LLM ${west.llm!.exchanges.length}, east: Jev ${east.jev!.exchanges.length} / LLM ${east.llm!.exchanges.length}`;
  const kb = (s: number) => `${(s / 1024 / 1024).toFixed(2)} MB`;
  const compact = JSON.stringify(built).length;
  console.log(`INFO  ${soldiers}/side, ${counts}; log ${kb(text.length)} as downloaded (indent 2), ${kb(compact)} without indentation; build + stringify ${ms.toFixed(0)} ms`);
  const part = (o: unknown) => JSON.stringify(o, null, 2).length;
  const a: any = built.ai;
  console.log(`INFO  parts: timeline ${kb(part(built.timeline))}, west jev exchanges ${kb(part(a.west.jev.exchanges))}, west llm exchanges ${kb(part(a.west.llm.exchanges))}, west llm decisions ${kb(part(a.west.llm.decisions))}, west jev decisions ${kb(part(a.west.jev.decisions))}, rulebooks ${kb(part(a.west.jev.rulebook) + part(a.west.llm.rulebook))}`);
  const oneJev = part(a.west.jev.exchanges[5]);
  const oneLlm = part(a.west.llm.exchanges[5]);
  console.log(`INFO  one Jev exchange ${(oneJev / 1024).toFixed(1)} KB, one LLM exchange ${(oneLlm / 1024).toFixed(1)} KB (indented)`);
  check('log of a full 500 s match stays under 10 MB', text.length < 10 * 1024 * 1024, kb(text.length));

  // New fields
  const d = a.west.llm.decisions[1];
  check('LLM decisions carry the order reasons', d.orders.some((o: string) => /\(keep the west line/.test(o)), d.orders[0]);
  check('LLM decisions carry usage with the model ids', d.usage?.modelIds?.[0] === 'claude-haiku-5-5', JSON.stringify(d.usage));
  check('LLM exchanges with request and answer', a.west.llm.exchanges.length > 20 && a.west.llm.exchanges[1].response?.text?.includes('stance'), `${a.west.llm.exchanges.length}`);
  check('LLM rulebook kept once', typeof a.west.llm.rulebook === 'string' && !a.west.llm.exchanges.some((x: any) => 'system' in (x.request ?? {})));
  // Jev's game_rules is an object built anew for every request (jevGameRules), so it is never the
  // same object as the first request's
  let repeated = 0;
  let repeatedBytes = 0;
  for (const side of ['west', 'east'])
    for (const x of a[side].jev.exchanges.slice(1)) {
      const r = x.request?.state?.game_rules;
      if (r !== '(same as rulebook)') { repeated++; repeatedBytes += JSON.stringify(r, null, 2).length + 4; }
    }
  const total = a.west.jev.exchanges.length + a.east.jev.exchanges.length - 2;
  check('Jev exchanges: game rules kept once (later requests say "(same as rulebook)")', repeated === 0, `${repeated} of ${total} later requests repeat the full rules: ${kb(repeatedBytes)} of the ${kb(text.length)} log (${((100 * repeatedBytes) / text.length).toFixed(0)}%); game_rules is ${typeof a.west.jev.rulebook}`);
  check('Jev decisions carry model, tokens, tries', a.west.jev.decisions[0].model === 'jev-1.13.0' && a.west.jev.decisions[0].inputTokens === 3000, JSON.stringify(a.west.jev.decisions[0]));
  check('settings name the models', built.settings && (built.settings as any).westModel === 'haiku' && (built.settings as any).eastModel === 'opus', JSON.stringify(built.settings));

  // Numbers JSON cannot hold (NaN, ±Infinity) are written as null without a word
  const lost: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === 'number' && !Number.isFinite(v)) lost.push(`${path}=${v}`);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(built, '');
  const kinds = [...new Set(lost.map((p) => p.replace(/\.\d+(?=\.|=)/g, '[]')))];
  check('no NaN or Infinity silently turned into null', lost.length === 0, `${lost.length} values: ${kinds.slice(0, 6).join(', ')}`);

  // Cycles: an exchange whose answer refers to itself cannot come from JSON, but a request object
  // could hold engine objects; every request and answer must serialise on its own
  let bad = 0;
  for (const s of [west, east]) for (const c of [s.jev!, s.llm!]) for (const x of c.exchanges) { try { JSON.stringify(x); } catch { bad++; } }
  check('every exchange serialises on its own', bad === 0, `${bad}`);
  done();
})();
