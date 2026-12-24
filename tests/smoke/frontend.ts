// The front end (CASES 29, 2026-11-22) in the real app in headless Chrome, driven through the
// DevTools protocol (built and started by frontend.sh): the title screen, Match setup, the
// Sandbox, the pause menu, the AI connections cards, the attract battle, the hints and the
// shipped replays; (CASES 33) the ways an LLM runs on a bridge or the page's own AI server, their
// model lists and labels. Every scenario runs in a browser context of its own (fresh storage).
//   - The app is served on 127.0.0.1: /<static|dev>/<replays root>/<file>, the replays roots
//     differing only in their replays/ folder (with: one fixture battle, many: two, empty, bad: a
//     damaged file, none: no index).
//   - openrouter.ai is answered inside Chrome by a fake (Fetch domain): the auth page sends the
//     visitor back with a code, the key exchange gives a fake key. No request leaves the machine
//     but to 127.0.0.1, and no host name resolves but 127.0.0.1.
//   - Fake AI bridges answer GET /api/bridge with crafted statuses (and POST /api/llm with orders
//     when asked to); the bridge's default port (8642) is failed inside Chrome, never reached.
//   - The dev build's own AI server: the app server answers GET /api/bridge with a crafted status
//     (devStatus; null: 404, as a dev server older than it).
//   - Real key and mouse events (Input domain) where focus, Tab order and user activation matter.
// Checks are about behaviour, visibility and geometry, not colours, durations or decorative
// classes. Screenshots go to the shots folder (argument 3). No real AI service is called.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import type { AddressInfo } from 'node:net';
import { BATTLE_CONFIG, DEFAULT_CONFIG } from '@repo/src/types/types';
import { MATCH_TIME_LIMIT, CONTROL_TIME_LIMIT, BASE_HP } from '@repo/src/engine/Rules';
import { LLM_INTERVAL_SEC } from '@repo/src/ai/LlmController';
import { JEV_INTERVAL_SEC } from '@repo/src/ai/GameRules';
import { generateTerrain, seededRandom } from '@repo/src/state/TerrainGen';
import { encodeGrid, decodeGrid } from '@repo/src/state/MapStore';
import { FIXED_MAP } from '@repo/src/maps/fixedMap';

const DIR = process.argv[2]; // out/frontend (static/, dev/, fixture folders)
const REPO = process.argv[3];
const SHOTS = process.argv[4];
const ONLY = process.argv.slice(5);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEFAULT_PORT = 8642; // never contacted: Chrome fails these requests itself
const FAKE_KEY = 'sk-or-v1-frontend-test-key-0000';

let passed = 0;
let failed = 0;
let scenario = '';
const check = (name: string, ok: boolean, extra: unknown = '') => {
  if (ok) passed++;
  else failed++;
  const more = extra === '' ? '' : `  (${(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 700)})`;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${scenario}] ${name}${more}`);
};
const info = (line: string) => console.log(`INFO  [${scenario}] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const listen = (server: http.Server, port = 0) =>
  new Promise<number>((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => ok((server.address() as AddressInfo).port));
  });

// ===== The app on 127.0.0.1 =====
const ROOTS: Record<string, string | null> = { with: 'fixture', many: 'many', empty: 'empty', bad: 'bad', none: null };
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const served: string[] = [];
// The title screen's recording (attract/battle.replay next to the page, CASES 31): the
// repository's file as built (public/attract/), or missing, damaged (cut in half), or late
const ATTRACT_FILE = () => join(REPO, 'public/attract/battle.replay');
let attractServe: 'real' | 'missing' | 'damaged' | 'slow' = 'real';
let attractDelayMs = 0;
const attractAsked: { at: number; path: string }[] = [];
let attractAborted = 0;
// The dev server's GET /api/bridge (2026-11-22): what the dev build's page is told its own AI
// server runs; null: 404 (a dev server older than the status)
let devStatus: unknown = null;
const devStatusAsked: string[] = [];
const appServer = http.createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  served.push(path);
  if (path === '/api/bridge') {
    devStatusAsked.push(`${req.method} ${req.url} ${req.headers.origin ?? '-'}`);
    res.writeHead(devStatus === null ? 404 : 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(devStatus ?? { error: 'not found' }));
  }
  const m = /^\/(static|dev)\/(with|many|empty|bad|none)\/(replays\/|attract\/)?([A-Za-z0-9._-]+)$/.exec(path);
  if (m && m[3] === 'attract/') {
    attractAsked.push({ at: Date.now(), path });
    const real = m[4] === 'battle.replay' && existsSync(ATTRACT_FILE()) ? readFileSync(ATTRACT_FILE()) : null;
    const send = (body: Buffer | null) => {
      if (!body) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('not found');
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (attractServe === 'missing') return send(null);
    if (attractServe === 'damaged') return send(real ? real.subarray(0, Math.floor(real.length / 2)) : null);
    if (attractServe === 'slow') {
      // A request the page gives up on (aborted) closes before the file is sent
      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          closed = true;
          attractAborted++;
        }
      });
      return void setTimeout(() => !closed && send(real), attractDelayMs);
    }
    return send(real);
  }
  let file: string | null = null;
  if (m && m[3]) file = ROOTS[m[2]] ? join(DIR, ROOTS[m[2]]!, m[4]) : null;
  else if (m && /^(app\.html|noattract\.html|app\.js|app\.css)$/.test(m[4])) file = join(DIR, m[1], m[4]);
  if (!file || !existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

// ===== Fake AI bridges: GET /api/bridge answers a crafted status =====
interface FakeBridge { server: http.Server; port: number; status: unknown; asked: string[]; answers: boolean; posts: any[] }
// The LLM's answer a fake bridge gives when `answers` is on: hero 1 holds, with a reason
const ORDERS = { situation: 'two armies', change: 'start', stance: 'defensive', plan: 'hold the line', orders: [{ hero: 1, command: 'hold', reason: 'keep the line' }] };
function fakeBridge(status: unknown): FakeBridge {
  const fb: FakeBridge = { server: null as unknown as http.Server, port: 0, status, asked: [], answers: false, posts: [] };
  fb.server = http.createServer((req, res) => {
    fb.asked.push(`${req.method} ${req.url}`);
    const cors = { 'Access-Control-Allow-Origin': String(req.headers.origin ?? '*'), 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.url?.split('?')[0] === '/api/bridge') {
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(fb.status));
    }
    if (fb.answers && req.method === 'POST' && req.url?.split('?')[0] === '/api/llm') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const got = JSON.parse(body);
        fb.posts.push(got);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: JSON.stringify(ORDERS), latencyMs: 5, model: got.model, costUsd: null }));
      });
      return;
    }
    res.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
    res.end('{"error":"fake bridge: no LLM here","retryable":false}');
  });
  return fb;
}
// A bridge's status: a 1.0.0 bridge's fields, and (2026-11-22, 1.1.0) codex, gemini and custom when given
const bridgeStatus = (llm: { claude?: boolean; openrouter?: boolean; url?: string | null; models?: unknown; codex?: unknown; gemini?: unknown; custom?: unknown }, version = '1.0.0') => ({
  bridge: true, version,
  llm: {
    claude: !!llm.claude, openrouter: !!llm.openrouter, local: { url: llm.url === undefined ? 'http://localhost:11434' : llm.url, models: llm.models === undefined ? ['qwen3:14b', 'llama3.3'] : llm.models },
    ...('codex' in llm ? { codex: llm.codex } : {}), ...('gemini' in llm ? { gemini: llm.gemini } : {}), ...('custom' in llm ? { custom: llm.custom } : {}),
  },
});
// A bridge that runs everything (local models, Claude, Codex, Gemini, OpenRouter on its key, a
// command), and one command whose program is missing
const EVERYTHING = bridgeStatus({ claude: true, openrouter: true, codex: { available: true }, gemini: true, custom: [{ id: 'cli:my_tool', label: 'my_tool (this computer)', available: true }, { id: 'cli:other_tool', label: 'other_tool (this computer)', available: false }] }, '1.1.0');
const README = () => readFileSync(join(REPO, 'README.md'), 'utf8');

// ===== Chrome and the DevTools protocol =====
type Handler = (params: any, sessionId: string) => void;
let ws: WebSocket;
let nextId = 0;
const waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
const handlers = new Map<string, Handler[]>();
const on = (method: string, fn: Handler) => handlers.set(method, [...(handlers.get(method) ?? []), fn]);
const send = (method: string, params: object = {}, sessionId?: string): Promise<any> =>
  new Promise((ok, fail) => {
    const id = ++nextId;
    waiting.set(id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

// What openrouter.ai's fake does with the auth page (per scenario)
let authReply: (u: URL) => { status: number; headers: Record<string, string> } = (u) => ({ status: 302, headers: { Location: `${u.searchParams.get('callback_url')}?code=front-code&state=${u.searchParams.get('state')}` } });
const routerRequests: string[] = [];
const defaultPortHits: string[] = [];

interface Page {
  sid: string;
  ctx: string;
  printed: string[];
  dialogs: string[];
  js(expression: string): Promise<any>;
  until(expression: string, ms?: number): Promise<boolean>;
  open(url: string): Promise<boolean>;
  key(name: 'Tab' | 'Enter' | 'Escape' | 'Space' | 'r' | '+' | '-' | 'ArrowRight' | 'ArrowLeft' | 'ArrowDown' | 'End', shift?: boolean): Promise<void>;
  realClick(sel: string): Promise<number>;
  click(sel: string): Promise<void>;
  size(w: number, h: number): Promise<void>;
  shot(name: string): Promise<void>;
  close(): Promise<void>;
}

const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  r: { key: 'r', code: 'KeyR', vk: 82, text: 'r' },
  '+': { key: '+', code: 'Equal', vk: 187, text: '+' },
  '-': { key: '-', code: 'Minus', vk: 189, text: '-' },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  End: { key: 'End', code: 'End', vk: 35 },
};

// Before the app: every fetch recorded (address, targetAddressSpace, user activation); with
// #seed… in the address, Math.random seeded and its draws counted (the hash check)
const INIT = `(() => {
  const log = [];
  window.__fetchLog = log;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    log.push({ url: String(new URL(url, location.href)), tas: init && 'targetAddressSpace' in init ? init.targetAddressSpace : null, active: navigator.userActivation ? navigator.userActivation.isActive : null });
    return realFetch(input, init);
  };
  if (location.hash.includes('seed')) {
    let s = 4242;
    window.__randCalls = 0;
    const seeded = () => {
      window.__randCalls++;
      s |= 0; s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    window.__seeded = seeded;
    window.__seedGet = () => s;
    window.__seedSet = (v) => { s = v; };
    Math.random = seeded;
  }
})();`;

async function newPage(opts: { reducedMotion?: boolean; storage?: Record<string, string>; session?: Record<string, string> } = {}): Promise<Page> {
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page: Page = {
    sid, ctx: browserContextId, printed: [], dialogs: [],
    js: async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    until: async (expression, ms = 10000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try { if (await page.js(expression)) return true; } catch { /* loading */ }
        await sleep(80);
      }
      return false;
    },
    open: async (url) => {
      await send('Page.navigate', { url }, sid);
      return page.until(`document.readyState === 'complete' && !!document.getElementById('menu-start') && document.body.dataset.screen !== undefined`, 15000);
    },
    key: async (name, shift = false) => {
      const k = KEYS[name];
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: shift ? 8 : 0 };
      await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) }, sid);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sid);
      await sleep(60);
    },
    realClick: async (sel) => {
      const at = await page.js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }, sid);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 }, sid);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 }, sid);
      await sleep(80);
      return Date.now();
    },
    click: async (sel) => {
      await page.js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('no ' + ${JSON.stringify(sel)}); el.click(); })()`);
      await sleep(60);
    },
    size: async (width, height) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sid);
      await sleep(250);
    },
    shot: async (name) => {
      await sleep(350); // the screen's entrance is over
      const r = await send('Page.captureScreenshot', { format: 'png' }, sid);
      writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    },
    close: async () => {
      await send('Target.closeTarget', { targetId }).catch(() => undefined);
      await send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    },
  };
  on('Runtime.consoleAPICalled', (p, s) => { if (s === sid) page.printed.push(p.args.map((a: any) => a.value ?? a.description ?? '').join(' ')); });
  on('Runtime.exceptionThrown', (p, s) => { if (s === sid) page.printed.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`); });
  on('Page.javascriptDialogOpening', (p, s) => {
    if (s !== sid) return;
    page.dialogs.push(p.message);
    void send('Page.handleJavaScriptDialog', { accept: true }, sid);
  });
  await send('Runtime.enable', {}, sid);
  await send('Page.enable', {}, sid);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://openrouter.ai/*', requestStage: 'Request' }, { urlPattern: `http://127.0.0.1:${DEFAULT_PORT}/*` }, { urlPattern: `http://localhost:${DEFAULT_PORT}/*` }] }, sid);
  let init = INIT;
  if (opts.storage || opts.session)
    init += `(() => { if (sessionStorage.getItem('__primed')) return; sessionStorage.setItem('__primed', '1'); ${Object.entries(opts.storage ?? {}).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')}${Object.entries(opts.session ?? {}).map(([k, v]) => `sessionStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')} })();`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: init }, sid);
  if (opts.reducedMotion) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sid);
  await page.size(1024, 768);
  return page;
}

// openrouter.ai's fake and the bridge's default port, inside Chrome
function wireFetch(): void {
  on('Fetch.requestPaused', (p, sid) => {
    const url = new URL(p.request.url);
    if (url.port === String(DEFAULT_PORT)) {
      defaultPortHits.push(p.request.url);
      void send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionRefused' }, sid);
      return;
    }
    routerRequests.push(`${p.request.method} ${url.pathname}`);
    const reply = (status: number, headers: Record<string, string>, body = '') =>
      void send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })), body: Buffer.from(body).toString('base64') }, sid);
    const origin = p.request.headers.Origin ?? p.request.headers.origin ?? '*';
    const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
    if (url.pathname === '/auth') {
      const r = authReply(url);
      return reply(r.status, r.headers);
    }
    if (url.pathname === '/api/v1/auth/keys') {
      if (p.request.method === 'OPTIONS') return reply(204, cors);
      return reply(200, { ...cors, 'Content-Type': 'application/json' }, JSON.stringify({ key: FAKE_KEY }));
    }
    reply(404, { ...cors, 'Content-Type': 'application/json' }, '{"error":{"message":"not faked"}}');
  });
}

// ===== Page-side helpers =====
const shown = (id: string) => `(() => { const el = document.getElementById(${JSON.stringify(id)}); return !!el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; })()`;
const text = (id: string) => `document.getElementById(${JSON.stringify(id)}).textContent.trim().replace(/\\s+/g, ' ')`;
const active = (group: string) => `(document.querySelector('#${group} button.active')?.dataset.val ?? '')`;
const focusedId = `(document.activeElement?.id || (document.activeElement?.closest('[id]')?.id ?? ''))`;
const screen = `document.body.dataset.screen`;
// The element is in the window and the mouse reaches it at its centre
const reachable = (sel: string) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing'; const r = el.getBoundingClientRect(); if (r.width === 0) return 'not shown'; const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const inWin = r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5; return inWin && (hit === el || el.contains(hit)) ? 'ok' : (inWin ? 'covered by ' + (hit?.tagName + '#' + hit?.id + '.' + hit?.className) : 'outside ' + JSON.stringify(r)); })()`;
// Nothing on screen sticks out of the window sideways (a long command scrolls in its own box),
// and the page does not scroll sideways
const SIDEWAYS = `(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page ' + document.documentElement.scrollWidth);
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('pre, .dd-list, #app, #attract-canvas, .hint, [hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
    if (r.right > innerWidth + 1 || r.left < -1) bad.push((el.id ? '#' + el.id : el.tagName + '.' + el.className) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
  }
  return bad.slice(0, 6);
})()`;
// The same, every element listed; what is inside a results table's own scrolling box is marked
const SIDEWAYS_ALL = `(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page ' + document.documentElement.scrollWidth);
  for (const el of document.querySelectorAll('#experiments-screen *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > innerWidth + 1 || r.left < -1) bad.push((el.closest('.exp-table-wrap') && !el.classList.contains('exp-table-wrap') ? 'in-table ' : '') + el.tagName + '.' + el.className);
  }
  return bad;
})()`;
// The AI connections cards shown (2026-11-22, CASES 33.2): title, explanation, status, whether its
// lamp is drawn, its own frame, inside the window, its buttons shown
const CARDS = `[...document.querySelectorAll('#connections .conn-card')].filter((c) => !c.hidden && c.getClientRects().length).map((c) => { const st = c.querySelector('.conn-status'); const r = c.getBoundingClientRect(); return { id: c.id, title: c.querySelector('.conn-title').textContent, desc: c.querySelector('.conn-desc').textContent.trim().replace(/\\s+/g, ' '), status: st.textContent, details: (c.querySelector('.conn-details, .bridge-details:not([hidden])')?.textContent ?? '').trim(), lamp: getComputedStyle(st, '::before').width === '8px', framed: getComputedStyle(c).borderImageSource !== 'none', inside: r.left >= 0 && r.right <= innerWidth, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], buttons: [...c.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.id + ':' + b.textContent.trim()) }; })`;
// The bridge's instructions dialog: its status, its lines, its command, the Copy button
const HOW = `({ open: document.getElementById('bridge-dialog').open, status: document.getElementById('bridge-dialog-status').textContent, lines: [...document.querySelectorAll('#bridge-help-start p')].map((d) => d.textContent.trim().replace(/\\s+/g, ' ')), cmds: [...document.querySelectorAll('#bridge-dialog .bridge-commands')].filter((c) => c.getClientRects().length).map((c) => c.textContent.trim()), copy: document.getElementById('bridge-copy').textContent.trim(), focus: (document.activeElement?.id || '') })`;
// A side's model list as the user sees it opened: group, label, note (why it cannot run), disabled
const listOf = (side: string) => `(() => { const b = document.querySelector('#cfg-${side}-model .dd-button'); if (!b || document.getElementById('pick-${side}').hidden) return []; b.click(); let g = ''; const out = []; for (const el of document.querySelector('#cfg-${side}-model .dd-list').children) { if (el.classList.contains('dd-group')) g = el.textContent; else out.push({ g, label: el.querySelector('.dd-text').textContent, note: el.querySelector('.dd-note')?.textContent ?? '', off: el.classList.contains('disabled') && el.getAttribute('aria-disabled') === 'true' }); } b.click(); return out; })()`;
// Picks an item of a side's model list by its label, as a click does (a disabled one: nothing)
const pickItem = (side: string, label: string) => `(() => { document.querySelector('#cfg-${side}-model .dd-button').click(); const i = [...document.querySelectorAll('#cfg-${side}-model .dd-item')].find((e) => e.querySelector('.dd-text').textContent === ${JSON.stringify(label)}); if (!i) throw new Error('no item ' + ${JSON.stringify(label)}); i.click(); if (!document.querySelector('#cfg-${side}-model .dd-list').hidden) document.querySelector('#cfg-${side}-model .dd-button').click(); return document.querySelector('#cfg-${side}-model .dd-label').textContent; })()`;
const labelOf = (p: Page, side = 'west') => p.js(`document.querySelector('#cfg-${side}-model .dd-label').textContent`);
// The hash of same.ts: the battlefield's units, objective, stats, wave, time and result
const HASH = `(async () => {
  const bf = window.sim.stateManager.getBattlefield();
  const state = JSON.stringify({ units: bf.units, objective: bf.objective, stats: bf.stats, wave: bf.waveNumber, t: bf.elapsedTime, result: window.sim.engine.getResult(), grid: bf.grid }, (k, v) => (k === 'viaReached' && v === null ? undefined : v));
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('') + ' units ' + bf.units.length;
})()`;
// Waits until the menus' entrance motion is over (menu-fx.css: the finite CSS animations and
// transitions; the looping ones, a cursor or a lamp, are left out), so that geometry is checked on
// the screen at rest and not on a card still sliding in. Gives the ms it took, or -1 when
// something was still moving after 2 s (the checks that use it fail then).
const settle = (p: Page): Promise<number> => p.js(`(async () => {
  const t0 = performance.now();
  const moving = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
  while (moving().length) {
    if (performance.now() - t0 > 2000) return -1;
    await Promise.race([Promise.all(moving().map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 100))]);
  }
  return Math.round(performance.now() - t0);
})()`);
const errorsOf = (p: Page) => p.printed.filter((x) => x.startsWith('exception:') || /Uncaught|Error:/.test(x)).filter((x) => !/Unit sprites not loaded|art not loaded/.test(x));
const aiRequests = (p: Page) => p.js(`(window.__fetchLog || []).filter((e) => /\\/api\\/|openrouter\\.ai|:${DEFAULT_PORT}/.test(e.url)).map((e) => e.url)`);
// The match intro (2026-11-22, CASES 37: it waits for the player, a click, Enter or Space): shown
// (and not fading), and gone; read from the page, so the static build (no window.sim) reads it too
const INTRO_SHOWN = `(() => { const o = document.getElementById('loading-overlay'); return getComputedStyle(o).display !== 'none' && !o.classList.contains('fading'); })()`;
const INTRO_GONE = `getComputedStyle(document.getElementById('loading-overlay')).display === 'none'`;
// Starts the battle from the intro, as a player does: once it is shown, Enter (a real key), then
// until it is gone. False when it never showed or did not go
const startFromIntro = async (p: Page, ms = 8000): Promise<boolean> => {
  if (!(await p.until(INTRO_SHOWN, ms))) return false;
  await p.key('Enter');
  return p.until(INTRO_GONE, ms);
};

// 2026-11-22 (CASES 39): the main menu's one battle entry is Battle: Match setup with the choices
// as they were left (the first time West You, East Rules), the focus on Start. What the removed
// entries did, through it: `aiVsAi` (AI vs AI: an LLM on both sides, a side that already has one
// keeps it) and `quickBattle` (Quick battle: West You, East Rules, Elimination, a random map, normal
// terrain, the default army, then Start; the first time Match setup already holds all of it)
const aiVsAi = async (p: Page) => {
  await p.realClick('#title-battle');
  await p.until(`document.body.dataset.screen === 'setup'`, 3000);
  await p.js(`(() => { for (const g of ['cfg-west', 'cfg-opponent']) { const a = document.querySelector('#' + g + ' button.active'); if (!a || !a.dataset.val.includes('llm')) document.querySelector('#' + g + ' button[data-val="llm"]').click(); } })()`);
  await sleep(60);
};
const QUICK = `(() => { const set = (g, v) => { const b = document.querySelector('#' + g + ' button[data-val="' + v + '"]'); if (!b.classList.contains('active')) b.click(); }; set('cfg-west', 'none'); set('cfg-opponent', 'none'); set('cfg-objective', 'elimination'); set('cfg-terrain', 'normal'); set('cfg-map', 'random'); const r = document.getElementById('cfg-warriors'); if (r.value !== '${BATTLE_CONFIG.warriorCount}') { r.value = '${BATTLE_CONFIG.warriorCount}'; r.dispatchEvent(new Event('input')); } })()`;
const quickBattle = async (p: Page) => {
  await p.realClick('#title-battle');
  await p.until(`document.body.dataset.screen === 'setup'`, 3000);
  await p.js(QUICK);
  await p.realClick('#menu-start');
};

let APP = '';
const url = (mode: 'static' | 'dev', root = 'empty', file = 'app.html', extra = '') => `${APP}/${mode}/${root}/${file}${extra}`;

