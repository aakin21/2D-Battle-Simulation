// Local models (2026-11-20), the browser side: a local model by name in Match setup's model list
// on index.html (2026-11-22: the AI server's "A model by name…"; the field, Start refusing a name
// that cannot be one next to the side, the model Start runs), typing a name with "-" or "r" into the field and the menu's other text fields
// (InputHandler leaves a text field's characters alone, CASES 23.5), and one whole round: the
// real LlmController asks the real /api/llm on a socket, which asks a fake OpenAI-compatible
// server on 127.0.0.1 that answers with a <think> block, and the orders reach the heroes.
// Fake DOM of agents/ui-1012; no real LLM or other service is called.
// Build with bu in run-all.sh, plus --alias:@anthropic-ai/claude-agent-sdk=./sdk-stub.ts
import http from 'node:http';
import net from 'node:net';

// The fake DOM blocks fetch; the end-to-end round needs it for 127.0.0.1 only
const realFetch = globalThis.fetch;
const g = globalThis as any;
const alerts: string[] = [];
// The page has an AI server of its own (a tunnel given in an earlier ?ai= link, kept by the
// browser), as the dev server has: Start checks the model name only. A static page without one
// refuses a Local side until the AI bridge is connected (2026-11-22, CASES 28: bridgepage.ts,
// bridge-chrome.sh)
const stored = new Map<string, string>([['aiServer', JSON.stringify({ base: 'https://tunnel.example.com', key: '' })]]);
Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, String(v)), removeItem: (k: string) => void stored.delete(k), key: (i: number) => [...stored.keys()][i] ?? null, get length() { return stored.size; }, clear: () => stored.clear() } });

