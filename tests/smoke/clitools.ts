// Commands of the server's own settings as the LLM (2026-11-22): CLI_TOOL_<NAME>=<command> in the
// environment or .env.local makes a model "cli:<name>" that runs the command once per report
// (server/cliTools.ts, cliSession.ts); Claude, Codex and Gemini have sessions of their own
// (sdksessions.ts). FAKE tools only: small node scripts in a temporary folder that is the whole
// PATH given to the endpoint; they record their arguments, stdin, environment and working folder
// and answer as told. A guard fails the suite if anything but a fake (or node/npm for the bundle)
// is ever started: no real Claude Code, Codex CLI or Gemini CLI is run, no AI service is called.
// Covered: ids and labels; the command as written (split without a shell); the prompt on stdin
// (rulebook, history, report); an empty working folder removed afterwards; the environment (the
// server's keys never passed on); answers (plain text, thinking, colour codes, empty, too large);
// errors (not found, not runnable, exit codes, refused command lines, signals) with retryable or
// not; timeout, close and one at a time (the process group stopped); output caps; tools from the
// settings only; CLI_TOOLS=off; discovery in the status and the startup report; whole /api/llm
// rounds through the endpoint and the bundled bridge; nothing secret in any output.
// Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-stub.ts
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { spawn as spawnChild, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { llmPlugin } from '../../server/llmPlugin';
import { startBridge, type Bridge } from '../../server/bridge';
import { cliConfig, splitCommand } from '../../server/cliTools';
import { CliSession, cliPrompt } from '../../server/cliSession';
import { cliToolOf, isLlmModel, modelLabel } from '../../src/ai/Models';

const REPO = new URL('../../../', import.meta.url).pathname;
const warns: string[] = [];
const allWarns: string[] = []; // never cleared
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
const mid = () => `cm${++matchNo}`; // sessions are shared by every endpoint in this process
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Fake secrets: none may reach a tool's environment or appear in any answer, log or output
const SECRET = 'SECRET';
const SECRETS: Record<string, string> = {
  OPENROUTER_API_KEY: 'sk-or-SECRET-1',
  LOCAL_LLM_KEY: 'sk-local-SECRET-2',
  ANTHROPIC_API_KEY: 'sk-ant-SECRET-3',
  ANTHROPIC_AUTH_TOKEN: 'auth-SECRET-4',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-SECRET-5',
  OPENAI_API_KEY: 'sk-openai-SECRET-6',
  CODEX_API_KEY: 'sk-codex-SECRET-7',
  GEMINI_API_KEY: 'gm-SECRET-8',
  GOOGLE_API_KEY: 'g-SECRET-9',
  AI_PASSWORD: 'pw-SECRET-10',
  TYPESAFE_API_KEY: 'ts-SECRET-11',
  SUBQ_API_KEY: 'sq-SECRET-12',
};
for (const name of ['LOCAL_LLM_URL', 'LOCAL_LLM_HISTORY_TURNS', 'LLM_MAX_BUDGET_USD', 'LLM_MODEL', 'AI_ALLOWED_ORIGINS', 'BRIDGE_PORT', 'CLI_TOOLS', 'CLI_HISTORY_TURNS'])
  delete process.env[name];
for (const key of Object.keys(process.env)) if (/^CLI_TOOL_|^CLI_.*_PATH$/.test(key)) delete process.env[key];
Object.assign(process.env, SECRETS); // in the server's own environment: must not be passed on
const seen: string[] = []; // every answer, log line and output, scanned at the end

// --- The fake tools ---
const temps: string[] = [];
const tempDir = (name: string) => {
  const d = realpathSync(mkdtempSync(join(os.tmpdir(), `clitools-${name}-`)));
  temps.push(d);
  return d;
};
const FAKE = tempDir('bin'); // the whole PATH the endpoint gets
const LOG = tempDir('log'); // what the fakes record (outside PATH)
const HOME = tempDir('home');
const NODE = process.execPath;
// The behaviour of each fake for the next run (read by the fake when it starts)
interface Behaviour {
  answer?: string; // printed on stdout
  stderr?: string;
  exit?: number;
  sleepMs?: number;
  grandchild?: boolean; // starts a process that would run 10 minutes
  ignoreTerm?: boolean;
  floodBytes?: number; // stdout
  floodStderr?: number;
  killSelf?: string;
}
let modes: Record<string, Behaviour> = {};
const setModes = (m: Record<string, Behaviour>) => {
  modes = m;
  writeFileSync(join(LOG, 'mode.json'), JSON.stringify(m));
};
const FAKE_SOURCE = (tool: string, log: string) => `#!${NODE}
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const TOOL = ${JSON.stringify(tool)};
const LOG = ${JSON.stringify(log)};
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (stdin += d));
process.stdin.on('end', main);
async function main() {
  let modes = {};
  try { modes = JSON.parse(fs.readFileSync(LOG + '/mode.json', 'utf8')); } catch {}
  const b = modes[TOOL] || {};
  fs.appendFileSync(LOG + '/all.log', TOOL + '\\n');
  fs.appendFileSync(LOG + '/calls.jsonl', JSON.stringify({ tool: TOOL, script: process.argv[1], args: process.argv.slice(2), stdin, env: process.env, cwd: process.cwd(), cwdEntries: fs.readdirSync('.'), pid: process.pid, start: Date.now() }) + '\\n');
  if (b.ignoreTerm) process.on('SIGTERM', () => {});
  if (b.grandchild) {
    const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
    g.unref(); // the tool may exit while it runs
    fs.writeFileSync(LOG + '/grandchild-' + process.pid, String(g.pid));
  }
  if (b.sleepMs) await new Promise((r) => setTimeout(r, b.sleepMs));
  if (b.floodBytes) { const chunk = 'x'.repeat(65536); for (let n = 0; n < b.floodBytes; n += chunk.length) if (!process.stdout.write(chunk)) await new Promise((r) => process.stdout.once('drain', r)); }
  if (b.floodStderr) { const chunk = 'E'.repeat(65536); for (let n = 0; n < b.floodStderr; n += chunk.length) if (!process.stderr.write(chunk)) await new Promise((r) => process.stderr.once('drain', r)); }
  if (b.stderr) process.stderr.write(b.stderr);
  const end = () => {
    fs.appendFileSync(LOG + '/ends.jsonl', JSON.stringify({ pid: process.pid, end: Date.now() }) + '\\n');
    if (b.killSelf) process.kill(process.pid, b.killSelf);
    process.exitCode = b.exit ?? 0;
  };
  if (b.answer !== undefined) process.stdout.write(b.answer, end); else end();
}
`;
// mytool and othertool are the commands of the settings below; claude, codex and gemini are
// fakes with the names of the real tools (a command may be named like them; nothing else runs them)
for (const tool of ['mytool', 'othertool', 'claude', 'codex', 'gemini']) {
  writeFileSync(join(FAKE, tool), FAKE_SOURCE(tool, LOG));
  chmodSync(join(FAKE, tool), 0o755);
}
interface Call { tool: string; script: string; args: string[]; stdin: string; env: Record<string, string>; cwd: string; cwdEntries: string[]; pid: number; start: number }
const calls = (): Call[] => (existsSync(join(LOG, 'calls.jsonl')) ? readFileSync(join(LOG, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const ends = (): Array<{ pid: number; end: number }> => (existsSync(join(LOG, 'ends.jsonl')) ? readFileSync(join(LOG, 'ends.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const lastCall = () => calls().at(-1);
const clearCalls = () => {
  for (const f of ['calls.jsonl', 'ends.jsonl']) rmSync(join(LOG, f), { force: true });
};
const grandchildOf = (pid: number) => {
  const f = join(LOG, `grandchild-${pid}`);
  return existsSync(f) ? Number(readFileSync(f, 'utf8')) : null;
};

// --- The guard: nothing but a fake tool (or node / npm for the bundle) is ever started ---
const REAL_TOOL = /^(claude|codex|gemini)(\.exe)?$/i;
const spawnedPaths: string[] = [];
const realRun: string[] = [];
{
  const cp = createRequire(import.meta.url)('node:child_process');
  const original = cp.spawn;
  cp.spawn = function (command: string, ...rest: unknown[]) {
    const c = String(command);
    spawnedPaths.push(c);
    if (REAL_TOOL.test(basename(c)) && !temps.includes(dirname(c))) {
      realRun.push(c);
      throw new Error(`a real ${basename(c)} would have been started: ${c}`);
    }
    return original.call(this, command, ...rest);
  };
  syncBuiltinESMExports();
}
const toolSpawns = () => spawnedPaths.filter((p) => temps.includes(dirname(p)));
const STARTED = Date.now();
// A path under the temporary folder as the tools see it (macOS: /var is /private/var), without
// asking the file system (the folder may be gone by the time it is checked)
const TMP = os.tmpdir();
const TMP_REAL = realpathSync(TMP);
const norm = (p: string) => (p.startsWith(TMP) ? TMP_REAL + p.slice(TMP.length) : p);

// --- The endpoint, called in-process (as localllm.ts) ---
type Handler = (req: any, res: any, next: () => void) => void;
// The commands every endpoint of this suite has, unless a case gives its own
const TOOLS = { CLI_TOOL_MYTOOL: `mytool --flag 'two words'` };
function endpointOf(env: Record<string, string>): { h: Handler; close: () => void } {
  let h: Handler | null = null;
  let close = () => {};
  llmPlugin({ PATH: FAKE, HOME, ...TOOLS, ...env }).configureServer!({
    middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) },
    httpServer: { on: (_e: string, fn: () => void) => (close = fn) },
  } as any);
  return { h: h!, close: () => close() };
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
    void h(req, res, () => resolve({ status: -2, body: 'next', ms: Date.now() - t0 }));
  });
}
const RULEBOOK = 'RULEBOOK: answer with JSON orders.';
const ask = (h: Handler, matchId: string, prompt: string, model: string, side = 'west', extra: object = {}, ms?: number) =>
  call(h, { side, matchId, system: RULEBOOK, prompt, model, ...extra }, ms);
const ORDERS = '{"stance":"aggressive","orders":[]}';

// --- Raw HTTP for the bridge ---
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
  // ===== Model ids and labels =====
  const good = ['cli:mytool', 'cli:a', 'cli:my_tool_2', `cli:${'a'.repeat(32)}`, 'cli:claude', 'cli:codex'];
  check('M1 valid ids: cli:<name> (lower case, a letter first, 32 characters at most)', good.every((id) => isLlmModel(id) && cliToolOf(id) === id.slice(4)), good.filter((id) => !isLlmModel(id)).join(', '));
  const bad = ['cli:', 'cli', 'cli:Claude', 'cli:1x', 'cli:_x', 'cli:a-b', `cli:${'a'.repeat(33)}`, 'cli:mytool:model', 'cli:a b', 'cli:a;b', 'cli:$(x)', 'cli:../x', 'CLI:mytool', ' cli:mytool', 'cli:/usr/bin/x'];
  check('M2 invalid ids refused (empty, upper case, not a letter first, "-", 33 characters, a model part, spaces, shell characters, a path)', bad.every((id) => !isLlmModel(id) && cliToolOf(id) === null), bad.filter((id) => isLlmModel(id)).join(', '));
  check('M3 label "<name> (this computer)"; the other labels unchanged', modelLabel('cli:mytool') === 'mytool (this computer)' && modelLabel('cli:constructor') === 'constructor (this computer)' && modelLabel('local:qwen3:14b') === 'qwen3:14b (Local)' && modelLabel('sonnet') === 'Sonnet' && modelLabel('openrouter:google/gemini-3.8-flash') === 'Gemini 3.8 Flash (OpenRouter)', modelLabel('cli:mytool'));

  // ===== The command as written =====
  let { h, close } = endpointOf({ CLI_TOOL_MYTOOL: `mytool --flag 'two words' "a \\"quoted\\" one" plain\\ space $HOME ~ ; | * --model=x` });
  setModes({ mytool: { answer: ORDERS } });
  clearCalls();
  warns.length = 0;
  let r = await ask(h, mid(), 'REPORT 1', 'cli:mytool');
  const c1 = lastCall()!;
  check('A1 a whole request answered (200) by the command: the text, the model id, no cost or tokens', r.status === 200 && r.body.text === ORDERS && r.body.model === 'cli:mytool' && r.body.costUsd === null && r.body.inputTokens === null && same(r.body.modelIds, []), `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  check('A2 its arguments exactly as written, split without a shell (quotes kept together; $HOME, ~, ;, |, * as plain text); nothing added', same(c1.args, ['--flag', 'two words', 'a "quoted" one', 'plain space', '$HOME', '~', ';', '|', '*', '--model=x']), JSON.stringify(c1.args));
  check('A3 the executable is the one found on PATH, started directly (argv[1] is the fake script itself)', c1.script === join(FAKE, 'mytool') && toolSpawns().at(-1) === join(FAKE, 'mytool'), `${c1.script} ${toolSpawns().at(-1)}`);
  check('A4 the session\'s first log line names the model and the history it sends', warns.some((w) => w === '[llm] west session started: cli:mytool (a process per report, last 3 turns)'), warns.join(' | '));
  // ===== The working folder =====
  check('C1 it works in an empty folder ("work") of a temporary session folder of its own', c1.cwdEntries.length === 0 && basename(c1.cwd) === 'work' && basename(dirname(c1.cwd)).startsWith('battle-cli-') && dirname(dirname(c1.cwd)) === TMP_REAL, `${c1.cwd} ${JSON.stringify(c1.cwdEntries)}`);
  // ===== The environment =====
  const ALLOWED = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'all_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NO_COLOR', '__CF_USER_TEXT_ENCODING']);
  const envWrong = Object.keys(c1.env).filter((k) => !ALLOWED.has(k));
  check('E1 its environment holds only the passed-on names (home, user, locale, temp, proxies, certificates)', envWrong.length === 0, envWrong.join(', '));
  check('E2 none of the server\'s keys (OPENROUTER_API_KEY, LOCAL_LLM_KEY, ANTHROPIC_API_KEY, the claude.ai and auth tokens, OPENAI / CODEX / GEMINI / GOOGLE keys, AI_PASSWORD, TYPESAFE_API_KEY, all set here) and no value with them', Object.keys(SECRETS).every((k) => !(k in c1.env)) && !JSON.stringify(c1.env).includes(SECRET), Object.keys(c1.env).filter((k) => k in SECRETS).join(','));
  check('E3 PATH is the server\'s PATH (here the fake folder only), HOME passed on, NO_COLOR=1', c1.env.PATH === FAKE && c1.env.HOME === HOME && c1.env.NO_COLOR === '1', JSON.stringify(c1.env));
  {
    const e2 = endpointOf({ LANG: 'de_DE.UTF-8', HTTPS_PROXY: 'http://proxy.example:3128', CODEX_HOME: '/x/codex-home', CLAUDE_CONFIG_DIR: '/x/claude' });
    await ask(e2.h, mid(), 'R', 'cli:mytool');
    const c = lastCall()!;
    check('E4 the locale and the proxy are passed on; another program\'s settings (CODEX_HOME, CLAUDE_CONFIG_DIR) are not', c.env.LANG === 'de_DE.UTF-8' && c.env.HTTPS_PROXY === 'http://proxy.example:3128' && !('CODEX_HOME' in c.env) && !('CLAUDE_CONFIG_DIR' in c.env), JSON.stringify(c.env));
  }

  // ===== The prompt on stdin =====
  check('P1 the first report: the rulebook under "=== RULES ===", then "=== NEW REPORT ===", the report and the closing line', c1.stdin === `=== RULES ===\n${RULEBOOK}\n\n=== NEW REPORT ===\nREPORT 1\n\nAnswer the new report.\n`, JSON.stringify(c1.stdin));
  const history = async (env: Record<string, string>, n: number) => {
    const e = endpointOf(env);
    const m = mid();
    const sent: string[] = [];
    for (let k = 1; k <= n; k++) {
      setModes({ mytool: { answer: `A${k}` } });
      await ask(e.h, m, `U${k}`, 'cli:mytool');
      sent.push(lastCall()!.stdin);
    }
    return sent;
  };
  const expected = (k: number, t: number) => {
    const from = Math.max(1, k - t);
    const turns: Array<[string, string]> = [];
    for (let j = from; j < k; j++) turns.push([`U${j}`, `A${j}`]);
    return cliPrompt(RULEBOOK, turns, `U${k}`);
  };
  let sent = await history({}, 5);
  check('P2 default (3): report k carries the rulebook, reports and answers k-3..k-1, oldest first, then report k', sent.every((s, i) => s === expected(i + 1, 3)), JSON.stringify(sent[4]));
  check('P3 ... exactly, report 5', sent[4] === `=== RULES ===\n${RULEBOOK}\n\n=== EARLIER REPORTS AND YOUR ANSWERS (the last 3, oldest first) ===\n\n=== EARLIER REPORT 1 ===\nU2\n\n=== YOUR ANSWER TO EARLIER REPORT 1 ===\nA2\n\n=== EARLIER REPORT 2 ===\nU3\n\n=== YOUR ANSWER TO EARLIER REPORT 2 ===\nA3\n\n=== EARLIER REPORT 3 ===\nU4\n\n=== YOUR ANSWER TO EARLIER REPORT 3 ===\nA4\n\n=== NEW REPORT ===\nU5\n\nAnswer the new report.\n`, JSON.stringify(sent[4]));
  sent = await history({ CLI_HISTORY_TURNS: '0' }, 3);
  check('P4 CLI_HISTORY_TURNS=0: the rulebook and the new report only, every time', sent.every((s, i) => s === expected(i + 1, 0)), JSON.stringify(sent));
  sent = await history({ CLI_HISTORY_TURNS: ' 1 ' }, 3);
  check('P5 CLI_HISTORY_TURNS=" 1 ": the last report and answer', sent.every((s, i) => s === expected(i + 1, 1)), JSON.stringify(sent[2]));
  for (const badValue of ['abc', '-1', '2.5', '1e3', '0x2']) {
    warns.length = 0;
    sent = await history({ CLI_HISTORY_TURNS: badValue }, 5);
    const w = warns.filter((x) => x.includes('CLI_HISTORY_TURNS'));
    check(`P6 CLI_HISTORY_TURNS=${JSON.stringify(badValue)}: 3 turns, one warning at start naming the variable`, sent.every((s, i) => s === expected(i + 1, 3)) && w.length === 1 && w[0] === '[llm] CLI_HISTORY_TURNS must be a whole number (0 or more); 3 is used.', `${w.join(' | ')} ${JSON.stringify(sent[4]).slice(0, 100)}`);
  }
  {
    // What is sent again is the answer without its thinking; a failed report is not sent again
    const e = endpointOf({});
    const m = mid();
    setModes({ mytool: { answer: `<think>maybe {"x":1}</think>\n${ORDERS}` } });
    const t1 = await ask(e.h, m, 'U1', 'cli:mytool');
    setModes({ mytool: { stderr: 'boom', exit: 1 } });
    const t2 = await ask(e.h, m, 'U2', 'cli:mytool');
    setModes({ mytool: { answer: ORDERS } });
    await ask(e.h, m, 'U3', 'cli:mytool');
    check('P7 the answer kept and sent again is the one without thinking; a failed report is not part of the conversation; the same folder', t1.body.text === ORDERS && t2.status === 500 && lastCall()!.stdin === cliPrompt(RULEBOOK, [['U1', ORDERS]], 'U3') && new Set(calls().slice(-3).map((c) => c.cwd)).size === 1, JSON.stringify(lastCall()!.stdin));
  }

  // ===== Answers =====
  const answerCases: Array<[string, string, string]> = [
    ['R1 thinking before the answer (with braces) removed', `<think>\nthe reply is {"orders": [..]}\n</think>\n${ORDERS}`, ORDERS],
    ['R2 colour codes removed; the rest of the output kept as it is', `\x1b[1m${ORDERS}\x1b[0m\n`, `${ORDERS}\n`],
    ['R3 an answer exactly 200,000 characters long is still an answer', `{"orders":[],"pad":"${'x'.repeat(200_000 - 22)}"}`, `{"orders":[],"pad":"${'x'.repeat(200_000 - 22)}"}`],
  ];
  for (const [name, out, want] of answerCases) {
    setModes({ mytool: { answer: out } });
    r = await ask(h, mid(), 'R', 'cli:mytool');
    check(name, r.status === 200 && r.body.text === want, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }
  const unusable: Array<[string, Behaviour, string]> = [
    ['R4 no output', {}, 'mytool (this computer): the answer was empty.'],
    ['R5 spaces only', { answer: '  \n ' }, 'mytool (this computer): the answer was empty.'],
    ['R6 only an opening <think> (cut off at once)', { answer: '<think>' }, 'mytool (this computer): the answer was empty.'],
    ['R7 more than 200 KB of text', { answer: `{"orders":[],"pad":"${'x'.repeat(200_001 - 22)}"}` }, 'mytool (this computer): the answer was 200 KB of text, more than the 200 KB an answer may have.'],
  ];
  for (const [name, b, want] of unusable) {
    setModes({ mytool: b });
    r = await ask(h, mid(), 'R', 'cli:mytool');
    check(`${name}: 500 "${want}", may pass (never a 200 with no orders)`, r.status === 500 && r.body.retryable === true && r.body.error === want, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }

  // ===== Errors =====
  const errorCases: Array<[string, Behaviour, boolean, (e: string) => boolean]> = [
    ['X1 exit 1 with stderr: may pass, its text (colour codes and control characters removed, spaces folded)', { stderr: '\x1b[31mError:\x1b[0m\x07 something\n\n  went wrong\n', exit: 1 }, true, (e) => e === 'mytool (this computer) failed (exit 1): Error: something went wrong'],
    ['X2 exit 3 with only stdout: its stdout', { answer: 'not signed in, run mytool login', exit: 3 }, true, (e) => e === 'mytool (this computer) failed (exit 3): not signed in, run mytool login'],
    ['X3 5 MB of stderr: the last 300 characters in the message (a program\'s last words)', { floodStderr: 5_000_000, stderr: 'the real error', exit: 1 }, true, (e) => /^mytool \(this computer\) failed \(exit 1\): …E{286}the real error$/.test(e)],
    ['X4 a command line the program refuses ("error: unknown option"): not retryable, names the setting', { stderr: "error: unknown option '--flag'\n", exit: 1 }, false, (e) => e === "mytool (this computer) did not accept its command line (CLI_TOOL_MYTOOL): error: unknown option '--flag'"],
    ['X5 ended by a signal (it crashed): may pass, says so', { killSelf: 'SIGKILL' }, true, (e) => e === 'mytool (this computer) failed (ended by SIGKILL): ended by SIGKILL'],
    ['X6 exit 0 with an answer and stderr: the answer (stderr is only for failures)', { answer: ORDERS, stderr: 'a warning' }, true, () => false],
  ];
  for (const [name, b, retryable, ok] of errorCases) {
    setModes({ mytool: b });
    r = await ask(h, mid(), 'R', 'cli:mytool', 'west', {}, 30000);
    if (name.startsWith('X6')) check(name, r.status === 200 && r.body.text === ORDERS, JSON.stringify(r.body));
    else check(name, r.status === 500 && r.body.retryable === retryable && ok(String(r.body.error)), `${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  }
  {
    const emptyBin = tempDir('nobin');
    const before = toolSpawns().length;
    const e = endpointOf({ PATH: emptyBin });
    const a = await ask(e.h, mid(), 'R', 'cli:mytool');
    check('X7 the command not on PATH: 500, not retryable, says to install it or fix the setting (never its path); nothing started', a.status === 500 && a.body.retryable === false && a.body.error === 'mytool (this computer): the command of CLI_TOOL_MYTOOL was not found on this computer. Install it or fix the setting, then start the match again.' && toolSpawns().length === before, JSON.stringify(a.body));
    const notExec = tempDir('noexec');
    writeFileSync(join(notExec, 'mytool'), FAKE_SOURCE('mytool', LOG));
    chmodSync(join(notExec, 'mytool'), 0o644);
    mkdirSync(join(notExec, 'othertool'));
    const e2 = endpointOf({ PATH: notExec, CLI_TOOL_OTHERTOOL: 'othertool' });
    const b = await ask(e2.h, mid(), 'R', 'cli:mytool');
    const c = await ask(e2.h, mid(), 'R', 'cli:othertool');
    check('X8 a file without the executable bit, a folder of that name: "not a file this user may run", not retryable; nothing started', b.status === 500 && b.body.retryable === false && b.body.error === 'mytool (this computer): the command of CLI_TOOL_MYTOOL is not a file this user may run. Fix it and start the match again.' && c.body.error?.startsWith('othertool (this computer): the command of CLI_TOOL_OTHERTOOL is not a file') && toolSpawns().length === before, `${b.body.error} | ${c.body.error}`);
    const elsewhere = tempDir('elsewhere');
    writeFileSync(join(elsewhere, 'my tool'), FAKE_SOURCE('mytool', LOG));
    chmodSync(join(elsewhere, 'my tool'), 0o755);
    setModes({ mytool: { answer: ORDERS } });
    const e3 = endpointOf({ PATH: emptyBin, CLI_TOOL_MYTOOL: `"${join(elsewhere, 'my tool')}" -x` });
    const d = await ask(e3.h, mid(), 'R', 'cli:mytool');
    const e4 = endpointOf({ PATH: FAKE, CLI_TOOL_MYTOOL: join(elsewhere, 'missing') });
    const f = await ask(e4.h, mid(), 'R', 'cli:mytool');
    check('X9 a command given as a path (with a space, quoted) runs that file (PATH not searched); a path that is not there: not found (the one on PATH not used)', d.status === 200 && spawnedPaths.at(-1) === join(elsewhere, 'my tool') && same(lastCall()!.args, ['-x']) && f.status === 500 && f.body.error.includes('was not found'), `${d.status} ${spawnedPaths.at(-1)} | ${f.body.error}`);
  }

  // ===== Timeout, close, one at a time: the process group is stopped =====
  {
    const cfg = cliConfig({ PATH: FAKE, HOME, ...TOOLS });
    const tool = cfg.tools.get('mytool')!;
    setModes({ mytool: { sleepMs: 60_000, grandchild: true } });
    const s = new CliSession(mid(), 'cli:mytool', RULEBOOK, tool, cfg, 'west', 1500);
    const t0 = Date.now();
    const res = await s.ask('R').then(() => 'answered', (e: Error) => e.message);
    const c = lastCall()!;
    const g = grandchildOf(c.pid);
    await wait(300);
    check('K1 a command that does not answer in time: its process stopped (SIGTERM), with the process it started; "did not answer within …", may pass', res === 'mytool (this computer) did not answer within 2 s; its process was stopped.' && Date.now() - t0 < 4000 && g !== null && !alive(c.pid) && !alive(g!), `${res} ${Date.now() - t0} ms pid ${alive(c.pid)} grandchild ${g} ${g ? alive(g) : ''}`);
    s.close();
    check('K2 ... closing the session removes its folder', !existsSync(dirname(c.cwd)), c.cwd);
    setModes({ mytool: { sleepMs: 60_000, ignoreTerm: true, grandchild: true } });
    const s2 = new CliSession(mid(), 'cli:mytool', RULEBOOK, tool, cfg, 'west', 1000);
    const t1 = Date.now();
    const res2 = await s2.ask('R').then(() => 'answered', (e: Error) => e.message);
    const c2 = lastCall()!;
    const g2 = grandchildOf(c2.pid);
    check('K3 a command that ignores SIGTERM: SIGKILL after the grace time, its children too', /did not answer within 1 s/.test(res2) && Date.now() - t1 < 4500 && !alive(c2.pid) && g2 !== null && !alive(g2), `${res2} ${Date.now() - t1} ms ${alive(c2.pid)} ${g2 && alive(g2)}`);
    s2.close();
    setModes({ mytool: { answer: ORDERS, grandchild: true } });
    const s3 = new CliSession(mid(), 'cli:mytool', RULEBOOK, tool, cfg, 'west');
    const a3 = await s3.ask('R');
    const g3 = grandchildOf(lastCall()!.pid);
    await wait(200);
    check('K4 a process the command left running after it answered is ended with its group', a3.text === ORDERS && g3 !== null && !alive(g3), `${g3} ${g3 && alive(g3)}`);
    s3.close();
  }
  {
    const e = endpointOf({});
    setModes({ mytool: { sleepMs: 60_000, grandchild: true } });
    const pending = ask(e.h, mid(), 'OLD', 'cli:mytool', 'east');
    await wait(800);
    const c = lastCall()!;
    setModes({ mytool: { answer: ORDERS } });
    const fresh = await ask(e.h, mid(), 'NEW', 'cli:mytool', 'east');
    const old = await pending;
    await wait(300);
    const g = grandchildOf(c.pid);
    check('K5 a new match replaces the session: the old request gets "the LLM session was closed" (may pass), its process and its child are stopped, its folder removed', fresh.status === 200 && old.status === 500 && old.body.retryable === true && old.body.error === 'the LLM session was closed' && !alive(c.pid) && g !== null && !alive(g) && !existsSync(dirname(c.cwd)), `${old.status} ${JSON.stringify(old.body)} ${alive(c.pid)} ${g && alive(g)} ${existsSync(dirname(c.cwd))}`);
    setModes({ mytool: { sleepMs: 60_000 } });
    const p2 = ask(e.h, mid(), 'R', 'cli:mytool', 'west');
    await wait(800);
    const c2 = lastCall()!;
    e.close();
    const r2 = await p2;
    await wait(300);
    check('K6 the server closing (Ctrl+C): the running command stopped, the request answered, the folder removed', r2.status === 500 && r2.body.error === 'the LLM session was closed' && !alive(c2.pid) && !existsSync(dirname(c2.cwd)), `${JSON.stringify(r2.body)} ${alive(c2.pid)} ${existsSync(dirname(c2.cwd))}`);
  }
  {
    const e = endpointOf({});
    const m = mid();
    setModes({ mytool: { answer: ORDERS, sleepMs: 700 } });
    clearCalls();
    const [a, b] = await Promise.all([ask(e.h, m, 'R1', 'cli:mytool'), ask(e.h, m, 'R2', 'cli:mytool')]);
    const cs = calls();
    const es = ends();
    check('K7 two reports at once on one session: the second process starts after the first has ended', a.status === 200 && b.status === 200 && cs.length === 2 && es.length === 2 && cs[1].start >= es.find((x) => x.pid === cs[0].pid)!.end, JSON.stringify({ cs: cs.map((c) => c.start), es }));
  }
  {
    setModes({ mytool: { floodBytes: 6_000_000 } });
    const t0 = Date.now();
    r = await ask(h, mid(), 'R', 'cli:mytool');
    const c = lastCall()!;
    await wait(200);
    check('K8 a command that writes more than 4 MB: stopped, 500 "wrote more than 4 MB", may pass', r.status === 500 && r.body.retryable === true && r.body.error === 'mytool (this computer) wrote more than 4 MB of output; its process was stopped.' && !alive(c.pid) && Date.now() - t0 < 10_000, `${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
  }

  // ===== Commands from the settings only =====
  {
    const e = endpointOf({ CLI_TOOL_OTHER: 'othertool --x', CLI_TOOL_CLAUDE: 'claude --my-own-flags' });
    setModes({ othertool: { answer: 'OTHER' }, claude: { answer: 'MINE' } });
    r = await ask(e.h, mid(), 'R', 'cli:other');
    const ro = lastCall()!;
    const rc = await ask(e.h, mid(), 'R', 'cli:claude');
    check('S1 several commands; one may be named like a real tool (CLI_TOOL_CLAUDE runs the command written there, nothing of the server\'s own)', r.status === 200 && r.body.text === 'OTHER' && ro.script === join(FAKE, 'othertool') && same(ro.args, ['--x']) && rc.status === 200 && rc.body.text === 'MINE' && same(lastCall()!.args, ['--my-own-flags']), `${r.status} ${rc.status} ${JSON.stringify(lastCall()!.args)}`);
    const before = toolSpawns().length;
    const tries = [
      await ask(e.h, mid(), 'R', 'cli:evil', 'west', { CLI_TOOL_EVIL: join(FAKE, 'mytool'), tool: { command: join(FAKE, 'mytool') }, command: 'mytool', args: ['--x'], env: { PATH: '/' }, cwd: '/' }),
      await ask(e.h, mid(), 'R', `cli:${join(FAKE, 'mytool')}`),
      await ask(e.h, mid(), 'R', 'cli:codex'),
      await ask(e.h, mid(), 'R', 'cli:gemini'),
    ];
    setModes({ mytool: { answer: ORDERS } });
    const ok = await ask(e.h, mid(), 'R', 'cli:mytool', 'west', { args: ['--evil'], argv: ['--evil'], env: { OPENROUTER_API_KEY: 'x' }, cwd: '/' });
    const after = lastCall()!;
    check('S2 a request cannot define a command or change one: names the settings do not have (cli:evil, a path, cli:codex, cli:gemini) are unknown models (400) and start nothing; extra fields are ignored', tries.every((t) => t.status === 400 && /unknown model/.test(t.body.error)) && ok.status === 200 && toolSpawns().length === before + 1 && same(after.args, ['--flag', 'two words']) && !('OPENROUTER_API_KEY' in after.env) && after.cwd !== '/', `${tries.map((t) => t.status)} ${toolSpawns().length - before}`);
    warns.length = 0;
    endpointOf({ CLI_TOOL_BAD: 'mytool "open', CLI_TOOL_EMPTY: '   ', CLI_TOOL_9X: 'mytool', CLI_TOOL_: 'x' });
    const w = warns.join('\n');
    check('S3 settings that cannot work are said once at start and left out: a quote not closed, an empty command, a name not starting with a letter', /CLI_TOOL_BAD cannot be read \(a quote is not closed\); left out\./.test(w) && /CLI_TOOL_EMPTY cannot be read \(it is empty\); left out\./.test(w) && /CLI_TOOL_9X: a tool's name starts with a letter and has at most 32 characters; left out\./.test(w), w);
    const splits: Array<[string, string[] | string]> = [
      ['a b  c', ['a', 'b', 'c']], ["'a b' \"c d\"", ['a b', 'c d']], ['a\\ b', ['a b']], ['"a\\"b"', ['a"b']], ['x""', ['x']], ["''", ['']], ['C:\\Tools\\x.exe --y', ['C:\\Tools\\x.exe', '--y']],
      ['"open', 'a quote is not closed'], ["'open", 'a quote is not closed'], ['', 'it is empty'], ['  \t ', 'it is empty'], ['a;b|c&&d $(e) `f`', ['a;b|c&&d', '$(e)', '`f`']],
    ];
    const splitWrong = splits.filter(([t, want]) => !same(splitCommand(t), want));
    check('S4 the command splitter: spaces, quotes, backslashes before a space or quote, Windows paths as typed, shell characters as plain text', splitWrong.length === 0, splitWrong.map(([t]) => `${t} → ${JSON.stringify(splitCommand(t))}`).join(' | '));
  }
  // ===== CLI_TOOLS=off =====
  {
    const results = [];
    const before = toolSpawns().length;
    for (const value of ['off', 'OFF', ' 0 ', 'false', 'no']) {
      const e = endpointOf({ CLI_TOOLS: value });
      results.push(await ask(e.h, mid(), 'R', 'cli:mytool'));
    }
    check('O1 CLI_TOOLS=off (off, OFF, 0, false, no): 500 not retryable "turned off", nothing started', results.every((x) => x.status === 500 && x.body.retryable === false && x.body.error === 'Command-line tools are turned off here (CLI_TOOLS=off); remove the setting and restart the dev server.') && toolSpawns().length === before, JSON.stringify(results.map((x) => x.body.error)));
    warns.length = 0;
    const eon = endpointOf({ CLI_TOOLS: 'maybe' });
    setModes({ mytool: { answer: ORDERS } });
    r = await ask(eon.h, mid(), 'R', 'cli:mytool');
    check('O2 another value: on, with one warning at start', r.status === 200 && warns.some((x) => x === '[llm] CLI_TOOLS must be on or off; command-line tools stay on.'), warns.join(' | '));
    const enot = endpointOf({ CLI_TOOLS: 'off' });
    r = await ask(enot.h, mid(), 'R', 'cli:unknown');
    check('O3 a name the settings do not have is still an unknown model (400) when off', r.status === 400, String(r.status));
  }

  // ===== Discovery: the bridge's status =====
  const bridges: Bridge[] = [];
  const startB = async (env: Record<string, string>) => {
    const b = await startBridge({ port: 0, env: { LOCAL_LLM_URL: 'http://127.0.0.1:9/v1', PATH: FAKE, HOME, ...env }, sdkQuery: null });
    bridges.push(b);
    return b;
  };
  {
    const partial = tempDir('partial');
    copyFileSync(join(FAKE, 'mytool'), join(partial, 'mytool'));
    chmodSync(join(partial, 'mytool'), 0o755);
    writeFileSync(join(partial, 'othertool'), 'not runnable');
    chmodSync(join(partial, 'othertool'), 0o644);
    const before = spawnedPaths.length;
    const b = await startB({ PATH: partial, CLI_TOOL_MYTOOL: 'mytool --a', CLI_TOOL_OTHER: 'othertool', CLI_TOOL_GONE: '/nowhere/gone' });
    const st = await httpAsk(b.port, 'GET', '/api/bridge');
    check('D1 GET /api/bridge: llm.custom lists the commands of the settings: id, label, available (found and runnable); nothing else (no path, no command)', st.status === 200 && same(st.json?.llm?.custom, [
      { id: 'cli:gone', label: 'gone (this computer)', available: false },
      { id: 'cli:mytool', label: 'mytool (this computer)', available: true },
      { id: 'cli:other', label: 'other (this computer)', available: false },
    ]) && !st.body.includes(partial) && !st.body.includes('nowhere') && !st.body.includes('--a'), st.body);
    check('D2 ... found without running anything (no process started for the status)', spawnedPaths.length === before, spawnedPaths.slice(before).join(','));
    const off = await startB({ CLI_TOOLS: 'off', CLI_TOOL_MYTOOL: 'mytool' });
    const so = await httpAsk(off.port, 'GET', '/api/bridge');
    const none = await startB({});
    const sn = await httpAsk(none.port, 'GET', '/api/bridge');
    check('D3 CLI_TOOLS=off, or no command set: llm.custom is empty', same(so.json?.llm?.custom, []) && same(sn.json?.llm?.custom, []), `${so.body} ${sn.body}`);
    const rel = await startB({ PATH: `relative/bin:${partial}`, CLI_TOOL_MYTOOL: 'mytool' });
    const sr = await httpAsk(rel.port, 'GET', '/api/bridge');
    check('D4 relative PATH folders are skipped (an executable is only looked for in absolute folders)', sr.json?.llm?.custom?.[0]?.available === true, sr.body);
    setModes({ mytool: { answer: ORDERS } });
    const rr = await httpAsk(b.port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: mid(), system: RULEBOOK, prompt: 'BRIDGE REPORT', model: 'cli:mytool' }));
    check('W1 a whole /api/llm round through the bridge (in-process, a real socket)', rr.status === 200 && rr.json?.text === ORDERS && rr.json?.model === 'cli:mytool' && lastCall()!.stdin.includes('BRIDGE REPORT') && lastCall()!.script === join(partial, 'mytool') && same(lastCall()!.args, ['--a']), `${rr.status} ${rr.body.slice(0, 200)}`);
  }

  // ===== The bundled bridge (npm run bridge:build) with plain node =====
  {
    const build = spawnSync('npm', ['run', 'bridge:build', '--silent'], { cwd: REPO, encoding: 'utf8' });
    const bundle = join(REPO, 'dist-bridge/ai-bridge.mjs');
    const folder = tempDir('bundle');
    copyFileSync(bundle, join(folder, 'ai-bridge.mjs'));
    writeFileSync(join(folder, '.env.local'), `CLI_TOOL_MYTOOL=mytool --from-file\nCLI_HISTORY_TURNS=1\nOPENROUTER_API_KEY=${SECRETS.OPENROUTER_API_KEY}\n`);
    const env = { PATH: FAKE, HOME, LOCAL_LLM_URL: 'http://127.0.0.1:9/v1', CLI_TOOL_OTHERTOOL: 'othertool', ...SECRETS };
    const child: ChildProcess = spawnChild(NODE, ['ai-bridge.mjs', '--port', '0', '--no-open'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout!.on('data', (d) => (out += d));
    child.stderr!.on('data', (d) => (err += d));
    for (let i = 0; i < 100 && !/Press Ctrl\+C/.test(out); i++) await wait(100);
    const port = Number(/Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out)?.[1] ?? 0);
    check('X0 the bundle builds and starts', build.status === 0 && port > 0, `${build.stderr} ${out} ${err}`);
    check('D5 the startup report lists the commands: "Own commands   cli:mytool found, cli:othertool found"', out.includes('  Own commands   cli:mytool found, cli:othertool found\n'), out);
    let cs: Call[] = [];
    if (port) {
      clearCalls();
      setModes({ mytool: { answer: 'B1' }, othertool: { answer: 'O1' } });
      const m = mid();
      const r1 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: m, system: RULEBOOK, prompt: 'BUNDLE 1', model: 'cli:mytool' }));
      setModes({ mytool: { answer: 'B2' }, othertool: { answer: 'O1' } });
      const r2 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'west', matchId: m, system: RULEBOOK, prompt: 'BUNDLE 2', model: 'cli:mytool' }));
      const r3 = await httpAsk(port, 'POST', '/api/llm', JSON.stringify({ side: 'east', matchId: mid(), system: RULEBOOK, prompt: 'BUNDLE 3', model: 'cli:othertool' }));
      cs = calls();
      check('W2 whole rounds through the bundled bridge: a command from .env.local twice (the second carries the first: CLI_HISTORY_TURNS=1 from .env.local), one from the environment', r1.status === 200 && r1.json?.text === 'B1' && r2.json?.text === 'B2' && r3.json?.text === 'O1' && cs.length === 3 && cs[1].stdin === cliPrompt(RULEBOOK, [['BUNDLE 1', 'B1']], 'BUNDLE 2') && same(cs[0].args, ['--from-file']), `${r1.body} ${r2.body} ${r3.body} ${JSON.stringify(cs.map((c) => c.args))}`);
      check('W3 ... the commands got none of the keys in the bundle\'s environment', cs.every((c) => !JSON.stringify(c.env).includes(SECRET)), cs.map((c) => Object.keys(c.env).join(',')).join(' | '));
    }
    child.kill('SIGINT');
    await new Promise((res) => child.once('exit', res));
    seen.push(out, err);
    const ran = [...err.matchAll(/\): (.+?) ran \d+\.\d s/g)].map((x) => x[1]);
    check('G1 the bundled bridge started only the fakes (every "<path> ran" line of its log is in the fake folder); its session folders are removed when it stops', ran.length === 3 && ran.every((p) => dirname(p) === FAKE) && cs.length === 3 && cs.every((c) => !existsSync(dirname(c.cwd))), ran.join(', ') + err.slice(0, 300));
  }

  // ===== Nothing secret, nothing real =====
  const ranIn = allWarns.flatMap((w) => [...w.matchAll(/\): (.+?) ran \d+\.\d s/g)].map((x) => x[1]));
  const toolsStarted = spawnedPaths.filter((p) => temps.includes(dirname(p)));
  check('G2 every tool process this suite started was a fake in one of its own folders (guard on child_process.spawn: a real claude, codex or gemini would have thrown)', realRun.length === 0 && toolsStarted.length > 40 && toolsStarted.every((p) => temps.includes(dirname(p))), `${realRun.join(', ')} | ${toolsStarted.filter((p) => !temps.includes(dirname(p))).join(', ')}`);
  const recorded = readFileSync(join(LOG, 'all.log'), 'utf8').trim().split('\n').length;
  check('G3 ... every "<path> ran" line of the endpoint\'s log names one of them; each started tool was a fake that recorded its run (here and in the bundled bridge)', ranIn.length === toolsStarted.length && ranIn.every((p) => temps.includes(dirname(p))) && recorded === toolsStarted.length + 3, `${ranIn.length} ran, ${toolsStarted.length} started, ${recorded} recorded; ${ranIn.filter((p) => !temps.includes(dirname(p))).join(', ')}`);
  const leaks = [...seen, ...allWarns].filter((t) => t.includes(SECRET));
  check('N1 no fake key in any answer, log line or output of the endpoint or the bridge', leaks.length === 0, leaks.map((l) => l.slice(0, 160)).join(' || '));
  for (const b of bridges) await b.close();
  close();
  await wait(300);
  const left = readdirSync(os.tmpdir()).filter((n) => n.startsWith('battle-cli-')).filter((n) => {
    try {
      return statSync(join(os.tmpdir(), n)).mtimeMs >= STARTED - 1000;
    } catch {
      return false;
    }
  });
  check('N2 every session folder of this run is removed once its session is closed (the servers closed)', left.length === 0, left.join(', '));
  for (const d of temps) rmSync(d, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
  process.exit(failed ? 1 : 0);
}
void main();
