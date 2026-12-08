// Request log (2026-10-12): the 80-entry trim and the count, a pending entry refreshed when its
// answer arrives (summary replaced, open details rebuilt), details built only when opened, west
// and east kept apart, a restart with entries still pending. Real controllers (never ticked)
// whose `exchanges` are filled with the real startExchange / finishExchange, as decide() does.
import { battle, controllers, doc, check, done, FElement } from './lib';
import { AiRequestLog } from '../../../../src/ui/AiRequestLog';
import { startExchange, finishExchange } from '../../../../src/ai/Exchange';
import { Faction } from '../../../../src/types/types';

const never = () => new Promise<Response>(() => {});
const colW = doc.getElementById('ai-col-west')!;
const colE = doc.getElementById('ai-col-east')!;
const list = (c: FElement) => c.querySelector('.ai-log-list')!;
const count = (c: FElement) => c.querySelector('.ai-log-count')!.textContent;
const jevReq = (heroes = 3) => ({ model: 'jev-latest', state: { game_rules: 'rules', time_seconds: 0 }, questions: Object.fromEntries(Array.from({ length: heroes }, (_, i) => [`hero${i + 1}`, { type: 'choice', criteria: { hold: {}, attack: {} } }])) });
const jevRes = (heroes = 3) => ({ model: 'jev-1.13.0', answers: Object.fromEntries(Array.from({ length: heroes }, (_, i) => [`hero${i + 1}`, { choice: 'hold', confidence: 0.8, probabilities: { hold: 0.8, attack: 0.2 } }])) });

const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'jev+llm' });
const mk = () => ({
  west: controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', never, never),
  east: controllers(b.engine, b.sm, Faction.ENEMY, 'jev+llm', never, never),
});

// 1. Trim to 80 and the count; newest first; west and east apart
{
  const sides = mk();
  const logW = new AiRequestLog('west', colW as any);
  const logE = new AiRequestLog('east', colE as any);
  for (let i = 0; i < 200; i++) {
    const x = startExchange(sides.west.jev!.exchanges, i * 4, jevReq());
    finishExchange(x, 900, jevRes());
    if (i % 2 === 0) { const y = startExchange(sides.east.jev!.exchanges, i * 4, jevReq(2)); finishExchange(y, 800, jevRes(2)); }
    if (i % 25 === 0) { logW.update(sides); logE.update(sides); }
  }
  logW.update(sides);
  logE.update(sides);
  check('west: 80 entries on the page, count of every request', list(colW).childElementCount === 80 && count(colW) === '200', `${list(colW).childElementCount} entries, count ${count(colW)}`);
  check('east: 80 entries, count 100', list(colE).childElementCount === 80 && count(colE) === '100', `${list(colE).childElementCount} entries, count ${count(colE)}`);
  const firstW = list(colW).firstElementChild!.querySelector('.ai-x-head')!.textContent;
  check('newest first', firstW.startsWith('13:16'), firstW);
  const eastHeroes = list(colE).querySelectorAll('.ai-x-sum').every((e) => !/H3/.test(e.textContent));
  const westHeroes = list(colW).querySelectorAll('.ai-x-sum').every((e) => /H3/.test(e.textContent));
  check('west and east lists never mix (east asks 2 heroes, west 3)', eastHeroes && westHeroes);
}

