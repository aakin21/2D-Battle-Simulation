// The training environment for a trainer in another process (the Python trainer, D66): one JSON
// request per line on stdin, one JSON answer per line on stdout.
//   {"cmd":"spec"}                                   sizes and names
//   {"cmd":"reset","seed":1,"west":"ml","east":"rules"}
//   {"cmd":"step","actions":{"west":[3,0,9]}}        an action per hero, 4 s of battle
//   With "plans": true in spec and reset, a step may carry "plans":{"west":[9,10,10]} (env.ts).
//   {"cmd":"save_replay","path":"…/x.replay"}       the match so far, reset with "record": true
// A reset may name a model file for a side ("east":"trained","modelFiles":{"east":"…/x.model"}):
// that side is then played by the file as the game plays it (the trainer's earlier selves).
// Numbers are rounded to 4 decimals. The engine's own console messages go to stderr.
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync } from 'node:fs';
import { BattleEnv, type ResetOptions, type Side, type StepResult } from './env';
import { ACTION_NAMES, HEROES_PER_SIDE } from '../src/ai/trained/Actions';
import { readModel, type TrainedModel } from '../src/ai/trained/Model';

console.log = console.error.bind(console);
const env = new BattleEnv();

// Model files read so far (a file is written once and never changed)
const modelFiles = new Map<string, TrainedModel>();
function modelOf(path: string): TrainedModel {
  let model = modelFiles.get(path);
  if (!model) {
    const bytes = readFileSync(path);
    model = readModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    modelFiles.set(path, model);
  }
  return model;
}

const round = (rows: number[][]) => rows.map((r) => r.map((v) => Math.round(v * 1e4) / 1e4));
function compact(r: StepResult): StepResult {
  for (const view of Object.values(r.views)) {
    view.obs = round(view.obs);
    if (view.report) view.report = round([view.report])[0];
  }
  return r;
}

async function answer(line: string): Promise<unknown> {
  const req = JSON.parse(line) as { cmd: string } & Record<string, unknown>;
  if (req.cmd === 'spec') {
    // With "plans": true the sizes of a policy that also plans (see ResetOptions.plans)
    const plans = req.plans === true;
    env.reset({
      seed: 1,
      west: 'ml',
      east: 'rules',
      plans,
      map: req.map === 'random' ? 'random' : 'fixed',
    });
    return {
      heroes: HEROES_PER_SIDE,
      actions: plans ? [...ACTION_NAMES, 'follow_plan'] : ACTION_NAMES,
      features: env.featureNames,
      ...(plans ? { plans: ACTION_NAMES, report: env.reportNames } : {}),
    };
  }
  if (req.cmd === 'reset') {
    const options = req as unknown as ResetOptions;
    const files = (req.modelFiles ?? {}) as Partial<Record<Side, string>>;
    const models: Partial<Record<Side, TrainedModel>> = {};
    for (const side of ['west', 'east'] as Side[])
      if (files[side]) models[side] = modelOf(files[side]);
    if (Object.keys(models).length) options.models = models;
    return compact(env.reset(options));
  }
  if (req.cmd === 'step')
    return compact(
      env.step(
        req.actions as Partial<Record<Side, number[]>>,
        (req.plans ?? {}) as Partial<Record<Side, number[]>>
      )
    );
  if (req.cmd === 'save_replay') {
    const bytes = await env.replayBytes();
    writeFileSync(String(req.path), bytes);
    return { saved: String(req.path), bytes: bytes.length };
  }
  throw new Error(`unknown cmd "${req.cmd}"`);
}

// One request at a time, in the order they came
let last: Promise<void> = Promise.resolve();
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  if (!line.trim()) return;
  last = last.then(async () => {
    let out: unknown;
    try {
      out = await answer(line);
    } catch (err) {
      out = { error: err instanceof Error ? err.message : String(err) };
    }
    process.stdout.write(JSON.stringify(out) + '\n');
  });
});
