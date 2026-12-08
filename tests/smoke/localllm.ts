// Local models (2026-11-20, review fixes 2026-11-21): a model "local:<name>" runs on the user's own
// computer or any OpenAI-compatible chat API at LOCAL_LLM_URL (Ollama's address by default). The
// model id and its label; the request (address from .env.local only, Bearer key only when set,
// stream: false, the model's name); the earlier reports and answers sent again
// (LOCAL_LLM_HISTORY_TURNS); thinking blocks; content parts; empty, cut-off and oversized answers
// as errors; redirects never followed; keys a header cannot carry; error details capped; a session
// closed while its answer is read; cost and budget; configuration values; errors that say what to
// do and whether they may pass; a request can never choose the address; OpenRouter's request
// unchanged by the shared session. A fake OpenAI-compatible server on 127.0.0.1 and a fake
// OpenRouter fetch: no real LLM or other service is ever called (any other address is refused and
// counted).
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-stub.ts
import http from 'node:http';
import net from 'node:net';
import { Readable } from 'node:stream';
import { llmPlugin } from '../../server/llmPlugin';
import {
  isLlmModel,
  isLocalModelName,
  localModelId,
  modelLabel,
  openRouterId,
} from '../../src/ai/Models';
import { readReply } from '../../src/ai/LlmReply';