// 2. A pending LLM entry: opened while waiting, then answered
{
  const sides = mk();
  const logW = new AiRequestLog('west', colW as any);
  const llm = sides.west.llm!;
  const x = startExchange(llm.exchanges, 20, { side: 'west', matchId: 'm', model: 'haiku', prompt: { time_seconds: 20, report: 'the report' } });
  logW.update(sides);
  const el = list(colW).firstElementChild!;
  check('pending: summary says waiting / report sent', /waiting…/.test(el.textContent) && /report sent/.test(el.textContent), el.querySelector('summary')!.textContent);
  el.open = true; // the user opens it while the LLM thinks
  const bodyWhileWaiting = el.querySelector('.ai-x-body');
  check('pending entry opened: details shown (waiting note and the request sent)', !!bodyWhileWaiting, bodyWhileWaiting ? bodyWhileWaiting.textContent.slice(0, 80) : 'nothing below the summary: the request cannot be read until the answer arrives');
  // the answer arrives (as LlmController.decide + apply record it)
  finishExchange(x, 7300, { text: '{"stance":"defensive"}', model: 'haiku', costUsd: 0.02 });
  llm.decisions.push({ time: 20, model: 'haiku', latencyMs: 7300, situation: 'sit', change: '', stance: 'defensive', plan: 'hold the line', orders: ['hero 1: hold in D4-NE'], rejected: [], raw: '', usage: null });
  logW.update(sides);
  const el2 = list(colW).firstElementChild!;
  const sum = el2.querySelector('summary')!.textContent;
  check('answered: summary replaced in place (stance, orders, time)', el2 === el && /defensive · 1 order/.test(sum) && /7\.3 s/.test(sum), sum);
  check('answered while open: details rebuilt with the reply', /hold the line/.test(el2.querySelector('.ai-x-body')?.textContent ?? ''), el2.querySelector('.ai-x-body')?.textContent.slice(0, 60));
  check('one details body only', el2.querySelectorAll('.ai-x-body').length === 1, `${el2.querySelectorAll('.ai-x-body').length}`);
  el2.open = false;
  el2.open = true;
  check('closed and opened again: not rebuilt twice', el2.querySelectorAll('.ai-x-body').length === 1);
  // raw blocks are built on open only
  const raws = el2.querySelectorAll('.ai-x-raw');
  const filledBefore = raws.filter((r) => r.querySelector('pre')!.textContent !== '').length;
  raws[0].open = true;
  check('raw request built only when opened', filledBefore === 0 && raws[0].querySelector('pre')!.textContent.includes('the report'), `${filledBefore} filled before opening`);
}

// 3. A pending Jev entry that then fails (error, no answer)
{
  const sides = mk();
  const logW = new AiRequestLog('west', colW as any);
  const x = startExchange(sides.west.jev!.exchanges, 8, jevReq());
  logW.update(sides);
  finishExchange(x, 30000, null, 'no answer within 30 s');
  logW.update(sides);
  const sum = list(colW).firstElementChild!.querySelector('summary')!.textContent;
  check('pending then failed: summary shows the error', /no answer within 30 s/.test(sum) && !/waiting/.test(sum), sum);
}

// 4. Restart with entries still pending: the new match's log starts empty and the old answer
//    never reaches it
{
  const old = mk();
  const logW = new AiRequestLog('west', colW as any);
  const pend = startExchange(old.west.llm!.exchanges, 40, { prompt: 'old' });
  startExchange(old.west.jev!.exchanges, 40, jevReq());
  logW.update(old);
  const before = list(colW).childElementCount;
  const fresh = mk();
  logW.update(fresh);
  check('restart: log empty for the new match', list(colW).childElementCount === 0 && count(colW) === '0', `${before} before, ${list(colW).childElementCount} after`);
  finishExchange(pend, 5000, { text: '{}' });
  logW.update(fresh);
  check('restart: a late answer of the old match does not appear', list(colW).childElementCount === 0);
}

// 5. Trimmed entry answered later: no error, count right
{
  const sides = mk();
  const logW = new AiRequestLog('west', colW as any);
  const first = startExchange(sides.west.llm!.exchanges, 0, { prompt: 'p' });
  logW.update(sides);
  for (let i = 0; i < 100; i++) finishExchange(startExchange(sides.west.jev!.exchanges, i, jevReq()), 500, jevRes());
  logW.update(sides);
  let threw = '';
  try {
    finishExchange(first, 9000, { text: '{}' });
    logW.update(sides);
  } catch (e) { threw = String(e); }
  check('an entry trimmed from the page and answered later: no error', !threw && list(colW).childElementCount === 80 && count(colW) === '101', threw || `${list(colW).childElementCount} entries, count ${count(colW)}`);
}
done();
