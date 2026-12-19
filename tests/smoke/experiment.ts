// CASES 36.x (2026-11-22): the headless experiment runner (the repository's experiments/: run.ts,
// match.ts, analyse.ts) against a FAKE AI server on 127.0.0.1 that answers /api/llm, /api/jev,
// /api/snap and /api/bridge deterministically, with scripted latencies, failures and costs. No
// real AI service is ever asked: every runner process (and each of its worker threads) has
// experiment-guard.mjs preloaded, which refuses and logs any connection to another host.
// The runner is built from the repository's sources into out/experiment/dist (the same esbuild
// command as `npm run experiment:build`, outside the repository) and started as the author starts
// it, with the repository as its working folder.
// Build: esbuild experiment.ts --bundle --platform=node --format=esm --outfile=out/experiment.mjs
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, Faction, type SimConfig } from '../../src/types/types';
import { SIM_STEP } from '../../src/engine/Rules';
import { llmSystemPrompt } from '../../src/ai/GameRules';
import { toAiServer } from '../../experiments/match';
import { bootstrapMean, newcombe, wilson } from '../../experiments/stats';
import { checkPlan, PlanError } from '../../experiments/plan';
import { decodeReplay } from '../../src/replay/Replay';

const HERE = dirname(fileURLToPath(import.meta.url)); // tests/smoke/out
const REPO = resolve(HERE, '../../..');
const SMOKE = resolve(HERE, '..');
const OUT = join(HERE, 'experiment');
const DIST = join(OUT, 'dist');
const GUARD = join(SMOKE, 'experiment-guard.mjs');
const GUARD_LOG = join(OUT, 'guard.log');
const ESBUILD = join(REPO, 'node_modules/.bin/esbuild');

(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
console.warn = () => {};

let failed = 0;
let passed = 0;
// Every line also into out/experiment/log.txt (run-all.sh keeps only the last line)
const logLines: string[] = [];
const say = (line: string) => {
  logLines.push(line);
  console.log(line);
};
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else failed++;
  say(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
type Json = Record<string, any>;

// Fake keys in the runner's environment: none may appear in any output or request
const SECRETS: Record<string, string> = {
  TYPESAFE_API_KEY: 'fake-typesafe-KEY-7Q1Z',
  SUBQ_API_KEY: 'fake-subq-KEY-8W2X',
  OPENROUTER_API_KEY: 'sk-or-fake-KEY-9E3C',
  ANTHROPIC_API_KEY: 'sk-ant-fake-KEY-0R4V',
  GEMINI_API_KEY: 'fake-gemini-KEY-1T5B',
  AI_PASSWORD: 'fake-password-2Y6N',
};
const allOutput: string[] = [];

// --- The fake AI server ---

interface FakeReq {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
  at: number;
}
const fake = {
  url: '',
  requests: [] as FakeReq[],
  status: null as Json | null, // GET /api/bridge (null: 404)
  llmMs: 12,
  jevMs: 3,
  snapMs: 3,
  llmCost: 0.01,
  jevStatus: 200,
  snapStatus: 200,
};
const STATUS_OK = {
  bridge: false,
  version: '1.1.0',
  llm: {
    claude: true,
    codex: { available: false, reason: 'not installed (fake)' },
    gemini: false,
    local: { url: 'http://127.0.0.1:1', models: ['fast', 'fail500', 'refused', 'lat300', 'lat2000', 'cost'] },
    openrouter: false,
    custom: [],
  },
};

const h32 = (s: string) => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16);
const PLACES = ['C3', 'D5', 'E5', 'F5', 'G7', 'E4-NE', 'F6-SW', 'A', 'B'];

// The LLM's answer: orders for heroes 1–3 chosen from the report itself (the same report gives
// the same answer, whichever match or run asks)
function llmText(prompt: string): string {
  const orders = [1, 2, 3].map((hero) => {
    const c = h32(`${prompt}|c${hero}`) % 3;
    if (c === 0) return { hero, command: 'hold', reason: 'hold the line' };
    if (c === 1) return { hero, command: 'move', place: PLACES[h32(`${prompt}|p${hero}`) % PLACES.length], reason: 'go there' };
    return { hero, command: 'attack', reason: 'engage' };
  });
  return JSON.stringify({ situation: 's', change: 'c', stance: 'aggressive', plan: 'p', orders });
}

// Jev's and Snap's answer: a choice per hero question from the request itself
function jevAnswer(body: string, model: string): Json {
  const req = JSON.parse(body);
  const answers: Json = {};
  for (const [key, q] of Object.entries(req.questions as Json)) {
    if (q.type === 'choice') {
      const keys = Object.keys(q.criteria);
      answers[key] = { choice: keys[h32(`${body}|${key}`) % keys.length], confidence: 0.9 };
    } else if (q.type === 'noul') answers[key] = { noul: 0.25 };
    else answers[key] = { score: 1 };
  }
  return { model, usage: { input_tokens: Math.round(body.length / 4) }, answers };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function startFake(): Promise<() => Promise<void>> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      fake.requests.push({ method: req.method ?? '', path, headers: req.headers, body, at: Date.now() });
      if (req.method === 'GET' && path === '/api/bridge') {
        if (!fake.status) return send(res, 404, { error: 'not found' });
        return send(res, 200, fake.status);
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      if (path === '/api/llm') {
        const b = JSON.parse(body);
        const model = String(b.model);
        const lat = /^local:lat(\d+)$/.exec(model);
        const ms = lat ? Number(lat[1]) : fake.llmMs;
        setTimeout(() => {
          if (model === 'local:fail500') return send(res, 500, { error: 'overloaded (fake)', retryable: true });
          if (model === 'local:refused') return send(res, 401, { error: 'bad key (fake)' });
          send(res, 200, {
            text: llmText(String(b.prompt)),
            latencyMs: ms,
            model,
            costUsd: fake.llmCost,
            inputTokens: Math.round(String(b.prompt).length / 4),
            outputTokens: 60,
            cacheReadTokens: 1000,
            cacheWriteTokens: 10,
            apiMs: ms,
            modelIds: [`fake-${model}`],
          });
        }, ms);
        return;
      }
      if (path === '/api/jev' || path === '/api/snap') {
        const snap = path === '/api/snap';
        const status = snap ? fake.snapStatus : fake.jevStatus;
        setTimeout(() => {
          if (status !== 200) return send(res, status, { error: `refused (fake ${status})` });
          send(res, 200, jevAnswer(body, snap ? 'snap-fake-1' : 'jev-fake-1'));
        }, snap ? fake.snapMs : fake.jevMs);
        return;
      }
      send(res, 404, { error: 'not found' });
    });
  });
  return new Promise((ok) =>
    server.listen(0, '127.0.0.1', () => {
      fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      ok(() => new Promise<void>((done) => server.close(() => done())));
    })
  );
}

// --- Running the runner ---

interface Ran {
  code: number | null;
  signal: string | null;
  out: string;
  err: string;
  ms: number;
}

function runner(
  script: 'run' | 'analyse',
  args: string[],
  onLine?: (line: string, child: ChildProcess) => void
): Promise<Ran> {
  const started = Date.now();
  const child = spawn(process.execPath, ['--import', GUARD, join(DIST, `${script}.mjs`), ...args], {
    cwd: REPO,
    env: { ...process.env, ...SECRETS, EXP_GUARD_LOG: GUARD_LOG },
  });
  let out = '';
  let err = '';
  let pending = '';
  child.stdout!.on('data', (d) => {
    const s = String(d);
    out += s;
    pending += s;
    const lines = pending.split('\n');
    pending = lines.pop()!;
    for (const line of lines) onLine?.(line, child);
  });
  child.stderr!.on('data', (d) => (err += String(d)));
  return new Promise((ok) =>
    child.on('close', (code, signal) => {
      allOutput.push(out, err);
      ok({ code, signal, out, err, ms: Date.now() - started });
    })
  );
}

function writePlan(name: string, plan: Json): { file: string; out: string } {
  const out = join(OUT, 'res', name);
  rmSync(out, { recursive: true, force: true });
  const file = join(OUT, 'plans', `${name}.json`);
  mkdirSync(dirname(file), { recursive: true });
  // Every plan names the fake as its AI server: no test may reach a real one (not 5173, not 8642)
  writeFileSync(file, JSON.stringify({ name, out, aiServer: fake.url, ...plan }, null, 2));
  return { file, out };
}

const BASE = {
  objectives: ['control'],
  maps: ['fixed'],
  soldiers: 40,
  timing: 'paused',
  seeds: [7],
  swapSides: true,
  parallel: 2,
  spendCapUsd: null,
};

function matchFiles(out: string): { name: string; log: Json; text: string }[] {
  const dir = join(out, 'matches');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()
    .map((name) => {
      const text = readFileSync(join(dir, name), 'utf8');
      return { name, text, log: JSON.parse(text) };
    });
}
const tmpFiles = (out: string) =>
  [out, join(out, 'matches')].flatMap((d) => (existsSync(d) ? readdirSync(d).filter((n) => n.endsWith('.tmp')) : []));

