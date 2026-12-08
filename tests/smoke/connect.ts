// "Connect with OpenRouter" (2026-11-21, CASES 25.x): a visitor of the static site connects their
// own OpenRouter account (OAuth PKCE) and the browser asks OpenRouter's chat API directly for an
// `openrouter:<id>` model. PKCE values, leaving for openrouter.ai and coming back (every failure),
// the key kept in memory only and never in storage, logs, exchanges, the match log, the panels, a
// replay or the console, routing (connected: straight to OpenRouter; not connected: /api/llm as
// before), the request, the history sent again, errors and `retryable`, the free-model 429 hint,
// the spend cap, abort, redirects, the menu (the AI connections card, Match setup's ways, Start,
// Disconnect, choices and the screen kept over the trip). OpenRouter is a FAKE fetch here: no request leaves the process (any other address is
// refused and counted). Fake DOM of agents/ui-1012 (index.html).
// Build with bu in run-all.sh.
import { createHash } from 'node:crypto';

const g = globalThis as any;
const KEY = 'sk-or-v1-FAKEKEY-0f1e2d3c4b5a69788796a5b4c3d2e1f0-connect-test';
const ROUTER = 'https://openrouter.ai';
const KEYS_URL = `${ROUTER}/api/v1/auth/keys`;
const CHAT_URL = `${ROUTER}/api/v1/chat/completions`;
const PAGE = 'https://example.github.io/2D-Battle-Simulation/';
const MODEL = 'openrouter:google/gemini-3.8-flash';
const ID = 'google/gemini-3.8-flash';

// ===== Everything the page prints, kept to look for the key =====
const printed: string[] = [];
const realLog = console.log.bind(console);

// ===== Browser objects the code uses =====
class FakeStorage {
  map = new Map<string, string>();
  failSet = false;
  dropSet = false;
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { if (this.failSet) throw new Error('QuotaExceededError'); if (!this.dropSet) this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  get length() { return this.map.size; }
  dump() { return JSON.stringify([...this.map]); }
}
const session = new FakeStorage();
const local = new FakeStorage();
Object.defineProperty(g, 'sessionStorage', { value: session, configurable: true, writable: true });
Object.defineProperty(g, 'localStorage', { value: local, configurable: true, writable: true });
const assigned: string[] = [];
const replaced: string[] = [];
const loc = { href: PAGE, assign(u: string) { assigned.push(u); } };
Object.defineProperty(g, 'location', { value: loc, configurable: true, writable: true });
g.history = { state: null, replaceState(_s: unknown, _t: string, u: string) { replaced.push(u); loc.href = new URL(u, loc.href).href; } };
const alerts: string[] = [];
let confirmAnswer = true;
const confirms: string[] = [];
g.alert = (m: string) => alerts.push(m);
g.confirm = (m: string) => { confirms.push(m); return confirmAnswer; };
g.ResizeObserver = class { observe() {} disconnect() {} };

// ===== The fake OpenRouter (and the fake /api/llm) =====
interface Call { url: string; init: any; headers: Record<string, string>; body: string }
const calls: Call[] = [];
const elsewhere: string[] = [];
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof o === 'string' ? o : JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
let keysReply: (body: any, call: Call) => Response | Promise<Response> = () => json({ key: KEY });
let chatReply: (body: any, call: Call) => Response | Promise<Response> = () => ok(answer(0));
let serverReply: (body: any, call: Call) => Response | Promise<Response> = () => json({ text: answer(0), model: MODEL });
let throwOnFetch: ((url: string) => unknown) | null = null;
// Installed after the fake DOM, which blocks fetch when it loads
const fakeFetch = async (input: any, init: any = {}) => {
  const url = String(input);
  const call: Call = { url, init, headers: Object.fromEntries(new Headers(init.headers ?? {}).entries()), body: typeof init.body === 'string' ? init.body : '' };
  calls.push(call);
  const thrown = throwOnFetch?.(url);
  if (thrown) throw thrown;
  if (url === KEYS_URL) return keysReply(JSON.parse(call.body), call);
  if (url === CHAT_URL) return chatReply(JSON.parse(call.body), call);
  if (url === '/api/llm') return serverReply(JSON.parse(call.body), call);
  elsewhere.push(url);
  throw new TypeError(`blocked in tests: ${url}`);
};
const answer = (i: number) => JSON.stringify({ situation: `s${i}`, change: 'c', stance: 'defensive', plan: `plan ${i}`, orders: [{ hero: 1, command: 'hold', reason: `reason ${i}` }] });
const ok = (content: unknown, extra: Record<string, unknown> = {}, usage: Record<string, unknown> = { prompt_tokens: 5000, completion_tokens: 100, cost: 0.0012, prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 40 } }) =>
  json({ id: 'gen-1', model: 'google/gemini-3.8-flash-0901', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage, ...extra });
// An answer that never comes, until the request is aborted
const hang = (call: Call) => new Promise<Response>((_ok, fail) => call.init.signal?.addEventListener('abort', () => fail(new DOMException('This operation was aborted', 'AbortError'))));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
// Web Crypto's digest finishes on another thread: a moment, then the promises
const wait = async () => { await sleep(20); await settle(); };

