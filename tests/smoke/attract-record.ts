// The title screen's background battle (2026-11-22, CASES 31): one battle of rule heroes on both
// sides, recorded headless with the repository's own ReplayRecorder and encodeReplay, Math.random
// seeded and fixed 1/30 s steps, written into the repository as public/attract/battle.replay. No AI
// of any kind: no controller is attached and no AI module is imported; the West's heroes are made
// rule heroes as the East's are. The page plays the file (src/ui/Attract.ts) and never simulates.
// Build: esbuild attract-record.ts --bundle --platform=node --outfile=out/attract-record.js
//   node out/attract-record.js write    record the chosen battle into the repository's file
//   node out/attract-record.js check    record it again in memory: byte for byte the file? its size,
//                                       length and liveliness (run-all.sh runs this)
//   node out/attract-record.js search   score candidate battles (seeds x settings), best first
// The recording is the same on every run with the same code: the seed, the steps and the header
// (no clock time, no version) are fixed; gzip is Node's zlib (CompressionStream), so a different
// zlib could pack the same bytes differently (check then says so: same content, other bytes).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { StateManager } from '../../src/state/StateManager';
import { SimulationEngine } from '../../src/engine/SimulationEngine';
import { ReplayRecorder } from '../../src/replay/ReplayRecorder';
import { encodeReplay, Replay, POS_SCALE } from '../../src/replay/Replay';
import { decodeGrid } from '../../src/state/MapStore';
import { FIXED_MAP } from '../../src/maps/fixedMap';
import { BATTLE_CONFIG, BehaviorState, Faction, Objective, SimConfig, TerrainDensity } from '../../src/types/types';

const REPO = join(__dirname, '../../..');
export const ATTRACT_FILE = join(REPO, 'public/attract/battle.replay');
const STEP = 1 / 30;
// Under this the file is fine as decoration (gzip: the file as the site serves it)
const MAX_BYTES = 300 * 1024;

interface Candidate {
  seed: number;
  objective: Objective;
  soldiers: number;
  terrain: TerrainDensity;
  map: 'random' | 'fixed';
  seconds: number; // the recording stops here (or at the match's end)
}

// The battle on the title screen, chosen by `search` (see the README and CASES 31.2)
// (2026-11-22: the best of 276 battles recorded for 180 s and cut where they rank best; a long loop
// that stays lively: the armies meet at 25 s, a big clash, then fighting on and off to its end)
export const CHOSEN: Candidate = { seed: 4, objective: 'base', soldiers: 150, terrain: 'dense', map: 'random', seconds: 155 };

function seed(s: number): void {
  Math.random = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
(globalThis as any).requestAnimationFrame = () => 0;
(globalThis as any).cancelAnimationFrame = () => {};
const stub: any = new Proxy({}, { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) });

// The battle, recorded as the app records one (a frame sample after every step)
function record(c: Candidate): Replay {
  seed(c.seed);
  const config: SimConfig = {
    ...BATTLE_CONFIG,
    warriorCount: c.soldiers,
    objective: c.objective,
    terrainDensity: c.terrain,
    friendlyAI: 'none',
    enemyAI: 'none',
    ...(c.map === 'fixed' ? { presetGrid: decodeGrid(FIXED_MAP)! } : {}),
  };
  const sm = new StateManager();
  const engine = new SimulationEngine(sm, stub, stub) as any;
  let result: any = null;
  engine.setOnMatchEnd((r: unknown) => (result = r));
  engine.applyConfig(config);
  engine.restart();
  // Rule heroes on both sides (the West's would be the user's)
  for (const hero of sm.getHeroes()) if (hero.faction === Faction.FRIENDLY) hero.controller = 'rule';
  const bf = sm.getBattlefield();
  const recorder = new ReplayRecorder(config, c.map, bf);
  // Stops at `seconds` or at the match's end (its last frame within a third of a second of it;
  // the recorder's finish() would also keep the page's panels, and there is no page here)
  while (!result && bf.elapsedTime < c.seconds) {
    engine.update(STEP);
    bf.elapsedTime += STEP;
    recorder.sample();
  }
  const replay = recorder.replay();
  // Nothing of the moment it was made: the same file on every run
  replay.header.savedAt = '2026-11-22T00:00:00.000Z';
  replay.header.app = 'attract-record';
  return replay;
}

// --- How lively a battle is, from its frames (3 a second) ---
// Per 5 s window: units fighting (state ATTACK, mean over the window), deaths, units moving (0.15
// tile or more since the frame before, the fewest in the window). A window is lively with 8 or
// more units fighting or 3 or more deaths.
interface Window {
  t: number; // its start (s)
  fighting: number;
  deaths: number;
  moving: number;
  lively: boolean;
}
const WINDOW = 15; // frames: 5 s

