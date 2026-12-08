// The AI bridge from the page (CASES 28.2, 2026-11-22; CASES 29: the title screen's AI connections
// and Match setup's "This computer"; CASES 33: a card per way, the bridge's new ways), in the real
// app in headless Chrome driven
// through the DevTools protocol. bridge-chrome.sh builds the app twice (static: DEV off, the
// published demo's case, no AI server; dev: DEV on, for window.sim in the match round), the
// bridge's bundle (npm run bridge:build) and this driver, which serves the app on 127.0.0.1 and
// runs:
//   - the REAL bridge program (dist-bridge/ai-bridge.mjs, plain node, an empty temp folder, any
//     free port, no keys) with a FAKE OpenAI-compatible server behind it (LOCAL_LLM_URL);
//   - FAKE bridges answering GET /api/bridge with crafted statuses (models with HTML in a name,
//     Claude off, no list, an empty list, no local server), and a closed port;
//   - Chrome with no host name resolving but 127.0.0.1, and every request to 127.0.0.1:8642 or
//     localhost:8642 (the bridge's default port, where the author may run one) failed inside Chrome
//     before it reaches the network.
// A script added before the app records every fetch the page makes (address, the
// targetAddressSpace option, whether a user gesture was active) and, per page (#perm=…), replaces
// navigator.permissions.query to give a permission state. Clicks that matter for Local Network
// Access are real input events (Input.dispatchMouseEvent), so they carry user activation.
// Screenshots go to out/bridge-chrome/shots/ for a person to look at. No real AI service is called.
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const DIR = process.argv[2]; // out/bridge-chrome (static/, dev/, shots/)
const REPO = process.argv[3];
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEFAULT_PORT = 8642; // never contacted: Chrome fails these requests itself

let passed = 0;
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${String(extra).slice(0, 600)})` : ''}`);
};
const info = (line: string) => console.log(`INFO  ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listen = (server: http.Server, port = 0) =>
  new Promise<number>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok((server.address() as AddressInfo).port));
  });

// ===== The app on 127.0.0.1 =====
const appServer = http.createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  const m = /^\/(static|dev)\/(app\.html|app\.js|app\.css)$/.exec(path);
  if (!m) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  const type = m[2].endsWith('.html') ? 'text/html' : m[2].endsWith('.js') ? 'text/javascript' : 'text/css';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(readFileSync(join(DIR, m[1], m[2])));
});

// ===== The fake OpenAI-compatible server behind the real bridge =====
interface Chat { model: string; stream: unknown; messages: Array<{ role: string; content: string }> }
const chats: Chat[] = [];
let modelsAsked = 0;
const orders = { situation: 'two armies', change: 'start', stance: 'defensive', plan: 'hold the line', orders: [{ hero: 1, command: 'hold', reason: 'keep the line' }] };
const localServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && path === '/v1/models') {
      modelsAsked++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'qwen3:14b' }, { id: 'llama3.3' }, { id: 'bad name!' }] }));
    }
    if (req.method === 'POST' && path === '/v1/chat/completions') {
      chats.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ model: 'qwen3:14b', choices: [{ message: { role: 'assistant', content: `<think>They mass in the north.</think>${JSON.stringify(orders)}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 5000, completion_tokens: 80 } }));
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"error":"not found"}');
  });
});

// ===== Fake bridges: GET /api/bridge answers a crafted status =====
interface FakeBridge { server: http.Server; port: number; status: unknown; asked: string[]; delayMs: number }
function fakeBridge(status: unknown): FakeBridge {
  const fb: FakeBridge = { server: null as unknown as http.Server, port: 0, status, asked: [], delayMs: 0 };
  fb.server = http.createServer((req, res) => {
    fb.asked.push(`${req.method} ${req.url} ${req.headers.origin ?? '-'}`);
    const cors = { 'Access-Control-Allow-Origin': String(req.headers.origin ?? '*'), 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.url?.split('?')[0] === '/api/bridge') {
      setTimeout(() => {
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(fb.status));
      }, fb.delayMs);
      return;
    }
    res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
    res.end('{"error":"fake bridge: no LLM here","retryable":false}');
  });
  return fb;
}
const STATUS_A = { bridge: true, version: '1.0.0', llm: { claude: false, openrouter: false, local: { url: 'http://localhost:11434', models: ['qwen3:14b', '<img src=x onerror="window.__xss=1">', 'llama3.3', 7] } } };