(async () => {
  const { doc, check, done, battle, controllers, drive, heroesOf } = await import('./agents/ui-1012/lib');
  const { MainMenu } = await import('../../src/ui/MainMenu');
  const { InputHandler } = await import('../../src/ui/InputHandler');
  const { llmPlugin } = await import('../../server/llmPlugin');
  const { Faction } = await import('../../src/types/types');
  g.alert = (m: string) => alerts.push(m);
  g.Option = class { constructor(public text = '', public value = '') {} };
  g.ResizeObserver = class { observe() {} disconnect() {} };
  const elsewhere: string[] = [];
  g.fetch = async (input: any, init: any) => {
    const url = String(input);
    if (new URL(url).hostname === '127.0.0.1') return realFetch(input, init);
    elsewhere.push(url);
    throw new TypeError(`blocked in tests: ${url}`);
  };

  // ===== index.html =====
  for (const side of ['west', 'east']) {
    const field = doc.getElementById(`cfg-${side}-local-id`) as any;
    check(`H1 ${side}: a model name field (a text field like the OpenRouter id's), hidden at first`, !!field && field.getAttribute('type') === 'text' && field.className === doc.getElementById(`cfg-${side}-router-id`)!.className && field.hidden, field?.className);
  }

  // ===== Match setup (2026-11-22: a local model is one of the AI server's models) =====
  const menu: any = new MainMenu();
  // A click on a button of a button group (the fake DOM does not bubble: the group gets it)
  const choose = (groupId: string, val: string) => {
    const group = doc.getElementById(groupId)!;
    const btn = group.querySelectorAll('button').find((b: any) => b.dataset.val === val)!;
    const ev = new Event('click');
    Object.defineProperty(ev, 'target', { value: btn });
    group.dispatchEvent(ev);
  };
  // An item picked in a side's model list, as a click on it does
  const pick = (side: string, value: string) => {
    const list = menu.setup.sides[side].list;
    const index = list.items.findIndex((i: any) => i.value === value);
    const item = doc.getElementById(`cfg-${side}-model`)!.querySelectorAll('.dd-item').find((el: any) => el.dataset.index === String(index));
    const ev = new Event('click');
    Object.defineProperty(ev, 'target', { value: { closest: () => item } });
    doc.getElementById(`cfg-${side}-model`)!.querySelector('.dd-list')!.dispatchEvent(ev);
  };
  const way = (side: string) => doc.getElementById(`cfg-${side}-way`)!.querySelectorAll('button').find((b: any) => b.classList.contains('active'))?.dataset.val ?? '';
  const shown = (side: string) => (doc.getElementById(`llm-${side}`)!.hidden ? '' : ['llm', 'pick', 'connect'].filter((r) => !doc.getElementById(`${r}-${side}`)!.hidden).join(',') + (field(side).hidden ? '' : '+name'));
  const field = (side: string) => doc.getElementById(`cfg-${side}-local-id`) as any;
  const said = (side: string) => (doc.getElementById(`msg-${side}`)!.hidden ? '' : doc.getElementById(`msg-${side}`)!.textContent);
  menu.mode = 'battle';
  choose('cfg-west', 'llm');
  check('M1 an LLM side on a page with an AI server of its own (a tunnel): the AI server preselected, its model list (Sonnet)', way('west') === 'server' && shown('west') === 'llm,pick' && menu.setup.model('west') === 'sonnet', `${way('west')} ${shown('west')}`);
  pick('west', 'local:');
  check('M2 "A model by name…" (Local): the name field', shown('west') === 'llm,pick+name' && menu.setup.sides.west.list.value === 'local:', shown('west'));
  pick('west', 'openrouter:google/gemini-3.8-flash');
  check('M3 an OpenRouter model: no field', shown('west') === 'llm,pick', shown('west'));
  pick('west', 'local:');
  choose('cfg-west', 'none');
  check('M4 side commanded by the user: no LLM box', shown('west') === '', shown('west'));
  choose('cfg-west', 'snap+llm');
  check('M5 LLM + Snap with a local model: the name field again', shown('west') === 'llm,pick+name', shown('west'));

  const start = () => { alerts.length = 0; return menu.readStart(); };
  for (const bad of ['', '   ', 'bad name', '-x', 'qwen3:14b?', 'x'.repeat(101)]) {
    field('west').value = bad;
    const s = start();
    check(`M6 Start with the name ${JSON.stringify(bad.slice(0, 12))}: refused with a clear message next to the side, the menu stays`, s === null && alerts.length === 0 && said('west').startsWith(`Type the West model's name as your local server knows it, e.g. "qwen3:14b"`), said('west'));
  }
  field('west').value = '  deepseek-r1:14b ';
  let s: any = start();
  check('M7 a valid name (spaces trimmed): Start runs "local:<name>"', s?.kind === 'run' && s.cfg.friendlyModel === 'local:deepseek-r1:14b' && s.cfg.friendlyAI === 'jev+llm' && s.cfg.friendlyTactical === 'snap' && alerts.length === 0 && said('west') === '', `${JSON.stringify(s?.cfg?.friendlyModel)} ${said('west')}`);
  choose('cfg-opponent', 'llm');
  pick('east', 'local:');
  field('east').value = 'hf.co/user/repo:Q4_K_M';
  s = start();
  check('M8 both sides local, each its own name', s?.cfg.friendlyModel === 'local:deepseek-r1:14b' && s?.cfg.enemyModel === 'local:hf.co/user/repo:Q4_K_M', `${s?.cfg.friendlyModel} ${s?.cfg.enemyModel}`);
  field('east').value = '';
  s = start();
  check('M9 the East side is checked too', s === null && said('east').startsWith("Type the East model's name"), said('east'));
  pick('east', 'openrouter:');
  doc.getElementById('cfg-east-router-id')!.value = 'not an id';
  s = start();
  check('M10 a mistyped OpenRouter id is still refused as before', s === null && said('east') === 'Type the East model\'s OpenRouter id, e.g. "google/gemini-3.8-flash".', said('east'));
  pick('east', 'opus');
  s = start();
  check('M11 a Claude side next to a local one: unchanged', s?.cfg.enemyModel === 'opus' && s?.cfg.friendlyModel === 'local:deepseek-r1:14b', `${s?.cfg.enemyModel}`);
  // The Sandbox's classic modes have no LLM; an empty name stops nothing
  field('west').value = '';
  doc.getElementById('tab-custom')!.click();
  menu.mode = 'sandbox';
  s = start();
  check('M12 the Sandbox (Custom) with an LLM side left in Match setup without a name: Start runs, no AI, a valid model in the config', s?.kind === 'run' && s.cfg.friendlyAI === 'none' && s.cfg.friendlyModel === 'sonnet' && alerts.length === 0, `${s?.cfg.friendlyModel} ${alerts[0] ?? ''}`);
  menu.mode = 'battle';

  // ===== Typing a name into the field =====
  // The page's shortcuts listen on the window (InputHandler) and prevent "-", "r", "R", space, "+"
  // and "=", except a character typed into a text field (CASES 23.5, fixed 2026-11-21). A browser
  // sends a key to the focused field first, then up to the window unless the field stops it; the
  // fake DOM does not bubble, so the two steps are done here. InputHandler tells a text field by
  // HTMLInputElement / HTMLTextAreaElement and the input's `type`: the fake DOM has one element
  // class, so these follow the tag and `type` is given as a browser gives it (lower case, "text"
  // when the attribute is missing or unknown). The real browser's answer: textkeys.sh
  const byTag = (tag: string) => ({ [Symbol.hasInstance]: (el: any) => el?.tagName === tag });
  g.HTMLInputElement = byTag('input');
  g.HTMLTextAreaElement = byTag('textarea');
  const INPUT_TYPES = ['hidden', 'text', 'search', 'tel', 'url', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number', 'range', 'color', 'checkbox', 'radio', 'file', 'submit', 'image', 'reset', 'button'];
  Object.defineProperty(Object.getPrototypeOf(doc.body), 'type', {
    get() { const t = (this.getAttribute('type') ?? '').toLowerCase(); return INPUT_TYPES.includes(t) ? t : 'text'; },
  });
  const input = new InputHandler('battleCanvas');
  const keys: string[] = [];
  input.onKeyDown((k: string) => keys.push(k));
  const keyEvent = (key: string, target: unknown) => {
    const ev = new Event('keydown', { cancelable: true });
    let stopped = false;
    Object.defineProperties(ev, {
      key: { value: key }, target: { value: target }, repeat: { value: false },
      metaKey: { value: false }, ctrlKey: { value: false }, getModifierState: { value: () => false },
      stopPropagation: { value: () => { stopped = true; } },
    });
    return { ev, stopped: () => stopped };
  };
  const type = (fieldEl: any, key: string) => {
    const { ev, stopped } = keyEvent(key, fieldEl);
    fieldEl.dispatchEvent(ev);
    if (!stopped()) g.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const name = 'deepseek-r1:14b mistral R+=';
  for (const side of ['west', 'east']) {
    keys.length = 0;
    const blocked = [...name].filter((k) => type(field(side), k));
    check(`K1 ${side}: every character of a name typed into the local model field reaches it (none is a shortcut)`, blocked.length === 0 && keys.length === 0, `blocked ${JSON.stringify(blocked)}, shortcuts ${JSON.stringify(keys)}`);
  }
  keys.length = 0;
  type(field('west'), 'Escape');
  type(field('west'), 'Enter');
  check('K2 Esc and Enter in the field still reach the page (Esc opens or closes the menu)', keys.join() === 'Escape,Enter', keys.join());
  keys.length = 0;
  const page = [' ', '+', '=', '-', 'r', 'R'].map((k) => type(doc.body, k));
  check('K3 on the page the shortcuts are as before (default prevented, passed on)', page.every(Boolean) && keys.join('') === ' +=-rR', `${JSON.stringify(page)} ${JSON.stringify(keys)}`);
  for (const side of ['west', 'east']) {
    keys.length = 0;
    const router = [...'openai/gpt-r R+='].filter((k) => type(doc.getElementById(`cfg-${side}-router-id`), k));
    check(`K4 ${side}: the OpenRouter id field takes them too (CASES 23.5): nothing prevented, no shortcut`, router.length === 0 && keys.length === 0, `blocked ${JSON.stringify(router)}, shortcuts ${JSON.stringify(keys)}`);
  }
  keys.length = 0;
  const number = ['-', '+', 'r'].filter((k) => type(doc.getElementById('cfg-warriors-num'), k));
  const slider = ['-', '+', 'r'].map((k) => type(doc.getElementById('cfg-warriors'), k));
  check('K5 the warriors number field takes them too; on the warriors slider they are still shortcuts', number.length === 0 && slider.every(Boolean) && keys.join('') === '-+r', `number blocked ${JSON.stringify(number)}, slider ${JSON.stringify(slider)}, shortcuts ${JSON.stringify(keys)}`);

  // ===== One whole round: LlmController → /api/llm → a fake local server =====
  const seen: any[] = [];
  const think = '<think>\nOrders look like {"hero": 1, "command": "hold"} and need a "reason"}\n</think>\n';
  const local = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      const reply = `${think}{"situation":"s","change":"c","stance":"defensive","plan":"hold the line","orders":[{"hero":1,"command":"hold","reason":"wait for them"}]}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: 'qwen3:14b', choices: [{ message: { role: 'assistant', content: reply } }], usage: { prompt_tokens: 5000, completion_tokens: 120 } }));
    });
  });
  const listen = (srv: http.Server) => new Promise<number>((ok) => srv.listen(0, '127.0.0.1', () => ok((srv.address() as net.AddressInfo).port)));
  const localPort = await listen(local);
  let handler: any = null;
  llmPlugin({ LOCAL_LLM_URL: `http://127.0.0.1:${localPort}/v1` }).configureServer!({ middlewares: { use: (_p: string, f: any) => (handler = f) }, httpServer: { on() {} } } as any);
  const api = http.createServer((req, res) => handler(req, res, () => { res.statusCode = 404; res.end(); }));
  const apiPort = await listen(api);
  const browserSent: any[] = [];
  const llmFetch = (_url: string, init: any) => {
    browserSent.push(JSON.parse(init.body));
    return realFetch(`http://127.0.0.1:${apiPort}/api/llm`, init);
  };
  const { engine, sm } = battle({ friendlyAI: 'llm', enemyAI: 'none', friendlyModel: 'local:qwen3:14b' as any });
  const side = controllers(engine, sm, Faction.FRIENDLY, 'llm', (() => { throw new Error('no Jev here'); }) as any, llmFetch as any, 'local:qwen3:14b');
  engine.setControllers([side.llm]);
  await drive(engine, sm, 0.5);
  for (let i = 0; i < 200 && side.llm!.decisions.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  const d = side.llm!.decisions[0];
  const hero = heroesOf(sm, Faction.FRIENDLY).find((h: any) => h.heroIndex === 1) as any;
  check('W1 the browser asks /api/llm with "local:<name>"', browserSent[0]?.model === 'local:qwen3:14b' && browserSent[0]?.side === 'west', JSON.stringify(browserSent[0]?.model));
  check('W2 the local server gets the name, the rulebook as the system message, the report, stream: false, no key', seen.length === 1 && seen[0].path === '/v1/chat/completions' && seen[0].body.model === 'qwen3:14b' && seen[0].body.stream === false && seen[0].auth === undefined && seen[0].body.messages.length === 2 && seen[0].body.messages[0].role === 'system' && seen[0].body.messages[0].content === browserSent[0].system && seen[0].body.messages[1].content === browserSent[0].prompt, JSON.stringify(seen[0]?.body).slice(0, 160));
  check('W3 the answer\'s thinking (with braces) is gone; the orders are read and applied', !!d && d.rejected.length === 0 && d.stance === 'defensive' && d.orders.length === 1 && d.raw.startsWith('{"situation"') && !d.raw.includes('<think>'), JSON.stringify(d ?? null).slice(0, 300));
  check('W4 the hero runs the LLM\'s order with its reason', hero?.command?.type === 'hold' && hero?.commandSource === 'llm' && hero?.command?.reason === 'wait for them', JSON.stringify(hero?.command));
  check('W5 recorded: model, no cost, tokens, API time', d?.model === 'local:qwen3:14b' && d?.usage?.costUsd === null && d?.usage?.inputTokens === 5000 && d?.usage?.outputTokens === 120 && typeof d?.usage?.apiMs === 'number' && JSON.stringify(d?.usage?.modelIds) === '["qwen3:14b"]', JSON.stringify(d?.usage));
  check('W6 the layer goes on (no failure)', !side.llm!.failure && side.llm!.failedRequests === 0, String(side.llm!.failure));
  check('Z1 no request went to any other address', elsewhere.length === 0, elsewhere.join(', '));
  side.llm!.dispose();
  local.closeAllConnections(); local.close();
  api.closeAllConnections(); api.close();
  done();
  process.exit(0);
})();