function windows(replay: Replay): { contact: number; list: Window[] } {
  const frames = replay.frames;
  const last = new Map<number, [number, number]>();
  const fighting: number[] = [];
  const moving: number[] = [];
  const died: number[] = [];
  let alive = frames[0]?.idx.length ?? 0;
  for (const f of frames) {
    let fight = 0;
    let moved = 0;
    for (let k = 0; k < f.idx.length; k++) {
      if (f.state[k] === BehaviorState.ATTACK) fight++;
      const was = last.get(f.idx[k]);
      if (was && Math.hypot(f.x[k] - was[0], f.y[k] - was[1]) >= 0.15 * POS_SCALE) moved++;
      last.set(f.idx[k], [f.x[k], f.y[k]]);
    }
    fighting.push(fight);
    moving.push(moved);
    died.push(Math.max(0, alive - f.idx.length));
    alive = f.idx.length;
  }
  const contactAt = fighting.findIndex((n) => n >= 8);
  const list: Window[] = [];
  for (let i = 0; i + WINDOW <= frames.length; i += WINDOW) {
    const fight = fighting.slice(i, i + WINDOW).reduce((a, b) => a + b, 0) / WINDOW;
    const deaths = died.slice(i, i + WINDOW).reduce((a, b) => a + b, 0);
    list.push({ t: frames[i].t, fighting: fight, deaths, moving: Math.min(...moving.slice(i + 1, i + WINDOW)), lively: fight >= 8 || deaths >= 3 });
  }
  return { contact: contactAt < 0 ? Infinity : frames[contactAt].t, list };
}

interface Score {
  length: number; // the loop (s)
  contact: number; // the first frame with 8 or more units fighting (s)
  lively: number; // the share of lively windows from contact to the loop's end
  lull: number; // the longest run of windows that are not lively, from contact on (s)
  stillest: number; // the fewest units moving in any window
  fighting: number; // units fighting, mean over the loop
  deaths: number;
}

// The loop cut at `length` seconds
function scoreAt(w: { contact: number; list: Window[] }, length: number): Score {
  const list = w.list.filter((x) => x.t + 5 <= length + 1e-6);
  const after = list.filter((x) => x.t >= w.contact - 5);
  let run = 0;
  let lull = 0;
  for (const x of after) {
    run = x.lively ? 0 : run + 5;
    lull = Math.max(lull, run);
  }
  return {
    length,
    contact: w.contact,
    lively: after.length ? after.filter((x) => x.lively).length / after.length : 0,
    lull,
    stillest: list.length ? Math.min(...list.map((x) => x.moving)) : 0,
    fighting: list.reduce((a, x) => a + x.fighting, 0) / Math.max(1, list.length),
    deaths: list.reduce((a, x) => a + x.deaths, 0),
  };
}

// One number to sort by: lively most of the time after the armies meet, meeting early, no long
// lull, and a longer loop when it is as lively (it repeats less often)
const rank = (s: Score) =>
  s.lively - Math.max(0, s.contact - 25) / 30 - Math.max(0, s.lull - 10) / 30 + s.length / 1800;

// The best loop length for a recording: 90 to 180 s in steps of 5 (it must end before the match)
function bestCut(replay: Replay): Score {
  const w = windows(replay);
  const end = replay.frames[replay.frames.length - 1].t;
  let best: Score | null = null;
  for (let length = 90; length <= Math.min(180, end); length += 5) {
    const s = scoreAt(w, length);
    if (!best || rank(s) > rank(best)) best = s;
  }
  return best ?? scoreAt(w, end);
}

async function bytesOf(replay: Replay): Promise<Buffer> {
  return Buffer.from(await (await encodeReplay(replay)).arrayBuffer());
}

