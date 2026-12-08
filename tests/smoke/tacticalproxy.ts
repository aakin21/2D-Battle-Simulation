// The tactical proxy (proxy/ in the repository, a Cloudflare Worker; CASES 38): its fetch handler
// driven in Node with FAKE services (TypeSafe, SubQ) on 127.0.0.1 and a fake Durable Object
// namespace around the real counter class (QuotaCounter, with `cloudflare:workers` aliased to
// tacticalproxy-cf.ts) on a fake storage that yields at every call. A guard on fetch refuses and
// records every request that would leave 127.0.0.1: the real TypeSafe and SubQ are never called.
// Build: esbuild tacticalproxy.ts --bundle --platform=node --format=esm --alias:cloudflare:workers=./tacticalproxy-cf.ts
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import worker, { QuotaCounter } from '../../proxy/src/index';
import {
  allowedOrigins,
  createHandler,
  DEFAULT_ALLOWED_ORIGIN,
  DEFAULT_OPTIONS,
  matchesPerDay,
} from '../../proxy/src/handler';
import { clientKey, counterName, sameSecret } from '../../proxy/src/client';
import {
  DEFAULT_MATCHES_PER_DAY,
  MATCH_MAX_REQUESTS,
  MATCH_WINDOW_MS,
  QuotaBook,
} from '../../proxy/src/quota';
import { JEV_MAX_REQUEST_SIZE, JEV_PROXY_TIMEOUT_MS } from '../../src/ai/Limits';

// --- Output (the Worker's console is captured for the leak check, so the suite writes directly) ---
let failed = 0;
let passed = 0;
const out = (line: string) => process.stdout.write(line + '\n');
function check(name: string, ok: boolean, extra = ''): void {
  if (ok) passed++;
  else failed++;
  out(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? '  (' + extra + ')' : ''}`);
}
const logs: string[] = [];
for (const k of ['log', 'warn', 'error', 'info', 'debug'] as const)
  console[k] = (...a: unknown[]) => void logs.push(a.map(String).join(' '));

// --- The fetch guard: 127.0.0.1 only ---
const realFetch = globalThis.fetch;
const blocked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (new URL(href).hostname !== '127.0.0.1') {
    blocked.push(href);
    throw new TypeError('the test allows requests to 127.0.0.1 only');
  }
  return realFetch(input, init);
}) as typeof fetch;

// --- Secrets of the tests (fake values; the leak check looks for each in every output) ---
const KEYS = {
  ts: 'ts-test-KEY-5d1c9a7f03b2e8c4',
  sq: 'sq-test-KEY-a0f7e3b19c2d4d6e',
  salt: 'salt-test-QX7z2p9LmR4w',
  author: 'author-test-key-Hq83vN2ks0Tb',
};

// --- A fake Durable Object storage: values copied in and out (as structured clone does), and a
// yield at every call, so requests can interleave where a real object could ---
const pause = () => new Promise<void>((ok) => setImmediate(ok));
class FakeStorage {
  data = new Map<string, unknown>();
  alarm: number | null = null;
  writes = 0;
  deletedAll = 0;
  async get<T>(key: string): Promise<T | undefined> {
    await pause();
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async put<T>(key: string, value: T): Promise<void> {
    await pause();
    this.writes++;
    this.data.set(key, structuredClone(value));
  }
  async deleteAll(): Promise<void> {
    await pause();
    this.deletedAll++;
    this.data.clear();
    this.alarm = null; // compatibility date 2026-02-24 or later
  }
  async setAlarm(t: number): Promise<void> {
    await pause();
    this.writes++;
    this.alarm = t;
  }
}

// --- A fake namespace: one object per name (as Durable Objects are), RPC results cloned ---
interface FakeNamespace {
  objects: Map<string, { counter: QuotaCounter; storage: FakeStorage }>;
  calls: { take: number; peek: number };
  broken: boolean;
  idFromName(name: string): object;
  get(id: object): {
    take(m: string, n: number, p: number): Promise<unknown>;
    peek(n: number, p: number): Promise<unknown>;
  };
}
function fakeNamespace(): FakeNamespace {
  const ns: FakeNamespace = {
    objects: new Map(),
    calls: { take: 0, peek: 0 },
    broken: false,
    idFromName: (name: string) => ({ name }),
    get(id: object) {
      const name = (id as { name: string }).name;
      let o = ns.objects.get(name);
      if (!o) {
        const storage = new FakeStorage();
        o = { storage, counter: new QuotaCounter({ storage }, {} as never) };
        ns.objects.set(name, o);
      }
      const { counter } = o;
      return {
        async take(m: string, n: number, p: number) {
          ns.calls.take++;
          if (ns.broken) throw new Error('Durable Object unavailable (test)');
          return structuredClone(await counter.take(m, n, p));
        },
        async peek(n: number, p: number) {
          ns.calls.peek++;
          if (ns.broken) throw new Error('Durable Object unavailable (test)');
          return structuredClone(await counter.peek(n, p));
        },
      };
    },
  };
  return ns;
}

// --- Fake services on 127.0.0.1 ---
interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  closed: boolean;
}
type Behaviour = (req: http.IncomingMessage, res: http.ServerResponse, seen: Seen) => void;
const answerOk: (name: string) => Behaviour = (name) => (_req, res) => {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Set-Cookie': 'upstream=1; Path=/',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Cookie',
    Location: 'https://elsewhere.example/',
    'X-Upstream-Secret': 'internal',
    Server: 'fake-upstream',
  });
  res.end(JSON.stringify({ model: 'jev-1.13.0', answers: {}, from: name }));
};
async function fakeService(name: string) {
  const seen: Seen[] = [];
  const s = {
    seen,
    behave: answerOk(name),
    origin: '',
    server: null as unknown as http.Server,
    reset() {
      seen.length = 0;
      s.behave = answerOk(name);
    },
  };
  s.server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    const entry: Seen = {
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers,
      body: Buffer.alloc(0),
      closed: false,
    };
    res.on('close', () => (entry.closed = true));
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      entry.body = Buffer.concat(chunks);
      seen.push(entry);
      s.behave(req, res, entry);
    });
  });
  await new Promise<void>((ok) => s.server.listen(0, '127.0.0.1', ok));
  s.origin = `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
  return s;
}

// --- Requests ---
const PROXY = 'https://battle-tactical-proxy.test.workers.dev';
const SITE = DEFAULT_ALLOWED_ORIGIN;
let seq = 0;
const newMatch = () => `match_${1763812345678 + seq}_${(seq++).toString(36)}k3x9`;
let ipSeq = 1;
const newIp = () => `198.51.100.${ipSeq++}`;
interface ReqInit {
  method?: string;
  origin?: string | null;
  ip?: string | null;
  match?: string | null;
  body?: BodyInit | null;
  headers?: Record<string, string>;
  author?: string;
}
function req(path: string, o: ReqInit = {}): Request {
  const method = o.method ?? 'POST';
  const headers: Record<string, string> = {};
  if (o.origin !== null) headers.origin = o.origin ?? SITE;
  if (o.ip !== null) headers['cf-connecting-ip'] = o.ip ?? '203.0.113.5';
  if (o.match !== null && method === 'POST') headers['x-match-id'] = o.match ?? newMatch();
  if (method === 'POST') headers['content-type'] = 'application/json';
  if (o.author !== undefined) headers['x-ai-key'] = o.author;
  Object.assign(headers, o.headers ?? {});
  const body = method === 'POST' || method === 'PUT' ? (o.body ?? '{"model":"jev-latest"}') : null;
  return new Request(PROXY + path, {
    method,
    headers,
    body,
    ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  } as RequestInit);
}

