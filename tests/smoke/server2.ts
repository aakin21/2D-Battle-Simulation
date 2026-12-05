// Second robustness pass (2026-10-08) for the dev-server endpoints, with a fake Agent SDK
// (sdk-fake.ts, no model is ever called): requests from other websites to localhost, fields
// of the wrong type, and LLM sessions that are replaced or end while a request waits.
// Build with --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts
import { Readable } from 'node:stream';
import { llmPlugin } from '../../server/llmPlugin';
import { aiAccessPlugin } from '../../server/aiAccess';

const fake = (globalThis as any).__fakeSdk as { mode: string; created: number };
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

type Handler = (req: any, res: any, next: () => void) => void;
function handlerOf(plugin: any): Handler {
  let h: Handler | null = null;
  const server = { middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) }, httpServer: { on() {} } };
  plugin.configureServer(server);
  return h!;
}
function request(method: string, body: string, headers: Record<string, string> = {}, url = '/api/llm') {
  const req: any = Readable.from(body ? [body] : []);
  Object.assign(req, { method, url, headers: { host: 'localhost:5173', ...headers }, destroy() {} });
  return req;
}
// Resolves with the response, "next" when the request was passed on, or "pending" after waitMs
function call(h: Handler, req: any, waitMs = 3000): Promise<{ status: number; body: string } | 'next' | 'pending'> {
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, headers: {}, setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; }, on() {}, off() {} };
    res.end = (b?: string) => resolve({ status: res.statusCode, body: b ?? '' });
    setTimeout(() => resolve('pending'), waitMs);
    void h(req, res, () => resolve('next'));
  });
}
const llmBody = (side: string, matchId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ side, matchId, system: 'rules', prompt: 'report', model: 'haiku', ...extra });
const show = (r: unknown) => (typeof r === 'string' ? r : `${(r as any).status} ${(r as any).body}`);

async function main() {
  // --- Requests from other websites to the local server (simple POSTs need no preflight) ---
  const access = handlerOf(aiAccessPlugin({ AI_PASSWORD: 'secret' }));
  const cases: Array<[string, Record<string, string>, 'next' | number]> = [
    ['another website, POST to localhost', { origin: 'https://evil.example' }, 403],
    ['a sandboxed page (Origin "null")', { origin: 'null' }, 403],
    ['this app on localhost', { origin: 'http://localhost:5173' }, 'next'],
    ['this app on 127.0.0.1', { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }, 'next'],
    ['the demo origin to localhost', { origin: 'https://aakin21.github.io' }, 'next'],
    ['no Origin (curl on this computer)', {}, 'next'],
    ['this app opened through the tunnel, with the password', { host: 'abc.trycloudflare.com', origin: 'https://abc.trycloudflare.com', 'x-ai-key': 'secret' }, 'next'],
    ['another website through the tunnel, with a guessed password', { host: 'abc.trycloudflare.com', origin: 'https://evil.example', 'x-ai-key': 'secret' }, 403],
  ];
  for (const [name, headers, expected] of cases) {
    for (const url of ['/api/llm', '/api/jev']) {
      const r = await call(access, request('POST', '{}', headers, url));
      const got = r === 'next' ? 'next' : r === 'pending' ? 'pending' : r.status;
      check(`Access ${url}: ${name} → ${expected}`, got === expected, show(r));
    }
  }

  // --- Paths that reach the LLM endpoint: capitals (Vite matches routes ignoring case), absolute request targets ---
  for (const url of ['/API/llm', '/Api/Llm', '/aPi/llm', 'http://abc.trycloudflare.com/api/llm', 'HTTP://ABC.TRYCLOUDFLARE.COM/API/LLM']) {
    const r = await call(access, request('POST', '{}', { host: 'abc.trycloudflare.com' }, url));
    const got = r === 'next' ? 'next' : r === 'pending' ? 'pending' : r.status;
    check(`Access: "${url}" through the tunnel without the password is refused`, got === 401, show(r));
  }

  // --- Field types ---
  const llm = handlerOf(llmPlugin());
  for (const [name, body] of [
    ['prompt is an object', llmBody('west', 'm', { prompt: { text: 'x' } })],
    ['side is a number', llmBody('west', 'm', { side: 5 })],
    ['matchId is a list', llmBody('west', 'm', { matchId: ['m'] })],
    ['system is empty', llmBody('west', 'm', { system: '' })],
  ] as const) {
    const created = fake.created;
    const r = await call(llm, request('POST', body));
    check(`LLM: ${name} → 400, no session opened`, typeof r === 'object' && r.status === 400 && fake.created === created, show(r));
  }

  // --- A session that never answers is replaced by the next match: its request must end now ---
  fake.mode = 'silent';
  const first = call(llm, request('POST', llmBody('west', 'match-1')), 3000);
  await new Promise((r) => setTimeout(r, 50));
  const second = call(llm, request('POST', llmBody('west', 'match-2')), 500);
  const t0 = Date.now();
  const r1 = await first;
  check('LLM: a request waiting on a replaced session gets an error at once (not after 150 s)', typeof r1 === 'object' && r1.status === 500 && Date.now() - t0 < 2000, `${show(r1)} after ${Date.now() - t0} ms`);
  await second;

  // --- A session whose stream ends: the request fails at once, the next one opens a new session ---
  fake.mode = 'end';
  const r2 = await call(llm, request('POST', llmBody('east', 'match-3')));
  check('LLM: a session that ends answers its waiting request with an error at once', typeof r2 === 'object' && r2.status === 500, show(r2));
  fake.mode = 'echo';
  const created = fake.created;
  const r3 = await call(llm, request('POST', llmBody('east', 'match-3')));
  check('LLM: the next request of the same match opens a new session and gets its answer', typeof r3 === 'object' && r3.status === 200 && fake.created === created + 1 && JSON.parse(r3.body).text === 'echo: report', show(r3));
  const r4 = await call(llm, request('POST', llmBody('east', 'match-3')));
  check('LLM: a working session is kept for the rest of the match', typeof r4 === 'object' && r4.status === 200 && fake.created === created + 1, show(r4));

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0); // sessions left waiting would keep the process alive
}
void main();