const fmt = (s: Score) =>
  `${s.length} s loop: contact ${s.contact.toFixed(1)} s, lively ${(s.lively * 100).toFixed(0)} % of it after contact, longest lull ${s.lull} s, at least ${s.stillest} units moving in every 5 s, ${s.fighting.toFixed(1)} units fighting on average, ${s.deaths} deaths`;

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'check';
  if (mode === 'series') {
    // One battle's course, per 5 s: node out/attract-record.js series '<candidate JSON>'
    const c: Candidate = { ...CHOSEN, ...JSON.parse(process.argv[3] ?? '{}') };
    const replay = record(c);
    const w = windows(replay);
    for (const x of w.list) console.log(`${String(x.t.toFixed(0)).padStart(4)} s  fighting ${x.fighting.toFixed(1).padStart(5)}  deaths ${String(x.deaths).padStart(3)}  moving ${String(x.moving).padStart(3)}${x.lively ? '  lively' : ''}`);
    console.log(fmt(scoreAt(w, c.seconds)));
    return;
  }
  if (mode === 'search') {
    // Every candidate recorded for 180 s (or to its end), cut where it ranks best
    const rows: { c: Candidate; s: Score; r: number }[] = [];
    const seeds = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    for (const objective of ['control', 'base', 'elimination'] as Objective[])
      for (const soldiers of [90, 120, 150])
        for (const terrain of ['normal', 'dense'] as TerrainDensity[])
          for (const map of ['random', 'fixed'] as const)
            for (const s of seeds(objective === 'elimination' ? 3 : map === 'fixed' ? 4 : 16)) {
              const c: Candidate = { seed: s, objective, soldiers, terrain, map, seconds: 180 };
              const sc = bestCut(record(c));
              rows.push({ c: { ...c, seconds: sc.length }, s: sc, r: rank(sc) });
              console.log(`${JSON.stringify({ ...c, seconds: sc.length })}  rank ${rank(sc).toFixed(3)}  ${fmt(sc)}`);
            }
    rows.sort((a, b) => b.r - a.r);
    console.log(`--- best of ${rows.length} ---`);
    for (const row of rows.slice(0, 15)) {
      const bytes = (await bytesOf(record(row.c))).length;
      console.log(`${JSON.stringify(row.c)}  rank ${row.r.toFixed(3)}  ${(bytes / 1024).toFixed(0)} KB  ${fmt(row.s)}`);
    }
    return;
  }
  const replay = record(CHOSEN);
  const bytes = await bytesOf(replay);
  const raw = gunzipSync(bytes).length;
  const sc = scoreAt(windows(replay), CHOSEN.seconds);
  console.log(`INFO  ${JSON.stringify(CHOSEN)}: ${replay.frames.length} frames, ${replay.header.units.length} units, ${replay.frames[replay.frames.length - 1].t.toFixed(1)} s; ${fmt(sc)}`);
  console.log(`INFO  ${bytes.length} bytes (${(bytes.length / 1024).toFixed(1)} KB, the file is gzip already; gzip -9 of it: ${gzipSync(bytes, { level: 9 }).length} bytes), ${raw} bytes unpacked`);
  if (mode === 'write') {
    mkdirSync(dirname(ATTRACT_FILE), { recursive: true });
    writeFileSync(ATTRACT_FILE, bytes);
    console.log(`written: ${ATTRACT_FILE}`);
    return;
  }
  // check
  let failed = 0;
  const check = (name: string, ok: boolean, extra = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`);
  };
  let file: Buffer | null = null;
  try {
    file = readFileSync(ATTRACT_FILE);
  } catch {
    file = null;
  }
  check('R1 the file is in the repository (public/attract/battle.replay)', !!file);
  const again = await bytesOf(record(CHOSEN));
  check('R2 recorded twice in this process: the same bytes', again.equals(bytes));
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);
  check('R3 the recording regenerates the repository\'s file byte for byte (an earlier process wrote it)', !!file && file.equals(bytes), file ? `file ${file.length} bytes sha256 ${sha(file)}, recorded ${bytes.length} bytes sha256 ${sha(bytes)}${!file.equals(bytes) && gunzipSync(file).equals(gunzipSync(bytes)) ? '; the same content unpacked: another zlib packed it differently' : ''}` : 'missing');
  check(`R4 the file is under ${MAX_BYTES / 1024} KB as served (gzip)`, !!file && file.length < MAX_BYTES, `${file?.length} bytes`);
  // RuleHeroes.ts gives attack, move and attackBase, with no reason (the AI layers' orders carry one)
  const ruleOrders = replay.frames.every((f) => f.heroes.every((h) => !h.command || (['move', 'attack', 'attackBase'].includes(h.command.type) && !('reason' in h.command) && !('via' in h.command))));
  check('R5 rule heroes on both sides, no AI: the header says none for both sides; every hero order in the frames is one the rules give (attack, move, attackBase; no reason, no via)', replay.header.config.friendlyAI === 'none' && replay.header.config.enemyAI === 'none' && ruleOrders && replay.frames.some((f) => f.heroes.some((h) => !!h.command)), JSON.stringify(replay.header.config));
  check('R6 lively (as chosen): the armies meet within 30 s, at least 70 % of the 5 s windows after that lively, no lull over 15 s, units moving in every 5 s', sc.contact <= 30 && sc.lively >= 0.7 && sc.lull <= 15 && sc.stillest >= 10, fmt(sc));
  check('R7 the recording has no side panels (no page) and no clock time', replay.header.panels.length === 0 && replay.header.savedAt === '2026-11-22T00:00:00.000Z');
  console.log(failed === 0 ? 'ALL PASS' : `FAILED (${failed} failed)`);
  process.exitCode = failed === 0 ? 0 : 1;
}

void main();
