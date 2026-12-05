// Codex and Gemini as sessions (2026-11-22): a model "codex[:<model>]" runs the Codex CLI
// installed on the computer (server/codexSession.ts; since 2026-11-22, CASES 35.1, without OpenAI's
// Codex SDK), one Codex session per side and match: the first report `codex exec --json … -`, every
// later one `codex exec --json … resume <id> -`; a model "gemini:<model>" runs Gemini through the
// Gemini API's Interactions API with GEMINI_API_KEY (server/geminiSession.ts), one conversation per
// side and match chained by previous_interaction_id. FAKES only: a fake `codex` (a node script in a
// temporary folder that is the PATH given to the endpoint; it records its arguments, stdin,
// environment and working folder, reads the rulebook file it is pointed at, keeps "sessions" as
// files so `resume` can find them or not, and answers with the JSON Lines events of codex exec
// --json), a guard that fails the suite if a real claude, codex or gemini would be started, and a
// fake Interactions API on 127.0.0.1 that every request to generativelanguage.googleapis.com is
// handed to (in-process by a fetch wrapper, in the bundled bridge by a preloaded one); any other
// address is refused and counted. No real Codex, Gemini, Claude or other service is ever called.
// Covered: ids and labels; the exact command lines (first report, resume) and the locked-down
// settings; the report alone on stdin; answers and usage; a lost session; errors with retryable
// or not; one at a time; close, timeout and the process group; keys passed on only when set on
// purpose, never shown; the program missing; the status (llm.codex, llm.gemini); the bundled bridge.
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-stub.ts
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { spawn as spawnChild, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { llmEndpoint } from '../../server/llmEndpoint';
import { startBridge, type Bridge } from '../../server/bridge';
import { CodexSession, codexArgs, codexMissing, codexRunner, type CodexRunner } from '../../server/codexSession';
import { codexModel, geminiModelId, isLlmModel, modelLabel } from '../../src/ai/Models';

const REPO = new URL('../../../', import.meta.url).pathname;
const warns: string[] = [];
const allWarns: string[] = [];
console.warn = (...a: unknown[]) => {
  warns.push(a.join(' '));
  allWarns.push(a.join(' '));
};
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  else passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra ? '  (' + (extra.length > 700 ? extra.slice(0, 700) + '…' : extra) + ')' : ''}`);
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let matchNo = 0;
const mid = () => `sm${++matchNo}`;
const temps: string[] = [];
const tempDir = (name: string) => {
  const d = realpathSync(mkdtempSync(join(os.tmpdir(), `sdks-${name}-`)));
  temps.push(d);
  return d;
};
const TMP = os.tmpdir();
const TMP_REAL = realpathSync(TMP);
const norm = (p: string) => (p.startsWith(TMP) ? TMP_REAL + p.slice(TMP.length) : p);
// ... and back, as the server names its folders (os.tmpdir() as it is)
const denorm = (p: string) => (p.startsWith(TMP_REAL) ? TMP + p.slice(TMP_REAL.length) : p);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Fake secrets: none may reach Codex's environment except the one set for it on purpose, or
// appear in any answer, log or output
const SECRET = 'SECRET';
const KEYS: Record<string, string> = {
  OPENROUTER_API_KEY: 'sk-or-SECRET-1',
  LOCAL_LLM_KEY: 'sk-local-SECRET-2',
  ANTHROPIC_API_KEY: 'sk-ant-SECRET-3',
  ANTHROPIC_AUTH_TOKEN: 'auth-SECRET-4',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-SECRET-5',
  TYPESAFE_API_KEY: 'ts-SECRET-6',
  AI_PASSWORD: 'pw-SECRET-7',
  GOOGLE_API_KEY: 'g-SECRET-8',
};
const GEMINI_KEY = 'AIza-gemini-SECRET-9';
const CODEX_KEY = 'sk-codex-SECRET-10';
const OPENAI_KEY = 'sk-openai-SECRET-11';
for (const name of ['LOCAL_LLM_URL', 'LLM_MAX_BUDGET_USD', 'LLM_MODEL', 'AI_ALLOWED_ORIGINS', 'GEMINI_API_KEY', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'CODEX_PATH', 'CODEX_HOME', 'CODEX_SQLITE_HOME', 'CODEX_CA_CERTIFICATE', 'CLI_TOOLS', 'BRIDGE_OPEN'])
  delete process.env[name];
Object.assign(process.env, KEYS);
const seen: string[] = [];

// --- The guard: no real claude, codex or gemini is ever started (only the fakes in this suite's
// own folders, and node / npm for the bundle) ---
const REAL_TOOL = /^(claude|codex|gemini)(\.exe|\.cmd)?$/i;
const spawned: string[] = [];
const realRun: string[] = [];
{
  const cp = createRequire(import.meta.url)('node:child_process');
  const original = cp.spawn;
  cp.spawn = function (command: string, ...rest: unknown[]) {
    const c = String(command);
    spawned.push(c);
    if (REAL_TOOL.test(basename(c)) && !temps.includes(dirname(c))) {
      realRun.push(c);
      throw new Error(`a real ${basename(c)} would have been started: ${c}`);
    }
    return original.call(this, command, ...rest);
  };
  syncBuiltinESMExports();
}

// --- Fetch: the Interactions API to the fake server; anything else but 127.0.0.1 refused ---
const realFetch = globalThis.fetch;
const elsewhere: string[] = [];
const sentToGoogle: Array<{ url: string; init: any }> = [];
let googlePort = 0;
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input instanceof Request ? input.url : input);
  const u = new URL(url);
  if (u.hostname === '127.0.0.1') return realFetch(input, init);
  if (u.origin === 'https://generativelanguage.googleapis.com') {
    sentToGoogle.push({ url, init });
    return realFetch(`http://127.0.0.1:${googlePort}${u.pathname}${u.search}`, init);
  }
  elsewhere.push(url);
  throw new TypeError(`blocked in tests: ${url}`);
}) as typeof fetch;

// --- A fake Interactions API on 127.0.0.1 ---
interface Got { method: string; path: string; headers: http.IncomingHttpHeaders; body: any }
type Reply = { status?: number; body?: unknown; headers?: Record<string, string>; delayMs?: number };
let interactionNo = 0;
const interaction = (text: string | string[], extra: Record<string, unknown> = {}) => ({
  body: {
    id: `v1_fake${++interactionNo}`,
    object: 'interaction',
    status: 'completed',
    model: 'gemini-3.8-flash-001',
    created: '2026-11-22T12:00:00Z',
    updated: '2026-11-22T12:00:01Z',
    steps: [
      { type: 'thought', signature: 'c2ln', summary: [{ type: 'text', text: 'thinking {"orders":[9]}' }] },
      { type: 'model_output', content: (Array.isArray(text) ? text : [text]).map((t) => ({ type: 'text', text: t })) },
    ],
    usage: { total_input_tokens: 1500, total_output_tokens: 50, total_cached_tokens: 100, total_thought_tokens: 30, total_tokens: 1680, total_tool_use_tokens: 0 },
    ...extra,
  },
});
const google = { got: [] as Got[], reply: (_b: any): Reply => interaction('{"orders":[]}') };
function startGoogle(): Promise<() => void> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: any = text;
      try { body = JSON.parse(text); } catch { /* text */ }
      google.got.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body });
      const r = google.reply(body);
      if (r.delayMs) await wait(r.delayMs);
      if (res.destroyed) return;
      res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json', ...r.headers });
      res.end(r.body === undefined ? undefined : typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    googlePort = (server.address() as net.AddressInfo).port;
    resolve(() => { server.closeAllConnections(); server.close(); });
  }));
}