(async () => {
  const APP_PORT = await listen(appServer);
  const APP = `http://127.0.0.1:${APP_PORT}`;
  const LOCAL_PORT = await listen(localServer);
  const fakeA = fakeBridge(STATUS_A);
  fakeA.port = await listen(fakeA.server);
  // A port with nothing on it (taken, then given back)
  const probe = http.createServer();
  const CLOSED = await listen(probe);
  await new Promise((r) => probe.close(r));

  // ===== The real bridge program =====
  const bridgeDir = mkdtempSync(join(tmpdir(), 'bridge-chrome-'));
  copyFileSync(join(REPO, 'dist-bridge/ai-bridge.mjs'), join(bridgeDir, 'ai-bridge.mjs'));
  let bridgeOut = '';
  // --no-open: never a real browser; a PATH without a codex (2026-11-22: Codex is the installed CLI)
  const bridgeProc: ChildProcess = spawn(process.execPath, ['ai-bridge.mjs', '--port', '0', '--no-open'], {
    cwd: bridgeDir,
    env: { PATH: bridgeDir, LOCAL_LLM_URL: `http://127.0.0.1:${LOCAL_PORT}/v1` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  bridgeProc.stdout!.on('data', (d) => (bridgeOut += d));
  bridgeProc.stderr!.on('data', (d) => (bridgeOut += d));
  for (let i = 0; i < 100 && !/Listening on http:\/\/127\.0\.0\.1:\d+/.test(bridgeOut); i++) await sleep(100);
  const REAL = /Listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(bridgeOut)?.[1] ?? '';
  check('R0 the real bridge program starts on a free port of 127.0.0.1 and lists the fake server\'s models', !!REAL && /qwen3:14b/.test(bridgeOut) && !REAL.endsWith(`:${DEFAULT_PORT}`), bridgeOut.split('\n').slice(0, 4).join(' | '));

  // ===== Chrome =====
  const profile = mkdtempSync(join(tmpdir(), 'bridge-chrome-profile-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1400,1000', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise<string>((ok, fail) => {
    let err = '';
    chrome.stderr!.on('data', (d) => {
      err += String(d);
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) ok(m[1]);
    });
    setTimeout(() => fail(new Error('Chrome did not start')), 15000);
  });
  const finish = (code: number) => {
    chrome.kill('SIGKILL');
    bridgeProc.kill('SIGINT');
    appServer.close();
    localServer.close();
    fakeA.server.close();
    for (const d of [profile, bridgeDir]) try { rmSync(d, { recursive: true, force: true }); } catch { /* in use */ }
    process.exit(code);
  };
  setTimeout(() => { console.log('FAILED (timeout)'); finish(1); }, 240_000);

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

  const printed: string[] = [];
  const dialogs: string[] = [];
  const network: Array<{ url: string; method: string; t: number }> = [];
  const defaultPortHits: Array<{ url: string; t: number }> = [];
  handlers.set('Runtime.consoleAPICalled', (p) => printed.push(p.args.map((a: any) => a.value ?? a.description ?? '').join(' ')));
  handlers.set('Runtime.exceptionThrown', (p) => printed.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
  handlers.set('Page.javascriptDialogOpening', (p) => {
    dialogs.push(p.message);
    void send('Page.handleJavaScriptDialog', { accept: true });
  });
  handlers.set('Network.requestWillBeSent', (p) => network.push({ url: p.request.url, method: p.request.method, t: Date.now() }));
  // The bridge's default port: never reached, failed inside Chrome
  handlers.set('Fetch.requestPaused', (p) => {
    defaultPortHits.push({ url: p.request.url, t: Date.now() });
    void send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionRefused' });
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: `http://127.0.0.1:${DEFAULT_PORT}/*` }, { urlPattern: `http://localhost:${DEFAULT_PORT}/*` }] });
  // Before the app: every fetch recorded; the permission's state from #perm=… (granted, denied,
  // prompt, typeerror, missing); without #perm the browser's own, its names recorded
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const log = [];
      window.__fetchLog = log;
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        log.push({ url: String(new URL(url, location.href)), method: (init && init.method) || 'GET', headers: init && init.headers ? JSON.parse(JSON.stringify(init.headers)) : null, tas: init && 'targetAddressSpace' in init ? init.targetAddressSpace : null, active: navigator.userActivation ? navigator.userActivation.isActive : null, t: Date.now() });
        return realFetch(input, init);
      };
      // The clipboard: what the page writes, only from the Copy button's click (CASES 35.4)
      window.__copied = [];
      Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => ({ writeText: async (t) => { window.__copied.push({ text: t, active: navigator.userActivation ? navigator.userActivation.isActive : null }); } }), configurable: true });
      window.__permAsked = [];
      const m = /perm=([a-z]+)/.exec(location.hash);
      const mode = m ? m[1] : '';
      if (mode === 'missing') { Object.defineProperty(Navigator.prototype, 'permissions', { get: () => undefined, configurable: true }); return; }
      const perms = navigator.permissions;
      const realQuery = perms.query.bind(perms);
      window.__realPermQuery = realQuery;
      perms.query = async (d) => {
        window.__permAsked.push(d && d.name);
        if (mode === 'typeerror') throw new TypeError('The provided value is not a valid enum value of type PermissionName.');
        if (mode && (d.name === 'loopback-network' || d.name === 'local-network')) return { state: mode };
        return realQuery(d);
      };
    })();`,
  });

  const js = async (expression: string): Promise<any> => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression: string, ms = 10000): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { if (await js(expression)) return true; } catch { /* loading */ }
      await sleep(100);
    }
    return false;
  };
  const size = (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const open = async (url: string) => {
    await send('Page.navigate', { url });
    return until(`document.readyState === 'complete' && !!document.getElementById('menu-start') && !!window.__fetchLog`, 15000);
  };
  const click = (sel: string) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const choose = (group: string, val: string) => click(`#${group} button[data-val="${val}"]`);
  // 2026-11-22 (CASES 39): the main menu's one battle entry, Battle, opens Match setup with the
  // choices as they were left (the first time You against the rules); what AI vs AI did, an LLM
  // on both sides (a side that has one keeps it), is Battle, then LLM on each side
  const aiVsAi = async () => {
    await click('#title-battle');
    for (const g of ['cfg-west', 'cfg-opponent'])
      if (!(await js(`document.querySelector('#${g} button.active')?.dataset.val ?? ''`)).includes('llm')) await choose(g, 'llm');
  };
  // A real click: mouse events from the browser, with user activation
  const realClick = async (sel: string) => {
    const at = await js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    return Date.now();
  };
  const text = (id: string) => js(`document.getElementById(${JSON.stringify(id)}).textContent.trim().replace(/\\s+/g, ' ')`);
  // Starts the battle from the match intro (2026-11-22, CASES 37: it waits for the player): once
  // it is shown, a real click on it, then until it is gone. False when it never showed or did not go
  const startFromIntro = async (ms = 15000): Promise<boolean> => {
    if (!(await until(`(() => { const o = document.getElementById('loading-overlay'); return getComputedStyle(o).display !== 'none' && !o.classList.contains('fading'); })()`, ms))) return false;
    await realClick('#loading-overlay');
    return until(`getComputedStyle(document.getElementById('loading-overlay')).display === 'none'`, ms);
  };
  const ddLabel = (id: string) => js(`document.querySelector('#${id} .dd-label').textContent`);
  const hidden = (id: string) => js(`(() => { const el = document.getElementById(${JSON.stringify(id)}); return el.hidden || el.offsetParent === null; })()`);
  const shot = async (name: string) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(DIR, 'shots', `${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const fetchLog = (): Promise<Array<{ url: string; method: string; headers: Record<string, string> | null; tas: string | null; active: boolean | null; t: number }>> => js('window.__fetchLog');
  const isLoopback = (u: string) => { try { const h = new URL(u).hostname; return h === 'localhost' || h === '[::1]' || /^127\./.test(h); } catch { return false; } };
  const loopbackElsewhere = (log: Array<{ url: string }>) => log.filter((e) => isLoopback(e.url) && new URL(e.url).origin !== APP);
  // Match setup (2026-11-22: from the title screen's Battle, CASES 39) with West's LLM on This
  // computer, East on the rules
  const setupLocal = async () => {
    if ((await js(`document.body.dataset.screen`)) !== 'setup') await aiVsAi();
    await choose('cfg-west', 'llm');
    await choose('cfg-opponent', 'none');
    await choose('cfg-west-way', 'bridge');
  };
  // Start's message next to a side (2026-11-22: no alert): what Start said, and the dialogs opened
  const start = async (side = 'west') => {
    dialogs.length = 0;
    await click('#menu-start');
    await sleep(250);
    const msg = await js(`(() => { const el = document.getElementById('msg-${side}'); return el.hidden ? '' : el.textContent; })()`);
    return msg ? [msg, ...dialogs] : dialogs.slice();
  };
  const menuOpen = () => js(`!document.getElementById('main-menu').hidden`);
  // Start and Back visible in the window and reached by the mouse there; Match setup's body scrolls
  // when it is taller, never sideways
  // Measured once the screen's entrance motion is over (menu-fx.css: cards slide in from their
  // sides; the looping animations are left out); settled: the ms that took, -1 after 2 s
  const layout = () => js(`(async () => {
    const t0 = performance.now();
    const moving = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
    let settled = 0;
    while (moving().length) {
      if (performance.now() - t0 > 2000) { settled = -1; break; }
      await Promise.race([Promise.all(moving().map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 100))]);
    }
    if (settled === 0) settled = Math.round(performance.now() - t0);
    const vis = (id) => { const el = document.getElementById(id); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && (hit === el || el.contains(hit)); };
    const body = document.querySelector('#setup-screen .screen-body');
    return { settled, start: settled >= 0 && vis('menu-start'), back: settled >= 0 && vis('setup-back'), sideways: settled < 0 || body.scrollLeft !== 0 || body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth, overflowY: getComputedStyle(body).overflowY, w: innerWidth, h: innerHeight };
  })()`);
  const dialogOpen = () => js(`document.getElementById('bridge-dialog').open`);
  const closeDialog = async () => { if (await dialogOpen()) await click('#bridge-dialog [data-close]'); };
  // The items that can be chosen (2026-11-22: what the bridge cannot run is listed too, disabled:
  // offRows gives those, "label: why")
  const listItems = (side = 'west') => js(`(() => { const b = document.querySelector('#cfg-${side}-model .dd-button'); if (!b || document.getElementById('pick-${side}').hidden) return []; b.click(); const items = [...document.querySelectorAll('#cfg-${side}-model .dd-item:not(.disabled) .dd-text')].map((i) => i.textContent); b.click(); return items; })()`);
  const offRows = (side = 'west') => js(`(() => { const b = document.querySelector('#cfg-${side}-model .dd-button'); if (!b || document.getElementById('pick-${side}').hidden) return []; b.click(); const items = [...document.querySelectorAll('#cfg-${side}-model .dd-item.disabled')].map((i) => i.querySelector('.dd-text').textContent + ': ' + i.querySelector('.dd-note').textContent); b.click(); return items; })()`);

  try {
    info(`Chrome ${(await send('Browser.getVersion', {}, '')).product}`);

    // ===== 1. The static site (no AI server), first visit, 1024x768 =====
    await size(1024, 768);
    check('S0 the static build loads from 127.0.0.1 (no AI server; DEV off)', await open(`${APP}/static/app.html#perm=prompt`));
    const realPerm = await js(`(async () => { const q = window.__realPermQuery; try { const s = await q({ name: 'loopback-network' }); return 'loopback-network: ' + s.state; } catch (e) { try { const s = await q({ name: 'local-network' }); return 'local-network: ' + s.state; } catch (e2) { return 'neither name: ' + e2.name; } } })()`);
    info(`this Chrome's own permission state for a page on http://127.0.0.1 (the pages below stub it per #perm=): ${realPerm}`);
    await sleep(300);
    await shot('01-title-1024');
    const card = await js(`[...document.querySelectorAll('#connections .conn-card')].filter((l) => !l.hidden).map((l) => l.querySelector('.conn-title').textContent + ': ' + l.querySelector('.conn-status').textContent)`);
    // 2026-11-22 (CASES 35.4): OpenRouter the one main way; the bridge one quiet line until in play
    check('W1 a page without an AI server, no bridge in play: one card, "OpenRouter: Not connected" with Connect, and under it the quiet line "Or use your own computer: Ollama, Claude Code, Codex" (the This computer card hidden)', JSON.stringify(card) === JSON.stringify(['OpenRouter: Not connected']) && (await text('openrouter-connect')) === 'Connect' && (await text('bridge-own')) === 'Or use your own computer: Ollama, Claude Code, Codex' && !(await hidden('bridge-own')) && (await hidden('conn-bridge')) && (await js(`document.getElementById('connections').dataset.own`)) === 'line', JSON.stringify(card));
    await aiVsAi();
    await sleep(400);
    const ways = await js(`['west', 'east'].map((s) => [...document.querySelectorAll('#cfg-' + s + '-way button')].filter((b) => !b.hidden).map((b) => b.textContent.trim()).join('/'))`);
    check('W2 Battle, then LLM on both sides: each side offers the two ways (OpenRouter / This computer), none chosen yet', JSON.stringify(ways) === JSON.stringify(['OpenRouter/This computer', 'OpenRouter/This computer']) && (await js(`!document.querySelector('#cfg-west-way button.active')`)), JSON.stringify(ways));
    await shot('02-ai-vs-ai-1024');
    await sleep(1200);
    let log = await fetchLog();
    check('F0 nothing calls a server on this computer at page load or from the title screen (no request but the page\'s own)', loopbackElsewhere(log).length === 0 && defaultPortHits.length === 0, JSON.stringify(log.map((e) => e.url)));
    await setupLocal();
    check('M1 This computer without an AI server or a bridge: no model list, "Bridge not connected." with Connect… in place; the card the same; no instructions open', (await hidden('pick-west')) && (await text('connect-west-text')) === 'Bridge not connected.' && (await text('connect-west-btn')) === 'Connect…' && (await text('bridge-status')) === 'Bridge not connected' && (await js(`document.getElementById('bridge-disconnect').hidden`)) && !(await dialogOpen()));
    let said = await start();
    check('V1 Start with a side on This computer, no AI server and no bridge: a clear message next to the side (start the bridge, Connect…), no match', said.length === 1 && said[0].startsWith('The West LLM runs on this computer, and the AI bridge is not connected: start it (npm run bridge), then press "Connect…"') && (await menuOpen()), said.join(' | '));
    const claudeAnywhere = await js(`(() => { const items = [...document.querySelectorAll('.dd-item')].map((i) => i.textContent); return { claude: items.filter((t) => /^(Haiku|Sonnet|Opus)$/.test(t)), page: /claude\\.ai|subscription|log ?in|Pro plan|Max plan/i.test(document.body.innerText) }; })()`);
    check('V2 no AI server and no bridge: Claude is offered nowhere (it runs on an AI server, or on a bridge that says claude: true); no claude.ai subscription or login mentioned', claudeAnywhere.claude.length === 0 && !claudeAnywhere.page, JSON.stringify(claudeAnywhere));
    await choose('cfg-west-way', 'openrouter');
    said = await start();
    check('V3 OpenRouter without a connection: the message next to the side', said.length === 1 && said[0].startsWith('The West LLM runs on your OpenRouter account, which is not connected: press "Connect…"'), said.join(' | '));
    await choose('cfg-west-way', 'bridge');
    await shot('03-local-not-connected-1024');

    // Connect without a bridge address: the default port, failed inside Chrome
    check('N0 the permission was not looked at before the click', JSON.stringify(await js('window.__permAsked')) === '[]', JSON.stringify(await js('window.__permAsked')));
    const before = (await fetchLog()).length;
    const clickedAt = await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    log = await fetchLog();
    const first = loopbackElsewhere(log)[0];
    check('F1 the first request to this computer comes from the click (Connect… in Match setup): GET http://127.0.0.1:8642/api/bridge (the default port), made while the click\'s user activation was active, with targetAddressSpace "loopback"', log.length > before && !!first && first.url === `http://127.0.0.1:${DEFAULT_PORT}/api/bridge` && first.active === true && first.tas === 'loopback' && first.t >= clickedAt - 50, JSON.stringify(first));
    check('F2 Chrome failed it itself (the default port is never reached by these tests)', defaultPortHits.length === 1 && defaultPortHits[0].url === `http://127.0.0.1:${DEFAULT_PORT}/api/bridge`, JSON.stringify(defaultPortHits));
    await until(`document.getElementById('bridge-dialog').open`, 3000);
    const helpText = await text('bridge-help');
    const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
    check('N1 not reached: "Not reached at http://127.0.0.1:8642" with Try again (the card now in play), and the instructions in a dialog (not in the form): what the command connects ("the AI tools on your computer: Ollama, Claude Code and Codex", CASES 37.6), the command, the browser\'s question the first time (2026-11-22, CASES 35.4)', (await text('bridge-status')) === `Not reached at http://127.0.0.1:${DEFAULT_PORT}` && (await text('bridge-dialog-status')) === `Not reached at http://127.0.0.1:${DEFAULT_PORT}` && (await text('bridge-connect')) === 'Try again' && (await text('connect-west-btn')) === 'Try again' && !(await js(`document.getElementById('conn-bridge').hidden`)) && (await dialogOpen()) && /Run this command in a terminal\. It connects this page to the AI tools on your computer: Ollama, Claude Code and Codex\./.test(helpText) && !(await js(`document.getElementById('bridge-help-start').hidden`)) && (await js(`document.getElementById('bridge-help-denied').hidden`)) && /The first time, the browser asks whether this site may reach your computer: allow it\./.test(await text('bridge-help-start')), helpText);
    const commands = (await js(`document.querySelector('#bridge-help .bridge-commands').textContent`)).trim().split('\n').map((l: string) => l.trim());
    check('N2 the command is the README\'s ("Play the online demo with your own model"): one npx command, nothing else to add for Codex', JSON.stringify(commands) === JSON.stringify(['npx https://aakin21.github.io/2D-Battle-Simulation/ai-bridge.tgz']) && commands.every((c: string) => readme.includes(c)) && !helpText.includes('codex-sdk') && !readme.includes('codex-sdk'), JSON.stringify(commands));
    check('N3 the commands can be selected to copy (the page is not selectable elsewhere)', (await js(`getComputedStyle(document.querySelector('.bridge-commands')).userSelect`)) === 'text');
    check('N4 the permission was looked at only after the request failed, by its two names, never "local-network-access"', JSON.stringify(await js('window.__permAsked')) === JSON.stringify(['loopback-network']), JSON.stringify(await js('window.__permAsked')));
    const helpBox = await js(`(() => { const d = document.getElementById('bridge-dialog').getBoundingClientRect(); const h = document.getElementById('bridge-help').getBoundingClientRect(); return { inside: d.left >= 0 && d.right <= innerWidth && d.top >= 0 && d.bottom <= innerHeight && h.left >= d.left - 0.5 && h.right <= d.right + 0.5 }; })()`);
    check('L1b the instructions\' dialog fits the window, the help inside it (a long command scrolls in its own box)', helpBox.inside, JSON.stringify(helpBox));
    await shot('04-not-reached-1024');
    await closeDialog();
    let lay = await layout();
    check('L1 1024x768, Match setup after the instructions: Start and Back in the window and reached by the mouse, nothing sideways', lay.start && lay.back && !lay.sideways && lay.overflowY === 'auto' && lay.w === 1024 && lay.h === 768, JSON.stringify(lay));
    // A narrow window: the longest command is wider than the dialog there
    await size(560, 720);
    await sleep(150);
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-dialog').open`, 8000);
    const narrow = await js(`(() => { const d = document.getElementById('bridge-dialog').getBoundingClientRect(); const pre = document.querySelector('.bridge-commands'); return { inside: d.left >= 0 && d.right <= innerWidth, preScrolls: pre.scrollWidth > pre.clientWidth }; })()`);
    await sleep(500);
    await shot('04b-not-reached-560');
    await closeDialog();
    lay = await layout();
    check('L3 a 560 px window: the instructions stay inside the window (the long command scrolls in its own box); Match setup: nothing sideways, Start and Back in view', narrow.inside && narrow.preScrolls && !lay.sideways && lay.start && lay.back, JSON.stringify([narrow, lay]));
    await size(1024, 768);

    // ===== 2. The permission denied, a TypeError, no API =====
    check('P0 a new page load', await open(`${APP}/static/app.html?p=denied#perm=denied`));
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent === 'Blocked by the browser'`, 8000);
    await until(`document.getElementById('bridge-dialog').open`, 3000);
    const deniedText = await text('bridge-help-denied');
    check('P1 denied: "Blocked by the browser" and, in the dialog, only how to allow it again in the site settings (the start instructions hidden: the bridge may be running), then Try again; the card\'s button says "How to allow it" (2026-11-22)', (await text('bridge-status')) === 'Blocked by the browser' && !(await hidden('bridge-help-denied')) && (await js(`document.getElementById('bridge-help-start').hidden`)) && /site settings/.test(deniedText) && /Local network access/.test(deniedText) && /Try again/.test(deniedText) && (await text('bridge-retry')) === 'Try again' && (await text('bridge-help-open')) === 'How to allow it', deniedText);
    await shot('05-denied-1024');
    await open(`${APP}/static/app.html?p=typeerror#perm=typeerror`);
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    check('P2 both names unknown (TypeError): taken as "prompt": not reached with the instructions, not "blocked"; both names tried, never the old one', (await text('bridge-status')).startsWith('Not reached') && JSON.stringify(await js('window.__permAsked')) === JSON.stringify(['loopback-network', 'local-network']), JSON.stringify(await js('window.__permAsked')));
    await open(`${APP}/static/app.html?p=missing#perm=missing`);
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    check('P3 no Permissions API: not reached with the instructions, no exception', (await text('bridge-status')).startsWith('Not reached') && !printed.some((p) => p.startsWith('exception:')));
    await open(`${APP}/static/app.html?p=granted#perm=granted`);
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    check('P4 granted but nothing there: not reached (the bridge is not running), not "blocked"', (await text('bridge-status')).startsWith('Not reached'));

    // ===== 3. A fake bridge: what it says, shown and checked =====
    const A = `http://127.0.0.1:${fakeA.port}`;
    check('B0 a page opened with ?ai=<a bridge on this computer> (remembered)', await open(`${APP}/static/app.html?ai=${A}#perm=prompt`));
    await sleep(1500);
    log = await fetchLog();
    check('B1 a bridge given while the permission is "prompt" is not called when the page loads (no request to it until a click; CASES 35.3: with "granted" it is)', fakeA.asked.length === 0 && loopbackElsewhere(log).length === 0, JSON.stringify(fakeA.asked));
    check('B2 the card (in play: the page came with its address) invites the one click, with Connect and Disconnect (to forget it)', (await text('bridge-status')) === `Your computer's bridge is waiting: press Connect (${A})` && !(await hidden('conn-bridge')) && !(await hidden('bridge-disconnect')) && !(await hidden('bridge-connect')));
    await setupLocal();
    await choose('cfg-west', 'jev+llm');
    said = await start();
    check('V4 LLM + Jev while the page\'s AI server is a bridge: refused at Start, saying the bridge serves the LLM only', said.length === 1 && /set to "LLM \+ Jev", but the AI bridge serves the LLM only: Jev and SubQ Snap are not available through it/.test(said[0]), said.join(' | '));
    await choose('cfg-west', 'snap+llm');
    said = await start();
    check('V5 LLM + Snap likewise', said.length === 1 && /"LLM \+ Snap", but the AI bridge serves the LLM only/.test(said[0]), said.join(' | '));
    await choose('cfg-west', 'llm');
    said = await start();
    check('V6 a remembered bridge not reached on this page yet: Start says to press Connect… first', said.length === 1 && /has not reached yet: press "Connect…" first/.test(said[0]), said.join(' | '));
    fakeA.delayMs = 1000;
    const clickA = await realClick('#connect-west-btn');
    await sleep(200);
    const checking = await text('bridge-status');
    const disabledWhile = await js(`document.getElementById('connect-west-btn').disabled && document.getElementById('bridge-connect').disabled`);
    said = await start();
    check('B2b while the bridge is asked: "Checking <address>…" with the browser\'s question explained, Connect… disabled; Start waits', checking === `Checking ${A}… If the browser asks whether this site may access apps on this device, allow it.` && disabledWhile === true && said.length === 1 && said[0] === 'Still checking the AI bridge: wait a moment, then press Start again.', `${checking} | ${said.join(' | ')}`);
    await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    fakeA.delayMs = 0;
    log = await fetchLog();
    const toA = log.filter((e) => e.url.startsWith(A));
    check('B3 Connect…: the status call to the bridge, from the click (user activation), with targetAddressSpace "loopback"; the bridge saw this page\'s Origin', toA.length === 1 && toA[0].url === `${A}/api/bridge` && toA[0].tas === 'loopback' && toA[0].active === true && toA[0].t >= clickA - 50 && fakeA.asked[0] === `GET /api/bridge ${APP}`, JSON.stringify([toA, fakeA.asked]));
    const details = await text('bridge-details');
    // The card is on the title screen (Match setup is shown): its buttons' own hidden state
    const b4 = { status: await text('bridge-status'), connect: await js(`document.getElementById('bridge-connect').hidden`), disconnect: await js(`document.getElementById('bridge-disconnect').hidden`), dialog: await dialogOpen() };
    // 2026-11-22 (CASES 33.3): one line of what it runs and what not (its status is 1.0.0's)
    check('B4 connected: "Bridge connected: <address>", what it runs (the models it lists) and what not (Claude, Codex, Gemini, OpenRouter); Connect and How to start it hidden, Disconnect shown; no dialog', (await text('bridge-status')) === `Bridge connected: ${A}` && details.startsWith('Runs qwen3:14b, llama3.3 (local). Off: Claude, Codex, Gemini, OpenRouter; see Match setup.') && b4.connect && !b4.disconnect && !b4.dialog && (await js(`document.getElementById('bridge-help-open').hidden`)), JSON.stringify([b4, details]));
    const items = await listItems();
    const off4 = await offRows();
    check('B5 the list offers the names a model may have and "Other name…"; the bad name and the number are left out; Claude (claude: false), Codex and Gemini (an older bridge: not said) and OpenRouter (no key) listed disabled with why, not offered', JSON.stringify(items) === JSON.stringify(['qwen3:14b', 'llama3.3', 'Other name…']) && off4.length === 4 && off4[0].startsWith('Claude: ') && /older version/.test(off4[1]) && /older version/.test(off4[2]) && off4[3].startsWith('OpenRouter: No OPENROUTER_API_KEY on the bridge'), JSON.stringify([items, off4]));
    const xss = await js(`({ img: document.querySelectorAll('#main-menu img, #cfg-west-model img, #bridge-details img').length, flag: window.__xss === undefined, shown: document.getElementById('bridge-details').textContent })`);
    check('B6 the refused name is shown as text, never as HTML: no <img> made, its onerror never ran; the card says names were left out', xss.img === 0 && xss.flag && /Left out 2 names that cannot be a model's: "<img src=x onerror="window\.__xss=1">"\./.test(xss.shown), JSON.stringify(xss));
    check('B7 the list picked the first model (the name field hidden while a listed model is chosen)', (await ddLabel('cfg-west-model')) === 'qwen3:14b' && (await hidden('cfg-west-local-id')) && !(await hidden('pick-west')));
    await realClick('#cfg-west-model .dd-button');
    await sleep(150);
    const fit = await js(`(() => { const l = document.querySelector('#cfg-west-model .dd-list').getBoundingClientRect(); const b = document.querySelector('#setup-screen .screen-body').getBoundingClientRect(); return { inside: l.top >= b.top - 0.5 && l.bottom <= b.bottom + 0.5, l: [Math.round(l.top), Math.round(l.bottom)], b: [Math.round(b.top), Math.round(b.bottom)] }; })()`);
    check('B8 the opened list stays inside Match setup\'s scrolling body (not cut off)', fit.inside, JSON.stringify(fit));
    await shot('06-connected-list-open-1024');
    const item = (label: string) => js(`(() => { const i = [...document.querySelectorAll('#cfg-west-model .dd-item')].findIndex((e) => e.textContent === ${JSON.stringify(label)}); return '#cfg-west-model .dd-item[data-index="' + i + '"]'; })()`);
    await realClick(await item('llama3.3'));
    await sleep(100);
    check('B9 picking llama3.3: the side runs local:llama3.3', (await ddLabel('cfg-west-model')) === 'llama3.3' && (await js(`document.getElementById('setup-west').dataset.ready`)) === 'true');
    await realClick('#cfg-west-model .dd-button');
    await sleep(100);
    await realClick(await item('Other name…'));
    await sleep(100);
    check('B10 "Other name…" shows the field and puts the focus there', !(await hidden('cfg-west-local-id')) && (await js(`document.activeElement.id`)) === 'cfg-west-local-id');
    await js(`document.getElementById('cfg-west-local-id').value = 'llama3.3'`);
    check('V9 the card\'s OpenRouter line: "Not connected" (this bridge has no OpenRouter key)', (await text('openrouter-status')) === 'Not connected');
    await shot('07-connected-1024');
    await click('#setup-back');
    await realClick('#bridge-disconnect');
    await sleep(150);
    const stored = await js(`localStorage.getItem('aiServer')`);
    await aiVsAi();
    check('B11 Disconnect: forgets the bridge (this site again: storage base ""), "Bridge not connected"; West keeps This computer, with Connect… in place of the list', (await text('bridge-status')) === 'Bridge not connected' && JSON.parse(stored).base === '' && (await hidden('pick-west')) && !(await hidden('connect-west')) && (await js(`document.querySelector('#cfg-west-way button.active')?.dataset.val`)) === 'bridge' && (await js(`document.getElementById('bridge-disconnect').hidden`)), stored);

    // Variants: no list, an empty list, no local server
    for (const [name, local, want] of [
      ['no list (null)', { url: 'http://localhost:11434', models: null }, 'The bridge got no model list from the local server: type the name.'],
      ['an empty list', { url: 'http://localhost:11434', models: [] }, 'The local server has no models yet (ollama pull qwen3:14b): type the name.'],
    ] as const) {
      fakeA.status = { bridge: true, version: '1.0.0', llm: { claude: false, openrouter: false, local } };
      await open(`${APP}/static/app.html?ai=${A}#perm=prompt`);
      await setupLocal();
      await realClick('#connect-west-btn');
      await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
      check(`B12 ${name}: "Other name…" alone, its field with a hint`, JSON.stringify(await listItems()) === '["Other name…"]' && !(await hidden('cfg-west-local-id')) && (await text('cfg-west-hint')) === want, await text('cfg-west-hint'));
    }
    fakeA.status = { bridge: true, version: '1.0.0', llm: { claude: false, openrouter: false, local: { url: null, models: null } } };
    await open(`${APP}/static/app.html?ai=${A}#perm=prompt`);
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    said = await start();
    check('V10 a bridge with no usable local server address (and no Claude or OpenRouter): This computer runs nothing here; Start refuses, naming LOCAL_LLM_URL', said.length === 1 && /runs no model this page can use/.test(said[0]) && /LOCAL_LLM_URL cannot work/.test(said[0]) && /no model this page can use/.test(await text('connect-west-text')), said.join(' | '));

    // Try again after starting a bridge
    await open(`${APP}/static/app.html?ai=http://127.0.0.1:${CLOSED}#perm=prompt`);
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    const notThere = await text('bridge-status');
    const late = fakeBridge(STATUS_A);
    late.port = await listen(late.server, CLOSED);
    await until(`document.getElementById('bridge-dialog').open`, 3000);
    await realClick('#bridge-retry');
    const again = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    check('B13 not reached on a port with nothing on it, then the bridge started and Try again (in the dialog): connected, the dialog closes', notThere === `Not reached at http://127.0.0.1:${CLOSED}` && again && late.asked.length === 1 && !(await dialogOpen()), notThere);
    late.server.close();

    // ===== 4. A bridge with Claude and an OpenRouter key (dev build: Start read without starting) =====
    fakeA.status = { bridge: true, version: '1.0.0', llm: { claude: true, openrouter: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } } };
    await open(`${APP}/dev/app.html?ai=${A}#perm=prompt`);
    check('D0 the dev build with a bridge given: the card\'s bridge line shows (the bridge is not the page\'s own server)', !(await hidden('conn-bridge')) && (await hidden('conn-server')));
    await setupLocal();
    await realClick('#connect-west-btn');
    await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    const all = await listItems();
    const pick = (label: string) => js(`(() => { document.querySelector('#cfg-west-model .dd-button').click(); [...document.querySelectorAll('#cfg-west-model .dd-item')].find((i) => i.textContent === ${JSON.stringify(label)}).click(); })()`);
    await pick('Sonnet');
    dialogs.length = 0;
    const claudeRun = await js(`JSON.stringify(window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null)`);
    await pick('Claude Sonnet 5.5');
    const routerRun = await js(`JSON.stringify(window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null)`);
    check('V11 a bridge with claude: true and openrouter: true: its list has its local models, Claude and OpenRouter; Claude and OpenRouter sides pass Start\'s reading; the card says the bridge\'s OpenRouter key is used', all.includes('qwen3:14b') && all.includes('Sonnet') && all.includes('Claude Sonnet 5.5') && claudeRun === '"sonnet"' && routerRun === '"openrouter:anthropic/claude-sonnet-5.5"' && dialogs.length === 0 && (await text('openrouter-status')) === "Not connected (the AI bridge's key is used)", `${claudeRun} ${routerRun} ${dialogs.join(' | ')} ${await text('openrouter-status')}`);
    await click('#setup-back');
    await realClick('#bridge-disconnect');
    await sleep(150);
    check('D1 Disconnect on the dev build: this site again, which has its own AI server: the bridge line goes, "AI server: this site"', (await hidden('conn-bridge')) && !(await hidden('conn-server')) && (await text('server-status')) === 'this site' && JSON.parse(await js(`localStorage.getItem('aiServer')`)).base === '');

    // ===== 5. A whole round against the REAL bridge (dev build, for window.sim) =====
    await size(1920, 1080);
    check('G0 the dev build opened with ?ai=<the real bridge>', await open(`${APP}/dev/app.html?ai=${REAL}#perm=prompt`));
    await setupLocal();
    await choose('cfg-timing', 'paused');
    await realClick('#connect-west-btn');
    const connected = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 10000);
    const realDetails = await text('bridge-details');
    check('G1 the real bridge reached from the page: its status lists the fake server\'s models (the bridge itself left out "bad name!"); Claude, Codex, Gemini off (no SDKs, no key), no OpenRouter key', connected && realDetails === 'Runs qwen3:14b, llama3.3 (local). Off: Claude, Codex, Gemini, OpenRouter; see Match setup.' && modelsAsked >= 2, realDetails);
    check('G2 the list picked qwen3:14b', (await ddLabel('cfg-west-model')) === 'qwen3:14b');
    const realOff = await offRows();
    check('G2b the real bridge\'s 1.1.0 status in the list: Claude disabled (no Agent SDK there), Codex with the bridge\'s own reason (no codex on its PATH: not installed, how to), Gemini "Set GEMINI_API_KEY…", OpenRouter no key', realOff.length === 4 && realOff[0].startsWith("Claude: The bridge could not load Anthropic's Agent SDK") && realOff[1].startsWith('Codex: Codex is not installed on this computer (codex not found on PATH). Install it (npm install -g @openai/codex), run codex once and sign in, then restart the bridge.') && realOff[2] === 'Gemini: Set GEMINI_API_KEY where you start the bridge (.env.local or the environment), then start it again.' && realOff[3].startsWith('OpenRouter: '), JSON.stringify(realOff));
    lay = await layout();
    check('L2 1920x1080: Start and Back in the window and reached, no sideways scroll', lay.start && lay.back && !lay.sideways, JSON.stringify(lay));
    await shot('08-real-bridge-connected-1920');
    dialogs.length = 0;
    await realClick('#menu-start');
    const begun = await startFromIntro();
    const decided = await until(`!!window.ai?.west?.llm && window.ai.west.llm.decisions.length >= 1`, 45000);
    const round = await js(`(() => { const llm = window.ai.west.llm; const h = window.sim.stateManager.getHeroes().find((x) => x.faction === 0 && x.heroIndex === 1); return { decisions: llm.decisions.length, orders: llm.decisions[0]?.orders, rejected: llm.decisions[0]?.rejected, model: llm.decisions[0]?.model, via: llm.via, failure: llm.failure, endpoint: llm.opts.endpoint, last: h?.lastLlmCommand?.type, reason: h?.lastLlmCommand?.reason }; })()`);
    check('G3 Start: the LLM asks the real bridge, which asks the fake local server; its orders reach the heroes through the command interface (hero 1 holds, with the reason)', begun && decided && dialogs.length === 0 && round.endpoint === `${REAL}/api/llm` && round.via === 'server' && round.failure === null && /^hero 1: hold .*\(keep the line\)$/.test(round.orders?.[0] ?? '') && round.last === 'hold' && round.reason === 'keep the line', JSON.stringify(round));
    check('G4 the fake local server got the model chosen in the list, stream false, the rulebook and the report', chats.length >= 1 && chats[0].model === 'qwen3:14b' && chats[0].stream === false && chats[0].messages[0].role === 'system' && chats[0].messages[0].content.length > 1000 && /"objective"/.test(chats[0].messages[chats[0].messages.length - 1].content), JSON.stringify(chats[0] && { model: chats[0].model, stream: chats[0].stream, n: chats[0].messages.length }));
    log = await fetchLog();
    const toReal = log.filter((e) => e.url.startsWith(REAL));
    const own = log.filter((e) => e.url.startsWith(APP));
    check('G5 every request to the bridge (the status call and each /api/llm) carried targetAddressSpace "loopback"; the page\'s own requests (its replay list) none', toReal.length >= 2 && toReal.every((e) => e.tas === 'loopback') && toReal.filter((e) => e.url.endsWith('/api/llm')).length >= 1 && own.length >= 1 && own.every((e) => e.tas === null), JSON.stringify([toReal.length, own.map((e) => `${e.url} ${e.tas}`)]));
    const armies = await js(`[...document.querySelectorAll('#armies-body .army-who')].map((e) => e.textContent)`);
    const panel = await js(`document.querySelector('#ai-col-west .army-who')?.textContent ?? ''`);
    check('C1 wording: the Armies header and the AI panel name the commander as the menu does ("LLM: qwen3:14b (Local)"; East "Rules")', JSON.stringify(armies) === JSON.stringify(['LLM: qwen3:14b (Local)', 'Rules']) && panel === 'LLM: qwen3:14b (Local)', JSON.stringify([armies, panel]));
    await shot('09-match-running-1920');
    const matchLog = await js(`JSON.stringify(window.sim.ui.matchLog.build(window.sim.stateManager, null))`);
    check('G6 the match log has nothing of the bridge\'s status (not the other listed model, its local server, "bridge" fields), but the model used', matchLog.includes('local:qwen3:14b') && !matchLog.includes('llama3.3') && !matchLog.includes('localUrl') && !matchLog.includes('api/bridge') && !matchLog.includes(`127.0.0.1:${LOCAL_PORT}`) && !/"bridge"/.test(matchLog), String(matchLog.length));
    // The result card, as the end of a match shows it
    await js(`(() => { const ui = window.sim.ui; ui.hud.showResult({ winner: 0, time: 200, survivors: 12, reason: 'elimination' }, { ...ui.lastConfig, friendlyAI: 'jev+llm', friendlyTactical: 'snap', friendlyModel: 'openrouter:google/gemini-3.8-flash', enemyAI: 'llm', enemyModel: 'opus' }, { restart() {}, menu() {}, log() {}, watch: null, saveReplay: null }); })()`);
    const heads = await js(`[...document.querySelectorAll('#match-result th')].map((e) => e.textContent).filter(Boolean)`);
    check('C2 wording: the result card\'s columns say "LLM + Snap: Gemini 3.8 Flash (OpenRouter)" and "LLM: Opus" (as the menu: LLM, LLM + Jev, LLM + Snap)', JSON.stringify(heads) === JSON.stringify(['West · LLM + Snap: Gemini 3.8 Flash (OpenRouter)', 'East · LLM: Opus']), JSON.stringify(heads));
    await shot('10-result-card-1920');
    await js(`window.sim.ui.hud.hideResult()`);

    // ===== 6. A tunnel: no option on its requests =====
    await size(1024, 768);
    await open(`${APP}/dev/app.html?ai=https://tunnel.example.test#perm=prompt`);
    check('T0 a tunnel given in the link: the page\'s own AI server elsewhere: the card names it, no bridge line', (await hidden('conn-bridge')) && (await text('server-status')) === 'https://tunnel.example.test');
    await aiVsAi();
    await choose('cfg-west', 'jev+llm');
    await choose('cfg-opponent', 'none');
    // 2026-11-22: Match setup asks the page's own AI server (the tunnel) once what it runs; this one
    // cannot be reached (no name resolves), so the list is the one the AI server always had
    await until(`(window.__fetchLog || []).some((e) => e.url === 'https://tunnel.example.test/api/bridge')`, 5000);
    await sleep(500);
    check('T0b the AI server is preselected (Claude Sonnet: its status could not be read, so its list is as before)', (await js(`document.querySelector('#cfg-west-way button.active')?.dataset.val`)) === 'server' && (await ddLabel('cfg-west-model')) === 'Sonnet');
    const statusAsk = (await fetchLog()).filter((e) => e.url === 'https://tunnel.example.test/api/bridge');
    check('T0c the tunnel asked its status once, GET, without targetAddressSpace, with ngrok\'s header and no Content-Type (the AI password too when the link gave one)', statusAsk.length === 1 && statusAsk[0].method === 'GET' && statusAsk[0].tas === null && JSON.stringify(statusAsk[0].headers) === '{"ngrok-skip-browser-warning":"1"}', JSON.stringify(statusAsk));
    await realClick('#menu-start');
    await startFromIntro();
    await until(`(window.__fetchLog || []).some((e) => e.url.endsWith('/api/llm')) && (window.__fetchLog || []).some((e) => e.url.endsWith('/api/jev'))`, 15000);
    log = await fetchLog();
    const tunnel = log.filter((e) => e.url.startsWith('https://tunnel.example.test/'));
    check('T1 a tunnel: the LLM and Jev requests (and the status) go to it without targetAddressSpace', tunnel.some((e) => e.url.endsWith('/api/llm')) && tunnel.some((e) => e.url.endsWith('/api/jev')) && tunnel.every((e) => e.tas === null), JSON.stringify(tunnel.map((e) => `${e.url} ${e.tas}`)));

    // ===== 7. Arriving with a bridge's address (2026-11-22, CASES 35.3), the quiet line and the
    // copy button (CASES 35.4) =====
    await size(1024, 768);
    const STATUS_C = { bridge: true, version: '1.1.0', llm: { claude: true, codex: { available: true }, gemini: false, openrouter: false, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] }, custom: [] } };
    fakeA.status = STATUS_C;
    const askedBefore = () => fakeA.asked.length;
    const toBridge = async () => (await fetchLog()).filter((e) => e.url.startsWith(A));
    // Granted: connected at load, no click, no user gesture; ?ai= out of the address bar
    let n0 = askedBefore();
    await open(`${APP}/static/app.html?v=l1&ai=${A}#perm=granted`);
    const silent = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    let reqs = await toBridge();
    check('L1 the page arrives with ?ai=<bridge> and the permission "granted": connected at load with no click (one status call, no user gesture active, targetAddressSpace "loopback"); ?ai= gone from the address bar', silent && reqs.length === 1 && reqs[0].url === `${A}/api/bridge` && reqs[0].active === false && reqs[0].tas === 'loopback' && fakeA.asked.length - n0 === 1 && (await js('location.search')) === '?v=l1', JSON.stringify(reqs));
    const cardC = await text('bridge-details');
    check('L2 ... the card (shown: a bridge in play) says what the bridge runs; Battle with LLM sides then has This computer preselected with its models (Claude, Codex among them), no Connect… in the way', !(await hidden('conn-bridge')) && (await hidden('conn-own')) && cardC.startsWith('Runs qwen3:14b (local); Claude; Codex.') && (await (async () => { await aiVsAi(); await sleep(300); return (await js(`document.querySelector('#cfg-west-way button.active')?.dataset.val`)) === 'bridge' && !(await hidden('pick-west')) && (await listItems()).includes('Codex') && (await listItems()).includes('Sonnet'); })()), cardC);
    await shot('11-arrived-granted-connected-1024');
    // A remembered bridge on a later load: the same rule
    n0 = askedBefore();
    await open(`${APP}/static/app.html?v=l3#perm=granted`);
    const later = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    check('L3 a later load with the bridge remembered (no ?ai=) and "granted": connected again with no click', later && fakeA.asked.length - n0 === 1 && (await toBridge()).every((e) => e.active === false));
    // Prompt: nothing sent until the one click; the card invites it and has the focus
    n0 = askedBefore();
    await open(`${APP}/static/app.html?v=l4#perm=prompt`);
    await sleep(1500);
    reqs = await toBridge();
    const invite = await js(`({ hook: document.getElementById('connections').dataset.bridge, status: document.getElementById('bridge-status').textContent, details: document.getElementById('bridge-details').textContent, focus: document.activeElement && document.activeElement.id, outline: getComputedStyle(document.getElementById('conn-bridge')).outlineStyle })`);
    check('L4 a remembered bridge and the permission "prompt": NO request before a click (none recorded, the bridge asked nothing); the card invites: "Your computer\'s bridge is waiting: press Connect", outlined, its Connect focused, the browser\'s question explained', reqs.length === 0 && fakeA.asked.length === n0 && invite.hook === 'invite' && invite.status === `Your computer's bridge is waiting: press Connect (${A})` && invite.focus === 'bridge-connect' && invite.outline === 'solid' && /browser then asks whether this site may reach your computer/.test(invite.details), JSON.stringify([reqs, invite]));
    await shot('12-invite-1024');
    await size(1440, 900);
    await sleep(200);
    await shot('12-invite-1440');
    await size(1024, 768);
    const clickAt = await realClick('#bridge-connect');
    const one = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    reqs = await toBridge();
    check('L5 ... ONE click connects: one status call, made in the click (user activation), the invitation over', one && reqs.length === 1 && reqs[0].active === true && reqs[0].t >= clickAt - 50 && (await js(`document.getElementById('connections').dataset.bridge`)) === 'connected', JSON.stringify(reqs));
    // Denied: the explanation, no request, no loop
    n0 = askedBefore();
    await open(`${APP}/static/app.html?v=l6&ai=${A}#perm=denied`);
    await sleep(2000);
    reqs = await toBridge();
    check('L6 a bridge given and the permission "denied": no request (none in 2 s, no loop); "Blocked by the browser" with "How to allow it"; no dialog opened by itself', reqs.length === 0 && fakeA.asked.length === n0 && (await text('bridge-status')) === 'Blocked by the browser' && (await text('bridge-help-open')) === 'How to allow it' && !(await dialogOpen()), JSON.stringify(reqs));
    // No such permission in the browser: connected at load (no question can come of it)
    for (const mode of ['typeerror', 'missing']) {
      n0 = askedBefore();
      await open(`${APP}/static/app.html?v=l7${mode}&ai=${A}#perm=${mode}`);
      const ok = await until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
      check(`L7 ${mode === 'typeerror' ? 'both permission names unknown (TypeError)' : 'no Permissions API'}: the browser has no such permission, so the bridge is connected at load with no click`, ok && fakeA.asked.length - n0 === 1 && !printed.some((p) => p.startsWith('exception:')));
    }
    // A failed silent try: nothing wrong left (the bridge not running)
    await open(`${APP}/static/app.html?v=l8&ai=http://127.0.0.1:${CLOSED}#perm=granted`);
    await until(`document.getElementById('bridge-status').textContent.startsWith('Not reached')`, 8000);
    check('L8 granted but the bridge not running: "Not reached at <address>" with Try again, no dialog opened by itself (no click asked for it), no request loop', (await text('bridge-status')) === `Not reached at http://127.0.0.1:${CLOSED}` && (await text('bridge-connect')) === 'Try again' && !(await dialogOpen()) && (await fetchLog()).filter((e) => e.url.includes(`:${CLOSED}/`)).length === 1);
    // First visit: the quiet line opens the dialog; the Copy button
    await js(`localStorage.removeItem('aiServer')`);
    await open(`${APP}/static/app.html?v=l9#perm=prompt`);
    await sleep(1500); // the entrance motion over
    await shot('13-first-visit-1024');
    await size(1440, 900);
    await sleep(200);
    await shot('13-first-visit-1440');
    await size(1024, 768);
    const copiedBefore = await js('window.__copied.length');
    await realClick('#bridge-own');
    await until(`document.getElementById('bridge-dialog').open`, 3000);
    const firstDlg = await js(`({ start: !document.getElementById('bridge-help-start').hidden, status: document.getElementById('bridge-dialog-status').textContent, copy: document.getElementById('bridge-copy').textContent.trim() })`);
    await shot('14-own-computer-dialog-1024');
    await realClick('#bridge-copy');
    await until(`window.__copied.length > 0`, 3000);
    const copied = await js('window.__copied');
    const copyText = await text('bridge-copy');
    check('L9 the quiet line opens the dialog (how to start it, no status, nothing asked); its Copy writes exactly the command to the clipboard, only on the click (user activation), and shows "Copied"', firstDlg.start && firstDlg.status === '' && firstDlg.copy === 'Copy' && copiedBefore === 0 && copied.length === 1 && copied[0].text === 'npx https://aakin21.github.io/2D-Battle-Simulation/ai-bridge.tgz' && copied[0].active === true && copyText === 'Copied' && loopbackElsewhere(await fetchLog()).length === 0, JSON.stringify([firstDlg, copied, copyText]));
    await shot('14b-copied-1024');
    await closeDialog();
    // A page with its own AI server: unchanged (no line, no card, nothing asked of this computer)
    await open(`${APP}/dev/app.html?v=l10#perm=granted`);
    await sleep(1000);
    check('L10 a page with its own AI server (the dev build): its AI server card and OpenRouter\'s; neither the quiet line nor the This computer card; nothing asked of a server on this computer', !(await hidden('conn-server')) && (await hidden('conn-own')) && (await hidden('conn-bridge')) && (await js(`document.getElementById('connections').dataset.own`)) === 'none' && loopbackElsewhere(await fetchLog()).length === 0);

    // ===== Nothing anywhere else =====
    const outside = network.filter((n) => !/^(data|blob|about|chrome-extension):/.test(n.url) && !n.url.startsWith(APP) && !n.url.startsWith(REAL) && !n.url.startsWith(`http://127.0.0.1:${fakeA.port}`) && !n.url.startsWith(`http://127.0.0.1:${CLOSED}`) && !n.url.startsWith('https://tunnel.example.test/') && !n.url.startsWith(`http://127.0.0.1:${DEFAULT_PORT}/`));
    check('X1 no request went anywhere but the app, the bridges, the closed port, the unresolvable tunnel and the default port failed inside Chrome', outside.length === 0, outside.map((n) => n.url).join(', '));
    check('X2 no uncaught exception in the page', !printed.some((p) => p.startsWith('exception:')), printed.filter((p) => p.startsWith('exception:')).join(' | '));
  } catch (err) {
    check('no error while driving the page', false, String((err as Error)?.stack ?? err));
  }
  console.log(failed === 0 && passed > 0 ? `ALL PASS (${passed})` : `FAILED (${passed} passed, ${failed} failed)`);
  finish(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.log(`FAILED (${String(err)})`);
  process.exit(1);
});
