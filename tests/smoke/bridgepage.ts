// The page's side of the AI bridge (CASES 28.1, 2026-11-22), at the level of the code: Chrome's
// Local Network Access option on requests to a server on this computer (src/ai/AiServer.ts:
// isLoopbackHost, loopbackTarget, withAddressSpace) and nowhere else, the permission's state
// (loopbackPermission: granted, prompt, denied, no API, TypeError, another error; never the old
// name; loopbackPermissionState's "unsupported"), connecting a known bridge at page load
// (connectAtLoad, CASES 35.3), the bridge's address (bridgeOrigin, bridgeAddress, rememberBridge, forgetAiServer,
// aiServerKind, aiHeaders, unreachableHint), the three AI requests (the real LlmController and
// JevController with Jev and Snap) on this site, a tunnel and a bridge, and "Connect to the AI
// bridge" (src/ai/BridgeConnect.ts) against a FAKE fetch: the request made at once in the call, its
// options, every answer (reached, models filtered, not the bridge, HTTP errors, a redirect, not
// JSON, too large, refused by the browser's setting or not reached, a timeout), a second click
// while waiting, Disconnect dropping a late answer. No request leaves the process: fetch is a fake
// that records, and the fake DOM blocks the real one.
// Build: b bridgepage.ts (run-all.sh)
import { readFileSync } from 'node:fs';

const g = globalThis as any;