// ===== Scenarios =====
const scenarios: Record<string, () => Promise<void>> = {
  // The static site (no AI server), a first visit: the title screen, its choices, the AI
  // connections card, LLM sides with nothing connected, the bridge's instructions, the Sandbox
  async static() {
    const p = await newPage();
    check('T0 the static build loads', await p.open(url('static')));
    await sleep(500);
    check('T1 the title screen is shown full screen; Match setup and the Sandbox are not', (await p.js(screen)) === 'title' && (await p.js(shown('title-screen'))) && !(await p.js(shown('setup-screen'))) && !(await p.js(shown('sandbox-screen'))) && (await p.js(reachable('#title-battle'))) === 'ok');
    const hud = await p.js(`(() => { const ids = ['topbar', 'btn-menu', 'side-panel', 'battleCanvas', 'match-banner']; return ids.map((id) => { const el = document.getElementById(id); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(Math.min(innerWidth - 1, r.left + r.width / 2), Math.min(innerHeight - 1, r.top + Math.min(r.height, 20) / 2)); return { id, visible: getComputedStyle(el).visibility, hit: !!hit && el.contains(hit) }; }); })()`);
    check('T2 the HUD is not visible behind the title screen: the top bar, Menu, side panel, battlefield and banner are hidden and the mouse reaches none of them', hud.every((h: any) => h.visible === 'hidden' && !h.hit), hud);
    // 2026-11-22 (CASES 39.1): Battle is the main action (Quick battle and AI vs AI are gone)
    check('T3 focus on the main action, Battle, the one primary choice shown', (await p.js(focusedId)) === 'title-battle' && (await p.js(`[...document.querySelectorAll('#title-screen .choice.primary')].filter((e) => !e.hidden).map((e) => e.id).join()`)) === 'title-battle', await p.js(focusedId));
    check('T4 no shipped replay: Watch disabled, "Coming soon"; Open a replay file… usable', (await p.js(`document.getElementById('title-watch').disabled`)) && /Coming soon/.test(await p.js(text('title-watch'))) && !(await p.js(`document.getElementById('menu-replay').disabled`)) && (await p.js(`document.getElementById('title-screen').dataset.replays`)) === 'none');
    check('T5 the title screen fits 1024x768 without scrolling', await p.js(`(() => { const s = document.getElementById('title-screen'); return s.scrollHeight <= s.clientHeight + 1; })()`));
    // (the tour's "?" is first on the screen: after the connections, past the browser's own
    // controls when Tab leaves the page, it comes just before Battle)
    const tabs: string[] = [];
    const focusedOrTour = `(document.activeElement?.dataset?.tour ? 'tour:' + document.activeElement.dataset.tour : ${focusedId})`;
    for (let i = 0; i < 12; i++) { await p.key('Tab'); tabs.push(await p.js(focusedOrTour)); }
    const wrap = tabs.slice(7).filter((t) => t !== '');
    // 2026-11-22 (CASES 33.1, 33.2): no Match setup link; (CASES 35.4) OpenRouter the main way, the
    // bridge one quiet line until in play
    check('T6 Tab goes through the choices, the links and the connections in order (disabled Watch skipped): Open a replay file…, Sandbox, Experiments, Controls, About, OpenRouter\'s Connect, "Or use your own computer"; then the tour\'s "?" and Battle again (CASES 39.1)', JSON.stringify(tabs.slice(0, 7)) === JSON.stringify(['menu-replay', 'title-sandbox', 'title-experiments', 'menu-instructions', 'title-about', 'openrouter-connect', 'bridge-own']) && JSON.stringify(wrap.slice(0, 2)) === JSON.stringify(['tour:title', 'title-battle']), tabs);
    const links = await p.js(`({ setup: !!document.getElementById('title-setup'), play: !!document.getElementById('title-play'), ai: !!document.getElementById('title-ai'), choices: [...document.querySelectorAll('.title-menu .choice')].filter((c) => !c.hidden).map((c) => c.querySelector('.choice-title').textContent), links: [...document.querySelectorAll('.title-links button')].map((b) => b.textContent.trim()), title: document.querySelector('#title-battle .choice-title').textContent, line: document.querySelector('#title-battle .choice-desc').textContent.trim().replace(/\\s+/g, ' ') })`);
    // 2026-11-22 (CASES 39.1): T7 (the line under Play) is superseded: there is no Play; Battle's line
    check('T7 the tagline says what this is; Battle\'s line: "Choose who commands each side: you, the built-in rules or an LLM."', /soldiers fight, flee and regroup/.test(await p.js(`document.querySelector('.tagline').textContent`)) && links.line === 'Choose who commands each side: you, the built-in rules or an LLM.', links.line);
    check('T8 the choices are Battle, Watch a recorded battle, Sandbox, Experiments (no Quick battle, no AI vs AI, no "Match setup" link: #title-play, #title-ai, #title-setup gone); the links are Controls and About', !links.setup && !links.play && !links.ai && JSON.stringify(links.choices) === '["Battle","Watch a recorded battle","Sandbox","Experiments"]' && JSON.stringify(links.links) === '["Controls","About"]' && links.title === 'Battle', links);
    const conn = await p.js(`({ server: ${shown('conn-server')}, router: document.getElementById('openrouter-status').textContent, bridge: document.getElementById('bridge-status').textContent, rc: ${shown('openrouter-connect')}, card: ${shown('conn-bridge')}, own: ${shown('bridge-own')}, ownText: document.getElementById('bridge-own').textContent.trim(), rd: ${shown('openrouter-disconnect')}, data: { ...document.getElementById('connections').dataset } })`);
    check('C1 the AI connections (2026-11-22, CASES 35.4): "OpenRouter: Not connected [Connect]", the one main way; under it the quiet line "Or use your own computer: Ollama, Claude Code, Codex" (no This computer card before a bridge is in play); no AI server card on the static site; the state hooks on their wrapper', !conn.server && conn.router === 'Not connected' && conn.rc && !conn.card && conn.own && conn.ownText === 'Or use your own computer: Ollama, Claude Code, Codex' && conn.bridge === 'Bridge not connected' && !conn.rd && conn.data.server === 'none' && conn.data.own === 'line' && conn.data.openrouter === 'not-connected' && conn.data.bridge === 'not-connected', conn);
    await settle(p);
    const cards = await p.js(CARDS);
    const ownLine = await p.js(`(() => { const r = document.getElementById('conn-own').getBoundingClientRect(); const o = document.getElementById('conn-openrouter').getBoundingClientRect(); return { below: r.top >= o.bottom, inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, framed: getComputedStyle(document.getElementById('conn-own')).borderImageSource !== 'none' }; })()`);
    check('C2 one card, with its title, its one-line explanation, its status with a lamp and its own button: OpenRouter (Connect); the quiet line under it, inside the window, not a framed card', JSON.stringify(cards.map((c: any) => c.id)) === '["conn-openrouter"]' && cards[0].title === 'OpenRouter' && cards[0].desc === 'Your own OpenRouter account: models of every company, nothing to install.' && cards[0].status === 'Not connected' && cards[0].buttons.join() === 'openrouter-connect:Connect' && cards.every((c: any) => c.lamp && c.framed && c.inside) && ownLine.below && ownLine.inside && !ownLine.framed, [cards, ownLine]);
    await p.realClick('#bridge-own');
    const how = await p.js(HOW);
    const readmeText = README();
    check('C3 "Or use your own computer" opens the instructions in their dialog, nothing asked (no request): "Run this command in a terminal. It connects this page to the AI tools on your computer: Ollama, Claude Code and Codex." (CASES 37.6), the one command (the README\'s, the only one: Codex needs nothing added) with Copy, the browser\'s question the first time, Gemini as an optional line', how.open && how.status === '' && how.lines[0] === 'Run this command in a terminal. It connects this page to the AI tools on your computer: Ollama, Claude Code and Codex.' && how.lines[1] === 'The first time, the browser asks whether this site may reach your computer: allow it.' && /Gemini too: put GEMINI_API_KEY=… in \.env\.local in the folder you run it from\./.test(how.lines[2]) && how.lines.length === 3 && JSON.stringify(how.cmds) === JSON.stringify(['npx https://aakin21.github.io/2D-Battle-Simulation/ai-bridge.tgz']) && how.cmds.every((c: string) => readmeText.includes(c)) && !readmeText.includes('codex-sdk') && how.copy === 'Copy' && how.focus === 'bridge-retry' && defaultPortHits.length === 0, how);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`07a-bridge-how-${w}`); }
    await p.size(1024, 768);
    await p.key('Escape');
    check('C4 Esc closes it, the focus back on "Or use your own computer"', !(await p.js(`document.getElementById('bridge-dialog').open`)) && (await p.js(focusedId)) === 'bridge-own');
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`01-title-${w}`); }
    await p.size(1024, 768);

    // LLM sides with nothing connected (Battle, then LLM on both sides): no way preselected
    await aiVsAi(p);
    await sleep(300);
    const ways = await p.js(`['west', 'east'].map((s) => ({ s, way: document.getElementById('setup-' + s).dataset.way, active: document.querySelector('#cfg-' + s + '-way button.active')?.dataset.val ?? '', offered: [...document.querySelectorAll('#cfg-' + s + '-way button')].filter((b) => !b.hidden).map((b) => b.dataset.val).join(), connect: !document.getElementById('connect-' + s).hidden, pick: !document.getElementById('pick-' + s).hidden, text: document.getElementById('connect-' + s + '-text').textContent }))`);
    check('A1 Battle, then LLM on both sides, on the static site: Match setup, both sides LLM; the ways offered are OpenRouter and This computer; none is preselected (none can run yet); no model list, a line saying to choose where it runs', (await p.js(screen)) === 'setup' && (await p.js(active('cfg-west'))) === 'llm' && (await p.js(active('cfg-opponent'))) === 'llm' && ways.every((w: any) => w.way === '' && w.active === '' && !w.pick && w.connect && w.offered === 'openrouter,bridge' && /Choose where the LLM runs/.test(w.text)), ways);
    // 2026-11-22 (CASES 39.2): A2 superseded: Battle focuses Start (AI vs AI focused West's first way)
    check('A2 the focus on Start (Battle opens Match setup with its main action focused; choosing LLM by a click elsewhere leaves it there)', (await p.js(focusedId)) === 'menu-start', await p.js(focusedId));
    check('A3 the lines under both sides describe the LLM with the code\'s interval', (await p.js(text('desc-west'))).includes(`every ${LLM_INTERVAL_SEC} s`) && /language model \(LLM\)/.test(await p.js(text('desc-east'))));
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`04-setup-ai-not-connected-${w}`); }
    await p.size(1024, 768);
    p.dialogs.length = 0;
    await p.realClick('#menu-start');
    check('V1 Start with no way: the message next to the West side (no alert), the setup stays, focus on West\'s way', (await p.js(shown('msg-west'))) && /nowhere to run yet/.test(await p.js(text('msg-west'))) && p.dialogs.length === 0 && (await p.js(screen)) === 'setup' && (await p.js(focusedId)) === 'cfg-west-way', await p.js(text('msg-west')));
    await p.realClick('#cfg-west-way button[data-val="openrouter"]');
    check('V2 choosing OpenRouter (not connected): its Connect… in place of the model list, the message gone', (await p.js(shown('connect-west-btn'))) && !(await p.js(shown('pick-west'))) && /OpenRouter account is not connected/.test(await p.js(text('connect-west-text'))) && !(await p.js(shown('msg-west'))) && (await p.js(`document.getElementById('setup-west').dataset.ready`)) === 'false');
    await p.realClick('#menu-start');
    check('V3 Start: "not connected: press Connect…", focus on that Connect…', /runs on your OpenRouter account, which is not connected/.test(await p.js(text('msg-west'))) && (await p.js(focusedId)) === 'connect-west-btn' && p.dialogs.length === 0);
    await p.realClick('#cfg-west-way button[data-val="bridge"]');
    check('V4 choosing This computer (not connected): "Bridge not connected." with Connect…', (await p.js(text('connect-west-text'))) === 'Bridge not connected.' && (await p.js(text('connect-west-btn'))) === 'Connect…');
    await p.js(`document.getElementById('cfg-west').querySelector('[data-val="jev+llm"]').click()`);
    check('V5 the side card shows its state as data attributes (commander, way, ready)', JSON.stringify(await p.js(`({ ...document.getElementById('setup-west').dataset })`)) === JSON.stringify({ commander: 'jev+llm', way: 'bridge', ready: 'false' }), await p.js(`({ ...document.getElementById('setup-west').dataset })`));
    await p.js(`document.getElementById('cfg-west').querySelector('[data-val="llm"]').click()`);
    let log = await p.js('window.__fetchLog');
    check('F0 nothing has called this computer (or any AI service) yet: the page asked only its own site', log.every((e: any) => e.url.startsWith(APP) || e.url.startsWith('data:')) && defaultPortHits.length === 0, log.map((e: any) => e.url.slice(0, 80)));
    const clickedAt = await p.realClick('#connect-west-btn');
    await p.until(`document.getElementById('bridge-dialog').open`, 8000);
    log = await p.js('window.__fetchLog');
    const first = log.find((e: any) => e.url.includes(`:${DEFAULT_PORT}/`));
    check('F1 Connect… in Match setup: the first request to this computer comes from the click (GET :8642/api/bridge, user activation, targetAddressSpace loopback); Chrome failed it', !!first && first.url === `http://127.0.0.1:${DEFAULT_PORT}/api/bridge` && first.active === true && first.tas === 'loopback' && defaultPortHits.length >= 1 && clickedAt > 0, first);
    const dlg = await p.js(`({ open: document.getElementById('bridge-dialog').open, status: ${text('bridge-dialog-status')}, start: !document.getElementById('bridge-help-start').hidden, denied: !document.getElementById('bridge-help-denied').hidden, commands: document.querySelector('#bridge-dialog .bridge-commands').textContent.trim().split('\\n').map((l) => l.trim()), focus: ${focusedId}, select: getComputedStyle(document.querySelector('.bridge-commands')).userSelect })`);
    const readme = readmeText;
    check('N1 not reached: the instructions open in a dialog (not inside the form): the status, how to start it with the README\'s commands, the browser\'s question; Try again focused; the commands selectable', dlg.open && dlg.status === `Not reached at http://127.0.0.1:${DEFAULT_PORT}` && dlg.start && !dlg.denied && JSON.stringify(dlg.commands) === JSON.stringify(['npx https://aakin21.github.io/2D-Battle-Simulation/ai-bridge.tgz']) && dlg.commands.every((c: string) => readme.includes(c)) && dlg.focus === 'bridge-retry' && dlg.select === 'text', dlg);
    check('N2 the side and the card say so too: "Not reached at …" with Try again; "How to start it" on the card', (await p.js(text('connect-west-text'))).startsWith(`Not reached at http://127.0.0.1:${DEFAULT_PORT}`) && (await p.js(text('connect-west-btn'))) === 'Try again' && (await p.js(text('bridge-connect'))) === 'Try again' && !(await p.js(`document.getElementById('bridge-help-open').hidden`)));
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`07-bridge-dialog-${w}`); }
    await p.size(560, 720);
    const narrow = await p.js(`(() => { const d = document.getElementById('bridge-dialog').getBoundingClientRect(); const pre = document.querySelector('.bridge-commands'); return { inside: d.left >= 0 && d.right <= innerWidth, preScrolls: pre.scrollWidth > pre.clientWidth }; })()`);
    check('N3 a 560 px window: the dialog stays inside it, the long command scrolls in its own box', narrow.inside && narrow.preScrolls && (await p.js(SIDEWAYS)).length === 0, [narrow, await p.js(SIDEWAYS)]);
    await p.size(1024, 768);
    await p.key('Escape');
    const n4 = await p.js(`({ open: document.getElementById('bridge-dialog').open, screen: ${screen}, focus: ${focusedId} })`);
    check('N4 Esc closes the dialog only: Match setup stays, the focus back on Try again in the side', !n4.open && n4.screen === 'setup' && n4.focus === 'connect-west-btn', n4);

    // Back, the Sandbox, Back
    await p.key('Escape');
    check('B1 Esc in Match setup: back to the title screen, focus on Battle', (await p.js(screen)) === 'title' && (await p.js(focusedId)) === 'title-battle');
    await p.realClick('#title-sandbox');
    check('B2 Sandbox: its screen, focus on Start; tabs Classic, Custom, Stress test', (await p.js(screen)) === 'sandbox' && (await p.js(focusedId)) === 'sandbox-start' && (await p.js(`[...document.querySelectorAll('#menu-tabs button')].map((b) => b.textContent.trim()).join()`)) === 'Classic,Custom,Stress test');
    const tabText: Record<string, string> = {};
    for (const [id, name] of [['tab-default', 'classic'], ['tab-custom', 'custom'], ['tab-stress', 'stress']]) {
      await p.click(`#${id}`);
      tabText[id] = await p.js(text('tab-desc'));
      check(`B3 ${name}: data-tab, its controls (${name === 'classic' ? 'locked with the classic numbers' : name === 'custom' ? 'open' : 'none'})`, (await p.js(`document.getElementById('sandbox-screen').dataset.tab`)) === name && (name === 'stress' ? !(await p.js(shown('sb-army'))) : (await p.js(shown('sb-army'))) && (await p.js(`document.getElementById('sb-warriors').disabled`)) === (name === 'classic')) && (name !== 'classic' || (await p.js(`document.getElementById('sb-warriors-num').value`)) === String(DEFAULT_CONFIG.warriorCount)));
      for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`08-sandbox-${name}-${w}`); }
      await p.size(1024, 768);
    }
    check('B4 each tab has its line; Classic takes its numbers from DEFAULT_CONFIG', Object.values(tabText).every((t) => t.length > 20) && tabText['tab-default'].includes(`${DEFAULT_CONFIG.warriorCount} warriors`) && new Set(Object.values(tabText)).size === 3, tabText);
    await p.realClick('#sandbox-back');
    check('B5 Back: the title screen', (await p.js(screen)) === 'title');
    // Experiments: the results' screen
    await p.realClick('#title-experiments');
    const x1 = await p.js(`({ screen: ${screen}, focus: ${focusedId}, cards: document.querySelectorAll('#experiments-body .exp-card').length, status: [...document.querySelectorAll('#experiments-body .exp-card[data-status]')].map((c) => c.dataset.status).join(), rows: document.querySelectorAll('#experiments-body .exp-table tbody tr').length, select: getComputedStyle(document.querySelector('#experiments-body .exp-table td')).userSelect, bad: [...document.querySelectorAll('#experiments-body .exp-table tbody tr')].filter((r) => { const n = ['a', 'b'].map((k) => parseInt(r.querySelector('.exp-wins-' + k).textContent)); return n[0] + n[1] + parseInt(r.querySelector('.exp-draws').textContent) !== parseInt(r.querySelector('.exp-matches').textContent); }).length })`);
    check('X1 Experiments: its screen, focus on Back, a card per experiment with its status, every row adds up to its matches, its text can be selected', x1.screen === 'experiments' && x1.focus === 'experiments-back' && x1.cards >= 4 && x1.status.startsWith('done') && x1.rows >= 7 && x1.bad === 0 && x1.select === 'text', x1);
    // A real double click on a cell selects its word (the menus' text cannot be selected)
    const cellAt = await p.js(`(() => { const el = document.querySelector('#experiments-body .exp-table td.exp-name'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.right - 12, y: r.top + r.height / 2 }; })()`);
    for (const n of [1, 2]) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cellAt.x, y: cellAt.y, button: 'left', clickCount: n }, p.sid);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cellAt.x, y: cellAt.y, button: 'left', clickCount: n }, p.sid);
    }
    const picked = await p.js(`String(getSelection())`);
    check('X1b a double click on a table cell selects its text', picked.trim().length > 0, picked);
    await p.js(`getSelection().removeAllRanges()`);
    for (const [w, h] of [[1024, 768], [1440, 900], [560, 720]]) { await p.size(w, h); await p.shot(`09-experiments-${w}`); const out = (await p.js(SIDEWAYS_ALL)).filter((e: string) => !e.startsWith('in-table ')); const boxed = await p.js(`[...document.querySelectorAll('.exp-table-wrap')].every((b) => b.getBoundingClientRect().right <= innerWidth + 1)`); check(`X2 Experiments at ${w} px: nothing sticks out sideways (a table wider than the window scrolls in its own box)`, out.length === 0 && boxed, out); }
    await p.size(1024, 768);
    await p.key('Escape');
    check('X3 Esc on Experiments: the title screen, focus on Battle', (await p.js(screen)) === 'title' && (await p.js(focusedId)) === 'title-battle');
    check('E1 no page errors, no alert, no AI request but the click\'s', errorsOf(p).length === 0 && p.dialogs.length === 0 && (await aiRequests(p)).every((u: string) => u.includes(`:${DEFAULT_PORT}/`)), [errorsOf(p), p.dialogs, await aiRequests(p)]);
    await p.close();
  },

  // OpenRouter: Connect from Match setup, the trip to openrouter.ai (faked) and back to Match
  // setup with the choices; ways preselected once connected; a bridge whose only models are
  // OpenRouter's while the browser is connected
  async openrouter() {
    const fb = fakeBridge(bridgeStatus({ openrouter: true, url: null, models: null }));
    fb.port = await listen(fb.server);
    const BR = `http://127.0.0.1:${fb.port}`;
    const p = await newPage({ storage: { aiServer: JSON.stringify({ base: BR, key: '' }) } });
    await p.open(url('static'));
    await aiVsAi(p); // 2026-11-22 (CASES 39): Battle, then LLM on both sides
    await p.click('#cfg-west button[data-val="llm"]');
    await p.click('#cfg-opponent button[data-val="snap+llm"]');
    await p.click('#cfg-objective button[data-val="control"]');
    await p.click('#cfg-terrain button[data-val="dense"]');
    await p.click('#cfg-timing button[data-val="paused"]');
    await p.click('#cfg-map button[data-val="fixed"]');
    await p.js(`(() => { const r = document.getElementById('cfg-warriors'); r.value = '123'; r.dispatchEvent(new Event('input')); })()`);
    await p.click('#cfg-west-way button[data-val="openrouter"]');
    const before = await p.js(`JSON.stringify({ w: ${active('cfg-west')}, e: ${active('cfg-opponent')}, o: ${active('cfg-objective')}, t: ${active('cfg-terrain')}, ti: ${active('cfg-timing')}, m: ${active('cfg-map')}, n: document.getElementById('cfg-warriors-num').value })`);
    routerRequests.length = 0;
    await p.realClick('#connect-west-btn');
    await p.until(`document.getElementById('openrouter-status').textContent.startsWith('Connected')`, 15000);
    const after = await p.js(`JSON.stringify({ w: ${active('cfg-west')}, e: ${active('cfg-opponent')}, o: ${active('cfg-objective')}, t: ${active('cfg-terrain')}, ti: ${active('cfg-timing')}, m: ${active('cfg-map')}, n: document.getElementById('cfg-warriors-num').value })`);
    check('O1 Connect… in Match setup: openrouter.ai (fake) and back; the page returns to Match setup with every choice as it was', (await p.js(screen)) === 'setup' && after === before && routerRequests.some((r) => r.startsWith('GET /auth')) && routerRequests.some((r) => r === 'POST /api/v1/auth/keys') && (await p.js('location.search')) === '', `${before} → ${after} ${routerRequests.join(', ')}`);
    const w = await p.js(`({ way: ${active('cfg-west-way')}, list: !document.getElementById('pick-west').hidden, label: document.querySelector('#cfg-west-model .dd-label').textContent, eway: ${active('cfg-east-way')} })`);
    check('O2 connected: West (OpenRouter chosen) shows the model list (Claude Sonnet 5.5 first chosen); East had no way and gets OpenRouter preselected (it can run now)', w.way === 'openrouter' && w.list && w.label === 'Claude Sonnet 5.5' && w.eway === 'openrouter', w);
    for (const [ww, h] of [[1024, 768], [1440, 900]]) { await p.size(ww, h); await p.shot(`05-setup-ai-openrouter-${ww}`); }
    await p.size(1024, 768);
    await p.key('Escape');
    check('O3 the title\'s card: "Connected: your own account, from this browser", Disconnect shown, data-openrouter connected', (await p.js(text('openrouter-status'))) === 'Connected: your own account, from this browser' && (await p.js(shown('openrouter-disconnect'))) && !(await p.js(shown('openrouter-connect'))) && (await p.js(`document.getElementById('connections').dataset.openrouter`)) === 'connected');
    for (const [ww, h] of [[1024, 768], [1440, 900]]) { await p.size(ww, h); await p.shot(`02-title-openrouter-connected-${ww}`); }
    await p.size(1024, 768);
    // A bridge whose only models are OpenRouter's: not a way of its own while the browser is connected
    await p.realClick('#bridge-connect');
    await p.until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    await aiVsAi(p);
    const b = await p.js(`({ way: ${active('cfg-east-way')}, items: (() => { document.querySelector('#cfg-east-model .dd-button').click(); const i = [...document.querySelectorAll('#cfg-east-model .dd-item')].length; document.querySelector('#cfg-east-model .dd-button').click(); return i; })() })`);
    await p.click('#cfg-east-way button[data-val="bridge"]');
    const bt = await p.js(text('connect-east-text'));
    check('O4 OpenRouter connected and a bridge with only an OpenRouter key: OpenRouter stays the way (its list), This computer offers nothing more and says so', b.way === 'openrouter' && b.items > 5 && /runs no model this page can use/.test(bt), [b, bt]);
    await p.click('#cfg-east-way button[data-val="openrouter"]');
    await p.key('Escape');
    await p.realClick('#openrouter-disconnect');
    await aiVsAi(p);
    const d = await p.js(`({ west: ${active('cfg-west-way')}, wconnect: !document.getElementById('connect-west').hidden, east: ${active('cfg-east-way')} })`);
    check('O5 Disconnect: the user\'s chosen ways stay, now with Connect… in place (nothing runs there now)', d.west === 'openrouter' && d.wconnect && d.east === 'openrouter', d);
    check('E1 no page errors; the key nowhere in the page', errorsOf(p).length === 0 && !(await p.js(`document.documentElement.outerHTML + JSON.stringify(localStorage) + JSON.stringify(sessionStorage)`)).includes(FAKE_KEY), errorsOf(p));
    await p.close();
    fb.server.close();
  },

  // The AI bridge connected, with each kind of status: the way preselected only when it can run
  async bridge() {
    const fb = fakeBridge(bridgeStatus({}));
    fb.port = await listen(fb.server);
    const BR = `http://127.0.0.1:${fb.port}`;
    const cases: Array<[string, unknown, boolean, string[]]> = [
      ['local models only', bridgeStatus({}), true, ['qwen3:14b', 'llama3.3', 'Other name…']],
      ['Claude only (no local server)', bridgeStatus({ claude: true, url: null, models: null }), true, ['Haiku', 'Sonnet', 'Opus']],
      ['an OpenRouter key only', bridgeStatus({ openrouter: true, url: null, models: null }), true, ['Claude Haiku 5.5']],
      ['local, Claude and OpenRouter', bridgeStatus({ claude: true, openrouter: true }), true, ['qwen3:14b', 'llama3.3', 'Other name…', 'Haiku', 'Sonnet', 'Opus', 'Claude Haiku 5.5']],
      ['a local server that lists nothing', bridgeStatus({ models: [] }), true, ['Other name…']],
      ['nothing it can run', bridgeStatus({ url: null, models: null }), false, []],
    ];
    let firstShot = true;
    for (const [name, status, preselect, items] of cases) {
      fb.status = status;
      const p = await newPage();
      await p.open(url('static', 'empty', 'app.html', `?ai=${BR}`));
      check(`K0 ${name}: a bridge given while the browser's permission is "prompt": not called at load; its card invites the one click (CASES 35.3)`, (await p.js(text('bridge-status'))) === `Your computer's bridge is waiting: press Connect (${BR})` && fb.asked.length === 0);
      await p.realClick('#bridge-connect');
      await p.until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
      fb.asked.length = 0;
      await aiVsAi(p);
      const got = await p.js(`(() => { const way = ${active('cfg-west-way')}; const btn = document.querySelector('#cfg-west-model .dd-button'); let items = []; if (btn && !document.getElementById('pick-west').hidden) { btn.click(); items = [...document.querySelectorAll('#cfg-west-model .dd-item')].map((i) => i.textContent); btn.click(); } return { way, items, ready: document.getElementById('setup-west').dataset.ready }; })()`);
      check(`K1 ${name}: This computer ${preselect ? 'preselected, its models listed' : 'NOT preselected (it runs nothing here)'}`, preselect ? got.way === 'bridge' && got.ready === 'true' && items.every((i) => got.items.includes(i)) && got.items[0] === items[0] : got.way === '' && got.ready === 'false', got);
      if (preselect && firstShot) {
        firstShot = false;
        for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`06-setup-ai-bridge-${w}`); }
        await p.size(1024, 768);
        // Start reads the model picked (the dev build is not needed: the message would say otherwise)
        p.dialogs.length = 0;
        await p.click('#cfg-west button[data-val="jev+llm"]');
        await p.realClick('#menu-start');
        check(`K2 LLM + Jev while the page's AI server is the bridge: refused next to the side (the bridge serves the LLM only)`, /serves the LLM only/.test(await p.js(text('msg-west'))) && p.dialogs.length === 0 && (await p.js(screen)) === 'setup');
        await p.click('#cfg-west button[data-val="llm"]');
        const html = await p.js(`document.getElementById('cfg-west-model').innerHTML`);
        check('K3 the model names from the bridge are text (no element made from them)', !/<img|<script/i.test(html));
      }
      if (!preselect) {
        await p.click('#cfg-west-way button[data-val="bridge"]');
        await p.realClick('#menu-start');
        check(`K4 ${name}: This computer chosen anyway: Start refuses next to the side, naming what is missing (LOCAL_LLM_URL)`, /runs no model this page can use/.test(await p.js(text('msg-west'))) && /LOCAL_LLM_URL/.test(await p.js(text('msg-west'))));
      }
      check(`E1 ${name}: no page errors`, errorsOf(p).length === 0, errorsOf(p));
      await p.close();
    }
    fb.server.close();
  },

  // The dev server's page (an AI server of its own): the card says so; the AI server is preselected
  async dev() {
    const p = await newPage();
    await p.open(url('dev'));
    const t0 = await p.js(`window.sim.stateManager.getBattlefield().elapsedTime`);
    for (const k of ['Space', 'r', '+'] as const) await p.key(k);
    await p.key('Escape');
    await sleep(200);
    check('K0 Space, R, + on the title screen do not start the idle battlefield; Esc keeps the title screen (no run behind)', (await p.js(`window.sim.engine.isPaused()`)) && (await p.js(`window.sim.stateManager.getBattlefield().elapsedTime`)) === t0 && (await p.js(screen)) === 'title' && (await p.js(`window.sim.engine.getSpeed()`)) === 1);
    await settle(p);
    const devCards = await p.js(CARDS);
    check('D1 the cards: "AI server: this site" (what it runs: Match setup lists it, not asked yet) and OpenRouter (with the server\'s key); no This computer card (not needed here)', (await p.js(shown('conn-server'))) && (await p.js(text('server-status'))) === 'this site' && !(await p.js(shown('conn-bridge'))) && (await p.js(text('openrouter-status'))) === "Not connected (the AI server's key is used)" && (await p.js(`document.getElementById('connections').dataset.server`)) === 'own' && JSON.stringify(devCards.map((c: any) => c.id)) === '["conn-server","conn-openrouter"]' && devCards[0].title === 'AI server' && devCards[0].details === 'Match setup lists the models it runs.' && devCards.every((c: any) => c.lamp && c.inside) && devStatusAsked.length === 0, [devCards, devStatusAsked]);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`00b-title-dev-cards-${w}`); }
    await p.size(1024, 768);
    await aiVsAi(p); // 2026-11-22 (CASES 39): Battle, then LLM on both sides
    // Trained exists only on the branch experiment/rl-commander (D66, a draft pull request, not merged)
    const l1 = (first: string) => [`${first},LLM,LLM + Jev,LLM + Snap`, `${first},LLM,LLM + Jev,LLM + Snap,Trained`];
    check('L1 commander labels: West You / LLM / LLM + Jev / LLM + Snap (and Trained on the D66 branch), East Rules / …; Jev and Snap stay visible', l1('You').includes(await p.js(`[...document.querySelectorAll('#cfg-west button')].map((b) => b.textContent.trim()).join()`)) && l1('Rules').includes(await p.js(`[...document.querySelectorAll('#cfg-opponent button')].map((b) => b.textContent.trim()).join()`)));
    const desc: Record<string, string> = {};
    for (const v of ['llm', 'jev+llm', 'snap+llm', 'none']) {
      await p.click(`#cfg-west button[data-val="${v}"]`);
      desc[`west ${v}`] = await p.js(text('desc-west'));
      await p.click(`#cfg-opponent button[data-val="${v}"]`);
      desc[`east ${v}`] = await p.js(text('desc-east'));
    }
    const llm = `every ${LLM_INTERVAL_SEC} s`;
    const jev = `every ${JEV_INTERVAL_SEC} s`;
    check(`L2 the line under each side describes its option, with the LLM's ${LLM_INTERVAL_SEC} s and the tactical layer's ${JEV_INTERVAL_SEC} s from the code`, /right-click/.test(desc['west none']) && /rule-based/.test(desc['east none']) && desc['west llm'].includes(llm) && desc['west jev+llm'].includes('Jev') && desc['west jev+llm'].includes(jev) && desc['west snap+llm'].includes('Snap') && desc['east snap+llm'].includes(jev), desc);
    const obj: Record<string, string> = {};
    for (const v of ['control', 'base', 'elimination']) {
      await p.click(`#cfg-objective button[data-val="${v}"]`);
      obj[v] = await p.js(text('desc-objective'));
    }
    const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    check('L3 the objective line follows the choice, its times and base HP from Rules.ts; the setup line names the heroes per side', obj.elimination.includes(clock(MATCH_TIME_LIMIT)) && obj.control.includes(clock(CONTROL_TIME_LIMIT)) && obj.base.includes(String(BASE_HP)) && (await p.js(text('setup-desc'))).includes(`${BATTLE_CONFIG.heroesPerSide} heroes`), obj);
    check('L4 AI timing shows only while a side has AI', !(await p.js(shown('row-timing'))));
    await p.key('Escape');
    await aiVsAi(p);
    const ways = await p.js(`[...document.querySelectorAll('#cfg-west-way button')].filter((b) => !b.hidden).map((b) => b.dataset.val).join()`);
    const run = await p.js(`JSON.stringify(window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null)`);
    check('D2 AI vs AI: ways AI server and OpenRouter; the AI server preselected with Sonnet; Start\'s reading gives "sonnet"', ways === 'server,openrouter' && (await p.js(active('cfg-west-way'))) === 'server' && (await p.js(`document.querySelector('#cfg-west-model .dd-label').textContent`)) === 'Sonnet' && run === '"sonnet"', [ways, run]);
    await p.js(`(() => { const b = document.querySelector('#cfg-west-model .dd-button'); b.click(); [...document.querySelectorAll('#cfg-west-model .dd-item')].find((i) => i.textContent === 'A model by name…').click(); })()`);
    check('D3 "A model by name…": the name field shows and has the focus; Start refuses an empty name next to it', (await p.js(shown('cfg-west-local-id'))) && (await p.js(focusedId)) === 'cfg-west-local-id' && (await p.js(`window.sim.ui.menu.readStart()`)) === null && /Type the West model's name/.test(await p.js(text('msg-west'))));
    await p.js(`(() => { const f = document.getElementById('cfg-west-local-id'); f.value = 'qwen3:14b'; })()`);
    check('D4 a typed name runs as local:<name>', (await p.js(`window.sim.ui.menu.readStart()?.cfg?.friendlyModel`)) === 'local:qwen3:14b');
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`03b-setup-ai-dev-${w}`); }
    const asked = (await aiRequests(p)) as string[];
    check('D5 the page asked its own AI server what it runs once, when Match setup first opened (GET /api/bridge on this site, no Origin, no Local Network Access option); it answered 404 (an older dev server): the list is the one it always offered, the card says so', devStatusAsked.length === 1 && devStatusAsked[0] === 'GET /api/bridge -' && asked.length === 1 && asked[0] === `${APP}/api/bridge` && (await p.js(`(window.__fetchLog || []).filter((e) => e.url.endsWith('/api/bridge')).every((e) => e.tas === null)`)) && /^It did not say what it runs \(HTTP 404: something else answers there\)/.test(await p.js(text('server-details'))), [devStatusAsked, asked, await p.js(text('server-details'))]);
    check('E1 no page errors, no AI request but that status', errorsOf(p).length === 0 && asked.length === 1, [errorsOf(p), asked]);
    await p.close();
  },

  // 2026-11-22 (CASES 33.3–33.5, 33.7): the AI bridge's ways from the page (dev build with a fake
  // bridge given in the link, for window.sim): a bridge that runs everything, and bridges that run
  // part of it (an older one, Codex off with a reason, Gemini off, Claude on without a key, Gemini
  // alone, nothing, hostile commands): the card, the list per status (what cannot run disabled,
  // with why, never preselected), the fields and Start, the lines under the model; a whole round
  // on the fake bridge for "codex", "gemini:<name>" and "cli:<name>", with the labels
  async ways() {
    const fb = fakeBridge(EVERYTHING);
    fb.port = await listen(fb.server);
    const BR = `http://127.0.0.1:${fb.port}`;
    const p = await newPage();
    const connect = async (status: unknown) => {
      fb.status = status;
      await p.open(url('dev', 'empty', 'app.html', `?ai=${BR}`));
      await p.realClick('#bridge-connect');
      const ok = await p.until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
      await aiVsAi(p);
      await p.click('#cfg-opponent button[data-val="none"]');
      return ok;
    };
    // What Start would run for West, or its message next to the side
    const startWest = () => p.js(`(() => { const r = window.sim.ui.menu.readStart(); return r?.kind === 'run' ? r.cfg.friendlyModel : 'refused: ' + (document.getElementById('msg-west').hidden ? '' : document.getElementById('msg-west').textContent); })()`);
    const hint = () => p.js(`(() => { const h = document.getElementById('cfg-west-hint'); return h.hidden ? '' : h.textContent; })()`);
    const labelOf = () => p.js(`document.querySelector('#cfg-west-model .dd-label').textContent`);

    check('W0 the dev build with a fake bridge that runs everything (1.1.0): connected from the title screen', await connect(EVERYTHING));
    await p.key('Escape');
    const card = (await p.js(CARDS)).find((c: any) => c.id === 'conn-bridge');
    check('W1 the This computer card: what the bridge runs in one line (its local models, Claude, Codex, Gemini, OpenRouter on its key, its command) and what not (the command whose program is missing); only Disconnect', card?.details === "Runs qwen3:14b, llama3.3 (local); Claude; Codex; Gemini; OpenRouter (the bridge's key); my_tool (command). Off: other_tool (command); see Match setup." && card.buttons.join() === 'bridge-disconnect:Disconnect' && card.status === `Bridge connected: ${BR}` && card.lamp, card);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`13-title-bridge-everything-${w}`); }
    await p.size(1024, 768);
    await aiVsAi(p);
    const all = await p.js(listOf('west'));
    const on = all.filter((i: any) => !i.off);
    const groups = [...new Set(on.map((i: any) => i.g))];
    check('W2 This computer preselected; its list: Local (its models, Other name…), Claude (Haiku, Sonnet, Opus, Fable), Codex (Codex, A Codex model by name…), Gemini (suggested names, Other Gemini model…), OpenRouter\'s companies (its key), Commands of its own (my_tool); its first model chosen', (await p.js(active('cfg-west-way'))) === 'bridge' && on.slice(0, 12).map((i: any) => i.label).join() === 'qwen3:14b,llama3.3,Other name…,Haiku,Sonnet,Opus,Fable,Codex,A Codex model by name…,gemini-3.8-flash,gemini-4-argon,Other Gemini model…' && JSON.stringify(groups.slice(0, 4)) === '["Local","Claude","Codex","Gemini"]' && groups.includes('OpenRouter: Anthropic') && groups[groups.length - 1] === 'Commands of its own' && on[on.length - 1].label === 'my_tool (this computer)' && (await labelOf()) === 'qwen3:14b', [groups, on.map((i: any) => i.label)]);
    const offRows = all.filter((i: any) => i.off);
    check('W3 what it cannot run is listed at the end, disabled, with why: the command whose program is missing ("Not on this bridge")', offRows.length === 1 && offRows[0].label === 'other_tool (this computer)' && offRows[0].g === 'Not on this bridge' && offRows[0].note === 'Its program was not found where the bridge runs.', offRows);
    await p.js(`document.querySelector('#cfg-west-model .dd-button').click()`);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`14-setup-bridge-everything-list-${w}`); }
    await p.size(1024, 768);
    await p.key('Escape');
    const picks: Array<[string, string, string]> = [
      ['Sonnet', 'sonnet', 'Uses the Claude Code sign-in on that computer (or ANTHROPIC_API_KEY, when it is set there).'],
      ['Codex', 'codex', 'Uses the Codex sign-in on that computer (codex login).'],
      ['gemini-3.8-flash', 'gemini:gemini-3.8-flash', "Runs on Google's Gemini API with the GEMINI_API_KEY set where the bridge runs."],
      ['my_tool (this computer)', 'cli:my_tool', 'Runs the command CLI_TOOL_MY_TOOL of the settings where the bridge runs.'],
      ['llama3.3', 'local:llama3.3', ''],
      ['Claude Sonnet 5.5', 'openrouter:anthropic/claude-sonnet-5.5', ''],
    ];
    const gotPicks: string[] = [];
    for (const [label, model, line] of picks) {
      const shownLabel = await p.js(pickItem('west', label));
      const run = await startWest();
      const h = await hint();
      if (shownLabel !== label || run !== model || h !== line) gotPicks.push(`${label}: ${shownLabel} → ${run} "${h}"`);
    }
    check('W4 each kind picked: Start runs its id (sonnet, codex, gemini:<name>, cli:<name>, local:<name>, openrouter:<id>), and the line under the model says what it runs on (Claude: the Claude Code sign-in there, no legal advice; Codex: its sign-in; Gemini: the key on the bridge; a command of its settings)', gotPicks.length === 0, gotPicks.join(' | '));
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`14b-setup-bridge-everything-${w}`); }
    await p.size(1024, 768);
    const before = await labelOf();
    await p.js(`(() => { document.querySelector('#cfg-west-model .dd-button').click(); [...document.querySelectorAll('#cfg-west-model .dd-item')].find((e) => e.classList.contains('disabled')).click(); })()`);
    const stillOpen = await p.js(`!document.querySelector('#cfg-west-model .dd-list').hidden`);
    await p.key('Escape');
    await p.js(`document.querySelector('#cfg-west-model .dd-button').focus()`);
    await p.key('Enter');
    await p.key('End');
    await p.key('Enter');
    check('W5 a disabled row cannot be chosen: a click on it chooses nothing (the list stays open); with the keys, End goes to the last row that can be chosen (my_tool), not the disabled one', (await labelOf()) === 'my_tool (this computer)' && before === 'Claude Sonnet 5.5' && stillOpen, [before, stillOpen, await labelOf()]);
    // Typed names: Codex and Gemini each with their own field
    await p.js(pickItem('west', 'A Codex model by name…'));
    const codexField = { shown: await p.js(shown('cfg-west-codex-id')), focus: await p.js(focusedId), others: !(await p.js(shown('cfg-west-gemini-id'))) && !(await p.js(shown('cfg-west-local-id'))) && !(await p.js(shown('cfg-west-router-id'))) };
    const codexRuns: string[] = [];
    for (const v of ['', 'bad name', '-x', 'gpt-6.1-sol']) {
      await p.js(`document.getElementById('cfg-west-codex-id').value = ${JSON.stringify(v)}`);
      codexRuns.push(await startWest());
    }
    check('W6 "A Codex model by name…": its field shows (no other) and has the focus; empty, a space, a leading "-": refused next to the side; "gpt-6.1-sol" runs codex:gpt-6.1-sol', codexField.shown && codexField.focus === 'cfg-west-codex-id' && codexField.others && codexRuns.slice(0, 3).every((r) => r.startsWith('refused: Type the West Codex model\'s name, e.g. "gpt-6.1-sol", or choose "Codex" for its default model.')) && codexRuns[3] === 'codex:gpt-6.1-sol', [codexField, codexRuns]);
    await p.js(pickItem('west', 'Other Gemini model…'));
    const gemField = { shown: await p.js(shown('cfg-west-gemini-id')), focus: await p.js(focusedId), codexHidden: !(await p.js(shown('cfg-west-codex-id'))), placeholder: await p.js(`document.getElementById('cfg-west-gemini-id').placeholder`) };
    const gemRuns: string[] = [];
    for (const v of ['', 'gemini 4', 'gemini-4.1-pro']) {
      await p.js(`document.getElementById('cfg-west-gemini-id').value = ${JSON.stringify(v)}`);
      gemRuns.push(await startWest());
    }
    check('W7 "Other Gemini model…": its field (a suggested name in its placeholder) with the focus; refused when it cannot be a name; "gemini-4.1-pro" runs gemini:gemini-4.1-pro; the line says it needs the key on the bridge', gemField.shown && gemField.focus === 'cfg-west-gemini-id' && gemField.codexHidden && /gemini-3\.8-flash/.test(gemField.placeholder) && gemRuns.slice(0, 2).every((r) => r.startsWith('refused: Type the West Gemini model\'s name as the Gemini API knows it, e.g. "gemini-3.8-flash".')) && gemRuns[2] === 'gemini:gemini-4.1-pro' && /GEMINI_API_KEY set where the bridge runs/.test(await hint()), [gemField, gemRuns]);
    const words = await p.js(`/claude\\.ai|subscription|log ?in\\b|Pro plan|Max plan|terms|allowed|permitted/i.test(document.getElementById('setup-screen').innerText)`);
    check('W8 Match setup gives no legal advice about Claude: no claude.ai, subscription, plans, terms or "allowed" in it', !words);

    // Bridges that run part of it
    const OLD = bridgeStatus({});
    check('W9 a 1.0.0 bridge (no codex, gemini, custom) still connects', await connect(OLD));
    let rows = await p.js(listOf('west'));
    const oldOff = rows.filter((i: any) => i.off).map((i: any) => `${i.label}: ${i.note}`);
    check('W10 its list: its local models as before; Claude, Codex, Gemini and OpenRouter disabled with why (Claude: the Agent SDK did not load there; Codex and Gemini: an older bridge that does not say, start the current one; OpenRouter: no key there)', rows.filter((i: any) => !i.off).map((i: any) => i.label).join() === 'qwen3:14b,llama3.3,Other name…' && oldOff.length === 4 && /^Claude: The bridge could not load Anthropic's Agent SDK/.test(oldOff[0]) && oldOff[1] === 'Codex: This bridge does not say (an older version): start it again with the current command.' && oldOff[2] === 'Gemini: This bridge does not say (an older version): start it again with the current command.' && oldOff[3] === 'OpenRouter: No OPENROUTER_API_KEY on the bridge; or connect OpenRouter as its own way.' && (await labelOf()) === 'qwen3:14b', oldOff);
    for (const [w, h] of [[1024, 768], [1440, 900]]) {
      await p.size(w, h);
      await p.js(`(() => { document.querySelector('#cfg-west-model .dd-button').click(); const l = document.querySelector('#cfg-west-model .dd-list'); l.scrollTop = l.scrollHeight; })()`);
      await p.shot(`14c-setup-bridge-old-list-${w}`);
      await p.key('Escape');
    }
    await p.size(1024, 768);
    await p.key('Escape');
    const oldCard = (await p.js(CARDS)).find((c: any) => c.id === 'conn-bridge');
    check('W11 its card: what it runs and what not ("Off: Claude, Codex, Gemini, OpenRouter")', oldCard?.details === 'Runs qwen3:14b, llama3.3 (local). Off: Claude, Codex, Gemini, OpenRouter; see Match setup.', oldCard?.details);
    const REASON = 'The Codex SDK found no Codex program: <img src=x onerror="window.__xss=1"> install Codex (npm install -g @openai/codex), then restart the bridge.';
    await connect(bridgeStatus({ codex: { available: false, reason: REASON }, gemini: false, custom: [] }, '1.1.0'));
    rows = await p.js(listOf('west'));
    const codexRow = rows.find((i: any) => i.label === 'Codex');
    const gemRow = rows.find((i: any) => i.label === 'Gemini');
    const xss = await p.js(`({ img: document.querySelectorAll('#cfg-west-model img, #main-menu img').length, flag: window.__xss === undefined })`);
    check('W12 Codex not available: disabled, its reason from the bridge as text (no element made, its handler never ran); Gemini off: "Set GEMINI_API_KEY where you start the bridge…"', codexRow?.off && codexRow.note === REASON && gemRow?.off && gemRow.note === 'Set GEMINI_API_KEY where you start the bridge (.env.local or the environment), then start it again.' && xss.img === 0 && xss.flag, [codexRow, gemRow, xss]);
    await connect(bridgeStatus({ claude: true, url: null, models: null, codex: { available: false, reason: 'x' }, gemini: false, custom: [] }, '1.1.0'));
    const claudeOnly = { way: await p.js(active('cfg-west-way')), label: await labelOf(), run: await startWest(), hint: await hint() };
    check('W13 Claude on a bridge without an API key (claude: true: the Claude Code sign-in there): preselected, not refused at Start (haiku runs), the line says it uses the Claude Code sign-in on that computer', claudeOnly.way === 'bridge' && claudeOnly.label === 'Haiku' && claudeOnly.run === 'haiku' && /^Uses the Claude Code sign-in on that computer/.test(claudeOnly.hint), claudeOnly);
    await connect(bridgeStatus({ claude: false, url: null, models: null, codex: { available: false, reason: 'x' }, gemini: true, custom: [] }, '1.1.0'));
    const gemOnly = { way: await p.js(active('cfg-west-way')), label: await labelOf(), run: await startWest() };
    check('W14 a bridge that runs only Gemini: preselected with Gemini\'s first name (nothing that cannot run is preselected)', gemOnly.way === 'bridge' && gemOnly.label === 'gemini-3.8-flash' && gemOnly.run === 'gemini:gemini-3.8-flash', gemOnly);
    await connect(bridgeStatus({ claude: false, url: null, models: null, codex: { available: false, reason: 'No Codex here.' }, gemini: false, custom: [{ id: 'cli:gone', available: false }] }, '1.1.0'));
    const none = { way: await p.js(active('cfg-west-way')), ready: await p.js(`document.getElementById('setup-west').dataset.ready`) };
    await p.click('#cfg-west-way button[data-val="bridge"]');
    const noneText = await p.js(text('connect-west-text'));
    const noneRun = await startWest();
    check('W15 a bridge that runs nothing here: not preselected; chosen anyway it says why for each way (LOCAL_LLM_URL, Claude, Codex\'s reason, GEMINI_API_KEY, OpenRouter, the command) and Start refuses next to the side', none.way === '' && none.ready === 'false' && noneText.startsWith('The AI bridge runs no model this page can use. Local models: LOCAL_LLM_URL cannot work') && noneText.includes('Codex: No Codex here.') && noneText.includes('Gemini: Set GEMINI_API_KEY') && noneText.includes('gone (this computer): Its program was not found') && noneRun.startsWith('refused: The AI bridge on this computer runs no model this page can use (Local models: LOCAL_LLM_URL cannot work'), [none, noneText, noneRun]);
    await connect(bridgeStatus({ url: null, models: null, codex: { available: false }, gemini: false, custom: [{ id: '<img src=x onerror="window.__xss=2">', available: true }, { id: 'cli:Evil', available: true }, { id: 'cli:fine', label: '<b>bold</b> (this computer)', available: true }] }, '1.1.0'));
    rows = await p.js(listOf('west'));
    await p.key('Escape');
    const hostileCard = (await p.js(CARDS)).find((c: any) => c.id === 'conn-bridge');
    const xss2 = await p.js(`({ el: document.querySelectorAll('#main-menu img, #main-menu b').length, flag: window.__xss === undefined })`);
    check('W16 hostile commands: an id with HTML and one in upper case left out (the card says so as text), the good one labelled by the page ("fine (this computer)", never the bridge\'s label); no element made, no handler run', rows.filter((i: any) => !i.off).map((i: any) => i.label).join() === 'fine (this computer)' && hostileCard?.details.includes('Left out 2 names that cannot be a model\'s: "<img src=x onerror="window.__xss=2">".') && xss2.el === 0 && xss2.flag, [hostileCard?.details, xss2, rows.filter((i: any) => !i.off)]);

    // A whole round on the fake bridge for each new kind of id: the request carries it, the orders
    // reach hero 1, and the intro, Armies and the AI panel name the commander
    fb.answers = true;
    const rounds: Array<[string, string, string]> = [
      ['Codex', 'codex', 'LLM: Codex'],
      ['gemini-3.8-flash', 'gemini:gemini-3.8-flash', 'LLM: gemini-3.8-flash (Gemini)'],
      ['my_tool (this computer)', 'cli:my_tool', 'LLM: my_tool (this computer)'],
    ];
    for (const [label, id, who] of rounds) {
      await connect(EVERYTHING);
      await p.js(pickItem('west', label));
      fb.posts.length = 0;
      await p.realClick('#menu-start');
      const intro = await p.js(text('intro-west-who'));
      const begun = await startFromIntro(p, 15000);
      const decided = await p.until(`!!window.ai?.west?.llm && window.ai.west.llm.decisions.length >= 1`, 30000);
      const r = await p.js(`(() => { const llm = window.ai.west.llm; const h = window.sim.stateManager.getHeroes().find((x) => x.faction === 0 && x.heroIndex === 1); return { failure: llm.failure, endpoint: llm.opts.endpoint, via: llm.via, last: h?.lastLlmCommand?.type, reason: h?.lastLlmCommand?.reason, armies: [...document.querySelectorAll('#armies-body .army-who')].map((e) => e.textContent), panel: document.querySelector('#ai-col-west .army-who')?.textContent ?? '' }; })()`);
      check(`R1 ${id}: Start, the request to the bridge carries "${id}"; its orders reach hero 1 through the command interface (hold, with the reason); the intro, Armies and the AI panel say "${who}"`, begun && decided && fb.posts.length >= 1 && fb.posts[0].model === id && fb.posts[0].side === 'west' && r.failure === null && r.endpoint === `${BR}/api/llm` && r.via === 'server' && r.last === 'hold' && r.reason === 'keep the line' && intro === who && r.armies[0] === who && r.armies[1] === 'Rules' && r.panel === who, [fb.posts[0]?.model, intro, r]);
      if (id === 'codex') for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`16-run-codex-${w}`); }
      await p.size(1024, 768);
    }
    await p.js(`(() => { const ui = window.sim.ui; ui.hud.showResult({ winner: 0, time: 200, survivors: 12, reason: 'elimination' }, { ...ui.lastConfig, friendlyAI: 'jev+llm', friendlyTactical: 'jev', friendlyModel: 'gemini:gemini-3.8-flash', enemyAI: 'llm', enemyModel: 'codex:gpt-6.1-sol' }, { restart() {}, menu() {}, log() {}, watch: null, saveReplay: null }); })()`);
    const heads = await p.js(`[...document.querySelectorAll('#match-result th')].map((e) => e.textContent).filter(Boolean)`);
    check('R2 the result card\'s columns: "LLM + Jev: gemini-3.8-flash (Gemini)" and "LLM: gpt-6.1-sol (Codex)" (the way in brackets, as for Local and OpenRouter)', JSON.stringify(heads) === JSON.stringify(['West · LLM + Jev: gemini-3.8-flash (Gemini)', 'East · LLM: gpt-6.1-sol (Codex)']), heads);
    await p.shot('16b-result-gemini-codex-1024');
    const other = fb.asked.filter((a) => !/^(GET \/api\/bridge|POST \/api\/llm|OPTIONS \/api\/llm)$/.test(a));
    check('E1 no page errors; the bridge was asked only its status and /api/llm (no Jev, no Snap)', errorsOf(p).length === 0 && other.length === 0, [errorsOf(p), other]);
    await p.close();
    fb.server.close();
  },

  // 2026-11-22 (CASES 33.8): the dev build's own AI server says what it runs (GET /api/bridge on
  // this site, the bridge's shape with bridge: false), asked once when Match setup first opens:
  // the AI server's list from it, the card; an AI server whose Claude is off; one that runs nothing
  async devways() {
    devStatus = { ...EVERYTHING, bridge: false };
    devStatusAsked.length = 0;
    const p = await newPage();
    await p.open(url('dev'));
    await sleep(600);
    check('O1 nothing is asked at page load', devStatusAsked.length === 0 && (await aiRequests(p)).length === 0);
    await aiVsAi(p);
    const known = await p.until(`document.getElementById('server-details').textContent.startsWith('Runs')`, 5000);
    const all = await p.js(listOf('west'));
    const on = all.filter((i: any) => !i.off).map((i: any) => i.label);
    const fetched = await p.js(`(window.__fetchLog || []).filter((e) => e.url.endsWith('/api/bridge'))`);
    check('O2 Match setup asked once (GET /api/bridge on this site, no Origin, no Local Network Access option, no user gesture needed); the AI server preselected with Sonnet; its list: Claude first, OpenRouter (its key), its local models, Codex, Gemini, its command; the command whose program is missing disabled ("Not on the AI server")', known && devStatusAsked.length === 1 && devStatusAsked[0] === 'GET /api/bridge -' && fetched.length === 1 && fetched[0].tas === null && (await p.js(active('cfg-west-way'))) === 'server' && (await labelOf(p)) === 'Sonnet' && on.slice(0, 4).join() === 'Haiku,Sonnet,Opus,Fable' && on[4] === 'Claude Haiku 5.5' && ['qwen3:14b', 'llama3.3', 'Other name…', 'Codex', 'A Codex model by name…', 'gemini-3.8-flash', 'Other Gemini model…'].every((x) => on.includes(x)) && on[on.length - 1] === 'my_tool (this computer)' && all.filter((i: any) => i.off).map((i: any) => `${i.g}|${i.label}|${i.note}`).join() === 'Not on the AI server|other_tool (this computer)|Its program was not found where the AI server runs.', [devStatusAsked, fetched, on, all.filter((i: any) => i.off)]);
    await p.js(`document.querySelector('#cfg-west-model .dd-button').click()`);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`15-setup-dev-everything-list-${w}`); }
    await p.size(1024, 768);
    await p.key('Escape');
    const devPicks: string[] = [];
    for (const [label, model, line] of [['gemini-3.8-flash', 'gemini:gemini-3.8-flash', "Runs on Google's Gemini API with the GEMINI_API_KEY set on the AI server."], ['my_tool (this computer)', 'cli:my_tool', 'Runs the command CLI_TOOL_MY_TOOL of the settings on the AI server.'], ['Codex', 'codex', 'Uses the Codex sign-in on that computer (codex login).'], ['qwen3:14b', 'local:qwen3:14b', '']]) {
      await p.js(pickItem('west', label));
      const run = await p.js(`window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null`);
      const h = await p.js(`(() => { const e = document.getElementById('cfg-west-hint'); return e.hidden ? '' : e.textContent; })()`);
      if (run !== model || h !== line) devPicks.push(`${label}: ${run} "${h}"`);
    }
    check('O3 on the AI server too: Start runs gemini:<name>, cli:<name>, codex, local:<name>, each with its line ("on the AI server")', devPicks.length === 0, devPicks.join(' | '));
    await p.key('Escape');
    const card = (await p.js(CARDS)).find((c: any) => c.id === 'conn-server');
    check('O4 back on the title screen, its AI server card says what it runs', card?.details === 'Runs qwen3:14b, llama3.3 (local); Claude; Codex; Gemini; OpenRouter (its key); my_tool (command). Off: other_tool (command); see Match setup.', card?.details);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`00c-title-dev-known-${w}`); }
    await p.size(1024, 768);
    await aiVsAi(p);
    await sleep(300);
    check('O5 asked once per page load: opening Match setup again asks nothing', devStatusAsked.length === 1);
    await p.close();

    // Claude off on the AI server: it is still preselected (it runs other models), but not Sonnet
    devStatus = { ...bridgeStatus({ claude: false, openrouter: false, url: null, models: null, codex: { available: false, reason: 'x' }, gemini: true, custom: [] }, '1.1.0'), bridge: false };
    const q = await newPage();
    await q.open(url('dev'));
    await aiVsAi(q);
    await q.until(`document.getElementById('server-details').textContent.startsWith('Runs')`, 5000);
    const qa = { way: await q.js(active('cfg-west-way')), label: await labelOf(q), run: await q.js(`window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null`), off: (await q.js(listOf('west'))).filter((i: any) => i.off).map((i: any) => i.label).join() };
    check('O6 an AI server whose Claude is off: the AI server preselected, but Sonnet is not (it cannot run): Gemini\'s first name; Claude listed disabled with why', qa.way === 'server' && qa.label === 'gemini-3.8-flash' && qa.run === 'gemini:gemini-3.8-flash' && qa.off === 'Local models,Claude,Codex,OpenRouter', qa);
    await q.close();
    // One that runs nothing: not preselected; chosen anyway, it says why and Start refuses
    devStatus = { ...bridgeStatus({ claude: false, openrouter: false, url: null, models: null, codex: { available: false, reason: 'x' }, gemini: false, custom: [] }, '1.1.0'), bridge: false };
    const z = await newPage();
    await z.open(url('dev'));
    await aiVsAi(z);
    await z.until(`document.getElementById('server-details').textContent.startsWith('Runs')`, 5000);
    const za = { way: await z.js(active('cfg-west-way')) };
    await z.click('#cfg-west-way button[data-val="server"]');
    const zt = await z.js(text('connect-west-text'));
    await z.click('#menu-start');
    const zm = await z.js(text('msg-west'));
    check('O7 an AI server that runs nothing here: not preselected; chosen anyway, it says why; Start refuses next to the side', za.way === '' && zt.startsWith('The AI server runs no model this page can use. Local models: LOCAL_LLM_URL cannot work on the AI server.') && zm.startsWith('The AI server runs no model this page can use (') && (await z.js(screen)) === 'setup', [za, zt, zm]);
    check('E1 no page errors', errorsOf(z).length === 0 && errorsOf(p).length === 0 && errorsOf(q).length === 0, [errorsOf(p), errorsOf(q), errorsOf(z)]);
    await z.close();
    devStatus = null;
  },

  // A battle you command (2026-11-22, CASES 39.2: Battle, then Start; it was Quick battle's one
  // click), the hints, the pause menu and its rules
  async play() {
    const p = await newPage();
    await p.open(url('dev'));
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`00-title-dev-${w}`); }
    await p.size(1024, 768);
    await p.realClick('#title-battle');
    const first = await p.js(`({ screen: ${screen}, w: ${active('cfg-west')}, e: ${active('cfg-opponent')}, o: ${active('cfg-objective')}, m: ${active('cfg-map')}, t: ${active('cfg-terrain')}, n: document.getElementById('cfg-warriors').value, focus: ${focusedId} })`);
    check('P0 Battle the first time: Match setup with West You, East Rules, Elimination, a random map, normal terrain and the default army already chosen (nothing clicked), the focus on Start', first.screen === 'setup' && first.w === 'none' && first.e === 'none' && first.o === 'elimination' && first.m === 'random' && first.t === 'normal' && first.n === String(BATTLE_CONFIG.warriorCount) && first.focus === 'menu-start', first);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`03-setup-default-${w}`); }
    await p.size(1024, 768);
    await p.realClick('#menu-start');
    check('P1 one more click, Start: West You, East Rules, Elimination, random map; the front end closes, the loading screen runs', (await p.js(active('cfg-west'))) === 'none' && (await p.js(active('cfg-opponent'))) === 'none' && (await p.js(active('cfg-objective'))) === 'elimination' && (await p.js(active('cfg-map'))) === 'random' && (await p.js(`document.getElementById('main-menu').hidden`)) && (await p.js(`window.sim.ui.loading.isActive()`)));
    check('P2 no menu page is remembered (a returning visitor sees the title screen)', (await p.js(`localStorage.getItem('sim_menu_page')`)) === null);
    const begun = await startFromIntro(p);
    const engine = `window.sim.engine`;
    check('P3 a battle runs (started from the intro): the user commands West, no AI attached; the HUD is visible', begun && (await p.js(`${engine}.isBattleMode() && !${engine}.isPaused() && (window.sim.ui.lastConfig.friendlyAI ?? 'none') === 'none' && ${engine}.getControllers().length === 0`)) && (await p.js(reachable('#btn-menu'))) === 'ok' && (await p.js(screen)) === 'run');
    await p.until(`!document.querySelector('.hint').hidden`, 5000);
    const h1 = await p.js(`document.querySelector('.hint .hint-text').textContent`);
    check('H1 hint 1/3 over the battle (the hints are unchanged)', /^1\/3/.test(h1) && /Click one of your heroes/.test(h1), h1);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`10-run-after-play-${w}`); }
    await p.size(1024, 768);

    // The pause menu
    await p.key('Escape');
    await sleep(400);
    const pm = await p.js(`({ screen: ${screen}, shown: ${shown('pause-menu')}, focus: ${focusedId}, paused: ${engine}.isPaused(), hud: getComputedStyle(document.getElementById('app')).visibility, hint: document.querySelector('.hint').hidden, buttons: [...document.querySelectorAll('#pause-menu button')].map((b) => b.textContent.trim()).join() })`);
    check('M1 Esc during a run: the pause menu over the battle (the HUD stays), Continue focused, the run paused, no hint', pm.screen === 'pause' && pm.shown && pm.focus === 'pause-continue' && pm.paused && pm.hud === 'visible' && pm.hint && pm.buttons === 'Continue,Restart,New battle,Main menu,Controls', pm);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await p.shot(`09-pause-${w}`); }
    await p.size(1024, 768);
    await p.key('Escape');
    check('M2 Esc again: Continue, the run goes on', !(await p.js(shown('pause-menu'))) && !(await p.js(`${engine}.isPaused()`)) && (await p.js(screen)) === 'run');
    await p.realClick('#btn-menu');
    await p.key('Enter');
    check('M3 the top bar\'s Menu opens it too; Enter on Continue goes back', !(await p.js(shown('pause-menu'))) && !(await p.js(`${engine}.isPaused()`)));
    await p.key('Space');
    check('M4 Space pauses the run', await p.js(`${engine}.isPaused()`));
    await p.key('Escape');
    await p.key('Escape');
    check('M5 Continue resumes only what was running: the paused run stays paused', !(await p.js(shown('pause-menu'))) && (await p.js(`${engine}.isPaused()`)));
    await p.key('Space');
    await p.key('Escape');
    await p.realClick('#pause-controls');
    check('M6 Controls from the pause menu: the Controls screen over it, Close focused', (await p.js(`document.getElementById('instructions-overlay').style.display`)) === 'flex' && (await p.js(focusedId)) === 'btn-close-instructions');
    await p.key('Escape');
    check('M7 Esc closes the Controls screen only: the pause menu, focus back on Controls', (await p.js(shown('pause-menu'))) && (await p.js(focusedId)) === 'pause-controls' && (await p.js(`document.getElementById('instructions-overlay').style.display`)) === 'none');
    await p.realClick('#pause-title-screen');
    const ts = await p.js(`({ screen: ${screen}, cont: ${shown('menu-continue')}, focus: ${focusedId}, primary: [...document.querySelectorAll('#title-screen .choice.primary')].filter((e) => !e.hidden).map((e) => e.id).join(), hud: getComputedStyle(document.getElementById('app')).visibility, run: document.getElementById('title-screen').dataset.runBehind })`);
    check('M8 Title screen: the title with Continue (the one primary choice, focused), the HUD hidden again', ts.screen === 'title' && ts.cont && ts.focus === 'menu-continue' && ts.primary === 'menu-continue' && ts.hud === 'hidden' && ts.run === 'battle', ts);
    await p.key('Escape');
    check('M9 Esc on that title screen: back to the pause menu', (await p.js(shown('pause-menu'))) && (await p.js(focusedId)) === 'pause-continue');
    await p.realClick('#pause-title-screen');
    await p.realClick('#menu-continue');
    check('M10 Continue on the title screen: back to the battle, running as before', (await p.js(screen)) === 'run' && !(await p.js(`${engine}.isPaused()`)) && (await p.js(`document.getElementById('main-menu').hidden`)));
    await p.key('Escape');
    await p.realClick('#pause-new');
    check('M11 New battle: Match setup with the current choices (West You, East Rules, Elimination), focus on Start', (await p.js(screen)) === 'setup' && (await p.js(active('cfg-west'))) === 'none' && (await p.js(active('cfg-objective'))) === 'elimination' && (await p.js(focusedId)) === 'menu-start');
    await p.click('#cfg-objective button[data-val="control"]');
    await p.key('Escape');
    check('M12 Esc in that Match setup: back to the pause menu (the run still there, paused)', (await p.js(shown('pause-menu'))) && (await p.js(`${engine}.isPaused()`)) && (await p.js(`window.sim.stateManager.getBattlefield().objective.mode`)) === 'elimination');
    const t0 = await p.js(`window.sim.stateManager.getBattlefield().elapsedTime`);
    await p.realClick('#pause-restart');
    await sleep(300);
    check('M13 Restart: the match starts over and runs', !(await p.js(shown('pause-menu'))) && (await p.js(`window.sim.stateManager.getBattlefield().elapsedTime`)) < Math.max(t0, 1) && !(await p.js(`${engine}.isPaused()`)), t0);
    await p.key('Escape');
    await p.realClick('#pause-new');
    await p.realClick('#menu-start');
    const begun14 = await startFromIntro(p);
    check('M14 Start from that Match setup: the intro, then a new battle with the choice made there (Control)', begun14 && (await p.js(`window.sim.stateManager.getBattlefield().objective.mode`)) === 'control' && (await p.js(screen)) === 'run');
    // The match ends (as the engine ends one: a result, the run stopped)
    await p.js(`(() => { const e = window.sim.engine; e.result = { winner: 0, time: 12, survivors: 3, reason: 'elimination' }; e.paused = true; window.sim.ui.showMatchResult(e.result); })()`);
    await p.realClick('#match-result [data-act="menu"]');
    // 2026-11-22: the card's button is "Main menu" and goes straight there (it opened the pause menu)
    check('M15 a result card\'s Main menu: the main menu with Continue, not the pause menu', (await p.js(`document.querySelector('#match-result [data-act="menu"]').textContent.trim()`)) === 'Main menu' && (await p.js(`document.body.dataset.screen`)) === 'title' && !(await p.js(shown('pause-menu'))) && (await p.js(shown('menu-continue'))) && (await p.js(`document.getElementById('pause-title-screen').textContent.trim()`)) === 'Main menu');
    await p.realClick('#menu-continue');
    check('M16 Continue over a finished match: the result card again, nothing resumes', (await p.js(shown('match-result'))) && (await p.js(`${engine}.isPaused()`)));
    // (2026-11-22: but the own AI server's status, asked once when Match setup first opened)
    const playAsked = (await aiRequests(p)) as string[];
    check('E1 no page errors, no alert, no AI request (but the own AI server\'s status, once)', errorsOf(p).length === 0 && p.dialogs.length === 0 && playAsked.length === 1 && playAsked[0] === `${APP}/api/bridge`, [errorsOf(p), p.dialogs, playAsked]);
    await p.close();
  },

  // The hints, as before (only the entry points moved)
  async hints() {
    const p = await newPage();
    await p.open(url('dev'));
    await quickBattle(p); // 2026-11-22 (CASES 39.3): Battle, then Start (West You)
    await startFromIntro(p);
    // The battle is stepped by hand from here (no frames between the checks)
    await p.js(`window.sim.engine.stop()`);
    await p.until(`!document.querySelector('.hint').hidden`, 5000);
    const r = await p.js(`(() => { const cam = window.sim.renderer.getCamera(); const c = document.getElementById('battleCanvas').getBoundingClientRect(); const h = window.sim.stateManager.getHeroes().filter((x) => x.faction === 0 && x.controller === 'user' && x.hp > 0).sort((a, b) => a.heroIndex - b.heroIndex)[0]; const at = { x: c.left + (h.position.x - cam.x) * cam.zoom, y: c.top + (h.position.y - cam.y) * cam.zoom }; const ring = document.querySelector('.hint-ring').getBoundingClientRect(); const hint = document.querySelector('.hint').getBoundingClientRect(); const area = document.getElementById('canvas-area').getBoundingClientRect(); const hit = document.elementFromPoint(at.x, at.y); return { at, ring: { x: ring.left + ring.width / 2, y: ring.top + ring.height / 2 }, inside: hint.left >= area.left - 0.5 && hint.right <= area.right + 0.5 && hint.top >= area.top - 0.5 && hint.bottom <= area.bottom + 0.5, canvas: hit === document.getElementById('battleCanvas'), focus: document.querySelector('.hint').contains(document.activeElement), text: document.querySelector('.hint-text').textContent }; })()`);
    check('H1 hint 1/3 with its ring on the user\'s first hero, inside the battlefield, the hero not covered, no focus taken', /^1\/3/.test(r.text) && Math.abs(r.ring.x - r.at.x) < 3 && Math.abs(r.ring.y - r.at.y) < 3 && r.inside && r.canvas && !r.focus, r);
    const goesOn = await p.js(`(() => { const e = window.sim.engine; const bf = window.sim.stateManager.getBattlefield(); const t0 = bf.elapsedTime; let t = e.lastTime; for (let i = 0; i < 20; i++) { t += 20; e.frame(t); } return { t0, t1: bf.elapsedTime, paused: e.isPaused() }; })()`);
    await sleep(250);
    check('H1b the battle goes on while the hint is shown (never paused by it)', goesOn.t1 > goesOn.t0 && !goesOn.paused && /^1\/3/.test(await p.js(`document.querySelector('.hint-text').textContent`)), goesOn);
    const corner = await p.js(`(() => { const a = document.getElementById('canvas-area').getBoundingClientRect(); return { x: a.left + 3, y: a.top + 3 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: corner.x, y: corner.y, button: 'left', clickCount: 1 }, p.sid);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: corner.x, y: corner.y, button: 'left', clickCount: 1 }, p.sid);
    await sleep(250);
    check('H1c a click elsewhere does not move the hint on', /^1\/3/.test(await p.js(`document.querySelector('.hint-text').textContent`)));
    await p.js(`(() => { const cam = window.sim.renderer.getCamera(); const c = document.getElementById('battleCanvas').getBoundingClientRect(); const h = window.sim.stateManager.getHeroes().filter((x) => x.faction === 0 && x.controller === 'user' && x.hp > 0).sort((a, b) => a.heroIndex - b.heroIndex)[0]; window.__at = { x: c.left + (h.position.x - cam.x) * cam.zoom, y: c.top + (h.position.y - cam.y) * cam.zoom }; })()`);
    const at = await p.js('window.__at');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 }, p.sid);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 }, p.sid);
    await sleep(300);
    check('H2 selecting the hero: hint 2/3 (right-click)', /^2\/3/.test(await p.js(`document.querySelector('.hint-text').textContent`)));
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 500, y: 400, button: 'right', clickCount: 1 }, p.sid);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 500, y: 400, button: 'right', clickCount: 1 }, p.sid);
    await sleep(300);
    const ordered = await p.js(`window.sim.stateManager.getHeroes().some((h) => h.faction === 0 && h.commandSource === 'user' && h.command?.type === 'move')`);
    check('H3 the right-click order went through issueCommand (source user); hint 3/3 (keys)', ordered && /^3\/3/.test(await p.js(`document.querySelector('.hint-text').textContent`)));
    await p.key('Space');
    await sleep(300);
    check('H4 Space pauses the battle and ends the hints, remembered', (await p.js(`window.sim.engine.isPaused()`)) && (await p.js(`document.querySelector('.hint').hidden`)) && (await p.js(`localStorage.getItem('sim_hints_play')`)) === 'seen');
    await p.key('Space');
    await sleep(300);
    check('H4b Space again resumes; no hint comes back', !(await p.js(`window.sim.engine.isPaused()`)) && (await p.js(`document.querySelector('.hint').hidden`)));
    await p.key('Space');
    await p.key('Escape');
    await p.realClick('#pause-controls');
    await p.realClick('#btn-hints-again');
    await p.realClick('#pause-continue');
    await sleep(300);
    check('H5 Controls > Show the hints again (from the pause menu): hint 1/3 back once the battle is in view', /^1\/3/.test(await p.js(`document.querySelector('.hint').hidden ? '' : document.querySelector('.hint-text').textContent`)) && (await p.js(`localStorage.getItem('sim_hints_play')`)) === null);
    await p.realClick('.hint-next');
    await sleep(300);
    check('H6 Got it moves on without the action (2/3)', /^2\/3/.test(await p.js(`document.querySelector('.hint-text').textContent`)));
    await p.realClick('.hint-skip');
    await sleep(300);
    check('H7 Skip hints ends them, for watching too', (await p.js(`document.querySelector('.hint').hidden`)) && (await p.js(`localStorage.getItem('sim_hints_play')`)) === 'seen' && (await p.js(`localStorage.getItem('sim_hints_watch')`)) === 'seen');
    check('E1 no page errors', errorsOf(p).length === 0, errorsOf(p));
    await p.close();
    // Reduced motion: the ring does not pulse, the hint does not glide and hides at once
    const r2 = await newPage({ reducedMotion: true });
    await r2.open(url('dev'));
    await quickBattle(r2);
    await startFromIntro(r2);
    await r2.until(`!document.querySelector('.hint').hidden`, 5000);
    const motion = await r2.js(`({ ring: getComputedStyle(document.querySelector('.hint-ring')).animationDuration, glide: getComputedStyle(document.querySelector('.hint')).transitionDuration })`);
    check('H8 reduced motion: the ring does not pulse and the hint does not glide', parseFloat(motion.ring) < 0.01 && parseFloat(motion.glide) < 0.01, motion);
    await r2.js(`document.querySelector('.hint-skip').click()`);
    check('H9 reduced motion: Skip hides the hint at once (no fade to wait for)', await r2.js(`document.querySelector('.hint').hidden`));
    await r2.close();
  },

  // A returning visitor (old storage that remembered the settings page): the title screen anyway
  async returning() {
    const p = await newPage({ storage: { sim_menu_page: 'settings', sim_hints_play: 'seen' } });
    await p.open(url('dev'));
    check('R1 the title screen at once (the page used last is no longer remembered), focus on Battle', (await p.js(screen)) === 'title' && (await p.js(focusedId)) === 'title-battle');
    await quickBattle(p);
    await startFromIntro(p);
    await sleep(500);
    check('R2 hints already seen: none in a battle', await p.js(`document.querySelector('.hint').hidden`));
    await p.close();
  },

  // Back from openrouter.ai without going there: the trip's record (as startConnect keeps it) and
  // an answer that does not belong to it (no code is traded): the screen and choices come back
  async trip() {
    const choices = { screen: 'setup', tab: 'tab-custom', groups: { 'cfg-west': 'llm', 'cfg-opponent': 'jev+llm', 'cfg-objective': 'base', 'cfg-west-way': 'openrouter', 'cfg-terrain': 'lava', 'cfg-replay': 'off' }, fields: { 'cfg-warriors': '321', 'cfg-west-router-id': 'z'.repeat(201), 'sb-warriors': '777' }, ways: { west: true, east: false }, picks: { west: { openrouter: 'openrouter:x-ai/grok-4.7' }, east: {} } };
    const p = await newPage({ session: { openrouterConnect: JSON.stringify({ verifier: 'v', state: 's', menu: choices }) } });
    routerRequests.length = 0;
    await p.open(url('static', 'empty', 'app.html', '?code=c&state=other'));
    const got = await p.js(`({ screen: ${screen}, w: ${active('cfg-west')}, e: ${active('cfg-opponent')}, o: ${active('cfg-objective')}, t: ${active('cfg-terrain')}, r: ${active('cfg-replay')}, way: ${active('cfg-west-way')}, n: document.getElementById('cfg-warriors-num').value, id: document.getElementById('cfg-west-router-id').value, tab: document.getElementById('sandbox-screen').dataset.tab, sb: document.getElementById('sb-warriors-num').value, msg: document.getElementById('openrouter-message').textContent, connect: document.getElementById('connect-west-text').textContent, search: location.search })`);
    check('G1 back with an answer of another request: Match setup again (the screen left), the choices put back (unknown values and overlong fields left out), the state mismatch said, nothing traded', got.screen === 'setup' && got.w === 'llm' && got.e === 'jev+llm' && got.o === 'base' && got.t === 'normal' && got.r === 'off' && got.way === 'openrouter' && got.n === '321' && got.id === '' && got.tab === 'custom' && got.sb === '777' && /state differs/.test(got.msg) && /state differs/.test(got.connect) && got.search === '' && !routerRequests.some((r) => r.includes('/keys')), got);
    await p.close();
    const q = await newPage();
    await q.open(url('static', 'empty', 'app.html', '?code=c&state=s'));
    check('G2 a code with no record of this tab: the title screen, the card says nothing was connected', (await q.js(screen)) === 'title' && /did not ask for/.test(await q.js(text('openrouter-message'))) && (await q.js('location.search')) === '');
    await q.close();
  },

  // Shipped replays: one plays at once, several open a list, a damaged one is refused, no index
  async replays() {
    const p = await newPage();
    await p.open(url('dev', 'with'));
    await p.until(`!document.getElementById('title-watch').disabled`, 5000);
    check('V1 one shipped replay: Watch enabled with its title (the bad entry skipped); Battle stays the main action', /Test fixture battle/.test(await p.js(text('title-watch'))) && (await p.js(`document.getElementById('title-screen').dataset.replays`)) === 'one' && (await p.js(`document.getElementById('title-battle').classList.contains('primary')`)));
    await p.realClick('#title-watch');
    await p.until(`!!window.sim.ui.replays.player`, 5000);
    check('V2 Watch: the replay plays, no setup, the front end gone (attract battle disposed)', (await p.js(`document.getElementById('main-menu').hidden && document.body.classList.contains('replaying') && window.sim.ui.front.attract === null`)));
    await p.until(`!document.querySelector('.hint').hidden`, 5000);
    const vh = await p.js(`(() => { const h = document.querySelector('.hint').getBoundingClientRect(); const a = document.getElementById('canvas-area').getBoundingClientRect(); const b = document.getElementById('replay-bar').getBoundingClientRect(); return { text: document.querySelector('.hint-text').textContent, inside: h.left >= a.left - 0.5 && h.right <= a.right + 0.5 && h.top >= a.top - 0.5 && h.bottom <= a.bottom + 0.5, clear: h.right <= b.left || h.left >= b.right || h.bottom <= b.top || h.top >= b.bottom }; })()`);
    check('V3 one hint on what can be done in a replay (the bar, inspect, count, the side panel), inside the battlefield and clear of the replay bar', /recorded battle/.test(vh.text) && /Click a unit/.test(vh.text) && /count an area/.test(vh.text) && /side panel/.test(vh.text) && vh.inside && vh.clear, vh);
    await p.js(`document.querySelector('.hint-next').click()`);
    await p.key('Escape');
    check('V4 Esc in a replay: the pause menu says "Replay paused", the replay stops', (await p.js(text('pause-title'))) === 'Replay paused' && !(await p.js(`window.sim.ui.replays.player.isPlaying()`)));
    await p.key('Escape');
    check('V5 Continue: the replay plays again (it was playing)', await p.js(`window.sim.ui.replays.player.isPlaying()`));
    await p.realClick('#replay-bar [data-act="exit"]');
    check('V6 Exit with no run started: the title screen, no Continue', (await p.js(screen)) === 'title' && !(await p.js(shown('menu-continue'))));
    await p.close();
    const m = await newPage();
    await m.open(url('dev', 'many'));
    await m.until(`document.getElementById('title-screen').dataset.replays === 'many'`, 5000);
    await m.realClick('#title-watch');
    const list = await m.js(`({ open: document.getElementById('replays-dialog').open, items: [...document.querySelectorAll('#replays-list button')].map((b) => b.textContent), focus: ${focusedId} })`);
    check('V7 two shipped replays: Watch opens a short list, its first battle focused', list.open && JSON.stringify(list.items) === JSON.stringify(['First fixture battle', 'Second fixture battle']), list);
    await m.realClick('#replays-list button:nth-of-type(2)');
    await m.until(`!!window.sim.ui.replays.player`, 5000);
    check('V8 a battle from the list plays', (await m.js(`!document.getElementById('replays-dialog').open && !!window.sim.ui.replays.player`)));
    await m.close();
    const b = await newPage();
    await b.open(url('dev', 'bad'));
    await b.until(`!document.getElementById('title-watch').disabled`, 5000);
    await b.realClick('#title-watch');
    await b.until(`!document.getElementById('title-watch').disabled`, 5000);
    await sleep(300);
    check('V9 a damaged shipped replay: refused with a message, the title screen stays usable', b.dialogs.length === 1 && /could not be opened/.test(b.dialogs[0]) && (await b.js(screen)) === 'title' && !(await b.js(`!!window.sim.ui.replays.player`)), b.dialogs);
    await b.close();
    const n = await newPage();
    await n.open(url('dev', 'none'));
    await sleep(800);
    check('V10 no replays/index.json: Watch "Coming soon", disabled', (await n.js(`document.getElementById('title-watch').disabled`)) && /Coming soon/.test(await n.js(text('title-watch'))));
    await n.close();
  },

  // The title screen's battle (CASES 31, 2026-11-22; it replaced the live attract battle of 29.13):
  // a recording played in a loop on its own canvas, nothing simulated; silent, unrecorded, no AI;
  // fetched after the first paint; paused when hidden; gone before a run; still with reduced motion
  async attract() {
    attractServe = 'real';
    const fileBytes = readFileSync(ATTRACT_FILE());
    const p = await newPage();
    const asked0 = attractAsked.length;
    await p.open(url('dev'));
    await p.js(`(() => { const s = window.sim.ui.sound; window.__sounds = 0; for (const k of ['play', 'battle']) { const f = s[k].bind(s); s[k] = (...a) => { window.__sounds++; return f(...a); }; } })()`);
    const ran = await p.until(`window.sim.ui.front.attract?.source === 'ready' && window.sim.ui.front.attract.frames > 20`, 8000);
    const a = await p.js(`(() => { const at = window.sim.ui.front.attract; return { source: at.source, frames: at.frames, running: at.running, data: document.getElementById('main-menu').dataset.attract, time: at.time, duration: at.player.duration, units: at.player.units().length, ownRenderer: !!at.renderer && at.renderer !== window.sim.renderer, simulates: ['engine', 'sm', 'stateManager'].filter((k) => k in at), bar: !!document.getElementById('replay-bar'), sound: at.renderer.battleSound, recorder: window.sim.ui.replays.recorder ?? null, config: at.player.replay.header.config, app: at.player.replay.header.app, controllers: window.sim.engine.getControllers().length }; })()`);
    check('A1 the recording plays behind the title screen: its own player and renderer, no engine or battlefield of its own (nothing simulated), no replay bar; time passes; data-attract running', ran && a.source === 'ready' && a.running && a.data === 'running' && a.time > 0 && a.units > 100 && a.ownRenderer && a.simulates.length === 0 && !a.bar, a);
    check('A2 the recording is of rule heroes on both sides (its header: no AI for West or East, made by attract-record); no battle sound callback; the page has no recorder and no AI layer', a.config.friendlyAI === 'none' && a.config.enemyAI === 'none' && a.app === 'attract-record' && a.sound === null && a.recorder === null && a.controllers === 0, a);
    await sleep(1500);
    check('A3 no sound was played while it ran, no AI request', (await p.js('window.__sounds')) === 0 && (await aiRequests(p)).length === 0, await p.js('window.__sounds'));
    // Fetched once, after the title screen's first paint; the file as served under the limit
    const load = await p.js(`(() => { const e = performance.getEntriesByType('resource').filter((x) => x.name.endsWith('/attract/battle.replay')); const paint = performance.getEntriesByType('paint').find((x) => x.name === 'first-paint'); return { n: e.length, start: e[0]?.startTime, paint: paint?.startTime, size: e[0]?.encodedBodySize }; })()`);
    check('A10 the recording is fetched once, after the page\'s first paint (nothing asks for it before the menu is drawn, a preload neither)', load.n === 1 && attractAsked.length - asked0 === 1 && typeof load.paint === 'number' && load.start >= load.paint, load);
    check(`A11 the file (public/attract/battle.replay) is under 300 KB as served: ${fileBytes.length} bytes, all of it fetched`, fileBytes.length < 300 * 1024 && load.size === fileBytes.length, load.size);
    // Hidden tab: paused; visible again: running
    await p.js(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    const f1 = await p.js(`window.sim.ui.front.attract.frames`);
    const t1 = await p.js(`window.sim.ui.front.attract.time`);
    await sleep(600);
    const hidden = await p.js(`({ frames: window.sim.ui.front.attract.frames, time: window.sim.ui.front.attract.time, running: window.sim.ui.front.attract.running, data: document.getElementById('main-menu').dataset.attract })`);
    check('A4 the tab hidden: paused (no frame, its time stands, data-attract paused)', hidden.frames === f1 && hidden.time === t1 && !hidden.running && hidden.data === 'paused', hidden);
    await p.js(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    await sleep(400);
    const back = await p.js(`({ frames: window.sim.ui.front.attract.frames, time: window.sim.ui.front.attract.time, data: document.getElementById('main-menu').dataset.attract })`);
    check('A5 visible again: it plays on from where it stood (the time away is not played)', back.frames > f1 && back.data === 'running' && back.time > t1 && back.time - t1 < 1, back);
    // The loop: played by hand in 100 ms steps through more than three times its length
    const loop = await p.js(`(() => {
      const at = window.sim.ui.front.attract; at.stop();
      const r = at.renderer; let resets = 0; const rh = r.resetHistory.bind(r); r.resetHistory = () => { resets++; rh(); };
      // The canvas's mean colour (every 97th pixel)
      const c = document.getElementById('attract-canvas');
      const mean = () => { const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let r = 0, g = 0, b = 0, n = 0; for (let i = 0; i < px.length; i += 4 * 97) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; } return [r / n, g / n, b / n].map(Math.round); };
      const d = at.player.duration; const loops0 = at.loops; let t = performance.now(); at.frame(t);
      let maxTime = 0, endFade = 0, startFade = 0, midFade = 1, back = 0, prev = at.time, firstAfter = null, startColour = null, midColour = null;
      for (let i = 0; i < Math.ceil((d * 3 + 3) / 0.1); i++) {
        t += 100; at.frame(t); maxTime = Math.max(maxTime, at.time);
        if (at.time < prev) { back++; startFade = Math.max(startFade, at.fade); if (firstAfter === null) { firstAfter = at.time; startColour = mean(); } }
        if (d - at.time < 0.15) endFade = Math.max(endFade, at.fade);
        if (Math.abs(at.time - d / 2) < 0.15) { midFade = Math.min(midFade, at.fade); midColour ??= mean(); }
        prev = at.time;
      }
      r.resetHistory = rh; at.play();
      return { d, loops: at.loops - loops0, back, resets, maxTime, endFade, startFade, midFade, firstAfter, startColour, midColour };
    })()`);
    check('L1 the loop: past its end the recording starts over (3 times in 3 lengths), from 0, its effects started over each time (resetHistory), never beyond its length', loop.loops >= 3 && loop.back === loop.loops && loop.resets >= loop.loops && loop.firstAfter === 0 && loop.maxTime < loop.d && loop.d > 60, loop);
    // (the shade is the menu's rgb(14, 12, 9))
    const shaded = (c: number[] | null) => !!c && Math.abs(c[0] - 14) <= 2 && Math.abs(c[1] - 12) <= 2 && Math.abs(c[2] - 9) <= 2;
    check('L2 a soft cut: its last moments fade into the shade (over 0.8 at the last frames), it starts again under the full shade (1: the canvas all the menu\'s shade colour), the middle has none (0: the battle\'s colours)', loop.endFade > 0.8 && loop.startFade === 1 && loop.midFade === 0 && shaded(loop.startColour) && !!loop.midColour && loop.midColour[0] + loop.midColour[1] > 80, loop);
    // Screenshots of the title screen at moments of the battle (played there by hand, then on)
    const shotAt = async (secs: number, name: string) => {
      await p.js(`(() => { const at = window.sim.ui.front.attract; at.stop(); const d = at.player.duration; let left = at.time <= ${secs} ? ${secs} - at.time : d - at.time + ${secs}; let t = performance.now(); while (left > 0) { const step = Math.min(0.1, left); t += step * 1000; at.frame(t); left -= step; } at.play(); })()`);
      await p.shot(name);
    };
    for (const [w, h, moments] of [[1024, 768, [8, 30, 100, 154.6]], [1440, 900, [30, 75, 130]]] as const) {
      await p.size(w, h);
      for (const m of moments) await shotAt(m, `31-attract-${w}-${String(m).replace('.', '_')}s`);
    }
    // What it costs: a frame at 1920x1080, played and drawn by hand
    await p.size(1920, 1080);
    const cost = await p.js(`(() => { const at = window.sim.ui.front.attract; at.stop(); let t = performance.now(); const ms = []; for (let i = 0; i < 90; i++) { t += 1000 / 30; const s = performance.now(); at.frame(t); ms.push(performance.now() - s); } ms.sort((x, y) => x - y); at.play(); return { median: ms[45].toFixed(2), p90: ms[81].toFixed(2), max: ms[89].toFixed(2) }; })()`);
    info(`attract battle, one frame (the recording's battlefield at its time and its drawing) at 1920x1080 in headless Chrome: median ${cost.median} ms, 90th percentile ${cost.p90} ms, max ${cost.max} ms; it runs 30 frames a second`);
    check('A6 a frame costs little (median under 8 ms at 1920x1080, 30 frames a second)', Number(cost.median) < 8, cost);
    // The main thread's work while the title screen is shown, with and without the attract battle
    // (DevTools' TaskDuration over 4 s at 1920x1080; the page's own view is not drawn meanwhile)
    const busy = async (file: string) => {
      const q = await newPage();
      await q.size(1920, 1080);
      await q.open(url('dev', 'empty', file));
      await sleep(1500);
      await send('Performance.enable', {}, q.sid);
      const m0 = (await send('Performance.getMetrics', {}, q.sid)).metrics;
      await sleep(4000);
      const m1 = (await send('Performance.getMetrics', {}, q.sid)).metrics;
      const get = (m: any[], name: string) => m.find((x) => x.name === name)?.value ?? 0;
      await q.close();
      return (((get(m1, 'TaskDuration') - get(m0, 'TaskDuration')) / ((get(m1, 'Timestamp') - get(m0, 'Timestamp')) || 4)) * 100).toFixed(1);
    };
    info(`main thread busy while the title screen is shown, 1920x1080: ${await busy('noattract.html')}% without the attract battle, ${await busy('app.html')}% with it (headless Chrome, software drawing)`);
    await p.size(1024, 768);
    // The page's own view is not drawn while the front end covers it; it is once a run starts
    await p.js(`(() => { const r = window.sim.renderer; window.__mainDraws = 0; const render = r.render.bind(r); r.render = (...a) => { window.__mainDraws++; return render(...a); }; })()`);
    await sleep(600);
    const drawsCovered = await p.js(`window.__mainDraws`);
    // Gone before a run starts
    await p.js(`window.__attract = window.sim.ui.front.attract`);
    await quickBattle(p); // 2026-11-22 (CASES 39): Battle, then Start
    const gone = await p.js(`(() => { const at = window.__attract; return { disposed: at.disposed, running: at.running, frames: at.frames, player: at.player, current: window.sim.ui.front.attract, data: document.getElementById('main-menu').dataset.attract }; })()`);
    await sleep(800);
    const later = await p.js(`window.__attract.frames`);
    check('A7 Start (Battle, then Start): the attract battle is disposed before the run is set up (its loop stopped, no more frames, its player and renderer let go, data-attract off)', gone.disposed && !gone.running && gone.player === null && gone.current === null && later === gone.frames && gone.data === 'off', [gone, later]);
    await startFromIntro(p);
    await sleep(300);
    const drawsRun = await p.js(`window.__mainDraws`);
    check('A9 the page\'s own view is not drawn while the title screen covers it (0 frames in 600 ms), and is once the run starts', drawsCovered === 0 && drawsRun > 5, [drawsCovered, drawsRun]);
    check('E1 no page errors', errorsOf(p).length === 0, errorsOf(p));
    await p.close();
    // Reduced motion: one still frame of the battle
    const r = await newPage({ reducedMotion: true });
    await r.open(url('dev'));
    await r.until(`window.sim.ui.front.attract?.source === 'ready'`, 8000);
    await sleep(1200);
    const still = await r.js(`(() => { const at = window.sim.ui.front.attract; const c = document.getElementById('attract-canvas'); const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let painted = 0; for (let i = 3; i < px.length; i += 400) if (px[i] > 0) painted++; return { still: at.still, running: at.running, frames: at.frames, time: at.time, fade: at.fade, units: at.player.units().length, painted: painted / (px.length / 400), data: document.getElementById('main-menu').dataset.attract, anim: getComputedStyle(document.getElementById('title-screen')).animationDuration }; })()`);
    check('A8 prefers-reduced-motion: one still frame of the battle (its armies drawn, no shade over it; never played, no loop, data-attract still); the screens\' motion cut', still.still && !still.running && still.frames === 0 && still.time === 0 && still.fade === 0 && still.units > 100 && still.painted > 0.9 && still.data === 'still' && parseFloat(still.anim) < 0.01, still);
    await r.shot('11-title-reduced-motion-1024');
    await r.close();
  },

  // The recording missing, damaged or late (CASES 31): the still battlefield, the menu usable at once
  async attractfile() {
    const painted = `(() => { const c = document.getElementById('attract-canvas'); const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < px.length; i += 400) if (px[i] > 0) n++; return n / (px.length / 400); })()`;
    const state = `(() => { const at = window.sim.ui.front.attract; return { source: at.source, data: document.getElementById('main-menu').dataset.attract, running: at.running, frames: at.frames, player: !!at.player }; })()`;
    for (const mode of ['missing', 'damaged'] as const) {
      attractServe = mode;
      const p = await newPage();
      await p.open(url('dev'));
      const early = { settled: await settle(p), play: await p.js(reachable('#title-battle')), focus: await p.js(focusedId) };
      await p.until(`window.sim.ui.front.attract?.source !== 'loading'`, 8000);
      await sleep(1200);
      const st = { ...(await p.js(state)), painted: await p.js(painted), warned: p.printed.filter((x) => /No attract battle/.test(x)) };
      check(`F1 ${mode} file: the still battlefield (the fixed map's ground drawn; no player, no loop, data-attract still), one warning in the console, no error`, st.source === 'failed' && st.data === 'still' && !st.running && st.frames === 0 && !st.player && st.painted > 0.9 && st.warned.length === 1 && errorsOf(p).length === 0, [st, errorsOf(p)]);
      if (mode === 'missing') await p.shot('31-title-no-recording-1024');
      await p.realClick('#title-battle');
      const toSetup = (await p.js(screen)) === 'setup';
      await p.key('Escape');
      await quickBattle(p);
      const begun = await startFromIntro(p);
      check(`F2 ${mode} file: the menu usable at once (Battle reached and focused at load; it opens Match setup, Esc back) and Battle then Start starts a run`, begun && early.settled >= 0 && early.play === 'ok' && early.focus === 'title-battle' && toSetup && (await p.js(screen)) === 'run' && (await p.js(`document.getElementById('main-menu').dataset.attract`)) === 'off', early);
      await p.close();
    }
    // Late: 3 s
    attractServe = 'slow';
    attractDelayMs = 3000;
    const s = await newPage();
    const t0 = Date.now();
    await s.open(url('dev'));
    const opened = Date.now() - t0;
    // (once the title screen's entrance is over, well before the file)
    const settled = await settle(s);
    const early = { ...(await s.js(state)), play: await s.js(reachable('#title-battle')), focus: await s.js(focusedId), painted: await s.js(painted), at: Date.now() - t0 };
    check('F3 a late file (3 s): the title screen at once (the page loaded well before it), meanwhile the still battlefield (data-attract still), Battle reached and focused', opened < 2500 && settled >= 0 && early.at < 2500 && early.source === 'loading' && early.data === 'still' && early.frames === 0 && early.play === 'ok' && early.focus === 'title-battle' && early.painted > 0.9, { opened, early });
    const arrived = await s.until(`window.sim.ui.front.attract?.source === 'ready' && window.sim.ui.front.attract.running`, 8000);
    check('F4 once it arrives it plays (data-attract running)', arrived && (await s.js(`document.getElementById('main-menu').dataset.attract`)) === 'running');
    await s.close();
    // A battle started while it is still on its way: the late file is let go (no player, no frame)
    const q = await newPage();
    const aborted0 = attractAborted;
    await q.open(url('dev'));
    await q.js(`window.__attract = window.sim.ui.front.attract`);
    const before = await q.js(`window.__attract.source`);
    await quickBattle(q);
    await sleep(3800);
    const after = await q.js(`(() => { const at = window.__attract; return { disposed: at.disposed, player: at.player, frames: at.frames, running: at.running, source: at.source, current: window.sim.ui.front.attract }; })()`);
    check('F5 Battle, then Start, while the file is on its way: the attract battle disposed at once and the late file let go (the request aborted before the server sent it; no player, no frame, nothing running), no error', before === 'loading' && attractAborted - aborted0 === 1 && after.disposed && after.player === null && after.frames === 0 && !after.running && after.current === null && errorsOf(q).length === 0, [before, attractAborted - aborted0, after, errorsOf(q)]);
    await q.close();
    attractServe = 'real';
    attractDelayMs = 0;
  },

  // Nothing in the attract path can simulate or draw from Math.random (CASES 31): Attract.ts
  // bundled alone (frontend.sh, with its metafile) is everything it runs
  async attractcode() {
    const meta = JSON.parse(readFileSync(join(DIR, 'attract-meta.json'), 'utf8'));
    const inputs = Object.keys(meta.inputs).map((k) => k.replace(/^.*?\/src\//, 'src/'));
    const code = readFileSync(join(DIR, 'attract.js'), 'utf8');
    info(`Attract.ts's module graph (${inputs.length}): ${inputs.join(', ')}`);
    check('S1 the attract battle\'s module graph has no SimulationEngine, no StateManager, no AI layer, nothing of the engine but its constants and sector names (Rules.ts, Sectors.ts, Sides.ts)', inputs.includes('src/ui/Attract.ts') && !inputs.some((f) => /SimulationEngine|StateManager|src\/ai\//.test(f)) && inputs.filter((f) => f.startsWith('src/engine/')).every((f) => /\/(Rules|Sectors|Sides)\.ts$/.test(f)) && !inputs.some((f) => f.startsWith('src/state/') && !f.endsWith('/MapStore.ts')), inputs);
    check('S2 no code it runs calls Math.random (the bundle has no Math.random, no Math[…])', !/Math\s*\.\s*random|Math\s*\[/.test(code) && code.length > 1000, code.match(/.{0,60}Math\s*(\.\s*random|\[).{0,60}/)?.[0]);
    const app = readFileSync(join(DIR, 'dev', 'app.js'), 'utf8');
    const own = app.slice(app.indexOf('var AttractBattle = class'), app.indexOf('\n};\n', app.indexOf('var AttractBattle = class')));
    check('S3 in the app\'s bundle the AttractBattle class constructs a Renderer and a ReplayPlayer and nothing that simulates', own.length > 500 && /new Renderer\(/.test(own) && /new ReplayPlayer\(/.test(own) && !/new (SimulationEngine|StateManager)\(|Math\.random/.test(own), own.slice(0, 200));
  },

  // The real run is the same with and without the attract battle: Math.random seeded and counted
  // before the app, the recording played for several loops, then Battle and Start, the battle
  // stepped by hand with fixed frames, hashed as same.ts does.
  // 2026-11-22 (CASES 39.9): what you preview is what you get. Match setup makes its random map when
  // it opens, from a seed that is ONE draw of Math.random, and the run is handed that seed: its
  // terrain draws no Math.random any more (it did, at Start, before), and its units are placed
  // with the draws that follow. So the battlefield for a given seeded start of Math.random is not
  // the one of before (other terrain, other places), but it is still one battlefield: the same
  // with and without the attract battle (Q1–Q3), and exactly a reset of the previewed map from the
  // Math.random state at Start (Q6)
  async hash() {
    attractServe = 'real';
    const run = async (file: string, reduced: boolean, loops: number) => {
      const asked0 = attractAsked.length;
      const p = await newPage({ reducedMotion: reduced });
      await p.open(url('dev', 'empty', file, '#seed'));
      if (file === 'app.html') await p.until(`window.sim.ui.front.attract?.source === 'ready'`, 8000);
      let playback: any = null;
      if (loops > 0) {
        await p.until(`(window.sim.ui.front.attract?.frames ?? 0) > 30`, 8000);
        // More of it by hand: `loops` times its length in 100 ms steps, the page's draws counted;
        // then one more length with the page's Math.random replaced by one that throws
        playback = await p.js(`(() => {
          const at = window.sim.ui.front.attract; const d = at.player.duration; const loops0 = at.loops;
          const before = window.__randCalls; let t = performance.now();
          for (let i = 0; i < Math.ceil((d * ${loops} + 1) / 0.1); i++) { t += 100; at.frame(t); }
          const calls = window.__randCalls - before;
          const own = Math.random; let threw = 0, error = null; const f0 = at.frames;
          Math.random = () => { threw++; throw new Error('the page generator was drawn'); };
          try { for (let i = 0; i < Math.ceil(d / 0.1) + 5; i++) { t += 100; at.frame(t); } } catch (e) { error = String(e); } finally { Math.random = own; }
          return { duration: d, loops: at.loops - loops0, calls, threw, error, framesThrowing: at.frames - f0 };
        })()`);
      }
      const calls = await p.js(`window.__randCalls`);
      const seededBack = await p.js(`Math.random === window.__seeded`);
      const attract = await p.js(`window.sim.ui.front.attract ? { frames: window.sim.ui.front.attract.frames, loops: window.sim.ui.front.attract.loops, source: window.sim.ui.front.attract.source } : null`);
      // Battle: Match setup makes its random map (its seed, one draw)
      const opened = await p.js(`(() => { const c0 = window.__randCalls; document.getElementById('title-battle').click(); const setup = window.sim.ui.menu.setup; return { draws: window.__randCalls - c0, seed: setup.previewSeed(), grid: JSON.stringify(setup.preview.grid) }; })()`);
      // Start; the page's loop is stopped at once and the battle stepped by hand. Then the reset of
      // the previewed map (as a fixed map: presetGrid) on a StateManager of its own from the
      // Math.random state the Start began with; the generator put back where the run left it
      const h0 = await p.js(`(async () => {
        const before = window.__seedGet(); const c0 = window.__randCalls; const grid = window.sim.ui.menu.setup.preview.grid;
        document.getElementById('menu-start').click(); window.sim.engine.stop();
        const draws = window.__randCalls - c0; const after = window.__seedGet(); const callsAfter = window.__randCalls;
        const bf = window.sim.stateManager.getBattlefield(); const cfg = window.sim.ui.lastConfig;
        const pick = (b) => JSON.stringify({ units: b.units, objective: b.objective, grid: b.grid });
        window.__seedSet(before); const c1 = window.__randCalls;
        const sm = new (window.sim.stateManager.constructor)(); sm.reset({ ...cfg, terrainSeed: undefined, presetGrid: grid });
        const replay = { draws: window.__randCalls - c1, same: pick(sm.getBattlefield()) === pick(bf) };
        // The old way, for the record: a random map made at Start from Math.random (no seed)
        window.__seedSet(before); const c2 = window.__randCalls;
        new (window.sim.stateManager.constructor)().reset({ ...cfg, terrainSeed: undefined });
        const oldDraws = window.__randCalls - c2;
        window.__seedSet(after); window.__randCalls = callsAfter;
        return { hash: await ${HASH}, draws, seedCfg: cfg.terrainSeed, terrainIsPreview: JSON.stringify(bf.grid) === JSON.stringify(grid), replay, oldDraws };
      })()`);
      // Frame times from 0, not from the page's clock: (t + 33.3) - t rounds differently at
      // different clock values, which would change the steps' lengths in their last bits
      const h1 = await p.js(`(async () => { const e = window.sim.engine; e.stop(); e.resume(); e.lastTime = 0; let t = 0; for (let i = 0; i < 300; i++) { t += 1000 / 30; e.frame(t); } e.pause(); return ${HASH}; })()`);
      const asked = attractAsked.length - asked0;
      await p.close();
      return { calls, seededBack, attract, opened, h0: h0.hash, start: { ...h0, hash: undefined }, h1, playback, asked };
    };
    const base = await run('noattract.html', false, 0);
    const live = await run('app.html', false, 3);
    const still = await run('app.html', true, 0);
    const brief = (r: any) => JSON.stringify({ ...r, opened: { ...r.opened, grid: `${r.opened.grid.length} characters` } });
    info(`without the attract battle: ${brief(base)}`);
    info(`with it playing: ${brief(live)}`);
    info(`with reduced motion (still): ${brief(still)}`);
    check('Q0 the page without the attract battle has none and never asks for the recording; with it, it was fetched once and played (real frames, then 3 loops by hand), or stood still', base.attract === null && base.asked === 0 && !!live.attract && live.asked === 1 && live.attract.source === 'ready' && live.playback.loops >= 3 && !!still.attract && still.attract.source === 'ready' && still.asked === 1, [base.attract, live.attract, still.attract, base.asked, live.asked, still.asked]);
    check('Q1 the page\'s Math.random was drawn exactly as often before Play with the attract battle as without it, and is the page\'s own again', live.calls === base.calls && still.calls === base.calls && live.seededBack && still.seededBack && base.calls > 0, [base.calls, live.calls, still.calls]);
    check('Q2 the real run\'s battlefield right after Play: the same hash with and without the attract battle', live.h0 === base.h0 && still.h0 === base.h0, [base.h0, live.h0, still.h0]);
    check('Q3 and after 300 frames (10 s) of the battle: the same hash', live.h1 === base.h1 && still.h1 === base.h1 && base.h1 !== base.h0, [base.h1, live.h1, still.h1]);
    check('Q4 three loops of the recording played by hand: the page\'s Math.random drawn 0 times; one more loop with Math.random throwing: no throw, every frame played', live.playback.calls === 0 && live.playback.threw === 0 && live.playback.error === null && live.playback.framesThrowing > live.playback.duration * 10, live.playback);
    // 2026-11-22 (CASES 39.9): the random map previewed is the map played; how the run's randomness changed
    const seed = base.opened.seed;
    const made = JSON.stringify(generateTerrain('normal', seededRandom(seed)));
    check('Q5 opening Match setup (Battle) draws Math.random exactly once, the random map\'s seed: the same seed with and without the attract battle; its preview is TerrainGen\'s map of that seed (made again here in Node)', [base, live, still].every((r) => r.opened.draws === 1 && r.opened.seed === seed && r.opened.grid === made) && Number.isInteger(seed), [base.opened.draws, live.opened.draws, still.opened.draws, base.opened.seed, live.opened.seed, still.opened.seed]);
    check('Q6 Start hands the run that seed (terrainSeed) and the run\'s terrain is the previewed one, cell by cell; the run\'s battlefield right after Start is exactly a reset of the previewed map (presetGrid) from the Math.random state at Start: units, objective and terrain identical, the same number of draws (the terrain draws none of them)', [base, live, still].every((r) => r.start.seedCfg === seed && r.start.terrainIsPreview && r.start.replay.same && r.start.replay.draws === r.start.draws && r.start.draws > 0), [base.start, live.start, still.start]);
    info(`Math.random draws at Start: ${base.start.draws} (units only); a random map made at Start from Math.random, as before, would draw ${base.start.oldDraws} (its terrain ${base.start.oldDraws - base.start.draws} of them)`);
  },

  // The match intro after Start (CASES 31; 2026-11-22, CASES 37: it waits for the player): who
  // fights whom and for what, the run paused behind it however long it is shown, no AI request
  // before the battle starts; a click, Enter or Space starts it; the run's shortcuts wait; the call
  // to action; a modal dialog with the focus on it
  async intro() {
    const introState = `(() => { const o = document.getElementById('loading-overlay'); const t = (id) => document.getElementById(id).textContent; return { active: window.sim.ui.loading.isActive(), shown: getComputedStyle(o).display !== 'none', kind: o.dataset.kind, west: [t('intro-west-name'), t('intro-west-who')], east: [t('intro-east-name'), t('intro-east-who')], line: t('intro-line'), units: [document.querySelectorAll('#intro-west-units .intro-unit').length, document.querySelectorAll('#intro-east-units .intro-unit').length], sprites: [...document.querySelectorAll('#loading-overlay .intro-unit')].every((u) => /^url\\(/.test(u.style.backgroundImage)) }; })()`;
    // The call to action and the dialog as shown now: its text, opacity, size against the page's
    // text, its contrast with the intro's background (WCAG's ratio), the focus, the dialog's
    // attributes; when its first animation starts and when the sides, VS and the line are in
    const callState = `(() => {
      const o = document.getElementById('loading-overlay'); const h = document.getElementById('intro-hint'); const cs = getComputedStyle(h);
      const rgb = (c) => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
      const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const a = lum(cs.color), b = lum(getComputedStyle(o).backgroundColor);
      const timing = (el) => el.getAnimations().map((x) => x.effect.getComputedTiming());
      const inAt = Math.max(...[...document.querySelectorAll('.intro-west, .intro-east, .intro-vs, .intro-line')].flatMap(timing).map((t) => t.delay + t.activeDuration));
      return { text: h.textContent.trim(), opacity: Number(cs.opacity), size: parseFloat(cs.fontSize) / parseFloat(getComputedStyle(document.body).fontSize), contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), appearsAt: Math.min(...timing(h).map((t) => t.delay)), inAt, focus: document.activeElement === o, role: o.getAttribute('role'), modal: o.getAttribute('aria-modal'), label: o.getAttribute('aria-label'), described: (o.getAttribute('aria-describedby') || '').split(' ').map((id) => document.getElementById(id)?.textContent.trim() ?? '?').join(' | ') };
    })()`;
    // The call to action's opacity every 100 ms for `ms` (the distinct values seen, rounded)
    const blinks = (p: Page, ms: number) => p.js(`(async () => { const seen = new Set(); for (let i = 0; i < ${ms / 100}; i++) { seen.add(Math.round(Number(getComputedStyle(document.getElementById('intro-hint')).opacity) * 100) / 100); await new Promise((r) => setTimeout(r, 100)); } return [...seen].sort(); })()`);
    // How long the intro is shown from now (ms), polled every 25 ms
    const lasts = (p: Page) => p.js(`(async () => { const t0 = performance.now(); while (window.sim.ui.loading.isActive()) { if (performance.now() - t0 > 8000) return -1; await new Promise((r) => setTimeout(r, 25)); } return Math.round(performance.now() - t0); })()`);
    const toTitle = async (p: Page) => {
      await p.key('Escape');
      await p.realClick('#pause-title-screen');
    };
    const p = await newPage();
    await p.open(url('dev'));
    await quickBattle(p); // 2026-11-22 (CASES 39): Battle, then Start
    const t0 = Date.now();
    const st = await p.js(introState);
    const first = await p.js(callState);
    const cfg = await p.js(`window.sim.ui.lastConfig`);
    check('I1 Battle, then Start (You against the rules): the intro shows West "You" against East "Rules", 3 hero sprites per side, and "Elimination: destroy every enemy unit · <soldiers> soldiers per side" with the run\'s number (BATTLE_CONFIG\'s)', st.active && st.shown && st.kind === 'battle' && JSON.stringify(st.west) === '["West","You"]' && JSON.stringify(st.east) === '["East","Rules"]' && st.units[0] === BATTLE_CONFIG.heroesPerSide && st.units[1] === BATTLE_CONFIG.heroesPerSide && st.sprites && st.line === `Elimination: destroy every enemy unit · ${cfg.warriorCount} soldiers per side` && cfg.warriorCount === BATTLE_CONFIG.warriorCount, [st, cfg.warriorCount]);
    check('I15 a modal dialog with the focus on it: role "dialog", aria-modal, labelled "Match intro", described by the sides, the line and the call to action', first.focus && first.role === 'dialog' && first.modal === 'true' && first.label === 'Match intro' && first.described === `West | You | East | Rules | ${st.line} | Press Enter or click to start`, first);
    // While it is shown: paused, no time passes, the run's keys do nothing, Tab stays on it
    const before = await p.js(`(() => { const bf = window.sim.stateManager.getBattlefield(); window.__firstUnit = bf.units[0]; return { t: bf.elapsedTime, paused: window.sim.engine.isPaused(), speed: window.sim.engine.getSpeed() }; })()`);
    await sleep(500);
    for (const k of ['r', 'Escape', '+', '-'] as const) await p.key(k);
    const tabs: boolean[] = [];
    for (const shift of [false, false, false, true, true]) { await p.key('Tab', shift); tabs.push(await p.js(`document.activeElement === document.getElementById('loading-overlay')`)); }
    const during = await p.js(`(() => { const bf = window.sim.stateManager.getBattlefield(); return { t: bf.elapsedTime, paused: window.sim.engine.isPaused(), speed: window.sim.engine.getSpeed(), same: bf.units[0] === window.__firstUnit, pause: !document.getElementById('pause-menu').hidden, active: window.sim.ui.loading.isActive() }; })()`);
    check('I2 while it is shown the run is paused and no simulation time passes', before.paused && during.paused && before.t === 0 && during.t === 0, [before, during]);
    check('I3 R, Esc, + and − do nothing while it is shown (no restart, no pause menu, the speed kept, the intro goes on)', during.same && !during.pause && during.speed === before.speed && during.active, during);
    check('I17 Tab and Shift+Tab keep the focus on it: nothing behind it is reached', tabs.length === 5 && tabs.every(Boolean), tabs);
    // The call to action: in once the sides have come in, then a slow blink in whole steps
    // (sampled from 1 s after Start: its entrance is over by then)
    await sleep(Math.max(0, 1000 - (Date.now() - t0)));
    const seen = await blinks(p, 2600);
    check('I16 the call to action: "Press Enter or click to start", larger than the page\'s text and clearly visible (contrast with the intro at least 7:1; the old faint hint about 5:1); hidden at first, in once the sides, VS and the line are; then it blinks in whole steps (only two opacities seen: 1, and a dimmer one still at least half)', first.text === 'Press Enter or click to start' && first.size >= 1.25 && first.contrast >= 7 && first.opacity === 0 && first.appearsAt >= first.inAt && first.inAt > 0 && seen.length === 2 && seen[1] === 1 && seen[0] >= 0.5 && seen[0] <= 0.8, { first, seen });
    // Still there after 3 s: the clock unchanged, nothing asked
    await sleep(Math.max(0, 3000 - (Date.now() - t0)));
    const still = await p.js(`({ shown: ${INTRO_SHOWN}, active: window.sim.ui.loading.isActive(), t: window.sim.stateManager.getBattlefield().elapsedTime, paused: window.sim.engine.isPaused(), layers: window.sim.engine.getControllers().length, after: Date.now() })`);
    // (2026-11-22, CASES 39: the battle now starts from Match setup, which asks the dev build's own
    // AI server once what it runs: that status is not an AI request)
    const asked3 = ((await aiRequests(p)) as string[]).filter((u) => u !== `${APP}/api/bridge`);
    check('I4 it does not end by itself: still there 3 s after Start, the run paused, the simulation clock at 0, no AI request (the own AI server\'s status aside)', still.shown && still.active && still.paused && still.t === 0 && still.layers === 0 && asked3.length === 0 && Date.now() - t0 >= 3000, { still, asked3, since: Date.now() - t0 });
    // A held Enter (its repeats, as from Enter held on Start) starts nothing
    for (let i = 0; i < 3; i++) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r', autoRepeat: true }, p.sid);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, p.sid);
    await sleep(400);
    check('I18 the repeats of a held Enter start nothing (the intro stays, the run paused)', (await p.js(INTRO_SHOWN)) && (await p.js(`window.sim.engine.isPaused()`)));
    // Started by the player: the run goes on; the focus is not left on the hidden menu
    const begun = await startFromIntro(p);
    const run = await p.js(`(() => { const t = window.sim.stateManager.getBattlefield().elapsedTime; return new Promise((r) => setTimeout(() => r({ t0: t, t1: window.sim.stateManager.getBattlefield().elapsedTime, paused: window.sim.engine.isPaused(), body: document.activeElement === document.body }), 300)); })()`);
    check('I19 Enter starts the battle: the intro gone, the run goes on; the focus back on the page (Start\'s button went with the menu)', begun && !run.paused && run.t1 > run.t0 && run.body, run);
    // Restart shows no intro: the key R, and the pause menu's Restart
    await p.js(`window.__firstUnit = window.sim.stateManager.getBattlefield().units[0]`);
    await p.key('r');
    const viaKey = await p.js(`(async () => { let seen = false; for (let i = 0; i < 12; i++) { if (window.sim.ui.loading.isActive() || getComputedStyle(document.getElementById('loading-overlay')).display !== 'none') seen = true; await new Promise((r) => setTimeout(r, 50)); } return { seen, restarted: window.sim.stateManager.getBattlefield().units[0] !== window.__firstUnit }; })()`);
    await p.key('Escape');
    await p.realClick('#pause-restart');
    const viaMenu = await p.js(`(async () => { let seen = false; for (let i = 0; i < 12; i++) { if (window.sim.ui.loading.isActive()) seen = true; await new Promise((r) => setTimeout(r, 50)); } return { seen, running: !window.sim.engine.isPaused() }; })()`);
    check('I5 Restart shows no intro (the key R and the pause menu\'s Restart): the run starts over at once', viaKey.restarted && !viaKey.seen && !viaMenu.seen && viaMenu.running, [viaKey, viaMenu]);
    // Started by a click, by Enter, by Space (Space does not also pause the run)
    const ends: Record<string, any> = {};
    for (const how of ['click', 'Enter', 'Space'] as const) {
      await toTitle(p);
      await quickBattle(p);
      await sleep(300);
      const s = Date.now();
      if (how === 'click') await p.realClick('#loading-overlay');
      else await p.key(how);
      const sincePress = Date.now() - s;
      const gone = sincePress + (await lasts(p));
      await sleep(250);
      ends[how] = { gone, paused: await p.js(`window.sim.engine.isPaused()`), pause: !(await p.js(`document.getElementById('pause-menu').hidden`)) };
    }
    check('I6 a click on it starts the battle at once (gone within 0.6 s, with its fade)', ends.click.gone < 600 && !ends.click.paused, ends.click);
    check('I7 Enter starts it at once; the run goes on', ends.Enter.gone < 600 && !ends.Enter.paused && !ends.Enter.pause, ends.Enter);
    check('I8 Space starts it at once and does not also pause the run', ends.Space.gone < 600 && !ends.Space.paused && !ends.Space.pause, ends.Space);
    // An AI side's label is the Armies header's; a model id is text, never HTML; a long one wraps
    // (over the battle run behind the title screen: the Armies panel is a battle's); the
    // focus goes back to the title screen's Continue afterwards
    await toTitle(p);
    const aiCfg = { ...BATTLE_CONFIG, friendlyAI: 'jev+llm', friendlyModel: 'sonnet', friendlyTactical: 'jev', enemyAI: 'snap+llm', enemyTactical: 'snap', enemyModel: 'local:<b>bold</b>-a-very-long-local-model-name-that-goes-on-and-on-v1.2-instruct-q4_K_M' };
    const shownAi = await p.js(`(() => { const focusBefore = document.activeElement?.id ?? ''; void window.sim.ui.loading.run('battle', ${JSON.stringify(aiCfg)}); window.sim.ui.hud.update(${JSON.stringify(aiCfg)}); const st = ${introState}; return { ...st, focusBefore, focusDuring: document.activeElement?.id ?? '', armies: [...document.querySelectorAll('#armies-body .army-who')].map((e) => e.textContent), bold: document.querySelectorAll('#loading-overlay b').length }; })()`);
    check('I11 an AI side shows the Armies header\'s label (Hud\'s, for the same settings): "LLM + Jev: Sonnet", and "LLM + Snap: " with the model', shownAi.west[1] === 'LLM + Jev: Sonnet' && shownAi.armies.length === 2 && shownAi.west[1] === shownAi.armies[0] && shownAi.east[1] === shownAi.armies[1] && shownAi.east[1].startsWith('LLM + Snap: '), shownAi);
    check('I12 no text is inserted as HTML: a model id with <b> shows as text (no element made)', shownAi.bold === 0 && shownAi.east[1].includes('<b>bold</b>'), shownAi.east[1]);
    const fits = async () => {
      await settle(p);
      return p.js(`(() => { const bad = []; for (const el of document.querySelectorAll('#loading-overlay *')) { const r = el.getBoundingClientRect(); if (r.width === 0) continue; if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) bad.push((el.id || el.className) + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); } const who = document.getElementById('intro-east-who').getBoundingClientRect(); const side = document.querySelector('.intro-east').getBoundingClientRect(); const west = document.querySelector('.intro-west').getBoundingClientRect(); return { bad: bad.slice(0, 6), wraps: who.height > 2 * parseFloat(getComputedStyle(document.getElementById('intro-east-who')).lineHeight || '20') - 1 || who.height > 40, inside: who.left >= side.left - 0.5 && who.right <= side.right + 0.5, apart: west.right <= side.left }; })()`);
    };
    const at1024 = await fits();
    await p.shot('31-intro-ai-1024');
    await p.size(560, 720);
    const at560 = await fits();
    await p.shot('31-intro-ai-560');
    await p.size(1024, 768);
    check('I13 nothing sticks out of the window at 1024x768 and 560x720 (the call to action too); the long model name wraps inside its own side', at1024.bad.length === 0 && at560.bad.length === 0 && at1024.inside && at560.inside && at560.wraps && at1024.apart && at560.apart, [at1024, at560]);
    await p.realClick('#loading-overlay');
    await p.until(INTRO_GONE, 3000);
    const focusAfter = await p.js(focusedId);
    check('I20 the focus moves to the intro and back where it was (the title screen\'s Continue, still on screen)', shownAi.focusBefore === 'menu-continue' && shownAi.focusDuring === 'loading-overlay' && focusAfter === 'menu-continue', [shownAi.focusBefore, shownAi.focusDuring, focusAfter]);
    // Classic and the stress test: their own lines, true to the run
    await p.realClick('#title-sandbox');
    await p.realClick('#tab-default');
    await p.realClick('#sandbox-start');
    const classic = { ...(await p.js(introState)), warriors: await p.js(`window.sim.stateManager.getBattlefield().units.filter((u) => u.unitType === 0).length`) };
    await p.realClick('#loading-overlay');
    await p.until(`!window.sim.ui.loading.isActive()`, 3000);
    check(`I9 classic: "Warriors" (you lead their hero) against "Berserkers" (in waves), "Classic mode: ${DEFAULT_CONFIG.warriorCount} warriors hold out against waves of berserkers" (DEFAULT_CONFIG; the run has as many)`, classic.kind === 'classic' && classic.west[0] === 'Warriors' && classic.east[0] === 'Berserkers' && classic.line === `Classic mode: ${DEFAULT_CONFIG.warriorCount} warriors hold out against waves of berserkers` && classic.warriors === DEFAULT_CONFIG.warriorCount && classic.units[0] === 3 && classic.units[1] === 3, classic);
    await toTitle(p);
    await p.realClick('#title-sandbox');
    await p.realClick('#tab-stress');
    await p.realClick('#sandbox-start');
    const stress = { ...(await p.js(introState)), counts: await p.js(`(() => { const u = window.sim.stateManager.getBattlefield().units; return [u.filter((x) => x.unitType === 0).length, u.filter((x) => x.unitType === 2).length]; })()`) };
    await p.realClick('#loading-overlay');
    await p.until(`!window.sim.ui.loading.isActive()`, 3000);
    check('I10 the stress test: "Stress test: 2200 warriors against 2000 berserkers", as many as the run has', stress.kind === 'stress' && stress.line === 'Stress test: 2200 warriors against 2000 berserkers' && JSON.stringify(stress.counts) === '[2200,2000]', stress);
    check('E1 no page errors, no AI request (but the own AI server\'s status, asked once when Match setup first opened)', errorsOf(p).length === 0 && ((await aiRequests(p)) as string[]).filter((u) => u !== `${APP}/api/bridge`).length === 0 && (await aiRequests(p)).length <= 1, [errorsOf(p), await aiRequests(p)]);
    await p.close();
    // Reduced motion: no blink, and it waits the same way
    const r = await newPage({ reducedMotion: true });
    await r.open(url('dev'));
    await quickBattle(r);
    await sleep(1000);
    const calm = await blinks(r, 1500);
    const running = await r.js(`document.getElementById('intro-hint').getAnimations().filter((a) => a.playState === 'running').length`);
    await sleep(500);
    const waits = await r.js(`({ shown: ${INTRO_SHOWN}, paused: window.sim.engine.isPaused(), t: window.sim.stateManager.getBattlefield().elapsedTime })`);
    const rBegun = await startFromIntro(r);
    check('I14 prefers-reduced-motion: the call to action does not blink (opacity 1 throughout, nothing running on it); the intro still waits (3 s, the clock at 0) until Enter', JSON.stringify(calm) === '[1]' && running === 0 && waits.shown && waits.paused && waits.t === 0 && rBegun, { calm, running, waits });
    await r.close();
    // An LLM side (on a fake bridge that answers): its layer is attached behind the intro but asks
    // nothing however long it is shown; once the battle starts its first report goes out
    const fb = fakeBridge(bridgeStatus({}));
    fb.port = await listen(fb.server);
    fb.answers = true;
    const BR = `http://127.0.0.1:${fb.port}`;
    const a = await newPage();
    await a.open(url('dev', 'empty', 'app.html', `?ai=${BR}`));
    await a.realClick('#bridge-connect');
    const linked = await a.until(`document.getElementById('bridge-status').textContent.startsWith('Bridge connected')`, 8000);
    await aiVsAi(a);
    await a.click('#cfg-opponent button[data-val="none"]');
    const way = { way: await a.js(active('cfg-west-way')), model: await a.js(`window.sim.ui.menu.readStart()?.cfg?.friendlyModel ?? null`) };
    await a.realClick('#menu-start');
    const t1 = Date.now();
    const attached = await a.js(`({ shown: ${INTRO_SHOWN}, llm: !!window.ai?.west?.llm, layers: window.sim.engine.getControllers().length })`);
    await sleep(Math.max(0, 3000 - (Date.now() - t1)));
    const held = await a.js(`({ shown: ${INTRO_SHOWN}, t: window.sim.stateManager.getBattlefield().elapsedTime, paused: window.sim.engine.isPaused(), sent: (window.__fetchLog || []).filter((e) => e.url.endsWith('/api/llm')).length, exchanges: window.ai.west.llm.exchanges.length })`);
    const posted = fb.posts.length;
    const other = fb.asked.filter((x) => !/^GET \/api\/bridge(\?|$)/.test(x));
    check('I21 an LLM side on a bridge (West, local:qwen3:14b): its layer attached behind the intro; 3 s later the intro still there, the clock at 0, and nothing asked (no /api/llm from the page, none at the bridge, no exchange)', linked && way.way === 'bridge' && way.model === 'local:qwen3:14b' && attached.shown && attached.llm && attached.layers === 1 && held.shown && held.paused && held.t === 0 && held.sent === 0 && held.exchanges === 0 && posted === 0 && other.length === 0 && Date.now() - t1 >= 3000, { linked, way, attached, held, posted, other });
    const aBegun = await startFromIntro(a);
    for (let i = 0; i < 100 && fb.posts.length === 0; i++) await sleep(100);
    check('I22 Enter starts the battle and the first report goes out to the bridge at once (so I21 would have seen one): West, the model chosen', aBegun && fb.posts.length >= 1 && fb.posts[0].side === 'west' && fb.posts[0].model === 'local:qwen3:14b', [aBegun, fb.posts.length, fb.posts[0]?.model]);
    check('E2 no page errors', errorsOf(a).length === 0 && errorsOf(r).length === 0, [errorsOf(a), errorsOf(r)]);
    await a.close();
    fb.server.close();
  },

  // The guided tour of the menu screens (CASES 31, 2026-11-22): the "?" of the title screen, Match
  // setup and the Sandbox; its steps as the screen is, the light and the box, its keys; it covers
  // the page, changes nothing and asks nothing
  async tour() {
    const open = `!document.getElementById('tour').hidden`;
    // The step shown: its texts, its part, the light around it and the box (at rest)
    const step = `(() => {
      // The step's part: the tour's own record, on the dev build (window.sim); the static build has
      // no window.sim, so its steps are checked by their texts only
      const t = window.sim?.ui?.tour; const s = t ? t.steps[t.index] : null; const el = s ? s.el.getBoundingClientRect() : { left: 0, top: 0, right: 0, bottom: 0 };
      const sp = document.getElementById('tour-spot').getBoundingClientRect(); const bx = document.getElementById('tour-box').getBoundingClientRect();
      const vw = innerWidth, vh = innerHeight;
      const cl = { left: Math.max(2, el.left), top: Math.max(2, el.top), right: Math.min(vw - 2, el.right), bottom: Math.min(vh - 2, el.bottom) };
      const surrounds = sp.left <= cl.left + 0.5 && sp.top <= cl.top + 0.5 && sp.right >= cl.right - 0.5 && sp.bottom >= cl.bottom - 0.5 && sp.left >= el.left - 14 && sp.top >= el.top - 14 && sp.right <= el.right + 14 && sp.bottom <= el.bottom + 14;
      const inside = bx.left >= -0.5 && bx.top >= -0.5 && bx.right <= vw + 0.5 && bx.bottom <= vh + 0.5;
      const overlap = !(bx.right <= sp.left || bx.left >= sp.right || bx.bottom <= sp.top || bx.top >= sp.bottom);
      const room = sp.bottom + 14 + bx.height <= vh - 8 || sp.top - 14 - bx.height >= 8 || vw - sp.right - 14 - bx.width >= 8 || sp.left - 14 - bx.width >= 8;
      // The AI connections card the light surrounds closely, if any (static and dev builds)
      const lit = [...document.querySelectorAll('#connections .conn-card, #conn-own')].find((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && sp.left <= r.left + 0.5 && sp.top <= r.top + 0.5 && sp.right >= r.right - 0.5 && sp.bottom >= r.bottom - 0.5 && sp.left >= r.left - 14 && sp.top >= r.top - 14 && sp.right <= r.right + 14 && sp.bottom <= r.bottom + 14; })?.id ?? '';
      return { lit, count: document.getElementById('tour-count').textContent, title: document.getElementById('tour-title').textContent, text: document.getElementById('tour-text').textContent, next: document.getElementById('tour-next').textContent, backOff: document.getElementById('tour-back').disabled, part: s ? s.el.id || s.el.className : null, surrounds: s ? surrounds : null, inside, overlap, room, rects: [el, sp, bx].map((r) => [r.left, r.top, r.right, r.bottom].map(Math.round)), html: document.querySelectorAll('#tour-title *, #tour-text *, #tour-count *').length, focus: document.activeElement === document.getElementById('tour-next') };
    })()`;
    // Every control a Start reads (button groups, fields, drop-downs), the screen, the Sandbox's
    // tab and the storage keys but the tour's own
    const controls = `JSON.stringify((() => { const o = {}; for (const g of document.querySelectorAll('#main-menu .seg[id]')) o[g.id] = g.querySelector('button.active')?.dataset.val ?? ''; for (const i of document.querySelectorAll('#main-menu input')) o['in:' + (i.id || i.name)] = i.type === 'checkbox' || i.type === 'radio' ? i.checked : i.value; for (const d of document.querySelectorAll('#main-menu .dd-button')) o['dd:' + d.closest('[id]').id] = d.textContent.trim(); o.screen = document.body.dataset.screen; o.tab = document.getElementById('sandbox-screen').dataset.tab; o.storage = Object.keys(localStorage).filter((k) => k !== 'sim_tour_seen').sort().join(); return o; })())`;
    // Opens the tour of the screen shown and walks it with the right arrow to its end
    // (and whether every control was the same after it: `unchanged` on the list)
    const walk = async (p: Page, name: string) => {
      await settle(p);
      const before = await p.js(controls);
      await p.realClick(`#${name === 'title' ? 'title' : name}-screen .tour-open`);
      const steps: any = [];
      for (let i = 0; i < 20 && (await p.js(open)); i++) {
        await settle(p);
        steps.push(await p.js(step));
        await p.key('ArrowRight');
      }
      steps.unchanged = before === (await p.js(controls));
      if (!steps.unchanged) steps.diff = [before, await p.js(controls)];
      return steps;
    };
    const titles = (steps: any[]) => steps.map((s) => s.title).join(' | ');
    const geometry = (steps: any[]) => steps.length > 0 && steps.every((s) => s.surrounds === true && s.inside && (!s.room || !s.overlap));
    const counted = (steps: any[]) => steps.every((s, i) => s.count === `${i + 1}/${steps.length}` && s.backOff === (i === 0) && s.next === (i === steps.length - 1 ? 'Done' : 'Next') && s.html === 0 && s.focus);
    // 2026-11-22 (CASES 33.6): one step per AI connections card; More: Controls and About only
    // 2026-11-22 (CASES 39.10): one Battle step in place of Quick battle's and AI vs AI's
    const TITLE = ['Battle', 'Watch a recorded battle', 'Sandbox', 'OpenRouter', 'Or your own computer', 'More'];
    const TITLE_OWN = ['Battle', 'Watch a recorded battle', 'Sandbox', 'AI server', 'OpenRouter', 'More'];
    const SETUP_AI = ['Two sides', 'Who commands the side', 'Where the LLM runs', 'Not connected yet', 'The other side', 'What wins', 'Map and armies', 'AI timing', 'Replay', 'Start'];
    const SETUP_PLAIN = ['Two sides', 'Who commands the side', 'The other side', 'What wins', 'Map and armies', 'Replay', 'Start'];
    const SANDBOX = ['Three modes', 'The settings', 'Start'];

    // The static site (no AI server), a first visit
    const p = await newPage();
    await p.open(url('static'));
    const nudge0 = await p.js(`({ n: [...document.querySelectorAll('.tour-open')].map((b) => b.classList.contains('nudge')), seen: localStorage.getItem('sim_tour_seen') })`);
    const before = await p.js(controls);
    const title = await walk(p, 'title');
    const nudge1 = await p.js(`({ n: [...document.querySelectorAll('.tour-open')].map((b) => b.classList.contains('nudge')), seen: localStorage.getItem('sim_tour_seen'), focus: document.activeElement?.dataset?.tour ?? '' })`);
    check('U1 the title screen\'s tour on the static site: 6 steps (Battle, Watch, Sandbox, OpenRouter, Or your own computer, More), counted, Back off on the first, Done on the last, the focus on Next; ended by its last step, the focus back on the "?"', titles(title) === TITLE.join(' | ') && counted(title) && nudge1.focus === 'title', [titles(title), title.map((s) => [s.count, s.next, s.backOff, s.focus])]);
    check('U2 a step per way, each lighting its own part (2026-11-22, CASES 35.4): OpenRouter, the main way (Connect opens openrouter.ai), and "Or your own computer" on the quiet line ("The AI tools on your own computer: Ollama, Claude Code and Codex. One command in a terminal connects this page to them.", CASES 37.6); More names only Controls and About; Battle says every side is chosen there and that the first time you command West against the rules (CASES 39.10)', /^The main way/.test(title[3]?.text) && /Connect opens openrouter\.ai/.test(title[3]?.text) && title[4]?.text === 'The AI tools on your own computer: Ollama, Claude Code and Codex. One command in a terminal connects this page to them.' && title[5]?.text === 'Controls lists the mouse and the keys. About says what this project is.' && /who commands each side: you, the built-in rules or an LLM/.test(title[0]?.text) && /The first time you command the West army/.test(title[0]?.text) && title[3]?.lit === 'conn-openrouter' && title[4]?.lit === 'conn-own', [title[0]?.text, title[3], title[4], title[5]?.text]);
    check(`U3 the numbers in the texts come from the code: ${BATTLE_CONFIG.heroesPerSide} heroes (BATTLE_CONFIG), ${DEFAULT_CONFIG.warriorCount} warriors (DEFAULT_CONFIG)`, title[0]?.text.includes(`${BATTLE_CONFIG.heroesPerSide} heroes`) && title[2]?.text.includes(`${DEFAULT_CONFIG.warriorCount} warriors`), [title[0]?.text, title[2]?.text]);
    check('U4 the "?" buttons nudge until a tour was opened once (class nudge on all three), then none, remembered as sim_tour_seen', nudge0.n.length === 3 && nudge0.n.every(Boolean) && nudge0.seen === null && nudge1.n.every((x: boolean) => !x) && nudge1.seen === '1', [nudge0, nudge1]);
    // Match setup with both sides' LLM not connected (Battle, then LLM on both sides)
    await aiVsAi(p);
    const setupAi = await walk(p, 'setup');
    check(`U5 Match setup's tour with LLM sides not connected: ${SETUP_AI.length} steps (the way, "Not connected yet", AI timing)`, titles(setupAi) === SETUP_AI.join(' | ') && counted(setupAi), titles(setupAi));
    const who = setupAi.find((s) => s.title === 'Who commands the side')?.text ?? '';
    const wins = setupAi.find((s) => s.title === 'What wins')?.text ?? '';
    const mapStep = setupAi.find((s) => s.title === 'Map and armies')?.text ?? '';
    check('U17 "What wins" (2026-11-22, CASES 39.10) is about the objective buttons with the map preview under them and says the map shows it (where each army starts, the points or bases); "Map and armies" says the random map shown is the one played and New map rolls another', /The map shows it: the map you will play, where each army starts \(West gold, East blue\) and the points or bases/.test(wins) && /the one shown is the one you play; New map rolls another/.test(mapStep), [wins, mapStep]);
    check(`U6 "Who commands the side" gives the code's intervals: every ${LLM_INTERVAL_SEC} s (LLM_INTERVAL_SEC), every ${JEV_INTERVAL_SEC} s (JEV_INTERVAL_SEC)`, who.includes(`every ${LLM_INTERVAL_SEC} s`) && who.includes(`every ${JEV_INTERVAL_SEC} s`), who);
    // Keys: → Enter Space next (one step each), ← back, Tab inside the box, Esc closes the tour only
    await p.realClick('#setup-screen .tour-open');
    const keys: Record<string, string> = {};
    for (const k of ['ArrowRight', 'Enter', 'Space', 'ArrowLeft'] as const) {
      await p.key(k);
      keys[k] = await p.js(`document.getElementById('tour-count').textContent`);
    }
    const tabs: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      await p.key('Tab', i % 2 === 1);
      tabs.push(await p.js(`document.getElementById('tour-box').contains(document.activeElement)`));
    }
    const pageKeys = await p.js(`({ screen: document.body.dataset.screen, west: document.querySelector('#cfg-west button.active')?.dataset.val })`);
    await p.key('Escape');
    const esc = await p.js(`({ open: ${open}, screen: document.body.dataset.screen, focus: document.activeElement?.dataset?.tour ?? '' })`);
    check('U7 keys: → Enter and Space each one step on (2, 3, 4), ← one back (3); Space and Enter do nothing on the page', keys.ArrowRight === '2/10' && keys.Enter === '3/10' && keys.Space === '4/10' && keys.ArrowLeft === '3/10' && pageKeys.screen === 'setup' && pageKeys.west === 'llm', [keys, pageKeys]);
    check('U8 Tab and Shift+Tab stay inside the box; Esc closes the tour only (Match setup stays, it does not go back a screen), the focus back on the "?"', tabs.every(Boolean) && !esc.open && esc.screen === 'setup' && esc.focus === 'setup', [tabs, esc]);
    // While open, a click reaches nothing under it: the lit part, and a button beside it
    await p.realClick('#setup-screen .tour-open');
    await settle(p);
    const covered = await p.js(`(() => { const hit = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return document.getElementById('tour').contains(el); }; return [hit('#setup-west'), hit('#setup-back')]; })()`);
    await p.realClick('#setup-back');
    await p.realClick('#cfg-west button[data-val="none"]');
    const afterClicks = await p.js(`({ open: ${open}, screen: document.body.dataset.screen, west: document.querySelector('#cfg-west button.active')?.dataset.val })`);
    check('U9 while the tour is open the mouse reaches nothing under it: clicks on Back and on the lit side\'s "You" change nothing', covered.every(Boolean) && afterClicks.open && afterClicks.screen === 'setup' && afterClicks.west === 'llm', [covered, afterClicks]);
    await p.key('Escape');
    // Back to the title screen; the Sandbox's tour
    await p.realClick('#setup-back');
    await p.realClick('#title-sandbox');
    const sandbox = await walk(p, 'sandbox');
    check('U10 the Sandbox\'s tour: 3 steps (Three modes, The settings, Start)', titles(sandbox) === SANDBOX.join(' | ') && counted(sandbox), titles(sandbox));
    await p.realClick('#sandbox-back');
    // Match setup with You / Rules: no way, model or timing step (LLM sides, then You and Rules)
    await aiVsAi(p);
    await p.realClick('#cfg-west button[data-val="none"]');
    await p.realClick('#cfg-opponent button[data-val="none"]');
    const plain = await walk(p, 'setup');
    check(`U11 Match setup's tour with You and Rules: ${SETUP_PLAIN.length} steps (no way, model or AI timing)`, titles(plain) === SETUP_PLAIN.join(' | ') && counted(plain), titles(plain));
    await p.realClick('#setup-back');
    const after = await p.js(controls);
    const whole = [title, setupAi, sandbox, plain];
    check('U12 whole tours change no setting: before and after each, every control Start reads, the screen, the Sandbox\'s tab and the storage (but sim_tour_seen) the same; the storage as at load', whole.every((t: any) => t.unchanged) && JSON.parse(before).storage === JSON.parse(after).storage, whole.map((t: any) => t.diff ?? 'same'));
    check('U13 the steps\' texts are text (no element inside the title, text or count)', [...title, ...setupAi, ...sandbox, ...plain].every((s) => s.html === 0));
    await aiVsAi(p);
    await p.realClick('#setup-screen .tour-open');
    await settle(p);
    await p.shot('31-tour-setup-1024');
    await p.key('Escape');
    check('E1 no page errors, no alert, no AI or openrouter.ai request', errorsOf(p).length === 0 && p.dialogs.length === 0 && (await aiRequests(p)).length === 0, [errorsOf(p), p.dialogs]);
    await p.close();

    // A page with its own AI server: the title's AI connections step says so; in AI vs AI the AI
    // server is chosen with its model, so "The model" replaces "Not connected yet"
    const d = await newPage({ storage: { sim_tour_seen: '1' } });
    await d.open(url('dev'));
    const dn = await d.js(`[...document.querySelectorAll('.tour-open')].some((b) => b.classList.contains('nudge'))`);
    const dt = await walk(d, 'title');
    check('U15 a page with its own AI server: its AI server card has a step of its own (nothing needs connecting), then OpenRouter; a tour seen before: no nudge', titles(dt) === TITLE_OWN.join(' | ') && /has an AI server of its own, so an LLM side needs nothing connected/.test(dt[3]?.text) && dt[3]?.lit === 'conn-server' && !dn, [titles(dt), dt[3]?.text, dn]);
    await aiVsAi(d);
    const ds = await walk(d, 'setup');
    check('U16 Match setup\'s tour with a way that runs (the AI server, a model chosen): "The model" in place of "Not connected yet", 10 steps', titles(ds) === SETUP_AI.map((t) => (t === 'Not connected yet' ? 'The model' : t)).join(' | ') && counted(ds), titles(ds));
    const winsStep = ds.find((x: any) => x.title === 'What wins');
    check('U18 "What wins" lights the objective field: its buttons, the map preview and the line under them (#objective-field), the light around it', winsStep?.part === 'objective-field' && winsStep?.surrounds === true, winsStep && { part: winsStep.part, rects: winsStep.rects });
    await d.realClick('#setup-back');
    // The light and the box at three sizes
    const sizes: Record<string, boolean> = {};
    const bad: unknown[] = [];
    for (const [w, h] of [[1024, 768], [1440, 900], [560, 720]]) {
      await d.size(w, h);
      const t = await walk(d, 'title');
      await aiVsAi(d);
      const s = await walk(d, 'setup');
      await d.realClick('#setup-back');
      sizes[`${w}x${h}`] = geometry(t) && geometry(s) && t.length === 6 && s.length === 10 && s.some((x) => x.title === 'The model');
      if (!sizes[`${w}x${h}`]) bad.push(...[...t, ...s].filter((x) => !(x.surrounds && x.inside && (!x.room || !x.overlap))).map((x) => ({ size: `${w}x${h}`, title: x.title, surrounds: x.surrounds, inside: x.inside, overlap: x.overlap, room: x.room, rects: x.rects })));
    }
    await d.size(1024, 768);
    check('U14 at 1024x768, 1440x900 and 560x720, every step of the title screen\'s and Match setup\'s tours (dev build, AI vs AI on the AI server): the light surrounds its part, the box is inside the window and, with room for it, never over the light', Object.values(sizes).every(Boolean), [sizes, bad.slice(0, 4)]);

    check('E2 no page errors, no AI request (but the own AI server\'s status, asked once when Match setup opened)', errorsOf(d).length === 0 && ((await aiRequests(d)) as string[]).every((u) => u === `${APP}/api/bridge`) && (await aiRequests(d)).length === 1, [errorsOf(d), await aiRequests(d)]);
    await d.close();
  },

  // Every screen at four sizes: Start and Back (or the main action) in view and reached by the
  // mouse, nothing sideways
  async sizes() {
    for (const mode of ['static', 'dev'] as const) {
      const p = await newPage();
      await p.open(url(mode));
      for (const [w, h] of [[1024, 768], [1440, 900], [1920, 1080], [560, 720]]) {
        await p.size(w, h);
        const at = `${mode} ${w}x${h}`;
        await p.js(`window.scrollTo(0, 0)`);
        // Measured once the screen's entrance is over (menu-fx.css); it must be over within 1 s
        const z1 = await settle(p);
        // The cards (2026-11-22, CASES 33.2): beside the choices from 900 px (their column no taller
        // than the choices'), side by side under them below that, stacked below 640 px
        const lay = await p.js(`(() => { const m = document.querySelector('.title-menu').getBoundingClientRect(); const cs = [...document.querySelectorAll('#connections .conn-card, #conn-own')].filter((c) => !c.hidden).map((c) => c.getBoundingClientRect()); const w = document.getElementById('connections').getBoundingClientRect(); return { menu: [m.left, m.top, m.right, m.bottom].map(Math.round), cards: cs.map((r) => [r.left, r.top, r.right, r.bottom].map(Math.round)), wrap: [w.left, w.top, w.right, w.bottom].map(Math.round), title: (() => { const s = document.getElementById('title-screen'); return s.scrollHeight <= s.clientHeight + 1; })() }; })()`);
        const [c1, c2] = lay.cards;
        const arranged = w >= 900 ? c1[0] >= lay.menu[2] && c2[0] === c1[0] && c2[1] > c1[3] && lay.wrap[1] >= lay.menu[1] - 4 && lay.wrap[3] <= lay.menu[3] + 4 && lay.title : w > 640 ? c1[1] >= lay.menu[3] && c2[1] === c1[1] && c2[0] > c1[2] : c1[1] >= lay.menu[3] && c2[1] > c1[3] && c2[0] === c1[0];
        check(`Z1 ${at} title: Battle reached; both ways reached (OpenRouter's card and the bridge's line or the AI server's card, scrolled to); ${w >= 900 ? 'the cards beside the choices, stacked, their column within the choices\' height, the screen not scrolling' : w > 640 ? 'side by side under the choices' : 'stacked under the choices'}; nothing sideways`, z1 >= 0 && z1 < 1000 && (await p.js(reachable('#title-battle'))) === 'ok' && (await p.js(`(() => { document.getElementById('connections').scrollIntoView({ block: 'nearest' }); return true; })()`)) && (await p.js(reachable('#openrouter-connect, #openrouter-disconnect'))) === 'ok' && (await p.js(reachable(mode === 'dev' ? '#server-status' : '#bridge-own'))) === 'ok' && arranged && (await p.js(SIDEWAYS)).length === 0, [z1, lay, await p.js(reachable('#title-battle')), await p.js(SIDEWAYS)]);
        if (w === 1920 || w === 560) await p.shot(`11-title-${mode}-${w}`);
        await p.js(`document.getElementById('title-screen').scrollTop = 0`);
        await aiVsAi(p);
        await p.click('#cfg-west button[data-val="snap+llm"]');
        const z2 = await settle(p);
        // Scrolled to its top, the body shows its first card's top (centred content taller than its
        // scrolling box would stick out above it, out of reach)
        const top = await p.js(`(() => { const b = document.querySelector('#setup-screen .screen-body'); b.scrollTop = 0; const first = b.firstElementChild.getBoundingClientRect(); const box = b.getBoundingClientRect(); return { first: Math.round(first.top), box: Math.round(box.top), overflow: b.scrollHeight > b.clientHeight }; })()`);
        const s = { settled: z2, top, start: await p.js(reachable('#menu-start')), back: await p.js(reachable('#setup-back')), side: await p.js(SIDEWAYS) };
        check(`Z2 ${at} Match setup (LLM sides, the tallest): Start and Back in view and reached, nothing sideways; scrolled to its top, its first card's top in view`, z2 >= 0 && z2 < 1000 && top.first >= top.box && s.start === 'ok' && s.back === 'ok' && s.side.length === 0, s);
        if (w === 560) await p.shot(`12-setup-${mode}-560`);
        if (w === 1920) await p.shot(`12-setup-${mode}-1920`);
        await p.click('#setup-back');
        await p.click('#title-sandbox');
        await p.click('#tab-custom');
        const z3 = await settle(p);
        const b = { settled: z3, start: await p.js(reachable('#sandbox-start')), back: await p.js(reachable('#sandbox-back')), side: await p.js(SIDEWAYS) };
        check(`Z3 ${at} Sandbox: Start and Back in view and reached, nothing sideways`, z3 >= 0 && z3 < 1000 && b.start === 'ok' && b.back === 'ok' && b.side.length === 0, b);
        await p.click('#sandbox-back');
        if (mode === 'dev') {
          await quickBattle(p);
          await startFromIntro(p);
          await p.key('Escape');
          const z4 = await settle(p);
          const pz = { settled: z4, cont: await p.js(reachable('#pause-continue')), last: await p.js(reachable('#pause-controls')), side: await p.js(SIDEWAYS) };
          check(`Z4 ${at} the pause menu: all of it in view and reached`, z4 >= 0 && z4 < 1000 && pz.cont === 'ok' && pz.last === 'ok' && pz.side.length === 0, pz);
          await p.click('#pause-title-screen');
        }
      }
      await p.close();
    }
  },

  // The keyboard alone through every screen (real key events)
  async keyboard() {
    const p = await newPage();
    await p.open(url('dev'));
    const tabTo = async (id: string, max = 30) => {
      for (let i = 0; i < max; i++) {
        if ((await p.js(focusedId)) === id) return true;
        await p.key('Tab');
      }
      return (await p.js(focusedId)) === id;
    };
    // 2026-11-22 (CASES 39.1, 39.2): Battle, focused at load, opens Match setup (You against the rules)
    check('K1 title: Battle has the focus', await tabTo('title-battle', 0));
    await p.key('Enter');
    check('K2 Enter: Match setup (West You, East Rules), focus on Start', (await p.js(screen)) === 'setup' && (await p.js(focusedId)) === 'menu-start' && (await p.js(active('cfg-west'))) === 'none' && (await p.js(active('cfg-opponent'))) === 'none');
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) { await p.key('Tab'); seen.add(await p.js(focusedId)); }
    const need = ['cfg-west', 'cfg-opponent', 'cfg-objective', 'map-new', 'cfg-map', 'cfg-warriors', 'cfg-warriors-num', 'cfg-terrain', 'cfg-replay', 'setup-back', 'menu-start'];
    check('K3 Tab reaches every control of Match setup (New map too; the map preview is not a stop)', need.every((id) => seen.has(id)) && !seen.has('map-preview'), [...seen]);
    await tabTo('cfg-west');
    await p.js(`document.querySelector('#cfg-west [data-val="llm"]').focus()`);
    await p.key('Enter');
    check('K4 Enter on "LLM": the side gets its LLM box (the AI server preselected here)', (await p.js(active('cfg-west'))) === 'llm' && (await p.js(shown('llm-west'))) && (await p.js(active('cfg-west-way'))) === 'server');
    await p.js(`document.querySelector('#cfg-west-model .dd-button').focus()`);
    await p.key('Enter');
    await p.key('Tab'); // closes the list, the focus moves on
    check('K5 the model list opens with Enter and closes with Tab', !(await p.js(`document.querySelector('#cfg-west-model .dd-list').hidden === false`)));
    await p.js(`document.querySelector('#cfg-west [data-val="none"]').click()`);
    await p.key('Escape');
    check('K6 Esc: the title screen, focus on Battle', (await p.js(screen)) === 'title' && (await p.js(focusedId)) === 'title-battle');
    await tabTo('title-sandbox');
    await p.key('Enter');
    check('K7 Enter on Sandbox: the Sandbox, focus on Start', (await p.js(screen)) === 'sandbox' && (await p.js(focusedId)) === 'sandbox-start');
    await tabTo('tab-custom');
    await p.key('Enter');
    check('K8 Enter on the Custom tab', (await p.js(`document.getElementById('sandbox-screen').dataset.tab`)) === 'custom');
    await tabTo('sandbox-start');
    await p.key('Enter');
    const begun = await startFromIntro(p);
    check('K9 Enter on Start, then Enter on the intro: a classic run (Custom)', begun && (await p.js(screen)) === 'run' && !(await p.js(`window.sim.engine.isBattleMode()`)) && !(await p.js(`window.sim.engine.isPaused()`)));
    await p.key('Escape');
    check('K10 Esc: the pause menu, Continue focused', (await p.js(focusedId)) === 'pause-continue');
    await p.key('Tab');
    await p.key('Tab');
    check('K11 Tab: Restart, New battle', (await p.js(focusedId)) === 'pause-new');
    await p.key('Enter');
    check('K12 Enter on New battle after a Sandbox run: the Sandbox (its settings)', (await p.js(screen)) === 'sandbox' && (await p.js(focusedId)) === 'sandbox-start');
    await p.key('Escape');
    await p.key('Escape');
    check('K13 Esc, Esc: the pause menu, then the run going on', (await p.js(screen)) === 'run' && !(await p.js(`window.sim.engine.isPaused()`)));
    await p.key('Escape');
    await tabTo('pause-title-screen');
    await p.key('Enter');
    await tabTo('title-about');
    await p.key('Enter');
    check('K14 About opens as a dialog with the focus in it', (await p.js(`document.getElementById('about-dialog').open`)) && (await p.js(`document.getElementById('about-dialog').contains(document.activeElement)`)));
    await p.key('Escape');
    check('K15 Esc closes About only (the title screen stays, focus back on About)', !(await p.js(`document.getElementById('about-dialog').open`)) && (await p.js(screen)) === 'title' && (await p.js(focusedId)) === 'title-about');
    // Typing in a field is never a shortcut (textkeys.sh covers every field)
    await p.key('Escape');
    await p.key('Escape');
    const t0 = await p.js(`window.sim.engine.getSpeed()`);
    check('E1 no page errors', errorsOf(p).length === 0 && t0 > 0, errorsOf(p));
    await p.close();
  },

  // CASES 39 (2026-11-22): one Battle entry on the main menu; Match setup's larger Battle card and
  // its map preview, which is the map the run plays (dev build, Math.random seeded and counted)
  async battle() {
    const SIDE_RGB = [[255, 210, 63], [106, 168, 255]];
    const LABEL_RGB = [255, 244, 220];
    const INK_RGB = [19, 27, 27];
    const near = (a: number[], b: number[], tol = 6) => a.length >= 3 && a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);
    // The preview as Match setup holds it and as the page shows it
    const PV = `(() => { const s = window.sim.ui.menu.setup; const pv = s.preview; const c = document.getElementById('map-preview'); return { seed: s.previewSeed(), grid: pv.grid ? JSON.stringify(pv.grid) : null, layout: pv.layout, scale: pv.scale, backing: [c.width, c.height], css: [c.clientWidth, c.clientHeight], canvasShown: !c.hidden && c.getClientRects().length > 0, state: document.getElementById('map-preview-box').dataset.state, label: c.getAttribute('aria-label'), role: c.getAttribute('role'), legend: [...document.querySelectorAll('#map-preview-legend .lg-item')].map((e) => e.textContent), note: document.getElementById('map-preview-note').hidden ? '' : document.getElementById('map-preview-note').textContent, newMap: !document.getElementById('map-new').hidden && document.getElementById('map-new').getClientRects().length > 0, ms: s.previewMs }; })()`;
    // Canvas pixels at given canvas coordinates
    const pixels = (pts: number[][]) => p.js(`(() => { const ctx = document.getElementById('map-preview').getContext('2d'); return ${JSON.stringify(pts)}.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]); })()`);
    // Where the markers' pixels are, from the preview's layout: each hero's square centre (its side's
    // colour), each point's letter (a light pixel of its glyph) and circle edge, each base's tower
    // (a pixel of its glyph in its side's colour)
    const markerPixels = async (pv: any) => {
      const s = pv.scale;
      const c = (t: number) => (t + 0.5) * s;
      const heroes = await pixels(pv.layout.heroes.map((h: any) => [Math.floor(c(h.position.x)), Math.floor(c(h.position.y))]));
      const points = await pixels(pv.layout.points.map((q: any) => [Math.round(c(q.position.x) - 2.5 * s) + 2 * s + 1, Math.round(c(q.position.y) - 3.5 * s) + 3 * s + 1]));
      const bases = await pixels(pv.layout.bases.map((b: any) => [Math.round(c(b.position.x) - 3.5 * s) + s + 1, Math.round(c(b.position.y) - 3 * s) + s + 1]));
      return {
        heroes: pv.layout.heroes.every((h: any, i: number) => near(heroes[i], SIDE_RGB[h.faction])),
        points: points.every((px: number[]) => near(px, LABEL_RGB)),
        bases: pv.layout.bases.every((b: any, i: number) => near(bases[i], SIDE_RGB[b.faction])),
        raw: { heroes, points, bases },
      };
    };
    // The run just set up: its terrain, objective places, heroes (each with the square around its
    // slot the run picks its tile in: the first of HERO_SPOT_RADIUS 3, 5, … holding a tile of the
    // main region) and its soldiers' columns, from the page's own StateManager
    const RUN = `(() => {
      const sm = window.sim.stateManager; const bf = sm.getBattlefield(); const G = bf.grid.length;
      const slots = window.sim.ui.menu.setup.preview.layout?.heroes ?? [];
      const box = (cx, cy) => { for (let r = 3; r <= 40; r += 2) { const x0 = Math.max(1, cx - r), x1 = Math.min(G - 1, cx + r + 1), y0 = Math.max(1, cy - r), y1 = Math.min(G - 1, cy + r + 1); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (sm.isClearTile(x, y) && sm.isInMainRegion(x, y)) return { r, x0, x1, y0, y1 }; } return null; };
      const heroes = sm.getHeroes().map((h) => ({ faction: h.faction, index: h.heroIndex, x: Math.floor(h.position.x), y: Math.floor(h.position.y) }));
      const heroCheck = slots.map((sl, i) => { const n = slots.filter((o) => o.faction === sl.faction).length; const idx = slots.slice(0, i).filter((o) => o.faction === sl.faction).length + 1; const h = heroes.find((x) => x.faction === sl.faction && x.index === idx); const b = box(sl.slot.x, sl.slot.y); return { ok: !!h && !!b && h.x >= b.x0 && h.x < b.x1 && h.y >= b.y0 && h.y < b.y1, r: b?.r, fromMarker: h ? Math.max(Math.abs(h.x - sl.position.x), Math.abs(h.y - sl.position.y)) : -1, n }; });
      const cols = [[Infinity, -Infinity], [Infinity, -Infinity]]; const count = [0, 0];
      for (const u of bf.units) if (u.unitType !== 1) { const x = Math.floor(u.position.x); cols[u.faction][0] = Math.min(cols[u.faction][0], x); cols[u.faction][1] = Math.max(cols[u.faction][1], x); count[u.faction]++; }
      return { grid: JSON.stringify(bf.grid), mode: bf.objective.mode, points: bf.objective.points.map((q) => ({ name: q.name, position: q.position })), bases: bf.objective.bases.map((b) => ({ faction: b.faction, position: b.position })), heroes: heroes.length, heroCheck, cols, count, cfg: { terrainSeed: window.sim.ui.lastConfig.terrainSeed, presetGrid: !!window.sim.ui.lastConfig.presetGrid, terrain: window.sim.ui.lastConfig.terrainDensity, warriors: window.sim.ui.lastConfig.warriorCount }, log: window.sim.ui.matchLog ? window.sim.ui.matchLog.settings() : null };
    })()`;
    // The run against the preview it was started from: the same terrain cell by cell, the objective's
    // places where the preview drew them, each hero in the square around the slot the preview marks,
    // each side's soldiers inside the columns the preview shades
    const matches = (pv: any, run: any) => ({
      terrain: run.grid === pv.grid,
      places: JSON.stringify(run.points) === JSON.stringify(pv.layout.points) && JSON.stringify(run.bases) === JSON.stringify(pv.layout.bases) && run.mode === pv.layout.objective,
      heroes: run.heroes === pv.layout.heroes.length && run.heroCheck.length === pv.layout.heroes.length && run.heroCheck.every((h: any) => h.ok),
      soldiers: pv.layout.areas.every((a: any) => run.count[a.faction] === 0 || (run.cols[a.faction][0] >= a.from && run.cols[a.faction][1] < a.to)),
    });
    const all = (m: Record<string, boolean>) => Object.values(m).every(Boolean);
    const draws = () => p.js(`window.__randCalls`);
    // Start, and the run read while it waits behind the match intro (nothing has moved yet); then
    // the battle started from the intro and paused
    const startAndRead = async (pg: Page) => {
      await pg.realClick('#menu-start');
      await pg.until(INTRO_SHOWN, 8000);
      const r = await pg.js(RUN);
      await startFromIntro(pg);
      await pg.js(`window.sim.engine.pause()`);
      return r;
    };

    const p = await newPage();
    await p.open(url('dev', 'empty', 'app.html', '#seed'));
    await settle(p);
    // 39.1 The main menu
    const menu = await p.js(`({ focus: ${focusedId}, primary: [...document.querySelectorAll('#title-screen .choice.primary')].filter((e) => !e.hidden).map((e) => e.id).join(), choices: [...document.querySelectorAll('.title-menu .choice')].filter((c) => !c.hidden).map((c) => c.querySelector('.choice-title').textContent), line: document.querySelector('#title-battle .choice-desc').textContent.trim().replace(/\\s+/g, ' '), gone: ['title-play', 'title-ai', 'play-desc'].filter((id) => document.getElementById(id)), reach: ${reachable('#title-battle')} })`);
    check('B1 the main menu: Battle, Watch a recorded battle, Sandbox, Experiments; Battle the primary choice with the focus and reached by the mouse; "Choose who commands each side: you, the built-in rules or an LLM."; no Quick battle and no AI vs AI left (#title-play, #title-ai, #play-desc gone)', menu.focus === 'title-battle' && menu.primary === 'title-battle' && JSON.stringify(menu.choices) === '["Battle","Watch a recorded battle","Sandbox","Experiments"]' && menu.line === 'Choose who commands each side: you, the built-in rules or an LLM.' && menu.gone.length === 0 && menu.reach === 'ok', menu);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await settle(p); await p.shot(`39-main-menu-${w}`); }
    await p.size(1024, 768);
    const loadDraws = await draws();

    // 39.2 Battle the first time: You against the rules, Start focused; the random map made (one draw)
    await p.realClick('#title-battle');
    const opened = { draws: (await draws()) - loadDraws, screen: await p.js(screen), focus: await p.js(focusedId), w: await p.js(active('cfg-west')), e: await p.js(active('cfg-opponent')), o: await p.js(active('cfg-objective')), m: await p.js(active('cfg-map')) };
    check('B2 Battle: Match setup with West You and East Rules (Elimination, a random map), the focus on Start; Math.random drawn once (the random map\'s seed)', opened.screen === 'setup' && opened.focus === 'menu-start' && opened.w === 'none' && opened.e === 'none' && opened.o === 'elimination' && opened.m === 'random' && opened.draws === 1, opened);
    let pv = await p.js(PV);
    const seed0 = pv.seed;
    check('B3 the preview of the random map: the map of the seed as TerrainGen makes it (made again here in Node), drawn on a canvas of whole pixels (backing = shown size = 150 × its scale), an image with a description and the legend "West, East"; New map shown', pv.state === 'shown' && pv.canvasShown && pv.grid === JSON.stringify(generateTerrain('normal', seededRandom(seed0))) && pv.backing[0] === 150 * pv.scale && pv.css[0] === pv.backing[0] && pv.css[1] === pv.backing[1] && pv.role === 'img' && pv.label === 'Elimination: the two armies face each other, West on the left, East on the right, on a random map.' && JSON.stringify(pv.legend) === '["West","East"]' && pv.newMap, { ...pv, grid: undefined, layout: undefined });
    let mp = await markerPixels(pv);
    check('B4 Elimination: just the armies: 3 heroes per side drawn in their side\'s colour, each side\'s soldier columns (West 1–40, East 109–148), no point, no base', pv.layout.points.length === 0 && pv.layout.bases.length === 0 && pv.layout.heroes.length === 2 * BATTLE_CONFIG.heroesPerSide && mp.heroes && JSON.stringify(pv.layout.areas.map((a: any) => [a.from, a.to])) === '[[1,41],[109,149]]', [pv.layout, mp.raw]);

    // 39.5 Each objective: what the preview shows, nothing drawn from Math.random
    const objectiveDraws: number[] = [];
    const labels: Record<string, string> = {};
    for (const o of ['control', 'base', 'elimination']) {
      const d0 = await draws();
      await p.click(`#cfg-objective button[data-val="${o}"]`);
      objectiveDraws.push((await draws()) - d0);
      pv = await p.js(PV);
      mp = await markerPixels(pv);
      labels[o] = pv.label;
      if (o === 'control') check('B5 Control: points A and B (each a circle of its capture radius with its letter) between the armies, on the centre line; the legend adds "Points"; the description says so', JSON.stringify(pv.layout.points.map((q: any) => q.name)) === '["A","B"]' && pv.layout.points.every((q: any) => q.position.x > 41 && q.position.x < 109) && pv.layout.points[0].position.y < pv.layout.points[1].position.y && mp.points && mp.heroes && JSON.stringify(pv.legend) === '["West","East","Points"]' && pv.label.startsWith('Control: points A and B between the armies'), [pv.layout.points, mp.raw.points, pv.legend, pv.label]);
      if (o === 'base') check('B6 Base: each side\'s base (a tower in its colour) behind its army (West on the left, East on the right); the legend adds "Bases"', pv.layout.bases.length === 2 && pv.layout.bases[0].faction === 0 && pv.layout.bases[0].position.x < 41 && pv.layout.bases[1].faction === 1 && pv.layout.bases[1].position.x >= 109 && mp.bases && mp.heroes && JSON.stringify(pv.legend) === '["West","East","Bases"]' && pv.label.startsWith("Base: each army's base behind it"), [pv.layout.bases, mp.raw.bases, pv.legend]);
      check(`B7 ${o}: the same map (the objective changes the marks, not the terrain)`, pv.grid === JSON.stringify(generateTerrain('normal', seededRandom(seed0))) && pv.seed === seed0);
    }
    check('B8 changing the objective draws nothing from Math.random', objectiveDraws.every((d) => d === 0), objectiveDraws);

    // 39.6 / 39.7 Terrain and soldiers
    let d0 = await draws();
    await p.click('#cfg-terrain button[data-val="dense"]');
    const dense = await p.js(PV);
    await p.click('#cfg-terrain button[data-val="normal"]');
    const normalAgain = await p.js(PV);
    check('B9 the terrain setting makes the map again from the same seed: Dense is TerrainGen\'s dense map of that seed, Normal its normal one again; no draw', dense.seed === seed0 && dense.grid === JSON.stringify(generateTerrain('dense', seededRandom(seed0))) && dense.grid !== normalAgain.grid && normalAgain.grid === JSON.stringify(generateTerrain('normal', seededRandom(seed0))) && (await draws()) === d0, { seeds: [dense.seed, normalAgain.seed] });
    await p.js(`(() => { const r = document.getElementById('cfg-warriors'); r.value = '240'; r.dispatchEvent(new Event('input')); })()`);
    const soldiers = await p.js(PV);
    check('B10 the soldiers per side do not change how the map is made: the same preview, no draw', soldiers.grid === normalAgain.grid && soldiers.seed === seed0 && (await draws()) === d0);
    // New map: another seed (one draw), another map
    d0 = await draws();
    await p.realClick('#map-new');
    const rolled = await p.js(PV);
    check('B11 New map: one draw, another seed and another map (TerrainGen\'s of the new seed); the focus stays on New map', (await draws()) - d0 === 1 && rolled.seed !== seed0 && rolled.grid !== normalAgain.grid && rolled.grid === JSON.stringify(generateTerrain('normal', seededRandom(rolled.seed))) && (await p.js(focusedId)) === 'map-new', [rolled.seed, seed0]);
    // The time a random map's preview takes (made and drawn), several maps; and a click until the next frame
    const times: number[] = [];
    for (let i = 0; i < 8; i++) { await p.click('#map-new'); times.push(await p.js(`window.sim.ui.menu.setup.previewMs`)); }
    const clickToFrame = await p.js(`(async () => { const t0 = performance.now(); document.querySelector('#cfg-objective button[data-val="control"]').click(); const sync = performance.now() - t0; await new Promise((r) => requestAnimationFrame(() => r(null))); return { sync, frame: performance.now() - t0 }; })()`);
    times.sort((a, b) => a - b);
    info(`a random map's preview (made at ${BATTLE_CONFIG.warriorCount} soldiers' default size 150×150, normal terrain, and drawn): median ${times[4].toFixed(1)} ms, max ${times[7].toFixed(1)} ms; an objective click until the next frame: ${clickToFrame.sync.toFixed(1)} ms in the click, ${clickToFrame.frame.toFixed(1)} ms to the frame`);
    check('B12 a random map\'s preview is made and drawn within the click: every one under 50 ms (median and max in the INFO line), an objective click under 50 ms', times[7] < 50 && clickToFrame.sync < 50, [times, clickToFrame]);

    // Kept choices: Back and Battle again: the same choices and the same map, nothing drawn
    await p.click('#cfg-west button[data-val="llm"]');
    const kept0 = await p.js(PV);
    d0 = await draws();
    await p.key('Escape');
    await p.realClick('#title-battle');
    const kept1 = await p.js(PV);
    check('B13 Back, then Battle again: the choices kept (West LLM, Control, 240 soldiers), the same random map, no draw; the focus on Start', (await p.js(active('cfg-west'))) === 'llm' && (await p.js(active('cfg-objective'))) === 'control' && (await p.js(`document.getElementById('cfg-warriors').value`)) === '240' && kept1.seed === kept0.seed && kept1.grid === kept0.grid && (await draws()) === d0 && (await p.js(focusedId)) === 'menu-start');
    await p.click('#cfg-west button[data-val="none"]');

    // 39.6 What you preview is what you get: Start on the random map (Control)
    const before = await p.js(PV);
    let run = await startAndRead(p);
    const m = matches(before, run);
    check('B14 Start on the random map: the run\'s terrain is the previewed one cell by cell; A and B where the preview drew them; each hero in the small square around the slot the preview marks; each side\'s soldiers in the columns it shades; the run was handed the seed (no preset grid), 240 soldiers', all(m) && run.cfg.terrainSeed === before.seed && !run.cfg.presetGrid && run.cfg.warriors === 240 && run.count[0] === 240 && run.count[1] === 240, [m, run.cfg, run.heroCheck, run.cols]);
    info(`heroes from their preview marks (tiles, Chebyshev): ${run.heroCheck.map((h: any) => h.fromMarker).join(', ')}; the square searched: ${run.heroCheck.map((h: any) => h.r).join(', ')}`);
    check('B15 the match log names the map: random, with its seed (the same seed and terrain make the same map)', run.log?.map === 'random' && run.log?.terrainSeed === before.seed, run.log);
    // Restart (R): the same map again
    await p.js(`window.sim.engine.resume()`);
    await p.key('r');
    await p.js(`window.sim.engine.pause()`);
    const restarted = await p.js(RUN);
    check('B16 Restart (R) plays the same map again (the seed is the run\'s; it used to be a new random map)', restarted.grid === run.grid && restarted.cfg.terrainSeed === before.seed);
    // New battle: the map was played; Match setup rolls another (one draw), the choices kept
    d0 = await draws();
    await p.key('Escape');
    await p.realClick('#pause-new');
    const next = await p.js(PV);
    check('B17 New battle after it: Match setup with the choices kept (Control, 240), a new random map (the last one was played; one draw), drawn as the next Start will play it', (await p.js(active('cfg-objective'))) === 'control' && next.seed !== before.seed && next.grid !== before.grid && (await draws()) - d0 === 1 && next.grid === JSON.stringify(generateTerrain('normal', seededRandom(next.seed))));
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await p.size(w, h); await settle(p); await p.shot(`39-setup-after-a-battle-${w}`); }
    await p.size(1024, 768);
    // New map, then Start: the run plays the new one
    await p.realClick('#map-new');
    const newer = await p.js(PV);
    run = await startAndRead(p);
    check('B18 New map, then Start: the run plays the new map (its terrain cell by cell, its places)', newer.seed !== next.seed && all(matches(newer, run)) && run.cfg.terrainSeed === newer.seed, matches(newer, run));

    // The fixed map, with each objective: the real map; the run's places where it drew them
    await p.key('Escape');
    await p.realClick('#pause-new');
    await p.click('#cfg-map button[data-val="fixed"]');
    const fixedGrid = JSON.stringify(decodeGrid(FIXED_MAP));
    for (const o of ['elimination', 'control', 'base']) {
      await p.click(`#cfg-objective button[data-val="${o}"]`);
      const fp = await p.js(PV);
      run = await startAndRead(p);
      const fm = matches(fp, run);
      check(`B19 the fixed map, ${o}: the preview is the fixed map (no New map), "on the fixed map"; the run's terrain, places and armies where it drew them`, fp.grid === fixedGrid && !fp.newMap && fp.label.endsWith('on the fixed map.') && all(fm) && run.cfg.terrainSeed === undefined && run.cfg.presetGrid, [fm, fp.label, run.cfg]);
      await p.key('Escape');
      await p.realClick('#pause-new');
    }
    // Back to Random after trying the fixed map: the random map made when this Match setup opened (on
    // Random, after the last one was played) is shown again, nothing drawn, and Start plays it
    d0 = await draws();
    await p.click('#cfg-map button[data-val="random"]');
    const back = await p.js(PV);
    const drawn = (await draws()) - d0;
    run = await startAndRead(p);
    check('B28 Random again after the fixed map: the random map this Match setup made when it opened (not the played one) shown again, no draw, and Start plays the one shown', drawn === 0 && back.seed !== newer.seed && back.grid === JSON.stringify(generateTerrain('normal', seededRandom(back.seed))) && all(matches(back, run)) && run.cfg.terrainSeed === back.seed, { drawn, seeds: [back.seed, newer.seed, run.cfg.terrainSeed], made: back.grid === JSON.stringify(generateTerrain('normal', seededRandom(back.seed))), matches: matches(back, run) });
    check('E1 no page errors', errorsOf(p).length === 0, errorsOf(p));
    await p.close();

    // Saved maps: a good one (the real map, played), one that cannot be read (Start's own message,
    // no preview), none at all
    const savedGrid = generateTerrain('light', seededRandom(99));
    const q = await newPage({ storage: { sim_maps: JSON.stringify({ 'a hill': encodeGrid(savedGrid), broken: 'v1;150;damaged' }) } });
    await q.open(url('dev'));
    await q.realClick('#title-battle');
    await q.click('#cfg-map button[data-val="saved"]');
    await q.js(`(() => { const s = document.getElementById('cfg-map-saved'); s.value = 'a hill'; s.dispatchEvent(new Event('change')); })()`);
    await q.click('#cfg-objective button[data-val="base"]');
    const sp = await q.js(PV);
    const srun = await startAndRead(q);
    check('B20 a saved map: the preview is that map ("on the saved map "a hill"", no New map); the run plays it with the bases where the preview drew them', sp.grid === JSON.stringify(savedGrid) && sp.label.endsWith('on the saved map "a hill".') && !sp.newMap && all(matches(sp, srun)), [matches(sp, srun), sp.label]);
    await q.key('Escape');
    await q.realClick('#pause-new');
    await q.js(`(() => { const s = document.getElementById('cfg-map-saved'); s.value = 'broken'; s.dispatchEvent(new Event('change')); })()`);
    const broken = await q.js(PV);
    await q.realClick('#menu-start');
    const brokenMsg = await q.js(`document.getElementById('msg-battle').hidden ? '' : document.getElementById('msg-battle').textContent`);
    check('B21 a saved map that cannot be read: no preview (the canvas hidden), in its place Start\'s own message; Start refuses with that message next to the battle card', broken.state === 'none' && !broken.canvasShown && broken.note === 'The saved map "broken" could not be read. Choose another map.' && brokenMsg === broken.note && broken.layout === null && (await q.js(screen)) === 'setup', [broken.note, brokenMsg]);
    for (const [w, h] of [[1024, 768], [1440, 900]]) { await q.size(w, h); await settle(q); await q.shot(`39-setup-saved-unreadable-${w}`); }
    await q.size(1024, 768);
    check('E2 no page errors (saved maps)', errorsOf(q).length === 0, errorsOf(q));
    await q.close();
    const z = await newPage();
    await z.open(url('dev'));
    await z.realClick('#title-battle');
    await z.click('#cfg-map button[data-val="saved"]');
    const none = await z.js(PV);
    check('B22 Saved with no saved map: no preview, "There is no saved map yet: …" (Start\'s message)', none.state === 'none' && /^There is no saved map yet/.test(none.note), none.note);

    // 39.4 The Battle card's size at four windows: wider than the sides, the preview whole pixels and
    // inside it, Start and Back in view, nothing sideways; beside the other fields with room
    await z.click('#cfg-map button[data-val="random"]');
    const SIZE = `(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const W = r('setup-west'), E = r('setup-east'), B = r('setup-battle'), C = r('map-preview'), O = r('objective-field'), M = document.getElementById('cfg-map').closest('.field').getBoundingClientRect(); const body = document.querySelector('#setup-screen .screen-body').getBoundingClientRect(); const c = document.getElementById('map-preview'); return { west: Math.round(W.width), east: Math.round(E.width), battle: Math.round(B.width), below: B.top >= Math.max(W.bottom, E.bottom) - 1, inside: C.left >= B.left && C.right <= B.right && C.left >= 0 && C.right <= innerWidth, inView: C.top >= body.top - 1 && C.bottom <= body.bottom + 1, beside: M.left >= O.right - 1 && M.top < O.bottom, whole: c.clientWidth === c.width && c.clientWidth === 150 * window.sim.ui.menu.setup.preview.scale, scale: window.sim.ui.menu.setup.preview.scale }; })()`;
    for (const [w, h] of [[1024, 768], [1440, 900], [1920, 1080], [800, 900]]) {
      await z.size(w, h);
      await z.js(`document.querySelector('#setup-screen .screen-body').scrollTop = 0`);
      await settle(z);
      const g = await z.js(SIZE);
      const ok = { start: await z.js(reachable('#menu-start')), back: await z.js(reachable('#setup-back')), side: await z.js(SIDEWAYS) };
      const layoutOk = w >= 900 ? g.battle >= 1.5 * g.west && g.battle >= 1.5 * g.east && !g.below : g.below;
      const besideOk = w >= 1440 || w < 900 ? g.beside : !g.beside;
      check(`B23 ${w}x${h}: the Battle card ${w >= 900 ? 'between the sides and at least 1.5× as wide as each' : 'under the sides'}; the preview inside it at whole pixels (${w >= 1800 ? '3' : '2'} per tile)${w >= 1440 || w < 900 ? ', beside the other fields' : ', above the other fields'}${w >= 900 ? ', in view without scrolling' : ''}; Start and Back in view and reached, nothing sideways`, layoutOk && besideOk && g.inside && (g.inView || w < 900) && g.whole && g.scale === (w >= 1800 ? 3 : 2) && ok.start === 'ok' && ok.back === 'ok' && ok.side.length === 0, [g, ok]);
      for (const o of ['elimination', 'control', 'base']) {
        await z.click(`#cfg-objective button[data-val="${o}"]`);
        await settle(z);
        await z.shot(`39-setup-${o}-${w}`);
      }
      await z.click('#cfg-objective button[data-val="elimination"]');
    }
    await z.size(1024, 768);
    // 39.12 A picture, not a control: never focused; its change in whole steps; none with reduced motion
    const focusable = await z.js(`(() => { const c = document.getElementById('map-preview'); c.focus(); return { tab: c.tabIndex, took: document.activeElement === c, newMap: document.getElementById('map-new').tabIndex }; })()`);
    const anim = await z.js(`(() => { document.querySelector('#cfg-objective button[data-val="control"]').click(); const c = document.getElementById('map-preview'); return c.getAnimations().map((x) => ({ d: x.effect.getComputedTiming().duration, easing: getComputedStyle(c).animationTimingFunction })); })()`);
    check('B24 the preview is never focused (not even by focus()); New map is a button in the Tab order; when what it shows changes it comes in again in whole steps (steps(), under 0.3 s)', focusable.tab < 0 && !focusable.took && focusable.newMap === 0 && anim.length === 1 && anim[0].d > 0 && anim[0].d <= 300 && /steps/.test(anim[0].easing), [focusable, anim]);
    check('E3 no page errors (sizes)', errorsOf(z).length === 0, errorsOf(z));
    await z.close();
    const rm = await newPage({ reducedMotion: true });
    await rm.open(url('dev'));
    await rm.realClick('#title-battle');
    const rmAnim = await rm.js(`(() => { document.querySelector('#cfg-objective button[data-val="base"]').click(); return document.getElementById('map-preview').getAnimations().map((x) => x.effect.getComputedTiming().duration); })()`);
    check('B25 prefers-reduced-motion: the change is not animated (cut to 1 ms, theme.css)', rmAnim.every((d: number) => d <= 1), rmAnim);
    await rm.close();

    // Over the trip to openrouter.ai: the random map shown comes back (its seed kept with the choices)
    const trip = { screen: 'setup', tab: 'tab-default', groups: { 'cfg-objective': 'control', 'cfg-map': 'random' }, fields: {}, ways: { west: false, east: false }, picks: { west: {}, east: {} }, mapSeed: 777 };
    const t = await newPage({ session: { openrouterConnect: JSON.stringify({ verifier: 'v', state: 's', menu: trip }) } });
    await t.open(url('dev', 'empty', 'app.html', '?code=c&state=other'));
    const tp = await t.js(PV);
    check('B26 back from openrouter.ai: Match setup shows the random map it showed before the trip (its seed, 777, kept with the choices)', (await t.js(screen)) === 'setup' && tp.seed === 777 && tp.grid === JSON.stringify(generateTerrain('normal', seededRandom(777))), tp.seed);
    await t.close();
    // Back on Match setup with the fixed map chosen and no random map made yet: Random makes one at
    // once (one draw) and shows it, and Start plays that one
    const tripFixed = { ...trip, groups: { 'cfg-map': 'fixed' }, mapSeed: null };
    const f = await newPage({ session: { openrouterConnect: JSON.stringify({ verifier: 'v', state: 's', menu: tripFixed }) } });
    await f.open(url('dev', 'empty', 'app.html', '?code=c&state=other#seed'));
    const onFixed = await f.js(PV);
    const f0 = await f.js(`window.__randCalls`);
    await f.click('#cfg-map button[data-val="random"]');
    const madeNow = await f.js(PV);
    const fDrawn = (await f.js(`window.__randCalls`)) - f0;
    await f.realClick('#menu-start');
    await f.until(INTRO_SHOWN, 8000);
    const fRun = await f.js(RUN);
    check('B29 Match setup opened on the fixed map with no random map made yet: Random makes one at once (one draw), shows it, and Start plays that one', onFixed.grid === JSON.stringify(decodeGrid(FIXED_MAP)) && fDrawn === 1 && madeNow.state === 'shown' && madeNow.grid === JSON.stringify(generateTerrain('normal', seededRandom(madeNow.seed))) && fRun.grid === madeNow.grid && fRun.cfg.terrainSeed === madeNow.seed, { fDrawn, state: madeNow.state, seed: madeNow.seed, run: fRun.cfg });
    await f.close();

    // Classic mode and the Sandbox: untouched (no preview there, no seed, a new map from Math.random)
    const c = await newPage();
    await c.open(url('dev'));
    await c.realClick('#title-sandbox');
    await c.realClick('#sandbox-start');
    await startFromIntro(c);
    const classic = await c.js(`({ seed: window.sim.ui.lastConfig.terrainSeed, battle: window.sim.engine.isBattleMode(), inSandbox: !!document.querySelector('#sandbox-screen canvas, #sandbox-screen #map-preview') })`);
    check('B27 the Sandbox (Classic): no preview in its screen; the run has no seed (its random map is made at Start from Math.random, as before)', classic.seed === undefined && !classic.battle && !classic.inSandbox, classic);
    await c.close();
  },
};

// ===== Run =====
(async () => {
  const appPort = await listen(appServer);
  APP = `http://127.0.0.1:${appPort}`;
  const profile = mkdtempSync(join(tmpdir(), 'frontend-profile-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--mute-audio', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1024,768', 'about:blank',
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
    appServer.close();
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* in use */ }
    process.exit(code);
  };
  setTimeout(() => { console.log('FAILED (timeout)'); finish(1); }, 600_000);
  ws = new WebSocket(wsUrl);
  await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id !== undefined) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.fail(new Error(JSON.stringify(m.error)));
      else w?.ok(m.result);
    } else for (const fn of handlers.get(m.method) ?? []) fn(m.params, m.sessionId);
  });
  wireFetch();
  info(`Chrome ${(await send('Browser.getVersion')).product}`);
  for (const [name, run] of Object.entries(scenarios)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    scenario = name;
    try {
      await run();
    } catch (err) {
      check('the scenario ran to its end', false, String((err as Error)?.stack ?? err));
    }
  }
  const outside = served.filter((s) => !/^\/(static|dev)\//.test(s) && s !== '/favicon.ico' && s !== '/api/bridge');
  scenario = 'all';
  check('X1 the app server was asked only for the app, its replays and (the dev build) its own AI server\'s status', outside.length === 0, outside);
  console.log(failed === 0 && passed > 0 ? `ALL PASS (${passed})` : `FAILED (${passed} passed, ${failed} failed)`);
  finish(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.log(`FAILED (${String(err)})`);
  process.exit(1);
});
