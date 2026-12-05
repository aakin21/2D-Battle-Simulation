// Round-2 bug fixes 2026-10-25 for the LLM endpoint and the Jev retries (hunt 2026-10-25:
// agents/hunt-1025/server/stack.ts `refuse` and `sessions` modes, retry.ts): bodies read at once
// are capped (503 with Retry-After), a browser that goes away is not waited for, two matches
// alternating on one side are logged (once a minute), an abort during the backoff keeps the
// number of tries. Fake Agent SDK (sdk-fake.ts), no network.
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts
import http from 'node:http';
import net from 'node:net';
import { fetchWithRetries, attemptsOf } from '../../src/ai/AiServer';
import { llmPlugin } from '../../server/llmPlugin';

const fake = (globalThis as any).__fakeSdk as { mode: string; created: number };
const warns: string[] = [];
console.warn = (...a: unknown[]) => void warns.push(a.join(' '));
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Handler = (req: any, res: any, next: () => void) => void;
function serve(): Promise<{ port: number; close: () => void }> {
  let h: Handler | null = null;
  llmPlugin({}).configureServer!({ middlewares: { use: (_p: string, f: Handler) => (h = f) }, httpServer: { on() {} } } as any);
  const server = http.createServer((req, res) => h!(req, res, () => { res.statusCode = 404; res.end(); }));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => { server.closeAllConnections(); server.close(); } })));
}

// A raw request; `hold` keeps the socket open after the head and `body` until destroy() is called
function raw(port: number, head: string, body = '') {
  const s = net.connect(port, '127.0.0.1');
  const chunks: Buffer[] = [];
  const answer = new Promise<{ status: number; head: string; body: string }>((resolve) => {
    const done = () => {
      const data = Buffer.concat(chunks).toString('utf8');
      const [h, ...rest] = data.split('\r\n\r\n');
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(h)?.[1] ?? -1), head: h, body: rest.join('\r\n\r\n') });
    };
    s.on('data', (c) => chunks.push(c));
    s.on('error', () => {});
    s.on('close', done);
  });
  s.on('connect', () => s.write(head.replace(/\n/g, '\r\n') + '\r\n' + body));
  return { answer, destroy: () => s.destroy() };
}
const post = (port: number, body: string) =>
  raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Type: application/json\nContent-Length: ${Buffer.byteLength(body)}\nConnection: close\n`, body);
const ask = (side: string, matchId: string, prompt = 'p') => JSON.stringify({ side, matchId, system: 's', prompt, model: 'sonnet' });

async function main() {
  const srv = await serve();
  const { port } = srv;

  // --- Bodies read at once are capped ---
  fake.mode = 'echo';
  const stalled = Array.from({ length: 8 }, () =>
    raw(port, `POST /api/llm HTTP/1.1\nHost: localhost\nContent-Type: application/json\nContent-Length: 500000\nConnection: close\n`, '{"si')
  );
  await wait(200);
  const ninth = await post(port, ask('west', 'cap')).answer;
  check('a 9th body while 8 are being read: 503 with Retry-After', ninth.status === 503 && /retry-after: 5/i.test(ninth.head) && /too many requests at once/.test(ninth.body), `${ninth.status} ${ninth.body}`);
  for (const s of stalled) s.destroy();
  await wait(200);
  const after = await post(port, ask('west', 'cap')).answer;
  check('once those clients went away, a request is answered again', after.status === 200 && /echo: p/.test(after.body), `${after.status} ${after.body.slice(0, 60)}`);

  // --- A browser that goes away is not waited for ---
  fake.mode = 'silent';
  const created = fake.created;
  const t0 = Date.now();
  const gone = post(port, ask('east', 'gone'));
  await wait(300);
  gone.destroy();
  await wait(200);
  const dropped = warns.find((w) => /east .*the browser closed the request; its answer is dropped/.test(w));
  check('a browser that closed the request is not waited for (logged at once)', !!dropped && Date.now() - t0 < 2000, dropped ?? warns.slice(-3).join(' | '));
  check('... and its session is kept (no new session, the match keeps its conversation)', fake.created === created + 1 && !warns.some((w) => /east .*session was closed/.test(w)), `sessions created ${fake.created - created}`);

  // --- Two matches alternating on one side are logged, once a minute ---
  fake.mode = 'echo';
  const two = () => warns.filter((w) => /west: two matches use this side at once/.test(w)).length;
  for (const m of ['A', 'B']) await post(port, ask('west', m)).answer;
  check('a new match replacing the last one is not logged', two() === 0);
  for (const m of ['A', 'B', 'A', 'B', 'A']) await post(port, ask('west', m)).answer;
  check('two matches alternating on one side: logged once (rate-limited)', two() === 1, `${two()} warnings`);
  for (const m of ['C', 'C', 'C']) await post(port, ask('west', m)).answer;
  check('a match playing on alone: nothing more logged', two() === 1);
  srv.close();

  // --- fetchWithRetries: an abort during the backoff keeps the number of tries (retry.ts F4, F5) ---
  for (const [name, first] of [['503', 503], ['a lost connection', 'throw']] as const) {
    const ac = new AbortController();
    let calls = 0;
    const f = (async () => {
      calls++;
      if (first === 'throw' && calls === 1) throw new TypeError('fetch failed');
      return new Response('{}', { status: calls === 1 ? 503 : 200 });
    }) as unknown as typeof fetch;
    setTimeout(() => ac.abort(), 100);
    try {
      await fetchWithRetries(f, 'x', { signal: ac.signal });
      check(`abort during the backoff after ${name}: throws`, false);
    } catch (e) {
      check(`abort during the backoff after ${name}: the error keeps attempts = 1`, (e as Error).name === 'AbortError' && attemptsOf(e) === 1 && calls === 1, `${(e as Error).name} attempts=${attemptsOf(e)} calls=${calls}`);
    }
  }

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(0);
}
void main();
