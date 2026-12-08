// Escaping (2026-10-12): every LLM-, Jev- or server-provided string that can reach innerHTML in
// the AI panels and the request logs, through the REAL controllers (fake fetch) and the REAL
// panel on index.html. The fake DOM parses every innerHTML / outerHTML, so markup that slipped
// through becomes elements and attributes. Text must also come out exactly as given (no double
// escaping).
import { battle, controllers, drive, json, jevAnswer, doc, check, done, settle, injected, allElements, FElement } from './lib';
import { AiPanel } from '../../../../src/ui/AiPanel';
import { Faction } from '../../../../src/types/types';

const P = `<img src=x onerror="globalThis.pwned=1">X</div></span><b>b</b><script>globalThis.pwned=2</script>"'&amp;&lt; a\nb\tc ‮RTL 𝕏 é`;

function openAll(col: FElement): number {
  let opened = 0;
  for (let round = 0; round < 3; round++) {
    for (const d of col.querySelectorAll('details')) if (!d.open) { d.open = true; opened++; }
  }
  return opened;
}

(async () => {
  const { sm, engine, cfg } = battle({ friendlyAI: 'jev+llm', enemyAI: 'llm' });
  let westLlmCalls = 0;
  const reply = {
    situation: `${P} situation`,
    change: P,
    stance: 'aggressive',
    plan: `${P} plan`,
    orders: [
      { hero: 1, command: 'attack', reason: `${P} reason` },
      { hero: P, command: 'move', place: 'D4' },
      { hero: 2, command: P, reason: 'x' },
      { hero: 3, command: 'move', place: P },
      P,
      { hero: 2, command: 'attack_hero', target_hero: P },
    ],
  };
  const westLlm = async () => {
    westLlmCalls++;
    if (westLlmCalls === 1) return json({ text: JSON.stringify(reply), model: P, costUsd: 0.0123, inputTokens: 10, outputTokens: 5, modelIds: [P, 'claude-haiku-5-5'] });
    return json({ error: `${P} overloaded`, retryable: true }, 500); // second: lastError
  };
  const westJev = async (_u: string, init: any) =>
    json(jevAnswer(JSON.parse(init.body), {
      model: P,
      pick: (hero, keys) => (hero === 'hero2' ? P : keys[0]),
      extra: (a) => { a.hero1.probabilities = { ...a.hero1.probabilities, [P]: 0.15 }; a.hero1_threat = { score: P }; },
    }));
  const eastLlm = async () => json({ error: `${P} refused` }, 401); // stops at once: failure
  const west = controllers(engine, sm, Faction.FRIENDLY, 'jev+llm', westJev, westLlm);
  const east = controllers(engine, sm, Faction.ENEMY, 'llm', westJev, eastLlm);
  engine.setControllers([west.jev, west.llm, east.llm]);
  const sides = { west, east };
  const panel = new AiPanel();
  const upd = () => panel.update(sides, cfg, sm.getBattlefield().elapsedTime, sm.getHeroes(), sm);
  await drive(engine, sm, 6, 0.1, upd);
  await settle();
  upd();
  const westCol = doc.getElementById('ai-col-west')!;
  const eastCol = doc.getElementById('ai-col-east')!;
  const westMain = westCol.querySelector('.ai-col-main')!;

  // After the first LLM answer (t=0) and before the second (t=20)
  const d = west.llm!.decisions[0];
  check('LLM answer applied with the hostile texts', !!d && d.plan.includes('<img'), `plan ${JSON.stringify(d?.plan.slice(0, 30))}, rejected ${d?.rejected.length}`);
  check('panel: no element or attribute injected (west)', injected(westMain).length === 0, injected(westMain).join(' '));
  const plan = westMain.querySelector('.ai-plan');
  check('panel: plan shown exactly as written', plan?.textContent === d.plan, JSON.stringify(plan?.textContent.slice(0, 60)));
  const sit = westMain.querySelector('.ai-situation');
  check('panel: situation shown exactly as written', sit?.textContent === d.situation);
  const why = westMain.querySelector('.ai-why');
  check('panel: order reason shown exactly (trimmed, ≤300)', why?.textContent === `why: ${d.orders.length ? (sm.getHeroes().find((h) => h.faction === 0 && h.heroIndex === 1)!.lastLlmCommand!.reason) : ''}`, JSON.stringify(why?.textContent.slice(0, 50)));
  const rej = westMain.querySelector('.ai-strategy .ai-fail');
  check('panel: rejected orders shown exactly', rej?.textContent === d.rejected.map((r) => `rejected: ${r}`).join(''), `${d.rejected.length} rejected: ${JSON.stringify(d.rejected).slice(0, 200)}`);
  const meta = westMain.querySelectorAll('.ai-meta').map((e) => e.textContent).join(' | ');
  check('panel: Jev model (from the service) shown as text', meta.includes(P), meta.slice(0, 120));
  check('nothing ran', (globalThis as any).pwned === undefined);

  // Request log: summaries, then every entry and raw block opened
  const opened = openAll(westCol);
  check('request log (west): entries and raw blocks open', opened > 0, `${opened} opened`);
  check('request log (west): no element or attribute injected', injected(westCol).length === 0, injected(westCol).join(' '));
  const pres = westCol.querySelectorAll('pre');
  const preEls = pres.filter((p) => p.children.length > 0);
  check('request log: raw JSON blocks hold text only', pres.length > 0 && preEls.length === 0, `${pres.length} blocks, ${preEls.length} with elements`);
  const rawReq = pres.map((p) => p.textContent).find((t) => t.includes('"prompt"'));
  check('request log: LLM request JSON shown verbatim', rawReq === JSON.stringify(west.llm!.exchanges[0].request, null, 2), `${rawReq?.length} chars`);
  const rawAns = pres.map((p) => p.textContent).find((t) => t.includes('"text"'));
  check('request log: LLM answer JSON shown verbatim (hostile text inside)', rawAns === JSON.stringify(west.llm!.exchanges[0].response, null, 2));
  const jevBody = westCol.querySelectorAll('.ai-x-hero').map((e) => e.textContent).join('\n');
  check('request log: Jev runner-up key from the service shown as text', jevBody.includes(`(next: ${P.replace(/_/g, ' ')}`) || jevBody.includes(P.replace(/_/g, ' ')), jevBody.slice(0, 200));
  const sums = westCol.querySelectorAll('.ai-x-sum').map((e) => e.textContent);
  check('request log: Jev choice key from the service shown as text in the line', sums.some((s) => s.includes(`H2 ${P.replace(/_/g, ' ')}`)), sums.slice(-1)[0]?.slice(0, 120));
  const llmBody = westCol.querySelectorAll('.ai-x-body').map((e) => e.textContent).join('\n');
  check('request log: LLM model ids from the server shown as text', llmBody.includes(P), '');

  // East: the LLM was refused (401): the failure with the server's text
  const eastMain = eastCol.querySelector('.ai-col-main')!;
  const fail = eastMain.querySelector('.ai-status .ai-fail');
  check('east: failure shown as text', !!east.llm!.failure && fail?.textContent === `stopped: ${east.llm!.failure}`, JSON.stringify(east.llm!.failure?.slice(0, 80)));
  openAll(eastCol);
  check('east: no element or attribute injected (panel and log)', injected(eastCol).length === 0, injected(eastCol).join(' '));
  const eastErr = eastCol.querySelectorAll('.ai-x-sum .ai-fail').map((e) => e.textContent)[0];
  check('east: request error in the log line as text', eastErr === east.llm!.exchanges[0].error, JSON.stringify(eastErr?.slice(0, 60)));

  // West second LLM request fails (retryable): lastError with the server's text
  await drive(engine, sm, 16, 0.1, upd);
  await settle();
  upd();
  const warn = westMain.querySelector('.ai-warn');
  check('west: lastError shown as text', !!west.llm!.lastError && warn?.textContent === `last request failed: ${west.llm!.lastError} (asking again)`, JSON.stringify(west.llm!.lastError?.slice(0, 80)));
  openAll(westCol);
  check('west after the failed request: nothing injected', injected(westCol).length === 0, injected(westCol).join(' '));
  check('nothing ran', (globalThis as any).pwned === undefined);

  // Jev stopped by the service (422 with its text)
  {
    const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'none' }, 3);
    const jevFail = async () => json({ error: `${P} criteria` }, 422);
    const llmOk = async () => json({ text: JSON.stringify({ stance: 'defensive', plan: 'p', situation: 's', orders: [] }) });
    const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', jevFail, llmOk);
    b.engine.setControllers([w.jev, w.llm]);
    const s2 = { west: w, east: {} };
    const p2 = new AiPanel();
    await drive(b.engine, b.sm, 1, 0.1);
    await settle();
    p2.update(s2, b.cfg, b.sm.getBattlefield().elapsedTime, b.sm.getHeroes(), b.sm);
    const col = doc.getElementById('ai-col-west')!;
    openAll(col);
    const f = col.querySelectorAll('.ai-status .ai-fail').map((e) => e.textContent);
    check('Jev failure (422 with the service text) shown as text', !!w.jev!.failure && f.includes(`stopped: ${w.jev!.failure}`), JSON.stringify(w.jev!.failure?.slice(0, 80)));
    check('Jev failure: nothing injected', injected(col).length === 0, injected(col).join(' '));
  }

  // Elements of the whole page that came from these strings
  const all = allElements(doc.body).filter((e) => e.tagName === 'img' || (e.tagName === 'script' && e.getAttribute('src') !== '/src/main.ts'));
  check('page: no <img> or <script> anywhere (besides the page\'s own main.ts)', all.length === 0, `${all.length}`);
  done();
})();
