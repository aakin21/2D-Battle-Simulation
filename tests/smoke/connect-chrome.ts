// Connecting OpenRouter in the real app in headless Chrome (CASES 25.x, 2026-11-21; CASES 29: from
// Match setup's Connect…, back to Match setup), driven
// through the DevTools protocol. connect-chrome.sh builds the app as the static site is built
// (import.meta.env.DEV false: no AI server) and starts this driver, which serves it on 127.0.0.1.
// Every request to https://openrouter.ai is caught inside Chrome (Fetch domain) and answered here
// by a FAKE OpenRouter: its auth page sends the visitor straight back with a code (or without one,
// or with another state), its key endpoint gives a fake key, its chat API answers with orders.
// Nothing reaches the real openrouter.ai: Chrome resolves no host name but 127.0.0.1, and every
// request the page makes is listed and checked. What runs is the browser's own: the page leaving
// for openrouter.ai and coming back, history.replaceState, sessionStorage, Web Crypto, fetch with
// its CORS preflight, headers, referrer policy and redirect: 'manual'.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const DIR = process.argv[2]; // out/connect-chrome, with app.html, app.js, app.css
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KEY = 'sk-or-v1-FAKEKEY-chrome-6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d';

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ===== The static site on 127.0.0.1 =====
const served: string[] = [];
const server = http.createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  served.push(req.url ?? '');
  if (path === '/redirect') {
    res.writeHead(302, { Location: '/elsewhere', 'Access-Control-Allow-Origin': '*' });
    return res.end();
  }
  const files: Record<string, string> = { '/app.html': 'text/html', '/app.js': 'text/javascript', '/app.css': 'text/css' };
  if (!files[path]) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': files[path] });
  res.end(readFileSync(join(DIR, path)));
});

