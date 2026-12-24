// The AI bridge (2026-11-21): the dev server's POST /api/llm without Vite, on 127.0.0.1 only, so
// the published demo can use the player's own model (server/bridge.ts, bridgeCli.ts,
// bridgeClaude.ts). In-process (startBridge) and as the bundled file run with plain node in
// empty folders: the listening address, a whole /api/llm round, the guard (origins, Host, DNS
// rebinding, preflight (no Private Network Access answer), methods), the body limits of the dev server,
// GET /api/bridge (models listed, a server that is down, slow, wrong or redirecting), no secret in
// any answer or output, settings from .env.local and the environment, the port taken, options,
// the Agent SDK missing, Claude through the Agent SDK on the sign-in or with ANTHROPIC_API_KEY (a
// fake SDK records what it is given; 2026-11-22: no longer only with the key), the decision models
// refused with 404, the Vite plugin's path unchanged.
// A fake OpenAI-compatible server on 127.0.0.1 and fake SDKs: no real LLM, Claude, OpenRouter,
// Jev or Ollama is ever called. In-process, any fetch to another address is refused and counted;
// every bridge child gets LOCAL_LLM_URL pointed at the fake server or at a closed local port.
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-stub.ts (~40 s: one case
// waits for the 30 s body timeout)
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  BRIDGE_VERSION,
  DEFAULT_BRIDGE_PORT,
  DEMO_URL,
  demoLink,
  loadSettings,
  parsePort,
  startBridge,
  type Bridge,
} from '../../server/bridge';
import { CLAUDE_BAD_KEY, SDK_MISSING } from '../../server/bridgeClaude';
import { codexMissing, codexRunner } from '../../server/codexSession';
import { devLlmEndpoint, llmPlugin, llmStatusPlugin } from '../../server/llmPlugin';
import { aiAccess } from '../../server/aiAccess';