// RFC 4180
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') row.push(cell), (cell = '');
    else if (ch === '\n') row.push(cell), rows.push(row), (row = []), (cell = '');
    else cell += ch;
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const summary = (out: string) => parseCsv(readFileSync(join(out, 'summary.csv'), 'utf8'));
const MEASURED = (cols: string[]) =>
  cols.filter((c) => /latency|^wall_seconds$|^realtime_|^answers_held$|^started_at$/.test(c));
const withoutMeasured = (out: string) => {
  const rows = summary(out);
  const cols = rows.length ? Object.keys(rows[0]).filter((c) => !MEASURED([c]).length) : [];
  return JSON.stringify(rows.map((r) => cols.map((c) => r[c])));
};

// The test's own copy of the volatile fields (the README's list): the rest must be identical
function stripVolatile(log: Json): unknown {
  const strip = (v: any): any =>
    Array.isArray(v)
      ? v.map(strip)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).filter(([k]) => !['latencyMs', 'apiMs', 'matchId'].includes(k)).map(([k, x]) => [k, strip(x)]))
        : v;
  const { startedAt: _a, savedAt: _b, version: _c, experiment: _d, ...rest } = log;
  return strip(rest);
}

// --- Browser-style play of the same match (tests/smoke/same.ts's generator and hash) ---

function seed(s: number): void {
  Math.random = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });
function hashOf(sm: StateManager, result: unknown): string {
  const bf = sm.getBattlefield();
  const state = JSON.stringify({ units: bf.units, objective: bf.objective, stats: bf.stats, wave: bf.waveNumber, t: bf.elapsedTime, result }, (k, v) => (k === 'viaReached' && v === null ? undefined : v));
  return createHash('sha256').update(state).digest('hex').slice(0, 16);
}
// Rules on both sides, played by engine.step() or through the engine's own frame loop at 60 Hz
function browserStyle(s: number, map: 'fixed' | 'random', soldiers: number, loop: boolean): string {
  seed(s);
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  let result: unknown = null;
  engine.setOnMatchEnd((r: unknown) => (result = r));
  const config: SimConfig = { ...BATTLE_CONFIG, warriorCount: soldiers, objective: 'control', presetGrid: map === 'fixed' ? decodeGrid(FIXED_MAP)! : undefined, aiTiming: 'paused' };
  engine.applyConfig(config);
  engine.restart();
  for (const h of sm.getHeroes()) if (h.faction === Faction.FRIENDLY) h.controller = 'rule';
  if (loop) {
    let t = 1000;
    for (let i = 0; i < 40_000 && !result; i++) engine.frame((t += 1000 / 60));
  } else for (let i = 0; i < 40_000 && !result; i++) engine.step();
  return hashOf(sm, result);
}

// --- The checks ---

