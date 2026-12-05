// A check of the training environment without any training: matches in which a side's heroes are
// given actions drawn at random (from a generator of the check's own, never Math.random, which is
// the simulation's), against the rule layer; and the same match played twice, which must give the
// same battlefield.  node dist-ml/check.mjs [matches]
import { BattleEnv, type Side, type StepResult } from './env';
import { ACTIONS, ACTION_NAMES, HEROES_PER_SIDE } from '../src/ai/trained/Actions';
import { existsSync, readFileSync } from 'node:fs';
import { choose, readModel, scoresOf, type TrainedModel } from '../src/ai/trained/Model';

function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const outside = new Set<string>();

function play(env: BattleEnv, seed: number, side: Side) {
  const random = generator(seed * 7919 + (side === 'west' ? 1 : 2));
  let r: StepResult = env.reset({
    seed,
    west: side === 'west' ? 'ml' : 'rules',
    east: side === 'east' ? 'ml' : 'rules',
  });
  let total = 0;
  let decisions = 0;
  const range = { min: Infinity, max: -Infinity };
  while (!r.done) {
    const view = r.views[side]!;
    for (const row of view.obs)
      row.forEach((v, k) => {
        if (!Number.isFinite(v)) throw new Error('a value that is not a number');
        range.min = Math.min(range.min, v);
        range.max = Math.max(range.max, v);
        if (Math.abs(v) > 1) outside.add(env.featureNames[k]);
      });
    const actions = view.mask.map((mask) => {
      const allowed = mask.flatMap((m, i) => (m ? [i] : []));
      return allowed[Math.floor(random() * allowed.length)];
    });
    r = env.step({ [side]: actions });
    total += r.rewards[side]!;
    decisions++;
  }
  return { r, total, decisions, range, snapshot: env.snapshot() };
}

const matches = Number(process.argv[2] ?? 6);
const env = new BattleEnv();
const started = performance.now();
const wins = { ml: 0, rules: 0, draw: 0 };
for (let i = 0; i < matches; i++) {
  const seed = 1 + Math.floor(i / 2);
  const side: Side = i % 2 === 0 ? 'west' : 'east';
  const { r, total, decisions, range } = play(env, seed, side);
  const w = r.info.winner;
  wins[w === 'draw' ? 'draw' : w === side ? 'ml' : 'rules']++;
  console.log(
    `seed ${seed}, random actions as ${side}: winner ${w}, points ${r.info.points.west}-${r.info.points.east}, soldiers ${r.info.soldiers.west}-${r.info.soldiers.east}, ${decisions} decisions, reward ${total.toFixed(3)}, values ${range.min.toFixed(2)}..${range.max.toFixed(2)}`
  );
}
const seconds = (performance.now() - started) / 1000;
console.log(
  `${matches} matches in ${seconds.toFixed(1)} s (${(seconds / matches).toFixed(2)} s each); random actions won ${wins.ml}, the rules ${wins.rules}, draws ${wins.draw}`
);
console.log(
  `${env.featureNames.length} values per hero, ${ACTIONS} actions (${ACTION_NAMES.slice(0, 9).join(', ')}, …), ${HEROES_PER_SIDE} heroes`
);
console.log(`values outside -1..1: ${[...outside].join(', ') || 'none'}`);
const a = play(env, 3, 'west').snapshot;
play(env, 5, 'east');
const b = play(env, 3, 'west').snapshot;
const fresh = play(new BattleEnv(), 3, 'west').snapshot;
console.log(
  a === b && a === fresh
    ? 'the same match played three times gave the same battlefield'
    : 'DIFFERENT battlefields for the same match'
);
if (a !== b || a !== fresh) process.exitCode = 1;

// A trained commander must play in the game as it played in training. The same match, twice:
// once through the environment as the trainer drives it (the loop of ml/watch.py, here with the
// model's likeliest choices), once with the game's own commander (TrainedController) attached
// to the engine. Both must leave the same battlefield.
function asTrainer(model: TrainedModel, seed: number, side: Side): string {
  const env = new BattleEnv();
  const objective = model.header.objective;
  const H = HEROES_PER_SIDE;
  let r = env.reset({
    seed,
    west: side === 'west' ? 'ml' : 'rules',
    east: side === 'east' ? 'ml' : 'rules',
    objective,
    map: 'random',
    plans: true,
  });
  while (!r.done) {
    const view = r.views[side]!;
    let plans: number[] | undefined;
    if (view.planDue) {
      const report = view.report!;
      const x = new Float32Array(report.length + H + H * ACTIONS);
      x.set(report);
      plans = [];
      for (let h = 0; h < H; h++) {
        for (let k = 0; k < H; k++) x[report.length + k] = k === h ? 1 : 0;
        const pick = choose(scoresOf(model.planner, x), view.planMask![h], null);
        plans.push(pick);
        if (!view.alive[h]) continue;
        x[report.length + H + h * ACTIONS + pick] = 1;
        const row = view.obs[h];
        for (let k = 0; k < ACTIONS; k++) row[row.length - ACTIONS - 1 + k] = k === pick ? 1 : 0;
        row[row.length - 1] = 0;
        view.mask[h][ACTIONS] = 1;
      }
    }
    const actions = view.obs.map((row, h) =>
      choose(scoresOf(model.tactician, Float32Array.from(row)), view.mask[h], null)
    );
    r = env.step({ [side]: actions }, plans ? { [side]: plans } : {});
  }
  return env.snapshot();
}

function asGame(model: TrainedModel, seed: number, side: Side) {
  const env = new BattleEnv();
  let r = env.reset({
    seed,
    west: side === 'west' ? 'trained' : 'rules',
    east: side === 'east' ? 'trained' : 'rules',
    objective: model.header.objective,
    map: 'random',
    models: { [side]: model },
    likeliest: true,
  });
  while (!r.done) r = env.step({});
  return { snapshot: env.snapshot(), info: r.info };
}

for (const file of ['public/models/control.model', 'public/models/base.model']) {
  if (!existsSync(file)) {
    console.log(`${file}: not there, so not checked (ml/export.py writes it)`);
    continue;
  }
  const bytes = readFileSync(file);
  const model = readModel(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  let same = 0;
  const lines: string[] = [];
  const tries: Array<[number, Side]> = [
    [11, 'west'],
    [11, 'east'],
    [12, 'west'],
  ];
  for (const [seed, side] of tries) {
    const game = asGame(model, seed, side);
    if (asTrainer(model, seed, side) === game.snapshot) same++;
    lines.push(`as ${side}: winner ${game.info.winner}`);
  }
  console.log(
    `${file} (${model.header.objective}, after ${model.header.matches} matches): ` +
      (same === tries.length
        ? `plays in the game as in training, ${tries.length} matches the same (${lines.join('; ')})`
        : `DIFFERENT from training in ${tries.length - same} of ${tries.length} matches`)
  );
  if (same !== tries.length) process.exitCode = 1;
}
