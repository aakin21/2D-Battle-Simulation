// A trained commander as the game reads it (D66): the file ml/export.py writes from a copy of
// the trainer's policy. Two small networks: the planner (after every report, a plan per hero)
// and the tactician (every 4 s, an order per hero or "follow the plan").
//
// The file: the header's length (4 bytes, little-endian), the header (JSON), then every layer's
// weights (row after row) and biases as 32-bit floats, the tactician's layers first.

interface Layer {
  in: number;
  out: number;
  weights: Float32Array; // out rows of `in` values
  biases: Float32Array;
}

export type Net = Layer[];

interface ModelHeader {
  format: 'battle-commander';
  version: number;
  objective: 'control' | 'base' | 'elimination';
  map: string; // the maps it was trained on: "random" or "fixed"
  run: string;
  update: number;
  matches: number; // matches played in training when the copy was kept
  heroes: number;
  features: number; // what the tactician is given per hero, the plan's part included
  report: number; // the values of a whole-map report
  actions: number; // the orders, and "follow the plan" last
  plans: number;
}

export interface TrainedModel {
  header: ModelHeader;
  tactician: Net;
  planner: Net;
}

const MAX_HEADER = 64 * 1024;
const CHECK_TOLERANCE = 1e-3;

// The fixed input a network's `check` answer was computed for (ml/export.py: check_input)
function checkInput(size: number): Float32Array {
  const x = new Float32Array(size);
  for (let i = 0; i < size; i++) x[i] = Math.sin(i + 1);
  return x;
}

// A network's scores for an input: tanh between the layers, none after the last
export function scoresOf(net: Net, input: Float32Array): Float32Array {
  let x = input;
  net.forEach((layer, k) => {
    const y = new Float32Array(layer.out);
    const w = layer.weights;
    for (let o = 0, at = 0; o < layer.out; o++) {
      let sum = layer.biases[o];
      for (let i = 0; i < layer.in; i++) sum += w[at++] * x[i];
      y[o] = k < net.length - 1 ? Math.tanh(sum) : sum;
    }
    x = y;
  });
  return x;
}

// One of the allowed choices (mask 1): by its likelihood (the softmax of the scores, as the
// policy chose in training) with `random` a number from 0 to 1, or the likeliest when null
export function choose(
  scores: Float32Array,
  mask: readonly number[],
  random: number | null
): number {
  let best = -1;
  for (let i = 0; i < scores.length; i++)
    if (mask[i] > 0 && (best < 0 || scores[i] > scores[best])) best = i;
  if (best < 0) return 0;
  if (random === null) return best;
  let total = 0;
  const p = new Array<number>(scores.length).fill(0);
  for (let i = 0; i < scores.length; i++)
    if (mask[i] > 0) total += p[i] = Math.exp(scores[i] - scores[best]);
  let left = random * total;
  for (let i = 0; i < p.length; i++) {
    if (!(mask[i] > 0)) continue;
    left -= p[i];
    if (left < 0) return i;
  }
  return best;
}

// Reads a model file, or throws saying what is wrong with it. A file whose networks do not give
// the trainer's answers to the check input is refused: it would play, but not as it was trained.
export function readModel(bytes: ArrayBuffer): TrainedModel {
  const view = new DataView(bytes);
  if (bytes.byteLength < 4) throw new Error('not a commander file: too short');
  const length = view.getUint32(0, true);
  if (length === 0 || length > MAX_HEADER || 4 + length > bytes.byteLength)
    throw new Error('not a commander file: no header');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)));
  } catch {
    throw new Error('not a commander file: the header cannot be read');
  }
  const h = raw as ModelHeader & {
    nets?: Record<string, Array<{ in: number; out: number }>>;
    check?: Record<string, number[]>;
  };
  if (h?.format !== 'battle-commander' || h.version !== 1)
    throw new Error('not a commander file of this version');
  const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
  if (![h.heroes, h.features, h.report, h.actions, h.plans].every(whole))
    throw new Error('the commander file has no sizes');

  let at = 4 + length;
  const read = (count: number): Float32Array => {
    if (at + count * 4 > bytes.byteLength) throw new Error('the commander file is cut short');
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++, at += 4) out[i] = view.getFloat32(at, true);
    return out;
  };
  const net = (name: string, inputs: number, outputs: number): Net => {
    const shape = h.nets?.[name];
    if (!Array.isArray(shape) || shape.length === 0 || shape.length > 8)
      throw new Error(`the commander file has no ${name}`);
    const layers = shape.map((s, k) => {
      const from = k === 0 ? inputs : shape[k - 1].out;
      if (!whole(s?.in) || !whole(s?.out) || s.in !== from || s.in * s.out > 4_000_000)
        throw new Error(`the commander file's ${name} has a layer of the wrong size`);
      return { in: s.in, out: s.out, weights: read(s.in * s.out), biases: read(s.out) };
    });
    if (layers[layers.length - 1].out !== outputs)
      throw new Error(`the commander file's ${name} gives the wrong number of choices`);
    const expected = h.check?.[name];
    const got = scoresOf(layers, checkInput(inputs));
    if (
      !Array.isArray(expected) ||
      expected.length !== got.length ||
      expected.some((e, i) => !(Math.abs(e - got[i]) <= CHECK_TOLERANCE))
    )
      throw new Error(`the commander file's ${name} does not compute what the trainer computed`);
    return layers;
  };
  const tactician = net('tactician', h.features, h.actions);
  const planner = net('planner', h.report + h.heroes + h.heroes * h.plans, h.plans);
  if (at !== bytes.byteLength) throw new Error('the commander file is longer than its networks');
  return {
    header: {
      format: h.format,
      version: h.version,
      objective: h.objective,
      map: String(h.map),
      run: String(h.run),
      update: Number(h.update),
      matches: Number(h.matches),
      heroes: h.heroes,
      features: h.features,
      report: h.report,
      actions: h.actions,
      plans: h.plans,
    },
    tactician,
    planner,
  };
}