// --- A fake `codex`: records every run and answers with codex exec --json's events ---
// Its behaviour per run comes from mode.json, keyed by the report it gets on stdin ('*': any other)
interface CodexBehaviour {
  answer?: string; // the agent_message's text
  usage?: Record<string, number>;
  threadId?: string; // the id thread.started gives (a new session)
  noThreadStarted?: boolean;
  failTurn?: string; // turn.failed with this message (exit 1)
  errorEvent?: string; // an error event before the answer
  notJson?: boolean; // a line that is not JSON
  noAnswer?: boolean;
  noCompleted?: boolean; // the events end before turn.completed
  stderr?: string;
  exit?: number;
  raw?: string; // printed instead of events
  sleepMs?: number;
  ignoreTerm?: boolean;
  grandchild?: boolean;
}
const NODE = process.execPath;
const FAKEBIN = tempDir('bin'); // the PATH the endpoint gets: a fake "codex"
const LOG = tempDir('log'); // what the fake records, and its "sessions"
const HOME = tempDir('home');
const ORDERS = '{"stance":"aggressive","orders":[]}';
const setModes = (m: Record<string, CodexBehaviour>) => writeFileSync(join(LOG, 'mode.json'), JSON.stringify(m));
const FAKE_CODEX = (log: string) => `#!${NODE}
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const LOG = ${JSON.stringify(log)};
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (stdin += d));
process.stdin.on('end', main);
const emit = (e) => process.stdout.write(JSON.stringify(e) + '\\n');
async function main() {
  const args = process.argv.slice(2);
  let modes = {};
  try { modes = JSON.parse(fs.readFileSync(LOG + '/mode.json', 'utf8')); } catch {}
  const b = modes[stdin] || modes['*'] || {};
  const at = args.indexOf('resume');
  const resumed = at >= 0 ? args[at + 1] : null;
  let rulebook = null;
  const i = args.findIndex((a) => a.startsWith('model_instructions_file='));
  try { rulebook = fs.readFileSync(JSON.parse(args[i].slice('model_instructions_file='.length)), 'utf8'); } catch {}
  fs.appendFileSync(LOG + '/calls.jsonl', JSON.stringify({ exe: process.argv[1], args, stdin, env: process.env, cwd: process.cwd(), cwdEntries: fs.readdirSync('.'), rulebook, pid: process.pid, start: Date.now(), resumed }) + '\\n');
  const done = (code) => { fs.appendFileSync(LOG + '/ends.jsonl', JSON.stringify({ pid: process.pid, end: Date.now() }) + '\\n'); process.exitCode = code; };
  if (b.ignoreTerm) process.on('SIGTERM', () => {});
  if (b.grandchild) {
    const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
    g.unref();
    fs.writeFileSync(LOG + '/grandchild-' + process.pid, String(g.pid));
  }
  if (b.sleepMs) await new Promise((r) => setTimeout(r, b.sleepMs));
  if (b.raw !== undefined) { process.stdout.write(b.raw); if (b.stderr) process.stderr.write(b.stderr); return done(b.exit ?? 0); }
  const sessions = LOG + '/sessions';
  fs.mkdirSync(sessions, { recursive: true });
  let id = resumed;
  if (resumed !== null && !fs.existsSync(sessions + '/' + resumed)) {
    process.stderr.write('Error: thread/resume failed: no rollout found for thread id ' + resumed + '\\n');
    return done(1);
  }
  if (resumed === null) id = b.threadId || randomUUID();
  try { fs.appendFileSync(sessions + '/' + encodeURIComponent(id), JSON.stringify(stdin) + '\\n'); } catch {}
  if (!b.noThreadStarted) emit({ type: 'thread.started', thread_id: id });
  emit({ type: 'turn.started' });
  if (b.errorEvent) emit({ type: 'error', message: b.errorEvent });
  if (b.notJson) process.stdout.write('not JSON {\\n');
  emit({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: 'thinking {"orders":[9]}' } });
  if (b.failTurn) { emit({ type: 'turn.failed', error: { message: b.failTurn } }); if (b.stderr) process.stderr.write(b.stderr); return done(b.exit ?? 1); }
  if (!b.noAnswer) emit({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: b.answer === undefined ? 'codex: ' + stdin : b.answer } });
  if (!b.noCompleted) emit({ type: 'turn.completed', usage: b.usage || { input_tokens: 2000, cached_input_tokens: 500, output_tokens: 60, reasoning_output_tokens: 20 } });
  if (b.stderr) process.stderr.write(b.stderr);
  done(b.exit ?? 0);
}
`;
writeFileSync(join(FAKEBIN, 'codex'), FAKE_CODEX(LOG));
chmodSync(join(FAKEBIN, 'codex'), 0o755);
interface CodexCall { exe: string; args: string[]; stdin: string; env: Record<string, string>; cwd: string; cwdEntries: string[]; rulebook: string | null; pid: number; start: number; resumed: string | null }
const jsonl = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const calls = (): CodexCall[] => jsonl(join(LOG, 'calls.jsonl'));
const ends = (): Array<{ pid: number; end: number }> => jsonl(join(LOG, 'ends.jsonl'));
const clearCalls = () => { for (const f of ['calls.jsonl', 'ends.jsonl']) rmSync(join(LOG, f), { force: true }); };
const threadOf = (c: CodexCall | undefined) => c?.resumed ?? null;
const sessionIds = () => (existsSync(join(LOG, 'sessions')) ? readdirSync(join(LOG, 'sessions')).map(decodeURIComponent) : []);
// The locked-down settings every run carries, in the order the bridge gives them
const CONFIG = (dir: string) => [
  `model_instructions_file=${JSON.stringify(join(dir, 'rulebook.md'))}`,
  'features.shell_tool=false', 'features.view_image=false', 'features.apps=false', 'features.multi_agent=false',
  'features.remote_plugin=false', 'features.hooks=false', 'skills.bundled.enabled=false', 'mcp_servers={}',
  'web_search="disabled"', 'approval_policy="never"', 'sandbox_workspace_write.network_access=false',
];
const ARGS = (dir: string, model: string | null, thread: string | null) => [
  'exec', '--json', ...CONFIG(dir).flatMap((c) => ['--config', c]), ...(model ? ['--model', model] : []),
  '--sandbox', 'read-only', '--cd', join(dir, 'work'), '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
  ...(thread ? ['resume', thread] : []), '-',
];

// --- The endpoint, called in-process ---
type Handler = (req: any, res: any) => Promise<void>;
const endpoints: Array<{ close: () => void }> = [];
function endpointOf(env: Record<string, string>) {
  const e = llmEndpoint({ PATH: FAKEBIN, HOME, ...env }, { query: 'the Agent SDK must not be called in tests' });
  endpoints.push(e);
  return e;
}
interface Res { status: number; body: any; ms: number }
function call(h: Handler, body: object, ms = 15000): Promise<Res> {
  const req: any = Readable.from([JSON.stringify(body)]);
  Object.assign(req, { method: 'POST', url: '/api/llm', headers: { host: 'localhost:5173' }, destroy() {} });
  const t0 = Date.now();
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, writableEnded: false, setHeader() {}, on() {}, off() {} };
    const timer = setTimeout(() => resolve({ status: -1, body: 'pending', ms: Date.now() - t0 }), ms);
    res.end = (b?: string) => {
      res.writableEnded = true;
      clearTimeout(timer);
      seen.push(b ?? '');
      resolve({ status: res.statusCode, body: b ? JSON.parse(b) : null, ms: Date.now() - t0 });
    };
    void h(req, res);
  });
}
const RULEBOOK = 'RULEBOOK: answer with JSON orders.';
const ask = (h: Handler, matchId: string, prompt: string, model: string, side = 'west', extra: object = {}, ms?: number) =>
  call(h, { side, matchId, system: RULEBOOK, prompt, model, ...extra }, ms);