// ===== The fake OpenRouter =====
interface Seen { method: string; url: string; headers: Record<string, string>; body: string; type: string }
const router: Seen[] = [];
type Reply = { status: number; headers?: Record<string, string>; body?: string };
let authReply: (url: URL) => Reply = () => ({ status: 404 });
let keysReply: () => Reply = () => ({ status: 200, body: JSON.stringify({ key: KEY }) });
let chatReply: (n: number) => Reply = () => ({ status: 200, body: chatAnswer(0) });
let chats = 0;
const chatAnswer = (i: number) =>
  JSON.stringify({ model: 'google/gemini-3.8-flash-0901', choices: [{ message: { role: 'assistant', content: JSON.stringify({ situation: `s${i}`, change: 'c', stance: 'defensive', plan: `plan ${i}`, orders: [{ hero: 1, command: 'hold', reason: `reason ${i}` }] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 4000, completion_tokens: 90, cost: 0.0009 } });

(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const PORT = (server.address() as AddressInfo).port;
  const ORIGIN = `http://127.0.0.1:${PORT}`;
  const PAGE = `${ORIGIN}/app.html`;

  const profile = mkdtempSync(join(tmpdir(), 'connect-chrome-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    // No host name resolves but 127.0.0.1: nothing can reach openrouter.ai or anywhere else
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1400,900', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise<string>((ok, fail) => {
    let err = '';
    chrome.stderr.on('data', (d) => {
      err += String(d);
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) ok(m[1]);
    });
    setTimeout(() => fail(new Error('Chrome did not start')), 15000);
  });
  const finish = (code: number) => {
    chrome.kill('SIGKILL');
    server.close();
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
    process.exit(code);
  };
  setTimeout(() => { console.log('FAILED (timeout)'); finish(1); }, 150_000);

  // ===== DevTools protocol =====
  const ws = new WebSocket(wsUrl);
  await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
  let nextId = 0;
  const waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  const handlers = new Map<string, (params: any) => void>();
  let sid = '';
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id !== undefined) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.fail(new Error(JSON.stringify(m.error)));
      else w?.ok(m.result);
    } else handlers.get(m.method)?.(m.params);
  });
  const send = (method: string, params: object = {}, session: string | undefined = sid): Promise<any> =>
    new Promise((ok, fail) => {
      const id = ++nextId;
      waiting.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
    });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, '');
  sid = (await send('Target.attachToTarget', { targetId, flatten: true }, '')).sessionId;

  // Everything the page prints, its dialogs, every request it makes
  const printed: string[] = [];
  const dialogs: string[] = [];
  const requested: string[] = [];
  handlers.set('Runtime.consoleAPICalled', (p) => printed.push(p.args.map((a: any) => a.value ?? a.description ?? '').join(' ')));
  handlers.set('Runtime.exceptionThrown', (p) => printed.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
  handlers.set('Page.javascriptDialogOpening', (p) => {
    dialogs.push(p.message);
    void send('Page.handleJavaScriptDialog', { accept: true });
  });
  // Per request: whether DevTools reports it as a redirect hop, and how it ended
  const ended = new Map<string, string>();
  const hops: Array<{ id: string; url: string; redirect: boolean }> = [];
  handlers.set('Network.requestWillBeSent', (p) => {
    requested.push(`${p.request.method} ${p.request.url}`);
    hops.push({ id: p.requestId, url: p.request.url, redirect: !!p.redirectResponse });
  });
  handlers.set('Network.responseReceived', (p) => ended.set(p.requestId, `response ${p.response.status} ${p.response.url}`));
  handlers.set('Network.loadingFailed', (p) => ended.set(p.requestId, `failed ${p.errorText}${p.canceled ? ' (canceled)' : ''}`));
  handlers.set('Fetch.requestPaused', (p) => {
    const r = p.request;
    router.push({ method: r.method, url: r.url, headers: r.headers, body: r.postData ?? '', type: p.resourceType });
    const url = new URL(r.url);
    const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '0' };
    let reply: Reply;
    if (url.pathname === '/auth') reply = authReply(url);
    else if (r.method === 'OPTIONS') reply = { status: 204, headers: cors };
    else if (url.pathname === '/api/v1/auth/keys') reply = keysReply();
    else if (url.pathname === '/api/v1/chat/completions') reply = chatReply(++chats);
    else reply = { status: 404 };
    const headers = { ...(url.pathname === '/auth' ? {} : { ...cors, 'Content-Type': 'application/json' }), ...reply.headers };
    void send('Fetch.fulfillRequest', {
      requestId: p.requestId,
      responseCode: reply.status,
      responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
      body: Buffer.from(reply.body ?? '').toString('base64'),
    });
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://openrouter.ai/*', requestStage: 'Request' }] });

  const js = async (expression: string): Promise<any> => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression: string, ms = 10000): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { if (await js(expression)) return true; } catch { /* page loading */ }
      await sleep(100);
    }
    return false;
  };
  const loaded = () => until(`document.readyState === 'complete' && !!document.getElementById('menu-start') && window.__phase === undefined && document.body.dataset.screen !== undefined`, 15000);
  const open = async (url: string) => {
    await send('Page.navigate', { url });
    return loaded();
  };
  // The menu as a visitor sets it: real clicks on real buttons
  const click = (sel: string) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const choose = (group: string, val: string) => click(`#${group} button[data-val="${val}"]`);
  // Starts the battle from the match intro (2026-11-22, CASES 37: it waits for the player): once it
  // is shown, a click on it, then until it is gone. False when it never showed or did not go
  const startFromIntro = async (ms = 10000): Promise<boolean> => {
    if (!(await until(`(() => { const o = document.getElementById('loading-overlay'); return getComputedStyle(o).display !== 'none' && !o.classList.contains('fading'); })()`, ms))) return false;
    await click('#loading-overlay');
    return until(`getComputedStyle(document.getElementById('loading-overlay')).display === 'none'`, ms);
  };
  const text = (id: string) => js(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const hidden = (id: string) => js(`document.getElementById(${JSON.stringify(id)}).hidden`);
  const active = (group: string) => js(`document.querySelector('#${group} button.active')?.dataset.val ?? ''`);
  // The page's own per-browser settings (`sim_…`, src/ui/Settings.ts: the hints seen)
  // are not the connect flow's; B15 scans all of storage for the key
  const storage = () => js(`JSON.stringify([Object.entries(localStorage).filter(([k]) => !k.startsWith('sim_')), Object.entries(sessionStorage), document.cookie])`);
  // Leaves for openrouter.ai by Match setup's Connect… (West on OpenRouter), comes back as
  // authReply says
  const connectTrip = async () => {
    await js('window.__phase = 1');
    await click('#connect-west-btn');
    return loaded();
  };
  const msgWest = () => js(`(() => { const el = document.getElementById('msg-west'); return el.hidden ? '' : el.textContent; })()`);

  try {
    // ===== The static site, not connected =====
    check('B0 the app loads from 127.0.0.1 (a static build: no AI server)', await open(PAGE));
    // 2026-11-22 (CASES 39): Match setup through Battle (You against the rules the first time), West on an LLM
    await click('#title-battle');
    await choose('cfg-opponent', 'none');
    await choose('cfg-west', 'llm');
    await choose('cfg-west-way', 'openrouter');
    await choose('cfg-objective', 'control');
    await choose('cfg-timing', 'paused');
    check('B1 West on OpenRouter: "Your OpenRouter account is not connected." with Connect… in place of the model list; the title screen\'s card: "Not connected" with Connect', !(await hidden('connect-west-btn')) && /OpenRouter account is not connected/.test(await text('connect-west-text')) && (await text('openrouter-status')) === 'Not connected' && !(await js(`document.getElementById('openrouter-connect').hidden`)) && (await js(`document.getElementById('openrouter-disconnect').hidden`)));
    dialogs.length = 0;
    await click('#menu-start');
    await sleep(200);
    check('B2 Start without a connection: a message next to the side saying to connect (no alert), Match setup stays', dialogs.length === 0 && (await msgWest()).startsWith('The West LLM runs on your OpenRouter account, which is not connected') && (await js(`document.body.dataset.screen`)) === 'setup', await msgWest());
    const vector = await js(`(async () => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')); return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); })()`);
    check('B3 Web Crypto is there on http://127.0.0.1 (a secure context) and gives RFC 7636\'s S256 vector', vector === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', vector);

    // ===== Cancelled: OpenRouter sends the visitor back without a code =====
    let authUrl: URL | null = null;
    authReply = (u) => { authUrl = u; return { status: 302, headers: { Location: u.searchParams.get('callback_url')! } }; };
    check('B4 Connect: the page goes to openrouter.ai/auth and comes back (cancelled: no code)', await connectTrip());
    const a1 = authUrl as URL | null;
    check('B5 the auth address: callback_url is this page, S256, a state, limit 5, expiration 1-day, the label; no verifier', !!a1 && a1.origin === 'https://openrouter.ai' && a1.searchParams.get('callback_url') === PAGE && a1.searchParams.get('code_challenge_method') === 'S256' && /^[A-Za-z0-9_-]{43}$/.test(a1.searchParams.get('code_challenge') ?? '') && /^[A-Za-z0-9_-]{43}$/.test(a1.searchParams.get('state') ?? '') && a1.searchParams.get('limit') === '5' && a1.searchParams.get('expiration') === '1-day' && a1.searchParams.get('key_label') === '2D Battle Simulation', a1?.href);
    check('B6 back without a code: "did not finish", Match setup again as it was (West LLM on OpenRouter, Control, Paused), nothing kept in storage', (await text('openrouter-message')).includes('did not finish') && (await js(`document.body.dataset.screen`)) === 'setup' && (await active('cfg-west')) === 'llm' && (await active('cfg-west-way')) === 'openrouter' && (await text('connect-west-text')).includes('did not finish') && (await active('cfg-objective')) === 'control' && (await active('cfg-timing')) === 'paused' && (await storage()) === '[[],[],""]', `${await text('openrouter-message')} ${await storage()}`);

    // ===== Another state =====
    authReply = (u) => ({ status: 302, headers: { Location: `${u.searchParams.get('callback_url')}?code=c1&state=not-${u.searchParams.get('state')}` } });
    const before = router.length;
    await connectTrip();
    check('B7 back with another state: refused, no code traded, the address and storage clean', (await text('openrouter-message')).includes('the state differs') && !router.slice(before).some((r) => r.url.endsWith('/api/v1/auth/keys')) && (await js('location.href')) === PAGE && (await storage()) === '[[],[],""]', await js('location.href'));

    // ===== Connected =====
    authReply = (u) => ({ status: 302, headers: { Location: `${u.searchParams.get('callback_url')}?code=chrome-code&state=${u.searchParams.get('state')}` } });
    const at = router.length;
    await connectTrip();
    const atOnce = await js(`JSON.stringify([location.href, history.length > 0, sessionStorage.length])`);
    check('B8 back with the code: the address bar has no code or state (history.replaceState), sessionStorage is empty', atOnce === JSON.stringify([PAGE, true, 0]), atOnce);
    const connected = await until(`document.getElementById('openrouter-status').textContent.startsWith('Connected')`);
    const keys = router.slice(at).filter((r) => r.url === 'https://openrouter.ai/api/v1/auth/keys');
    const post = keys.find((r) => r.method === 'POST');
    const verifierOk = post ? await js(`(async () => { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(${JSON.stringify(JSON.parse(post.body).code_verifier)})); return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); })()`) : '';
    const auth3 = router.slice(at).find((r) => r.url.startsWith('https://openrouter.ai/auth'));
    check('B9 the code traded as Chrome sends it: POST with code, code_verifier (its S256 is the challenge sent), S256; no Authorization, no cookie, no Referer', connected && !!post && JSON.parse(post.body).code === 'chrome-code' && JSON.parse(post.body).code_challenge_method === 'S256' && verifierOk === new URL(auth3!.url).searchParams.get('code_challenge') && !Object.keys(post.headers).some((h) => /^(authorization|cookie|referer)$/i.test(h)), JSON.stringify(post?.headers));
    // The model: Gemini 3.8 Flash from the list, now that it is shown
    await click('#cfg-west-model .dd-button');
    await js(`[...document.querySelectorAll('#cfg-west-model .dd-item')].find((i) => i.textContent.trim() === 'Gemini 3.8 Flash').click()`);
    check('B10 the card: Connected, Disconnect, no message; Match setup still as chosen, West\'s model list shown', (await text('openrouter-status')) === 'Connected: your own account, from this browser' && !(await js(`document.getElementById('openrouter-disconnect').hidden`)) && (await js(`document.getElementById('openrouter-connect').hidden`)) && (await hidden('openrouter-message')) && (await active('cfg-west-way')) === 'openrouter' && (await active('cfg-objective')) === 'control' && (await js(`document.querySelector('#cfg-west-model .dd-label').textContent`)) === 'Gemini 3.8 Flash');

    // ===== A match on the visitor's key =====
    chatReply = (n) => (n === 3 ? { status: 307, headers: { Location: 'https://evil.example/v1/chat' } } : { status: 200, body: chatAnswer(n) });
    dialogs.length = 0;
    const atChat = router.length;
    await click('#menu-start');
    const begun = await startFromIntro();
    const asked = await until(`!!window.ai?.west?.llm && window.ai.west.llm.decisions.length >= 2`, 30000);
    await until(`!!window.ai.west.llm.failure`, 30000);
    const llm = await js(`JSON.stringify({ via: window.ai.west.llm.via, turns: window.ai.west.llm.historyTurns, decisions: window.ai.west.llm.decisions.length, orders: window.ai.west.llm.decisions[0]?.orders, cost: window.ai.west.llm.decisions[0]?.usage?.costUsd, failure: window.ai.west.llm.failure })`);
    const l = JSON.parse(llm);
    check('B11 Start (then the intro): the West LLM asks OpenRouter straight from the page ("browser", 3 turns), its orders reach the heroes, cost recorded', begun && asked && dialogs.length === 0 && l.via === 'browser' && l.turns === 3 && l.decisions >= 2 && /^hero 1: hold .*\(reason 1\)$/.test(l.orders?.[0] ?? '') && l.cost === 0.0009, llm);
    const chatPosts = router.slice(atChat).filter((r) => r.url === 'https://openrouter.ai/api/v1/chat/completions' && r.method === 'POST');
    const preflights = router.slice(atChat).filter((r) => r.method === 'OPTIONS');
    const h = chatPosts[0]?.headers ?? {};
    const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
    check('B12 what Chrome sends: Authorization: Bearer <key>, JSON; no Referer, no cookie, no HTTP-Referer or X-Title; the Origin is this site (CORS); a preflight first', chatPosts.length >= 2 && lower.authorization === `Bearer ${KEY}` && lower['content-type'] === 'application/json' && !('referer' in lower) && !('cookie' in lower) && !('http-referer' in lower) && !('x-title' in lower) && lower.origin === ORIGIN && preflights.length >= 1, JSON.stringify(Object.keys(lower)));
    const b0 = JSON.parse(chatPosts[0]?.body ?? '{}');
    const b1 = JSON.parse(chatPosts[1]?.body ?? '{}');
    check('B13 the body: the model id, the rulebook as system message, the report; the second carries the first report and answer', b0.model === 'google/gemini-3.8-flash' && b0.messages?.length === 2 && b0.messages[0].role === 'system' && b0.messages[0].content.length > 1000 && b1.messages?.length === 4 && b1.messages[2].role === 'assistant' && !JSON.stringify([b0, b1]).includes(KEY));
    // DevTools lists the redirect's next hop; Chrome cancels it at once (B17 shows such a hop never
    // reaches its server)
    const evil = hops.filter((x) => x.url.includes('evil.example'));
    const cancelled = (x: { id: string; redirect: boolean }) => x.redirect && ended.get(x.id) === 'failed net::ERR_ABORTED (canceled)';
    check('B14 a 307 from OpenRouter is not followed by Chrome (redirect: manual, the page sees an opaque redirect): the layer stops saying so; the hop to the other address is cancelled, never sent', l.failure?.startsWith('HTTP 500: OpenRouter answered with a redirect, which is not followed.') && evil.length === 1 && cancelled(evil[0]), `${l.failure} ${JSON.stringify(evil.map((x) => ended.get(x.id)))}`);
    const scan = await js(`JSON.stringify([localStorage, sessionStorage, document.cookie, document.documentElement.outerHTML, window.ai.west.llm.exchanges, window.ai.west.llm.decisions, window.ai.west.llm.failure, window.ai.west.llm.lastError, Object.keys(window.ai.west.llm)])`);
    check('B15 the key is nowhere in the page: storage, cookies, the HTML (panels, request log), exchanges, decisions, failure', scan.length > 10000 && !scan.includes(KEY), String(scan.length));

    // ===== Disconnect =====
    await click('#btn-menu');
    await click('#pause-title-screen');
    await click('#openrouter-disconnect');
    check('B16 Disconnect (pause menu, Title screen, the card): "Not connected", Connect again', (await text('openrouter-status')) === 'Not connected' && !(await hidden('openrouter-connect')));

    // ===== The browser's redirect: 'manual' as the code reads it =====
    const manual = await js(`fetch('${ORIGIN}/redirect', { redirect: 'manual' }).then((r) => JSON.stringify([r.type, r.status, r.ok]))`);
    const local = hops.filter((x) => x.url.endsWith('/elsewhere'));
    check('B17 Chrome\'s fetch with redirect: manual gives an opaque redirect (status 0); DevTools lists the hop to its Location as cancelled, and the server never gets it', manual === JSON.stringify(['opaqueredirect', 0, false]) && served.includes('/redirect') && !served.includes('/elsewhere') && local.length === 1 && cancelled(local[0]), `${manual} ${JSON.stringify(local.map((x) => ended.get(x.id)))}`);

    // ===== Nothing anywhere else =====
    const outside = hops.filter((x) => !x.url.startsWith(`http://127.0.0.1:${PORT}/`) && !x.url.startsWith('https://openrouter.ai/') && !/^(data|blob|about):/.test(x.url) && !cancelled(x)).map((x) => x.url);
    const routerNet = requested.filter((r) => r.includes('https://openrouter.ai/'));
    check('B18 every request to openrouter.ai was caught and answered by the fake (none reached the network); none went anywhere else (but the cancelled hop of B14)', outside.length === 0 && routerNet.length > 0 && router.length >= routerNet.length, outside.join(', '));
    check('B19 nothing the page printed contains the key; no uncaught exception', !printed.some((p) => p.includes(KEY)) && !printed.some((p) => p.startsWith('exception:')), printed.filter((p) => p.startsWith('exception:')).join(' | '));
  } catch (err) {
    check('no error while driving the page', false, String(err));
  }
  console.log(failed === 0 && passed > 0 ? `ALL PASS (${passed})` : `FAILED (${passed} passed, ${failed} failed)`);
  finish(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.log(`FAILED (${String(err)})`);
  process.exit(1);
});
