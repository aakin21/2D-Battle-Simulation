// Robustness fixes 2026-10-23 for the endpoints (hunt 2026-10-22: jevtimeout.ts, vstack.ts):
// api/jev.ts behind the browser's retries and 30 s budget, TypeSafe's Retry-After passed on;
// the LLM endpoint on a real socket: body limit with Content-Length and chunked, a character
// split between packets, a stalled body, a model that is not text, LLM_MODEL and
// LLM_MAX_BUDGET_USD from the env given to the plugin. Fake TypeSafe and fake Agent SDK
// (sdk-fake.ts), no network. Real timers: ~45 s.
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts
import http from 'node:http';
import net from 'node:net';
import { POST } from '../../api/jev';
import { fetchWithRetries } from '../../src/ai/AiServer';
import { JEV_TIMEOUT_MS } from '../../src/ai/Limits';
import { llmPlugin } from '../../server/llmPlugin';

const fake = (globalThis as any).__fakeSdk as { mode: string; script: unknown[]; lastOptions: any };
console.warn = () => {};
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

// --- api/jev.ts behind fetchWithRetries ---
process.env.TYPESAFE_API_KEY = 'fake-key';
const site = 'https://battle.example.vercel.app';
let upstream: (init: any) => Promise<Response>;
const realFetch = globalThis.fetch;
const browserFetch = (async (_url: string, init: any) => {
  globalThis.fetch = ((_u: any, i: any) => upstream(i)) as typeof fetch;
  try {
    const aborted = new Promise<never>((_ok, fail) =>
      init.signal?.addEventListener('abort', () => fail(new DOMException('The operation was aborted.', 'AbortError')))
    );
    return await Promise.race([
      aborted,
      POST(new Request(`${site}/api/jev`, { method: 'POST', body: init.body, headers: { origin: site, 'content-type': 'application/json' } })),
    ]);
  } finally {
    globalThis.fetch = realFetch;
  }
}) as typeof fetch;