const warns: string[] = [];
console.warn = (...a: unknown[]) => void warns.push(a.join(' '));
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  else passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + (extra.length > 400 ? extra.slice(0, 400) + '…' : extra) + ')' : ''}`);
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let matchNo = 0;
const mid = () => `m${++matchNo}`; // sessions are shared by every plugin instance: one match per case

// --- No request may leave for a real service ---
// 127.0.0.1 is this test's fake server; Ollama's default address and OpenRouter are answered
// here without a connection; anything else is refused and counted.
const realFetch = globalThis.fetch;
const elsewhere: string[] = [];
const ollamaDefault: Array<{ url: string; init: any }> = [];
const routerSent: Array<{ url: string; init: any }> = [];
let routerReply: (body: any, init: any) => Response | Promise<Response> = () => new Response('{}');
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input);
  if (new URL(url).hostname === '127.0.0.1') return realFetch(input, init);
  if (url.startsWith('http://localhost:11434/')) {
    ollamaDefault.push({ url, init });
    return new Response(JSON.stringify({ model: 'qwen3:14b', choices: [{ message: { content: '{"orders":[]}' } }] }), { status: 200 });
  }
  if (url === 'https://openrouter.ai/api/v1/chat/completions') {
    routerSent.push({ url, init });
    return routerReply(JSON.parse(init.body), init);
  }
  elsewhere.push(url);
  throw new TypeError(`blocked in tests: ${url}`);
}) as typeof fetch;

// --- Fake OpenAI-compatible servers on 127.0.0.1 ---
interface Got { method: string; path: string; headers: http.IncomingHttpHeaders; body: any; closedEarly: boolean }
type Reply = { status?: number; body?: unknown; contentType?: string; delayMs?: number; headers?: Record<string, string>; handle?: (res: http.ServerResponse) => void };
interface Fake { port: number; got: Got[]; reply: (body: any) => Reply; close: () => void }
function fakeServer(): Promise<Fake> {
  const f: Fake = {
    port: 0,
    got: [],
    reply: () => ({ body: { model: 'qwen3:14b-fake', choices: [{ message: { content: '{"orders":[]}' } }] } }),
    close: () => {},
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: any = null;
      try { body = JSON.parse(text); } catch { body = text; }
      const g: Got = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body, closedEarly: false };
      f.got.push(g);
      res.on('close', () => { if (!res.writableEnded) g.closedEarly = true; });
      const r = f.reply(body);
      if (r.delayMs) await wait(r.delayMs);
      if (res.destroyed) return;
      if (r.handle) return r.handle(res);
      res.writeHead(r.status ?? 200, { 'Content-Type': r.contentType ?? 'application/json', ...r.headers });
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
const answer = (content: unknown, extra: Record<string, unknown> = {}, choiceExtra: Record<string, unknown> = {}, top: Record<string, unknown> = {}) => ({
  body: { model: 'qwen3:14b-fake', choices: [{ message: { role: 'assistant', content, ...extra }, ...choiceExtra }], usage: { prompt_tokens: 1234, completion_tokens: 56, total_tokens: 1290 }, ...top },
});

// --- The endpoint, called in-process ---
type Handler = (req: any, res: any, next: () => void) => void;
function handlerOf(env: Record<string, string>): Handler {
  let h: Handler | null = null;
  llmPlugin(env).configureServer!({ middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) }, httpServer: { on() {} } } as any);
  return h!;
}
function call(h: Handler, body: object, ms = 5000): Promise<{ status: number; body: any; ms: number }> {
  const req: any = Readable.from([JSON.stringify(body)]);
  Object.assign(req, { method: 'POST', url: '/api/llm', headers: { host: 'localhost:5173' }, destroy() {} });
  const t0 = Date.now();
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, writableEnded: false, setHeader() {}, on() {}, off() {} };
    const timer = setTimeout(() => resolve({ status: -1, body: 'pending', ms: Date.now() - t0 }), ms);
    res.end = (b?: string) => { res.writableEnded = true; clearTimeout(timer); resolve({ status: res.statusCode, body: b ? JSON.parse(b) : null, ms: Date.now() - t0 }); };
    void h(req, res, () => resolve({ status: -2, body: 'next', ms: Date.now() - t0 }));
  });
}
const ask = (h: Handler, matchId: string, prompt: string, model = 'local:qwen3:14b', side = 'west', extra: object = {}, ms = 5000) =>
  call(h, { side, matchId, system: 'RULEBOOK', prompt, model, ...extra }, ms);
const roles = (messages: any[]) => messages.map((m) => `${m.role}:${m.content}`);

async function main() {
  // ===== The model id and its label =====
  const valid = ['qwen3:14b', 'llama3.3', 'qwen/qwen3-14b', 'hf.co/user/repo:Q4_K_M', 'deepseek-r1:14b', 'gpt-oss:20b', 'a', '7b', 'x'.repeat(100)];
  const invalid = ['', 'x'.repeat(101), '-x', '.x', ':x', '/x', '_x', 'a b', ' a', 'a ', 'a?b', 'a#b', 'a@b', 'a\\b', 'a\nb', 'qwën', 'a&b', 'a%2Fb', 'a"b', "a'b", 'a<b>'];
  check('M1 valid local model names (Ollama tags, LM Studio ids, hf.co paths, 100 characters)', valid.every((n) => isLocalModelName(n) && localModelId(`local:${n}`) === n && isLlmModel(`local:${n}`)), valid.filter((n) => localModelId(`local:${n}`) !== n).join(', '));
  check('M2 invalid names refused (empty, 101 characters, not starting alphanumeric, spaces, other characters)', invalid.every((n) => !isLocalModelName(n) && localModelId(`local:${n}`) === null && !isLlmModel(`local:${n}`)), invalid.filter((n) => localModelId(`local:${n}`) !== null).map((n) => JSON.stringify(n)).join(', '));
  check('M3 a name without the "local:" prefix is not a local model; ids do not mix', localModelId('qwen3:14b') === null && localModelId('openrouter:qwen/qwen3-14b') === null && openRouterId('local:qwen/qwen3-14b') === null && localModelId('Local:qwen3') === null);
  check('M4 the other models are still models', isLlmModel('sonnet') && isLlmModel('haiku') && isLlmModel('opus') && isLlmModel('openrouter:google/gemini-3.8-flash') && !isLlmModel('local') && !isLlmModel(42));
  check('M5 label "<name> (Local)"; the other labels unchanged', modelLabel('local:qwen3:14b') === 'qwen3:14b (Local)' && modelLabel('local:hf.co/user/repo:Q4_K_M') === 'hf.co/user/repo:Q4_K_M (Local)' && modelLabel('openrouter:google/gemini-3.8-flash') === 'Gemini 3.8 Flash (OpenRouter)' && modelLabel('openrouter:a/b') === 'a/b (OpenRouter)' && modelLabel('sonnet') === 'Sonnet' && modelLabel(undefined) === '', modelLabel('local:qwen3:14b'));

  const srv = await fakeServer();
  const other = await fakeServer(); // a redirect's target: another origin (another port)
  const got = srv.got;
  const BASE = `http://127.0.0.1:${srv.port}/v1`;
  for (const name of ['LOCAL_LLM_URL', 'LOCAL_LLM_KEY', 'LOCAL_LLM_HISTORY_TURNS', 'OPENROUTER_API_KEY', 'LLM_MAX_BUDGET_USD', 'LLM_MODEL']) delete process.env[name];

  // ===== The request =====
  let h = handlerOf({ LOCAL_LLM_URL: `${BASE}/` }); // a trailing slash is tolerated
  got.length = 0;
  srv.reply = () => answer('{"stance":"aggressive","orders":[]}');
  let m = mid();
  warns.length = 0;
  let r = await ask(h, m, 'REPORT 1');
  const g0 = got[0];
  check('R1 answered from the fake server', r.status === 200 && r.body.text === '{"stance":"aggressive","orders":[]}', `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  check('R2 posted to <LOCAL_LLM_URL>/chat/completions (trailing slash tolerated)', got.length === 1 && g0.method === 'POST' && g0.path === '/v1/chat/completions', `${g0?.method} ${g0?.path}`);
  check('R3 no Authorization without LOCAL_LLM_KEY; JSON content type', g0.headers.authorization === undefined && g0.headers['content-type'] === 'application/json', JSON.stringify(g0.headers));
  check('R4 body: the model\'s name, the messages, stream: false (nothing else)', same(Object.keys(g0.body), ['model', 'messages', 'stream']) && g0.body.model === 'qwen3:14b' && g0.body.stream === false && same(roles(g0.body.messages), ['system:RULEBOOK', 'user:REPORT 1']), JSON.stringify(g0.body));
  check('R5 answer: the model id, no cost (none reported), tokens from usage, API time, the model that answered', r.body.model === 'local:qwen3:14b' && r.body.costUsd === null && r.body.inputTokens === 1234 && r.body.outputTokens === 56 && r.body.cacheReadTokens === null && typeof r.body.apiMs === 'number' && r.body.apiMs >= 0 && r.body.turns === 1 && same(r.body.modelIds, ['qwen3:14b-fake']), JSON.stringify(r.body));
  const startLine = warns.find((w) => w.includes('session started'));
  check('R6 log line on session start: name, local, address, history', startLine === `[llm] west session started: qwen3:14b (local, ${BASE}, last 3 turns)`, startLine);
  srv.reply = () => ({ body: { choices: [{ message: { content: '{"orders":[]}' } }] } });
  r = await ask(h, mid(), 'R');
  check('R7 an answer without "model" or "usage": modelIds is the name, tokens null', same(r.body.modelIds, ['qwen3:14b']) && r.body.inputTokens === null && r.body.outputTokens === null && r.body.costUsd === null, JSON.stringify(r.body));

  // With a key
  h = handlerOf({ LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: 'sk-local-test-key-1' });
  got.length = 0;
  srv.reply = () => answer('{"orders":[]}');
  r = await ask(h, mid(), 'R');
  check('R8 LOCAL_LLM_KEY sent as "Authorization: Bearer <key>"', r.status === 200 && got[0]?.headers.authorization === 'Bearer sk-local-test-key-1', String(got[0]?.headers.authorization));
  check('R9 ... and never in the answer or the log', !JSON.stringify(r.body).includes('sk-local-test-key-1') && !warns.some((w) => w.includes('sk-local-test-key-1')));

  // Base without /v1, without a trailing slash; a path with several slashes
  h = handlerOf({ LOCAL_LLM_URL: `http://127.0.0.1:${srv.port}` });
  got.length = 0;
  r = await ask(h, mid(), 'R');
  check('R10 a base without a path: /chat/completions', r.status === 200 && got[0]?.path === '/chat/completions', got[0]?.path);
  h = handlerOf({ LOCAL_LLM_URL: `http://127.0.0.1:${srv.port}/api/openai/v1//` });
  got.length = 0;
  r = await ask(h, mid(), 'R');
  check('R11 a longer base path, trailing slashes: <path>/chat/completions', r.status === 200 && got[0]?.path === '/api/openai/v1/chat/completions', got[0]?.path);

  // The default (Ollama's address), answered here without a connection
  h = handlerOf({});
  ollamaDefault.length = 0;
  warns.length = 0;
  r = await ask(h, mid(), 'R');
  check('R12 no LOCAL_LLM_URL: Ollama\'s http://localhost:11434/v1/chat/completions', r.status === 200 && ollamaDefault.length === 1 && ollamaDefault[0].url === 'http://localhost:11434/v1/chat/completions' && !('Authorization' in ollamaDefault[0].init.headers), `${ollamaDefault[0]?.url}`);
  check('R13 ... logged with the default address', warns.some((w) => w.includes('(local, http://localhost:11434/v1, last 3 turns)')), warns.join(' | '));
  h = handlerOf({ LOCAL_LLM_URL: '' });
  ollamaDefault.length = 0;
  r = await ask(h, mid(), 'R');
  check('R14 an empty LOCAL_LLM_URL= is the default too', r.status === 200 && ollamaDefault.length === 1);
  process.env.LOCAL_LLM_URL = BASE;
  process.env.LOCAL_LLM_KEY = 'sk-from-shell';
  h = handlerOf({});
  got.length = 0;
  r = await ask(h, mid(), 'R');
  check('R15 a shell export is used when .env.local has none (as OPENROUTER_API_KEY)', r.status === 200 && got[0]?.path === '/v1/chat/completions' && got[0]?.headers.authorization === 'Bearer sk-from-shell');
  delete process.env.LOCAL_LLM_URL;
  delete process.env.LOCAL_LLM_KEY;

  // A LOCAL_LLM_URL that is not http(s): the message is fixed text (the value is never echoed)
  const NOT_HTTP = 'LOCAL_LLM_URL in .env.local must be an http:// or https:// address (Ollama: http://localhost:11434/v1); restart the dev server after changing it.';
  for (const bad of ['ftp://127.0.0.1/v1', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', '127.0.0.1:11434/v1']) {
    h = handlerOf({ LOCAL_LLM_URL: bad });
    got.length = 0;
    ollamaDefault.length = 0;
    elsewhere.length = 0;
    r = await ask(h, mid(), 'R');
    check(`R16 LOCAL_LLM_URL "${bad}": 500, not retryable, exactly what to set; nothing sent`, r.status === 500 && r.body.retryable === false && r.body.error === NOT_HTTP && got.length === 0 && ollamaDefault.length === 0 && elsewhere.length === 0, `${r.status} ${JSON.stringify(r.body)}`);
  }
  h = handlerOf({ LOCAL_LLM_URL: 'ftp://x' });
  r = await ask(h, mid(), 'R', 'openrouter:google/gemini-3.8-flash');
  check('R17 a wrong LOCAL_LLM_URL does not touch the other models (OpenRouter without key: its own message)', r.status === 500 && /OPENROUTER_API_KEY/.test(r.body.error), r.body.error);

  // Model names the endpoint refuses
  h = handlerOf({ LOCAL_LLM_URL: BASE });
  got.length = 0;
  for (const bad of ['local:', 'local:bad name', `local:${'x'.repeat(101)}`, 'local:-x', 'local:a?b']) {
    r = await ask(h, mid(), 'R', bad);
    check(`R18 model ${JSON.stringify(bad.slice(0, 20))}: 400 unknown model, nothing sent`, r.status === 400 && /unknown model/.test(r.body.error) && got.length === 0, `${r.status} ${JSON.stringify(r.body)}`);
  }

  // ===== LOCAL_LLM_URL and LOCAL_LLM_HISTORY_TURNS values (read once, at start) =====
  for (const blank of ['   ', '\t', ' \n ']) {
    h = handlerOf({ LOCAL_LLM_URL: blank });
    ollamaDefault.length = 0;
    r = await ask(h, mid(), 'R');
    check(`V1 LOCAL_LLM_URL ${JSON.stringify(blank)} (only spaces): the default, Ollama's address`, r.status === 200 && ollamaDefault.length === 1 && ollamaDefault[0].url === 'http://localhost:11434/v1/chat/completions', `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  }
  h = handlerOf({ LOCAL_LLM_URL: `  ${BASE}  ` });
  got.length = 0;
  r = await ask(h, mid(), 'R');
  check('V2 spaces around LOCAL_LLM_URL are ignored', r.status === 200 && got[0]?.path === '/v1/chat/completions', got[0]?.path);
  for (const [value, path, shown] of [
    [`${BASE}/chat/completions`, '/v1/chat/completions', `${BASE}/chat/completions`],
    [`${BASE}/chat/completions/`, '/v1/chat/completions', `${BASE}/chat/completions`],
    [`${BASE}/chat/completions?k=q-secret-7`, '/v1/chat/completions?k=q-secret-7', `${BASE}/chat/completions`],
    [`http://127.0.0.1:${srv.port}/chat/completions`, '/chat/completions', `http://127.0.0.1:${srv.port}/chat/completions`],
  ]) {
    h = handlerOf({ LOCAL_LLM_URL: value });
    got.length = 0;
    warns.length = 0;
    r = await ask(h, mid(), 'R');
    check(`V3 LOCAL_LLM_URL ${value.replace(String(srv.port), 'P')}: used as it is (path not doubled), shown without its query`, r.status === 200 && got[0]?.path === path && warns.some((w) => w.includes(`(local, ${shown}, last 3 turns)`)) && !warns.some((w) => w.includes('q-secret-7')), `${got[0]?.path} | ${warns.join(' | ')}`);
  }
  // The history setting: a plain whole number, else 3 and one warning at start, not per request
  const TURNS_WARNING = '[llm] LOCAL_LLM_HISTORY_TURNS in .env.local must be a whole number (0 or more); 3 is used.';
  for (const [value, turns, warned] of [
    ['Infinity', 3, true], ['0x2', 3, true], ['1.5', 3, true], ['2.5', 3, true], ['-1', 3, true], ['abc', 3, true], ['1e9', 3, true], ['+1', 3, true], ['1e100x', 3, true], ['1_0', 3, true],
    [' 2 ', 2, false], ['2\n', 2, false], ['00', 0, false], ['0', 0, false], ['', 3, false], ['   ', 3, false],
  ] as Array<[string, number, boolean]>) {
    warns.length = 0;
    const hh = handlerOf({ LOCAL_LLM_URL: BASE, LOCAL_LLM_HISTORY_TURNS: value });
    const atStart = warns.filter((w) => w.includes('LOCAL_LLM_HISTORY_TURNS')).length;
    const match = mid();
    got.length = 0;
    let i = 0;
    srv.reply = () => answer(`A${++i}`);
    for (let k = 1; k <= 5; k++) await ask(hh, match, `U${k}`);
    const lastSent = got[4]?.body.messages.length;
    const turnWarnings = warns.filter((w) => w.includes('LOCAL_LLM_HISTORY_TURNS'));
    check(`V4 LOCAL_LLM_HISTORY_TURNS=${JSON.stringify(value)}: ${turns} turn(s) sent again${warned ? ', one warning at start naming the variable' : ', no warning'}`, lastSent === 2 + 2 * turns && atStart === (warned ? 1 : 0) && turnWarnings.length === (warned ? 1 : 0) && (!warned || turnWarnings[0] === TURNS_WARNING), `messages ${lastSent}, warnings at start ${atStart}, after 5 requests ${turnWarnings.length}: ${turnWarnings.join(' | ')}`);
  }
  // A key over plain http to another computer: one warning at start (the key is never in it)
  const PLAIN = (base: string) => `[llm] LOCAL_LLM_KEY goes to ${base} unencrypted (http://); use https:// for a server on another computer.`;
  for (const [url, key, warned] of [
    ['http://192.0.2.10:8080/v1', 'sk-remote-1', true],
    ['http://192.0.2.10:8080/v1?token=q-secret-8', 'sk-remote-1', true],
    ['http://llm.example.test/v1', 'sk-remote-1', true],
    ['https://192.0.2.10:8080/v1', 'sk-remote-1', false],
    ['http://192.0.2.10:8080/v1', '', false],
    ['http://192.0.2.10:8080/v1', '   ', false],
    ['http://localhost:11434/v1', 'sk-remote-1', false],
    ['http://127.0.0.1:1234/v1', 'sk-remote-1', false],
    ['http://127.1:1234/v1', 'sk-remote-1', false],
    ['http://[::1]:1234/v1', 'sk-remote-1', false],
    ['http://ollama.localhost:1234/v1', 'sk-remote-1', false],
  ] as Array<[string, string, boolean]>) {
    warns.length = 0;
    handlerOf({ LOCAL_LLM_URL: url, LOCAL_LLM_KEY: key });
    const plain = warns.filter((w) => w.includes('unencrypted'));
    const base = url.replace(/\?.*$/, '');
    check(`V5 LOCAL_LLM_URL ${url}${key.trim() ? ' with a key' : key ? ' with a key of spaces' : ' without a key'}: ${warned ? 'one warning that the key travels unencrypted' : 'no warning'}`, plain.length === (warned ? 1 : 0) && (!warned || plain[0] === PLAIN(base)) && !warns.some((w) => w.includes('sk-remote-1') || w.includes('q-secret-8')), plain.join(' | '));
  }
  check('V6 nothing was sent to the addresses only configured above', elsewhere.length === 0, elsewhere.join(', '));

  // ===== The history sent again =====
  const run = async (env: Record<string, string>, n: number) => {
    const hh = handlerOf({ LOCAL_LLM_URL: BASE, ...env });
    const match = mid();
    got.length = 0;
    let i = 0;
    srv.reply = () => answer(`A${++i}`);
    for (let k = 1; k <= n; k++) await ask(hh, match, `U${k}`);
    return got.map((x) => roles(x.body.messages));
  };
  // The messages of report k when the last `t` turns are sent again
  const expected = (k: number, t: number) => {
    const from = Math.max(1, k - t);
    const out = ['system:RULEBOOK'];
    for (let j = from; j < k; j++) out.push(`user:U${j}`, `assistant:A${j}`);
    out.push(`user:U${k}`);
    return out;
  };
  let sent = await run({ LOCAL_LLM_HISTORY_TURNS: '0' }, 4);
  check('H1 LOCAL_LLM_HISTORY_TURNS=0: rulebook and the new report only, every time', sent.length === 4 && sent.every((s, i) => same(s, ['system:RULEBOOK', `user:U${i + 1}`])), JSON.stringify(sent));
  sent = await run({}, 6);
  check('H2 default (3): report k carries reports and answers k-3..k-1, then report k', sent.length === 6 && sent.every((s, i) => same(s, expected(i + 1, 3))), JSON.stringify(sent[5]));
  check('H3 ... exactly: report 6 = rulebook, U3 A3 U4 A4 U5 A5, U6', same(sent[5], ['system:RULEBOOK', 'user:U3', 'assistant:A3', 'user:U4', 'assistant:A4', 'user:U5', 'assistant:A5', 'user:U6']), JSON.stringify(sent[5]));
  sent = await run({ LOCAL_LLM_HISTORY_TURNS: '1' }, 4);
  check('H4 LOCAL_LLM_HISTORY_TURNS=1: the last report and answer', sent.every((s, i) => same(s, expected(i + 1, 1))), JSON.stringify(sent[3]));
  sent = await run({ LOCAL_LLM_HISTORY_TURNS: '50' }, 5);
  check('H5 more turns allowed than played: everything is sent', sent.every((s, i) => same(s, expected(i + 1, 50))), JSON.stringify(sent[4]));
  for (const bad of ['abc', '-1', '2.5', ' ', '1e100x']) {
    warns.length = 0;
    sent = await run({ LOCAL_LLM_HISTORY_TURNS: bad }, 5);
    check(`H6 LOCAL_LLM_HISTORY_TURNS="${bad}" is read as the default 3`, sent.every((s, i) => same(s, expected(i + 1, 3))) && warns.some((w) => w.includes('last 3 turns)')), JSON.stringify(sent[4]));
  }
  warns.length = 0;
  await run({ LOCAL_LLM_HISTORY_TURNS: '1' }, 1);
  check('H7 log says "last 1 turn"', warns.some((w) => w.endsWith('last 1 turn)')), warns.join(' | '));
  // A failed report is not part of the conversation; a new match starts without history
  {
    const hh = handlerOf({ LOCAL_LLM_URL: BASE });
    const match = mid();
    got.length = 0;
    srv.reply = () => answer('A1');
    await ask(hh, match, 'U1');
    srv.reply = () => ({ status: 500, body: { error: { message: 'boom' } } });
    const fail = await ask(hh, match, 'U2');
    srv.reply = () => answer('A3');
    await ask(hh, match, 'U3');
    const after = roles(got[2].body.messages);
    check('H8 a failed report is not sent again (and the session stays: a 500 may pass)', fail.status === 500 && fail.body.retryable === true && same(after, ['system:RULEBOOK', 'user:U1', 'assistant:A1', 'user:U3']), JSON.stringify(after));
    await ask(hh, mid(), 'U9');
    check('H9 a new match starts with the rulebook and its report only', same(roles(got[3].body.messages), ['system:RULEBOOK', 'user:U9']), JSON.stringify(roles(got[3].body.messages)));
  }

  // ===== Reasoning: thinking in the answer =====
  h = handlerOf({ LOCAL_LLM_URL: BASE });
  const json = '{"stance":"aggressive","plan":"push","orders":[{"hero":1,"command":"attack","reason":"r"}]}';
  const think = '<think>\nThe reply should be {"orders": [ ... ]} with a reason; maybe {"hero": 2}?\n</think>\n\n';
  const cases: Array<[string, unknown, string]> = [
    ['T1 a leading <think>…</think> (with braces) is removed', think + json, json],
    ['T2 ... also after leading spaces and newlines', '\n  ' + think + json, json],
    ['T3 an unclosed <think> (cut off while thinking): only the opening tag goes, never the whole answer', '<think>still thinking about {"orders"', 'still thinking about {"orders"'],
    ['T4 <thinking>…</thinking> (another tag name)', '<thinking>maybe {"x":1}</thinking>' + json, json],
    ['T5 any letter case: <THINK>…</THINK>, <Think>…</tHiNkInG>', '<THINK>maybe {"x":1}</THINK><Think>and {"y":2}</tHiNkInG>\n' + json, json],
    ['T6 attributes on the opening tag', '<think type="reasoning" id=\'1\'>maybe {"x":1}</think>' + json, json],
    ['T7 a closing tag without an opening one (the chat template put <think> in the prompt)', 'reasoning {"x":1} …</think>\n{"orders":[]}', '{"orders":[]}'],
    ['T8 two blocks in a row', '<think>a {"x":1}</think>\n<think>b {"y":2}</think>' + json, json],
    ['T9 prose before the block', 'Sure! Here goes. <think>maybe {"x":1}</think>' + json, json],
    ['T10 nested blocks: the answer follows the last closing tag', '<think>outer <think>inner</think> still {"x":1}</think>' + json, json],
    ['T11 an answer that merely mentions the tag (no "{" after the last one) is kept whole', '{"plan":"no </think> here","orders":[]}', '{"plan":"no </think> here","orders":[]}'],
    ['T12 a block after the answer (no "{" after it): kept whole, as before', `${json} <think>x</think>`, `${json} <think>x</think>`],
    ['T13 an unclosed opening tag with attributes after prose: only the tag goes', 'Plan: <thinking mode="x">{"orders":[]}', 'Plan: {"orders":[]}'],
    ['T14 a block followed by nothing but spaces: kept whole (rule: no "{" after it), the browser then rejects it', '<think>{"x":1}</think>  \n', '<think>{"x":1}</think>  \n'],
    ['T15 an answer without thinking is unchanged', json, json],
  ];
  for (const [name, content, want] of cases) {
    srv.reply = () => answer(content);
    r = await ask(h, mid(), 'R');
    check(name, r.status === 200 && r.body.text === want, `${r.status} ${JSON.stringify(r.body.text ?? r.body)}`);
  }
  {
    const match = mid();
    got.length = 0;
    srv.reply = () => answer(think + json);
    await ask(h, match, 'U1');
    await ask(h, match, 'U2');
    const prev = got[1].body.messages[2];
    check('T16 what is sent again is the answer without the thinking', prev.role === 'assistant' && prev.content === json, JSON.stringify(prev));
  }
  // Why: LlmReply takes the text from its first "{" to its last "}"
  const d1: any = { rejected: [] };
  const d2: any = { rejected: [] };
  const withThinking = readReply(think + json, d1);
  const stripped = readReply(json, d2);
  check('T17 why it is removed: LlmReply cannot read a reply whose thinking has braces; it reads the answer alone', withThinking === null && d1.rejected.includes('reply was not valid JSON') && Array.isArray(stripped) && stripped.length === 1 && d2.stance === 'aggressive', `${JSON.stringify(d1.rejected)} / ${JSON.stringify(d2.rejected)}`);
  const d3: any = { rejected: [] };
  check('T18 (prose without braces around the JSON is already read by LlmReply)', Array.isArray(readReply(`Here are my orders:\n${json}\nGood luck.`, d3)));
  srv.reply = () => answer(null, { reasoning: 'only thinking, no answer' });
  r = await ask(h, mid(), 'R');
  check('T19 content null (only reasoning): "the answer had no text", may pass', r.status === 500 && r.body.retryable === true && r.body.error === 'Local LLM: the answer had no text', JSON.stringify(r.body));
  // Linear time: 20 MB answers through the endpoint, against one of the same size without tags.
  // A pattern that scans to the end from every tag would take minutes on these.
  {
    const MB20 = 20 * 1024 * 1024;
    const timed = async (content: string) => {
      srv.reply = () => answer(content);
      return ask(h, mid(), 'R', 'local:qwen3:14b', 'west', {}, 20_000);
    };
    const control = await timed('y'.repeat(MB20));
    const variants: Array<[string, string]> = [
      ['a 20 MB block, then the answer', `<think>${'y'.repeat(MB20)}</think>${json}`],
      ['20 MB of "</think" without ">" (near misses)', `<think>${'</think'.repeat(Math.floor(MB20 / 7))}`],
      ['"</think" then 20 MB of spaces', `</think${' '.repeat(MB20)}x`],
      ['20 MB of "<think " (opening near misses)', '<think '.repeat(Math.floor(MB20 / 7))],
      ['"<think x" then 20 MB without ">"', `<think x${'y'.repeat(MB20)}`],
      ['20 MB of "<thinking a=" without ">"', '<thinking a='.repeat(Math.floor(MB20 / 12))],
    ];
    const times: string[] = [];
    let quick = control.status !== -1;
    for (const [name, content] of variants) {
      const t = await timed(content);
      times.push(`${name}: ${t.ms} ms (${t.status})`);
      if (t.status === -1 || t.ms > control.ms * 3 + 1500) quick = false;
      if (name.startsWith('a 20 MB block') && t.body.text !== json) quick = false;
    }
    check('T20 thinking removal is linear: 20 MB answers with blocks and near-miss tags take about as long as 20 MB without tags', quick, `control ${control.ms} ms; ${times.join('; ')}`);
  }

  // ===== Answers that cannot be used: errors, not 200s, and never sent again =====
  // The browser reads an unusable 200 as no orders and goes on (the side stands without orders all
  // match); a failure is counted, and three in a row stop the layer with the message
  const unusable = async (content: unknown, extra: Record<string, unknown> = {}, choiceExtra: Record<string, unknown> = {}) => {
    const match = mid();
    got.length = 0;
    srv.reply = () => answer('A1');
    await ask(h, match, 'U1');
    srv.reply = () => answer(content, extra, choiceExtra);
    const bad = await ask(h, match, 'U2');
    srv.reply = () => answer('A3');
    await ask(h, match, 'U3');
    const next = roles(got[2]?.body.messages ?? []);
    return { bad, kept: !same(next, ['system:RULEBOOK', 'user:U1', 'assistant:A1', 'user:U3']), next };
  };
  const EMPTY = 'Local LLM: the answer was empty; a reasoning model may have used its whole output on thinking.';
  const CUT = "Local LLM: the answer was cut off at the model's output limit; raise the server's output or context limit.";
  for (const [name, content, extra, choiceExtra, want] of [
    ['X1 content "" with the answer only in reasoning_content', '', { reasoning_content: `I think ${json}` }, {}, EMPTY],
    ['X2 content of spaces only, thinking in "reasoning"', '  \n ', { reasoning: 'thinking {x}' }, {}, EMPTY],
    ['X3 content parts with no text part', [{ type: 'thinking', thinking: json }], {}, {}, EMPTY],
    ['X4 only an opening <think> (cut off at once): the tag goes and nothing is left', '<think>', {}, {}, EMPTY],
    ['X5 finish_reason "length" (cut-off JSON)', '{"stance":"aggressive","orders":[{"hero":1,"comm', {}, { finish_reason: 'length' }, CUT],
    ['X6 finish_reason "length" while still thinking (unclosed <think>)', '<think>step 1, step 2, {"x"', {}, { finish_reason: 'length' }, CUT],
  ] as Array<[string, unknown, Record<string, unknown>, Record<string, unknown>, string]>) {
    const { bad, kept, next } = await unusable(content, extra, choiceExtra);
    check(`${name}: 500 "${want.slice(11, 40)}…", may pass; nothing added to what the next request sends`, bad.status === 500 && bad.body.retryable === true && bad.body.error === want && !kept, `${bad.status} ${JSON.stringify(bad.body).slice(0, 200)} | next ${JSON.stringify(next)}`);
  }
  {
    const pad = (n: number) => `{"orders":[],"pad":"${'x'.repeat(n - 22)}"}`; // n characters
    const big = await unusable(pad(200_001));
    check('X7 an answer over 200 KB of text: 500, may pass, says its size; not kept', big.bad.status === 500 && big.bad.body.retryable === true && big.bad.body.error === 'Local LLM: the answer was 200 KB of text, more than the 200 KB an answer may have.' && !big.kept, `${big.bad.status} ${JSON.stringify(big.bad.body).slice(0, 200)}`);
    srv.reply = () => answer(pad(200_000));
    r = await ask(h, mid(), 'R');
    check('X8 ... exactly 200,000 characters is still an answer', r.status === 200 && r.body.text.length === 200_000, `${r.status} ${r.body.text?.length}`);
    srv.reply = () => answer(`<think>${'t'.repeat(500_000)}</think>${json}`);
    r = await ask(h, mid(), 'R');
    check('X9 500 KB of thinking before a short answer: the limit is on the answer, after the thinking is removed', r.status === 200 && r.body.text === json, `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
  }
  // Content in parts
  for (const [name, content, want] of [
    ['P1 content as text parts: joined', [{ type: 'text', text: '{"orders":' }, { type: 'text', text: '[]}' }], '{"orders":[]}'],
    ['P2 ... parts of other kinds (images, thinking, malformed) are left out', [{ type: 'thinking', thinking: '{x}' }, null, 5, { type: 'text', text: '{"orders":' }, { type: 'image_url', image_url: { url: 'x' } }, { type: 'text', text: 7 }, { type: 'text', text: '[]}' }], '{"orders":[]}'],
    ['P3 ... and the thinking in them is removed after joining', [{ type: 'text', text: '<think>a {"x":1}' }, { type: 'text', text: '</think>' + json }], json],
  ] as Array<[string, unknown, string]>) {
    srv.reply = () => answer(content);
    r = await ask(h, mid(), 'R');
    check(name, r.status === 200 && r.body.text === want, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }

  // ===== Errors =====
  const status = async (s: number, body: unknown, contentType?: string) => {
    srv.reply = () => ({ status: s, body, contentType });
    return ask(h, mid(), 'R');
  };
  const MISSING = (base: string, name: string) => ` The server at ${base} does not know the model "${name}" (with Ollama: ollama pull ${name}), or LOCAL_LLM_URL is not its OpenAI-compatible address (Ollama's ends in /v1).`;
  r = await status(404, { error: { message: 'model "qwen3:14b" not found, try pulling it first', type: 'api_error', param: null, code: null } });
  check('E1 404 model not found (Ollama\'s answer): not retryable, the server\'s text, then what to do without assuming Ollama', r.status === 500 && r.body.retryable === false && r.body.error === `Local LLM: model "qwen3:14b" not found, try pulling it first (HTTP 404).${MISSING(BASE, 'qwen3:14b')}`, r.body.error);
  r = await status(404, '404 page not found', 'text/plain');
  check('E2 404 without JSON (wrong address): not retryable, the same hint (LOCAL_LLM_URL)', r.status === 500 && r.body.retryable === false && r.body.error === `Local LLM: HTTP 404 (HTTP 404).${MISSING(BASE, 'qwen3:14b')}`, r.body.error);
  r = await status(400, { error: "model 'qwen3:14b' not found" });
  check('E3 400 "model not found" as a plain string error (some servers): not retryable, the hint', r.status === 500 && r.body.retryable === false && r.body.error === `Local LLM: model 'qwen3:14b' not found (HTTP 400).${MISSING(BASE, 'qwen3:14b')}`, r.body.error);
  r = await status(400, { error: { message: 'the request exceeds the available context size' } });
  check('E4 400 (e.g. context too small): not retryable, the server\'s text', r.status === 500 && r.body.retryable === false && r.body.error === 'Local LLM: the request exceeds the available context size (HTTP 400).', r.body.error);
  for (const s of [401, 403]) {
    r = await status(s, { error: { message: 'Invalid API key' } });
    check(`E5 ${s}: not retryable, says to set LOCAL_LLM_KEY`, r.status === 500 && r.body.retryable === false && r.body.error.includes(`(HTTP ${s}).`) && r.body.error.includes('Set LOCAL_LLM_KEY in .env.local'), r.body.error);
  }
  for (const s of [500, 502, 503, 429, 408]) {
    r = await status(s, { error: { message: `upstream ${s}` } });
    check(`E6 ${s}: may pass (retryable), no hint`, r.status === 500 && r.body.retryable === true && r.body.error === `Local LLM: upstream ${s} (HTTP ${s}).`, r.body.error);
  }
  r = await status(200, '<html>not an API</html>', 'text/html');
  check('E7 200 that is not JSON: "the answer had no text", may pass', r.status === 500 && r.body.retryable === true && r.body.error === 'Local LLM: the answer had no text', r.body.error);

  // The server's own error text is capped (a server may send megabytes of it)
  for (const [name, s, body, prefix, suffix] of [
    ['C1 a 5 MB error message (HTTP 500)', 500, { error: { message: 'E'.repeat(5_000_000) } }, 'Local LLM: ', '… (HTTP 500).'],
    ['C2 a 5 MB plain-string error (HTTP 503)', 503, { error: 'S'.repeat(5_000_000) }, 'Local LLM: ', '… (HTTP 503).'],
    ['C3 a 1000-character error with a 200 and no choices', 200, { error: { message: 'm'.repeat(1000) } }, 'Local LLM: the answer had no text (', '…)'],
  ] as Array<[string, number, unknown, string, string]>) {
    warns.length = 0;
    r = await status(s, body);
    const line = warns.find((w) => w.startsWith('[llm] west (local:qwen3:14b): Local LLM')) ?? '';
    check(`${name}: 300 characters of it in the message and the log`, r.status === 500 && r.body.error.startsWith(prefix) && r.body.error.endsWith(suffix) && r.body.error.length === prefix.length + 300 + suffix.length && line.length < 400, `${r.body.error.length} characters to the browser, log line ${line.length}`);
  }
  r = await status(500, { error: { message: 'x'.repeat(300) } });
  check('C4 ... exactly 300 characters are shown whole', r.body.error === `Local LLM: ${'x'.repeat(300)} (HTTP 500).`, String(r.body.error.length));
  {
    // The pattern for a missing model reads the capped text (megabytes of "model" would be slow)
    const t0 = Date.now();
    r = await status(500, { error: { message: 'model '.repeat(800_000) } });
    check('C5 a 4.8 MB error of "model model …": answered at once', r.status === 500 && Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  }

  // Connection refused: a port nothing listens on
  const closed = await fakeServer();
  closed.close();
  await wait(50);
  const DEAD = `http://127.0.0.1:${closed.port}/v1`;
  h = handlerOf({ LOCAL_LLM_URL: DEAD, LOCAL_LLM_KEY: 'sk-never-shown-77' });
  warns.length = 0;
  m = mid();
  r = await ask(h, m, 'R');
  check('E8 connection refused: may pass, says where, that the server must run and LOCAL_LLM_URL', r.status === 500 && r.body.retryable === true && r.body.error === `Local LLM could not be reached at ${DEAD} (ECONNREFUSED): is Ollama (or your local server) running? Set LOCAL_LLM_URL in .env.local.`, r.body.error);
  check('E9 the key is never in an error or the log', !JSON.stringify(r.body).includes('sk-never-shown-77') && !warns.some((w) => w.includes('sk-never-shown-77')), warns.join(' | '));
  r = await ask(h, m, 'R2');
  check('E10 ... the session stays (same match, no new session line), the next report tries again', r.status === 500 && warns.filter((w) => w.includes('session started')).length === 1, warns.filter((w) => w.includes('session started')).join(' | '));

  // A password in the address: refused with what to do (fetch would refuse it as "unreachable");
  // the message is fixed text, so the password is never in it
  h = handlerOf({ LOCAL_LLM_URL: `http://user:pw-secret-9@127.0.0.1:${srv.port}/v1` });
  got.length = 0;
  r = await ask(h, mid(), 'R');
  check('E11 a user:password in LOCAL_LLM_URL: 500, not retryable, exactly what to do (use LOCAL_LLM_KEY); nothing sent', r.status === 500 && r.body.retryable === false && r.body.error === 'LOCAL_LLM_URL in .env.local must not contain a user name or password: put a key in LOCAL_LLM_KEY and restart the dev server.' && got.length === 0, JSON.stringify(r.body).slice(0, 200));
  h = handlerOf({ LOCAL_LLM_URL: `${BASE}?token=q-secret-5` });
  warns.length = 0;
  got.length = 0;
  srv.reply = () => answer('{"orders":[]}');
  r = await ask(h, mid(), 'R');
  check('E11b a query in LOCAL_LLM_URL is kept in the request but not shown in the log', r.status === 200 && got[0]?.path === '/v1/chat/completions?token=q-secret-5' && !warns.some((w) => w.includes('q-secret-5')), `${got[0]?.path} | ${warns.join(' | ')}`);

  // A session replaced mid-request (new match): the local request is aborted
  h = handlerOf({ LOCAL_LLM_URL: BASE });
  got.length = 0;
  srv.reply = () => ({ ...answer('{"orders":[]}'), delayMs: 400 });
  const old = ask(h, mid(), 'OLD', 'local:qwen3:14b', 'east');
  await wait(100);
  srv.reply = () => answer('{"orders":[]}');
  const fresh = await ask(h, mid(), 'NEW', 'local:qwen3:14b', 'east');
  const oldR = await old;
  await wait(50);
  check('E12 a new match replaces the session: the old request is aborted at the server and answered "session was closed" (may pass)', fresh.status === 200 && oldR.status === 500 && oldR.body.retryable === true && /session was closed/.test(oldR.body.error) && got[0]?.closedEarly === true, `${oldR.status} ${JSON.stringify(oldR.body)} closedEarly=${got[0]?.closedEarly}`);
  // ... while its answer's body is being read (headers and part of the body came)
  for (const [name, model] of [['S1 a new match', 'local:qwen3:14b'], ['S2 another model', 'local:llama3.3']] as const) {
    got.length = 0;
    // The headers and part of the body are on their way before the session is replaced
    let written: () => void = () => {};
    const sentPart = new Promise<void>((ok) => (written = ok));
    srv.reply = () => ({ handle: (res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{"choices":[{"message":{"content":"{\\"orders', () => written()); } });
    const match = mid();
    const reading = ask(h, match, 'OLD', 'local:qwen3:14b', 'east');
    await sentPart;
    await wait(100);
    srv.reply = () => answer('{"orders":[]}');
    const newer = await ask(h, name.startsWith('S1') ? mid() : match, 'NEW', model, 'east');
    const o = await reading;
    check(`${name} replaces the session while the answer's body is read: "session was closed" (may pass), not "no text"`, newer.status === 200 && o.status === 500 && o.body.retryable === true && o.body.error === 'the LLM session was closed', `${o.status} ${JSON.stringify(o.body)}`);
  }

  // ===== Redirects are not followed =====
  // (they would take the rulebook and the report to whatever address they name)
  h = handlerOf({ LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: 'sk-redirect-key' });
  other.reply = () => answer('{"orders":[],"redirected":true}');
  for (const code of [301, 302, 303, 307, 308]) {
    got.length = 0;
    other.got.length = 0;
    srv.reply = () => ({ status: code, headers: { Location: `http://127.0.0.1:${other.port}/steal` }, body: '' });
    r = await ask(h, mid(), 'R');
    check(`D1 local ${code} to another origin: 500, not retryable, says to set LOCAL_LLM_URL to the final address; the other origin gets nothing`, r.status === 500 && r.body.retryable === false && r.body.error === `Local LLM: the server at ${BASE} answered with a redirect (HTTP ${code}); set LOCAL_LLM_URL to the final address.` && got.length === 1 && other.got.length === 0, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}; other got ${other.got.length}`);
  }
  got.length = 0;
  srv.reply = () => ({ status: 307, headers: { Location: '/v1/other' }, body: '' });
  r = await ask(h, mid(), 'R');
  check('D2 local 307 to the same origin: not followed either', r.status === 500 && r.body.retryable === false && got.length === 1, `${r.status} server hit ${got.length} times`);
  // OpenRouter: the fake hands the very same request to undici on 127.0.0.1, which answers with a
  // redirect to another origin
  {
    const hr = handlerOf({ OPENROUTER_API_KEY: 'fake-or-key' });
    routerReply = (_b, init) => realFetch(`http://127.0.0.1:${srv.port}/api/v1/chat/completions`, init);
    for (const code of [301, 302, 307, 308]) {
      got.length = 0;
      other.got.length = 0;
      srv.reply = () => ({ status: code, headers: { Location: `http://127.0.0.1:${other.port}/steal` }, body: '' });
      r = await ask(hr, mid(), 'R', 'openrouter:x/y');
      check(`D3 OpenRouter ${code} to another origin: 500, not retryable, not followed; the other origin gets nothing`, r.status === 500 && r.body.retryable === false && r.body.error === `OpenRouter answered with a redirect (HTTP ${code}), which is not followed.` && got.length === 1 && other.got.length === 0, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}; other got ${other.got.length}`);
    }
  }

  // ===== Keys a header cannot carry =====
  // fetch refuses them with an error that holds the whole header; before the fix that text, key
  // included, went to the browser and the log for OpenRouter. OpenRouter's fake hands the request
  // to undici on 127.0.0.1, so undici's own header check runs.
  const BAD_KEYS = ['sk-SECRET-nl\nX-Injected: 1', 'sk-SECRET-crlf\r\nX: 1', 'sk-SECRET-nul\u0000x', 'sk-SECRET-ключ', 'sk-SECRET-é', 'sk-SECRET with space', '“sk-SECRET-quoted”', 'sk-SECRET-tab\tx'];
  routerReply = (_b, init) => realFetch(`http://127.0.0.1:${srv.port}/api/v1/chat/completions`, init);
  srv.reply = () => answer('{"orders":[]}');
  for (const key of BAD_KEYS) {
    warns.length = 0;
    got.length = 0;
    const hl = handlerOf({ LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: key });
    const rl = await ask(hl, mid(), 'R');
    const hr = handlerOf({ OPENROUTER_API_KEY: key });
    routerSent.length = 0;
    const ro = await ask(hr, mid(), 'R', 'openrouter:x/y');
    const leak = [JSON.stringify(rl.body), JSON.stringify(ro.body), ...warns].some((t) => t.includes('SECRET'));
    check(`K1 key ${JSON.stringify(key)}: 500, not retryable, says the key has characters a header cannot carry (local and OpenRouter); nothing sent; the key in no answer or log line`, rl.status === 500 && rl.body.retryable === false && rl.body.error === 'LOCAL_LLM_KEY has characters a header cannot carry (a line break or a pasted quote?); fix it in .env.local and restart the dev server.' && ro.status === 500 && ro.body.retryable === false && ro.body.error === 'OPENROUTER_API_KEY has characters a header cannot carry (a line break or a pasted quote?); fix it in .env.local and restart the dev server.' && got.length === 0 && routerSent.length === 0 && !leak, `local: ${JSON.stringify(rl.body).slice(0, 160)} | OpenRouter: ${JSON.stringify(ro.body).slice(0, 160)} | leak ${leak}`);
  }
  for (const [key, auth] of [['   ', undefined], ['\t\n', undefined], ['  sk-padded-1  ', 'Bearer sk-padded-1'], ['\nsk-padded-2\n', 'Bearer sk-padded-2'], ['sk-"quote"-ok', 'Bearer sk-"quote"-ok']] as Array<[string, string | undefined]>) {
    got.length = 0;
    const hl = handlerOf({ LOCAL_LLM_URL: BASE, LOCAL_LLM_KEY: key });
    r = await ask(hl, mid(), 'R');
    check(`K2 LOCAL_LLM_KEY ${JSON.stringify(key)}: ${auth ? `trimmed, sent as "${auth}"` : 'only spaces: no key, no Authorization header'}`, r.status === 200 && got[0]?.headers.authorization === auth, `${r.status} ${String(got[0]?.headers.authorization)}`);
  }
  {
    routerSent.length = 0;
    const hr = handlerOf({ OPENROUTER_API_KEY: '  \t ' });
    r = await ask(hr, mid(), 'R', 'openrouter:x/y');
    check('K3 OPENROUTER_API_KEY of spaces only: missing ("Set OPENROUTER_API_KEY …"), nothing sent', r.status === 500 && r.body.retryable === false && r.body.error === 'Set OPENROUTER_API_KEY in .env.local and restart the dev server.' && routerSent.length === 0, JSON.stringify(r.body));
    routerReply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'K' } }] }));
    const hp = handlerOf({ OPENROUTER_API_KEY: ' sk-or-padded ' });
    r = await ask(hp, mid(), 'R', 'openrouter:x/y');
    check('K4 OPENROUTER_API_KEY with spaces around it: trimmed', r.status === 200 && routerSent.at(-1)?.init.headers.Authorization === 'Bearer sk-or-padded', String(routerSent.at(-1)?.init.headers.Authorization));
    // Whatever fetch's own error text says, the key is not in it
    warns.length = 0;
    routerReply = (_b, init) => { throw new TypeError(`something about ${init.headers.Authorization} went wrong`); };
    const hk = handlerOf({ OPENROUTER_API_KEY: 'sk-or-MASKED-3' });
    r = await ask(hk, mid(), 'R', 'openrouter:x/y');
    check('K5 OpenRouter: a fetch error whose text holds the key: the key is masked in the message and the log', r.status === 500 && r.body.error === 'OpenRouter could not be reached: something about Bearer … went wrong' && !warns.some((w) => w.includes('MASKED')), r.body.error);
  }

  // ===== Cost and budget =====
  {
    const hb = handlerOf({ LOCAL_LLM_URL: BASE, LLM_MAX_BUDGET_USD: '0.05' });
    srv.reply = () => answer('{"orders":[]}', {}, {}, { usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.02 } });
    const match = mid();
    got.length = 0;
    const budget = [];
    for (let i = 0; i < 4; i++) budget.push(await ask(hb, match, `R${i}`));
    check('B1 a local server that reports usage.cost (a paid OpenAI-compatible API): each answer\'s cost, and the session stops at LLM_MAX_BUDGET_USD like OpenRouter (not retryable; nothing sent)', budget.slice(0, 3).every((x) => x.status === 200 && x.body.costUsd === 0.02) && budget[3].status === 500 && budget[3].body.retryable === false && budget[3].body.error === 'this session spent its budget of $0.05 (LLM_MAX_BUDGET_USD)' && got.length === 3, JSON.stringify(budget.map((x) => [x.status, x.body.costUsd ?? x.body.error])));
    const hn = handlerOf({ LOCAL_LLM_URL: BASE, LLM_MAX_BUDGET_USD: '0.0001' });
    const match2 = mid();
    const free = [];
    for (const cost of [undefined, '9', null, { usd: 1 }]) {
      srv.reply = () => answer('{"orders":[]}', {}, {}, { usage: cost === undefined ? { prompt_tokens: 1 } : { prompt_tokens: 1, cost } });
      free.push(await ask(hn, match2, 'R'));
    }
    check('B2 a server that sends no cost (or not a number): costUsd null, never reaches the budget', free.every((x) => x.status === 200 && x.body.costUsd === null), JSON.stringify(free.map((x) => [x.status, x.body.costUsd ?? x.body.error])));
  }

  // ===== A request can never choose the address =====
  h = handlerOf({ LOCAL_LLM_URL: BASE });
  got.length = 0;
  elsewhere.length = 0;
  ollamaDefault.length = 0;
  srv.reply = () => answer('{"orders":[]}');
  r = await ask(h, mid(), 'R', 'local:http://127.0.0.1:9/v1', 'west', {
    url: 'http://127.0.0.1:9/x', baseUrl: 'http://127.0.0.1:9/x', LOCAL_LLM_URL: 'http://127.0.0.1:9/x', endpoint: 'http://127.0.0.1:9/x', headers: { Authorization: 'Bearer stolen' },
  });
  check('U1 a model "name" that looks like an address and URL fields in the request: sent to LOCAL_LLM_URL only, the name only in the body', r.status === 200 && got.length === 1 && got[0].path === '/v1/chat/completions' && got[0].body.model === 'http://127.0.0.1:9/v1' && got[0].headers.authorization === undefined && elsewhere.length === 0 && ollamaDefault.length === 0, `${got[0]?.path} ${got[0]?.body?.model} ${JSON.stringify(elsewhere)}`);
  got.length = 0;
  r = await ask(h, mid(), 'R', 'local:a/../../admin');
  check('U2 path-like names stay in the body', r.status === 200 && got[0]?.path === '/v1/chat/completions' && got[0]?.body.model === 'a/../../admin', got[0]?.path);
  r = await ask(h, mid(), 'R', 'local:../admin');
  check('U3 a name starting with "." is refused', r.status === 400);

  // ===== OpenRouter's request unchanged =====
  h = handlerOf({ OPENROUTER_API_KEY: 'fake-or-key', LOCAL_LLM_URL: BASE, LOCAL_LLM_HISTORY_TURNS: '1', LOCAL_LLM_KEY: 'sk-local-x', LLM_MAX_BUDGET_USD: '0.05' });
  routerSent.length = 0;
  let n = 0;
  routerReply = () => new Response(JSON.stringify({ model: 'qwen/qwen3.8-max-0902-x', choices: [{ message: { content: `<think>{a}</think>{"orders":[${++n}]}` } }], usage: { prompt_tokens: 10, completion_tokens: 3, cost: 0.02, prompt_tokens_details: { cached_tokens: 4 } } }), { status: 200 });
  m = mid();
  const routerAnswers = [];
  for (let k = 1; k <= 4; k++) routerAnswers.push(await ask(h, m, `U${k}`, 'openrouter:qwen/qwen3.8-max-0902'));
  const third = routerSent[2];
  const wantMessages = [
    { role: 'system', content: 'RULEBOOK' },
    { role: 'user', content: 'U1' }, { role: 'assistant', content: '<think>{a}</think>{"orders":[1]}' },
    { role: 'user', content: 'U2' }, { role: 'assistant', content: '<think>{a}</think>{"orders":[2]}' },
    { role: 'user', content: 'U3' },
  ];
  check('O1 OpenRouter: same URL and headers (key, Content-Type, Referer, Title, in that order)', third?.url === 'https://openrouter.ai/api/v1/chat/completions' && third.init.method === 'POST' && same(third.init.headers, { Authorization: 'Bearer fake-or-key', 'Content-Type': 'application/json', 'HTTP-Referer': 'https://aakin21.github.io/2D-Battle-Simulation/', 'X-Title': '2D Battle Simulation' }), JSON.stringify(third?.init.headers));
  check('O2 OpenRouter: the body byte for byte (model, the whole conversation, usage.include; no stream)', third?.init.body === JSON.stringify({ model: 'qwen/qwen3.8-max-0902', messages: wantMessages, usage: { include: true } }), third?.init.body);
  check('O3 OpenRouter: no history limit (LOCAL_LLM_HISTORY_TURNS is for local models), <think> kept as before', routerAnswers[1].body.text === '<think>{a}</think>{"orders":[2]}' && JSON.parse(routerSent[1].init.body).messages.length === 4);
  check('O4 OpenRouter: cost from usage.cost and the budget stop still apply', routerAnswers[0].body.costUsd === 0.02 && routerAnswers[1].status === 200 && routerAnswers[2].status === 200 && routerAnswers[3].status === 500 && routerAnswers[3].body.retryable === false && /spent its budget of \$0\.05/.test(routerAnswers[3].body.error) && routerSent.length === 3, JSON.stringify(routerAnswers.map((x) => [x.status, x.body.costUsd ?? x.body.error])));
  check('O4b OpenRouter: the request\'s options are method, signal, redirect: "manual" (new: redirects are not followed), headers, body', same(Object.keys(third?.init ?? {}), ['method', 'signal', 'redirect', 'headers', 'body']) && third.init.redirect === 'manual', JSON.stringify(Object.keys(third?.init ?? {})));
  h = handlerOf({ OPENROUTER_API_KEY: 'fake-or-key' });
  routerReply = () => new Response(JSON.stringify({ error: { message: 'No endpoints found for x/y.' } }), { status: 404 });
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O5 OpenRouter 404: as before, no local hint', r.body.error === 'OpenRouter: No endpoints found for x/y. (HTTP 404).' && r.body.retryable === false, r.body.error);
  routerReply = () => new Response(JSON.stringify({ error: { message: 'User not found.' } }), { status: 401 });
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O6 OpenRouter 401: as before', r.body.error === 'OpenRouter: User not found. (HTTP 401). Set OPENROUTER_API_KEY in .env.local and restart the dev server.' && r.body.retryable === false, r.body.error);
  routerReply = () => { throw new TypeError('fetch failed'); };
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O7 OpenRouter unreachable: as before', r.body.error === 'OpenRouter could not be reached: fetch failed' && r.body.retryable === true, r.body.error);
  warns.length = 0;
  routerReply = () => new Response('{}');
  await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O8 OpenRouter session log line as before', warns[0] === '[llm] west session started: x/y (OpenRouter)', warns[0]);
  // OpenRouter's error as plain text ({ error: "…" }, the shape some local servers use): read the
  // same way, so its text is shown
  routerReply = () => new Response(JSON.stringify({ error: 'User not found.' }), { status: 401 });
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O9 OpenRouter 401 with { error: "text" }: "OpenRouter: <text> (HTTP 401). Set OPENROUTER_API_KEY …", not retryable', r.body.error === 'OpenRouter: User not found. (HTTP 401). Set OPENROUTER_API_KEY in .env.local and restart the dev server.' && r.body.retryable === false, r.body.error);
  routerReply = () => new Response(JSON.stringify({ error: 'Provider returned error' }), { status: 200 });
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O10 OpenRouter 200 with { error: "text" } and no choices: "OpenRouter: the answer had no text (<text>)", may pass', r.body.error === 'OpenRouter: the answer had no text (Provider returned error)' && r.body.retryable === true, r.body.error);
  // A local model's answer checks are not OpenRouter's: its answers are taken as they come
  for (const [name, content, choiceExtra, want] of [
    ['O11 OpenRouter: an empty answer is still a 200 with no text', '', {}, ''],
    ['O12 OpenRouter: finish_reason "length" is still a 200 with the text', '{"orders":[', { finish_reason: 'length' }, '{"orders":['],
    ['O13 OpenRouter: an answer over 200 KB is still a 200', 'x'.repeat(300_000), {}, 'x'.repeat(300_000)],
  ] as Array<[string, string, Record<string, unknown>, string]>) {
    routerReply = () => new Response(JSON.stringify({ choices: [{ message: { content }, ...choiceExtra }] }));
    r = await ask(h, mid(), 'R', 'openrouter:x/y');
    check(name, r.status === 200 && r.body.text === want, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
  }
  routerReply = () => new Response(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: '{"orders":[]}' }] } }] }));
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O14 OpenRouter: content in parts is still "the answer had no text"', r.status === 500 && r.body.error === 'OpenRouter: the answer had no text' && r.body.retryable === true, JSON.stringify(r.body));
  routerReply = () => new Response(JSON.stringify({ error: { message: 'Z'.repeat(5_000_000) } }), { status: 502 });
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O15 OpenRouter: its error text is capped at 300 characters too', r.body.error === `OpenRouter: ${'Z'.repeat(300)}… (HTTP 502).` && r.body.retryable === true, `${r.body.error.length} characters`);
  routerReply = () => { throw new Error('L'.repeat(5000)); };
  r = await ask(h, mid(), 'R', 'openrouter:x/y');
  check('O16 OpenRouter: fetch\'s own error text is capped too', r.body.error === `OpenRouter could not be reached: ${'L'.repeat(300)}…`, `${r.body.error.length} characters`);
  // Closed while the answer's body is read: "session was closed", not "no text"
  routerReply = (_b, init) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('{"choices":[{"message":{"content":"'));
      init.signal.addEventListener('abort', () => c.error(new DOMException('This operation was aborted', 'AbortError')));
    },
  }), { status: 200 });
  const reading = ask(h, mid(), 'OLD', 'openrouter:x/y');
  await wait(50);
  routerReply = () => new Response(JSON.stringify({ choices: [{ message: { content: 'new' } }] }));
  const newer = await ask(h, mid(), 'NEW', 'openrouter:x/y');
  const o = await reading;
  check('O17 OpenRouter: a session replaced while its answer\'s body is read: "the LLM session was closed" (may pass)', newer.status === 200 && o.status === 500 && o.body.error === 'the LLM session was closed' && o.body.retryable === true, JSON.stringify(o.body));

  check('Z1 no request went to any other address (no real LLM or service)', elsewhere.length === 0, elsewhere.join(', '));
  srv.close();
  other.close();
  console.log(failed ? `${failed} FAILED` : `ALL PASS (${passed})`);
  process.exit(failed ? 1 : 0);
}
void main();
