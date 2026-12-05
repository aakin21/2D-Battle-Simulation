// Panel states (2026-10-12): no AI side, one, both; new `sides` between matches; dead heroes;
// layer failures (rule fallback, both layers of a side stopped); no answer yet; a pending request
// in paused AI timing; odd times. Real controllers with fake fetch, real AiPanel on index.html.
import { battle, controllers, drive, json, jevAnswer, doc, check, done, settle, heroesOf } from './lib';
import { AiPanel } from '../../../../src/ui/AiPanel';
import { Faction } from '../../../../src/types/types';

const col = (side: 'west' | 'east') => doc.getElementById(`ai-col-${side}`)!;
const main = (side: 'west' | 'east') => col(side).querySelector('.ai-col-main')!;
const logList = (side: 'west' | 'east') => col(side).querySelector('.ai-log-list')!;
const logCount = (side: 'west' | 'east') => col(side).querySelector('.ai-log-count')!.textContent;
const two = () => doc.getElementById('side-panel')!.classList.contains('ai-two');
const status = (side: 'west' | 'east') => main(side).querySelectorAll('.ai-status').map((e) => e.textContent);
const okJev = async (_u: string, init: any) => json(jevAnswer(JSON.parse(init.body)));
const okLlm = async () => json({ text: JSON.stringify({ situation: 's', stance: 'aggressive', plan: 'p', orders: [{ hero: 1, command: 'attack', reason: 'r' }, { hero: 2, command: 'regroup', reason: 'r2' }] }) });
const refused = async () => json({ error: 'nope' }, 401);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const panel = new AiPanel();

  // 1. No AI side, one side, both
  {
    const b = battle({ friendlyAI: 'none', enemyAI: 'none' });
    panel.update({ west: {}, east: {} }, b.cfg, 0, b.sm.getHeroes(), b.sm);
    check('no AI side: both columns hidden, one column', col('west').hidden && col('east').hidden && !two());
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'llm', okJev, okLlm);
    panel.update({ west: w, east: {} }, b.cfg, 0, b.sm.getHeroes(), b.sm);
    check('west only: west shown, east hidden, one column', !col('west').hidden && col('east').hidden && !two());
    const e = controllers(b.engine, b.sm, Faction.ENEMY, 'jev+llm', okJev, okLlm);
    panel.update({ west: {}, east: e }, b.cfg, 0, b.sm.getHeroes(), b.sm);
    check('east only: east shown, west hidden', col('west').hidden && !col('east').hidden && !two());
    panel.update({ west: w, east: e }, b.cfg, 0, b.sm.getHeroes(), b.sm);
    check('both: two columns (ai-two)', !col('west').hidden && !col('east').hidden && two());
    // Before the first tick (t = 0, nextDecisionAt 0): what the status line says
    const s = status('east');
    check('t=0 before any request: the status names a request time, not an answer time', !s.some((t) => /first answer in 0 s/.test(t)), JSON.stringify(s));
  }

  // 2. New `sides` between matches: logs cleared, hidden columns
  {
    const a = battle({ friendlyAI: 'jev+llm', enemyAI: 'jev+llm' }, 11);
    const wa = controllers(a.engine, a.sm, Faction.FRIENDLY, 'jev+llm', okJev, okLlm);
    const ea = controllers(a.engine, a.sm, Faction.ENEMY, 'jev+llm', okJev, okLlm);
    a.engine.setControllers([wa.jev, wa.llm, ea.jev, ea.llm]);
    const sa = { west: wa, east: ea };
    await drive(a.engine, a.sm, 9, 0.1, () => panel.update(sa, a.cfg, a.bf.elapsedTime, a.sm.getHeroes(), a.sm));
    await settle();
    panel.update(sa, a.cfg, a.bf.elapsedTime, a.sm.getHeroes(), a.sm);
    const nW = logList('west').childElementCount;
    const nE = logList('east').childElementCount;
    check('match A: both logs filled, each with its own side only', nW === wa.jev!.exchanges.length + wa.llm!.exchanges.length && nE === ea.jev!.exchanges.length + ea.llm!.exchanges.length, `west ${nW}, east ${nE}`);
    // match B: east only
    a.engine.restart();
    const eb = controllers(a.engine, a.sm, Faction.ENEMY, 'llm', okJev, okLlm);
    a.engine.setControllers([eb.llm]);
    const sb = { west: {}, east: eb };
    await drive(a.engine, a.sm, 1, 0.1);
    await settle();
    panel.update(sb, a.cfg, a.bf.elapsedTime, a.sm.getHeroes(), a.sm);
    check('match B (east only): west hidden, one column', col('west').hidden && !two());
    check('match B: east log holds only match B entries', logList('east').childElementCount === eb.llm!.exchanges.length && logCount('east') === String(eb.llm!.exchanges.length), `${logList('east').childElementCount} entries, count ${logCount('east')}`);
    const stale = logList('west').childElementCount;
    check('match B: the hidden west log keeps no entries of match A (memory)', stale === 0, `${stale} old entries (with their controllers) kept in the hidden column`);
    // match C: west again
    a.engine.restart();
    const wc = controllers(a.engine, a.sm, Faction.FRIENDLY, 'llm', okJev, okLlm);
    a.engine.setControllers([wc.llm]);
    const sc = { west: wc, east: {} };
    await drive(a.engine, a.sm, 1, 0.1);
    await settle();
    panel.update(sc, a.cfg, a.bf.elapsedTime, a.sm.getHeroes(), a.sm);
    check('match C (west again): west log holds only match C entries', logList('west').childElementCount === wc.llm!.exchanges.length && logCount('west') === String(wc.llm!.exchanges.length), `${logList('west').childElementCount} entries, count ${logCount('west')}`);
    check('match C: header names the new layers', main('west').querySelector('.army-who')?.textContent === 'LLM Haiku', main('west').querySelector('.army-who')?.textContent);
  }

  // 3. Dead hero: killed and removed in the same step
  {
    const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'none' }, 5);
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', okJev, okLlm);
    b.engine.setControllers([w.jev, w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 5, 0.1);
    await settle();
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const before = main('west').querySelectorAll('.ai-hero').length;
    const h2 = heroesOf(b.sm, Faction.FRIENDLY).find((h) => h.heroIndex === 2)!;
    h2.hp = 0;
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const deadShown = main('west').querySelectorAll('.ai-hero.dead').length;
    await drive(b.engine, b.sm, 0.1, 0.1);
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const after = main('west').querySelectorAll('.ai-hero').length;
    const text = main('west').textContent;
    check('dead hero before removal: shown as dead', deadShown === 1, `${deadShown}`);
    check('dead hero after the step that removes it: still listed (as dead)', /Hero 2/.test(text), `${before} hero blocks before, ${after} after; "Hero 2" ${/Hero 2/.test(text) ? 'shown' : 'gone'}; the dead branch only shows between the hit and the removal (same step)`);
  }

  // 4. LLM-only side refused (401): heroes go to the rule layer
  {
    const b = battle({ friendlyAI: 'llm', enemyAI: 'none' }, 6);
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'llm', okJev, refused);
    b.engine.setControllers([w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 3, 0.1);
    await settle();
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const ctl = heroesOf(b.sm, Faction.FRIENDLY).map((h) => h.controller).join(',');
    const blocks = main('west').querySelectorAll('.ai-hero').length;
    check('LLM-only failure: heroes handed to the rule layer', ctl === 'rule,rule,rule', ctl);
    check('LLM-only failure: the panel still shows the heroes (now under rules)', blocks > 0, `${blocks} hero blocks; status ${JSON.stringify(status('west'))}`);
  }

  // 5. Jev + LLM side, both layers refused: who commands the heroes?
  {
    const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'none' }, 6);
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', refused, refused);
    b.engine.setControllers([w.jev, w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 30, 0.1);
    await settle();
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const hs = heroesOf(b.sm, Faction.FRIENDLY);
    const info = hs.map((h) => `${h.controller}/${h.command?.type ?? 'none'}`).join(', ');
    check('both layers stopped: both failures shown', !!w.jev!.failure && !!w.llm!.failure, `${w.jev!.failure} | ${w.llm!.failure}`);
    check('both layers of a side stopped: heroes handed to the rule layer', hs.every((h) => h.controller === 'rule'), `after 30 s: ${info}`);
    const now = main('west').querySelectorAll('.ai-kv').filter((e) => e.querySelector('.ai-k')?.textContent === 'now').map((e) => e.querySelector('.ai-src')?.textContent + ' | ' + e.textContent);
    check('both layers stopped: "now" line does not name the rule layer for AI heroes it does not run', !now.some((t) => t.startsWith('rules |')), JSON.stringify(now));
  }

  // 6. Jev answered, but with no usable choice (keys it was not offered): status line
  {
    const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'none' }, 8);
    const odd = async (_u: string, init: any) => json(jevAnswer(JSON.parse(init.body), { pick: () => 'charge' }));
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', odd, okLlm);
    b.engine.setControllers([w.jev, w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 9, 0.1);
    await settle();
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const jevLine = status('west').find((t) => t.startsWith('Jev')) ?? '';
    const answered = w.jev!.exchanges.filter((x) => x.response !== null).length;
    check('Jev answered without a usable choice: status does not say it has not answered yet', !/first answer/.test(jevLine), `${answered} answered requests in the log; status "${jevLine}"`);
  }

  // 7. Paused AI timing: the simulation stands still while the LLM thinks
  {
    const b = battle({ friendlyAI: 'llm', enemyAI: 'none', aiTiming: 'paused' }, 9);
    let release: () => void = () => {};
    const slow = () => new Promise<Response>((r) => { release = () => r(json({ text: JSON.stringify({ stance: 'defensive', plan: 'p', situation: 's', orders: [] }) })); });
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'llm', okJev, slow);
    b.engine.setControllers([w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 0.2, 0.1); // first request goes out at t=0, then the run waits
    const t0 = b.bf.elapsedTime;
    const seen: string[] = [];
    const start = performance.now();
    while (performance.now() - start < 2200) {
      await wait(100);
      // the UI refresh: the engine does not step while waiting (isWaitingForAI)
      if (!b.engine.isWaitingForAI()) break;
      panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
      seen.push(status('west')[0]);
    }
    release();
    await settle();
    const last = seen[seen.length - 1] ?? '';
    check('paused timing: the run really waits (sim time frozen)', b.bf.elapsedTime === t0 && b.engine.isWaitingForAI() === false, `t=${t0}`);
    check('paused timing: "thinking… N s" counts the wait (≥ 2 s after 2.2 s)', /thinking… [2-9]/.test(last), `after ${((performance.now() - start) / 1000).toFixed(1)} s of waiting: "${last}" (${new Set(seen).size} distinct texts in ${seen.length} refreshes)`);
  }

  // 8. Odd times given to update()
  {
    const b = battle({ friendlyAI: 'llm', enemyAI: 'none' }, 10);
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'llm', okJev, okLlm);
    b.engine.setControllers([w.llm]);
    const s = { west: w, east: {} };
    await drive(b.engine, b.sm, 3, 0.1);
    await settle();
    panel.update(s, b.cfg, NaN, b.sm.getHeroes(), b.sm);
    const nan = main('west').textContent;
    // Not reachable (elapsedTime is always finite): information only
    console.log(`INFO  simTime NaN (not reachable): ${(nan.match(/[^·]*NaN[^·]*/g) ?? []).slice(0, 3).join(' | ') || 'no NaN shown'}`);
    panel.update(s, b.cfg, -50, b.sm.getHeroes(), b.sm);
    const neg = main('west').textContent;
    check('simTime before the answers: no negative ages', !/-\d/.test(neg), (neg.match(/[^·]*-\d[^·]*/g) ?? []).slice(0, 3).join(' | '));
  }

  // 9. Real-time timing at 4× speed: the wait is counted in simulation seconds, the answer time
  //    in real seconds
  {
    const b = battle({ friendlyAI: 'llm', enemyAI: 'none', aiTiming: 'realtime' }, 12);
    let answeredAt = 0;
    const slow = () => new Promise<Response>((r) => setTimeout(() => { answeredAt = performance.now(); r(json({ text: JSON.stringify({ stance: 'defensive', plan: 'p', situation: 's', orders: [] }) })); }, 1000));
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'llm', okJev, slow);
    b.engine.setControllers([w.llm]);
    const s = { west: w, east: {} };
    const seen: string[] = [];
    const start = performance.now();
    while (!answeredAt && performance.now() - start < 3000) {
      b.engine.update(0.4); // 4× speed: 0.4 sim seconds per 100 ms
      b.bf.elapsedTime += 0.4;
      await wait(100);
      panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
      seen.push(status('west')[0]);
    }
    await settle();
    panel.update(s, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const lastWait = seen.filter((t) => /thinking/.test(t)).pop() ?? '';
    const after = status('west')[0];
    const waited = Number(/thinking… (\d+)/.exec(lastWait)?.[1]);
    check('4× speed: "thinking… N s" and "answered … in N s" count the same seconds', Math.abs(waited - w.llm!.decisions[0].latencyMs / 1000) <= 1.5, `last wait shown "${lastWait}", then "${after}"`);
  }

  // 10. Restart: follower counts of the previous match (hero ids are reused) for up to 0.5 s
  {
    const perf = performance as any;
    const realNow = perf.now.bind(perf);
    let clock = 1e6;
    perf.now = () => clock;
    const p2 = new AiPanel();
    const a = battle({ friendlyAI: 'llm', enemyAI: 'none' }, 14);
    const w1 = controllers(a.engine, a.sm, Faction.FRIENDLY, 'llm', okJev, okLlm);
    const h = heroesOf(a.sm, Faction.FRIENDLY)[0];
    const ox = h.position.x, oy = h.position.y;
    h.position = { x: 140.5, y: 140.5 }; // far from its soldiers: 0 followers
    a.sm.syncPosition(h, ox, oy);
    p2.update({ west: w1, east: {} }, a.cfg, 0, a.sm.getHeroes(), a.sm);
    const before = main('west').querySelector('.ai-hero-head')?.textContent;
    a.engine.restart(); // same seed and config: hero 1 among its soldiers again, same unit id
    const w2 = controllers(a.engine, a.sm, Faction.FRIENDLY, 'llm', okJev, okLlm);
    clock += 100; // the next UI refresh
    p2.update({ west: w2, east: {} }, a.cfg, 0, a.sm.getHeroes(), a.sm);
    const after = main('west').querySelector('.ai-hero-head')?.textContent;
    clock += 500;
    p2.update({ west: w2, east: {} }, a.cfg, 0, a.sm.getHeroes(), a.sm);
    const later = main('west').querySelector('.ai-hero-head')?.textContent;
    perf.now = realNow;
    check('first refresh after a restart: follower count of the new match', after === later, `old match "${before}", first refresh "${after}", 0.6 s later "${later}"`);
  }
  done();
})();