const REPO = new URL('../../../', import.meta.url).pathname;
const warns: string[] = [];
console.warn = (...a: unknown[]) => void warns.push(a.join(' '));
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  else passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? '  (' + (extra.length > 600 ? extra.slice(0, 600) + '…' : extra) + ')' : ''}`);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let matchNo = 0;
const mid = () => `bm${++matchNo}`; // sessions are shared by every endpoint in this process

// Fake secrets: none may appear in any answer, header, log line or output of the bridge
const SECRET = 'SECRET';
const LOCAL_KEY = 'sk-local-SECRET-1';
const ROUTER_KEY = 'sk-or-SECRET-2';
const ANTHROPIC_KEY = 'sk-ant-SECRET-3';
const URL_TOKEN = 'tok-SECRET-4';
const OAUTH_TOKEN = 'oauth-SECRET-5'; // a claude.ai token in the environment: the SDK's own sign-in; not with the API key
const AUTH_TOKEN = 'auth-SECRET-6';
const seen: string[] = []; // every answer and output, scanned at the end

// --- No request may leave for a real service (in-process) ---
const realFetch = globalThis.fetch;
const elsewhere: string[] = [];
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input instanceof Request ? input.url : input);
  if (new URL(url).hostname === '127.0.0.1') return realFetch(input, init);
  elsewhere.push(url);
  throw new TypeError(`blocked in tests: ${url}`);
}) as typeof fetch;
for (const name of ['LOCAL_LLM_URL', 'LOCAL_LLM_KEY', 'LOCAL_LLM_HISTORY_TURNS', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'LLM_MAX_BUDGET_USD', 'LLM_MODEL', 'AI_ALLOWED_ORIGINS', 'BRIDGE_PORT', 'AI_PASSWORD', 'GEMINI_API_KEY', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'CODEX_PATH', 'CLI_TOOLS'])
  delete process.env[name];
process.env.CLAUDE_CODE_OAUTH_TOKEN = OAUTH_TOKEN;
process.env.ANTHROPIC_AUTH_TOKEN = AUTH_TOKEN;
process.env.CLAUDE_CODE_USE_BEDROCK = '1';

// --- A fake OpenAI-compatible server on 127.0.0.1 ---
interface Got { method: string; path: string; headers: http.IncomingHttpHeaders; body: any }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string>; delayMs?: number };
interface Fake { port: number; got: Got[]; models: () => Reply; chat: (body: any) => Reply; close: () => void }
function fakeServer(): Promise<Fake> {
  const f: Fake = {
    port: 0,
    got: [],
    models: () => ({ body: { object: 'list', data: [{ id: 'qwen3:14b' }, { id: 'llama3.3' }, { id: 'bad name' }, { id: '-x' }, { id: 42 }, null, { id: 'qwen3:14b' }] } }),
    chat: () => ({ body: { model: 'qwen3:14b-fake', choices: [{ message: { content: '{"orders":[]}' } }] } }),
    close: () => {},
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: any = text;
      try { body = JSON.parse(text); } catch { /* text */ }
      f.got.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body });
      const r = (req.url ?? '').split('?')[0].endsWith('/models') ? f.models() : f.chat(body);
      if (r.delayMs) await wait(r.delayMs);
      if (res.destroyed) return;
      res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json', ...r.headers });
      res.end(r.body === undefined ? undefined : typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      f.port = (server.address() as net.AddressInfo).port;
      f.close = () => { server.closeAllConnections(); server.close(); };
      resolve(f);
    })
  );
}

// A port on 127.0.0.1 where nothing listens
async function closedPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

// --- Raw HTTP/1.1, so the Host header, its absence and the request target can be anything ---
interface Res { status: number; headers: Record<string, string>; body: string; json: any; ms: number; error?: string }
function http1(port: number, text: string, opts: { timeout?: number; address?: string; then?: (s: net.Socket) => void } = {}): Promise<Res> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const s = net.connect(port, opts.address ?? '127.0.0.1');
    let data = Buffer.alloc(0);
    let done = false;
    const finish = (error?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      const raw = data.toString('utf8');
      const cut = raw.indexOf('\r\n\r\n');
      const head = cut < 0 ? raw : raw.slice(0, cut);
      const headers: Record<string, string> = {};
      for (const line of head.split('\r\n').slice(1)) {
        const i = line.indexOf(':');
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      const body = cut < 0 ? '' : raw.slice(cut + 4);
      let json: any = null;
      try { json = JSON.parse(body); } catch { /* not JSON */ }
      seen.push(raw);
      resolve({ status: Number(/^HTTP\/1\.[01] (\d+)/.exec(head)?.[1] ?? -1), headers, body, json, ms: Date.now() - t0, error });
    };
    const timer = setTimeout(() => finish('timeout'), opts.timeout ?? 6000);
    s.on('data', (c) => (data = Buffer.concat([data, c])));
    s.on('end', () => finish());
    s.on('close', () => finish());
    s.on('error', (e: NodeJS.ErrnoException) => finish(e.code ?? String(e)));
    s.on('connect', () => { s.write(text); opts.then?.(s); });
  });
}
interface Ask { method?: string; path?: string; host?: string | null; origin?: string; headers?: Record<string, string>; body?: string; timeout?: number }
function ask(port: number, a: Ask = {}): Promise<Res> {
  const lines = [`${a.method ?? 'GET'} ${a.path ?? '/api/bridge'} HTTP/1.1`];
  if (a.host !== null) lines.push(`Host: ${a.host ?? `127.0.0.1:${port}`}`);
  if (a.origin) lines.push(`Origin: ${a.origin}`);
  for (const [k, v] of Object.entries(a.headers ?? {})) lines.push(`${k}: ${v}`);
  if (a.body !== undefined) lines.push('Content-Type: application/json', `Content-Length: ${Buffer.byteLength(a.body)}`);
  lines.push('Connection: close');
  return http1(port, lines.join('\r\n') + '\r\n\r\n' + (a.body ?? ''), { timeout: a.timeout });
}
const DEMO = 'https://aakin21.github.io';
const llmBody = (matchId: string, prompt: string, model = 'local:qwen3:14b', side = 'west') =>
  JSON.stringify({ side, matchId, system: 'RULEBOOK', prompt, model });
const llm = (port: number, body: string, origin: string | null = DEMO, timeout?: number) =>
  ask(port, { method: 'POST', path: '/api/llm', origin: origin ?? undefined, body, timeout });

// --- A fake Agent SDK (in-process): records what each session is given; answers every prompt ---
function fakeSdk(source: (env: Record<string, string | undefined>) => string = (env) => (env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : 'none')) {
  const f = { created: 0, closed: 0, options: [] as any[], query: null as any };
  f.query = ({ prompt, options }: { prompt: AsyncIterable<any>; options: any }) => {
    f.created++;
    f.options.push(options);
    let closed = false;
    const env = options?.env ?? {};
    async function* run() {
      for await (const m of prompt) {
        if (closed) return;
        yield { type: 'system', subtype: 'init', apiKeySource: source(env), model: options.model };
        yield { type: 'result', subtype: 'success', is_error: false, result: `fake claude: ${m.message.content}`, total_cost_usd: 0.002, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { [options.model]: {} }, duration_api_ms: 7, num_turns: 1 };
      }
    }
    return Object.assign(run(), { close() { closed = true; f.closed++; } });
  };
  return f;
}

// --- The Vite plugin's handler, called in-process (as localllm.ts) ---
type Handler = (req: any, res: any, next: () => void) => void;
function pluginHandler(env: Record<string, string>): Handler {
  let h: Handler | null = null;
  llmPlugin(env).configureServer!({ middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) }, httpServer: { on() {} } } as any);
  return h!;
}
function callPlugin(h: Handler, body: string): Promise<{ status: number; json: any }> {
  const req: any = Readable.from([body]);
  Object.assign(req, { method: 'POST', url: '/', headers: { host: 'localhost:5173' }, destroy() {} });
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, writableEnded: false, setHeader() {}, on() {}, off() {} };
    res.end = (b?: string) => { res.writableEnded = true; resolve({ status: res.statusCode, json: b ? JSON.parse(b) : null }); };
    void h(req, res, () => resolve({ status: -2, json: null }));
  });
}

// --- The bundled file as a child process ---
interface Child { proc: ChildProcess; out: string; err: string; port: number | null; code: number | null; exited: Promise<number | null> }
// The bridge never opens a browser here (BRIDGE_OPEN=0) unless a case asks (`open`: then with the
// fake opener only, CASES 35.2)
function runFile(file: string, cwd: string, env: Record<string, string>, args: string[], until = /Press Ctrl\+C/, open = false): Promise<Child> {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [file, ...args], { cwd, env: { PATH: process.env.PATH ?? '', ...(open ? {} : { BRIDGE_OPEN: '0' }), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const c: Child = { proc, out: '', err: '', port: null, code: null, exited: null as any };
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const m = /Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(c.out);
      c.port = m ? Number(m[1]) : null;
      resolve(c);
    };
    c.exited = new Promise((r) => proc.on('exit', (code) => { c.code = code; seen.push(c.out, c.err); r(code); settle(); }));
    proc.stdout!.on('data', (d) => { c.out += d; if (until.test(c.out)) settle(); });
    proc.stderr!.on('data', (d) => (c.err += d));
    const timer = setTimeout(settle, 15000);
  });
}
// The child's exit code; killed (and -9) when it has not exited within `ms`, so a bridge that
// starts when it should not (a mutation) fails the check instead of holding the suite
async function exitOf(c: Child, ms = 8000): Promise<number | null> {
  const code = await Promise.race([c.exited, wait(ms).then(() => { c.proc.kill('SIGKILL'); return -9; })]);
  if (code === -9) c.code = -9;
  return code;
}
async function stopChild(c: Child): Promise<number | null> {
  if (c.code === null && c.proc.exitCode === null) c.proc.kill('SIGINT');
  return Promise.race([c.exited, wait(5000).then(() => { c.proc.kill('SIGKILL'); return -9; })]);
}
// An empty folder (no node_modules above it is expected: the SDK must not be found from there)
const temps: string[] = [];
function tempDir(name: string): string {
  // the real path: the child's working folder as it reports it (macOS: /var is /private/var)
  const d = realpathSync(mkdtempSync(join(os.tmpdir(), `bridge-${name}-`)));
  temps.push(d);
  return d;
}

async function main() {
  const srv = await fakeServer();
  const BASE = `http://127.0.0.1:${srv.port}/v1`;
  const bridges: Bridge[] = [];
  const start = async (env: Record<string, string>, sdkQuery: any = null, port = 0) => {
    const b = await startBridge({ port, env: { LOCAL_LLM_URL: BASE, ...env }, sdkQuery });
    bridges.push(b);
    return b;
  };

  // ===== Listening: 127.0.0.1 only =====
  const b = await start({ LOCAL_LLM_KEY: LOCAL_KEY, OPENROUTER_API_KEY: ROUTER_KEY });
  const P = b.port;
  check('B1 listens on 127.0.0.1 (a free port with port 0), its URL says so', P > 0 && b.url === `http://127.0.0.1:${P}`, b.url);
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (lan) {
    const r = await http1(P, `GET /api/bridge HTTP/1.1\r\nHost: 127.0.0.1:${P}\r\n\r\n`, { address: lan.address, timeout: 3000 });
    check('B2 not reachable through a network interface (this computer\'s own LAN address is refused)', r.error === 'ECONNREFUSED', `${lan.address}: ${r.error ?? r.status}`);
  } else console.log('SKIP  B2 (no network interface with an IPv4 address)');
  const v6 = await http1(P, `GET /api/bridge HTTP/1.1\r\nHost: [::1]:${P}\r\n\r\n`, { address: '::1', timeout: 3000 });
  check('B3 not listening on [::1] or 0.0.0.0/:: either', v6.error === 'ECONNREFUSED' || v6.error === 'EADDRNOTAVAIL', String(v6.error ?? v6.status));

  // ===== A whole /api/llm round =====
  srv.got.length = 0;
  let r = await llm(P, llmBody(mid(), 'REPORT 1'));
  let r2: Res;
  const chat = srv.got.find((g) => g.path.startsWith('/v1/chat/completions'));
  check('R1 a whole round: 200, the fake server\'s answer, the model id', r.status === 200 && r.json?.text === '{"orders":[]}' && r.json?.model === 'local:qwen3:14b' && Array.isArray(r.json?.modelIds), `${r.status} ${r.body.slice(0, 200)}`);
  check('R2 the fake server got the rulebook and report, the model\'s name and LOCAL_LLM_KEY as Bearer', chat?.method === 'POST' && chat.body?.model === 'qwen3:14b' && chat.body?.messages?.[0]?.content === 'RULEBOOK' && chat.body?.messages?.[1]?.content === 'REPORT 1' && chat.headers.authorization === `Bearer ${LOCAL_KEY}`, JSON.stringify(chat?.body ?? null).slice(0, 200));
  check('R3 the demo\'s origin gets CORS headers on the answer, and no-sniff', r.headers['access-control-allow-origin'] === DEMO && r.headers.vary === 'Origin' && r.headers['access-control-expose-headers'] === 'x-ai-access' && r.headers['x-content-type-options'] === 'nosniff', JSON.stringify(r.headers));

  // ===== Origins =====
  srv.got.length = 0;
  r = await llm(P, llmBody(mid(), 'R'), 'http://localhost:5173');
  check('G1 a page on this computer (http://localhost:5173, npm run dev) may call, with CORS', r.status === 200 && r.headers['access-control-allow-origin'] === 'http://localhost:5173', `${r.status} ${r.headers['access-control-allow-origin']}`);
  r = await llm(P, llmBody(mid(), 'R'), 'http://127.0.0.1:4173');
  r2 = await llm(P, llmBody(mid(), 'R'), 'http://[::1]:8080');
  check('G2 ... 127.0.0.1 and [::1] pages too, any port', r.status === 200 && r2.status === 200 && r2.headers['access-control-allow-origin'] === 'http://[::1]:8080', `${r.status} ${r2.status}`);
  r = await llm(P, llmBody(mid(), 'R'), null);
  check('G3 no Origin (curl, a program on this computer) passes, without CORS headers', r.status === 200 && !r.headers['access-control-allow-origin'], String(r.status));
  srv.got.length = 0;
  const foreign = ['https://evil.example', 'null', 'http://localhost.evil.example:5173', 'https://aakin21.github.io.evil.example', 'http://127.0.0.1.nip.io:5173', 'https://AAKIN21.github.io:444', 'file://', 'http://localhost:5173/path'];
  const refused: string[] = [];
  for (const origin of foreign) {
    r = await llm(P, llmBody(mid(), 'R'), origin);
    if (!(r.status === 403 && r.headers['x-ai-access'] === 'denied' && !r.headers['access-control-allow-origin'] && r.headers.connection === 'close')) refused.push(`${origin}: ${r.status}`);
  }
  check('G4 another site\'s Origin is refused (403, x-ai-access: denied, no CORS, connection closed): evil, null, look-alike names and ports', refused.length === 0, refused.join(', '));
  check('G5 ... and nothing of it reached the model\'s server', srv.got.length === 0, String(srv.got.length));
  const bo = await start({ AI_ALLOWED_ORIGINS: 'https://example.org, https://other.example' });
  r = await llm(bo.port, llmBody(mid(), 'R'), 'https://example.org');
  r2 = await llm(bo.port, llmBody(mid(), 'R'), DEMO);
  check('G6 AI_ALLOWED_ORIGINS replaces the demo\'s origin: the listed site passes, the demo is refused', r.status === 200 && r.headers['access-control-allow-origin'] === 'https://example.org' && r2.status === 403, `${r.status} ${r2.status}`);

  // ===== Host (DNS rebinding) =====
  const hostCases: Array<[string | null, boolean]> = [
    [`127.0.0.1:${P}`, true], [`localhost:${P}`, true], [`[::1]:${P}`, true],
    [`evil.example:${P}`, false], [`127.0.0.1`, false], [`localhost`, false], [`127.0.0.1:${P + 1}`, false], [`LOCALHOST:${P}`, false],
    [`localhost.:${P}`, false], [`127.0.0.1.nip.io:${P}`, false], [`127.1:${P}`, false], [`0.0.0.0:${P}`, false], [`localhost:${P}0`, false], [null, false], ['', false],
  ];
  const hostWrong: string[] = [];
  for (const [host, ok] of hostCases) {
    r = await ask(P, { host, origin: DEMO });
    // HTTP/1.1 without Host: Node's own 400 (requireHostHeader) before the bridge sees it
    const good = ok ? r.status === 200 : host === null ? r.status === 400 : r.status === 403 && r.headers['x-ai-access'] === 'denied' && r.json?.error?.includes('localhost or 127.0.0.1');
    if (!good) hostWrong.push(`${JSON.stringify(host)}: ${r.status}`);
  }
  check('H1 only Host localhost / 127.0.0.1 / [::1] with the bridge\'s port passes; a rebinding name, no port, another port, case, a trailing dot, no Host: 403', hostWrong.length === 0, hostWrong.join(', '));
  srv.got.length = 0;
  r = await ask(P, { method: 'POST', path: '/api/llm', host: `rebind.example:${P}`, origin: `http://rebind.example:${P}`, body: llmBody(mid(), 'R') });
  check('H2 a DNS-rebinding page (same origin as its own Host) cannot post a report', r.status === 403 && srv.got.length === 0, String(r.status));
  r = await http1(P, `GET /api/bridge HTTP/1.0\r\n\r\n`);
  check('H3 HTTP/1.0 without Host: 403', r.status === 403, String(r.status));

  // ===== Preflight =====
  const pre = (origin: string, path = '/api/llm', extra: Record<string, string> = {}) =>
    ask(P, { method: 'OPTIONS', path, origin, headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,ngrok-skip-browser-warning,x-ai-key', ...extra } });
  r = await pre(DEMO);
  const allowH = (r.headers['access-control-allow-headers'] ?? '').toLowerCase();
  check('P1 the demo\'s preflight: 204, its origin, POST, every header the page sends (aiHeaders: Content-Type, ngrok-skip-browser-warning, x-ai-key)', r.status === 204 && r.headers['access-control-allow-origin'] === DEMO && /\bpost\b/i.test(r.headers['access-control-allow-methods'] ?? '') && ['content-type', 'ngrok-skip-browser-warning', 'x-ai-key'].every((h) => allowH.includes(h)), JSON.stringify(r.headers));
  check('P2 ... no Private Network Access answer when the browser does not ask', r.headers['access-control-allow-private-network'] === undefined);
  r = await pre(DEMO, '/api/llm', { 'Access-Control-Request-Private-Network': 'true' });
  check('P3 a preflight that also asks for Private Network Access (older Chrome) is answered as any other, without Access-Control-Allow-Private-Network (replaced by Local Network Access, never enforced; Chrome: do not add it)', r.status === 204 && r.headers['access-control-allow-origin'] === DEMO && r.headers['access-control-allow-private-network'] === undefined, JSON.stringify(r.headers));
  r = await pre('https://evil.example', '/api/llm', { 'Access-Control-Request-Private-Network': 'true' });
  check('P4 another site\'s preflight: no CORS and no Private Network Access headers (the browser then sends nothing)', !r.headers['access-control-allow-origin'] && !r.headers['access-control-allow-private-network'] && !r.headers['access-control-allow-headers'], `${r.status} ${JSON.stringify(r.headers)}`);
  r = await ask(P, { method: 'OPTIONS', path: '/api/bridge', origin: 'http://localhost:5173', headers: { 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type,ngrok-skip-browser-warning' } });
  check('P5 the status endpoint\'s preflight (GET with the page\'s headers) from a page on this computer', r.status === 204 && r.headers['access-control-allow-origin'] === 'http://localhost:5173', String(r.status));
  r = await ask(P, { method: 'OPTIONS', path: '/api/llm', host: `evil.example:${P}`, origin: DEMO });
  check('P6 a preflight with a wrong Host is refused before CORS', r.status === 403 && !r.headers['access-control-allow-origin'], String(r.status));

  // ===== Methods and paths =====
  const routes: Array<[string, string, number, RegExp?]> = [
    ['GET', '/api/llm', 405, /POST only/], ['PUT', '/api/llm', 405], ['POST', '/api/bridge', 405, /GET only/], ['DELETE', '/api/bridge', 405],
    ['GET', '/api/jev', 405, /only POST/], ['POST', '/api/jev', 404, /^Jev is not available through the AI bridge, which serves the LLM only: choose "LLM"/],
    ['POST', '/api/snap', 404, /^SubQ Snap is not available through the AI bridge/], ['GET', '/', 404], ['GET', '/index.html', 404], ['POST', '/api/llm/', 404],
    ['POST', '/API/llm', 404], ['GET', '/api/bridge/', 404], ['GET', '/api/x/../bridge', 404], ['POST', `http://127.0.0.1:${P}/api/llm`, 404], ['GET', '/api/bridge?x=1', 200],
  ];
  const routeWrong: string[] = [];
  for (const [method, path, status, text] of routes) {
    r = await ask(P, { method, path, origin: DEMO, body: method === 'POST' ? '{}' : undefined });
    if (r.status !== status || (text && !text.test(r.json?.error ?? ''))) routeWrong.push(`${method} ${path}: ${r.status} ${r.body.slice(0, 80)}`);
  }
  check('M1 methods and paths: /api/llm POST only (405), /api/bridge GET only, Jev and Snap 404 with what to choose instead, exact paths only (case, trailing slash, dot segments, absolute target: 404), a query allowed', routeWrong.length === 0, routeWrong.join(' | '));
  r = await ask(P, { method: 'POST', path: '/api/jev', origin: DEMO, body: '{"x":1}' });
  check('M2 the decision models\' 404 carries CORS (the page reads its message) and fits the panel\'s 200 characters', r.status === 404 && r.headers['access-control-allow-origin'] === DEMO && r.json.error.length <= 200, `${r.json?.error?.length}`);

  // ===== Body limits, as the dev server =====
  r = await ask(P, { method: 'POST', path: '/api/llm', origin: DEMO, body: 'x'.repeat(1_200_000), timeout: 8000 });
  check('L1 a 1.2 MB body gets 413', r.status === 413, `${r.status} ${r.body.slice(0, 80)}`);
  {
    // chunked, no Content-Length: counted while it comes
    const big = 'y'.repeat(300_000);
    const res = await http1(P, `POST /api/llm HTTP/1.1\r\nHost: 127.0.0.1:${P}\r\nOrigin: ${DEMO}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n`, {
      timeout: 8000,
      then: (s) => { for (let i = 0; i < 5; i++) s.write(`${big.length.toString(16)}\r\n${big}\r\n`); s.write('0\r\n\r\n'); },
    });
    check('L2 a chunked body over 1 MB gets 413', res.status === 413, String(res.status));
  }
  r = await llm(P, '{not json');
  r2 = await llm(P, JSON.stringify({ side: 'north', matchId: 'm', system: 's', prompt: 'p' }));
  const r3 = await llm(P, llmBody(mid(), 'R', 'gpt-x'));
  check('L3 not JSON, an unknown side, an unknown model: 400', r.status === 400 && r2.status === 400 && r3.status === 400 && /unknown model/.test(r3.json?.error ?? ''), `${r.status} ${r2.status} ${r3.status}`);
  // 8 bodies being read at once at most (a bridge of its own: the counter is per endpoint)
  const bb = await start({});
  const partial: net.Socket[] = [];
  for (let i = 0; i < 8; i++) {
    const s = net.connect(bb.port, '127.0.0.1');
    s.on('error', () => {});
    s.write(`POST /api/llm HTTP/1.1\r\nHost: 127.0.0.1:${bb.port}\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"side":`);
    partial.push(s);
  }
  await wait(300);
  r = await llm(bb.port, llmBody(mid(), 'R'));
  check('L4 a ninth body while eight are being read: 503 with Retry-After: 5', r.status === 503 && r.headers['retry-after'] === '5', `${r.status} ${JSON.stringify(r.headers)}`);
  for (const s of partial) s.destroy();
  // A stalled body: 408 after 30 s (another bridge; awaited at the end)
  const bs = await start({});
  const stalled = http1(bs.port, `POST /api/llm HTTP/1.1\r\nHost: 127.0.0.1:${bs.port}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"side":"w`, { timeout: 40000 });

  // ===== GET /api/bridge =====
  // Codex as this computer has it (2026-11-22, CASES 35.1: the installed codex CLI, found on PATH)
  const runnerHere = codexRunner(process.env, 'the bridge');
  const codexWayHere = typeof runnerHere === 'string' ? { available: false, reason: runnerHere } : { available: true };
  srv.got.length = 0;
  r = await ask(P, { origin: DEMO });
  const modelsReq = srv.got.find((g) => g.path === '/v1/models');
  check('S1 status: bridge, version, local models listed (names a model id may have, once each), OpenRouter key set; Claude, Codex and Gemini off (no SDKs, no key), no commands of its own (2026-11-22: codex, gemini, custom added)', r.status === 200 && r.json?.bridge === true && r.json?.version === BRIDGE_VERSION && JSON.stringify(r.json?.llm) === JSON.stringify({ claude: false, codex: codexWayHere, gemini: false, local: { url: `http://127.0.0.1:${srv.port}`, models: ['qwen3:14b', 'llama3.3'] }, openrouter: true, custom: [] }), r.body);
  check('S2 ... asked GET <base>/models with LOCAL_LLM_KEY as Bearer; answered with Cache-Control: no-store and CORS', modelsReq?.method === 'GET' && modelsReq.headers.authorization === `Bearer ${LOCAL_KEY}` && r.headers['cache-control'] === 'no-store' && r.headers['access-control-allow-origin'] === DEMO, JSON.stringify(modelsReq?.headers ?? null));
  const statusOf = async (env: Record<string, string>) => {
    const x = await start(env);
    const t0 = Date.now();
    const res = await ask(x.port, { origin: DEMO, timeout: 8000 });
    return { ...res, ms: Date.now() - t0 };
  };
  let s = await statusOf({ LOCAL_LLM_URL: `${BASE}/chat/completions?token=${URL_TOKEN}` });
  check('S3 LOCAL_LLM_URL as a chat address with a query: models from <API base>/models; url is the origin only (no path, no query)', s.json?.llm?.local?.url === `http://127.0.0.1:${srv.port}` && s.json?.llm?.local?.models?.length === 2 && srv.got.some((g) => g.path === `/v1/models?token=${URL_TOKEN}`), s.body);
  s = await statusOf({ LOCAL_LLM_URL: `http://127.0.0.1:${await closedPort()}/v1` });
  check('S4 the local server down: models null, quickly', s.status === 200 && s.json?.llm?.local?.models === null && typeof s.json?.llm?.local?.url === 'string' && s.ms < 1500, `${s.ms} ms ${s.body}`);
  srv.models = () => ({ body: { data: [{ id: 'late' }] }, delayMs: 4000 });
  s = await statusOf({});
  check('S5 a server that does not answer within 2 s: models null after ~2 s', s.json?.llm?.local?.models === null && s.ms >= 1800 && s.ms < 3500, `${s.ms} ms`);
  const wrongReplies: Array<[string, Reply]> = [
    ['404', { status: 404, body: { error: 'not found' } }],
    ['not JSON', { body: '<html>' }],
    ['no data', { body: { models: [{ name: 'x' }] } }],
    ['over 1 MB', { body: { data: [{ id: 'x' }], pad: 'p'.repeat(1_100_000) } }],
    ['a redirect', { status: 302, headers: { Location: `http://127.0.0.1:${srv.port}/elsewhere/models` }, body: '' }],
  ];
  const wrongOut: string[] = [];
  for (const [name, reply] of wrongReplies) {
    srv.models = () => reply;
    srv.got.length = 0;
    s = await statusOf({});
    if (s.json?.llm?.local?.models !== null || srv.got.some((g) => g.path.startsWith('/elsewhere'))) wrongOut.push(`${name}: ${s.body.slice(0, 100)}`);
  }
  check('S6 a 404, a page, another JSON shape, an answer over 1 MB, a redirect (not followed): models null', wrongOut.length === 0, wrongOut.join(' | '));
  srv.models = () => ({ body: { data: [] } });
  s = await statusOf({});
  check('S7 a server without models: an empty list (not null)', JSON.stringify(s.json?.llm?.local?.models) === '[]', s.body);
  srv.models = () => ({ body: { object: 'list', data: [{ id: 'qwen3:14b' }, { id: 'llama3.3' }] } });
  s = await statusOf({ LOCAL_LLM_URL: 'ftp://127.0.0.1/v1' });
  r2 = await llm(bridges[bridges.length - 1].port, llmBody(mid(), 'R'));
  check('S8 a LOCAL_LLM_URL that cannot work: url and models null; a local request says what to fix and to restart the bridge', s.json?.llm?.local?.url === null && s.json?.llm?.local?.models === null && r2.status === 500 && r2.json?.retryable === false && /restart the bridge after changing it\.$/.test(r2.json?.error ?? ''), `${s.body} ${r2.body}`);
  s = await statusOf({ LOCAL_LLM_KEY: 'sk-bad\nkey-SECRET', OPENROUTER_API_KEY: 'or-bad“key-SECRET' });
  check('S9 keys a header cannot carry: models not asked (null), OpenRouter false', s.json?.llm?.local?.models === null && s.json?.llm?.openrouter === false, s.body);
  s = await statusOf({ OPENROUTER_API_KEY: '   ' });
  check('S10 OPENROUTER_API_KEY of spaces: false', s.json?.llm?.openrouter === false);
  const allKeys = await statusOf({ LOCAL_LLM_KEY: LOCAL_KEY, OPENROUTER_API_KEY: ROUTER_KEY, ANTHROPIC_API_KEY: ANTHROPIC_KEY, LOCAL_LLM_URL: `${BASE}?token=${URL_TOKEN}` });
  check('S11 with every key set: the status names none of them (only booleans and the origin)', !allKeys.body.includes(SECRET) && !JSON.stringify(allKeys.headers).includes(SECRET) && allKeys.json?.llm?.openrouter === true, allKeys.body);

  // ===== Claude: through the Agent SDK, on the sign-in or with ANTHROPIC_API_KEY (2026-11-22) =====
  // Before 2026-11-22 only with the key (C1, C7 then checked the refusal); the author lifted it
  let sdk = fakeSdk();
  process.env.OPENROUTER_API_KEY = ROUTER_KEY; // the bridge's other keys, in its own environment too
  process.env.LOCAL_LLM_KEY = LOCAL_KEY;
  let bc = await start({}, sdk.query);
  r = await ask(bc.port, { origin: DEMO });
  r2 = await llm(bc.port, llmBody(mid(), 'PROMPT C1', 'sonnet'));
  let opt = sdk.options[0];
  check('C1 SDK present, no ANTHROPIC_API_KEY: claude true; a Claude model answers through the SDK on the Claude Code sign-in (no ANTHROPIC_API_KEY in its environment, the claude.ai token and the user\'s own Claude settings left as they are)', r.json?.llm?.claude === true && r2.status === 200 && r2.json?.text === 'fake claude: PROMPT C1' && sdk.created === 1 && !('ANTHROPIC_API_KEY' in opt.env) && opt.env.CLAUDE_CODE_OAUTH_TOKEN === OAUTH_TOKEN && opt.env.CLAUDE_CODE_USE_BEDROCK === '1', `${r2.body} ${Object.keys(opt?.env ?? {}).filter((k) => /ANTHROPIC|CLAUDE/.test(k)).join(',')}`);
  check('C1b ... the bridge\'s other keys (OPENROUTER_API_KEY, LOCAL_LLM_KEY, set in its environment) never reach the Claude Code process', !('OPENROUTER_API_KEY' in opt.env) && !('LOCAL_LLM_KEY' in opt.env) && !JSON.stringify(opt.env).includes(ROUTER_KEY) && !JSON.stringify(opt.env).includes(LOCAL_KEY), Object.keys(opt.env).join(','));
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.LOCAL_LLM_KEY;
  bc = await start({ ANTHROPIC_API_KEY: ANTHROPIC_KEY }, null);
  r = await ask(bc.port, { origin: DEMO });
  r2 = await llm(bc.port, llmBody(mid(), 'R', 'opus'));
  check('C2 the SDK missing (with or without a key): claude false; "need the Claude Agent SDK", not retryable', r.json?.llm?.claude === false && r2.status === 500 && r2.json?.retryable === false && r2.json?.error === SDK_MISSING, r2.body);
  sdk = fakeSdk();
  bc = await start({ ANTHROPIC_API_KEY: 'sk-ant-bad\nkey-SECRET' }, sdk.query);
  r = await ask(bc.port, { origin: DEMO });
  r2 = await llm(bc.port, llmBody(mid(), 'R', 'haiku'));
  check('C3 a key a header cannot carry: claude false, the fixed message (the key never echoed), the SDK not called', r.json?.llm?.claude === false && r2.json?.error === CLAUDE_BAD_KEY && sdk.created === 0, r2.body);
  sdk = fakeSdk();
  bc = await start({ ANTHROPIC_API_KEY: `  ${ANTHROPIC_KEY} ` }, sdk.query);
  r = await ask(bc.port, { origin: DEMO });
  r2 = await llm(bc.port, llmBody(mid(), 'PROMPT C4', 'sonnet'));
  opt = sdk.options[0];
  check('C4 key and SDK: claude true; a Claude model answers through the SDK (pinned model, cost from the result)', r.json?.llm?.claude === true && r2.status === 200 && r2.json?.text === 'fake claude: PROMPT C4' && opt?.model === 'claude-sonnet-5-5' && r2.json?.costUsd === 0.002, r2.body);
  check('C5 with the key the Claude Code process gets it (trimmed) as ANTHROPIC_API_KEY, and none of the credentials ranked above it or the claude.ai token (CLAUDE_CODE_USE_BEDROCK, ANTHROPIC_AUTH_TOKEN, CLAUDE_CODE_OAUTH_TOKEN, all set here)', opt?.env?.ANTHROPIC_API_KEY === ANTHROPIC_KEY && !('CLAUDE_CODE_OAUTH_TOKEN' in opt.env) && !('ANTHROPIC_AUTH_TOKEN' in opt.env) && !('CLAUDE_CODE_USE_BEDROCK' in opt.env), Object.keys(opt?.env ?? {}).filter((k) => /ANTHROPIC|CLAUDE/.test(k)).join(','));
  check('C6 ... the session stays lean as on the dev server (auto memory off, no tools, no settings, no MCP servers but its own) and keeps the rest of the environment', opt?.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY === '1' && Array.isArray(opt?.tools) && opt.tools.length === 0 && Array.isArray(opt?.settingSources) && opt.settingSources.length === 0 && opt.strictMcpConfig === true && opt.env.PATH === process.env.PATH);
  sdk = fakeSdk(() => 'none');
  bc = await start({}, sdk.query);
  const m6 = mid();
  r2 = await llm(bc.port, llmBody(m6, 'R', 'sonnet'));
  const again = await llm(bc.port, llmBody(m6, 'R2', 'sonnet'));
  check('C7 a session that reports a sign-in (apiKeySource "none") is no longer stopped: both reports answered by one session', r2.status === 200 && again.status === 200 && again.json?.text === 'fake claude: R2' && sdk.created === 1 && sdk.closed === 0, `${r2.body} ${again.body} created ${sdk.created} closed ${sdk.closed}`);
  {
    const d = tempDir('claudefile');
    writeFileSync(join(d, '.env.local'), `ANTHROPIC_API_KEY="${ANTHROPIC_KEY}-file"\nLOCAL_LLM_URL=${BASE}\n`);
    const settings = loadSettings(d, {});
    sdk = fakeSdk();
    bc = await start(settings.env, sdk.query);
    r2 = await llm(bc.port, llmBody(mid(), 'R', 'sonnet'));
    check('C8 a key from .env.local (not in the process\'s environment) reaches the Claude Code process', r2.status === 200 && sdk.options[0]?.env?.ANTHROPIC_API_KEY === `${ANTHROPIC_KEY}-file` && process.env.ANTHROPIC_API_KEY === undefined, r2.body);
  }

  // ===== The Vite plugin's path is unchanged =====
  {
    const ph = pluginHandler({ LOCAL_LLM_URL: BASE });
    const viaPlugin = await callPlugin(ph, llmBody(mid(), 'SAME'));
    const viaBridge = await llm((await start({})).port, llmBody(mid(), 'SAME'));
    const strip = (j: any) => JSON.stringify({ ...j, latencyMs: 0, apiMs: 0 });
    check('V1 the same local request through the Vite plugin and through the bridge: the same answer', viaPlugin.status === 200 && viaBridge.status === 200 && strip(viaPlugin.json) === strip(viaBridge.json), `${strip(viaPlugin.json)} vs ${strip(viaBridge.json)}`);
    const p2 = await callPlugin(ph, llmBody(mid(), 'R', 'openrouter:google/gemini-3.8-flash'));
    const b2 = await llm((await start({})).port, llmBody(mid(), 'R', 'openrouter:google/gemini-3.8-flash'));
    check('V2 messages say what to restart: "the dev server" from the plugin, "the bridge" from the bridge', p2.json?.error === 'Set OPENROUTER_API_KEY in .env.local and restart the dev server.' && b2.json?.error === 'Set OPENROUTER_API_KEY in .env.local and restart the bridge.', `${p2.json?.error} | ${b2.json?.error}`);
    const p3 = await callPlugin(ph, llmBody(mid(), 'R', 'sonnet'));
    check('V3 the dev server still runs Claude through the SDK it imports, without any key (the stub SDK is reached and throws)', p3.status === 500 && p3.json?.error === 'the Agent SDK must not be called in tests', JSON.stringify(p3.json));
  }

  // ===== The dev server's GET /api/bridge (2026-11-22): the same status for the page it serves =====
  {
    // The two plugins as vite.config.ts mounts them: the guard first, then /api/llm and its status
    // sharing one endpoint; a connect-like router (the mount path taken off the URL, any case)
    const devServer = async (env: Record<string, string>) => {
      const endpoint = devLlmEndpoint(env);
      const mounts: Array<[string, Handler]> = [];
      const use = (a: any, b?: any) => mounts.push(b ? [a, b] : ['', a]);
      llmPlugin(env, endpoint).configureServer!({ middlewares: { use }, httpServer: { on() {} } } as any);
      const llmMounts = mounts.length;
      llmStatusPlugin(env, endpoint).configureServer!({ middlewares: { use }, httpServer: { on() {} } } as any);
      const guard = aiAccess(env);
      const server = http.createServer((req, res) => guard(req, res, () => {
        const url = req.url ?? '/';
        for (const [path, h] of mounts) {
          const rest = url.slice(path.length);
          if (url.toLowerCase().startsWith(path.toLowerCase()) && (rest === '' || rest[0] === '/' || rest[0] === '?')) {
            req.url = rest === '' || rest[0] === '?' ? `/${rest}` : rest;
            return void h(req, res, () => undefined);
          }
        }
        res.statusCode = 404;
        res.end('no route');
      }));
      await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
      const port = (server.address() as net.AddressInfo).port;
      return { port, llmMounts, paths: mounts.map(([p]) => p), close: () => { endpoint.close(); server.closeAllConnections(); server.close(); } };
    };
    const env = { LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: LOCAL_KEY, OPENROUTER_API_KEY: ROUTER_KEY };
    const dev = await devServer(env);
    check('V4 llmPlugin still mounts one handler (/api/llm), the status plugin another (/api/bridge): the suites that take "the plugin\'s handler" still get /api/llm\'s', dev.llmMounts === 1 && JSON.stringify(dev.paths) === '["/api/llm","/api/bridge"]', JSON.stringify(dev.paths));
    srv.got.length = 0;
    const st = await ask(dev.port, { host: `localhost:${dev.port}` });
    seen.push(st.body, JSON.stringify(st.headers));
    const viaBridge = await ask((await start({ LOCAL_LLM_KEY: LOCAL_KEY, OPENROUTER_API_KEY: ROUTER_KEY })).port, { origin: DEMO });
    // Claude (the dev server imports the SDK) and the server's name in Codex's reason differ
    const same = (j: any) => JSON.stringify({ ...j, claude: null, codex: { available: j?.codex?.available, reason: String(j?.codex?.reason).replace('the dev server', 'the bridge') } });
    check('V5 the dev server answers GET /api/bridge (a page of this site, no Origin): bridge false, the version, the same llm as a bridge on the same settings (but Claude: on, the SDK it imports), no-store, nosniff', st.status === 200 && st.json?.bridge === false && st.json?.version === BRIDGE_VERSION && st.json?.llm?.claude === true && same(st.json?.llm) === same(viaBridge.json?.llm) && JSON.stringify(st.json?.llm?.local?.models) === '["qwen3:14b","llama3.3"]' && st.headers['cache-control'] === 'no-store' && st.headers['x-content-type-options'] === 'nosniff' && srv.got.some((g) => g.path === '/v1/models'), `${st.body} | ${viaBridge.body}`);
    check('V6 ... nothing secret in it (booleans for the keys, the local server\'s origin only)', !st.body.includes(SECRET) && !JSON.stringify(st.headers).includes(SECRET) && st.json?.llm?.openrouter === true && st.json?.llm?.local?.url === `http://127.0.0.1:${srv.port}`, st.body);
    const post = await ask(dev.port, { method: 'POST', host: `localhost:${dev.port}`, body: '{}' });
    const deeper = await ask(dev.port, { path: '/api/bridge/x', host: `localhost:${dev.port}` });
    const query = await ask(dev.port, { path: '/api/bridge?x=1', host: `localhost:${dev.port}` });
    check('V7 GET only (POST: 405, Allow: GET); /api/bridge/<more>: 404; a query allowed (as the bridge\'s paths)', post.status === 405 && post.headers.allow === 'GET' && deeper.status === 404 && query.status === 200 && query.json?.bridge === false, `${post.status} ${deeper.status} ${query.status}`);
    srv.got.length = 0;
    const tunnelNoPw = await ask(dev.port, { host: 'abc.trycloudflare.com' });
    const foreignSite = await ask(dev.port, { host: `localhost:${dev.port}`, origin: 'https://evil.example' });
    check('V8 behind the access guard: through a tunnel without AI_PASSWORD set: 503 (denied), another site\'s Origin: 403; the local server was not asked for either', tunnelNoPw.status === 503 && tunnelNoPw.headers['x-ai-access'] === 'denied' && foreignSite.status === 403 && foreignSite.headers['x-ai-access'] === 'denied' && !srv.got.some((g) => g.path === '/v1/models'), `${tunnelNoPw.status} ${foreignSite.status} ${srv.got.length}`);
    dev.close();
    const devPw = await devServer({ ...env, AI_PASSWORD: 'pw-SECRET-7' });
    const wrongPw = await ask(devPw.port, { host: 'abc.trycloudflare.com', origin: DEMO, headers: { 'x-ai-key': 'nope' } });
    const rightPw = await ask(devPw.port, { host: 'abc.trycloudflare.com', origin: DEMO, headers: { 'x-ai-key': 'pw-SECRET-7' } });
    seen.push(rightPw.body, JSON.stringify(rightPw.headers));
    check('V9 through a tunnel with AI_PASSWORD: a wrong key 401; the right one: the status, with the demo\'s CORS headers (the online demo asks it with ?ai=<tunnel>&key=…)', wrongPw.status === 401 && rightPw.status === 200 && rightPw.json?.bridge === false && rightPw.headers['access-control-allow-origin'] === DEMO, `${wrongPw.status} ${rightPw.status}`);
    devPw.close();
    const viteSrc = readFileSync(join(REPO, 'vite.config.ts'), 'utf8');
    check('V10 vite.config.ts mounts the guard first, then /api/llm and its status on one endpoint', /plugins: \[\s*aiAccessPlugin\(env\),\s*llmPlugin\(env, llm\),\s*llmStatusPlugin\(env, llm\),/.test(viteSrc) && /const llm = devLlmEndpoint\(env\);/.test(viteSrc));
  }

  // ===== Settings, port, link =====
  {
    const d = tempDir('settings');
    writeFileSync(join(d, '.env.local'), [
      '# comment', `LOCAL_LLM_URL=http://127.0.0.1:1/v1`, `OPENROUTER_API_KEY='${ROUTER_KEY}'`, 'LLM_MODEL=opus # a comment',
      'TYPESAFE_API_KEY=ts-SECRET', 'AI_PASSWORD=pw-SECRET', 'BRIDGE_PORT=9123', 'export LOCAL_LLM_HISTORY_TURNS=5',
    ].join('\n'));
    const st = loadSettings(d, { LOCAL_LLM_URL: BASE, PATH: '/bin' });
    check('CF1 .env.local read (quotes, comments); only the bridge\'s settings kept (no TYPESAFE_API_KEY, AI_PASSWORD, PATH)', st.file === join(d, '.env.local') && st.env.OPENROUTER_API_KEY === ROUTER_KEY && st.env.LLM_MODEL === 'opus' && st.env.BRIDGE_PORT === '9123' && !('TYPESAFE_API_KEY' in st.env) && !('AI_PASSWORD' in st.env) && !('PATH' in st.env), JSON.stringify(Object.keys(st.env)));
    check('CF2 the environment wins over .env.local for the same setting (as Vite\'s loadEnv)', st.env.LOCAL_LLM_URL === BASE);
    const none = loadSettings(tempDir('nofile'), { OPENROUTER_API_KEY: 'x' });
    check('CF3 no .env.local: the environment alone, no problem reported', none.file === null && none.problem === null && none.env.OPENROUTER_API_KEY === 'x');
    const dd = tempDir('dirfile');
    mkdirSync(join(dd, '.env.local'));
    const bad = loadSettings(dd, {});
    check('CF4 a .env.local that cannot be read (a folder): said, not thrown', bad.file === null && /could not be read/.test(bad.problem ?? ''), String(bad.problem));
    const ports = ['0', '1', '8642', '65535', ' 80 '].map(parsePort);
    const notPorts = ['65536', '-1', '1e3', '', 'abc', '80.0', '0x50', '123456'].map(parsePort);
    check('CF5 ports: 0–65535 as plain numbers only', JSON.stringify(ports) === '[0,1,8642,65535,80]' && notPorts.every((p) => p === null), JSON.stringify(notPorts));
    check('CF6 the default port is not Vite\'s', DEFAULT_BRIDGE_PORT === 8642 && DEFAULT_BRIDGE_PORT !== 5173 && DEFAULT_BRIDGE_PORT !== 5174);
    check('CF7 the demo link: the published demo with ?ai=<bridge>, none when AI_ALLOWED_ORIGINS leaves the demo out', demoLink({}, 'http://127.0.0.1:8642') === `${DEMO_URL}?ai=http://127.0.0.1:8642` && DEMO_URL === 'https://aakin21.github.io/2D-Battle-Simulation/' && demoLink({ AI_ALLOWED_ORIGINS: 'https://example.org' }, 'x') === null);
  }

  // ===== The bundled file, with plain node =====
  const build = spawnSync('npm', ['run', 'bridge:build', '--silent'], { cwd: REPO, encoding: 'utf8' });
  const bundle = join(REPO, 'dist-bridge/ai-bridge.mjs');
  check('X0 npm run bridge:build makes dist-bridge/ai-bridge.mjs, one small file (the SDK left out: loaded at run time when it is there)', build.status === 0 && existsSync(bundle) && readFileSync(bundle, 'utf8').includes('import("@anthropic-ai/claude-agent-sdk")') && statSync(bundle).size < 200_000, `${build.stderr} ${existsSync(bundle) ? statSync(bundle).size : 'none'}`);
  const empty = tempDir('empty');
  copyFileSync(bundle, join(empty, 'ai-bridge.mjs'));
  // PATH without a codex (the bundle is run by node's own path; only Codex is looked for on PATH)
  const noCodex = tempDir('nocodex');
  const childEnv = { PATH: noCodex, LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: LOCAL_KEY, OPENROUTER_API_KEY: ROUTER_KEY, ANTHROPIC_API_KEY: ANTHROPIC_KEY, CLAUDE_CODE_OAUTH_TOKEN: OAUTH_TOKEN };
  let c = await runFile('ai-bridge.mjs', empty, childEnv, ['--port', '0']);
  check('X1 the bundled file runs with plain node in an empty folder (no node_modules): "Listening on http://127.0.0.1:<port> (this computer only)"', c.port !== null && c.out.includes(`Listening on http://127.0.0.1:${c.port} (this computer only)`), c.out + c.err);
  check('X2 startup says what it found: the local server and its models, Claude off (no SDK here), OpenRouter key set, settings from the environment, the allowed sites', c.out.includes(`Local models   http://127.0.0.1:${srv.port}: 2 models (qwen3:14b, llama3.3)`) && c.out.includes(`Claude         off: ${SDK_MISSING}`) && c.out.includes('OpenRouter     key set (OPENROUTER_API_KEY)') && c.out.includes(`Settings       the environment (no .env.local in `) && c.out.includes('Allowed sites  https://aakin21.github.io and pages on this computer'), c.out);
  check('X3 ... and (BRIDGE_OPEN=0: not opened) the exact link to open the demo with this bridge, and the browser\'s question the first time', c.out.includes(`Open the demo with this bridge:\n  https://aakin21.github.io/2D-Battle-Simulation/?ai=http://127.0.0.1:${c.port}\n`) && c.out.includes('The first time, the browser asks whether the site may reach your computer: allow it.') && !c.out.includes('Opened the demo'), c.out);
  check('X4 startup says Codex is not found (no codex on its PATH: install it and sign in) and that Gemini has no key (optional); it names no key (2026-11-22, CASES 35.1)', c.out.includes('  Codex          not found (install it and sign in: npm install -g @openai/codex, then codex login)\n') && c.out.includes('  Gemini         no key (optional: GEMINI_API_KEY in .env.local)') && !c.out.includes(SECRET), c.out);
  if (c.port) {
    r = await ask(c.port, { origin: DEMO });
    r2 = await llm(c.port, llmBody(mid(), 'CHILD'));
    const r4 = await llm(c.port, llmBody(mid(), 'R', 'sonnet'));
    check('X5 the bundle answers: status (claude false without the SDK), a local round, a Claude model refused with "need the Claude Agent SDK"', r.json?.llm?.claude === false && r.json?.llm?.local?.models?.length === 2 && r2.status === 200 && r2.json?.text === '{"orders":[]}' && r4.status === 500 && r4.json?.error === SDK_MISSING, `${r.body} ${r2.status} ${r4.body}`);
    r = await ask(c.port, { host: `evil.example:${c.port}` });
    check('X6 the bundle refuses a wrong Host too', r.status === 403);
  }
  const code = await stopChild(c);
  let freed = true;
  if (c.port) {
    const t = net.createServer();
    freed = await new Promise<boolean>((res) => { t.once('error', () => res(false)); t.listen(c.port!, '127.0.0.1', () => t.close(() => res(true))); });
  }
  check('X7 Ctrl+C (SIGINT) stops it: exit 0, the port free again', code === 0 && freed, `${code} ${freed}`);

  // Settings from .env.local in the working folder, and the environment winning over it
  const withFile = tempDir('envfile');
  copyFileSync(bundle, join(withFile, 'ai-bridge.mjs'));
  writeFileSync(join(withFile, '.env.local'), `LOCAL_LLM_URL=${BASE}\nOPENROUTER_API_KEY=${ROUTER_KEY}\nLOCAL_LLM_KEY=${LOCAL_KEY}\n`);
  c = await runFile('ai-bridge.mjs', withFile, {}, ['--port=0']);
  r = c.port ? await ask(c.port, { origin: DEMO }) : ({ json: null } as Res);
  check('X8 settings from .env.local in the working folder: models listed, OpenRouter true, "Settings .env.local in <folder> and the environment"', r.json?.llm?.local?.models?.length === 2 && r.json?.llm?.openrouter === true && c.out.includes(`Settings       .env.local in ${withFile} and the environment`), c.out + c.err);
  await stopChild(c);
  const down = await closedPort();
  c = await runFile('ai-bridge.mjs', withFile, { LOCAL_LLM_URL: `http://127.0.0.1:${down}/v1` }, ['--port', '0']);
  r = c.port ? await ask(c.port, { origin: DEMO }) : ({ json: null } as Res);
  check('X9 the environment wins over .env.local: its LOCAL_LLM_URL (a server that is down) is used; startup says it does not answer', r.json?.llm?.local?.models === null && c.out.includes(`Local models   http://127.0.0.1:${down} does not answer: start Ollama (or your local server), or set LOCAL_LLM_URL.`), c.out);
  await stopChild(c);
  c = await runFile('ai-bridge.mjs', withFile, { AI_ALLOWED_ORIGINS: 'https://example.org' }, ['--port', '0']);
  check('X10 AI_ALLOWED_ORIGINS without the demo: the allowed sites listed, no demo link, how to add ?ai= instead', c.out.includes('Allowed sites  https://example.org and pages on this computer') && c.out.includes(`Open your site with ?ai=http://127.0.0.1:${c.port} added to its address.`) && !c.out.includes(DEMO_URL), c.out);
  await stopChild(c);

  // ===== The one command opens the demo, connected to this bridge (2026-11-22, CASES 35.2) =====
  // A fake opener first on PATH (open on macOS, xdg-open elsewhere): it records its arguments and
  // environment; the real one is never reached (the PATH holds the fake's folder alone)
  {
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const fakeOpen = tempDir('opener');
    const openLog = join(fakeOpen, 'opened.jsonl');
    writeFileSync(join(fakeOpen, opener), `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(openLog)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }) + '\\n');\n`);
    chmodSync(join(fakeOpen, opener), 0o755);
    const opened = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
    // The opener is started detached: waited for up to 5 s when it should come, 1.5 s otherwise
    const run = async (env: Record<string, string>, args: string[], folder = empty, expect = false) => {
      rmSync(openLog, { force: true });
      const x = await runFile('ai-bridge.mjs', folder, { PATH: fakeOpen, LOCAL_LLM_URL: BASE, ...env }, ['--port', '0', ...args], /Press Ctrl\+C/, true);
      for (let t = 0; t < (expect ? 50 : 15) && !(expect && opened().length > 0); t++) await wait(100);
      await stopChild(x);
      return { c: x, calls: opened() };
    };
    let o = await run({ OPENROUTER_API_KEY: ROUTER_KEY }, [], empty, true);
    const link = `${DEMO_URL}?ai=http://127.0.0.1:${o.c.port}`;
    check('O1 by default the bridge opens the demo with its own address as the AI server: the opener is called once with exactly that link, started without a shell', o.c.port !== null && o.calls.length === 1 && JSON.stringify(o.calls[0].args) === JSON.stringify([link]), JSON.stringify(o.calls.map((x: any) => x.args)));
    check('O2 ... the report says it opened it and gives the link for another browser', o.c.out.includes(`Opened the demo in your browser, connected to this bridge.\nIn another browser, open:\n  ${link}\n`), o.c.out);
    check('O3 ... the browser\'s environment has none of the bridge\'s keys', o.calls.length === 1 && !JSON.stringify(o.calls[0].env).includes(SECRET) && !('OPENROUTER_API_KEY' in o.calls[0].env), Object.keys(o.calls[0]?.env ?? {}).join(','));
    o = await run({}, ['--no-open']);
    const noOpen = o;
    o = await run({ BRIDGE_OPEN: '0' }, []);
    const envOff = o;
    const withOff = tempDir('openoff');
    copyFileSync(bundle, join(withOff, 'ai-bridge.mjs'));
    writeFileSync(join(withOff, '.env.local'), 'BRIDGE_OPEN=off\n');
    o = await run({}, [], withOff);
    const fileOff = o;
    check('O4 --no-open, BRIDGE_OPEN=0 in the environment, BRIDGE_OPEN=off in .env.local: not opened; the link printed to open it', [noOpen, envOff, fileOff].every((x) => x.c.port !== null && x.calls.length === 0 && x.c.out.includes(`Open the demo with this bridge:\n  ${DEMO_URL}?ai=http://127.0.0.1:${x.c.port}\n`)), JSON.stringify([noOpen, envOff, fileOff].map((x) => [x.c.port, x.calls.length])));
    o = await run({ AI_ALLOWED_ORIGINS: 'https://example.org' }, []);
    check('O5 the demo\'s site not among the allowed origins: nothing opened, how to add ?ai= to one\'s own site', o.c.port !== null && o.calls.length === 0 && o.c.out.includes(`Open your site with ?ai=http://127.0.0.1:${o.c.port} added to its address.`), o.c.out);
    rmSync(join(fakeOpen, opener));
    o = await run({}, []);
    check('O6 no opener on PATH: the bridge runs on (never fails for it), says it could not open a browser and prints the link', o.c.port !== null && o.c.out.includes(`Could not open a browser here.\nOpen the demo with this bridge:\n  ${DEMO_URL}?ai=http://127.0.0.1:${o.c.port}\n`), o.c.out);
  }

  // The port taken; options
  const holder = net.createServer();
  await new Promise<void>((res) => holder.listen(0, '127.0.0.1', () => res()));
  const taken = (holder.address() as net.AddressInfo).port;
  c = await runFile('ai-bridge.mjs', empty, { LOCAL_LLM_URL: BASE }, ['--port', String(taken)]);
  await exitOf(c);
  check('X11 the port taken: exit 1, "already in use", how to choose another (--port / BRIDGE_PORT)', c.code === 1 && c.err.includes(`port ${taken} on 127.0.0.1 is already in use`) && c.err.includes('--port <number> or BRIDGE_PORT=<number>') && c.out === '', `${c.code} ${c.err}`);
  c = await runFile('ai-bridge.mjs', empty, { LOCAL_LLM_URL: BASE, BRIDGE_PORT: String(taken) }, []);
  await exitOf(c);
  check('X12 ... the same with BRIDGE_PORT', c.code === 1 && c.err.includes(`port ${taken} on 127.0.0.1 is already in use`), `${c.code} ${c.err}`);
  holder.close();
  const badArgs: Array<[string[], Record<string, string>, RegExp]> = [
    [['--port', 'abc'], {}, /the port must be a number from 0 to 65535 \(--port is "abc"\)/],
    [['--port', '70000'], {}, /--port is "70000"/],
    [['--port'], {}, /--port is ""/],
    [[], { BRIDGE_PORT: 'x' }, /BRIDGE_PORT is "x"/],
    [['--host', '0.0.0.0'], {}, /unknown option "--host"/],
    [['--host=0.0.0.0', '--port', '0'], {}, /unknown option "--host=0.0.0.0"/],
    [['--listen', '0.0.0.0:8642'], {}, /unknown option "--listen"/],
  ];
  const argWrong: string[] = [];
  for (const [args, env, text] of badArgs) {
    c = await runFile('ai-bridge.mjs', empty, { LOCAL_LLM_URL: BASE, ...env }, args);
    await exitOf(c);
    if (c.code !== 2 || !text.test(c.err) || c.port !== null) argWrong.push(`${args.join(' ')}: ${c.code} ${c.err.slice(0, 80)}`);
  }
  check('X13 a bad port or any other option (--host, --listen: there is no way to listen elsewhere): exit 2 with the reason', argWrong.length === 0, argWrong.join(' | '));
  c = await runFile('ai-bridge.mjs', empty, {}, ['--help']);
  await exitOf(c);
  check('X14 --help: usage with the default port, --no-open and the settings, exit 0', c.code === 0 && c.out.includes('Usage: node ai-bridge.mjs [--port <number>] [--no-open]') && c.out.includes('--no-open (or BRIDGE_OPEN=0)') && c.out.includes('8642 by default') && c.out.includes('ANTHROPIC_API_KEY') && c.port === null, c.out);
  // The default port when it is free
  const free8642 = await new Promise<boolean>((res) => { const t = net.createServer(); t.once('error', () => res(false)); t.listen(DEFAULT_BRIDGE_PORT, '127.0.0.1', () => t.close(() => res(true))); });
  if (free8642) {
    c = await runFile('ai-bridge.mjs', empty, { LOCAL_LLM_URL: BASE }, []);
    check('X15 without --port: 127.0.0.1:8642', c.port === 8642, c.out + c.err);
    await stopChild(c);
  } else console.log('SKIP  X15 (port 8642 is in use on this computer)');

  // A fake Agent SDK installed next to the bundle
  const withSdk = tempDir('sdk');
  copyFileSync(bundle, join(withSdk, 'ai-bridge.mjs'));
  const sdkDir = join(withSdk, 'node_modules/@anthropic-ai/claude-agent-sdk');
  mkdirSync(sdkDir, { recursive: true });
  writeFileSync(join(sdkDir, 'package.json'), JSON.stringify({ name: '@anthropic-ai/claude-agent-sdk', type: 'module', exports: { '.': './sdk.mjs' } }));
  const sdkLog = join(withSdk, 'sdk-log.txt');
  writeFileSync(join(sdkDir, 'sdk.mjs'), `import { appendFileSync } from 'node:fs';
const LOG = ${JSON.stringify(sdkLog)};
appendFileSync(LOG, 'loaded\\n');
export function query({ prompt, options }) {
  const env = options.env || {};
  appendFileSync(LOG, JSON.stringify({ key: env.ANTHROPIC_API_KEY ?? null, oauth: 'CLAUDE_CODE_OAUTH_TOKEN' in env, model: options.model }) + '\\n');
  let closed = false;
  async function* run() {
    for await (const m of prompt) {
      if (closed) return;
      yield { type: 'system', subtype: 'init', apiKeySource: env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : 'none', model: options.model };
      yield { type: 'result', subtype: 'success', is_error: false, result: 'fake sdk: ' + m.message.content, total_cost_usd: 0.001, usage: {}, modelUsage: { [options.model]: {} } };
    }
  }
  return Object.assign(run(), { close() { closed = true; } });
}
`);
  c = await runFile('ai-bridge.mjs', withSdk, { LOCAL_LLM_URL: BASE, CLAUDE_CODE_OAUTH_TOKEN: OAUTH_TOKEN }, ['--port', '0']);
  r = c.port ? await ask(c.port, { origin: DEMO }) : ({ json: null } as Res);
  r2 = c.port ? await llm(c.port, llmBody(mid(), 'R', 'sonnet')) : ({ json: null } as Res);
  const signLog = existsSync(sdkLog) ? readFileSync(sdkLog, 'utf8').trim().split('\n') : [];
  const signSess = signLog.length > 1 ? JSON.parse(signLog[1]) : null;
  check('X16 the SDK installed but no ANTHROPIC_API_KEY: claude true, a Claude model answers through the SDK on the Claude Code sign-in (no key in its environment, its claude.ai token left to it); startup says so', r.json?.llm?.claude === true && r2.status === 200 && r2.json?.text === 'fake sdk: R' && signLog[0] === 'loaded' && signSess?.key === null && signSess?.oauth === true && c.out.includes('  Claude         your Claude Code sign-in on this computer (not signed in: run claude once and sign in)'), `${r.body} ${r2.body} ${signLog.join(' | ')}`);
  rmSync(sdkLog, { force: true });
  await stopChild(c);
  c = await runFile('ai-bridge.mjs', withSdk, { LOCAL_LLM_URL: BASE, ANTHROPIC_API_KEY: ANTHROPIC_KEY, CLAUDE_CODE_OAUTH_TOKEN: OAUTH_TOKEN }, ['--port', '0']);
  r = c.port ? await ask(c.port, { origin: DEMO }) : ({ json: null } as Res);
  r2 = c.port ? await llm(c.port, llmBody(mid(), 'X17', 'sonnet')) : ({ json: null } as Res);
  const logged = existsSync(sdkLog) ? readFileSync(sdkLog, 'utf8').trim().split('\n') : [];
  const sess = logged.length > 1 ? JSON.parse(logged[1]) : null;
  check('X17 the SDK installed and ANTHROPIC_API_KEY set: claude true, a Claude model answers through it, startup says it is billed to the key\'s account', r.json?.llm?.claude === true && r2.status === 200 && r2.json?.text === 'fake sdk: X17' && c.out.includes('Claude         with your Anthropic API key (ANTHROPIC_API_KEY), billed to its account'), `${r.body} ${r2.body} ${c.out}`);
  check('X18 ... with the key the Claude Code process got the key and not the claude.ai token set in the bridge\'s environment', logged[0] === 'loaded' && sess?.key === ANTHROPIC_KEY && sess?.oauth === false && sess?.model === 'claude-sonnet-5-5', logged.join(' | '));
  await stopChild(c);

  // The repository's own bundle, with the real SDK beside it (only loaded; no Claude request)
  const outside = tempDir('repo-sdk');
  c = await runFile(bundle, outside, { LOCAL_LLM_URL: BASE }, ['--port', '0']);
  r = c.port ? await ask(c.port, { origin: DEMO }) : ({ json: null } as Res);
  check('X19 npm run bridge\'s file finds the repository\'s Agent SDK from any working folder (claude true, without a key too; no request sent)', r.json?.llm?.claude === true, `${r.body} ${c.err}`);
  await stopChild(c);
  const help = spawnSync('npm', ['run', 'bridge', '--silent', '--', '--help'], { cwd: REPO, encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } });
  seen.push(help.stdout, help.stderr);
  check('X20 npm run bridge builds and runs it (arguments passed on: --help)', help.status === 0 && help.stdout.includes('Usage: node ai-bridge.mjs'), `${help.status} ${help.stderr.slice(0, 200)}`);

  // ===== The stalled body (started above) =====
  const st = await stalled;
  check('L5 a body that stalls: 408 after 30 s, as the dev server', st.status === 408 && st.ms >= 29000 && st.ms < 36000, `${st.status} ${st.ms} ms`);

  // ===== Nothing secret anywhere, nothing sent elsewhere =====
  const leaks = [...seen, ...warns].filter((t) => t.includes(SECRET));
  check('N1 no fake key, token or URL secret in any answer, header, log line, startup output or error of the bridge', leaks.length === 0, leaks.map((l) => l.slice(0, 160)).join(' || '));
  check('N2 no request left for any address but 127.0.0.1 (no real Ollama, OpenRouter, Claude or Jev)', elsewhere.length === 0, elsewhere.join(', '));

  for (const x of bridges) await x.close();
  srv.close();
  for (const d of temps) rmSync(d, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
  process.exit(failed ? 1 : 0);
}
void main();