function httpAsk(port: number, method: string, path: string, body?: string): Promise<{ status: number; json: any; body: string }> {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { Host: `127.0.0.1:${port}`, ...(body ? { 'Content-Type': 'application/json' } : {}) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        seen.push(text);
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? -1, json, body: text });
      });
    });
    req.on('error', (e) => resolve({ status: -1, json: null, body: String(e) }));
    req.end(body);
  });
}

async function main() {
  const stopGoogle = await startGoogle();

  // ===== Ids and labels =====
  check('I1 Codex ids: "codex" (its default model) and "codex:<model>"; Gemini ids: "gemini:<model>"', isLlmModel('codex') && same(codexModel('codex'), { model: null }) && same(codexModel('codex:gpt-6.1-sol'), { model: 'gpt-6.1-sol' }) && geminiModelId('gemini:gemini-3.8-flash') === 'gemini-3.8-flash' && isLlmModel('gemini:gemini-4-argon'));
  const bad = ['codex:', 'codex:-x', 'codex:a b', 'Codex', 'codex:a;b', `codex:${'m'.repeat(101)}`, 'gemini', 'gemini:', 'gemini:-x', 'gemini:a b', 'gemini:a?b', 'gemini:a#b', 'Gemini:x'];
  check('I2 refused: an empty or option-like model, spaces, other characters, upper case, "gemini" alone, an address', bad.every((m) => !isLlmModel(m)), bad.filter((m) => isLlmModel(m)).join(', '));
  check('I3 labels "Codex", "<model> (Codex)", "<model> (Gemini)"; the OpenRouter Gemini label unchanged', modelLabel('codex') === 'Codex' && modelLabel('codex:gpt-6.1-sol') === 'gpt-6.1-sol (Codex)' && modelLabel('gemini:gemini-3.8-flash') === 'gemini-3.8-flash (Gemini)' && modelLabel('openrouter:google/gemini-3.8-flash') === 'Gemini 3.8 Flash (OpenRouter)');

  // ===== Codex: the installed CLI, a session per side and match (CASES 35.1) =====
  let e = endpointOf({});
  let r: Res;
  setModes({ '*': { answer: ORDERS } });
  clearCalls();
  warns.length = 0;
  const m1 = mid();
  r = await ask(e.handle, m1, 'REPORT 1', 'codex:gpt-6.1-sol');
  const c1 = calls()[0];
  const dir1 = dirname(norm(c1?.cwd ?? '/x/x'));
  check('C1 a first report: 200 with the agent message, the model id, Codex\'s tokens (cached input), no cost', r.status === 200 && r.body.text === ORDERS && r.body.model === 'codex:gpt-6.1-sol' && r.body.costUsd === null && r.body.inputTokens === 2000 && r.body.outputTokens === 60 && r.body.cacheReadTokens === 500 && r.body.cacheWriteTokens === null && same(r.body.modelIds, ['gpt-6.1-sol']), `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  check('C2 the first report\'s command line, exactly: exec --json, the locked-down settings (the rulebook as Codex\'s instructions; commands, images, apps, sub-agents, remote plugins, hooks, bundled skills, MCP servers off; web search disabled; approvals never; no network), --model, --sandbox read-only, --cd <empty folder>, --skip-git-repo-check, --ignore-user-config, --ignore-rules, and "-" (the report from stdin); no resume, no --ephemeral', same(c1?.args, ARGS(denorm(dir1), 'gpt-6.1-sol', null)) && /\/sdks-|\/battle-codex-/.test(dir1) && /\/battle-codex-[^/]+$/.test(dir1) && dirname(dir1) === TMP_REAL, JSON.stringify(c1?.args));
  check('C3 the report alone on stdin; the working folder the empty "work" beside the rulebook file, which holds the request\'s system text', c1?.stdin === 'REPORT 1' && norm(c1.cwd) === join(dir1, 'work') && c1.cwdEntries.length === 0 && c1.rulebook === RULEBOOK, JSON.stringify({ stdin: c1?.stdin, cwd: c1?.cwd, entries: c1?.cwdEntries, rulebook: c1?.rulebook }));
  const env1 = c1?.env ?? {};
  check('C4 Codex\'s environment: the passed-on names (HOME, PATH, …), NO_COLOR, none of the server\'s keys (all set here)', env1.HOME === HOME && env1.PATH === FAKEBIN && env1.NO_COLOR === '1' && Object.keys(KEYS).every((k) => !(k in env1)) && !('CODEX_API_KEY' in env1) && !('OPENAI_API_KEY' in env1) && !JSON.stringify(env1).includes(SECRET), JSON.stringify(Object.keys(env1)));
  check('C5 the program is the codex found on PATH, started directly (no shell: the spawned command is its path)', spawned.includes(join(FAKEBIN, 'codex')) && norm(c1?.exe ?? '') === join(FAKEBIN, 'codex') && !spawned.some((s) => /(^|\/)(sh|bash|zsh|cmd)(\.exe)?$/.test(s)), spawned.join(', '));
  const firstThread = sessionIds()[0];
  r = await ask(e.handle, m1, 'REPORT 2', 'codex:gpt-6.1-sol');
  const c2 = calls()[1];
  check('C6 the second report resumes Codex\'s session: the same command line with "resume <the id thread.started gave>" before "-", only the new report on stdin (no rulebook, no earlier report)', r.status === 200 && r.body.text === ORDERS && same(c2?.args, ARGS(denorm(dir1), 'gpt-6.1-sol', firstThread)) && c2.stdin === 'REPORT 2' && calls().length === 2 && sessionIds().length === 1, JSON.stringify(c2?.args?.slice(-4)));
  check('C7 the log: the session started with the Codex CLI\'s path; each run with its time, a new session, then the session\'s id', warns.some((w) => w === `[llm] west session started: codex:gpt-6.1-sol (the Codex CLI at ${join(FAKEBIN, 'codex')}, a session kept by Codex)`) && warns.some((w) => /^\[llm\] west \(codex:gpt-6\.1-sol\): Codex ran \d+\.\d s, start-up included \(exit 0; a new session\)$/.test(w)) && warns.some((w) => w.endsWith(`(exit 0; session ${firstThread})`)), warns.join(' | '));
  r = await ask(e.handle, mid(), 'REPORT A', 'codex');
  const c3 = calls()[2];
  const dir3 = dirname(norm(c3?.cwd ?? '/x/x'));
  check('C8 a new match: a new session (no resume), "codex" without --model (Codex\'s default), a new folder; the old session\'s folder removed', r.status === 200 && same(c3?.args, ARGS(denorm(dir3), null, null)) && dir3 !== dir1 && !existsSync(dir1) && same(r.body.modelIds, []), `${JSON.stringify(c3?.args)} ${existsSync(dir1)}`);
  // Answers: what the events say
  setModes({ 'N1': { notJson: true, errorEvent: 'Reconnecting... 1/5', answer: 'A-n' }, 'U1': { usage: { input_tokens: 7, cached_input_tokens: 1, output_tokens: 3, cache_write_input_tokens: 2, reasoning_output_tokens: 0 }, answer: '<think>plan {"x":1}</think>{"orders":[]}' } });
  const rn = await ask(e.handle, mid(), 'N1', 'codex');
  const ru = await ask(e.handle, mid(), 'U1', 'codex');
  check('C9 the answer is the agent message (a reasoning item, a line that is not JSON and a retried error event left out); thinking tags removed; usage with cache_write_input_tokens', rn.status === 200 && rn.body.text === 'A-n' && ru.status === 200 && ru.body.text === '{"orders":[]}' && ru.body.inputTokens === 7 && ru.body.cacheReadTokens === 1 && ru.body.outputTokens === 3 && ru.body.cacheWriteTokens === 2, `${JSON.stringify(rn.body)} ${JSON.stringify(ru.body)}`);
  // Errors
  const longText = 'Z'.repeat(5000);
  const codexErrors: Array<[string, CodexBehaviour, boolean, (e: string) => boolean]> = [
    ['C10 not signed in (a failed turn: 401 Unauthorized): not retryable, says to sign in with codex login', { failTurn: 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header' }, false, (x) => x.startsWith('Codex is not signed in on this computer, or its sign-in has expired (unexpected status 401 Unauthorized: Missing bearer') && x.endsWith('Run codex once in a terminal and sign in (codex login), then start the match again.')],
    ['C11 a usage limit (its plan or key): not retryable, Codex\'s own words', { failTurn: 'You’ve hit your usage limit. Try again at 4:05 PM.' }, false, (x) => x === 'Codex: a limit of its plan or key was reached (You’ve hit your usage limit. Try again at 4:05 PM.).'],
    ['C12 an unknown model: not retryable, names the model', { failTurn: "The model `gpt-6.1-sol` does not exist or you do not have access to it." }, false, (x) => x.startsWith('Codex cannot use its default model (The model `gpt-6.1-sol` does not exist')],
    ['C13 the read-only sandbox refused something: may pass', { failTurn: 'sandbox denied exec error, exit code: 1, stdout: , stderr: Operation not permitted' }, true, (x) => x.startsWith("Codex's read-only sandbox refused what the model tried to do (sandbox denied exec error")],
    ['C14 a stream that broke: may pass, with how to sign in should it go on', { failTurn: 'stream disconnected before completion: error sending request' }, true, (x) => x === 'Codex failed (stream disconnected before completion: error sending request). If it keeps failing: if Codex is not signed in, run codex once in a terminal and sign in (codex login).'],
    ['C15 the program fails with only stderr (exit 1, no events): may pass, the end of its stderr without colour codes', { raw: '', stderr: '\x1b[31mERROR\x1b[0m: Failed to connect to chatgpt.com\n', exit: 1 }, true, (x) => x === 'Codex failed (ERROR: Failed to connect to chatgpt.com). If it keeps failing: if Codex is not signed in, run codex once in a terminal and sign in (codex login).'],
    ['C16 the installed Codex refuses the command line (another version): not retryable', { raw: '', stderr: "error: unexpected argument '--ignore-rules' found\n\nUsage: codex exec [OPTIONS] [PROMPT]\n", exit: 2 }, false, (x) => x.startsWith("The installed Codex does not accept the command line the bridge gives it (an older or newer version?): error: unexpected argument '--ignore-rules' found")],
    ['C17 an empty answer (no agent message, the turn completed): may pass, not a 200', { noAnswer: true }, true, (x) => x === 'Codex: the answer was empty.'],
    ['C18 cut off: the events end before turn.completed (exit 0): may pass, the text not used', { noCompleted: true, answer: '{"orders":[' }, true, (x) => x === 'Codex: the turn did not complete (its events ended before turn.completed); the answer is not used.'],
    ['C19 more than 200 KB: may pass', { answer: 'x'.repeat(200_001) }, true, (x) => x === 'Codex: the answer was 200 KB of text, more than the 200 KB an answer may have.'],
    ['C20 5 MB of stderr: its last 300 characters', { raw: '', stderr: `${'E'.repeat(5_000_000)}the end`, exit: 1 }, true, (x) => /^Codex failed \(…E{293}the end\)\./.test(x)],
    ['C21 a failed turn\'s long text: its first 300 characters', { failTurn: longText }, true, (x) => x.startsWith(`Codex failed (${'Z'.repeat(300)}…)`)],
    ['C22 an error event and exit 1 without turn.failed: the event\'s text', { raw: JSON.stringify({ type: 'error', message: 'Quota exceeded. Check your plan and billing details.' }) + '\n', exit: 1 }, false, (x) => x === 'Codex: a limit of its plan or key was reached (Quota exceeded. Check your plan and billing details.).'],
    ['C23 a broken sandbox on this computer: not retryable', { failTurn: 'codex-linux-sandbox was required but not provided' }, false, (x) => x.startsWith("Codex's sandbox cannot run here (codex-linux-sandbox was required")],
  ];
  for (const [name, b, retryable, ok] of codexErrors) {
    setModes({ ERR: b });
    r = await ask(e.handle, mid(), 'ERR', 'codex');
    check(name, r.status === 500 && r.body.retryable === retryable && ok(String(r.body.error)) && String(r.body.error).length < 700, `${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  }
  {
    // An error leaves the session; a session Codex no longer has is started again at once
    const m = mid();
    setModes({ U1: { answer: 'A1' }, U2: { failTurn: 'stream disconnected before completion' }, U3: { answer: 'A3' }, U4: { answer: 'A4' }, U5: { answer: 'A5' } });
    clearCalls();
    await ask(e.handle, m, 'U1', 'codex');
    const x2 = await ask(e.handle, m, 'U2', 'codex');
    const x3 = await ask(e.handle, m, 'U3', 'codex');
    let cs = calls();
    const id = threadOf(cs[1]);
    check('C24 after a failed turn the same session goes on (U2 and U3 resume the session of U1)', x2.status === 500 && x3.status === 200 && x3.body.text === 'A3' && cs.length === 3 && !!id && threadOf(cs[2]) === id && cs[0].resumed === null, JSON.stringify(cs.map((c) => [c.resumed, c.stdin])));
    rmSync(join(LOG, 'sessions', encodeURIComponent(id!)), { force: true });
    warns.length = 0;
    clearCalls();
    const lost = await ask(e.handle, m, 'U4', 'codex');
    const next = await ask(e.handle, m, 'U5', 'codex');
    cs = calls();
    check('C25 a session Codex no longer has (resume fails: "no rollout found for thread id <id>"): at once a new session with this report (the rulebook again as its instructions), 200; logged; the next report resumes the new session', lost.status === 200 && lost.body.text === 'A4' && cs.length === 3 && cs[0].resumed === id && cs[1].resumed === null && cs[1].stdin === 'U4' && cs[1].rulebook === RULEBOOK && next.status === 200 && cs[2].resumed !== null && cs[2].resumed !== id && cs[2].stdin === 'U5' && warns.some((w) => w.endsWith('Codex no longer has the session; a new one starts with this report')), JSON.stringify(cs.map((c) => [c.resumed, c.stdin])));
    const m2 = mid();
    setModes({ V1: { answer: 'B1' }, V2: { failTurn: 'unexpected status 401 Unauthorized: token expired' } });
    await ask(e.handle, m2, 'V1', 'codex');
    for (const s of sessionIds()) rmSync(join(LOG, 'sessions', encodeURIComponent(s)), { force: true });
    clearCalls();
    const twice = await ask(e.handle, m2, 'V2', 'codex');
    check('C26 ... tried once: the new session\'s own failure is the answer (two runs, never more)', twice.status === 500 && twice.body.retryable === false && /not signed in/.test(twice.body.error) && calls().length === 2, `${calls().length} ${JSON.stringify(twice.body)}`);
    const m3 = mid();
    setModes({ W1: { answer: 'W1', threadId: '--evil' }, W2: { answer: 'W2' } });
    clearCalls();
    await ask(e.handle, m3, 'W1', 'codex');
    await ask(e.handle, m3, 'W2', 'codex');
    cs = calls();
    check('C27 a session id that could be read as an option is never passed on: the next report starts a new session', cs.length === 2 && cs[1].resumed === null && !cs[1].args.includes('--evil'), JSON.stringify(cs.map((c) => c.args.slice(-3))));
  }
  {
    // One at a time; closing stops the running Codex with what it started
    const m = mid();
    setModes({ R1: { answer: 'A1', sleepMs: 500 }, R2: { answer: 'A2' } });
    clearCalls();
    const [a, b] = await Promise.all([ask(e.handle, m, 'R1', 'codex', 'east'), ask(e.handle, m, 'R2', 'codex', 'east')]);
    const cs = calls();
    const end1 = ends().find((x) => x.pid === cs[0]?.pid)?.end ?? Infinity;
    check('C28 two reports at once on one session: the second run starts after the first has ended', a.body.text === 'A1' && b.body.text === 'A2' && cs.length === 2 && cs[1].start >= end1 && cs[1].resumed === threadOf(cs[1]), `${end1} ${cs[1]?.start}`);
    setModes({ OLD: { answer: 'late', sleepMs: 60_000, grandchild: true }, NEW: { answer: 'new' } });
    clearCalls();
    const pending = ask(e.handle, mid(), 'OLD', 'codex', 'east');
    await wait(500);
    const slow = calls()[0];
    const folder = dirname(norm(slow?.cwd ?? '/x/x'));
    const grand = Number(existsSync(join(LOG, `grandchild-${slow?.pid}`)) ? readFileSync(join(LOG, `grandchild-${slow?.pid}`), 'utf8') : 0);
    const fresh = await ask(e.handle, mid(), 'NEW', 'codex', 'east');
    const old = await pending;
    await wait(300);
    check('C29 a new match while Codex runs: its process group is stopped (Codex and what it started), "the LLM session was closed" (may pass), its folder removed', fresh.status === 200 && old.status === 500 && old.body.error === 'the LLM session was closed' && old.body.retryable === true && !!slow && !alive(slow.pid) && grand > 0 && !alive(grand) && !existsSync(folder), `${JSON.stringify(old.body)} pid ${slow?.pid} ${alive(slow?.pid ?? 0)} grand ${grand} ${alive(grand)}`);
  }
  {
    // The 110 s timeout, here 1 s on a session made directly: the group stopped, SIGKILL after a
    // SIGTERM it ignores
    const runner = codexRunner({ PATH: FAKEBIN, HOME }, 'the dev server') as CodexRunner;
    const s = new CodexSession(mid(), 'codex', RULEBOOK, null, runner, 'west', 1000);
    setModes({ SLOW: { answer: 'never', sleepMs: 60_000, ignoreTerm: true } });
    clearCalls();
    const t0 = Date.now();
    let err: any = null;
    try { await s.ask('SLOW'); } catch (x) { err = x; }
    const pid = calls()[0]?.pid ?? 0;
    await wait(200);
    check('C30 a run past its time (110 s on the endpoint; 1 s here): stopped (SIGKILL after an ignored SIGTERM), an error that closes the session (not from a result)', !!err && /did not answer within 1 s; its process was stopped/.test(err.message) && err.retryable === true && err.fromResult === false && pid > 0 && !alive(pid) && Date.now() - t0 < 6000, `${err?.message} ${pid} ${alive(pid)}`);
    s.close();
  }
  // Settings: keys, the Codex program, nothing installed
  {
    const ek = endpointOf({ CODEX_API_KEY: ` ${CODEX_KEY} `, OPENAI_API_KEY: OPENAI_KEY, CODEX_HOME: '/x/codex-home', CODEX_SQLITE_HOME: '/x/sqlite', CODEX_CA_CERTIFICATE: '/x/ca.pem', CLAUDE_CONFIG_DIR: '/x/claude' });
    setModes({ K: { failTurn: `Incorrect API key provided: ${CODEX_KEY}.` }, '*': { answer: ORDERS } });
    clearCalls();
    await ask(ek.handle, mid(), 'R', 'codex');
    const rk = await ask(ek.handle, mid(), 'K', 'codex');
    const env = calls()[0]?.env ?? {};
    check('C31 CODEX_API_KEY (trimmed) and OPENAI_API_KEY set in the settings go into Codex\'s environment; CODEX_HOME, CODEX_SQLITE_HOME, CODEX_CA_CERTIFICATE passed on; another program\'s settings not; without them neither key (C4)', env.CODEX_API_KEY === CODEX_KEY && env.OPENAI_API_KEY === OPENAI_KEY && env.CODEX_HOME === '/x/codex-home' && env.CODEX_SQLITE_HOME === '/x/sqlite' && env.CODEX_CA_CERTIFICATE === '/x/ca.pem' && !('CLAUDE_CONFIG_DIR' in env), JSON.stringify(Object.keys(env)));
    check('C32 a key Codex writes into its own message is masked before it is shown', rk.status === 500 && !String(rk.body.error).includes(SECRET) && String(rk.body.error).includes('Incorrect API key provided: …'), JSON.stringify(rk.body));
    const nobin = tempDir('nobin');
    const none = endpointOf({ PATH: nobin });
    r = await ask(none.handle, mid(), 'R', 'codex');
    check('C33 no codex on PATH: 500, not retryable, "Codex is not installed on this computer (codex not found on PATH)" with how to install and sign in; nothing started', r.status === 500 && r.body.retryable === false && r.body.error === codexMissing('the dev server') && /^Codex is not installed on this computer \(codex not found on PATH\)\. Install it \(npm install -g @openai\/codex\), run codex once and sign in, then restart the dev server\./.test(r.body.error), JSON.stringify(r.body));
    const plain = tempDir('notexec');
    writeFileSync(join(plain, 'codex'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(plain, 'codex'), 0o644);
    r = await ask(endpointOf({ PATH: plain }).handle, mid(), 'R', 'codex');
    check('C34 a codex on PATH this user may not run: 500, not retryable, says so', r.status === 500 && r.body.retryable === false && /^codex on PATH is not a file this user may run/.test(r.body.error), JSON.stringify(r.body));
    const other = tempDir('codexpath');
    writeFileSync(join(other, 'codex'), FAKE_CODEX(LOG));
    chmodSync(join(other, 'codex'), 0o755);
    clearCalls();
    r = await ask(endpointOf({ PATH: nobin, CODEX_PATH: join(other, 'codex') }).handle, mid(), 'R', 'codex');
    const viaPath = calls()[0];
    const r3 = await ask(endpointOf({ CODEX_PATH: join(other, 'missing') }).handle, mid(), 'R', 'codex');
    check('C35 CODEX_PATH: that program, even with none on PATH; one that is not there: 500, not retryable', r.status === 200 && norm(viaPath?.exe ?? '') === join(other, 'codex') && r3.status === 500 && r3.body.retryable === false && /^CODEX_PATH is not the Codex program/.test(r3.body.error), `${JSON.stringify(r.body)} ${viaPath?.exe} ${JSON.stringify(r3.body)}`);
    r = await ask(endpointOf({ CODEX_API_KEY: 'sk-bad\nkey-SECRET' }).handle, mid(), 'R', 'codex');
    check('C36 a CODEX_API_KEY a header cannot carry: 500, not retryable, the key never shown', r.status === 500 && r.body.retryable === false && /^CODEX_API_KEY has characters a header cannot carry/.test(r.body.error) && !r.body.error.includes(SECRET), JSON.stringify(r.body));
    check('C37 codexArgs is what was run (the source of the command lines above)', same(codexArgs('/d', 'm', null), ARGS('/d', 'm', null)) && same(codexArgs('/d', null, 'id-1'), ARGS('/d', null, 'id-1')));
  }

  // ===== Gemini: a conversation kept by Google =====
  e = endpointOf({ GEMINI_API_KEY: ` ${GEMINI_KEY} ` });
  google.got.length = 0;
  sentToGoogle.length = 0;
  let n = 0;
  google.reply = () => interaction(++n === 1 ? ['{"orders":', '[]}'] : `A${n}`);
  warns.length = 0;
  const g1 = mid();
  r = await ask(e.handle, g1, 'REPORT 1', 'gemini:gemini-3.8-flash');
  const first = google.got[0];
  check('G1 a first report: 200 with the model\'s text parts joined (its thought step left out), tokens from usage, the model that answered, no cost', r.status === 200 && r.body.text === '{"orders":[]}' && r.body.model === 'gemini:gemini-3.8-flash' && r.body.costUsd === null && r.body.inputTokens === 1500 && r.body.outputTokens === 50 && r.body.cacheReadTokens === 100 && same(r.body.modelIds, ['gemini-3.8-flash-001']) && typeof r.body.apiMs === 'number', `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  check('G2 POST https://generativelanguage.googleapis.com/v1/interactions, the key (trimmed) as x-goog-api-key, JSON; redirects not followed', sentToGoogle[0]?.url === 'https://generativelanguage.googleapis.com/v1/interactions' && first?.method === 'POST' && first.path === '/v1/interactions' && first.headers['x-goog-api-key'] === GEMINI_KEY && first.headers['content-type'] === 'application/json' && !first.headers.authorization && sentToGoogle[0].init.redirect === 'manual', `${sentToGoogle[0]?.url} ${JSON.stringify(first?.headers)}`);
  check('G3 the first body: the model, the report as input, the rulebook as system_instruction; nothing else', same(first?.body, { model: 'gemini-3.8-flash', input: 'REPORT 1', system_instruction: RULEBOOK }), JSON.stringify(first?.body));
  r = await ask(e.handle, g1, 'REPORT 2', 'gemini:gemini-3.8-flash');
  check('G4 the second report continues the conversation: previous_interaction_id of the first answer, the new report alone as input (no earlier report or answer); the rulebook again as system_instruction (the API keeps only inputs and outputs)', r.status === 200 && r.body.text === 'A2' && same(google.got[1]?.body, { model: 'gemini-3.8-flash', input: 'REPORT 2', system_instruction: RULEBOOK, previous_interaction_id: 'v1_fake1' }), JSON.stringify(google.got[1]?.body));
  check('G5 the session\'s log line', warns.some((w) => w === '[llm] west session started: gemini-3.8-flash (Gemini Interactions API, the conversation kept by Google)'), warns.join(' | '));
  {
    // A lost conversation: the API refuses the previous id; a new one starts at once with this report
    google.reply = (b) => (b.previous_interaction_id === 'v1_fake2' ? { status: 404, body: { error: { code: 'not_found', message: 'Interaction v1_fake2 not found.' } } } : interaction('A-new'));
    warns.length = 0;
    const before = google.got.length;
    r = await ask(e.handle, g1, 'REPORT 3', 'gemini:gemini-3.8-flash');
    const tries = google.got.slice(before);
    google.reply = () => interaction('A4');
    await ask(e.handle, g1, 'REPORT 4', 'gemini:gemini-3.8-flash');
    check('G6 the conversation Google kept is lost (404 for previous_interaction_id): asked again at once without it (rulebook and this report), 200; logged; the next report continues the new conversation', r.status === 200 && r.body.text === 'A-new' && tries.length === 2 && tries[0].body.previous_interaction_id === 'v1_fake2' && same(tries[1].body, { model: 'gemini-3.8-flash', input: 'REPORT 3', system_instruction: RULEBOOK }) && google.got.at(-1)!.body.previous_interaction_id === `v1_fake${interactionNo - 1}` && warns.some((w) => w.includes('the conversation Google kept was lost (HTTP 404); a new one starts with this report')), `${JSON.stringify(tries.map((t) => t.body))} ${warns.join(' | ')}`);
    google.reply = (b) => (b.previous_interaction_id ? { status: 400, body: { error: { message: 'Invalid previous_interaction_id: expired' } } } : interaction('A-again'));
    r = await ask(e.handle, g1, 'REPORT 5', 'gemini:gemini-3.8-flash');
    check('G7 ... also a 400 that names the previous interaction', r.status === 200 && r.body.text === 'A-again', JSON.stringify(r.body));
  }
  const geminiErrors: Array<[string, Reply, boolean, (x: string) => boolean]> = [
    ['G8 400: not retryable, the API\'s text', { status: 400, body: { error: { code: 'invalid_request', message: 'Request contains an invalid argument.' } } }, false, (x) => x === 'Gemini: Request contains an invalid argument. (HTTP 400).'],
    ['G9 401: not retryable, says to check GEMINI_API_KEY', { status: 401, body: { error: { message: 'API key not valid. Please pass a valid API key.' } } }, false, (x) => x === 'Gemini: API key not valid. Please pass a valid API key. (HTTP 401). Check GEMINI_API_KEY in .env.local and restart the dev server.'],
    ['G10 403: not retryable', { status: 403, body: { error: { message: 'Permission denied' } } }, false, (x) => x.endsWith('Check GEMINI_API_KEY in .env.local and restart the dev server.')],
    ['G11 404 on a first report: the model, not retryable', { status: 404, body: { error: { message: 'models/nope is not found' } } }, false, (x) => x === 'Gemini: models/nope is not found (HTTP 404). The Gemini API may not know the model "gemini-3.8-flash".'],
    ['G12 429: may pass, says it is a rate limit or quota', { status: 429, body: { error: { message: 'Resource has been exhausted (e.g. check quota).' } } }, true, (x) => x === 'Gemini: Resource has been exhausted (e.g. check quota). (HTTP 429). The key reached a rate limit or its quota (the free tier has low limits).'],
    ['G13 500 / 503: may pass', { status: 503, body: { error: { message: 'The model is overloaded.' } } }, true, (x) => x === 'Gemini: The model is overloaded. (HTTP 503).'],
    ['G14 its error text capped at 300 characters', { status: 500, body: { error: { message: 'Z'.repeat(5_000_000) } } }, true, (x) => x === `Gemini: ${'Z'.repeat(300)}… (HTTP 500).`],
    ['G15 a redirect: not followed, not retryable', { status: 307, headers: { Location: 'http://127.0.0.1:9/steal' }, body: '' }, false, (x) => x === 'Gemini answered with a redirect (HTTP 307), which is not followed.'],
    ['G16 status "incomplete" (cut off): may pass', { body: { ...interaction('{"orders":[').body, status: 'incomplete' } }, true, (x) => x === "Gemini: the answer was cut off at the model's output limit."],
    ['G17 status "failed" with its errors: may pass', { body: { ...interaction('').body, status: 'failed', errors: [{ code: 'x', message: 'internal' }] } }, true, (x) => x === 'Gemini: the interaction ended as failed (internal).'],
    ['G18 an empty answer: may pass, not a 200', { body: interaction('').body }, true, (x) => x === 'Gemini: the answer was empty.'],
    ['G19 more than 200 KB: may pass', { body: interaction('x'.repeat(200_001)).body }, true, (x) => x === 'Gemini: the answer was 200 KB of text, more than the 200 KB an answer may have.'],
    ['G20 a 200 that is not JSON: may pass', { body: '<html>' }, true, (x) => x === 'Gemini: the interaction ended as unknown.'],
  ];
  for (const [name, reply, retryable, ok] of geminiErrors) {
    google.reply = () => reply;
    r = await ask(e.handle, mid(), 'R', 'gemini:gemini-3.8-flash');
    check(name, r.status === 500 && r.body.retryable === retryable && ok(String(r.body.error)), `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  }
  {
    // A 404 while continuing that is the model's fault is asked again once, then reported
    const m = mid();
    google.reply = () => interaction('A1');
    await ask(e.handle, m, 'U1', 'gemini:gemini-3.8-flash');
    const before = google.got.length;
    google.reply = () => ({ status: 404, body: { error: { message: 'models/x is not found' } } });
    r = await ask(e.handle, m, 'U2', 'gemini:gemini-3.8-flash');
    check('G21 a 404 while continuing: one new conversation tried, then its error (not retryable); never more than two calls', r.status === 500 && r.body.retryable === false && google.got.length - before === 2, `${google.got.length - before} ${JSON.stringify(r.body)}`);
    google.reply = () => ({ status: 500, body: { error: { message: 'Error creating interaction' } } });
    const b2 = google.got.length;
    await ask(e.handle, m, 'U3', 'gemini:gemini-3.8-flash');
    check('G22 a 500 while continuing is not taken for a lost conversation (one call)', google.got.length - b2 === 1, String(google.got.length - b2));
  }
  {
    // Unreachable: fetch's own text, the key masked
    const saved = googlePort;
    const s = net.createServer();
    await new Promise<void>((res) => s.listen(0, '127.0.0.1', () => res()));
    googlePort = (s.address() as net.AddressInfo).port;
    await new Promise<void>((res) => s.close(() => res()));
    r = await ask(e.handle, mid(), 'R', 'gemini:gemini-3.8-flash');
    googlePort = saved;
    check('G23 Google not reachable: may pass, fetch\'s text, never the key', r.status === 500 && r.body.retryable === true && r.body.error.startsWith('Gemini could not be reached: ') && !r.body.error.includes(SECRET), JSON.stringify(r.body));
  }
  {
    const nokey = endpointOf({});
    r = await ask(nokey.handle, mid(), 'R', 'gemini:gemini-3.8-flash');
    const spaces = endpointOf({ GEMINI_API_KEY: '   ' });
    const r2 = await ask(spaces.handle, mid(), 'R', 'gemini:gemini-3.8-flash');
    const bad = endpointOf({ GEMINI_API_KEY: 'AIza-bad\nkey-SECRET' });
    const before = google.got.length;
    const r3 = await ask(bad.handle, mid(), 'R', 'gemini:gemini-3.8-flash');
    check('G24 no GEMINI_API_KEY (or spaces): 500 not retryable "Set GEMINI_API_KEY …"; one a header cannot carry: its own message, nothing sent, the key never shown', r.body.error === 'Set GEMINI_API_KEY in .env.local and restart the dev server.' && r.body.retryable === false && r2.body.error === r.body.error && r3.status === 500 && r3.body.retryable === false && /^GEMINI_API_KEY has characters a header cannot carry/.test(r3.body.error) && google.got.length === before && !r3.body.error.includes(SECRET), `${r.body.error} | ${r3.body.error}`);
    // A request cannot choose the address or the key
    google.reply = () => interaction(ORDERS);
    sentToGoogle.length = 0;
    r = await ask(e.handle, mid(), 'R', 'gemini:gemini-3.8-flash', 'west', { url: 'http://127.0.0.1:9/x', key: 'stolen', headers: { 'x-goog-api-key': 'stolen' }, previous_interaction_id: 'v1_other' });
    const r9 = await ask(e.handle, mid(), 'R', 'gemini:https://127.0.0.1:9/x', 'east');
    check('G25 a request cannot choose the address, the key or the conversation: extra fields are ignored; a model name that looks like an address stays in the body', r.status === 200 && r9.status === 200 && sentToGoogle.length === 2 && sentToGoogle.every((x) => x.url === 'https://generativelanguage.googleapis.com/v1/interactions') && google.got.at(-2)!.headers['x-goog-api-key'] === GEMINI_KEY && !('previous_interaction_id' in google.got.at(-2)!.body) && google.got.at(-1)!.body.model === 'https://127.0.0.1:9/x', JSON.stringify(google.got.slice(-2).map((g) => g.body)));
    // Closed while waiting
    google.reply = () => ({ ...interaction('late'), delayMs: 2000 });
    const pending = ask(e.handle, mid(), 'OLD', 'gemini:gemini-3.8-flash', 'east');
    await wait(200);
    google.reply = () => interaction('new');
    const fresh = await ask(e.handle, mid(), 'NEW', 'gemini:gemini-3.8-flash', 'east');
    const old = await pending;
    check('G26 a new match while an answer is awaited: the request is aborted, "the LLM session was closed" (may pass)', fresh.status === 200 && old.status === 500 && old.body.error === 'the LLM session was closed' && old.body.retryable === true, JSON.stringify(old.body));
  }

  // ===== The status: llm.codex, llm.gemini =====
  const bridges: Bridge[] = [];
  const startB = async (env: Record<string, string>) => {
    const b = await startBridge({ port: 0, env: { LOCAL_LLM_URL: 'http://127.0.0.1:9/v1', PATH: FAKEBIN, HOME, ...env }, sdkQuery: null });
    bridges.push(b);
    return b;
  };
  {
    const on = await startB({ GEMINI_API_KEY: GEMINI_KEY });
    const s1 = await httpAsk(on.port, 'GET', '/api/bridge');
    const off = await startB({ PATH: tempDir('nobin2') });
    const s2 = await httpAsk(off.port, 'GET', '/api/bridge');
    check('S1 GET /api/bridge: llm.codex { available: true } with a codex on PATH (found, not run), llm.gemini true with the key', same(s1.json?.llm?.codex, { available: true }) && s1.json?.llm?.gemini === true && !s1.body.includes(SECRET), s1.body);
    check('S2 ... without them: llm.codex { available: false, reason } (not installed, how to; "the bridge"), llm.gemini false', same(s2.json?.llm?.codex, { available: false, reason: codexMissing('the bridge') }) && s2.json?.llm?.gemini === false, s2.body);
    setModes({ '*': { answer: ORDERS } });
    google.reply = () => interaction(ORDERS);
    const rc = await httpAsk(on.port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: mid(), system: RULEBOOK, prompt: 'B', model: 'codex' }));
    const rg = await httpAsk(on.port, 'POST', '/api/llm', JSON.stringify({ side: 'east', matchId: mid(), system: RULEBOOK, prompt: 'B', model: 'gemini:gemini-3.8-flash' }));
    const rn = await httpAsk(off.port, 'POST', '/api/llm', JSON.stringify({ side: 'east', matchId: mid(), system: RULEBOOK, prompt: 'B', model: 'gemini:gemini-3.8-flash' }));
    const rx = await httpAsk(off.port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: mid(), system: RULEBOOK, prompt: 'B', model: 'codex' }));
    check('S3 whole rounds through the bridge (in-process, a real socket); its messages name "the bridge"', rc.status === 200 && rc.json?.text === ORDERS && rg.status === 200 && rg.json?.text === ORDERS && rn.json?.error === 'Set GEMINI_API_KEY in .env.local and restart the bridge.' && rx.status === 500 && rx.json?.error === codexMissing('the bridge'), `${rc.body} ${rg.body} ${rn.body} ${rx.body}`);
  }

  // ===== The bundled bridge: the fake codex on its PATH, the Interactions API faked =====
  {
    const build = spawnSync('npm', ['run', 'bridge:build', '--silent'], { cwd: REPO, encoding: 'utf8' });
    const bundle = join(REPO, 'dist-bridge/ai-bridge.mjs');
    const text = readFileSync(bundle, 'utf8');
    check('B0 no Codex SDK anywhere: not in the bundle, the build script, the pack script or the server\'s code', !text.includes('codex-sdk') && !readFileSync(join(REPO, 'package.json'), 'utf8').includes('codex-sdk') && !readFileSync(join(REPO, 'scripts/pack-bridge.mjs'), 'utf8').includes('codex-sdk') && readdirSync(join(REPO, 'server')).every((f) => !readFileSync(join(REPO, 'server', f), 'utf8').includes('codex-sdk')));
    const folder = tempDir('bundle');
    copyFileSync(bundle, join(folder, 'ai-bridge.mjs'));
    // Fetch in the bundle: the Interactions API to the fake server, anything else but 127.0.0.1 refused
    const preload = join(tempDir('preload'), 'fetch.mjs');
    writeFileSync(preload, `const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  if (u.hostname === '127.0.0.1') return real(input, init);
  if (u.origin === 'https://generativelanguage.googleapis.com') return real('http://127.0.0.1:${googlePort}' + u.pathname, init);
  throw new TypeError('blocked in tests: ' + u.origin);
};
`);
    writeFileSync(join(folder, '.env.local'), `GEMINI_API_KEY=${GEMINI_KEY}\nCODEX_API_KEY=${CODEX_KEY}\n`);
    const env = { PATH: FAKEBIN, HOME, LOCAL_LLM_URL: 'http://127.0.0.1:9/v1', ...KEYS };
    const child: ChildProcess = spawnChild(process.execPath, ['--import', preload, 'ai-bridge.mjs', '--port', '0', '--no-open'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout!.on('data', (d) => (out += d));
    child.stderr!.on('data', (d) => (err += d));
    for (let i = 0; i < 100 && !/Press Ctrl\+C/.test(out); i++) await wait(100);
    const port = Number(/Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1] ?? 0);
    check('B1 the bundle builds and starts; its report: "Codex found: your Codex sign-in on this computer, with CODEX_API_KEY", Gemini key set', build.status === 0 && port > 0 && out.includes('  Codex          found: your Codex sign-in on this computer, with CODEX_API_KEY (not signed in: run codex once and sign in)\n') && out.includes('  Gemini         key set (GEMINI_API_KEY)\n'), `${build.stderr} ${out} ${err}`);
    if (port) {
      const st = await httpAsk(port, 'GET', '/api/bridge');
      google.got.length = 0;
      google.reply = () => interaction(ORDERS);
      setModes({ 'BUNDLE 1': { answer: 'codex: BUNDLE 1' }, 'BUNDLE 2': { answer: 'codex: BUNDLE 2' } });
      clearCalls();
      const m = mid();
      const c1 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: m, system: RULEBOOK, prompt: 'BUNDLE 1', model: 'codex:gpt-6.1-sol' }));
      const c2 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: m, system: RULEBOOK, prompt: 'BUNDLE 2', model: 'codex:gpt-6.1-sol' }));
      const gm = mid();
      const x1 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'east', matchId: gm, system: RULEBOOK, prompt: 'G 1', model: 'gemini:gemini-3.8-flash' }));
      const x2 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'east', matchId: gm, system: RULEBOOK, prompt: 'G 2', model: 'gemini:gemini-3.8-flash' }));
      const cs = calls();
      check('B2 the status: llm.codex available (a codex on its PATH), llm.gemini true', same(st.json?.llm?.codex, { available: true }) && st.json?.llm?.gemini === true, st.body);
      check('B3 Codex through the bundle: a new session, then resume with the second report alone; CODEX_API_KEY from .env.local in Codex\'s environment, none of the other keys', c1.json?.text === 'codex: BUNDLE 1' && c2.json?.text === 'codex: BUNDLE 2' && cs.length === 2 && cs[0].resumed === null && !!cs[1].resumed && cs[1].stdin === 'BUNDLE 2' && cs[1].rulebook === RULEBOOK && cs[0].env.CODEX_API_KEY === CODEX_KEY && Object.keys(KEYS).every((k) => !(k in cs[0].env)), JSON.stringify(cs.map((c) => [c.resumed, c.stdin])));
      check('B4 Gemini through the bundle: the second request continues the first (previous_interaction_id), the key from .env.local', x1.json?.text === ORDERS && x2.json?.text === ORDERS && google.got.length === 2 && !('previous_interaction_id' in google.got[0].body) && String(google.got[1].body.previous_interaction_id).startsWith('v1_fake') && google.got[0].headers['x-goog-api-key'] === GEMINI_KEY, JSON.stringify(google.got.map((g) => g.body)));
    }
    child.kill('SIGINT');
    await new Promise((res) => child.once('exit', res));
    seen.push(out, err);
    const bare = tempDir('bare');
    copyFileSync(bundle, join(bare, 'ai-bridge.mjs'));
    const nobin = tempDir('nobin3');
    const c3 = spawnChild(process.execPath, ['ai-bridge.mjs', '--port', '0', '--no-open'], { cwd: bare, env: { PATH: nobin, HOME, LOCAL_LLM_URL: 'http://127.0.0.1:9/v1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out3 = '';
    c3.stdout!.on('data', (d) => (out3 += d));
    for (let i = 0; i < 100 && !/Press Ctrl\+C/.test(out3); i++) await wait(100);
    c3.kill('SIGINT');
    await new Promise((res) => c3.once('exit', res));
    seen.push(out3);
    check('B5 no codex on its PATH: the report says "Codex not found (install it and sign in: …)"', out3.includes('  Codex          not found (install it and sign in: npm install -g @openai/codex, then codex login)\n'), out3);
    const c2 = spawnSync(process.execPath, ['ai-bridge.mjs', '--help'], { cwd: bare, env: { PATH: FAKEBIN }, encoding: 'utf8' });
    seen.push(c2.stdout, c2.stderr);
    check('B6 --help names the settings (GEMINI_API_KEY, CODEX_API_KEY, OPENAI_API_KEY, CODEX_PATH, BRIDGE_OPEN, CLI_TOOL_<NAME>) and --no-open', c2.status === 0 && ['GEMINI_API_KEY', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'CODEX_PATH', 'BRIDGE_OPEN', 'CLI_TOOL_<NAME>', '--no-open'].every((s) => c2.stdout.includes(s)), c2.stdout);
  }

  // ===== Nothing secret, nothing elsewhere, no real tool =====
  const leaks = [...seen, ...allWarns].filter((t) => t.includes(SECRET));
  check('N1 no fake key in any answer, log line or output', leaks.length === 0, leaks.map((l) => l.slice(0, 160)).join(' || '));
  check('N2 no request left for any address but 127.0.0.1 and the faked Interactions API', elsewhere.length === 0, elsewhere.join(', '));
  for (const b of bridges) await b.close();
  for (const x of endpoints) x.close();
  stopGoogle();
  await wait(300);
  const left = readdirSync(os.tmpdir()).filter((n) => n.startsWith('battle-codex-'));
  check('N3 every Codex session folder is removed once the servers close', left.length === 0, left.join(', '));
  const fakes = spawned.filter((p) => basename(p) === 'codex');
  check('N4 every codex started was a fake in this suite\'s own folders (the guard on child_process.spawn: a real claude, codex or gemini would have thrown)', realRun.length === 0 && fakes.length > 30 && fakes.every((p) => temps.includes(dirname(p))), `${realRun.join(', ')} ${fakes.length}`);
  for (const d of temps) rmSync(d, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
  process.exit(failed ? 1 : 0);
}
void main();