async function main(): Promise<void> {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(GUARD_LOG, '');
  execFileSync(ESBUILD, [join(REPO, 'experiments/run.ts'), join(REPO, 'experiments/match.ts'), join(REPO, 'experiments/analyse.ts'), '--bundle', '--platform=node', '--format=esm', '--target=node20', '--log-level=warning', `--outdir=${DIST}`, '--out-extension:.js=.mjs']);
  const closeFake = await startFake();
  fake.status = STATUS_OK;
  const llmBodies = () => fake.requests.filter((r) => r.path === '/api/llm').map((r) => JSON.parse(r.body));

  // 36.1 The plan's schema and checks
  {
    const example = JSON.parse(readFileSync(join(REPO, 'experiments/plan.example.json'), 'utf8'));
    const pilot = JSON.parse(readFileSync(join(REPO, 'experiments/plans/pilot.json'), 'utf8'));
    let okExample = true;
    let okPilot = true;
    try {
      checkPlan(example);
    } catch (e) {
      okExample = false;
      console.log(String(e));
    }
    try {
      checkPlan(pilot);
    } catch (e) {
      okPilot = false;
      console.log(String(e));
    }
    check('36.1 E1 plan.example.json and plans/pilot.json pass the plan check', okExample && okPilot);
    const good = { name: 'x', conditions: [{ name: 'a', subject: { commander: 'llm', model: 'sonnet' }, opponent: { commander: 'rules' } }], objectives: ['control'], maps: ['fixed'], timing: 'paused', seeds: [1], spendCapUsd: 1 };
    const refused = (label: string, plan: Json, part: string) => {
      try {
        checkPlan(plan);
        return `${label}: accepted`;
      } catch (e) {
        return e instanceof PlanError && String(e.message).includes(part) ? '' : `${label}: ${String(e)}`;
      }
    };
    const bad = [
      refused('typo', { ...good, spendcap: 1 }, 'unknown field "spendcap"'),
      refused('no cap', { ...good, spendCapUsd: undefined }, 'spendCapUsd'),
      refused('model', { ...good, conditions: [{ ...good.conditions[0], subject: { commander: 'llm', model: 'gpt' } }] }, 'model'),
      refused('rules model', { ...good, conditions: [{ ...good.conditions[0], opponent: { commander: 'rules', model: 'sonnet' } }] }, 'the rules have no model'),
      refused('twice', { ...good, conditions: [good.conditions[0], good.conditions[0]] }, 'used twice'),
      refused('seeds', { ...good, seeds: [1, 1] }, 'twice'),
      refused('timing', { ...good, timing: 'fast' }, 'timing'),
      refused('commander', { ...good, conditions: [{ ...good.conditions[0], subject: { commander: 'jev' } }] }, 'commander'),
      refused('soldiers', { ...good, soldiers: 5000 }, 'soldiers'),
    ].filter(Boolean);
    check('36.1 E2 a typo, a missing cap with AI, bad models, a duplicate condition or seed, bad values: refused with where', bad.length === 0, bad.join('; '));
    const { file } = writePlan('remote', { ...good, aiServer: 'https://example.com' });
    const before = fake.requests.length;
    const r = await runner('run', [file]);
    check('36.1 E3 an AI server not on this computer: refused before anything (exit 2), nothing asked', r.code === 2 && r.err.includes('on this computer') && fake.requests.length === before, `exit ${r.code}: ${r.err.trim()}`);
  }

  // 36.11 Dry run: the pilot plan, counts and estimates, nothing played, nothing written
  {
    const before = fake.requests.length;
    const out = join(OUT, 'res', 'pilot-dry');
    const r = await runner('run', [join(REPO, 'experiments/plans/pilot.json'), '--dry-run', '--out', out, '--ai-server', fake.url]);
    check('36.11 D1 --dry-run of the pilot: 24 matches, 768 LLM and 1440 Jev requests, a duration and a cost estimate', r.code === 0 && r.out.includes('24 matches') && r.out.includes('to play: 24') && r.out.includes('LLM 768, Jev/Snap 1440') && /duration: about \d/.test(r.out) && /cost: about \$33\.4/.test(r.out), r.out.split('\n').filter((l) => /matches|requests|duration|cost/.test(l)).join(' | '));
    check('36.11 D2 the dry run asked nothing and wrote nothing (no results folder)', fake.requests.length === before && !existsSync(out) && r.out.includes('Nothing was played'));
  }

  // 36.2 Rules vs rules: reproducible byte for byte, the browser's battle
  let rulesOut = '';
  {
    const plan = { ...BASE, conditions: [{ name: 'rules vs rules', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }], maps: ['fixed', 'random'], seeds: [3] };
    // The same plan file twice, the second into another folder
    const a = writePlan('rules-a', plan);
    const b = { out: join(OUT, 'res', 'rules-b') };
    const before = fake.requests.length;
    const ra = await runner('run', [a.file]);
    const rb = await runner('run', [a.file, '--out', b.out]);
    rulesOut = a.out;
    const fa = matchFiles(a.out);
    const fb = matchFiles(b.out);
    check('36.2 R1 both runs: 4 matches each, exit 0, the AI server never asked (no AI layer)', ra.code === 0 && rb.code === 0 && fa.length === 4 && fb.length === 4 && fake.requests.length === before, `exit ${ra.code}/${rb.code}, files ${fa.length}/${fb.length}`);
    const same = fa.every((f, i) => fb[i] && f.name === fb[i].name && JSON.stringify(stripVolatile(f.log)) === JSON.stringify(stripVolatile(fb[i].log)) && f.log.experiment.outcomeHash === fb[i].log.experiment.outcomeHash && f.log.experiment.finalStateHash === fb[i].log.experiment.finalStateHash);
    check('36.2 R2 the two runs: the same files, identical but for the volatile fields (clock times, answer times, match ids, code version, the runner block); same outcome and battlefield hashes', same);
    check('36.2 R3 the summaries are byte-identical without their measured columns', withoutMeasured(a.out) === withoutMeasured(b.out));
    const diffs = fa.map((f, i) => {
      const x = JSON.parse(f.text);
      const y = JSON.parse(fb[i].text);
      for (const o of [x, y]) {
        delete o.startedAt;
        delete o.savedAt;
        delete o.experiment.startedAt;
        delete o.experiment.wallSeconds;
      }
      return JSON.stringify(x) === JSON.stringify(y);
    });
    check('36.2 R4 rules only: the files differ only in startedAt, savedAt and the experiment block\'s startedAt and wallSeconds', diffs.every(Boolean), String(diffs));
    let browser = true;
    const detail: string[] = [];
    for (const map of ['fixed', 'random'] as const) {
      const f = fa.find((x) => x.log.experiment.match.map === map && x.log.experiment.match.subjectSide === 'west')!;
      const stepped = browserStyle(3, map, 40, false);
      const looped = browserStyle(3, map, 40, true);
      detail.push(`${map}: runner ${f.log.experiment.finalStateHash}, step ${stepped}, frame loop ${looped}`);
      if (f.log.experiment.finalStateHash !== stepped || stepped !== looped) browser = false;
    }
    check('36.2 R5 the runner\'s final battlefield (same.ts\'s hash) equals the same seed played browser-style: engine.step() and the engine\'s frame loop at 60 Hz (fixed and random map)', browser, detail.join('; '));
    const pairOk = ['fixed', 'random'].every((map) => {
      const w = fa.find((x) => x.log.experiment.match.map === map && x.log.experiment.match.subjectSide === 'west')!;
      const e = fa.find((x) => x.log.experiment.match.map === map && x.log.experiment.match.subjectSide === 'east')!;
      return w.log.experiment.outcomeHash === e.log.experiment.outcomeHash;
    });
    const rows = summary(a.out);
    const wins = rows.filter((r) => r.subject_result === 'win').length;
    const draws = rows.filter((r) => r.subject_result === 'draw').length;
    check('36.2 R6 rules vs rules swapped is the same battle (same outcome hash): the subject wins exactly one of each mirrored pair (or both draw)', pairOk && wins + draws / 2 === 2, `wins ${wins}, draws ${draws}`);
    const v = (() => {
      try {
        return execFileSync('git', ['describe', '--tags', '--always', '--dirty'], { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch {
        return 'unknown';
      }
    })();
    check('36.2 R7 each match records seed, config, code version (git describe), plan hash, start time and wall time', fa.every((f) => f.log.version === v && f.log.experiment.code.version === v && typeof f.log.experiment.plan.hash === 'string' && f.log.experiment.match.seed === 3 && typeof f.log.experiment.startedAt === 'string' && f.log.experiment.wallSeconds > 0 && f.log.settings.soldiersPerSide === 40), `version ${v}`);
  }

  // 36.2 Saved maps: the map's text, or the browser's saved maps with a name
  {
    const dir = join(OUT, 'maps');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'fixed-copy.txt'), `${FIXED_MAP}\n`);
    writeFileSync(join(dir, 'sim_maps.json'), JSON.stringify({ other: 'v1;150;broken', 'my map': FIXED_MAP }));
    const plan = { ...BASE, swapSides: false, seeds: [3], conditions: [{ name: 'rules vs rules', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }] };
    const files: ReturnType<typeof matchFiles> = [];
    const codes: (number | null)[] = [];
    for (const [i, map] of (['fixed', { saved: join(dir, 'fixed-copy.txt') }, { saved: join(dir, 'sim_maps.json'), name: 'my map' }] as const).entries()) {
      const p = writePlan(`saved-${i}`, { ...plan, maps: [map] });
      codes.push((await runner('run', [p.file])).code);
      files.push(...matchFiles(p.out));
    }
    const maps = files.map((f) => f.log.settings.map).sort();
    const hashes = new Set(files.map((f) => f.log.experiment.finalStateHash));
    const mapHashes = new Set(files.map((f) => f.log.experiment.match.mapHash));
    const twice = writePlan('saved-twice', { ...plan, maps: ['fixed', { saved: join(dir, 'fixed-copy.txt') }] });
    const rt = await runner('run', [twice.file]);
    check('36.2 R8 saved maps (the map\'s text in a file, or the browser\'s saved maps with a name) holding the fixed map play the fixed map\'s battle; the log names them "saved: <name>"; the same map twice in a plan is refused', codes.every((c) => c === 0) && files.length === 3 && JSON.stringify(maps) === JSON.stringify(['fixed', 'saved: fixed-copy', 'saved: my map']) && hashes.size === 1 && mapHashes.size === 1 && rt.code === 2 && rt.err.includes('listed twice'), `exits ${codes}, maps ${maps}, ${hashes.size} battles; ${rt.err.trim()}`);
    const bad = writePlan('saved-bad', { ...plan, maps: [{ saved: join(dir, 'sim_maps.json'), name: 'other' }] });
    const rb = await runner('run', [bad.file]);
    check('36.2 R9 a saved map that cannot be read is refused before anything is played (never a random map instead)', rb.code === 2 && rb.err.includes('does not hold a readable map') && matchFiles(bad.out).length === 0, rb.err.trim());
  }

  // 36.3 Every commander type, side swap, the browser's requests
  let mixedOut = '';
  let mixedRun: Ran | null = null;
  const MIXED = {
    ...BASE,
    stopAtSeconds: 30,
    seeds: [11],
    parallel: 3,
    conditions: [
      { name: 'llm vs rules', subject: { commander: 'llm', model: 'sonnet' }, opponent: { commander: 'rules' } },
      { name: 'llm+jev vs rules', subject: { commander: 'llm+jev', model: 'opus' }, opponent: { commander: 'rules' } },
      { name: 'llm+snap vs llm', subject: { commander: 'llm+snap', model: 'local:fast' }, opponent: { commander: 'llm', model: 'haiku' } },
      { name: 'llm+jev vs llm+snap', subject: { commander: 'llm+jev', model: 'sonnet' }, opponent: { commander: 'llm+snap', model: 'sonnet' } },
    ],
  };
  {
    const p = writePlan('mixed-a', MIXED);
    const first = fake.requests.length;
    const r = await runner('run', [p.file]);
    mixedOut = p.out;
    mixedRun = r;
    const files = matchFiles(p.out);
    const reqs = fake.requests.slice(first);
    check('36.3 M1 a plan with every commander type: 8 matches, exit 0, each stopped at 30 s as planned ("not finished")', r.code === 0 && files.length === 8 && files.every((f) => f.log.result === 'not finished' && f.log.experiment.stoppedAt === 30), `exit ${r.code}, files ${files.length}: ${r.err.slice(0, 300)}`);
    const paths = new Set(reqs.map((q) => q.path));
    check('36.3 M2 the AI server was asked its status once, then /api/llm, /api/jev and /api/snap', reqs.filter((q) => q.path === '/api/bridge').length === 1 && paths.has('/api/llm') && paths.has('/api/jev') && paths.has('/api/snap'));
    const posts = reqs.filter((q) => q.method === 'POST');
    const headersOk = posts.every((q) => q.headers['content-type'] === 'application/json' && !('x-ai-key' in q.headers) && !('origin' in q.headers) && !('cookie' in q.headers) && !('authorization' in q.headers));
    check('36.3 M3 every request as the browser sends it from this site: Content-Type JSON, no AI password, Origin, cookie or Authorization', posts.length > 50 && headersOk, `${posts.length} requests`);
    const llm = posts.filter((q) => q.path === '/api/llm').map((q) => JSON.parse(q.body));
    const jev = posts.filter((q) => q.path === '/api/jev').map((q) => JSON.parse(q.body));
    const snap = posts.filter((q) => q.path === '/api/snap').map((q) => JSON.parse(q.body));
    check('36.3 M4 LLM requests carry exactly side, matchId, system, model, prompt; Jev asks jev-latest, Snap subq-snap-1.3, both with state and questions', llm.length > 0 && jev.length > 0 && snap.length > 0 && llm.every((b) => JSON.stringify(Object.keys(b)) === JSON.stringify(['side', 'matchId', 'system', 'model', 'prompt'])) && jev.every((b) => b.model === 'jev-latest' && b.state && b.questions) && snap.every((b) => b.model === 'subq-snap-1.3' && b.state && b.questions));
    // Each LLM's rulebook (kept once in its match log) is the browser's for its side and tactical
    // layer, and every request sent one of them
    const rulebooks = new Set<string>();
    let rulebookOk = files.length === 8;
    for (const f of files)
      for (const side of ['west', 'east'] as const) {
        const spec = f.log.experiment.sides[side];
        const llmLog = f.log.ai[side]?.llm;
        if (spec.commander === 'rules') continue;
        const tactical = spec.commander === 'llm+snap' ? 'Snap' : 'Jev';
        const expected = llmSystemPrompt(side, spec.commander !== 'llm', 15, 'control', tactical);
        if (!llmLog || llmLog.rulebook !== expected) rulebookOk = false;
        rulebooks.add(expected);
      }
    const systemOk = rulebookOk && llm.every((b) => rulebooks.has(b.system));
    check('36.3 M5 each LLM\'s system prompt is the browser\'s rulebook for its side and tactical layer (GameRules.llmSystemPrompt): in the match log and in every request', systemOk && llm.length > 0);
    // Side swap: each condition with the subject as West and as East, commanders swapped
    const swapOk = MIXED.conditions.every((c) => {
      const w = files.find((f) => f.log.experiment.match.condition === c.name && f.log.experiment.match.subjectSide === 'west');
      const e = files.find((f) => f.log.experiment.match.condition === c.name && f.log.experiment.match.subjectSide === 'east');
      if (!w || !e) return false;
      const ai = (s: Json) => (s.commander === 'rules' ? 'none' : s.commander === 'llm' ? 'llm' : 'jev+llm');
      return w.log.settings.west === ai(c.subject) && w.log.settings.east === ai(c.opponent) && e.log.settings.west === ai(c.opponent) && e.log.settings.east === ai(c.subject) && w.log.experiment.match.seed === e.log.experiment.match.seed && w.log.experiment.match.mapHash === e.log.experiment.match.mapHash;
    });
    check('36.3 M6 side swap: every condition played with its subject as West and as East, same seed and map, commanders swapped in the match log\'s settings', swapOk);
    const ordersOk = files.every((f) => ['west', 'east'].every((s) => !f.log.ai[s]?.llm || f.log.ai[s].llm.decisions.some((d: Json) => d.orders.length > 0)));
    const counts = files.every((f) => ['west', 'east'].every((s) => (!f.log.ai[s]?.llm || f.log.ai[s].llm.exchanges.length === 2) && (!f.log.ai[s]?.jev || f.log.ai[s].jev.exchanges.length === 8)));
    check('36.3 M7 the answers\' orders were applied (LLM decisions with orders); 2 LLM and 8 tactical requests per AI side in 30 s (asked at 0, 15 s and every 4 s)', files.length === 8 && ordersOk && counts);
    // At most one running match per LLM side: a side's /api/llm requests never alternate matches
    const interleaved = ['west', 'east'].some((side) => {
      const ids = llm.filter((b) => b.side === side).map((b) => b.matchId);
      const done = new Set<string>();
      for (let i = 1; i < ids.length; i++)
        if (ids[i] !== ids[i - 1]) {
          done.add(ids[i - 1]);
          if (done.has(ids[i])) return true;
        }
      return false;
    });
    check('36.3 M8 matches played at once never shared an LLM side: each side\'s requests come match after match (the server keeps one session per side)', llm.length > 0 && !interleaved);
  }

  // 36.4 Reproducible with AI: the same answers give the same matches, whatever order they arrive in
  {
    const b = { out: join(OUT, 'res', 'mixed-b') };
    const rb = await runner('run', [join(OUT, 'plans', 'mixed-a.json'), '--out', b.out]);
    fake.jevMs = 60;
    fake.snapMs = 60;
    fake.llmMs = 1;
    const c = { out: join(OUT, 'res', 'mixed-c') };
    const rc = await runner('run', [join(OUT, 'plans', 'mixed-a.json'), '--out', c.out]);
    fake.jevMs = 3;
    fake.snapMs = 3;
    fake.llmMs = 12;
    const fa = matchFiles(mixedOut);
    const fb = matchFiles(b.out);
    const fc = matchFiles(c.out);
    const sameAs = (x: typeof fa, y: typeof fa) => x.length === 8 && x.every((f, i) => y[i] && f.name === y[i].name && f.log.experiment.outcomeHash === y[i].log.experiment.outcomeHash && JSON.stringify(stripVolatile(f.log)) === JSON.stringify(stripVolatile(y[i].log)));
    check('36.4 A1 the AI plan played twice with the same answers: every match identical but for the volatile fields, same outcome hashes', rb.code === 0 && sameAs(fa, fb));
    check('36.4 A2 the summaries are byte-identical without their measured columns', withoutMeasured(mixedOut) === withoutMeasured(b.out));
    const held = fc.reduce((n, f) => n + f.log.experiment.answersHeld, 0);
    check('36.4 A3 the tactical answers 60x slower than the LLM\'s (the LLM\'s arrive first): still identical; the LLM\'s answers were held for their side\'s tactical answer of the same step', rc.code === 0 && sameAs(fa, fc) && held > 0, `held ${held}`);
    // 36.5 Paused timing: no game time passes while a layer waits
    const all = [...fa, ...fc].flatMap((f) => f.log.experiment.requests as Json[]);
    check('36.5 P1 paused: every request\'s answer arrived one step after it was sent (the step that sent it), never later in game time', all.length > 0 && all.every((q) => q.arrivedAt !== null && near(q.arrivedAt - q.sentAt, SIM_STEP, 1e-9)), `${all.length} requests`);
  }
  {
    const p = writePlan('paused-slow', { ...BASE, stopAtSeconds: 31, conditions: [{ name: 'slow', subject: { commander: 'llm', model: 'local:lat300' }, opponent: { commander: 'rules' } }], swapSides: false });
    const r = await runner('run', [p.file]);
    const [f] = matchFiles(p.out);
    const reqs = (f?.log.experiment.requests ?? []) as Json[];
    check('36.5 P2 paused with 0.3 s answers: 3 requests, each costing one step of game time; the match waited about 0.9 s and ran faster than real time', r.code === 0 && reqs.length === 3 && reqs.every((q) => near(q.arrivedAt - q.sentAt, SIM_STEP, 1e-9) && q.wallMs >= 300) && f.log.experiment.pacing.waitedSeconds >= 0.9 && f.log.experiment.wallSeconds < 31, `wall ${f?.log.experiment.wallSeconds} s, waited ${f?.log.experiment.pacing.waitedSeconds} s`);
  }

  // 36.6 Real-time timing: an answer's latency costs its time in the battle
  {
    fake.jevMs = 300;
    const p = writePlan('realtime', { ...BASE, timing: 'realtime', stopAtSeconds: 5, seeds: [5], conditions: [{ name: 'rt', subject: { commander: 'llm+jev', model: 'local:lat2000' }, opponent: { commander: 'rules' } }] });
    const r = await runner('run', [p.file]);
    fake.jevMs = 3;
    const files = matchFiles(p.out);
    const lines: string[] = [];
    let llmOk = files.length === 2;
    let jevOk = files.length === 2;
    let paceOk = files.length === 2;
    for (const f of files) {
      const reqs = f.log.experiment.requests as Json[];
      const l = reqs.find((q) => q.layer.endsWith('.llm'));
      const game = l ? l.arrivedAt - l.sentAt : NaN;
      lines.push(`${f.log.experiment.match.subjectSide}: LLM game ${game.toFixed(4)} s, wall ${(l?.wallMs / 1000).toFixed(4)} s, from its frame ${(l?.sinceFrameMs / 1000).toFixed(4)} s`);
      // The battle's clock against the wall clock from the frame that sent the request: at most one
      // step ahead (the step that sent it), at most one step behind (a vsync passed whose frame has
      // not run yet when the answer comes; its steps run at once), plus a timer's lateness
      const within = (g: number, q: Json) => g - q.sinceFrameMs / 1000 <= SIM_STEP + 0.002 && q.sinceFrameMs / 1000 - g <= SIM_STEP + 0.01;
      if (!l || !(game >= 2 - SIM_STEP && game <= 2.25) || !within(game, l)) llmOk = false;
      const answered = reqs.filter((x) => x.layer.endsWith('.tactical') && x.arrivedAt !== null);
      if (answered.length < 2) jevOk = false; // asked at 0 and 4 s
      for (const q of answered) {
        const g = q.arrivedAt - q.sentAt;
        if (!(g >= 0.3 - SIM_STEP && g <= 0.55) || !within(g, q)) jevOk = false;
      }
      const pc = f.log.experiment.pacing;
      lines.push(`frames ${pc.frames}, skipped ${pc.skippedFrames}, lag ${pc.lagSeconds} s, steps ${f.log.experiment.steps}`);
      if (pc.fellBehind !== false || Math.abs(pc.lagSeconds) > 3 * SIM_STEP || f.log.experiment.steps !== 300) paceOk = false;
    }
    check('36.6 T1 real time: a scripted 2 s LLM answer cost 2 s of game time: the battle went on for the wall time since the frame that sent it, within one step', r.code === 0 && llmOk, lines.join('; '));
    check('36.6 T2 real time: 0.3 s Jev answers cost 0.3 s of game time each, within one step of the wall time since their frame', jevOk);
    check('36.6 T3 real time: paced to the wall clock by the engine\'s own loop on a 60 Hz display (300 steps in 5 s, lag under 3 steps, not behind)', paceOk, lines.filter((x) => x.startsWith('frames')).join('; '));
  }

  // 36.7 Stopped and started again: no duplicates, no half files
  {
    const plan = { ...BASE, stopAtSeconds: 200, seeds: { count: 6, base: 21 }, conditions: [{ name: 'resume', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }] };
    const p = writePlan('resume', plan);
    // Ctrl+C once after two matches: the running ones finish
    let dones = 0;
    const r1 = await runner('run', [p.file], (line, child) => {
      if (line.includes('  done ') && ++dones === 2) child.kill('SIGINT');
    });
    const after1 = matchFiles(p.out);
    check('36.7 S1 Ctrl+C once: no new match, the running ones finish and are written; exit 130; no temporary file', r1.code === 130 && r1.out.includes('No new matches') && after1.length >= 2 && after1.length < 12 && tmpFiles(p.out).length === 0 && after1.length === (r1.out.match(/ {2}done /g) ?? []).length, `exit ${r1.code}, files ${after1.length}`);
    // Ctrl+C twice: abandoned, nothing written for them
    let sent = false;
    const r2 = await runner('run', [p.file], (line, child) => {
      if (line.includes('] start ') && !sent) {
        sent = true;
        setTimeout(() => child.kill('SIGINT'), 150);
        setTimeout(() => child.kill('SIGINT'), 300);
      }
    });
    const after2 = matchFiles(p.out);
    const ledger = existsSync(join(p.out, 'abandoned.jsonl')) ? readFileSync(join(p.out, 'abandoned.jsonl'), 'utf8').trim().split('\n') : [];
    check('36.7 S2 Ctrl+C twice: the running matches are abandoned (listed in abandoned.jsonl), no file for them, no temporary file; exit 130', r2.code === 130 && r2.out.includes('abandoned ') && ledger.length >= 1 && tmpFiles(p.out).length === 0 && after2.length === after1.length + (r2.out.match(/ {2}done /g) ?? []).length, `exit ${r2.code}, files ${after2.length}, ledger ${ledger.length}`);
    // Killed hard mid-run; then a temporary file of an unfinished write is planted
    let killed = false;
    const r3 = await runner('run', [p.file], (line, child) => {
      if (line.includes('  done ') && !killed) {
        killed = true;
        child.kill('SIGKILL');
      }
    });
    writeFileSync(join(p.out, 'matches', 'resume.control.fixed.s99.west.000000000000.json.1234abcd.tmp'), '{"half":');
    const after3 = matchFiles(p.out);
    const r4 = await runner('run', [p.file]);
    const all = matchFiles(p.out);
    const keys = all.map((f) => f.log.experiment.match.key);
    const rows = summary(p.out);
    check('36.7 S3 killed (SIGKILL) and started again: the half file removed, every finished match kept, the rest played; 12 files, each match once, summary in plan order', r3.signal === 'SIGKILL' && r4.code === 0 && r4.out.includes('removed 1 unfinished file') && all.length === 12 && new Set(keys).size === 12 && tmpFiles(p.out).length === 0 && rows.length === 12 && rows.every((row, i) => i === 0 || Number(row.seed) >= Number(rows[i - 1].seed)) && after3.every((f) => all.some((g) => g.name === f.name && g.text === f.text)), `files ${all.length}, rows ${rows.length}, ${r4.out.split('\n').find((l) => l.includes('finished:'))}`);
    const mtimes = all.map((f) => statSync(join(p.out, 'matches', f.name)).mtimeMs);
    const r5 = await runner('run', [p.file]);
    const again = matchFiles(p.out).map((f) => statSync(join(p.out, 'matches', f.name)).mtimeMs);
    check('36.7 S4 started once more: nothing to play, no file touched', r5.code === 0 && r5.out.includes('Nothing to play') && JSON.stringify(mtimes) === JSON.stringify(again));
    const sessions = readFileSync(join(p.out, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    check('36.7 S5 sessions.jsonl: a line per invocation that ended (interrupted, interrupted, complete), with code version and plan hash', sessions.length === 3 && sessions[0].ended === 'interrupted' && sessions[2].ended === 'complete' && sessions.every((s) => s.planHash && s.code?.version));
  }

  // 36.8 The spend cap
  {
    const plan = { ...BASE, stopAtSeconds: 240, seeds: [1, 2], spendCapUsd: 0.1, conditions: [{ name: 'cap', subject: { commander: 'llm', model: 'local:cost' }, opponent: { commander: 'rules' } }] };
    const p = writePlan('cap', plan);
    const r1 = await runner('run', [p.file]);
    const ledger = () => (existsSync(join(p.out, 'abandoned.jsonl')) ? readFileSync(join(p.out, 'abandoned.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
    const l1 = ledger();
    const spent1 = l1.reduce((a, x) => a + x.reportedCostUsd, 0);
    check('36.8 C1 the cap ($0.10) reached in the first matches: they are abandoned at once (no file), their spend in abandoned.jsonl, exit 3', r1.code === 3 && r1.out.includes('Spend cap reached') && matchFiles(p.out).length === 0 && l1.length >= 1 && spent1 >= 0.1 - 1e-9 && spent1 < 0.2 && tmpFiles(p.out).length === 0, `exit ${r1.code}, ledger ${JSON.stringify(l1)}`);
    const n = fake.requests.length;
    const r2 = await runner('run', [p.file]);
    check('36.8 C2 started again with the same cap: refused at once (exit 3), nothing asked', r2.code === 3 && r2.out.includes('spend cap is reached') && fake.requests.length === n);
    writePlanKeep(p.file, { spendCapUsd: 2 });
    const r3 = await runner('run', [p.file]);
    const files = matchFiles(p.out);
    const rows = summary(p.out);
    const costs = files.map((f) => f.log.ai[f.log.experiment.match.subjectSide].llm.decisions.reduce((a: number, d: Json) => a + d.usage.costUsd, 0));
    check('36.8 C3 the cap raised in the plan (its hash unchanged): all 4 matches played; each reported 16 answers × $0.01', r3.code === 0 && files.length === 4 && rows.length === 4 && costs.every((c) => near(c, 0.16, 1e-9)) && rows.every((r) => near(Number(r.subject_llm_cost_usd), 0.16, 1e-9)), `exit ${r3.code}, costs ${costs}`);
    check('36.8 C4 the run says what all invocations spent: the abandoned matches\' and the finished ones\'', /in all \$0\.7\d\d/.test(r3.out) || /in all \$0\.8\d\d/.test(r3.out), r3.out.split('\n').find((l) => l.includes('in all')));
  }

  // 36.9 A layer that stops
  let flakyOut = '';
  {
    const p = writePlan('flaky', { ...BASE, stopAtSeconds: 60, seeds: [2], conditions: [{ name: 'flaky', subject: { commander: 'llm', model: 'local:fail500' }, opponent: { commander: 'rules' } }] });
    flakyOut = p.out;
    const r = await runner('run', [p.file]);
    const files = matchFiles(p.out);
    const rows = summary(p.out);
    const stopOk = files.length === 2 && files.every((f) => {
      const llm = f.log.ai[f.log.experiment.match.subjectSide].llm;
      return llm.failure?.includes('(3 failed requests in a row)') && llm.failure.includes('heroes switched to rule-based control') && llm.exchanges.length === 3;
    });
    check('36.9 L1 an LLM failing three times (retryable 500s): the layer stops at the third, the match is recorded with why, its heroes go to the rules; the run goes on (exit 0)', r.code === 0 && stopOk && rows.every((x) => x.subject_llm_stopped === 'true' && x.subject_llm_failed === '3' && x.subject_llm_stop_reason.includes('failed requests in a row')), `exit ${r.code}`);
    fake.jevStatus = 401;
    const q = writePlan('refused', { ...BASE, stopAtSeconds: 20, seeds: [2, 3], parallel: 1, conditions: [{ name: 'refused', subject: { commander: 'llm+jev', model: 'sonnet' }, opponent: { commander: 'rules' } }] });
    const r2 = await runner('run', [q.file]);
    const f2 = matchFiles(q.out);
    const one = f2[0]?.log;
    const side = one?.experiment.match.subjectSide;
    check('36.9 L2 Jev refused (401): its layer stops at once, the LLM goes on; the match is recorded; the run stops starting matches (a reason that will not pass), exit 1', r2.code === 1 && f2.length === 1 && one.ai[side].jev.failure?.startsWith('HTTP 401') && one.ai[side].llm.failure === null && r2.out.includes('will not pass by itself'), `exit ${r2.code}, files ${f2.length}`);
    fake.jevStatus = 200;
    const r3 = await runner('run', [q.file]);
    const f3 = matchFiles(q.out);
    check('36.9 L3 started again with Jev fixed: the recorded match is not played again, the other 3 are', r3.code === 0 && f3.length === 4 && f3.some((f) => f.text === matchFiles(q.out).find((g) => g.name === f2[0].name)?.text && f.name === f2[0].name) && r3.out.includes('finished: 1; to play: 3'));
  }

  // 36.10 The AI server: unreachable, the bridge for Jev, a model it cannot run
  {
    const closed = await new Promise<number>((ok) => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => {
        const port = (s.address() as { port: number }).port;
        s.close(() => ok(port));
      });
    });
    const p = writePlan('unreachable', { ...BASE, aiServer: `http://127.0.0.1:${closed}`, conditions: [{ name: 'u', subject: { commander: 'llm', model: 'sonnet' }, opponent: { commander: 'rules' } }] });
    const r = await runner('run', [p.file]);
    check('36.10 U1 an AI server that cannot be reached: a clear message at once (exit 1, under 6 s), no match file', r.code === 1 && r.err.includes('Cannot reach the AI server') && r.err.includes('npm run dev') && r.ms < 6000 && matchFiles(p.out).length === 0, `${r.ms} ms: ${r.err.trim()}`);
    fake.status = { ...STATUS_OK, bridge: true };
    const q = writePlan('bridge-jev', { ...BASE, conditions: [{ name: 'b', subject: { commander: 'llm+jev', model: 'sonnet' }, opponent: { commander: 'rules' } }] });
    const r2 = await runner('run', [q.file]);
    fake.status = { ...STATUS_OK, llm: { ...STATUS_OK.llm, claude: false } };
    const r3 = await runner('run', [q.file]);
    fake.status = STATUS_OK;
    check('36.10 U2 the AI bridge for LLM + Jev, or Claude where the server cannot run it: refused at the start with why (exit 1), nothing played', r2.code === 1 && r2.err.includes('no /api/jev') && r3.code === 1 && r3.err.includes('cannot run Claude') && matchFiles(q.out).length === 0);
  }

  // 36.12 The summary's numbers against the match logs (computed again here)
  {
    const own = (log: Json) => {
      const e = log.experiment;
      const subject = e.match.subjectSide;
      const opponent = subject === 'west' ? 'east' : 'west';
      const last = log.timeline[log.timeline.length - 1];
      const first = log.timeline[0];
      const sorted = (v: number[]) => [...v].sort((a, b) => a - b);
      const out: Record<string, string> = {
        subject_soldiers_lost: String(first[subject].soldiers - last[subject].soldiers),
        opponent_soldiers_lost: String(first[opponent].soldiers - last[opponent].soldiers),
        subject_heroes_lost: String(first[subject].heroes - last[subject].heroes),
        subject_hp_left: String(last[subject].hp),
        opponent_hp_left: String(last[opponent].hp),
        subject_points: last[subject].points === undefined ? '' : String(last[subject].points),
        winner_side: typeof log.result === 'object' ? log.result.winner : '',
        game_seconds: String(typeof log.result === 'object' ? log.result.time : last.t),
      };
      const llm = log.ai[subject]?.llm;
      if (llm) {
        const t = llm.exchanges.filter((x: Json) => x.error === null).map((x: Json) => x.latencyMs);
        const s = sorted(t);
        const r1 = (v: number) => String(Math.round(v * 10) / 10);
        out.subject_llm_requests = String(llm.exchanges.length);
        out.subject_llm_failed = String(llm.exchanges.filter((x: Json) => x.error !== null).length);
        out.subject_llm_skipped = String(llm.skippedRequests);
        if (t.length) {
          out.subject_llm_latency_mean_ms = r1(t.reduce((a: number, v: number) => a + v, 0) / t.length);
          out.subject_llm_latency_max_ms = r1(s[s.length - 1]);
          out.subject_llm_latency_p90_ms = r1(s[Math.ceil(0.9 * s.length) - 1]);
          out.subject_llm_latency_median_ms = r1(s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
        }
        const sum = (k: string) => String(llm.decisions.reduce((a: number, d: Json) => a + (d.usage?.[k] ?? 0), 0));
        if (llm.decisions.length) {
          out.subject_llm_input_tokens = sum('inputTokens');
          out.subject_llm_output_tokens = sum('outputTokens');
          out.subject_llm_cache_read_tokens = sum('cacheReadTokens');
        }
      }
      const jev = log.ai[subject]?.jev;
      if (jev) {
        out.subject_tactical_requests = String(jev.exchanges.length);
        out.subject_tactical_input_tokens = String(jev.exchanges.reduce((a: number, x: Json) => a + (x.response?.usage?.input_tokens ?? 0), 0));
        out.subject_tactical_model = jev.model;
      }
      return out;
    };
    const bad: string[] = [];
    let compared = 0;
    for (const out of [rulesOut, mixedOut, flakyOut, join(OUT, 'res', 'cap')]) {
      const rows = summary(out);
      for (const f of matchFiles(out)) {
        const row = rows.find((r) => r.key === f.log.experiment.match.key)!;
        for (const [k, v] of Object.entries(own(f.log))) {
          compared++;
          const a = Number(row[k]);
          const b = Number(v);
          const same = row[k] === v || (Number.isFinite(a) && Number.isFinite(b) && near(a, b, 1e-6));
          if (!same) bad.push(`${f.log.experiment.match.key} ${k}: summary ${row[k]}, log ${v}`);
        }
      }
    }
    check('36.12 Q1 every summary number checked (requests, failures, skipped, answer times, tokens, casualties, HP, points, winner, length) equals the match log\'s, computed again here', bad.length === 0 && compared > 250, `${compared} values; ${bad.slice(0, 4).join('; ')}`);
    const json = JSON.parse(readFileSync(join(mixedOut, 'summary.json'), 'utf8'));
    check('36.12 Q2 summary.json holds the same rows and lists the measured columns', json.rows.length === summary(mixedOut).length && json.measuredColumns.includes('wall_seconds') && json.planHash);
  }

  // 36.13 The analysis on a constructed results folder
  {
    const dir = join(OUT, 'res', 'constructed');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'matches'), { recursive: true });
    const rules = { commander: 'rules' };
    const conds: Record<string, { subject: Json; opponent: Json; seeds: number }> = {
      A: { subject: { commander: 'llm', model: 'sonnet' }, opponent: rules, seeds: 6 },
      B: { subject: { commander: 'llm+jev', model: 'sonnet' }, opponent: rules, seeds: 6 },
      C: { subject: { commander: 'llm', model: 'opus' }, opponent: { commander: 'llm', model: 'haiku' }, seeds: 5 },
      D: { subject: { commander: 'llm+snap', model: 'opus' }, opponent: { commander: 'llm', model: 'haiku' }, seeds: 50 },
    };
    // A: 7 wins / 3 losses over seeds 1–5 (seed 6 missing); B: 0 of 10 (seed 6: one not finished, one error); C: 10 of 10; D: 50 of 100
    const outcome = (c: string, s: number, side: string): 'win' | 'loss' | 'nf' | 'err' | 'missing' => {
      if (c === 'A') return s === 6 ? 'missing' : s <= 3 || (s === 4 && side === 'west') ? 'win' : 'loss';
      if (c === 'B') return s === 6 ? (side === 'west' ? 'nf' : 'err') : 'loss';
      if (c === 'C') return 'win';
      return s <= 25 ? 'win' : 'loss';
    };
    const expected: Json[] = [];
    const latencies: Record<string, number[]> = {};
    const lost: Record<string, number[]> = {};
    for (const [c, def] of Object.entries(conds))
      for (let s = 1; s <= def.seeds; s++)
        for (const side of ['west', 'east']) {
          const key = `${c.toLowerCase()}.control.fixed.s${s}.${side}`;
          const hash = createHash('sha256').update(key).digest('hex').slice(0, 12);
          const west = side === 'west' ? def.subject : def.opponent;
          const east = side === 'west' ? def.opponent : def.subject;
          expected.push({ index: expected.length, key, hash, condition: c, objective: 'control', map: 'fixed', mapHash: 'm', seed: s, subjectSide: side, west, east, timing: 'paused', soldiers: 100, terrain: 'normal', stopAtSeconds: null });
          const o = outcome(c, s, side);
          if (o === 'missing') continue;
          const other = side === 'west' ? 'east' : 'west';
          const winner = o === 'win' ? side : o === 'loss' ? other : null;
          const subjectLost = 10 * s + (side === 'west' ? 0 : 5);
          const lat = [100 * s, 200 + s, 300];
          if (o === 'win' || o === 'loss') {
            (lost[c] ??= []).push(subjectLost);
            (latencies[c] ??= []).push(...lat);
          }
          const sideAi = (x: Json) => (x.commander === 'rules' ? null : { llm: { decisions: [{ usage: { costUsd: 0.5, inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 } }], exchanges: lat.map((l, i) => ({ seq: i + 1, time: 15 * i, latencyMs: l, request: {}, response: {}, error: null })), skippedRequests: 1, failedRequests: 0, failure: null } });
          const log = {
            app: '2D Battle Simulation',
            version: 'test',
            settings: { westModel: west.model, eastModel: east.model },
            result: o === 'nf' ? 'not finished' : o === 'err' ? { stoppedByError: 'boom' } : { winner, reason: 'points', time: 400 + s, unitsLeftOnWinningSide: 1 },
            timeline: [
              { t: 0, west: { soldiers: 100, heroes: 3, hp: 1000, fleeing: 0 }, east: { soldiers: 100, heroes: 3, hp: 1000, fleeing: 0 } },
              { t: 400 + s, [side]: { soldiers: 100 - subjectLost, heroes: 2, hp: 500, fleeing: 0 }, [other]: { soldiers: 60, heroes: 3, hp: 700, fleeing: 0 } },
            ],
            ai: { [side]: sideAi(def.subject), [other]: sideAi(def.opponent) },
            experiment: { plan: { hash: 'p' }, match: { key, hash, condition: c, objective: 'control', map: 'fixed', seed: s, subjectSide: side, timing: 'paused' }, sides: { west, east }, requests: [], wallSeconds: 1, pacing: {}, answersHeld: 0, refusedRequests: 0, finalStateHash: 'f', outcomeHash: `o-${key}`, startedAt: '2026-11-22T00:00:00Z', reportedCostUsd: 0 },
          };
          writeFileSync(join(dir, 'matches', `${key}.${hash}.json`), JSON.stringify(log));
        }
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ plan: { name: 'constructed' }, planHash: 'p', matches: expected }));
    const r = await runner('analyse', [dir]);
    const a = join(dir, 'analysis');
    const cond = Object.fromEntries(parseCsv(readFileSync(join(a, 'conditions.csv'), 'utf8')).map((x) => [x.condition, x]));
    const ci = (c: string) => [Number(cond[c].win_rate_ci95_low), Number(cond[c].win_rate_ci95_high)];
    const lit = (c: string, lo: number, hi: number) => near(ci(c)[0], lo, 1e-4) && near(ci(c)[1], hi, 1e-4);
    check('36.13 N1 win rates and their 95% Wilson intervals against published values: 7/10 [0.3968, 0.8922], 0/10 [0, 0.2775], 10/10 [0.7225, 1], 50/100 [0.4038, 0.5962]', r.code === 0 && cond.A.wins === '7' && cond.A.decided === '10' && cond.A.win_rate === '0.7' && lit('A', 0.3968, 0.8922) && lit('B', 0, 0.2775) && lit('C', 0.7225, 1) && lit('D', 0.4038, 0.5962), JSON.stringify(Object.fromEntries(Object.keys(cond).map((c) => [c, ci(c)]))));
    const w = wilson(7, 10)!;
    check('36.13 N2 stats.wilson to 1e-12 of the closed form; newcombe (Newcombe 1998 method 10) on 56/70 vs 48/80: 0.2000 [0.0524, 0.3339]', near(w[0], 0.3967781474611454, 1e-12) && near(w[1], 0.8922087325936989, 1e-12) && (() => {
      const d = newcombe(56, 70, 48, 80)!;
      return near(d.diff, 0.2, 1e-12) && near(d.lower, 0.0524, 5e-5) && near(d.upper, 0.3339, 5e-5);
    })());
    check('36.13 N3 not finished and errors counted apart (B: 12 matches, 10 decided, 1 not finished, 1 error)', cond.B.matches === '12' && cond.B.decided === '10' && cond.B.not_finished === '1' && cond.B.errors === '1');
    const mean = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    const sdv = (v: number[]) => Math.sqrt(v.reduce((x, y) => x + (y - mean(v)) ** 2, 0) / (v.length - 1));
    check('36.13 N4 casualties mean and SD (n − 1) as computed here', near(Number(cond.A.subject_soldiers_lost_mean), Math.round(mean(lost.A) * 100) / 100, 1e-9) && near(Number(cond.A.subject_soldiers_lost_sd), Math.round(sdv(lost.A) * 100) / 100, 1e-9), `${cond.A.subject_soldiers_lost_mean} ± ${cond.A.subject_soldiers_lost_sd}`);
    const sides = Object.fromEntries(parseCsv(readFileSync(join(a, 'sides.csv'), 'utf8')).map((x) => [x.condition, x]));
    const pairs = Object.fromEntries(parseCsv(readFileSync(join(a, 'pairs.csv'), 'utf8')).map((x) => [x.condition, x]));
    check('36.13 N5 side balance (A: West 6, East 4) and mirrored pairs (A: won both 3, lost both 1, West won both 1)', sides.A.west_wins === '6' && sides.A.east_wins === '4' && pairs.A.subject_won_both === '3' && pairs.A.subject_lost_both === '1' && pairs.A.west_won_both === '1' && pairs.A.pairs === '5');
    const missing = parseCsv(readFileSync(join(a, 'missing.csv'), 'utf8'));
    const report = readFileSync(join(a, 'report.md'), 'utf8');
    check('36.13 N6 completeness: exactly the 2 missing matches listed (A seed 6, West and East), in missing.csv and the report', missing.length === 2 && missing.every((m) => m.condition === 'A' && m.seed === '6') && new Set(missing.map((m) => m.subject_side)).size === 2 && report.includes('A, control, fixed, seed 6, subject west') && report.includes('A, control, fixed, seed 6, subject east'));
    const layers = parseCsv(readFileSync(join(a, 'layers.csv'), 'utf8'));
    const la = layers.find((x) => x.condition === 'A' && x.role === 'subject_llm')!;
    const s = [...latencies.A].sort((x, y) => x - y);
    const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    check('36.13 N7 pooled answer times (median, p90 by nearest rank), skipped requests and cost per condition', la && Number(la.answer_ms_median) === med && Number(la.answer_ms_p90) === s[Math.ceil(0.9 * s.length) - 1] && la.skipped === '10' && near(Number(la.cost_usd), 5, 1e-9));
    const comps = parseCsv(readFileSync(join(a, 'comparisons.csv'), 'utf8'));
    const ab = comps.find((x) => x.condition_a === 'A' && x.condition_b === 'B');
    const cd = comps.find((x) => x.condition_a === 'C' && x.condition_b === 'D');
    const d = newcombe(7, 10, 0, 10)!;
    check('36.13 N8 conditions with the same opponent compared (A–B vs rules, C–D vs haiku; none across): A − B = 0.7 with Newcombe\'s interval', comps.length === 2 && !!ab && !!cd && near(Number(ab.difference), 0.7, 1e-9) && near(Number(ab.difference_ci95_low), Math.round(d.lower * 1e4) / 1e4, 1e-9) && near(Number(ab.difference_ci95_high), Math.round(d.upper * 1e4) / 1e4, 1e-9));
    {
      // 36.13 N11–N12 (2026-12-05): intervals over seeds, the paired comparison
      const alt = Array.from({ length: 100 }, (_, k) => k % 2);
      const b = bootstrapMean(alt)!;
      const again = bootstrapMean(alt)!;
      const flat = bootstrapMean([3, 3, 3])!;
      check('36.13 N11 stats.bootstrapMean: null below two values, the same numbers on every call, a constant gives [c, c], and 100 values of 0/1 give the normal interval 0.5 ± 0.098 within 0.02', bootstrapMean([]) === null && bootstrapMean([1]) === null && b[0] === again[0] && b[1] === again[1] && flat[0] === 3 && flat[1] === 3 && near(b[0], 0.402, 0.02) && near(b[1], 0.598, 0.02), JSON.stringify(b));
      const sc = (c: string) => [Number(cond[c].score), Number(cond[c].score_ci95_low), Number(cond[c].score_ci95_high)];
      check('36.13 N12 conditions.csv: the score over seeds with its bootstrap interval (C, 10 of 10: 1 [1, 1]; B, 0 of 10: 0 [0, 0]; A between), the number of seeds; comparisons.csv: the paired score difference A − B over the seeds both played, inside its interval', sc('C').every((v) => v === 1) && sc('B').every((v) => v === 0) && sc('A')[1] <= sc('A')[0] && sc('A')[0] <= sc('A')[2] && sc('A')[0] > 0 && sc('A')[0] < 1 && Number(cond.A.seeds) >= 2 && !!ab && Number(ab.score_seeds) >= 2 && Number(ab.score_difference_ci95_low) <= Number(ab.score_difference) && Number(ab.score_difference) <= Number(ab.score_difference_ci95_high) && Number(ab.score_difference) > 0, JSON.stringify({ A: sc('A'), ab }));
    }
  }

  // 36.13 N9: rules vs rules swapped is one battle per pair: counted once in the side balance
  {
    const r = await runner('analyse', [rulesOut]);
    const a = join(rulesOut, 'analysis');
    const pairs = parseCsv(readFileSync(join(a, 'pairs.csv'), 'utf8'))[0];
    const sides = parseCsv(readFileSync(join(a, 'sides.csv'), 'utf8'))[0];
    const cond = parseCsv(readFileSync(join(a, 'conditions.csv'), 'utf8'))[0];
    const report = readFileSync(join(a, 'report.md'), 'utf8');
    check('36.13 N9 the real rules-vs-rules folder: both pairs are the same battle ("Same battle" 2), the side balance counts 2 battles (not 4), the subject wins half by construction', r.code === 0 && pairs.identical === '2' && sides.battles === '2' && Number(sides.west_wins) + Number(sides.east_wins) + Number(sides.draws) === 2 && cond.decided === '4' && cond.win_rate === '0.5' && report.includes('Same battle'), JSON.stringify({ identical: pairs.identical, battles: sides.battles, decided: cond.decided, win: cond.win_rate }));
  }

  // 36.21 (2026-12-19): replays of the matches (the plan's `replays`) and the Agent SDK's version
  {
    let refused = '';
    try {
      checkPlan({ name: 'x', conditions: [{ name: 'r', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }], objectives: ['control'], maps: ['fixed'], timing: 'paused', seeds: [1], replays: 'yes' });
    } catch (err) {
      refused = err instanceof PlanError ? err.message : `not a PlanError: ${err}`;
    }
    const plain = { name: 'x', conditions: [{ name: 'r', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }], objectives: ['control'], maps: ['fixed'], timing: 'paused' as const, seeds: [1] };
    check('36.21 V1 the plan\'s replays: true or false (anything else refused, saying so), false when absent', refused.startsWith('replays:') && checkPlan(plain).replays === false && checkPlan({ ...plain, replays: true }).replays === true, refused);

    // The same rules matches without and with replays: the same battles, a replay per match
    const cond = [{ name: 'rp', subject: { commander: 'rules' }, opponent: { commander: 'rules' } }];
    const off = writePlan('replays-off', { ...BASE, seeds: [7, 8], conditions: cond });
    const on = writePlan('replays-on', { ...BASE, seeds: [7, 8], conditions: cond, replays: true });
    const rOff = await runner('run', [off.file]);
    const rOn = await runner('run', [on.file]);
    const fOff = matchFiles(off.out);
    const fOn = matchFiles(on.out);
    const replayDir = join(on.out, 'replays');
    const replayNames = existsSync(replayDir) ? readdirSync(replayDir).sort() : [];
    const sameBattles = fOn.length === 4 && fOff.length === 4 && fOn.every((f, i) => f.name === fOff[i].name && f.log.experiment.finalStateHash === fOff[i].log.experiment.finalStateHash && f.log.experiment.outcomeHash === fOff[i].log.experiment.outcomeHash && JSON.stringify(stripVolatile(f.log)) === JSON.stringify(stripVolatile(fOff[i].log)));
    check('36.21 V2 rules matches with replays on: the same files (names, final battlefield, outcome hash, everything but the volatile fields) as with replays off', rOff.code === 0 && rOn.code === 0 && sameBattles);
    check('36.21 V3 a replay per match, named as its match file (<key>.<hash>.replay), and none without replays (no replays/ folder)', replayNames.length === 4 && replayNames.every((n, i) => n === fOn[i].name.replace(/\.json$/, '.replay')) && !existsSync(join(off.out, 'replays')) && fOff.every((f) => f.log.experiment.replay === null), replayNames.join(' '));

    // Each replay opens as the app opens a file (decodeReplay's checks of the format, the frames
    // and the units), and shows the match that was played. Its last step cleans the panels' HTML
    // with the browser's DOMParser (tested in headless Chrome by sec-sanitize.sh); this process has
    // none, so a stand-in gives every panel back empty, and the panels are read from the file's
    // own header instead (V5), their class names checked against the cleaner's list.
    const g = globalThis as any;
    g.DOMParser ??= class { parseFromString() { return { body: { childNodes: [] } }; } };
    g.Node ??= { TEXT_NODE: 3, ELEMENT_NODE: 1 };
    g.document ??= { createElement: () => ({ content: { ownerDocument: { createElement: () => ({ appendChild() {}, innerHTML: '' }) } } }) };
    const rawPanels = async (bytes: Buffer): Promise<{ t: number; key: string; html: string }[]> => {
      const raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      const len = new DataView(raw.buffer).getUint32(0, true);
      return JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + len))).panels;
    };
    const allowedBlock = /const ALLOWED_CLASSES = new Set\(\[([\s\S]*?)\]\)/.exec(readFileSync(join(REPO, 'src/replay/Replay.ts'), 'utf8'))?.[1] ?? '';
    const allowed = new Set([...allowedBlock.matchAll(/'([\w-]+)'/g)].map((m) => m[1]));
    const lines: string[] = [];
    let opens = replayNames.length === 4;
    let panelsOk = replayNames.length === 4;
    for (const f of fOn) {
      const bytes = readFileSync(join(replayDir, f.name.replace(/\.json$/, '.replay')));
      try {
        const rp = await decodeReplay(new Blob([bytes]));
        const frames = rp.frames;
        const end = f.log.result?.time ?? NaN;
        const units = (rp.header.units as unknown[]).length;
        // The engine's result as the replay keeps it; the match log words it for people
        const res = rp.header.result as Json;
        const lr = f.log.result as Json;
        const sameResult = !!res && (res.winner === null ? null : res.winner === 0 ? 'west' : 'east') === lr.winner && res.reason === lr.reason && res.time === lr.time && res.survivors === lr.unitsLeftOnWinningSide && JSON.stringify(res.scores) === JSON.stringify(lr.points);
        const ok = sameResult && frames[0].t === 0 && near(frames[frames.length - 1].t, end, 1e-6) && frames.length >= Math.floor(end * 3) && frames.length <= Math.ceil(end * 3) + 2 && rp.header.config.objective === 'control' && rp.header.mapChoice === 'fixed' && units > 80 && f.log.experiment.replay?.bytes === bytes.length && f.log.experiment.replay?.frames === frames.length;
        if (!ok) opens = false;
        const panels = await rawPanels(bytes);
        const banner = panels.filter((x) => x.key === 'banner');
        const armies = panels.filter((x) => x.key === 'armies');
        const classes = new Set(panels.flatMap((x) => [...x.html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/).filter(Boolean))));
        const unknown = [...classes].filter((c) => !allowed.has(c));
        const finalPoints = `side-val west-text">${f.log.result.points.friendly}</span>`;
        if (!(allowed.size > 20 && unknown.length === 0 && banner.length > 100 && armies.length > 10 && armies[0].html.includes('army-who">Rules<') && banner.at(-1)!.html.includes(finalPoints) && panels.at(-1)!.t === end && rp.header.panels.length === panels.length)) panelsOk = false;
        if (unknown.length) lines.push(`classes not allowed: ${unknown.join(' ')}`);
        lines.push(`${f.log.experiment.match.key}: ${frames.length} frames to ${end} s, ${units} units, ${banner.length} banners, ${bytes.length} bytes`);
      } catch (err) {
        opens = false;
        panelsOk = false;
        lines.push(`${f.name}: ${err}`);
      }
    }
    check('36.21 V4 every replay opens with the app\'s decodeReplay: its result is the match\'s, frames 3 a second from 0 to the match\'s end, the units, the map, the size and frames the match file records', opens, lines.join('; '));
    check('36.21 V5 the replays keep the score and armies panels (once a second and at the end: the last banner shows West\'s final points, the armies who commands), every class name in them one the cleaner keeps', panelsOk);

    // A real-time LLM match: its replay is kept as far as the match went (stopped at 5 s)
    const rt = writePlan('replays-realtime', { ...BASE, timing: 'realtime', stopAtSeconds: 5, seeds: [5], swapSides: false, replays: true, conditions: [{ name: 'rt', subject: { commander: 'llm', model: 'local:lat300' }, opponent: { commander: 'rules' } }] });
    const rRt = await runner('run', [rt.file]);
    const [fRt] = matchFiles(rt.out);
    let rtOk = false;
    let rtLine = '';
    try {
      const bytes = readFileSync(join(rt.out, 'replays', fRt.name.replace(/\.json$/, '.replay')));
      const rp = await decodeReplay(new Blob([bytes]));
      const armies = (await rawPanels(bytes)).filter((x) => x.key === 'armies');
      rtOk = rRt.code === 0 && rp.header.result === null && rp.header.config.aiTiming === 'realtime' && near(rp.frames.at(-1)!.t, 5, 0.02) && rp.frames.length >= 15 && rp.frames.length <= 17 && armies.length > 0 && armies[0].html.includes('LLM: lat300 (Local)') && fRt.log.experiment.requests.length > 0;
      rtLine = `${rp.frames.length} frames to ${rp.frames.at(-1)!.t.toFixed(3)} s, result ${rp.header.result}, who: ${/army-who">([^<]*)/.exec(armies[0]?.html ?? '')?.[1]}`;
    } catch (err) {
      rtLine = String(err);
    }
    check('36.21 V6 a real-time LLM match stopped at 5 s: its replay (no result, real-time timing, frames to 5 s, the LLM side named as the menu names it)', rtOk, rtLine);

    // The Agent SDK installed in the repository, in every match file and in the run's line
    const pkg = JSON.parse(readFileSync(join(REPO, 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8'));
    const want = JSON.stringify({ version: pkg.version, claudeCode: pkg.claudeCodeVersion ?? null });
    const sessions = readFileSync(join(on.out, 'sessions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    check('36.21 V7 every match file and the run\'s sessions.jsonl line record the Agent SDK installed in the repository and the Claude Code version it pins', [...fOn, ...fOff, fRt].every((f) => JSON.stringify(f?.log.experiment.agentSdk) === want) && JSON.stringify(sessions.at(-1).agentSdk) === want, want);
  }

  // 36.14 Nothing secret; 36.15 nothing to any host but 127.0.0.1
  {
    const texts: string[] = [...allOutput];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else texts.push(readFileSync(p, 'utf8'));
      }
    };
    walk(join(OUT, 'res'));
    for (const q of fake.requests) texts.push(JSON.stringify(q.headers), q.body);
    const leaked = Object.entries(SECRETS).filter(([, v]) => texts.some((t) => t.includes(v)));
    check('36.14 K1 none of the fake keys in the runner\'s environment appears in any output, file or request', leaked.length === 0 && texts.length > 50, leaked.map(([k]) => k).join(', '));
    const guard = readFileSync(GUARD_LOG, 'utf8').trim();
    check('36.15 H1 no runner process or worker connected to any host but 127.0.0.1 (the guard refused and logged none)', guard === '', guard.slice(0, 200));
    check('36.15 H2 the runner\'s own check: only the AI server\'s origin (another host, port, scheme or "localhost" for 127.0.0.1 refused)', toAiServer('http://127.0.0.1:5173/api/llm', 'http://127.0.0.1:5173') && !toAiServer('http://127.0.0.1:5174/api/llm', 'http://127.0.0.1:5173') && !toAiServer('https://evil.example/api/llm', 'http://127.0.0.1:5173') && !toAiServer('http://localhost:5173/api/llm', 'http://127.0.0.1:5173') && !toAiServer('/api/llm', 'http://127.0.0.1:5173') && !toAiServer('http://127.0.0.1:5173/api/llm', null));
    const refusedCounts = [rulesOut, mixedOut, flakyOut].flatMap((o) => summary(o).map((r) => r.refused_requests));
    check('36.15 H3 every match recorded 0 refused requests', refusedCounts.length > 0 && refusedCounts.every((x) => x === '0'));
  }
  void mixedRun;
  await closeFake();
  say(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
  writeFileSync(join(OUT, 'log.txt'), logLines.join('\n') + '\n');
}

// Rewrites some fields of a plan file, keeping the rest
function writePlanKeep(file: string, fields: Json): void {
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...fields }, null, 2));
}

main().catch((err) => {
  console.log(`FAIL  the suite threw: ${err?.stack ?? err}`);
  console.log('1 FAILED');
  process.exit(1);
});