async function jevTests() {
  // TypeSafe silent: each try ends as the proxy's 504, the browser's budget is not used up
  upstream = (init) => new Promise((_ok, fail) => init.signal.addEventListener('abort', () => fail(init.signal.reason)));
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), JEV_TIMEOUT_MS);
  const t0 = performance.now();
  try {
    const { res, attempts } = await fetchWithRetries(browserFetch, '/api/jev', { method: 'POST', body: '{}', signal: abort.signal }, t0 + JEV_TIMEOUT_MS);
    const s = (performance.now() - t0) / 1000;
    check('TypeSafe silent: the browser gets the 504 (may pass later), not its own timeout', res.status === 504 && attempts === 2 && !abort.signal.aborted, `HTTP ${res.status} after ${attempts} tries at ${s.toFixed(1)} s`);
  } catch (err) {
    check('TypeSafe silent: the browser gets the 504 (may pass later), not its own timeout', false, `threw ${String(err)} at ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  clearTimeout(timer);

  upstream = async () => new Response('{"error":"rate limited"}', { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '2', 'retry-after-ms': '2000' } });
  const res = await browserFetch('/api/jev', { method: 'POST', body: '{}' } as any);
  check('429 through api/jev.ts keeps retry-after and retry-after-ms', res.headers.get('retry-after') === '2' && res.headers.get('retry-after-ms') === '2000', `${res.headers.get('retry-after')} / ${res.headers.get('retry-after-ms')}`);
  upstream = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  const plain = await browserFetch('/api/jev', { method: 'POST', body: '{}' } as any);
  check('an answer without them gets none', plain.headers.get('retry-after') === null && plain.status === 200);

  // Quick failures are still retried as before
  let calls = 0;
  const quick = (async () => (++calls < 3 ? new Response('{}', { status: 503 }) : new Response('{}', { status: 200 }))) as typeof fetch;
  const r = await fetchWithRetries(quick, '/x', { method: 'POST', signal: new AbortController().signal }, performance.now() + JEV_TIMEOUT_MS);
  check('quick 503s are retried twice within the budget', r.res.status === 200 && r.attempts === 3, `${r.res.status} after ${r.attempts}`);
}

// --- The LLM endpoint on a real socket ---
type Handler = (req: any, res: any, next: () => void) => void;
function serve(env: Record<string, string>): Promise<{ port: number; close: () => void }> {
  let h: Handler | null = null;
  llmPlugin(env).configureServer!({ middlewares: { use: (_p: string, f: Handler) => (h = f) }, httpServer: { on() {} } } as any);
  const server = http.createServer((req, res) => h!(req, res, () => { res.statusCode = 404; res.end(); }));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() })));
}

function raw(port: number, head: string, opts: { body?: string | Buffer; split?: Buffer[]; delay?: number; timeout?: number } = {}) {
  return new Promise<{ status: number; body: string; err?: string; ms: number }>((resolve) => {
    const t0 = Date.now();
    const s = net.connect(port, '127.0.0.1');
    const chunks: Buffer[] = [];
    let ended = false;
    const done = (err?: string) => {
      if (ended) return;
      ended = true;
      const data = Buffer.concat(chunks).toString('utf8');
      const [h, ...rest] = data.split('\r\n\r\n');
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(h)?.[1] ?? -1), body: rest.join('\r\n\r\n'), err, ms: Date.now() - t0 });
      s.destroy();
    };
    s.on('data', (c) => chunks.push(c));
    // A write that fails after the answer came (the server closes a refused body) is no failure:
    // what the client read is checked
    let error: string | undefined;
    s.on('error', (e) => (error = e.message));
    s.on('close', () => done(error));
    setTimeout(() => done('client timeout'), opts.timeout ?? 5000);
    s.on('connect', async () => {
      s.write(head.replace(/\n/g, '\r\n') + '\r\n');
      if (opts.split) {
        for (const part of opts.split) {
          if (s.destroyed) return;
          s.write(part);
          await new Promise((r) => setTimeout(r, opts.delay ?? 50));
        }
      } else if (opts.body !== undefined) s.write(opts.body);
    });
  });
}
const post = (port: number, body: string) =>
  raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Type: application/json\nContent-Length: ${Buffer.byteLength(body)}\nConnection: close\n`, { body });
const textOf = (body: string) => { try { return JSON.parse(body); } catch { return {}; } };

async function llmTests() {
  const srv = await serve({ LLM_MODEL: 'haiku', LLM_MAX_BUDGET_USD: '1' });
  const { port } = srv;
  // Started first: it takes the 30 s the endpoint waits for a body
  const stalled = raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Length: 100\nConnection: close\n`, { body: '{"si', timeout: 40_000 });

  fake.mode = 'echo';
  const big = JSON.stringify({ side: 'west', matchId: 'm', system: 's', prompt: 'x'.repeat(1_100_000) });
  let r = await post(port, big);
  check('1.1 MB body with Content-Length: 413 is answered', r.status === 413 && /too large/.test(r.body), `${r.status} ${r.err ?? ''} ${r.body.slice(0, 60)}`);
  r = await raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Type: application/json\nTransfer-Encoding: chunked\nConnection: close\n`, {
    split: [Buffer.from((1_100_000).toString(16) + '\r\n'), Buffer.from(big.slice(0, 1_100_000)), Buffer.from('\r\n0\r\n\r\n')],
  });
  check('1.1 MB chunked body: 413 is answered', r.status === 413, `${r.status} ${r.err ?? ''} ${r.body.slice(0, 60)}`);
  // Counted in bytes: 600 000 two-byte characters are 1.2 MB
  r = await post(port, JSON.stringify({ side: 'west', matchId: 'm', system: 's', prompt: 'é'.repeat(600_000) }));
  check('600 000 "é" (1.2 MB, 0.6 M characters) is too large', r.status === 413, `${r.status}`);

  const msg = Buffer.from(JSON.stringify({ side: 'east', matchId: 'u', system: 's', prompt: 'café ok', model: 'sonnet' }));
  const cut = msg.indexOf(0xc3) + 1;
  r = await raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Type: application/json\nContent-Length: ${msg.length}\nConnection: close\n`, { split: [msg.subarray(0, cut), msg.subarray(cut)], delay: 80 });
  check('a character split between packets arrives whole', textOf(r.body).text === 'echo: café ok', `${r.status} ${r.body.slice(0, 80)}`);

  fake.mode = 'script';
  fake.script = [];
  r = await post(port, JSON.stringify({ side: 'west', matchId: 'b1', system: 's', prompt: 'p' }));
  check('LLM_MODEL and LLM_MAX_BUDGET_USD from the env given to the plugin', textOf(r.body).model === 'haiku' && fake.lastOptions?.model === 'claude-haiku-5-5' && fake.lastOptions?.maxBudgetUsd === 1, `model ${textOf(r.body).model}, SDK ${fake.lastOptions?.model}, budget ${fake.lastOptions?.maxBudgetUsd}`);

  for (const model of [['opus'], 7, null, true]) {
    r = await post(port, JSON.stringify({ side: 'west', matchId: 'b2', system: 's', prompt: 'p', model }));
    check(`model ${JSON.stringify(model)} (not text) is refused`, r.status === 400 && /model must be text/.test(r.body), `${r.status} ${r.body}`);
  }

  r = await stalled;
  check('a body that stops after 4 of 100 bytes is refused after 30 s', r.status === 408 && r.ms >= 29_000 && r.ms < 35_000, `${r.status} ${r.err ?? ''} after ${(r.ms / 1000).toFixed(1)} s`);
  srv.close();

  // Exported in the shell, not in .env.local: still read
  process.env.LLM_MODEL = 'opus';
  process.env.LLM_MAX_BUDGET_USD = '2';
  const shell = await serve({});
  fake.mode = 'script';
  r = await post(shell.port, JSON.stringify({ side: 'east', matchId: 'b3', system: 's', prompt: 'p' }));
  check('LLM_MODEL and LLM_MAX_BUDGET_USD exported in the shell', textOf(r.body).model === 'opus' && fake.lastOptions?.maxBudgetUsd === 2, `model ${textOf(r.body).model}, budget ${fake.lastOptions?.maxBudgetUsd}`);
  shell.close();
}

async function main() {
  await Promise.all([jevTests(), llmTests()]);
  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(0);
}
void main();