// Every answer, for the leak check
const outputs: string[] = [];
interface Answer {
  status: number;
  headers: Headers;
  text: string;
  json: any;
  ms: number;
}
type Handler = { fetch(r: Request, env: any, ctx?: unknown): Promise<Response> };
async function call(h: Handler, r: Request, env: any, limitMs = 5000): Promise<Answer> {
  const t0 = performance.now();
  const res = await Promise.race([
    h.fetch(r, env, {}),
    new Promise<'hang'>((ok) => setTimeout(() => ok('hang'), limitMs)),
  ]);
  if (res === 'hang')
    return { status: -1, headers: new Headers(), text: 'no answer', json: null, ms: limitMs };
  const text = await res.text();
  outputs.push(`${res.status}\n${[...res.headers].map(([k, v]) => `${k}: ${v}`).join('\n')}\n${text}`);
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, headers: res.headers, text, json, ms: performance.now() - t0 };
}

const DAY = 24 * 3600 * 1000;
let clock = Date.parse('2026-11-22T12:00:00Z');
function makeEnv(over: Record<string, unknown> = {}) {
  const ns = fakeNamespace();
  const env: Record<string, unknown> = {
    TYPESAFE_API_KEY: KEYS.ts,
    SUBQ_API_KEY: KEYS.sq,
    QUOTA_SALT: KEYS.salt,
    AUTHOR_KEY: KEYS.author,
    QUOTA: ns,
    ...over,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  return { env, ns };
}
const storedOf = (ns: FakeNamespace) =>
  [...ns.objects.values()].map((o) => [...o.storage.data.values()]).flat();
const storageTotal = (ns: FakeNamespace) =>
  [...ns.objects.values()].reduce((n, o) => n + o.storage.writes, 0);

async function main() {
  const ts = await fakeService('typesafe');
  const sq = await fakeService('subq');
  const elsewhere = await fakeService('elsewhere');
  const TIMEOUT = 400;
  const h = createHandler({
    upstream: { jev: ts.origin, snap: sq.origin },
    upstreamTimeoutMs: TIMEOUT,
    now: () => clock,
  });
  const reset = () => {
    ts.reset();
    sq.reset();
    elsewhere.reset();
  };
  const ipsUsed: string[] = [];
  const ip = () => {
    const a = newIp();
    ipsUsed.push(a);
    return a;
  };

  // ================= A. Forwarding =================
  out('--- A. forwarding ---');
  {
    reset();
    const { env } = makeEnv();
    const body = '{"model":"jev-latest","state":{"note":"Kılıç – ⚔ 🛡"}}';
    const a = await call(
      h,
      req('/api/jev', {
        ip: ip(),
        body,
        headers: {
          accept: 'application/json',
          cookie: 'session=abc',
          referer: 'https://aakin21.github.io/2D-Battle-Simulation/',
          authorization: 'Bearer browser-token',
          'user-agent': 'TestBrowser/1.0',
          'x-ai-key': 'not-the-author',
          'x-extra': 'yes',
          'ngrok-skip-browser-warning': '1',
        },
      }),
      env
    );
    const s = ts.seen[0];
    check('A1 POST /api/jev is passed on: 200 with the service answer', a.status === 200 && a.json?.from === 'typesafe', `${a.status} ${a.text}`);
    check('A1 one request to TypeSafe, none to SubQ', ts.seen.length === 1 && sq.seen.length === 0, `${ts.seen.length} ${sq.seen.length}`);
    check('A1 method POST, path /v1/systemone', s?.method === 'POST' && s?.url === '/v1/systemone', `${s?.method} ${s?.url}`);
    check('A1 the proxy key added as Bearer', s?.headers.authorization === `Bearer ${KEYS.ts}`);
    check('A1 Content-Type and Accept passed on', s?.headers['content-type'] === 'application/json' && s?.headers.accept === 'application/json', JSON.stringify(s?.headers));
    const leaked = ['origin', 'cookie', 'referer', 'x-ai-key', 'x-match-id', 'cf-connecting-ip', 'x-extra', 'ngrok-skip-browser-warning'].filter((n) => s && n in s.headers);
    check('A1 none of the page headers reach the service (Origin, Cookie, Referer, x-ai-key, x-match-id, CF-Connecting-IP, others)', s !== undefined && leaked.length === 0, leaked.join(','));
    check('A1 the browser User-Agent and Authorization do not reach the service', s?.headers['user-agent'] !== 'TestBrowser/1.0' && !String(s?.headers.authorization).includes('browser-token'));
    check('A1 body bytes untouched', s?.body.equals(Buffer.from(body, 'utf8')) === true);
    check('A1 the answer keeps the service Content-Type', a.headers.get('content-type') === 'application/json; charset=utf-8', a.headers.get('content-type') ?? '');
    const dropped = ['set-cookie', 'location', 'x-upstream-secret', 'server', 'access-control-allow-credentials'].filter((n) => a.headers.has(n));
    check('A1 Set-Cookie, Location, Access-Control-*, other service headers not passed back', dropped.length === 0, dropped.join(','));
    check('A1 CORS: Allow-Origin is the page origin (not the service *), Vary: Origin (not Cookie)', a.headers.get('access-control-allow-origin') === SITE && a.headers.get('vary') === 'Origin', `${a.headers.get('access-control-allow-origin')} / ${a.headers.get('vary')}`);
    check('A1 x-tactical-matches-left: 1 after the first match', a.headers.get('x-tactical-matches-left') === '1', a.headers.get('x-tactical-matches-left') ?? '');
    check('A1 Cache-Control no-store, nosniff', a.headers.get('cache-control') === 'no-store' && a.headers.get('x-content-type-options') === 'nosniff');
  }
  {
    reset();
    const { env } = makeEnv();
    await call(h, req('/api/jev?model=x&key=y', { ip: ip() }), env);
    check('A2 a query is not passed on (path /v1/systemone)', ts.seen[0]?.url === '/v1/systemone', ts.seen[0]?.url);
    reset();
    const a = await call(h, req('/api/snap', { ip: ip(), headers: { accept: '*/*' } }), env);
    check('A3 /api/snap goes to SubQ with the SubQ key, not to TypeSafe', a.status === 200 && a.json?.from === 'subq' && sq.seen[0]?.headers.authorization === `Bearer ${KEYS.sq}` && sq.seen[0]?.url === '/v1/systemone' && ts.seen.length === 0, `${a.status} ${sq.seen.length} ${ts.seen.length}`);
    reset();
    const raw = new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0xc3, 0x28, 0xe2, 0x82, 0xac, 0x00, 0x22, 0x7d]);
    await call(h, req('/api/jev', { ip: ip(), body: raw }), env);
    check('A4 bytes that are not valid UTF-8 reach the service byte for byte', ts.seen[0]?.body.equals(Buffer.from(raw)) === true, ts.seen[0]?.body.toString('hex'));
    reset();
    const r = req('/api/jev', { ip: ip() });
    const noType = new Request(r.url, { method: 'POST', headers: [...r.headers].filter(([k]) => k !== 'content-type'), body: new TextEncoder().encode('{}') });
    await call(h, noType, env);
    check('A5 no Content-Type from the page: application/json to the service', ts.seen[0]?.headers['content-type'] === 'application/json', ts.seen[0]?.headers['content-type']);
    for (const [status, extra] of [
      [422, {}],
      [401, {}],
      [529, {}],
      [429, { 'Retry-After': '3', 'retry-after-ms': '2500' }],
    ] as const) {
      reset();
      ts.behave = (_q, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...extra });
        res.end(JSON.stringify({ error: `upstream ${status}` }));
      };
      const b = await call(h, req('/api/jev', { ip: ip() }), env);
      check(`A6 service ${status} passed through with its body`, b.status === status && b.text.includes(`upstream ${status}`), `${b.status} ${b.text}`);
      if (status === 429) {
        const exposed = (b.headers.get('access-control-expose-headers') ?? '').toLowerCase();
        check('A6 Retry-After and retry-after-ms passed on and exposed to the page', b.headers.get('retry-after') === '3' && b.headers.get('retry-after-ms') === '2500' && exposed.includes('retry-after') && exposed.includes('retry-after-ms'), `${b.headers.get('retry-after')} ${b.headers.get('retry-after-ms')} ${exposed}`);
      }
    }
    reset();
    ts.behave = (_q, res) => {
      res.writeHead(204);
      res.end();
    };
    const c = await call(h, req('/api/jev', { ip: ip() }), env);
    check('A7 a 204 from the service comes back as 204 (no body), not an error', c.status === 204 && c.text === '', `${c.status} ${c.text}`);
  }
  {
    // The real defaults: the services' addresses and the 14 s timeout, without calling them
    check('A8 default timeout is JEV_PROXY_TIMEOUT_MS (14 s)', DEFAULT_OPTIONS.upstreamTimeoutMs === JEV_PROXY_TIMEOUT_MS && JEV_PROXY_TIMEOUT_MS === 14_000);
    const { env } = makeEnv();
    const before = blocked.length;
    const a = await call(worker as Handler, req('/api/jev', { ip: ip() }), env);
    const b = await call(worker as Handler, req('/api/snap', { ip: ip() }), env);
    const tried = blocked.slice(before);
    check('A8 the Worker entry calls https://api.typesafe.ai/v1/systemone and https://api.subq.ai/v1/systemone (refused by the test guard)', tried[0] === 'https://api.typesafe.ai/v1/systemone' && tried[1] === 'https://api.subq.ai/v1/systemone' && tried.length === 2, tried.join(' '));
    check('A8 a service that cannot be reached: 502 "cannot reach …" without the error text', a.status === 502 && a.json?.error === 'cannot reach TypeSafe' && b.json?.error === 'cannot reach SubQ' && !a.text.includes('127.0.0.1 only'), `${a.status} ${a.text}`);
  }

  // ================= B. Missing secrets =================
  out('--- B. missing secrets ---');
  {
    reset();
    const { env, ns } = makeEnv({ TYPESAFE_API_KEY: undefined });
    const a = await call(h, req('/api/jev', { ip: ip() }), env);
    check('B1 no TYPESAFE_API_KEY: /api/jev 503 JSON, not retryable, naming Jev', a.status === 503 && a.json?.retryable === false && /Jev/.test(a.json?.error) && a.headers.get('access-control-allow-origin') === SITE, `${a.status} ${a.text}`);
    check('B1 nothing sent and nothing counted', ts.seen.length === 0 && ns.calls.take === 0);
    const b = await call(h, req('/api/snap', { ip: ip() }), env);
    check('B1 /api/snap still works', b.status === 200 && b.json?.from === 'subq', `${b.status}`);
    const st = await call(h, req('/api/tactical', { method: 'GET', ip: ip() }), env);
    check('B1 status: jev false, snap true', st.json?.jev === false && st.json?.snap === true, st.text);
    const { env: e2 } = makeEnv({ SUBQ_API_KEY: '  ' });
    const c = await call(h, req('/api/snap', { ip: ip() }), e2);
    check('B2 a blank SUBQ_API_KEY: /api/snap 503', c.status === 503 && /Snap/.test(c.json?.error), `${c.status} ${c.text}`);
    const badKey = 'ts-bad\nKEY-line2-zz91';
    const { env: e3 } = makeEnv({ TYPESAFE_API_KEY: badKey });
    const d = await call(h, req('/api/jev', { ip: ip() }), e3);
    check('B3 a key a header cannot carry (line break): 503, nothing sent', d.status === 503 && ts.seen.length === 0, `${d.status} ${d.text}`);
    check('B3 the bad key is in no answer', !outputs.some((o) => o.includes('ts-bad') || o.includes('line2-zz91')));
    reset();
    const { env: e4 } = makeEnv({ TYPESAFE_API_KEY: `  ${KEYS.ts}\n` });
    const e = await call(h, req('/api/jev', { ip: ip() }), e4);
    check('B4 a key with spaces or a line break around it is trimmed', e.status === 200 && ts.seen[0]?.headers.authorization === `Bearer ${KEYS.ts}`, `${e.status}`);
  }

  // ================= C. Origin and CORS =================
  out('--- C. origin and CORS ---');
  {
    reset();
    const { env, ns } = makeEnv();
    for (const [label, origin] of [
      ['C1 another site', 'https://evil.example'],
      ['C2 no Origin', null],
      ['C3 Origin "null"', 'null'],
      ['C4 the site with a path', 'https://aakin21.github.io/2D-Battle-Simulation'],
      ['C4 the site over http', 'http://aakin21.github.io'],
      ['C4 a look-alike host', 'https://aakin21.github.io.evil.example'],
    ] as const) {
      const a = await call(h, req('/api/jev', { origin, ip: ip() }), env);
      check(`${label}: 403 JSON, no Allow-Origin`, a.status === 403 && typeof a.json?.error === 'string' && !a.headers.has('access-control-allow-origin'), `${a.status} ${a.headers.get('access-control-allow-origin')}`);
    }
    const g = await call(h, req('/api/tactical', { method: 'GET', origin: 'https://evil.example', ip: ip() }), env);
    check('C1 the status endpoint refuses another site too', g.status === 403 && !g.headers.has('access-control-allow-origin'));
    check('C1-4 nothing sent, nothing counted for refused origins', ts.seen.length === 0 && ns.calls.take === 0 && ns.calls.peek === 0);
    const pre = (path: string, origin: string, hdrs = 'content-type,x-match-id') =>
      new Request(PROXY + path, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': path === '/api/tactical' ? 'GET' : 'POST', 'access-control-request-headers': hdrs } });
    const p = await call(h, pre('/api/jev', SITE), env);
    const allowH = (p.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    check('C5 preflight from the site: 204, Allow-Origin, Allow-Methods POST', p.status === 204 && p.headers.get('access-control-allow-origin') === SITE && p.headers.get('access-control-allow-methods') === 'POST', `${p.status} ${p.headers.get('access-control-allow-methods')}`);
    check('C5 preflight allows Content-Type, Accept, x-match-id, x-ai-key; Max-Age 7200; Vary: Origin', ['content-type', 'accept', 'x-match-id', 'x-ai-key'].every((n) => allowH.includes(n)) && p.headers.get('access-control-max-age') === '7200' && p.headers.get('vary') === 'Origin', allowH);
    const p2 = await call(h, pre('/api/tactical', SITE, ''), env);
    check('C6 preflight of the status endpoint: Allow-Methods GET', p2.status === 204 && p2.headers.get('access-control-allow-methods') === 'GET');
    const p3 = await call(h, pre('/api/snap', 'https://evil.example'), env);
    check('C7 preflight from another site: 403, no Allow-Origin', p3.status === 403 && !p3.headers.has('access-control-allow-origin'));
    const p4 = await call(h, pre('/api/llm', SITE), env);
    check('C5 preflight of an unknown path: 404', p4.status === 404);
    check('C5 preflights send and count nothing', ts.seen.length === 0 && sq.seen.length === 0 && ns.calls.take === 0);

    const { env: e2 } = makeEnv({ ALLOWED_ORIGINS: 'https://a.example, http://localhost:5173/' });
    const x = await call(h, req('/api/jev', { origin: 'https://a.example', ip: ip() }), e2);
    const y = await call(h, req('/api/jev', { origin: 'http://localhost:5173', ip: ip() }), e2);
    const z = await call(h, req('/api/jev', { origin: SITE, ip: ip() }), e2);
    check('C8 ALLOWED_ORIGINS: each listed origin allowed (a trailing / accepted), the default no longer', x.status === 200 && y.status === 200 && z.status === 403 && x.headers.get('access-control-allow-origin') === 'https://a.example', `${x.status} ${y.status} ${z.status}`);
    const set = (v: string | undefined) => [...allowedOrigins(v)].join(' ');
    check('C9 ALLOWED_ORIGINS unset or blank: the demo origin', set(undefined) === SITE && set('  ') === SITE && SITE === 'https://aakin21.github.io');
    check('C9 entries that are not http(s) origins are left out (*, a path, ftp:, user info, junk)', set('*, https://p.example/path, ftp://f.example, https://u:p@q.example, junk, https://ok.example/') === 'https://ok.example', set('*, https://p.example/path, ftp://f.example, https://u:p@q.example, junk, https://ok.example/'));
    check('C9 nothing valid: no origin allowed (fails closed)', allowedOrigins('*').size === 0);
    const n1 = await call(h, req('/api/jev/', { ip: ip() }), env);
    const n2 = await call(h, req('/api/llm', { ip: ip() }), env);
    const n3 = await call(h, req('/', { method: 'GET', ip: ip() }), env);
    check('C11 other paths: 404 JSON with Allow-Origin', [n1, n2, n3].every((r) => r.status === 404 && r.headers.get('access-control-allow-origin') === SITE && typeof r.json?.error === 'string'), `${n1.status} ${n2.status} ${n3.status}`);
  }

  // ================= D. Methods =================
  out('--- D. methods ---');
  {
    reset();
    const { env, ns } = makeEnv();
    for (const m of ['GET', 'PUT', 'DELETE', 'HEAD', 'PATCH']) {
      const a = await call(h, req('/api/jev', { method: m, ip: ip() }), env);
      check(`D1 ${m} /api/jev: 405, Allow: POST, OPTIONS`, a.status === 405 && a.headers.get('allow') === 'POST, OPTIONS', `${a.status} ${a.headers.get('allow')}`);
    }
    const b = await call(h, req('/api/tactical', { method: 'POST', ip: ip() }), env);
    check('D2 POST /api/tactical: 405, Allow: GET, OPTIONS', b.status === 405 && b.headers.get('allow') === 'GET, OPTIONS', `${b.status}`);
    check('D1-2 nothing sent, nothing counted', ts.seen.length === 0 && ns.calls.take === 0);
  }

  // ================= E. Body limit =================
  out('--- E. body limit ---');
  {
    reset();
    const { env, ns } = makeEnv();
    const a = await call(h, req('/api/jev', { ip: ip(), body: 'x'.repeat(JEV_MAX_REQUEST_SIZE) }), env);
    check(`E1 a body of exactly ${JEV_MAX_REQUEST_SIZE} characters is passed on`, a.status === 200 && ts.seen[0]?.body.length === JEV_MAX_REQUEST_SIZE, `${a.status}`);
    reset();
    const takes = ns.calls.take;
    const b = await call(h, req('/api/jev', { ip: ip(), body: 'x'.repeat(JEV_MAX_REQUEST_SIZE + 1) }), env);
    check('E2 one character more: 413 JSON with Allow-Origin, nothing sent, no match counted', b.status === 413 && typeof b.json?.error === 'string' && b.headers.get('access-control-allow-origin') === SITE && ts.seen.length === 0 && ns.calls.take === takes, `${b.status}`);
    let pulled = 0;
    const lazy = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1000)); if (pulled > 400) c.close(); } });
    const r = req('/api/jev', { ip: ip(), body: lazy, headers: { 'content-length': String(3 * JEV_MAX_REQUEST_SIZE + 1) } });
    const c = await call(h, r, env);
    check('E3 Content-Length over 3 × the limit (bytes): 413 before reading the body', c.status === 413 && pulled <= 1, `${c.status} pulled ${pulled}`);
    reset();
    const euro = '€'.repeat(50_000);
    const d = await call(h, req('/api/jev', { ip: ip(), body: euro }), env);
    check('E4 50 000 three-byte characters (150 000 bytes) pass: the limit counts characters as the browser does', d.status === 200 && ts.seen[0]?.body.length === 150_000, `${d.status}`);
    reset();
    const e = await call(h, req('/api/jev', { ip: ip(), body: 'é'.repeat(JEV_MAX_REQUEST_SIZE + 1) }), env);
    check('E6 100 001 two-byte characters (under the byte bound): 413 by characters', e.status === 413 && ts.seen.length === 0, `${e.status}`);
    let pulled2 = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled2++; c.enqueue(new Uint8Array(64 * 1024)); } });
    const f = await call(h, req('/api/jev', { ip: ip(), body: endless }), env);
    check('E5 a body without Content-Length that never ends: 413 after 3 × the limit, the rest not read', f.status === 413 && pulled2 < 10, `${f.status} pulled ${pulled2}`);
  }

  // ================= F. Timeout =================
  out('--- F. timeout (shortened to 400 ms) ---');
  {
    reset();
    const { env } = makeEnv();
    ts.behave = () => {
      // never answers
    };
    const a = await call(h, req('/api/jev', { ip: ip() }), env);
    check('F1 a service that never answers: 504 after the timeout', a.status === 504 && a.ms >= TIMEOUT - 50 && a.ms < TIMEOUT + 1500 && /did not answer within 0.4 s/.test(a.json?.error), `${a.status} ${Math.round(a.ms)} ms ${a.text}`);
    await new Promise((ok) => setTimeout(ok, 200));
    check('F1 the request to the service is closed', ts.seen[0]?.closed === true);
    reset();
    ts.behave = (_q, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"answers":{"hero1":');
    };
    const b = await call(h, req('/api/jev', { ip: ip() }), env);
    check('F2 an answer whose body stalls: 504, not a 200 cut short', b.status === 504, `${b.status} ${b.text}`);
    const deadPort = await new Promise<number>((ok) => {
      const s = http.createServer();
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => ok(p));
      });
    });
    const hd = createHandler({ upstream: { jev: `http://127.0.0.1:${deadPort}`, snap: sq.origin }, upstreamTimeoutMs: TIMEOUT, now: () => clock });
    const c = await call(hd, req('/api/jev', { ip: ip() }), env);
    check('F3 a service that cannot be reached: 502 "cannot reach TypeSafe"', c.status === 502 && c.json?.error === 'cannot reach TypeSafe', `${c.status} ${c.text}`);
    // ts is stalled; let the abort finish before the next tests
    for (const s of ts.seen) s.closed = true;
  }

  // ================= G. Redirects =================
  out('--- G. redirects ---');
  {
    const { env } = makeEnv();
    for (const status of [301, 302, 303, 307, 308]) {
      reset();
      ts.behave = (_q, res) => {
        res.writeHead(status, { Location: `${elsewhere.origin}/steal`, 'Set-Cookie': 'r=1' });
        res.end();
      };
      const a = await call(h, req('/api/jev', { ip: ip() }), env);
      check(`G1 a ${status} from the service: 502, no Location, not followed`, a.status === 502 && !a.headers.has('location') && !a.headers.has('set-cookie') && elsewhere.seen.length === 0 && new RegExp(`redirect \\(${status}\\)`).test(a.json?.error), `${a.status} ${a.text} elsewhere ${elsewhere.seen.length}`);
    }
  }

  // ================= Q. Quota =================
  out('--- Q. quota ---');
  {
    reset();
    const { env, ns } = makeEnv();
    const A = ip();
    const m1 = newMatch();
    const m2 = newMatch();
    const m3 = newMatch();
    const r1 = await call(h, req('/api/jev', { ip: A, match: m1 }), env);
    const r1b = await call(h, req('/api/jev', { ip: A, match: m1 }), env);
    const r2 = await call(h, req('/api/jev', { ip: A, match: m2 }), env);
    check('Q1 first match accepted (1 left), its next request too, the second match accepted (0 left)', r1.status === 200 && r1.headers.get('x-tactical-matches-left') === '1' && r1b.status === 200 && r2.status === 200 && r2.headers.get('x-tactical-matches-left') === '0', `${r1.status} ${r1b.status} ${r2.status} ${r2.headers.get('x-tactical-matches-left')}`);
    const sent = ts.seen.length;
    const writes = storageTotal(ns);
    const r3 = await call(h, req('/api/jev', { ip: A, match: m3 }), env);
    check('Q1 a third match: 403 with x-tactical-quota: matches-used', r3.status === 403 && r3.headers.get('x-tactical-quota') === 'matches-used', `${r3.status} ${r3.headers.get('x-tactical-quota')}`);
    check('Q1 its body: { error, reason, quota: { matchesPerDay 2, matchesUsed 2, matchesLeft 0, resetsAt next 00:00 UTC } }', r3.json?.reason === 'matches-used' && /2 matches a day/.test(r3.json?.error) && JSON.stringify(r3.json?.quota) === JSON.stringify({ matchesPerDay: 2, matchesUsed: 2, matchesLeft: 0, resetsAt: '2026-11-23T00:00:00.000Z' }), r3.text);
    check('Q1 the page can read it: Allow-Origin and x-tactical-quota exposed', r3.headers.get('access-control-allow-origin') === SITE && (r3.headers.get('access-control-expose-headers') ?? '').includes('x-tactical-quota'));
    check('Q1 the refused request is not sent and writes nothing', ts.seen.length === sent && storageTotal(ns) === writes, `${ts.seen.length - sent} sent, ${storageTotal(ns) - writes} writes`);
    const again = await Promise.all([m1, m2].map((m) => call(h, req('/api/snap', { ip: A, match: m }), env)));
    check('Q1 the two accepted matches go on after the refusal (also on /api/snap)', again.every((x) => x.status === 200));
    check('Q1 the default is 2 matches a day', DEFAULT_MATCHES_PER_DAY === 2);

    const B = ip();
    const rb = await call(h, req('/api/jev', { ip: B }), env);
    check('Q2 another address is not affected: accepted, 1 left', rb.status === 200 && rb.headers.get('x-tactical-matches-left') === '1', `${rb.status}`);

    const C = ip();
    const mc = newMatch();
    await call(h, req('/api/jev', { ip: C, match: mc }), env);
    await call(h, req('/api/snap', { ip: C, match: mc }), env);
    await call(h, req('/api/jev', { ip: C, match: mc }), env);
    const sc = await call(h, req('/api/tactical', { method: 'GET', ip: C }), env);
    check('Q3 one match id on /api/jev and /api/snap counts one match', sc.json?.quota?.matchesUsed === 1 && sc.json?.quota?.matchesLeft === 1, sc.text);
  }
  {
    // Q4: the window
    reset();
    const { env } = makeEnv();
    const saved = clock;
    clock = Date.parse('2026-11-22T01:00:00Z');
    const D = ip();
    const m = newMatch();
    const a = await call(h, req('/api/jev', { ip: D, match: m }), env);
    clock += MATCH_WINDOW_MS - 1;
    const b = await call(h, req('/api/jev', { ip: D, match: m }), env);
    clock += 1;
    const c = await call(h, req('/api/jev', { ip: D, match: m }), env);
    check('Q4 a match id is usable until its window ends (2 h)', MATCH_WINDOW_MS === 2 * 3600 * 1000 && a.status === 200 && b.status === 200, `${a.status} ${b.status}`);
    check('Q4 at the end of its window: 403 x-tactical-quota: match-window', c.status === 403 && c.headers.get('x-tactical-quota') === 'match-window' && c.json?.reason === 'match-window' && /2 hours/.test(c.json?.error), `${c.status} ${c.text}`);
    const st = await call(h, req('/api/tactical', { method: 'GET', ip: D }), env);
    check('Q4 the expired match still counts for its day', st.json?.quota?.matchesUsed === 1, st.text);
    clock = saved;
  }
  {
    // Q5: the request cap
    reset();
    const { env } = makeEnv();
    const E = ip();
    const m = newMatch();
    let ok = 0;
    for (let i = 0; i < MATCH_MAX_REQUESTS; i++) {
      const a = await call(h, req('/api/jev', { ip: E, match: m }), env);
      if (a.status === 200) ok++;
    }
    const over = await call(h, req('/api/jev', { ip: E, match: m }), env);
    check(`Q5 a match id may make ${MATCH_MAX_REQUESTS} requests`, MATCH_MAX_REQUESTS === 400 && ok === MATCH_MAX_REQUESTS, `${ok}`);
    check('Q5 the next: 403 x-tactical-quota: match-requests, not sent', over.status === 403 && over.headers.get('x-tactical-quota') === 'match-requests' && ts.seen.length === MATCH_MAX_REQUESTS, `${over.status} ${ts.seen.length}`);
  }
  {
    // Q6: the day rolling over
    reset();
    const { env, ns } = makeEnv();
    const saved = clock;
    clock = Date.parse('2026-11-22T23:50:00Z');
    const F = ip();
    const [ma, mb, mc, md, me, mf] = [newMatch(), newMatch(), newMatch(), newMatch(), newMatch(), newMatch()];
    const a = await call(h, req('/api/jev', { ip: F, match: ma }), env);
    const b = await call(h, req('/api/jev', { ip: F, match: mb }), env);
    const c = await call(h, req('/api/jev', { ip: F, match: mc }), env);
    check('Q6 23:50 UTC: two matches, the third refused', a.status === 200 && b.status === 200 && c.status === 403, `${a.status} ${b.status} ${c.status}`);
    clock = Date.parse('2026-11-23T00:00:01Z');
    const st = await call(h, req('/api/tactical', { method: 'GET', ip: F }), env);
    check('Q6 after midnight: 0 used, 2 left, resets at the next midnight', st.json?.quota?.matchesUsed === 0 && st.json?.quota?.matchesLeft === 2 && st.json?.quota?.resetsAt === '2026-11-24T00:00:00.000Z', st.text);
    const go = await call(h, req('/api/jev', { ip: F, match: ma }), env);
    const st2 = await call(h, req('/api/tactical', { method: 'GET', ip: F }), env);
    check('Q6 a match begun before midnight goes on after it without counting for the new day', go.status === 200 && st2.json?.quota?.matchesUsed === 0, `${go.status} ${st2.text}`);
    const d = await call(h, req('/api/jev', { ip: F, match: md }), env);
    const e = await call(h, req('/api/jev', { ip: F, match: me }), env);
    const f = await call(h, req('/api/jev', { ip: F, match: mf }), env);
    check('Q6 the new day: two new matches, the third refused', d.status === 200 && e.status === 200 && f.status === 403 && f.json?.quota?.matchesUsed === 2, `${d.status} ${e.status} ${f.status}`);
    const yesterday = await call(h, req('/api/jev', { ip: F, match: mc }), env);
    check('Q6 yesterday refused id is a new match today (refused: today used)', yesterday.status === 403 && yesterday.json?.reason === 'matches-used');
    // The object's alarm: set to the end of the day or of the last match's window, whichever is later
    const obj = [...ns.objects.values()].find((o) => o.storage.data.size > 0 && JSON.stringify([...o.storage.data.values()]).includes(md))!;
    const want = Math.max(Date.parse('2026-11-24T00:00:00Z'), Date.parse('2026-11-23T00:00:01Z') + MATCH_WINDOW_MS);
    check('Q6 the alarm: the end of the day (or of the last match window, if later)', obj?.storage.alarm === want, `${obj?.storage.alarm} vs ${want}`);
    clock = saved;
  }
  {
    // Q6b: expiry, on the counter book and through the Durable Object's alarm()
    const storage = new FakeStorage();
    const book = new QuotaBook(storage);
    const t0 = Date.parse('2026-11-22T23:30:00Z');
    await book.take('match_expiry_1', t0, 2);
    const end = Date.parse('2026-11-23T00:00:00Z');
    check('Q6b after a new match the alarm is at max(end of its day, end of its window)', storage.alarm === Math.max(end, t0 + MATCH_WINDOW_MS), `${storage.alarm}`);
    await book.expire(end + 1000);
    check('Q6b at midnight a match still in its window is kept (alarm moved on)', storage.data.size === 1 && storage.alarm === t0 + MATCH_WINDOW_MS);
    await book.expire(t0 + MATCH_WINDOW_MS);
    check('Q6b after the day and the window: the storage is deleted (deleteAll), no alarm left', storage.data.size === 0 && storage.deletedAll === 1 && storage.alarm === null);
    const s2 = new FakeStorage();
    const counter = new QuotaCounter({ storage: s2 }, {} as never);
    await counter.take('match_alarm_old', Date.now() - 3 * DAY, 2);
    await counter.alarm();
    check('Q6b QuotaCounter.alarm() deletes a visitor\'s past matches', s2.data.size === 0 && s2.deletedAll === 1);
    const s3 = new FakeStorage();
    const c3 = new QuotaCounter({ storage: s3 }, {} as never);
    await c3.take('match_alarm_now', Date.now(), 2);
    await c3.alarm();
    check('Q6b alarm() keeps a match of today', s3.data.size === 1 && s3.deletedAll === 0);
  }
  {
    // Q7: IPv6 by its /64, IPv4-mapped addresses
    const k = clientKey;
    check('Q7 two addresses of one /64 have one key (any spelling)', k('2001:db8:1:2::1') === k('2001:0DB8:0001:0002:ffff:eeee:dddd:cccc') && k('2001:db8:1:2::1') === '6:2001:0db8:0001:0002::/64', `${k('2001:db8:1:2::1')}`);
    check('Q7 the next /64 is another key', k('2001:db8:1:3::1') !== k('2001:db8:1:2::1'));
    check('Q7 ::ffff:a.b.c.d is its IPv4 address; IPv4 whole', k('::ffff:203.0.113.9') === '4:203.0.113.9' && k('203.0.113.9') === '4:203.0.113.9' && k('203.0.113.10') !== k('203.0.113.9'));
    check('Q7 other spellings: ::, 1::, a full address, an IPv4 tail', k('::') === '6:0000:0000:0000:0000::/64' && k('1::') === '6:0001:0000:0000:0000::/64' && k('1:2:3:4:5:6:7:8') === '6:0001:0002:0003:0004::/64' && k('64:ff9b::192.0.2.1') === '6:0064:ff9b:0000:0000::/64');
    const bad = ['', '  ', 'abc', '1.2.3.256', '1.2.3', '1.2.3.4.5', '1::2::3', '[2001:db8::1]', '2001:db8::1%eth0', '1:2:3:4:5:6:7:8:9', '1.2.3.4::', '12345::1', ':1:2:3:4:5:6:7', 'g::1', '1:2:3:4:5:6:7:8::'];
    const accepted = bad.filter((b) => k(b) !== null);
    check('Q7 what is no address gives no key', accepted.length === 0 && k(null) === null, accepted.join(' | '));
    reset();
    const { env } = makeEnv();
    const x = await call(h, req('/api/jev', { ip: '2001:db8:aa:bb::1' }), env);
    const y = await call(h, req('/api/jev', { ip: '2001:db8:aa:bb:1234:5678:9abc:def0' }), env);
    const z = await call(h, req('/api/jev', { ip: '2001:db8:aa:bb::99' }), env);
    const w = await call(h, req('/api/jev', { ip: '2001:db8:aa:bc::1' }), env);
    check('Q7 through the Worker: addresses of one /64 share two matches, the next /64 has its own', x.status === 200 && y.status === 200 && z.status === 403 && w.status === 200, `${x.status} ${y.status} ${z.status} ${w.status}`);
  }
  {
    // Q8: the match id
    reset();
    const { env, ns } = makeEnv();
    const a = await call(h, req('/api/jev', { ip: ip(), match: null }), env);
    check('Q8 no x-match-id: 400 JSON', a.status === 400 && /x-match-id/.test(a.json?.error) && a.headers.get('access-control-allow-origin') === SITE, `${a.status} ${a.text}`);
    const bad = ['short', 'x'.repeat(65), 'match id', 'match_1;drop', '../../etc/x', 'match_ç_12345', 'match_1763812345678_ab.c', ''];
    const statuses: number[] = [];
    for (const m of bad) statuses.push((await call(h, req('/api/jev', { ip: ip(), match: m }), env)).status);
    check('Q8 malformed ids (too short or long, spaces, ; / . ç, empty): 400', statuses.every((s) => s === 400), statuses.join(','));
    check('Q8 nothing sent, nothing counted', ts.seen.length === 0 && ns.calls.take === 0);
    const okIds = ['match_1763812345678_1a2b3c4', '0c8f5e1a-3b7d-4f2e-9a6c-1d2e3f4a5b6c', 'x'.repeat(64), 'abcdefgh'];
    const okStatuses: number[] = [];
    for (const m of okIds) okStatuses.push((await call(h, req('/api/jev', { ip: ip(), match: m }), env)).status);
    check('Q8 the page form match_<ms>_<base 36>, a UUID, 8 and 64 characters: accepted', okStatuses.every((s) => s === 200), okStatuses.join(','));
  }
  {
    // Q9-Q10: the author's exemption
    reset();
    const { env, ns } = makeEnv();
    const G = ip();
    await call(h, req('/api/jev', { ip: G }), env);
    await call(h, req('/api/jev', { ip: G }), env);
    const takes = ns.calls.take;
    const writes = storageTotal(ns);
    const a = await call(h, req('/api/jev', { ip: G, author: KEYS.author }), env);
    check('Q9 the author key (x-ai-key = AUTHOR_KEY): a new match passes after the address used its two', a.status === 200 && !a.headers.has('x-tactical-matches-left'), `${a.status}`);
    check('Q9 … and is not counted (no counter call, no write)', ns.calls.take === takes && storageTotal(ns) === writes);
    const b = await call(h, req('/api/jev', { ip: null, author: KEYS.author }), env);
    check('Q9 the author needs no address', b.status === 200);
    const { env: noSalt } = makeEnv({ QUOTA_SALT: undefined });
    const c = await call(h, req('/api/jev', { ip: ip(), author: KEYS.author }), noSalt);
    check('Q9 the author passes without a salt', c.status === 200);
    const d = await call(h, req('/api/jev', { ip: G, author: KEYS.author + 'x' }), env);
    const e = await call(h, req('/api/jev', { ip: G, author: KEYS.author.slice(0, -1) }), env);
    check('Q9 a wrong key (one more or one fewer character) is a visitor: refused by the quota', d.status === 403 && d.headers.get('x-tactical-quota') === 'matches-used' && e.status === 403, `${d.status} ${e.status}`);
    const st = await call(h, req('/api/tactical', { method: 'GET', ip: G, author: KEYS.author }), env);
    check('Q9 status for the author: exempt true', st.json?.exempt === true && st.json?.jev === true, st.text);
    const { env: unset, ns: ns2 } = makeEnv({ AUTHOR_KEY: undefined });
    const H = ip();
    for (const key of ['', 'undefined', 'null', KEYS.author]) await call(h, req('/api/jev', { ip: H, author: key }), unset);
    check('Q9 AUTHOR_KEY unset: no exemption for any x-ai-key ("", "undefined", "null", the old key)', ns2.calls.take === 4);
    const st2 = await call(h, req('/api/tactical', { method: 'GET', ip: H, author: '' }), unset);
    check('Q9 … the address used its two matches', st2.json?.quota?.matchesUsed === 2 && st2.json?.exempt === undefined, st2.text);
    const { ns: ns3, env: blank } = makeEnv({ AUTHOR_KEY: '   ' });
    await call(h, req('/api/jev', { ip: ip(), author: '' }), blank);
    check('Q9 a blank AUTHOR_KEY is no key', ns3.calls.take === 1);
    check('Q10 sameSecret: equal true; another, a prefix, a longer one false', (await sameSecret('abc123', 'abc123')) && !(await sameSecret('abc124', 'abc123')) && !(await sameSecret('abc12', 'abc123')) && !(await sameSecret('abc1234', 'abc123')));
    check('Q10 sameSecret: never true without a secret', !(await sameSecret('', '')) && !(await sameSecret(null, 'a')) && !(await sameSecret('a', null)) && !(await sameSecret(null, null)));
  }
  {
    // Q11: the status endpoint's numbers
    reset();
    const { env, ns } = makeEnv();
    const I = ip();
    const s0 = await call(h, req('/api/tactical', { method: 'GET', ip: I }), env);
    check('Q11 a new visitor: { jev, snap: true, quota: { 2, used 0, left 2, resetsAt } }', s0.status === 200 && JSON.stringify(s0.json) === JSON.stringify({ jev: true, snap: true, quota: { matchesPerDay: 2, matchesUsed: 0, matchesLeft: 2, resetsAt: '2026-11-23T00:00:00.000Z' } }), s0.text);
    check('Q11 JSON, no-store, Allow-Origin', s0.headers.get('content-type') === 'application/json' && s0.headers.get('cache-control') === 'no-store' && s0.headers.get('access-control-allow-origin') === SITE);
    const s0q = await call(h, req('/api/tactical?x=1', { method: 'GET', ip: I }), env);
    check('Q11 asking writes nothing (a query allowed)', s0q.status === 200 && storageTotal(ns) === 0);
    await call(h, req('/api/jev', { ip: I }), env);
    const s1 = await call(h, req('/api/tactical', { method: 'GET', ip: I }), env);
    await call(h, req('/api/snap', { ip: I }), env);
    const s2 = await call(h, req('/api/tactical', { method: 'GET', ip: I }), env);
    check('Q11 after one match 1/1, after two 2/0', s1.json?.quota?.matchesUsed === 1 && s1.json?.quota?.matchesLeft === 1 && s2.json?.quota?.matchesUsed === 2 && s2.json?.quota?.matchesLeft === 0, `${s1.text} ${s2.text}`);
    const { env: noSalt, ns: nsn } = makeEnv({ QUOTA_SALT: undefined });
    const s3 = await call(h, req('/api/tactical', { method: 'GET', ip: ip() }), noSalt);
    check('Q11 no QUOTA_SALT: jev and snap false, 0 left', s3.json?.jev === false && s3.json?.snap === false && s3.json?.quota?.matchesLeft === 0, s3.text);
    const sentBefore = ts.seen.length;
    const v = await call(h, req('/api/jev', { ip: ip() }), noSalt);
    check('Q16 no QUOTA_SALT: a visitor request is 503, not retryable, not sent, not counted', v.status === 503 && v.json?.retryable === false && ts.seen.length === sentBefore && nsn.calls.take === 0, `${v.status} ${v.text}`);
    const { env: five } = makeEnv({ MATCHES_PER_DAY: '5' });
    const s5 = await call(h, req('/api/tactical', { method: 'GET', ip: ip() }), five);
    check('Q11 MATCHES_PER_DAY 5: 5 a day', s5.json?.quota?.matchesPerDay === 5 && s5.json?.quota?.matchesLeft === 5);
    const { env: zero } = makeEnv({ MATCHES_PER_DAY: '0' });
    const J = ip();
    const sz = await call(h, req('/api/tactical', { method: 'GET', ip: J }), zero);
    const rz = await call(h, req('/api/jev', { ip: J }), zero);
    check('Q11 MATCHES_PER_DAY 0: 0 left, a match refused as "turned off"', sz.json?.quota?.matchesLeft === 0 && rz.status === 403 && rz.json?.reason === 'matches-used' && /turned off/.test(rz.json?.error), `${sz.text} ${rz.text}`);
    check('Q11 MATCHES_PER_DAY parsing: unset, junk, negative, 1001, 1.5 → 2; " 3 " → 3; 1000 → 1000', [undefined, 'two', '-1', '1001', '1.5', ''].every((x) => matchesPerDay(x) === 2) && matchesPerDay(' 3 ') === 3 && matchesPerDay('1000') === 1000);
  }
  {
    // Q12: concurrency
    reset();
    const { env, ns } = makeEnv();
    const K = ip();
    const m = newMatch();
    const both = await Promise.all([1, 2].map(() => call(h, req('/api/jev', { ip: K, match: m }), env)));
    const st = await call(h, req('/api/tactical', { method: 'GET', ip: K }), env);
    const rec = (storedOf(ns).flat() as any[]).find((x) => x.id === m);
    check('Q12 two requests of a new match at once: both accepted, one match counted, two requests', both.every((x) => x.status === 200) && st.json?.quota?.matchesUsed === 1 && rec?.requests === 2, `${both.map((x) => x.status)} ${st.text} ${rec?.requests}`);
    const ten = await Promise.all(Array.from({ length: 10 }, () => call(h, req('/api/snap', { ip: K, match: m }), env)));
    const rec2 = (storedOf(ns).flat() as any[]).find((x) => x.id === m);
    check('Q12 ten at once: every one counted (12)', ten.every((x) => x.status === 200) && rec2?.requests === 12, `${rec2?.requests}`);
    const L = ip();
    await call(h, req('/api/jev', { ip: L }), env);
    const race = await Promise.all([newMatch(), newMatch(), newMatch()].map((x) => call(h, req('/api/jev', { ip: L, match: x }), env)));
    const st2 = await call(h, req('/api/tactical', { method: 'GET', ip: L }), env);
    check('Q12 three new matches at once with one left: exactly one accepted', race.filter((x) => x.status === 200).length === 1 && race.filter((x) => x.status === 403).length === 2 && st2.json?.quota?.matchesUsed === 2, `${race.map((x) => x.status)} ${st2.text}`);
  }
  {
    // Q13: nothing stored but the hash
    reset();
    const { env, ns } = makeEnv();
    const addrs = ['192.0.2.77', '2001:db8:77:1::5', '::ffff:192.0.2.78'];
    for (const a of addrs) await call(h, req('/api/jev', { ip: a }), env);
    const names = [...ns.objects.keys()];
    const forms = ['192.0.2.77', '2001:db8:77:1', '2001:0db8:0077:0001', '192.0.2.78', '4:192.0.2.77', '6:2001:0db8:0077:0001::/64', '4:192.0.2.78'];
    check('Q13 every counter is named v1:<64 hex> (an HMAC), never an address', names.length === 3 && names.every((n) => /^v1:[0-9a-f]{64}$/.test(n)) && !names.some((n) => forms.some((f) => n.includes(f))), names.join(' '));
    const plain = createHash('sha256').update('4:192.0.2.77').digest('hex');
    const other = await counterName('another-salt', '4:192.0.2.77');
    const mine = await counterName(KEYS.salt, '4:192.0.2.77');
    check('Q13 the name depends on the salt and is not the plain SHA-256 of the address', names.includes(mine) && other !== mine && !names.some((n) => n.includes(plain)));
    const stored = JSON.stringify([...ns.objects.values()].map((o) => [...o.storage.data.entries()]));
    const keysOk = [...ns.objects.values()].every((o) => [...o.storage.data.keys()].join() === 'matches');
    const fieldsOk = (storedOf(ns).flat() as any[]).every((x) => Object.keys(x).sort().join() === 'day,first,id,requests');
    check('Q13 stored: one key "matches", entries { id, day, first, requests } only', keysOk && fieldsOk, stored);
    const found = [...forms, KEYS.salt, KEYS.ts, KEYS.sq, KEYS.author, SITE, 'aakin21'].filter((f) => stored.includes(f));
    check('Q13 no address, salt, key or origin in storage', found.length === 0, found.join(','));
  }
  {
    // Q14-Q15: the counter failing, no address
    reset();
    const { env, ns } = makeEnv();
    ns.broken = true;
    const a = await call(h, req('/api/jev', { ip: ip() }), env);
    check('Q14 the counter fails: 503, retryable, nothing sent (never passed on uncounted)', a.status === 503 && a.json?.retryable === true && ts.seen.length === 0 && /nothing was sent/.test(a.json?.error), `${a.status} ${a.text}`);
    const b = await call(h, req('/api/tactical', { method: 'GET', ip: ip() }), env);
    check('Q14 … and the status endpoint: 503', b.status === 503);
    check('Q14 the failure is logged without detail (no key, no address)', logs.some((l) => /match counter failed \(Error\)/.test(l)));
    ns.broken = false;
    reset();
    for (const addr of [null, '', 'unknown', '999.1.1.1']) {
      const c = await call(h, req('/api/jev', { ip: addr === null ? null : addr }), env);
      check(`Q15 a visitor without a usable address (${JSON.stringify(addr)}): 403, not sent`, c.status === 403 && /address/.test(c.json?.error) && !c.headers.has('x-tactical-quota') && ts.seen.length === 0, `${c.status} ${c.text}`);
    }
  }

  // ================= H. No secret anywhere =================
  out('--- H. no secret in any output ---');
  {
    const all = outputs.join('\n') + '\n' + logs.join('\n');
    const found = [KEYS.ts, KEYS.sq, KEYS.salt, KEYS.author, 'ts-bad', 'line2-zz91'].filter((k) => all.includes(k));
    check(`H1 none of the keys, the salt or the author key in ${outputs.length} answers and ${logs.length} log lines`, found.length === 0 && outputs.length > 500, found.join(','));
    check('H2 nothing tried to leave 127.0.0.1 except the two default-address checks (A8)', blocked.length === 2, blocked.join(' '));
  }

  for (const s of [ts, sq, elsewhere]) s.server.closeAllConnections?.();
  for (const s of [ts, sq, elsewhere]) s.server.close();
  out(`${passed} passed, ${failed} failed`);
  out(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  out(`threw: ${e?.stack ?? e}`);
  out('FAILED');
  process.exit(1);
});