(async () => {
  const lib = await import('./agents/ui-1012/lib');
  const { doc, check, done, battle, drive, INDEX_HTML } = lib;
  g.fetch = fakeFetch;
  // <option> elements of the fake DOM, for the saved-map list
  g.Option = function (text = '', value = '') { const o = doc.createElement('option'); o.textContent = text; o.setAttribute('value', value); return o; };
  // Everything printed from here on is kept (the checks' own lines too)
  for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const)
    (console as any)[level] = (...args: unknown[]) => {
      const line = args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
      printed.push(line);
      if (level === 'log') realLog(...args);
    };
  const C = await import('../../src/ai/OpenRouterConnect');
  const { OpenRouterSession, DIRECT_HISTORY_TURNS, DIRECT_MAX_SPEND_USD } = await import('../../src/ai/OpenRouterChat');
  const { LlmController } = await import('../../src/ai/LlmController');
  const { MainMenu } = await import('../../src/ui/MainMenu');
  const { MatchLog } = await import('../../src/ui/MatchLog');
  const { AiPanel } = await import('../../src/ui/AiPanel');
  const { ReplayRecorder } = await import('../../src/replay/ReplayRecorder');
  const { encodeReplay } = await import('../../src/replay/Replay');
  const { Faction } = await import('../../src/types/types');
  const { saveMap } = await import('../../src/state/MapStore');

  const realRandom = Math.random;
  const noRandom = () => { Math.random = () => { throw new Error('Math.random called'); }; };
  const withRandom = () => { Math.random = realRandom; };
  const reset = () => { session.clear(); local.clear(); assigned.length = 0; replaced.length = 0; calls.length = 0; loc.href = PAGE; session.failSet = false; session.dropSet = false; };
  const sha = (v: string) => createHash('sha256').update(v).digest('base64url');
  const params = (u: string) => Object.fromEntries(new URL(u).searchParams);
  // Leaves for openrouter.ai (go recorded) and comes back with `query` built from the auth URL
  async function trip(query: (auth: URL) => string, menu: unknown = { kept: true }) {
    let auth = '';
    const left = await C.startConnect(menu, (u: string) => { auth = u; });
    const back = new URL(PAGE);
    back.search = auth ? query(new URL(auth)) : '';
    loc.href = back.href;
    calls.length = 0;
    replaced.length = 0;
    const r = C.completeConnect();
    return { left, auth, r, urlAtOnce: loc.href, sessionAtOnce: session.dump() };
  }
  async function connectNow() {
    C.disconnectOpenRouter();
    reset();
    keysReply = () => json({ key: KEY });
    await trip((a) => `code=good-code&state=${a.searchParams.get('state')}`);
    await settle();
    if (!C.openRouterConnected()) throw new Error('connectNow did not connect');
    calls.length = 0;
  }

  // ===== P: PKCE values =====
  noRandom();
  const verifiers = Array.from({ length: 300 }, () => C.randomVerifier());
  check('P1 verifier: 43 characters of A-Z a-z 0-9 - _ (RFC 7636: 43-128 unreserved characters), 300 all different', verifiers.every((v) => /^[A-Za-z0-9_-]{43}$/.test(v)) && new Set(verifiers).size === 300, verifiers[0]);
  const challenges = await Promise.all(verifiers.slice(0, 50).map((v) => C.codeChallenge(v)));
  check('P2 challenge = base64url(SHA-256(verifier)), no padding, as Node computes it (50 verifiers)', challenges.every((c, i) => c === sha(verifiers[i]) && /^[A-Za-z0-9_-]{43}$/.test(c)), challenges[0]);
  check('P3 RFC 7636 appendix B: dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk -> E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', (await C.codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')) === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  check('P4 base64url of bytes needing + / and padding', C.base64url(new Uint8Array([251, 255, 191])) === '-_-_' && C.base64url(new Uint8Array([0])) === 'AA' && C.base64url(new Uint8Array([])) === '');
  const au = new URL(C.authUrl('https://x.test/app/', 'CH', 'ST'));
  check('P5 auth URL: https://openrouter.ai/auth with callback_url, code_challenge, S256, state, limit 5, key_label, expiration 1-day, nothing else', au.origin === ROUTER && au.pathname === '/auth' && JSON.stringify(Object.fromEntries(au.searchParams)) === JSON.stringify({ callback_url: 'https://x.test/app/', code_challenge: 'CH', code_challenge_method: 'S256', state: 'ST', limit: '5', key_label: '2D Battle Simulation', expiration: '1-day' }), au.href);
  const cb = (u: string) => C.callbackUrl(u);
  check('P6 callback: this page without query and fragment; https anywhere, http only on localhost / 127.0.0.1 / [::1]; file:, http elsewhere, garbage: none', cb('https://a.github.io/2D-Battle-Simulation/?ai=x&key=y#h') === 'https://a.github.io/2D-Battle-Simulation/' && cb('http://localhost:5173/') === 'http://localhost:5173/' && cb('http://127.0.0.1:4173/index.html') === 'http://127.0.0.1:4173/index.html' && cb('http://[::1]:8080/') === 'http://[::1]:8080/' && cb('http://example.com/') === null && cb('http://192.168.1.5:5173/') === null && cb('file:///Users/x/index.html') === null && cb('not a url') === null && cb('') === null);

  // ===== S: leaving for openrouter.ai =====
  reset();
  let auth = '';
  let left = await C.startConnect({ tab: 'tab-battle' }, (u: string) => { auth = u; });
  const pending = JSON.parse(session.getItem(C.PENDING_KEY) ?? 'null');
  const ap = auth ? params(auth) : {};
  check('S1 Connect: the page goes to openrouter.ai/auth once, the challenge is SHA-256 of the kept verifier, the state is the kept state, the verifier is not in the address', left && auth.startsWith(`${ROUTER}/auth?`) && ap.code_challenge === sha(pending?.verifier) && ap.state === pending?.state && ap.callback_url === PAGE && !auth.includes(pending?.verifier) && pending.verifier !== pending.state, auth);
  check('S2 sessionStorage holds only the verifier, the state and the menu choices; localStorage nothing', JSON.stringify(Object.keys(pending ?? {})) === '["verifier","state","menu"]' && pending.menu.tab === 'tab-battle' && session.length === 1 && local.length === 0, session.dump());
  for (const href of ['http://example.com/app/', 'file:///Users/x/out/app.html', 'http://192.168.1.5:5173/']) {
    reset();
    loc.href = href;
    auth = '';
    left = await C.startConnect({}, (u: string) => { auth = u; });
    check(`S3 a page on ${href.split('/')[0]}//${href.split('/')[2]}: refused with a message (https or localhost), nothing kept, no navigation`, !left && auth === '' && session.length === 0 && C.connection().message.startsWith('Connecting needs this page on https://'), C.connection().message);
  }
  for (const [name, set] of [['throws', () => { session.failSet = true; }], ['keeps nothing', () => { session.dropSet = true; }]] as const) {
    reset();
    set();
    auth = '';
    left = await C.startConnect({}, (u: string) => { auth = u; });
    check(`S4 sessionStorage that ${name}: refused with a message, no navigation`, !left && auth === '' && C.connection().message.startsWith("Connecting needs this tab's session storage"), C.connection().message);
  }
  reset();
  left = await C.startConnect({});
  check('S5 by default the page itself goes there (location.assign)', left && assigned.length === 1 && assigned[0].startsWith(`${ROUTER}/auth?`));

  // ===== C: coming back =====
  reset();
  check('C0 a plain page load: nothing to do, address and history untouched, nothing fetched', C.completeConnect() === null && replaced.length === 0 && calls.length === 0 && C.connection().status === 'not-connected');
  reset();
  let t = await trip((a) => `code=good-code&state=${a.searchParams.get('state')}&ai=keep&x=1`, { tab: 'tab-battle', groups: { 'cfg-west': 'llm' } });
  const kx = calls[0];
  check('C1 back with code and state: at once the code and state leave the address (other parameters stay), one replaceState, the round trip record leaves sessionStorage', t.urlAtOnce === `${PAGE}?ai=keep&x=1` && replaced.length === 1 && !replaced[0].includes('code') && t.sessionAtOnce === '[]' && JSON.stringify(t.r?.menu) === '{"tab":"tab-battle","groups":{"cfg-west":"llm"}}', `${t.urlAtOnce} ${t.sessionAtOnce}`);
  check('C2 the code is traded: one POST to https://openrouter.ai/api/v1/auth/keys with exactly code, code_verifier, S256; no Authorization; no redirect followed, no cookie, no referrer', calls.length === 1 && kx.url === KEYS_URL && kx.init.method === 'POST' && JSON.stringify(Object.keys(JSON.parse(kx.body))) === '["code","code_verifier","code_challenge_method"]' && JSON.parse(kx.body).code === 'good-code' && JSON.parse(kx.body).code_challenge_method === 'S256' && sha(JSON.parse(kx.body).code_verifier) === params(t.auth).code_challenge && JSON.stringify(kx.headers) === '{"content-type":"application/json"}' && kx.init.redirect === 'manual' && kx.init.credentials === 'omit' && kx.init.referrerPolicy === 'no-referrer', kx?.body);
  check('C3 while the code is traded: "connecting"', C.connection().status === 'connecting');
  await settle();
  check('C4 then connected, no message; the key is in no storage', C.openRouterConnected() && C.connection().status === 'connected' && C.connection().message === '' && !session.dump().includes(KEY) && !local.dump().includes(KEY));
  C.disconnectOpenRouter();
  check('C5 Disconnect forgets the key', !C.openRouterConnected() && C.connection().status === 'not-connected');

  const backWith = async (name: string, query: (a: URL) => string, expect: string, opts: { exchange?: boolean; menu?: boolean } = {}) => {
    C.disconnectOpenRouter();
    reset();
    const r = await trip(query);
    await settle();
    const m = C.connection().message;
    const fetched = calls.filter((c) => c.url === KEYS_URL).length;
    check(`${name}: ${expect.slice(0, 70)}…; not connected; ${opts.exchange ? 'traded once' : 'no code traded'}; address cleaned; record removed`, !C.openRouterConnected() && m.includes(expect) && fetched === (opts.exchange ? 1 : 0) && !loc.href.includes('code=') && !loc.href.includes('state=') && session.length === 0 && (opts.menu === false || JSON.stringify(r.r?.menu) === '{"kept":true}'), `${m} | ${loc.href} | fetched ${fetched}`);
  };
  await backWith('C6 state differs', (a) => `code=c&state=${a.searchParams.get('state')}x`, "does not belong to this tab's request (the state differs)");
  await backWith('C7 no state', () => 'code=c', 'the state differs');
  await backWith('C8 cancelled (back without a code)', () => '', 'did not finish (cancelled');
  await backWith('C9 ?error=access_denied', () => 'error=access_denied', 'OpenRouter did not connect (access_denied)');
  keysReply = () => json({ error: { code: 403, message: 'Authorization code expired' } }, 403);
  await backWith('C10 code expired or used (403)', (a) => `code=old&state=${a.searchParams.get('state')}`, 'refused the code (HTTP 403: Authorization code expired): it works once and for 10 minutes', { exchange: true });
  keysReply = () => json({ error: { code: 400, message: 'Invalid code_challenge_method' } }, 400);
  await backWith('C11 other refusal (400)', (a) => `code=c&state=${a.searchParams.get('state')}`, 'could not finish connecting (HTTP 400: Invalid code_challenge_method)', { exchange: true });
  keysReply = () => { throw new TypeError('Failed to fetch'); };
  await backWith('C12 exchange unreachable', (a) => `code=c&state=${a.searchParams.get('state')}`, 'Could not reach OpenRouter to finish connecting (Failed to fetch)', { exchange: true });
  for (const [what, body] of [['no key', {}], ['key not text', { key: 42 }], ['key with a line break', { key: 'sk-or\nx' }], ['empty key', { key: '' }], ['not JSON', 'oops']] as const) {
    keysReply = () => json(body as any);
    await backWith(`C13 answer with ${what}`, (a) => `code=c&state=${a.searchParams.get('state')}`, "OpenRouter's answer had no usable key", { exchange: true });
  }
  keysReply = () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
  await backWith('C14 a redirect (302)', (a) => `code=c&state=${a.searchParams.get('state')}`, 'answered with a redirect, which is not followed', { exchange: true });
  keysReply = () => ({ type: 'opaqueredirect', status: 0, ok: false, body: null, headers: new Headers(), json: async () => null } as any);
  await backWith('C15 a redirect as the browser shows it (opaqueredirect)', (a) => `code=c&state=${a.searchParams.get('state')}`, 'answered with a redirect', { exchange: true });
  keysReply = () => json({ error: { message: 'x'.repeat(5000) } }, 500);
  await backWith('C16 a huge error text', (a) => `code=c&state=${a.searchParams.get('state')}`, `HTTP 500: ${'x'.repeat(300)}…)`, { exchange: true });
  check('C16b capped at 300 characters', !C.connection().message.includes('x'.repeat(301)));
  C.disconnectOpenRouter();
  reset();
  loc.href = `${PAGE}?code=stray&state=s`;
  let r = C.completeConnect();
  await settle();
  check('C17 a code this tab did not ask for (no record): nothing traded, a message, the address cleaned', calls.length === 0 && C.connection().message.includes('this tab did not ask for') && loc.href === PAGE && r?.menu === null, C.connection().message);
  reset();
  session.setItem(C.PENDING_KEY, '{broken');
  loc.href = `${PAGE}?code=c&state=s`;
  r = C.completeConnect();
  check('C18 a damaged record: treated as none, removed', calls.length === 0 && session.length === 0 && C.connection().message.includes('this tab did not ask for'));
  // A second Connect while one is being traded does nothing
  C.disconnectOpenRouter();
  reset();
  let release: (r: Response) => void = () => {};
  keysReply = () => new Promise<Response>((ok2) => { release = ok2; });
  await trip((a) => `code=c&state=${a.searchParams.get('state')}`);
  auth = '';
  const second = await C.startConnect({}, (u: string) => { auth = u; });
  check('C19 Connect while connecting: nothing happens', !second && auth === '' && C.connection().status === 'connecting');
  release(json({ key: KEY }));
  await settle();
  check('C20 never Math.random in the whole connect flow (it throws here)', C.openRouterConnected());
  withRandom();
  keysReply = () => json({ key: KEY });

  // ===== R: routing =====
  const sides: any[] = [];
  const llmFor = (model: any, opts: any = {}, cfg: any = {}) => {
    const b = battle({ friendlyAI: 'llm', enemyAI: 'none', friendlyModel: model, ...cfg });
    // A report every simulated second, so a few reports take a few seconds
    const llm = new LlmController(b.engine, b.sm, Faction.FRIENDLY, { model, intervalSec: 1, ...opts });
    b.engine.setControllers([llm]);
    sides.push({ ...b, llm });
    return { ...b, llm };
  };
  const firstRequest = async (model: any, opts: any = {}) => {
    calls.length = 0;
    const s = llmFor(model, opts);
    await drive(s.engine, s.sm, 0.3);
    await settle();
    s.llm.dispose();
    return { s, urls: calls.map((c) => c.url) };
  };
  C.disconnectOpenRouter();
  serverReply = () => json({ text: answer(0), model: MODEL });
  let fr = await firstRequest(MODEL);
  const srv = calls[0];
  check('R1 not connected: an OpenRouter model goes to /api/llm exactly as before (side, matchId, system, model, prompt), via "server"', JSON.stringify(fr.urls) === '["/api/llm"]' && fr.s.llm.via === 'server' && fr.s.llm.historyTurns === null && JSON.stringify(Object.keys(JSON.parse(srv.body))) === '["side","matchId","system","model","prompt"]' && JSON.parse(srv.body).model === MODEL && !srv.headers.authorization, JSON.stringify(fr.urls));
  // A site without /api/llm (GitHub Pages answers 405): an OpenRouter model's message adds Connect
  for (const [model, tail] of [[MODEL, ', or connect OpenRouter (AI connections, on the title screen).'], ['sonnet', '.']] as const) {
    serverReply = () => new Response('<html>405 Not Allowed</html>', { status: 405 });
    fr = await firstRequest(model);
    check(`R6 not connected, ${model}, no /api/llm (405): the old hint${model === 'sonnet' ? ', word for word' : ' and how to connect OpenRouter'}`, fr.s.llm.failure === `HTTP 405; heroes switched to rule-based control. This site has no LLM endpoint: run npm run dev, or open the demo through the tunnel (?ai=...)${tail}`, fr.s.llm.failure ?? '');
  }
  serverReply = () => json({ text: answer(0), model: MODEL });
  await connectNow();
  chatReply = () => ok(answer(0));
  fr = await firstRequest(MODEL);
  check('R2 connected: straight to https://openrouter.ai/api/v1/chat/completions, nothing to /api/llm, via "browser" with 3 turns', JSON.stringify(fr.urls) === `["${CHAT_URL}"]` && fr.s.llm.via === 'browser' && fr.s.llm.historyTurns === 3 && fr.s.llm.decisions.length === 1 && fr.s.llm.decisions[0].orders.length === 1, JSON.stringify(fr.urls));
  for (const m of ['sonnet', 'haiku', 'local:qwen3:14b']) {
    fr = await firstRequest(m);
    check(`R3 connected, model ${m}: /api/llm as before`, JSON.stringify(fr.urls) === '["/api/llm"]' && fr.s.llm.via === 'server');
  }
  const own: string[] = [];
  fr = await firstRequest(MODEL, { fetchFn: async (u: string) => { own.push(u); return json({ text: answer(0) }); } });
  check("R4 connected, a caller's own fetch (tests): that fetch, not OpenRouter", own.length === 1 && fr.urls.length === 0 && fr.s.llm.via === 'server');

  // ===== Q: the request =====
  calls.length = 0;
  let s = llmFor(MODEL);
  await drive(s.engine, s.sm, 0.3);
  await settle();
  const q = calls[0];
  const qb = JSON.parse(q.body);
  const ex = s.llm.exchanges[0];
  check('Q1 POST with exactly Authorization: Bearer <key> and Content-Type (no HTTP-Referer, X-Title or other header); redirect manual, no cookie, no referrer', q.init.method === 'POST' && JSON.stringify(Object.keys(q.headers).sort()) === '["authorization","content-type"]' && q.headers.authorization === `Bearer ${KEY}` && q.init.redirect === 'manual' && q.init.credentials === 'omit' && q.init.referrerPolicy === 'no-referrer', JSON.stringify(Object.keys(q.headers)));
  check('Q2 body: exactly model (the id), messages, usage; no matchId, no side', JSON.stringify(Object.keys(qb)) === '["model","messages","usage"]' && qb.model === ID && !q.body.includes(s.llm['matchId']) && !('side' in qb));
  check('Q3 messages: the rulebook as the system message, then the report as the exchange records it (character for character what /api/llm gets as prompt)', qb.messages.length === 2 && qb.messages[0].role === 'system' && qb.messages[0].content === s.llm.system && qb.messages[1].role === 'user' && qb.messages[1].content === JSON.stringify(ex.request.prompt));
  check('Q4 the exchange is the same as for /api/llm: request {side, matchId, model, prompt}, answer with text, model, cost, tokens, apiMs, modelIds; no key', JSON.stringify(Object.keys(ex.request)) === '["side","matchId","model","prompt"]' && (ex.response as any).text === answer(0) && (ex.response as any).model === MODEL && !JSON.stringify(ex).includes(KEY));
  const d0 = s.llm.decisions[0];
  check('Q5 recorded: model, cost from usage.cost, input / output / cached / cache-write tokens, API time, the full model id', d0.model === MODEL && d0.usage?.costUsd === 0.0012 && d0.usage?.inputTokens === 5000 && d0.usage?.outputTokens === 100 && d0.usage?.cacheReadTokens === 1000 && d0.usage?.cacheWriteTokens === 40 && typeof d0.usage?.apiMs === 'number' && JSON.stringify(d0.usage?.modelIds) === '["google/gemini-3.8-flash-0901"]', JSON.stringify(d0.usage));
  s.llm.dispose();

  // ===== H: history =====
  calls.length = 0;
  let n = 0;
  chatReply = () => ok(answer(++n));
  s = llmFor(MODEL);
  await drive(s.engine, s.sm, 6.5);
  await settle();
  const bodies = calls.map((c) => JSON.parse(c.body));
  const lens = bodies.map((b) => b.messages.length);
  check(`H1 the rulebook, the last ${DIRECT_HISTORY_TURNS} reports and answers, the new report: 2, 4, 6, 8, 8, 8, 8 messages`, JSON.stringify(lens) === '[2,4,6,8,8,8,8]', JSON.stringify(lens));
  const seventh = bodies[6]?.messages ?? [];
  const reports = bodies.map((b) => b.messages[b.messages.length - 1].content);
  check('H2 the 7th request: reports 4-6 with answers 4-6, in order, then report 7; the rulebook first', seventh[0]?.content === s.llm.system && seventh[1]?.content === reports[3] && seventh[2]?.content === answer(4) && seventh[3]?.content === reports[4] && seventh[4]?.content === answer(5) && seventh[5]?.content === reports[5] && seventh[6]?.content === answer(6) && seventh[7]?.content === reports[6] && seventh.map((m: any) => m.role).join() === 'system,user,assistant,user,assistant,user,assistant,user');
  s.llm.dispose();
  calls.length = 0;
  n = 0;
  chatReply = () => (++n === 2 ? json({ error: { code: 502, message: 'provider down' } }, 502) : ok(answer(n)));
  s = llmFor(MODEL);
  await drive(s.engine, s.sm, 2.5);
  await settle();
  const hl = calls.map((c) => JSON.parse(c.body).messages.length);
  check('H3 a failed report is not kept: 2, 4 (fails), 4 messages', JSON.stringify(hl) === '[2,4,4]' && s.llm.failedRequests === 1, JSON.stringify(hl));
  s.llm.dispose();
  calls.length = 0;
  s = llmFor(MODEL);
  await drive(s.engine, s.sm, 0.3);
  await settle();
  check('H4 a new match starts with the rulebook and its first report only', JSON.parse(calls[0].body).messages.length === 2);
  s.llm.dispose();

  // ===== E: errors and retryable (the session alone, as LlmController calls it) =====
  const sessionAnswer = async (reply: () => Response | Promise<Response>, body: object = { system: 'RULES', prompt: '{"t":0}' }) => {
    chatReply = reply;
    const sess = new OpenRouterSession(ID, MODEL);
    const res = await sess.fetch('x', { method: 'POST', body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const cases: Array<[string, () => Response, number, boolean, string]> = [
    ['400', () => json({ error: { code: 400, message: 'bad request' } }, 400), 400, false, 'OpenRouter: bad request'],
    ['401', () => json({ error: { code: 401, message: 'User not found.' } }, 401), 401, false, 'OpenRouter no longer takes the key (it ended or was deleted): Disconnect, connect again and restart the match. User not found.'],
    ['402', () => json({ error: { code: 402, message: 'Insufficient credits' } }, 402), 402, false, "no OpenRouter credits left for this model (your account, or the key's limit): choose a free model (:free) or add credits. Insufficient credits"],
    ['403', () => json({ error: { code: 403, message: 'flagged' } }, 403), 403, false, 'OpenRouter: flagged'],
    ['404', () => json({ error: { code: 404, message: 'No endpoints found' } }, 404), 404, false, `OpenRouter does not know the model ${ID}. No endpoints found`],
    ['408', () => json({ error: { code: 408, message: 'timeout' } }, 408), 408, true, 'OpenRouter: timeout'],
    ['500', () => json({ error: { code: 500, message: 'Internal Server Error' } }, 500), 500, true, 'OpenRouter: Internal Server Error'],
    ['502', () => json({ error: { code: 502, message: 'provider returned error' } }, 502), 502, true, 'OpenRouter: provider returned error'],
    ['503 plain text', () => new Response('Service Unavailable', { status: 503 }), 503, true, 'OpenRouter: HTTP 503'],
    ['error as a string', () => json({ error: 'quota' }, 400), 400, false, 'OpenRouter: quota'],
  ];
  for (const [name, reply, status, retryable, error] of cases) {
    const a = await sessionAnswer(reply);
    check(`E1 ${name}: status ${status}, retryable ${retryable}, says what to do`, a.status === status && a.body.retryable === retryable && a.body.error === error && JSON.stringify(Object.keys(a.body)) === '["error","retryable"]', JSON.stringify(a));
  }
  let a = await sessionAnswer(() => json({ error: { message: 'y'.repeat(5000) } }, 500));
  check('E2 OpenRouter\'s error text cut to 300 characters', a.body.error === `OpenRouter: ${'y'.repeat(300)}…`, String(a.body.error.length));
  throwOnFetch = (u) => (u === CHAT_URL ? new TypeError(`fetch failed: invalid header value "Bearer ${KEY}"`) : null);
  a = await sessionAnswer(() => ok('x'));
  throwOnFetch = null;
  check('E3 OpenRouter unreachable: 500, retryable, and the key masked out of fetch\'s own text', a.status === 500 && a.body.retryable === true && a.body.error.startsWith('OpenRouter could not be reached: fetch failed: invalid header value "Bearer …"') && !JSON.stringify(a).includes(KEY), a.body.error);
  const twoHundred: Array<[string, () => Response, boolean, string]> = [
    ['not JSON', () => new Response('<html>', { status: 200 }), true, 'OpenRouter: the answer was not JSON.'],
    ['an error at the top', () => json({ error: { code: 502, message: 'Provider disconnected' } }), true, 'OpenRouter: the model failed while answering. Provider disconnected'],
    ['an error on the choice', () => json({ choices: [{ message: { content: 'partial {' }, finish_reason: 'error', error: { code: 500, message: 'stream broke' } }] }), true, 'OpenRouter: the model failed while answering. stream broke'],
    ['finish_reason "error"', () => json({ choices: [{ message: { content: '{"a":1}' }, finish_reason: 'error' }] }), true, 'OpenRouter: the model failed while answering.'],
    ['empty content', () => ok(''), true, 'OpenRouter: the answer was empty (a reasoning model may have used its whole output on thinking, or the model is starting up).'],
    ['only spaces', () => ok('  \n '), true, 'OpenRouter: the answer was empty'],
    ['content null', () => ok(null), true, 'OpenRouter: the answer had no text.'],
    ['no choices', () => json({ usage: {} }), true, 'OpenRouter: the answer had no text.'],
    ['cut off (length)', () => json({ choices: [{ message: { content: '{"situation":"' }, finish_reason: 'length' }] }), true, "OpenRouter: the answer was cut off at the model's output limit."],
    ['over 200 KB', () => ok('{' + 'z'.repeat(200_001)), true, 'OpenRouter: the answer was 200 KB of text, more than the 200 KB an answer may have.'],
  ];
  for (const [name, reply, retryable, error] of twoHundred) {
    a = await sessionAnswer(reply);
    check(`E4 a 200 with ${name}: an error that may pass (${retryable}), never a 200 "no orders"`, a.status === 500 && a.body.retryable === retryable && String(a.body.error).startsWith(error), JSON.stringify(a).slice(0, 200));
  }
  a = await sessionAnswer(() => ok([{ type: 'text', text: '{"stance":' }, { type: 'image', url: 'x' }, { type: 'text', text: '"defensive"}' }]));
  check('E5 content in text parts: joined', a.status === 200 && a.body.text === '{"stance":"defensive"}');
  a = await sessionAnswer(() => ok('{"a":1}', { model: 7 }, {}));
  check('E6 no usage, no model in the answer: costUsd and tokens null, the id as model id', a.status === 200 && a.body.costUsd === null && a.body.inputTokens === null && JSON.stringify(a.body.modelIds) === `["${ID}"]` && a.body.model === MODEL && a.body.turns === 1 && typeof a.body.apiMs === 'number');
  const sentBefore = calls.length;
  a = await sessionAnswer(() => ok('x'), { prompt: 'only a report' });
  check('E7 a request without a rulebook: refused, not sent', a.status === 500 && a.body.retryable === false && calls.length === sentBefore);

  // Through the layer: what stops it, what it counts, what the panel shows
  const layer = async (reply: (body: any, call: Call) => Response | Promise<Response>, seconds: number, opts: any = {}) => {
    calls.length = 0;
    chatReply = reply;
    const x = llmFor(MODEL, opts);
    await drive(x.engine, x.sm, seconds);
    await settle();
    return x;
  };
  s = await layer(() => json({ error: { code: 401, message: 'User not found.' } }, 401), 2);
  const heroes = s.sm.getHeroes().filter((h: any) => h.faction === Faction.FRIENDLY);
  check('E8 a 401 stops the layer at once: "HTTP 401: OpenRouter no longer takes the key…", heroes to the rule layer, no dev-server hint, one request', s.llm.failure?.startsWith('HTTP 401: OpenRouter no longer takes the key (it ended or was deleted): Disconnect, connect again and restart the match.') && s.llm.failure.includes('heroes switched to rule-based control') && !s.llm.failure.includes('npm run dev') && heroes.every((h: any) => h.controller === 'rule') && calls.length === 1, s.llm.failure ?? '');
  s.llm.dispose();
  throwOnFetch = (u) => (u === CHAT_URL ? new TypeError('Failed to fetch') : null);
  s = await layer(() => ok('x'), 3.5);
  throwOnFetch = null;
  check('E9 OpenRouter unreachable three times in a row: counted (2 failed), then stopped "(3 failed requests in a row)"; no dev-server or tunnel hint', s.llm.failedRequests === 3 && s.llm.failure?.startsWith('HTTP 500: OpenRouter could not be reached: Failed to fetch (3 failed requests in a row)') && !/npm run dev|tunnel|dev server/.test(s.llm.failure), s.llm.failure ?? '');
  s.llm.dispose();

  s = await layer(() => json({ error: { code: 404, message: 'No endpoints found' } }, 404), 2);
  check('E10 a 404 from OpenRouter (unknown model) stops the layer with OpenRouter\'s reason only, not the AI server\'s "no LLM endpoint" hint', s.llm.failure?.startsWith(`HTTP 404: OpenRouter does not know the model ${ID}. No endpoints found; heroes switched`) === true && !/LLM endpoint|npm run dev|tunnel/.test(s.llm.failure ?? ''), s.llm.failure ?? '');
  s.llm.dispose();
  s = await layer(() => json({ error: { code: 503, message: 'No available provider' } }, 503), 3.5);
  check('E11 503 three times in a row: stopped with OpenRouter\'s reason, not "Is the dev server running?" or the tunnel\'s hint', s.llm.failure?.startsWith('HTTP 503: OpenRouter: No available provider (3 failed requests in a row)') === true && !/dev server|npm run dev|tunnel|AI server/.test(s.llm.failure ?? ''), s.llm.failure ?? '');
  s.llm.dispose();

  // ===== L: the free-model limit =====
  a = await sessionAnswer(() => json({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day', metadata: { error_type: 'rate_limit_exceeded' } } }, 429));
  check('L1 429: status 429, may pass, the free-model limits first', a.status === 429 && a.body.retryable === true && a.body.error === "OpenRouter's rate limit: free models allow 20 requests/min and 50/day (1,000/day after buying 10 credits); a match asks ~32 times per side. Rate limit exceeded: free-models-per-day", a.body.error);
  s = await layer(() => json({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } }, 429), 0.5);
  const panel = new AiPanel();
  panel.update({ west: { llm: s.llm }, east: {} } as any, s.cfg, 1, s.sm.getHeroes(), s.sm);
  const panelText = doc.getElementById('ai-col-west')!.textContent;
  check('L2 the hint reaches the layer and the AI panel ("last request failed: HTTP 429: OpenRouter\'s rate limit: free models allow …")', s.llm.lastError?.startsWith("HTTP 429: OpenRouter's rate limit: free models allow 20 requests/min and 50/day (1,000/day after buying 10 credits); a match asks ~32 times per side.") && panelText.includes("last request failed: HTTP 429: OpenRouter's rate limit: free models allow 20 requests/min") && !s.llm.failure, s.llm.lastError ?? '');
  s.llm.dispose();
  const resetAt = Date.now() + 5 * 3600_000;
  s = await layer(() => json({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } }, 429, { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(resetAt) }), 2);
  check('L3 429 with the limit used up for hours (X-RateLimit-Remaining 0, Reset in 5 h): not retryable, says until when, stops at once with the hint', s.llm.failure?.startsWith(`HTTP 429: OpenRouter's rate limit until ${new Date(resetAt).toLocaleTimeString()}: free models allow 20 requests/min and 50/day`) && calls.length === 1, s.llm.failure ?? '');
  s.llm.dispose();
  a = await sessionAnswer(() => json({ error: { code: 429, message: 'slow down' } }, 429, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Date.now() + 20_000) }));
  check('L4 429 whose limit comes back within a minute: may pass', a.status === 429 && a.body.retryable === true && !a.body.error.includes('until'));
  a = await sessionAnswer(() => json({ choices: [{ message: { content: '' }, error: { code: 429, message: 'Rate limit exceeded' } }] }));
  check('L5 a 429 inside a 200 answer: the same hint', a.status === 429 && a.body.error.startsWith("OpenRouter's rate limit: free models allow"));

  // ===== M: the spend cap =====
  n = 0;
  s = await layer(() => ok(answer(++n), {}, { prompt_tokens: 1, completion_tokens: 1, cost: 2 }), 4.5);
  check(`M1 answers costing $2 each: after 3 ($6, over $${DIRECT_MAX_SPEND_USD}) the 4th report is refused before anything is sent, not retryable, the layer stops saying why`, calls.length === 3 && s.llm.decisions.length === 3 && s.llm.failure?.startsWith("HTTP 500: this side's OpenRouter answers cost $6.00 this match, the most the browser spends per side and match ($5)."), `${calls.length} ${s.llm.failure}`);
  s.llm.dispose();
  n = 0;
  s = await layer(() => ok(answer(++n), {}, { prompt_tokens: 1 }), 11);
  check('M2 answers that report no cost never reach the cap (10 and more)', calls.length >= 10 && !s.llm.failure, String(calls.length));
  s.llm.dispose();

  // ===== A: abort =====
  let aborted = false;
  s = await layer((_b, call) => { call.init.signal?.addEventListener('abort', () => (aborted = true)); return hang(call); }, 0.3);
  check('A1 a request open: the layer waits', s.llm.isWaiting() && calls.length === 1);
  s.llm.dispose();
  await settle();
  check('A2 dispose (restart, end of the match) aborts the request to OpenRouter; nothing recorded as a failure, no decision', aborted && !s.llm.failure && s.llm.failedRequests === 0 && s.llm.decisions.length === 0 && !s.llm.isWaiting());
  let late: (r: Response) => void = () => {};
  s = await layer(() => new Promise<Response>((ok2) => { late = ok2; }), 0.3);
  s.llm.dispose();
  late(ok(answer(9)));
  await settle();
  check('A3 an answer arriving after dispose is dropped (no order reaches a hero)', s.llm.decisions.length === 0);
  s = await layer((_b, call) => hang(call), 0.3, { timeoutMs: 50 });
  await sleep(120);
  await settle();
  check('A4 no answer within the timeout: aborted and the layer stops as for /api/llm ("no answer within 0.05 s")', s.llm.failure?.startsWith('no answer within 0.05 s') === true, s.llm.failure ?? '');
  s.llm.dispose();

  // ===== D: redirects =====
  s = await layer(() => new Response(null, { status: 307, headers: { location: 'https://evil.example/v1/chat' } }), 2);
  check('D1 a 307 from OpenRouter: not followed (redirect: manual, one request), an error not retryable, stops at once', calls.length === 1 && calls[0].init.redirect === 'manual' && s.llm.failure?.startsWith('HTTP 500: OpenRouter answered with a redirect (HTTP 307), which is not followed.') === true, s.llm.failure ?? '');
  s.llm.dispose();
  a = await sessionAnswer(() => ({ type: 'opaqueredirect', status: 0, ok: false, body: null, headers: new Headers(), json: async () => null } as any));
  check('D2 a redirect as the browser shows it (opaqueredirect, status 0): the same error', a.status === 500 && a.body.retryable === false && a.body.error === 'OpenRouter answered with a redirect, which is not followed.');
  check('D3 no request with the key ever went anywhere but https://openrouter.ai', calls.concat().every((c) => !JSON.stringify(c.headers).includes(KEY) || c.url.startsWith(`${ROUTER}/`)));

  // ===== R5: Disconnect while a match runs =====
  n = 0;
  s = await layer(() => ok(answer(++n)), 0.5);
  C.disconnectOpenRouter();
  calls.length = 0;
  await drive(s.engine, s.sm, 1);
  await settle();
  check('R5 Disconnect during a match: the next report is not sent anywhere, the layer stops saying to connect again', calls.length === 0 && s.llm.failure?.startsWith('HTTP 500: not connected to OpenRouter any more (Disconnect): connect again (AI connections, on the title screen) and restart the match.') === true, s.llm.failure ?? '');
  s.llm.dispose();

  // ===== U: the menu (2026-11-22: the title screen's AI connections card and Match setup) =====
  await connectNow();
  C.disconnectOpenRouter();
  reset();
  let menu: any = new MainMenu();
  const $ = (id: string) => doc.getElementById(id)! as any;
  const choose = (groupId: string, val: string) => {
    const group = doc.getElementById(groupId)!;
    const btn = group.querySelectorAll('button').find((b: any) => b.dataset.val === val)!;
    const ev = new Event('click');
    Object.defineProperty(ev, 'target', { value: btn });
    group.dispatchEvent(ev);
  };
  const active = (groupId: string) => doc.getElementById(groupId)!.querySelectorAll('button').find((b: any) => b.classList.contains('active'))?.dataset.val ?? '';
  // Start's messages are next to the side they concern (msg-west, msg-east); no alert
  const said = (side: string) => ($(`msg-${side}`).hidden ? '' : $(`msg-${side}`).textContent);
  const start = () => { alerts.length = 0; return menu.readStart(); };
  // 2026-11-22 (CASES 33): OpenRouter has a card of its own; the page's inputs are 14 (each side's
  // Codex and Gemini model names added)
  check('U1 index.html: the OpenRouter card: "Connect", Disconnect hidden, "Not connected", no message; no text field for it (the page\'s inputs: 14, each side\'s Codex and Gemini names added)', $('openrouter-connect').textContent.trim() === 'Connect' && $('openrouter-disconnect').hidden && $('openrouter-status').textContent === 'Not connected' && $('openrouter-message').hidden && doc.querySelectorAll('input').length === 14 && $('conn-openrouter').querySelectorAll('input').length === 0 && $('openrouter-connect').closest('section')?.id === 'conn-openrouter');
  choose('cfg-west', 'llm');
  // A static page (no AI server): the ways are OpenRouter and This computer; none can run yet,
  // so none is preselected (2026-11-22: Claude used to be preselected here and Start refused it)
  const offered = (side: string) => doc.getElementById(`cfg-${side}-way`)!.querySelectorAll('button').filter((b: any) => !b.hidden).map((b: any) => b.dataset.val).join();
  check('U2 an LLM side on a page without an AI server: the ways OpenRouter and This computer, none preselected, no model list (so no Claude), "choose where it runs"', offered('west') === 'openrouter,bridge' && active('cfg-west-way') === '' && $('pick-west').hidden && !$('connect-west').hidden && /Choose where the LLM runs/.test($('connect-west-text').textContent));
  choose('cfg-west-way', 'openrouter');
  check('U3 the OpenRouter way, not connected: its Connect… in place of the model list; the card says "Not connected"', !$('connect-west').hidden && $('pick-west').hidden && !$('connect-west-btn').hidden && /not connected/.test($('connect-west-text').textContent) && $('openrouter-status').textContent === 'Not connected');
  let st = start();
  check('U4 Start, OpenRouter side not connected on a site without an AI server: refused, the message next to the side (no alert)', st === null && alerts.length === 0 && said('west') === 'The West LLM runs on your OpenRouter account, which is not connected: press "Connect…" first, or choose another way.', said('west'));
  choose('cfg-west-way', 'bridge');
  $('cfg-west-local-id').value = 'qwen3:14b';
  st = start();
  check('U5 a side on This computer without a connected bridge: refused, saying to start and connect the bridge (2026-11-22; it used to start and fail)', st === null && alerts.length === 0 && said('west').startsWith('The West LLM runs on this computer, and the AI bridge is not connected: start it (npm run bridge)'), said('west'));
  // Choices for the trip: the model picked on each way is kept (set here as the list would)
  choose('cfg-west-way', 'openrouter');
  menu.setup.sides.west.picks.openrouter = 'openrouter:';
  $('cfg-west-router-id').value = 'qwen/qwen3.8-max:free';
  choose('cfg-opponent', 'snap+llm');
  choose('cfg-east-way', 'bridge');
  menu.setup.sides.east.picks.bridge = 'local:';
  $('cfg-east-local-id').value = 'deepseek-r1:14b';
  choose('cfg-objective', 'base');
  choose('cfg-terrain', 'dense');
  choose('cfg-timing', 'paused');
  choose('cfg-replay', 'off');
  choose('cfg-map', 'fixed');
  $('cfg-warriors').value = '123';
  menu.screen = 'setup';
  const before = JSON.stringify(menu.choices());
  confirms.length = 0;
  $('connect-west-btn').click();
  await wait();
  const kept = JSON.parse(session.getItem(C.PENDING_KEY) ?? 'null');
  check('U6 Connect… in Match setup (no run behind: no question): the page goes to openrouter.ai with the choices and the screen kept', assigned.length === 1 && confirms.length === 0 && JSON.stringify(kept?.menu) === before && kept.menu.screen === 'setup', before);
  // The page reloads: index.html again, back with the code
  const state = new URL(assigned[0]).searchParams.get('state');
  doc.load(INDEX_HTML);
  loc.href = `${PAGE}?code=menu-code&state=${state}`;
  calls.length = 0;
  menu = new MainMenu();
  check('U7 back: "Connecting…", Connect disabled, the address and sessionStorage clean; back to Match setup', $('openrouter-status').textContent === 'Connecting…' && $('openrouter-connect').disabled === true && loc.href === PAGE && session.length === 0 && menu.returnScreen === 'setup');
  st = start();
  check('U8 Start while connecting: refused, wait a moment', st === null && said('west') === 'Still connecting with OpenRouter: wait a moment, then press Start again.', said('west'));
  await settle();
  check('U9 the choices are back exactly as before the trip', JSON.stringify(menu.choices()) === before, JSON.stringify(menu.choices()));
  check('U10 connected: the card says so, Disconnect shown, Connect hidden, no message; West shows its model list with the typed id', $('openrouter-status').textContent === 'Connected: your own account, from this browser' && $('openrouter-connect').hidden && !$('openrouter-disconnect').hidden && $('openrouter-message').hidden && !$('pick-west').hidden && !$('cfg-west-router-id').hidden);
  st = start();
  // The West OpenRouter side runs on the connection; the East local side has no bridge here
  check('U11 Start with the choices made before the trip: West (OpenRouter, connected) passes, East (This computer) is refused without a bridge', st === null && said('west') === '' && said('east').startsWith('The East LLM runs on this computer, and the AI bridge is not connected'), said('east'));
  choose('cfg-opponent', 'none');
  st = start();
  check('U12 with East on the rules: Start runs the rest of the choices made before the trip', st?.kind === 'run' && st.cfg.friendlyModel === 'openrouter:qwen/qwen3.8-max:free' && st.cfg.friendlyAI === 'llm' && st.cfg.enemyAI === 'none' && st.cfg.objective === 'base' && st.cfg.terrainDensity === 'dense' && st.cfg.aiTiming === 'paused' && st.cfg.recordReplay === false && st.cfg.warriorCount === 123 && !!st.cfg.presetGrid && alerts.length === 0, JSON.stringify({ ...st?.cfg, presetGrid: !!st?.cfg?.presetGrid }).slice(0, 300));
  choose('cfg-opponent', 'snap+llm');
  $('openrouter-disconnect').click();
  check('U13 Disconnect: the key is forgotten, "Not connected", Connect again; West keeps its way, with Connect… in place', !C.openRouterConnected() && $('openrouter-status').textContent === 'Not connected' && !$('openrouter-connect').hidden && $('openrouter-disconnect').hidden && active('cfg-west-way') === 'openrouter' && !$('connect-west').hidden);
  st = start();
  check('U14 after Disconnect, Start is refused again', st === null && said('west').startsWith('The West LLM runs on your OpenRouter account, which is not connected'));
  // A run behind the menu: asked first
  $('menu-continue').hidden = false;
  confirmAnswer = false;
  assigned.length = 0;
  $('openrouter-connect').click();
  await wait();
  check('U15 a run behind the menu: asked first ("the current run ends"); No: nothing happens', confirms.length === 1 && confirms[0].includes('the current run ends') && assigned.length === 0);
  confirmAnswer = true;
  $('openrouter-connect').click();
  await wait();
  check('U16 Yes: the page goes', assigned.length === 1);
  $('menu-continue').hidden = true;
  // Back after a failure, with damaged choices: the title screen, its card with the message
  for (const [name, choices] of [['no choices', null], ['an unknown screen', { screen: 'evil' }]] as const) {
    C.disconnectOpenRouter();
    session.clear();
    session.setItem(C.PENDING_KEY, JSON.stringify({ verifier: 'v', state: 's', menu: choices }));
    doc.load(INDEX_HTML);
    loc.href = `${PAGE}?code=c&state=other`;
    menu = new MainMenu();
    check(`U17 back with a state mismatch and ${name}: the title screen, whose card shows the message`, menu.returnScreen === 'title' && !$('openrouter-message').hidden && $('openrouter-message').textContent.includes('the state differs'), $('openrouter-message').textContent);
  }
  C.disconnectOpenRouter();
  session.clear();
  session.setItem(C.PENDING_KEY, JSON.stringify({ verifier: 'v', state: 's', menu: { screen: 'setup', tab: 'tab-evil', groups: { 'cfg-west': 'llm', 'cfg-west-way': 'server', 'cfg-east-way': 'bridge', 'cfg-terrain': 'lava', 'cfg-opponent': { x: 1 }, constructor: 'x' }, fields: { 'cfg-west-local-id': 'z'.repeat(201), 'cfg-east-local-id': 'ok-name', 'cfg-evil': 'x' }, ways: { west: true, east: 'yes' }, picks: { west: { openrouter: 'openrouter:not/listed' }, east: { openrouter: 'openrouter:x-ai/grok-4.7', bridge: 7 } } } }));
  doc.load(INDEX_HTML);
  loc.href = `${PAGE}?state=s`;
  menu = new MainMenu();
  const ch = menu.choices();
  check('U18 choices that are not offered are left as they are (an unknown tab or terrain, the AI server way on a page without one, a group value that is not text, an overlong field, an unknown field, a pick that is not text, a way choice that is not true); the rest put back', menu.returnScreen === 'setup' && ch.tab === 'tab-default' && ch.groups['cfg-west'] === 'llm' && ch.groups['cfg-west-way'] === '' && ch.groups['cfg-east-way'] === '' && ch.groups['cfg-terrain'] === 'normal' && ch.groups['cfg-opponent'] === 'none' && ch.fields['cfg-west-local-id'] === '' && ch.fields['cfg-east-local-id'] === 'ok-name' && ch.ways.west === false && ch.ways.east === false && ch.picks.east.openrouter === 'openrouter:x-ai/grok-4.7' && ch.picks.east.bridge === '' && ch.picks.west.openrouter === 'openrouter:not/listed' && $('openrouter-message').textContent.includes('did not finish'), JSON.stringify(ch));
  // A saved map chosen before the trip: chosen again; one deleted meanwhile is not
  const grid = battle().sm.getBattlefield().grid;
  for (const deleted of [false, true]) {
    await connectNow();
    C.disconnectOpenRouter();
    reset();
    saveMap('map-a', grid);
    saveMap('map-b', grid);
    doc.load(INDEX_HTML);
    menu = new MainMenu();
    choose('cfg-map', 'saved');
    $('cfg-map-saved').value = 'map-b';
    menu.screen = 'setup';
    $('openrouter-connect').click();
    await wait();
    if (deleted) {
      local.clear();
      saveMap('map-a', grid);
    }
    doc.load(INDEX_HTML);
    loc.href = `${PAGE}?code=c&state=${new URL(assigned[0]).searchParams.get('state')}`;
    menu = new MainMenu();
    await settle();
    const value = $('cfg-map-saved').value;
    check(deleted ? 'U19 a saved map deleted while away: Saved is chosen again, the missing map is not put in the list\'s place' : 'U19 a saved map chosen before the trip: Saved and that map again, the list shown', menu.setup.map.choice === 'saved' && !$('cfg-map-saved').hidden && (deleted ? value !== 'map-b' : value === 'map-b') && C.openRouterConnected(), `${menu.setup.map.choice} ${value}`);
  }
  C.disconnectOpenRouter();
  local.clear();

  // ===== K: the key is nowhere but the Authorization header =====
  await connectNow();
  n = 0;
  let sent = 0;
  // The 3rd request fails inside fetch with the key in its text; the 4th answer is a 401 echoing it
  throwOnFetch = (u) => (u === CHAT_URL && ++sent === 3 ? new TypeError(`Headers.append: "Bearer ${KEY}" is an invalid header value.`) : null);
  chatReply = () => (++n === 3 ? json({ error: { code: 401, message: `bad key ${KEY} for this account` } }, 401) : ok(answer(n)));
  calls.length = 0;
  s = llmFor(MODEL, {}, { friendlyAI: 'llm', enemyAI: 'llm', enemyModel: MODEL });
  const east = new LlmController(s.engine, s.sm, Faction.ENEMY, { model: MODEL, fallbackToRules: true, intervalSec: 1 });
  s.engine.setControllers([s.llm, east]);
  const recorder = new ReplayRecorder(s.cfg, 'random', s.sm.getBattlefield());
  const aiPanel = new AiPanel();
  const aiSides = { west: { llm: s.llm }, east: { llm: east } } as any;
  g.ai = aiSides;
  await drive(s.engine, s.sm, 4.5, 0.1, () => { recorder.sample(); });
  await settle();
  throwOnFetch = null;
  aiPanel.update(aiSides, s.cfg, s.sm.getBattlefield().elapsedTime, s.sm.getHeroes(), s.sm);
  // Every request log entry opened (twice: an entry is built when its list opens), so the raw
  // requests and answers are drawn too
  for (let pass = 0; pass < 3; pass++) {
    for (const d of doc.querySelectorAll('#side-panel details')) (d as any).open = true;
    aiPanel.update(aiSides, s.cfg, s.sm.getBattlefield().elapsedTime + pass + 1, s.sm.getHeroes(), s.sm);
  }
  recorder.samplePanels();
  recorder.finish({ winner: null, reason: 'time', time: 61, survivors: 0 } as any);
  // The replay file as written, unpacked (reading it back needs the browser's DOMParser)
  const file = await encodeReplay(recorder.replay());
  const replayText = new TextDecoder().decode(await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const log = JSON.stringify(new MatchLog(s.cfg, 'random', aiSides).build(s.sm, null));
  // Every string reachable from window.ai (the running controllers)
  const strings: string[] = [];
  const seen = new Set<unknown>();
  const walk = (o: unknown, depth = 0) => {
    if (typeof o === 'string') { strings.push(o); return; }
    if (!o || typeof o !== 'object' || seen.has(o) || depth > 12) return;
    seen.add(o);
    for (const k of Object.getOwnPropertyNames(o)) { try { walk((o as any)[k], depth + 1); } catch { /* getter */ } }
  };
  walk(g.ai);
  const sentWithKey = calls.filter((c) => JSON.stringify(c).includes(KEY));
  const failures = [s.llm.failure ?? '', east.failure ?? ''];
  const errors = [...s.llm.exchanges, ...east.exchanges].map((x) => x.error ?? '');
  check('K0 the match ran: answers on both sides, fetch\'s error with the key masked, a 401 echoing the key that stopped a side (masked)', s.llm.decisions.length + east.decisions.length >= 4 && failures.some((f) => f.startsWith('HTTP 401: OpenRouter no longer takes the key') && f.includes('bad key … for this account')) && errors.some((e) => e.includes('"Bearer …" is an invalid header value')), JSON.stringify(failures).slice(0, 200));
  check('K1 not in localStorage or sessionStorage', !local.dump().includes(KEY) && !session.dump().includes(KEY) && session.length === 0);
  check('K2 not in the exchanges, decisions, failures or last errors', !JSON.stringify([s.llm.exchanges, east.exchanges, s.llm.decisions, east.decisions, s.llm.failure, east.failure, s.llm.lastError, east.lastError]).includes(KEY));
  check('K3 not in the match log', log.length > 1000 && !log.includes(KEY) && log.includes('"via":"browser"') && log.includes('"historyTurns":3'));
  check('K4 not in the AI panels or the request log, opened (the page\'s HTML)', doc.getElementById('side-panel')!.innerHTML.length > 1000 && !doc.getElementById('side-panel')!.innerHTML.includes(KEY) && !doc.body.innerHTML.includes(KEY));
  check('K5 not in a replay file (the file as written, unpacked; its panels hold the 401 failure)', replayText.includes('OpenRouter no longer takes the key') && !replayText.includes(KEY));
  check('K6 not in any string reachable from window.ai (the controllers, their options and sessions)', strings.length > 100 && !strings.some((x) => x.includes(KEY)));
  check('K7 in the requests only as "Authorization: Bearer <key>" to https://openrouter.ai', sentWithKey.length > 0 && sentWithKey.every((c) => c.url === CHAT_URL && c.headers.authorization === `Bearer ${KEY}` && !c.body.includes(KEY) && !c.url.includes(KEY)));
  s.llm.dispose();
  east.dispose();
  C.disconnectOpenRouter();
  check('K8 nothing printed (console log, warn, error, info, debug) contains the key', printed.length > 50 && !printed.some((p) => p.includes(KEY)), String(printed.length));
  check('Z1 no request went to any other address', elsewhere.length === 0, elsewhere.join(', '));
  done();
  process.exit(0);
})().catch((err) => { realLog('FAILED with an error:', err); process.exit(1); });