// ===== Storage as a browser has it, with a tunnel given in an earlier ?ai= link =====
class FakeStorage {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  get length() { return this.map.size; }
}
const storage = new FakeStorage();
storage.setItem('aiServer', JSON.stringify({ base: 'https://tunnel.example.com', key: 'pw-123' }));
Object.defineProperty(g, 'localStorage', { value: storage, configurable: true, writable: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

(async () => {
  const lib = await import('./agents/ui-1012/lib');
  const { check, done, battle, json, jevAnswer, drive } = lib;
  const S = await import('../../src/ai/AiServer');
  const B = await import('../../src/ai/BridgeConnect');
  const { DEFAULT_BRIDGE_PORT } = await import('../../src/ai/Limits');
  const { LlmController } = await import('../../src/ai/LlmController');
  const { JevController } = await import('../../src/ai/JevController');
  const { Faction } = await import('../../src/types/types');
  const REPO = lib.REPO;

  // ===== A. Which addresses are on this computer =====
  const hostsYes = ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '127.255.255.255', '[::1]'];
  const hostsNo = ['128.0.0.1', '0.0.0.0', '10.0.0.1', '192.168.1.10', 'localhost.example.com', 'evil-localhost', 'mylocalhost', '[::2]', '127.0.0.1.example.com', 'example.com', ''];
  check('A1 isLoopbackHost: localhost, 127.0.0.0/8 and [::1] (as the URL parser gives them)', hostsYes.every(S.isLoopbackHost) && !hostsNo.some(S.isLoopbackHost), JSON.stringify(hostsNo.filter(S.isLoopbackHost)));
  const targetsYes = ['http://127.0.0.1:8642/api/llm', 'http://localhost:9000/api/bridge', 'https://127.0.0.1:1/x', 'http://[::1]:7/api/jev', 'http://127.1:5/x'];
  const targetsNo = ['/api/llm', 'api/llm', '', 'https://openrouter.ai/api/v1/chat/completions', 'https://tunnel.example.com/api/llm', 'ws://127.0.0.1:1/', 'file:///api/llm', 'http://192.168.1.2:8642/api/llm', 'not a url'];
  check('A2 loopbackTarget: an absolute http(s) address on this computer; a relative one (this page\'s own), another host, ws: or file: is not', targetsYes.every(S.loopbackTarget) && !targetsNo.some(S.loopbackTarget), JSON.stringify([targetsYes.filter((t) => !S.loopbackTarget(t)), targetsNo.filter(S.loopbackTarget)]));
  g.location = { origin: 'http://127.0.0.1:5000', href: 'http://127.0.0.1:5000/' };
  const sameOrigin = S.loopbackTarget('http://127.0.0.1:5000/api/llm');
  const otherPort = S.loopbackTarget('http://127.0.0.1:5001/api/llm');
  delete g.location;
  check('A3 a page on this computer: its own origin gets no option, another port on this computer does', !sameOrigin && otherPort);
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x' };
  const marked = S.withAddressSpace('http://127.0.0.1:8642/api/llm', init) as any;
  const same = S.withAddressSpace('/api/llm', init);
  const elsewhere = S.withAddressSpace('https://tunnel.example.com/api/llm', init);
  check('A4 withAddressSpace: a copy with targetAddressSpace "loopback" and the same fields for this computer; the very same object, untouched, for any other address', marked !== init && marked.targetAddressSpace === 'loopback' && marked.method === 'POST' && marked.body === 'x' && marked.headers === init.headers && !('targetAddressSpace' in init) && same === init && elsewhere === init && Object.keys(init).join() === 'method,headers,body');

  // ===== B. The permission's state =====
  const asked: string[] = [];
  const setNavigator = (nav: unknown) => Object.defineProperty(g, 'navigator', { value: nav, configurable: true, writable: true });
  const perms = (fn: (name: string) => unknown) => ({ permissions: { query: async ({ name }: { name: string }) => { asked.push(name); return fn(name); } } });
  const cases: Array<[string, unknown, string, string]> = [
    ['no navigator', undefined, 'prompt', ''],
    ['no Permissions API', {}, 'prompt', ''],
    ['no query()', { permissions: {} }, 'prompt', ''],
    ['granted', perms(() => ({ state: 'granted' })), 'granted', 'loopback-network'],
    ['denied', perms(() => ({ state: 'denied' })), 'denied', 'loopback-network'],
    ['prompt', perms(() => ({ state: 'prompt' })), 'prompt', 'loopback-network'],
    ['an unknown state', perms(() => ({ state: 'weird' })), 'prompt', 'loopback-network'],
    ['loopback-network unknown (TypeError), local-network denied', perms((n) => { if (n === 'loopback-network') throw new TypeError('not a valid enum value'); return { state: 'denied' }; }), 'denied', 'loopback-network,local-network'],
    ['loopback-network unknown, local-network granted', perms((n) => { if (n === 'loopback-network') throw new TypeError('x'); return { state: 'granted' }; }), 'granted', 'loopback-network,local-network'],
    ['both names unknown (TypeError)', perms(() => { throw new TypeError('x'); }), 'prompt', 'loopback-network,local-network'],
    ['another error (not a TypeError)', perms(() => { throw new Error('boom'); }), 'prompt', 'loopback-network'],
  ];
  const wrong: string[] = [];
  const allAsked: string[] = [];
  for (const [name, nav, want, names] of cases) {
    asked.length = 0;
    setNavigator(nav);
    const got = await S.loopbackPermission();
    allAsked.push(...asked);
    if (got !== want || asked.join() !== names) wrong.push(`${name}: ${got} [${asked.join()}] (want ${want} [${names}])`);
  }
  check('B1 loopbackPermission: granted / denied / prompt as the browser says; no API, no query(), an unknown state, names it does not know (TypeError) or another error: prompt; loopback-network first, then local-network only after a TypeError', wrong.length === 0, wrong.join('; '));
  check('B2 the old name "local-network-access" is never queried', !allAsked.includes('local-network-access') && allAsked.length > 0, [...new Set(allAsked)].join());
  setNavigator(undefined);

  // ===== C. The bridge's address =====
  const origins: Array<[string, string | null]> = [
    ['http://127.0.0.1:8642', 'http://127.0.0.1:8642'], ['http://127.0.0.1:8642/', 'http://127.0.0.1:8642'], ['http://localhost:9000', 'http://localhost:9000'], ['HTTP://LOCALHOST:9000', 'http://localhost:9000'],
    ['https://127.0.0.1:8642', null], ['http://127.0.0.1', null], ['http://127.0.0.1:80', null], ['http://example.com:8642', null], ['http://127.0.0.1:8642/api', null], ['http://127.0.0.1:8642?x=1', null], ['http://127.0.0.1:8642#x', null],
    ['http://user:pw@127.0.0.1:8642', null], ['http://[::1]:8642', null], ['http://127.0.0.2:8642', null], ['http://127.0.0.1.evil.com:8642', null], ['javascript:alert(1)', null], ['', null], ['127.0.0.1:8642', null],
  ];
  const badOrigins = origins.filter(([v, want]) => S.bridgeOrigin(v) !== want).map(([v, want]) => `${v} → ${S.bridgeOrigin(v)} (want ${want})`);
  check('C1 bridgeOrigin: http on 127.0.0.1 or localhost with a port and nothing after the origin; anything else refused', badOrigins.length === 0, badOrigins.join('; '));
  const bridgeSrc = readFileSync(`${REPO}/server/bridge.ts`, 'utf8');
  const limitsSrc = readFileSync(`${REPO}/src/ai/Limits.ts`, 'utf8');
  check('C2 one default port for both sides: Limits.ts has DEFAULT_BRIDGE_PORT 8642, server/bridge.ts imports it (no second copy of the number)', DEFAULT_BRIDGE_PORT === 8642 && /export const DEFAULT_BRIDGE_PORT = 8642;/.test(limitsSrc) && !/8642/.test(bridgeSrc) && /import \{ DEFAULT_BRIDGE_PORT \} from '\.\.\/src\/ai\/Limits'/.test(bridgeSrc));

  // A tunnel given in an earlier link (storage, before the page loaded)
  check('C3 a tunnel from an earlier ?ai= link: kind "remote", its address; Connect would look at the default bridge address, not the tunnel', S.aiServerKind() === 'remote' && S.aiServerBase() === 'https://tunnel.example.com' && S.bridgeAddress() === `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`);
  const hRemote = S.aiHeaders();
  check('C4 a tunnel: the AI password and ngrok\'s header as before; its hint names the tunnel', hRemote['x-ai-key'] === 'pw-123' && hRemote['ngrok-skip-browser-warning'] === '1' && /npm run dev and the tunnel/.test(S.unreachableHint()), JSON.stringify(hRemote));
  check('C5 rememberBridge refuses an address that is not a bridge\'s: nothing changes', !S.rememberBridge('https://evil.example') && !S.rememberBridge('http://192.168.1.5:8642') && !S.rememberBridge('http://127.0.0.1:8642/api') && S.aiServerKind() === 'remote' && JSON.parse(storage.getItem('aiServer')!).base === 'https://tunnel.example.com');

  // ===== D. The AI requests on a tunnel, this site and a bridge =====
  const seen: Array<{ url: string; init: any }> = [];
  const fakeLlm = async (url: string, init: any) => { seen.push({ url, init }); return json({ text: JSON.stringify({ situation: 's', change: 'c', stance: 'defensive', plan: 'p', orders: [{ hero: 1, command: 'hold', reason: 'r' }] }), model: 'local:qwen3:14b' }); };
  const fakeJev = async (url: string, init: any) => { seen.push({ url, init }); return json(jevAnswer(JSON.parse(init.body))); };
  async function round(label: string) {
    seen.length = 0;
    const { sm, engine } = battle({ friendlyAI: 'jev+llm', enemyAI: 'jev+llm' }, 11);
    const llm = new LlmController(engine, sm, Faction.FRIENDLY, { model: 'local:qwen3:14b', fallbackToRules: false, fetchFn: fakeLlm as any });
    const jev = new JevController(engine, sm, Faction.FRIENDLY, { withCommander: true, fallbackToRules: false, fetchFn: fakeJev as any });
    const snap = new JevController(engine, sm, Faction.ENEMY, { withCommander: false, model: 'snap', fallbackToRules: false, fetchFn: fakeJev as any });
    engine.setControllers([llm, jev, snap]);
    await drive(engine, sm, 1.5);
    engine.setControllers([]);
    const by = (path: string) => seen.find((s) => s.url.endsWith(path));
    return { label, llm: by('/api/llm'), jev: by('/api/jev'), snap: by('/api/snap'), count: seen.length };
  }
  const has = (x: { init: any } | undefined) => !!x && 'targetAddressSpace' in x.init;
  let r = await round('tunnel');
  check('D1 a tunnel: LLM, Jev and Snap go to the tunnel with no targetAddressSpace (and their usual headers)', r.llm?.url === 'https://tunnel.example.com/api/llm' && r.jev?.url === 'https://tunnel.example.com/api/jev' && r.snap?.url === 'https://tunnel.example.com/api/snap' && !has(r.llm) && !has(r.jev) && !has(r.snap) && r.llm.init.headers['x-ai-key'] === 'pw-123', JSON.stringify([r.llm?.url, r.jev?.url, r.snap?.url, r.llm && Object.keys(r.llm.init)]));

  S.forgetAiServer();
  check('C6 forgetAiServer: this site again ("site"), remembered so (storage base "")', S.aiServerKind() === 'site' && S.aiServerBase() === '' && JSON.parse(storage.getItem('aiServer')!).base === '' && S.unreachableHint() === 'Is the dev server running (npm run dev)?');
  r = await round('site');
  check('D2 this site: /api/llm, /api/jev, /api/snap with no targetAddressSpace, exactly the fields as before (method, headers, signal, body)', r.llm?.url === '/api/llm' && r.jev?.url === '/api/jev' && r.snap?.url === '/api/snap' && !has(r.llm) && !has(r.jev) && !has(r.snap) && Object.keys(r.llm!.init).join() === 'method,headers,signal,body' && Object.keys(r.jev!.init).join() === 'method,headers,signal,body', JSON.stringify([r.llm && Object.keys(r.llm.init), r.jev && Object.keys(r.jev.init)]));
  const hSite = S.aiHeaders();
  check('D3 this site: only Content-Type, as before', JSON.stringify(hSite) === '{"Content-Type":"application/json"}', JSON.stringify(hSite));

  const BRIDGE = 'http://127.0.0.1:47291'; // a fake address: nothing is sent there (fetch is a fake)
  check('C7 rememberBridge: the bridge becomes the page\'s AI server ("bridge"), kept in storage as a link would keep it, with no password', S.rememberBridge(`${BRIDGE}/`) && S.aiServerKind() === 'bridge' && S.aiServerBase() === BRIDGE && storage.getItem('aiServer') === JSON.stringify({ base: BRIDGE, key: '' }) && S.bridgeAddress() === BRIDGE);
  const hBridge = S.aiHeaders();
  check('C8 a bridge: no ngrok header (no tunnel), no password; the hint says to start the AI bridge (npm run bridge)', JSON.stringify(hBridge) === '{"Content-Type":"application/json"}' && /AI bridge at http:\/\/127\.0\.0\.1:47291/.test(S.unreachableHint()) && /npm run bridge/.test(S.unreachableHint()), `${JSON.stringify(hBridge)} ${S.unreachableHint()}`);
  r = await round('bridge');
  check('D4 a bridge: controllers made after it was connected ask it (the endpoint is taken per controller, not when the page loaded), LLM, Jev and Snap each with targetAddressSpace "loopback"', r.llm?.url === `${BRIDGE}/api/llm` && r.jev?.url === `${BRIDGE}/api/jev` && r.snap?.url === `${BRIDGE}/api/snap` && r.llm.init.targetAddressSpace === 'loopback' && r.jev.init.targetAddressSpace === 'loopback' && r.snap.init.targetAddressSpace === 'loopback', JSON.stringify([r.llm?.url, r.llm?.init?.targetAddressSpace, r.jev?.init?.targetAddressSpace, r.snap?.init?.targetAddressSpace]));
  check('D5 the request\'s body and headers on a bridge are the ones this site gets (only the option added)', !!r.llm && JSON.parse(r.llm.init.body).model === 'local:qwen3:14b' && r.llm.init.method === 'POST' && JSON.stringify(r.llm.init.headers) === '{"Content-Type":"application/json"}' && r.llm.init.signal instanceof AbortSignal);
  // A caller's own endpoint (tests) is used as given; on this computer it gets the option too
  seen.length = 0;
  {
    const { sm, engine } = battle({ friendlyAI: 'llm', enemyAI: 'none' }, 12);
    const own = new LlmController(engine, sm, Faction.FRIENDLY, { endpoint: 'https://example.org/llm', fetchFn: fakeLlm as any });
    engine.setControllers([own]);
    await drive(engine, sm, 0.5);
    engine.setControllers([]);
  }
  check('D6 a caller\'s own endpoint elsewhere: used as given, no option', seen[0]?.url === 'https://example.org/llm' && !('targetAddressSpace' in seen[0].init));

  // ===== E. "Connect to the AI bridge" against a fake fetch =====
  type Call = { url: string; init: any };
  const calls: Call[] = [];
  let reply: (c: Call) => Promise<Response> = async () => json({});
  const fetchFn = ((url: string, init: any) => { const c = { url, init }; calls.push(c); return reply(c); }) as unknown as typeof fetch;
  const status = (llm: unknown, extra: Record<string, unknown> = {}) => json({ bridge: true, version: '1.0.0', llm, ...extra });
  const changes: string[] = [];
  B.onBridgeChange(() => changes.push(B.bridgeConnection().state));
  setNavigator(perms(() => ({ state: 'prompt' })));

  // Reached
  S.forgetAiServer();
  calls.length = 0;
  reply = async () => status({ claude: false, local: { url: 'http://localhost:11434', models: ['qwen3:14b', 'llama3.3', 'qwen3:14b', '<img src=x onerror=alert(1)>', 42, null, 'bad name', 'hf.co/user/repo:Q4_K_M'] }, openrouter: true });
  let p = B.connectBridge(fetchFn);
  const atOnce = calls.length;
  const stateAtOnce = B.bridgeConnection().state;
  await p;
  const c0 = calls[0];
  check('E1 the request is made at once, inside the call (the click), before anything is awaited; the state says "connecting" meanwhile', atOnce === 1 && stateAtOnce === 'connecting');
  check('E2 GET <default bridge address>/api/bridge with targetAddressSpace "loopback", no custom header (a simple request: no preflight), no credentials, no referrer, a redirect not followed, a timeout', c0?.url === `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}/api/bridge` && c0.init.method === 'GET' && c0.init.targetAddressSpace === 'loopback' && c0.init.headers === undefined && c0.init.credentials === 'omit' && c0.init.referrerPolicy === 'no-referrer' && c0.init.redirect === 'manual' && c0.init.cache === 'no-store' && c0.init.signal instanceof AbortSignal, JSON.stringify(c0?.init));
  let st = B.bridgeConnection();
  check('E3 reached: connected, the bridge is the page\'s AI server and remembered; Claude off, OpenRouter on, the local server\'s origin', st.state === 'connected' && S.aiServerKind() === 'bridge' && S.aiServerBase() === `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}` && st.info?.claude === false && st.info?.openrouter === true && st.info?.localUrl === 'http://localhost:11434' && B.bridgeConnected() === st.info, JSON.stringify(st));
  check('E4 the model list: names a model may have, once each, in order; the rest left out and kept as text for the menu', JSON.stringify(st.info?.models) === JSON.stringify(['qwen3:14b', 'llama3.3', 'hf.co/user/repo:Q4_K_M']) && JSON.stringify(st.info?.rejected) === JSON.stringify(['<img src=x onerror=alert(1)>', '42', 'null', 'bad name']), JSON.stringify(st.info));
  check('E5 storage holds the bridge\'s address only: nothing of its status', storage.getItem('aiServer') === JSON.stringify({ base: `http://127.0.0.1:${DEFAULT_BRIDGE_PORT}`, key: '' }) && storage.length === 1);

  // Field by field
  const longList = Array.from({ length: 260 }, (_, i) => `m${i}`);
  const fields: Array<[string, unknown, (i: any) => boolean]> = [
    ['models not a list: null', { local: { url: 'http://localhost:11434', models: 'qwen3' } }, (i) => i.models === null],
    ['models null', { local: { url: 'http://localhost:11434', models: null } }, (i) => i.models === null],
    ['an empty list', { local: { url: 'http://localhost:11434', models: [] } }, (i) => Array.isArray(i.models) && i.models.length === 0],
    ['at most 200 models', { local: { url: 'http://x:1', models: longList } }, (i) => i.models.length === 200 && i.models[199] === 'm199'],
    ['a long refused name is cut', { local: { url: 'http://x:1', models: ['<' + 'x'.repeat(500)] } }, (i) => i.rejected[0].length === 61 && i.rejected[0].endsWith('…')],
    ['url with a path: null', { local: { url: 'http://localhost:11434/v1', models: [] } }, (i) => i.localUrl === null],
    ['url not http: null', { local: { url: 'javascript:alert(1)', models: [] } }, (i) => i.localUrl === null],
    ['url null', { local: { url: null, models: null } }, (i) => i.localUrl === null],
    ['claude "true" (a string): off', { claude: 'true', openrouter: 1 }, (i) => i.claude === false && i.openrouter === false],
    ['no llm at all', undefined, (i) => i.claude === false && i.openrouter === false && i.models === null && i.localUrl === null],
  ];
  const badFields: string[] = [];
  for (const [name, llm, ok] of fields) {
    reply = async () => status(llm);
    await B.connectBridge(fetchFn);
    const i = B.bridgeConnected();
    if (!i || !ok(i)) badFields.push(`${name}: ${JSON.stringify(i)}`);
  }
  check('E6 each field checked: a list or null, at most 200, long refused names cut, the local server an http(s) origin or null, booleans only when true', badFields.length === 0, badFields.join('; '));

  // Not the bridge
  const notBridge: Array<[string, () => Promise<Response>, RegExp]> = [
    ['bridge: false', async () => json({ bridge: false }), /something else answers there/],
    ['bridge: "true"', async () => json({ bridge: 'true', llm: {} }), /something else answers there/],
    ['HTTP 404', async () => json({ error: 'not found' }, 404), /HTTP 404/],
    ['HTTP 500', async () => json({ error: 'x' }, 500), /HTTP 500/],
    ['a 302', async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }), /redirect/],
    ['an opaque redirect', async () => { const res = new Response(null, { status: 200 }); Object.defineProperty(res, 'type', { value: 'opaqueredirect' }); return res; }, /redirect/],
    ['a page, not JSON', async () => new Response('<html>hi</html>', { status: 200, headers: { 'content-type': 'text/html' } }), /not the AI bridge/],
    ['over 1 MB', async () => new Response(JSON.stringify({ bridge: true, pad: 'x'.repeat(1_100_000) }), { status: 200 }), /too large/],
  ];
  const badNot: string[] = [];
  for (const [name, fn, want] of notBridge) {
    S.forgetAiServer();
    reply = fn;
    await B.connectBridge(fetchFn);
    st = B.bridgeConnection();
    if (st.state !== 'unreachable' || !want.test(st.detail) || st.info !== null || S.aiServerKind() !== 'site') badNot.push(`${name}: ${st.state} "${st.detail}" ${S.aiServerKind()}`);
  }
  check('E7 not the bridge (bridge not true, HTTP errors, a redirect, a page, over 1 MB): "unreachable" with why, nothing remembered', badNot.length === 0, badNot.join('; '));

  // Not reached: refused by the setting, or nothing there
  reply = async () => { throw new TypeError('Failed to fetch'); };
  setNavigator(perms(() => ({ state: 'denied' })));
  await B.connectBridge(fetchFn);
  const denied = B.bridgeConnection();
  setNavigator(perms(() => ({ state: 'prompt' })));
  await B.connectBridge(fetchFn);
  const promptState = B.bridgeConnection();
  setNavigator(perms(() => ({ state: 'granted' })));
  await B.connectBridge(fetchFn);
  const grantedState = B.bridgeConnection();
  setNavigator(undefined);
  await B.connectBridge(fetchFn);
  const noApi = B.bridgeConnection();
  setNavigator(perms(() => { throw new TypeError('x'); }));
  await B.connectBridge(fetchFn);
  const typeErr = B.bridgeConnection();
  check('E8 a failed request: "denied" when the permission is denied; "unreachable" when it is prompt, granted, there is no API or the names are unknown (TypeError)', denied.state === 'denied' && promptState.state === 'unreachable' && grantedState.state === 'unreachable' && noApi.state === 'unreachable' && typeErr.state === 'unreachable' && S.aiServerKind() === 'site', [denied, promptState, grantedState, noApi, typeErr].map((x) => x.state).join());
  reply = async () => { throw new DOMException('signal timed out', 'TimeoutError'); };
  await B.connectBridge(fetchFn);
  check('E9 no answer within the time (the browser\'s question may be open meanwhile): unreachable, "no answer within 30 s"', B.bridgeConnection().state === 'unreachable' && B.bridgeConnection().detail === 'no answer within 30 s' && B.BRIDGE_STATUS_TIMEOUT_MS === 30_000);
  reply = () => { throw new TypeError('sync throw'); };
  await B.connectBridge(fetchFn);
  check('E10 a fetch that throws at once: unreachable, no exception', B.bridgeConnection().state === 'unreachable');

  // A remembered bridge on another port is where Connect looks
  S.rememberBridge('http://localhost:39001');
  calls.length = 0;
  reply = async () => status({ local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } });
  await B.connectBridge(fetchFn);
  check('E11 a bridge the page knows (a link\'s ?ai=, or connected before) is where Connect looks', calls[0]?.url === 'http://localhost:39001/api/bridge' && B.bridgeConnection().state === 'connected' && S.aiServerBase() === 'http://localhost:39001');

  // A second click while waiting; Disconnect while waiting
  let release!: (r: Response) => void;
  reply = () => new Promise<Response>((ok) => { release = ok; });
  calls.length = 0;
  S.forgetAiServer();
  p = B.connectBridge(fetchFn);
  const p2 = B.connectBridge(fetchFn);
  check('E12 a second click while waiting makes no second request', calls.length === 1);
  B.disconnectBridge();
  release(await status({ claude: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } }));
  await p;
  await p2;
  await settle();
  check('E13 Disconnect while waiting: the late answer is dropped (not connected, nothing remembered)', B.bridgeConnection().state === 'not-connected' && B.bridgeConnected() === null && S.aiServerKind() === 'site');
  reply = async () => status({ local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } });
  await B.connectBridge(fetchFn);
  B.disconnectBridge();
  check('E14 Disconnect when connected: forgets the bridge (this site again, remembered so)', B.bridgeConnection().state === 'not-connected' && S.aiServerKind() === 'site' && JSON.parse(storage.getItem('aiServer')!).base === '');
  // A tunnel the page has is not forgotten by the bridge's Disconnect
  storage.setItem('aiServer', JSON.stringify({ base: 'https://tunnel.example.com', key: 'k' }));
  check('E15 the listeners hear every change', changes.length > 20 && changes.includes('connecting') && changes.includes('connected') && changes.includes('denied') && changes.includes('unreachable') && changes.includes('not-connected'));

  // ===== G. The status's new fields (2026-11-22, version 1.1.0: codex, gemini, custom) and the
  // page's own AI server asked for the same status (ServerStatus.ts) =====
  const R = B.readRuns;
  const full = R({ claude: true, codex: { available: true }, gemini: true, openrouter: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] }, custom: [{ id: 'cli:my_tool', label: 'my_tool (this computer)', available: true }, { id: 'cli:gone', label: 'x', available: false }] });
  check('G1 a 1.1.0 status: Claude, Codex, Gemini, OpenRouter on; the commands with their ids, labels from Models.modelLabel (never the server\'s text) and availability', full.claude && full.codex?.available === true && full.codex.reason === '' && full.gemini === true && full.openrouter && JSON.stringify(full.custom) === JSON.stringify([{ id: 'cli:my_tool', label: 'my_tool (this computer)', available: true }, { id: 'cli:gone', label: 'gone (this computer)', available: false }]) && full.rejected.length === 0, JSON.stringify(full));
  const old = R({ claude: false, openrouter: false, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } });
  check('G2 the old shape (a 1.0.0 bridge: no codex, gemini, custom): those are null ("it does not say"), the rest as before', old.codex === null && old.gemini === null && old.custom === null && JSON.stringify(old.models) === '["qwen3:14b"]' && old.localUrl === 'http://localhost:11434' && !old.claude && !old.openrouter, JSON.stringify(old));
  const reason = 'The Codex SDK found no Codex program:\n\tinstall Codex <b>now</b>\u0007 ' + 'z'.repeat(400);
  const off = R({ codex: { available: false, reason }, gemini: false });
  check('G3 Codex not available: its reason kept as text, control characters made spaces, cut at 300 characters; Gemini false is false (not null)', off.codex?.available === false && off.codex.reason.startsWith('The Codex SDK found no Codex program: install Codex <b>now</b>') && !/[\u0000-\u001f]/.test(off.codex.reason) && off.codex.reason.length === 301 && off.codex.reason.endsWith('…') && off.gemini === false, JSON.stringify(off.codex));
  const weird: Array<[string, unknown, (x: any) => boolean]> = [
    ['codex "true" (text): not available, no reason', { codex: 'true' }, (x) => x.codex === null],
    ['codex.available "yes": not available', { codex: { available: 'yes', reason: 7 } }, (x) => x.codex.available === false && x.codex.reason === ''],
    ['codex available with a reason: the reason dropped', { codex: { available: true, reason: 'x' } }, (x) => x.codex.available === true && x.codex.reason === ''],
    ['gemini "true" (text): not said', { gemini: 'true' }, (x) => x.gemini === null],
    ['gemini 1: not said', { gemini: 1 }, (x) => x.gemini === null],
    ['custom not a list: not said', { custom: { id: 'cli:x' } }, (x) => x.custom === null],
    ['custom empty', { custom: [] }, (x) => Array.isArray(x.custom) && x.custom.length === 0],
    ['available only when true', { custom: [{ id: 'cli:a', available: 'true' }] }, (x) => x.custom[0].available === false],
  ];
  const badWeird = weird.filter(([, llm, ok]) => !ok(R(llm))).map(([n, llm]) => `${n}: ${JSON.stringify(R(llm))}`);
  check('G4 each new field checked: Codex an object with available === true (else its reason as text), Gemini a boolean or null, the commands a list or null, available only when true', badWeird.length === 0, badWeird.join('; '));
  const hostile = R({ custom: [
    { id: '<img src=x onerror="globalThis.__xss=1">', label: '<b>x</b>', available: true },
    { id: 'cli:Upper', available: true }, { id: 'cli:1abc', available: true }, { id: 'cli:' + 'a'.repeat(80), available: true },
    { id: 'cli:a b', available: true }, { id: 'local:qwen3', available: true }, { id: 'sonnet', available: true }, { id: 7 }, null, 'cli:plain-string',
    { id: 'cli:ok_one', label: '<script>alert(1)</script>', available: true }, { id: 'cli:ok_one', available: false },
    ...Array.from({ length: 70 }, (_, i) => ({ id: `cli:t${i}`, available: true })),
  ] });
  check('G5 hostile commands: an id with HTML, upper case, a digit first, over 32 characters (and over 60: cut), a space, another kind of model, not text: left out and kept (cut) as text for the menu; a duplicate once; at most 50; the label always modelLabel\'s', !!hostile.custom && hostile.custom.length === 50 && hostile.custom[0].id === 'cli:ok_one' && hostile.custom[0].label === 'ok_one (this computer)' && hostile.custom[0].available === true && hostile.custom.every((c: any) => /^cli:[a-z][a-z0-9_]{0,31}$/.test(c.id) && c.label === `${c.id.slice(4)} (this computer)`) && hostile.rejected.length === 10 && hostile.rejected[0] === '<img src=x onerror="globalThis.__xss=1">' && hostile.rejected.some((x: string) => x.endsWith('…')) && g.__xss === undefined, JSON.stringify([hostile.custom?.length, hostile.custom?.[0], hostile.rejected]));
  check('G6 the rejected models and commands go to one list (the card says "Left out …" for both)', R({ local: { url: 'http://x:1', models: ['ok', 'bad name'] }, custom: [{ id: 'cli:Bad' }] }).rejected.join('|') === 'bad name|cli:Bad');
  // Connect to a 1.1.0 bridge: the new fields reach the menu's info; a 1.0.0 bridge still connects
  S.forgetAiServer();
  reply = async () => status({ claude: true, codex: { available: false, reason: 'no SDK' }, gemini: true, openrouter: false, local: { url: null, models: null }, custom: [{ id: 'cli:my_tool', available: true }] }, { version: '1.1.0' });
  await B.connectBridge(fetchFn);
  let bi = B.bridgeConnected();
  check('G7 a 1.1.0 bridge connects: Claude on (no key needed: the sign-in there), Codex off with its reason, Gemini on, a command', B.bridgeConnection().state === 'connected' && bi?.claude === true && bi.codex?.reason === 'no SDK' && bi.gemini === true && bi.custom?.[0]?.id === 'cli:my_tool', JSON.stringify(bi));
  reply = async () => status({ claude: false, openrouter: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] } });
  await B.connectBridge(fetchFn);
  bi = B.bridgeConnected();
  check('G8 a 1.0.0 bridge still connects (its fields as before, the new ones null)', B.bridgeConnection().state === 'connected' && bi?.openrouter === true && bi.codex === null && bi.gemini === null && bi.custom === null && JSON.stringify(bi.models) === '["qwen3:14b"]', JSON.stringify(bi));
  B.disconnectBridge();

  // ===== H. A page that comes with a bridge's address (2026-11-22, CASES 35.3): connected at load
  // only when the browser asks nothing for it =====
  const stateCases: Array<[string, unknown, string]> = [
    ['no navigator', undefined, 'unsupported'],
    ['no Permissions API', {}, 'unsupported'],
    ['no query()', { permissions: {} }, 'unsupported'],
    ['granted', perms(() => ({ state: 'granted' })), 'granted'],
    ['denied', perms(() => ({ state: 'denied' })), 'denied'],
    ['prompt', perms(() => ({ state: 'prompt' })), 'prompt'],
    ['an unknown state', perms(() => ({ state: 'weird' })), 'prompt'],
    ['both names unknown (TypeError)', perms(() => { throw new TypeError('x'); }), 'unsupported'],
    ['loopback-network unknown, local-network prompt', perms((n) => { if (n === 'loopback-network') throw new TypeError('x'); return { state: 'prompt' }; }), 'prompt'],
    ['another error (not a TypeError)', perms(() => { throw new Error('boom'); }), 'prompt'],
  ];
  const wrongState: string[] = [];
  for (const [name, nav, want] of stateCases) {
    setNavigator(nav);
    const got = await S.loopbackPermissionState();
    if (got !== want) wrongState.push(`${name}: ${got} (want ${want})`);
  }
  check('H1 loopbackPermissionState: "unsupported" when the browser has no such permission at all (no Permissions API, no query(), or both names unknown: a TypeError each); granted / denied / prompt as it says; an unknown state or another error: prompt (no request without a click then)', wrongState.length === 0, wrongState.join('; '));
  const atLoad = async (nav: unknown, base: string | null) => {
    B.disconnectBridge();
    if (base) S.rememberBridge(base);
    else S.forgetAiServer();
    setNavigator(nav);
    calls.length = 0;
    reply = async () => status({ claude: true, openrouter: false, local: { url: null, models: null } }, { version: '1.1.0' });
    await B.connectAtLoad(fetchFn);
    await settle();
    return { state: B.bridgeConnection().state, invited: B.bridgeConnection().invited, calls: calls.map((c) => c.url) };
  };
  const BR = 'http://127.0.0.1:47293';
  const lg = await atLoad(perms(() => ({ state: 'granted' })), BR);
  const lu = await atLoad(perms(() => { throw new TypeError('x'); }), BR);
  const ln = await atLoad(undefined, BR);
  check('H2 a known bridge and the permission granted, or no such permission in the browser (both names unknown, no Permissions API): connected at once, no click (the status call, with the loopback option), not invited', [lg, lu, ln].every((x) => x.state === 'connected' && !x.invited && JSON.stringify(x.calls) === JSON.stringify([`${BR}/api/bridge`])), JSON.stringify([lg, lu, ln]));
  const lp = await atLoad(perms(() => ({ state: 'prompt' })), BR);
  check('H3 ... the permission "prompt": NO request at all; the page invites the one click (invited, still "not-connected")', lp.state === 'not-connected' && lp.invited === true && lp.calls.length === 0, JSON.stringify(lp));
  const ld = await atLoad(perms(() => ({ state: 'denied' })), BR);
  check('H4 ... "denied": no request; "denied" (the card says how to allow it again), not invited', ld.state === 'denied' && !ld.invited && ld.calls.length === 0, JSON.stringify(ld));
  const ls = await atLoad(perms(() => ({ state: 'granted' })), null);
  check('H5 no bridge address (this site): nothing at load, even with the permission granted', ls.state === 'not-connected' && !ls.invited && ls.calls.length === 0, JSON.stringify(ls));
  // The user acts while the permission is read: the click's connect wins, nothing doubled
  B.disconnectBridge();
  S.rememberBridge(BR);
  let releasePerm: (v: unknown) => void = () => {};
  setNavigator({ permissions: { query: () => new Promise((r) => (releasePerm = r)) } });
  calls.length = 0;
  const loading = B.connectAtLoad(fetchFn);
  await B.connectBridge(fetchFn);
  releasePerm({ state: 'granted' });
  await loading;
  await settle();
  check('H6 a click while the permission is read: one request (the click\'s), the load-time check then does nothing', calls.length === 1 && B.bridgeConnection().state === 'connected', JSON.stringify(calls.map((c) => c.url)));
  await atLoad(perms(() => ({ state: 'prompt' })), BR);
  await B.connectBridge(fetchFn);
  check('H7 the click after an invitation connects and ends the invitation', B.bridgeConnection().state === 'connected' && B.bridgeConnection().invited === false);
  B.disconnectBridge();
  S.forgetAiServer();
  setNavigator(undefined);

  // The page's own AI server (ServerStatus.ts): asked once, never a bridge, no Local Network Access option
  const SS = await import('../../src/ai/ServerStatus');
  const ssCalls: Call[] = [];
  let ssReply: () => Promise<Response> = async () => json({});
  const ssFetch = ((url: string, init: any) => { ssCalls.push({ url, init }); return ssReply(); }) as unknown as typeof fetch;
  S.rememberBridge('http://127.0.0.1:47292');
  await SS.askServerStatus(ssFetch);
  check('G9 while the page\'s AI server is a bridge, the own-server status is never asked (the bridge only from a click)', ssCalls.length === 0 && SS.serverStatus().state === 'not-asked' && SS.serverRuns() === null);
  S.forgetAiServer(); // this site (npm run dev); a tunnel's request is checked in bridge-chrome.sh
  const states: string[] = [];
  SS.onServerStatusChange(() => states.push(SS.serverStatus().state));
  let releaseSs!: (r: Response) => void;
  ssReply = () => new Promise<Response>((ok) => { releaseSs = ok; });
  const asking = SS.askServerStatus(ssFetch);
  const again = SS.askServerStatus(ssFetch);
  const c1 = ssCalls[0];
  check('G10 this site: one GET /api/bridge (a second ask while the first waits makes none), no Local Network Access option, no Content-Type, no credentials or referrer, a redirect not followed, a timeout', ssCalls.length === 1 && c1.url === '/api/bridge' && c1.init.method === 'GET' && !('targetAddressSpace' in c1.init) && JSON.stringify(c1.init.headers) === '{}' && c1.init.credentials === 'omit' && c1.init.referrerPolicy === 'no-referrer' && c1.init.redirect === 'manual' && c1.init.cache === 'no-store' && c1.init.signal instanceof AbortSignal && SS.serverStatus().state === 'asking' && SS.SERVER_STATUS_TIMEOUT_MS === 10_000, JSON.stringify(c1?.init));
  releaseSs(await json({ bridge: false, version: '1.1.0', llm: { claude: true, codex: { available: false, reason: 'x' }, gemini: true, openrouter: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b', '<b>'] }, custom: [{ id: 'cli:mine', available: true }] } }));
  await asking;
  await again;
  const sr = SS.serverRuns();
  check('G11 the dev server\'s answer (bridge: false) read as the bridge\'s is: Claude, Gemini, OpenRouter, a local model (the bad name left out), the command; "known"; the listeners heard asking and known', SS.serverStatus().state === 'known' && sr?.claude === true && sr.gemini === true && sr.codex?.reason === 'x' && JSON.stringify(sr.models) === '["qwen3:14b"]' && sr.rejected.join() === '<b>' && sr.custom?.[0]?.label === 'mine (this computer)' && states.join() === 'asking,known', JSON.stringify([states, sr]));
  await SS.askServerStatus(ssFetch);
  check('G12 asked once per page load: a later ask makes no request', ssCalls.length === 1);
  check('G13 nothing of the status is kept in storage', !JSON.stringify([...storage.map.entries()]).includes('qwen3') && storage.length === 1, JSON.stringify([...storage.map.entries()]));
  // Its reading of a bad answer, as the bridge's (statusBody): each said, never thrown
  const bodies: Array<[string, Response, RegExp]> = [
    ['a 404 (an older dev server)', await json({ error: 'not found' }, 404), /HTTP 404/],
    ['a redirect', new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } }), /redirect/],
    ['a page', new Response('<html>', { status: 200 }), /not the AI server’s status/],
    ['over 1 MB', new Response('{"llm":{},"pad":"' + 'x'.repeat(1_100_000) + '"}', { status: 200 }), /too large/],
  ];
  const badBodies: string[] = [];
  for (const [name, res, want] of bodies) {
    const got = await B.statusBody(res, 'the AI server’s status');
    if (typeof got !== 'string' || !want.test(got)) badBodies.push(`${name}: ${JSON.stringify(got).slice(0, 80)}`);
  }
  check('G14 a 404, a redirect, a page, over 1 MB: the reason, not a status (Match setup then offers what the AI server always could)', badBodies.length === 0, badBodies.join('; '));

  // ===== F. No Math.random anywhere in these files =====
  // 2026-11-22: the menu's connection code moved to Connections.ts and MatchSetup.ts; the attract
  // battle (Attract.ts) plays a recording and never draws from it (CASES 31: frontend attractcode
  // checks everything it runs)
  const names = ['src/ai/AiServer.ts', 'src/ai/BridgeConnect.ts', 'src/ai/ServerStatus.ts', 'src/ui/MainMenu.ts', 'src/ui/Connections.ts', 'src/ui/MatchSetup.ts', 'src/ui/FrontEnd.ts', 'src/ui/TitleScreen.ts', 'src/ui/Attract.ts'];
  const files = names.map((f) => readFileSync(`${REPO}/${f}`, 'utf8'));
  check(`F1 no Math.random call in ${names.map((n) => n.split('/').pop()).join(', ')} (the simulation draws from it)`, files.every((t) => !/Math\.random\s*\(/.test(t)));
  await sleep(10);
  done();
})().catch((err) => {
  console.log(`FAILED (${err?.stack ?? err})`);
  process.exit(1);
});
