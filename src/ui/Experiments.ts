import { CONTROL_TIME_LIMIT } from '../engine/Rules';
import { BATTLE_CONFIG } from '../types/types';

// The Experiments screen: what the thesis measured with the headless experiment runner
// (experiments/README.md), which experiments are done, running or planned, and their results.
// The numbers are copied by hand from the runner's analysis (`npm run experiment:analyse`,
// conditions.csv); nothing is fetched and nothing is computed here. A new result is a change of
// EXPERIMENTS below.

type Status = 'done' | 'running' | 'planned';

// One condition's result: the first-named commander's wins, losses and draws, and its mean lead in
// points with the 95% interval over the seeds (null while the experiment is not complete)
interface Row {
  subject: string;
  opponent: string;
  won: number;
  lost: number;
  drawn: number;
  planned: number;
  // The first side's points minus the second's, averaged over the maps, and the 95% interval's
  // ends (null until the experiment is complete)
  margin: [number, number, number] | null;
}

interface Experiment {
  title: string;
  status: Status;
  progress: string; // next to the status: how far it is
  question: string;
  setup: string;
  rows: Row[];
  findings: string[];
}

const STATUS_LABEL: Record<Status, string> = {
  done: 'Done',
  running: 'In progress',
  planned: 'Planned',
};

const EXPERIMENTS: Experiment[] = [
  {
    title: 'Experiment 1: the decision layers',
    status: 'done',
    progress: '192 of 192 matches',
    question:
      'Does an LLM command the heroes better than the built-in rules, and what does a fast decision model for each hero (Jev or Snap) add to it?',
    setup:
      'One LLM (Claude Sonnet) alone, with Jev and with Snap: each against the rules and against each other, and Sonnet against itself as the measure of noise. 12 maps, each played from both sides: 24 matches per pairing.',
    rows: [
      row('Sonnet', 'Rules', 22, 2, 0, 24, [332, 220, 454]),
      row('Sonnet + Jev', 'Rules', 21, 3, 0, 24, [417, 310, 517]),
      row('Sonnet + Snap', 'Rules', 21, 3, 0, 24, [389, 284, 469]),
      row('Sonnet + Jev', 'Sonnet', 9, 14, 1, 24, [2, -53, 56]),
      row('Sonnet + Snap', 'Sonnet', 15, 9, 0, 24, [64, -24, 139]),
      row('Sonnet + Jev', 'Sonnet + Snap', 14, 10, 0, 24, [34, -52, 134]),
      row('Sonnet', 'Sonnet (the same model)', 8, 16, 0, 24, [-81, -159, -8]),
    ],
    findings: [
      'The LLM beats the rules clearly: 21 or 22 of 24 matches in every form, also on the maps where the rules on its side lose to the rules on the other.',
      'What the decision models add could not be measured: against the same opponent the three forms are within each other’s intervals.',
      'Sonnet against itself ended 8 to 16. A difference of that size between two pairings is therefore noise at 24 matches.',
      'Checked on twelve more maps: Sonnet against itself ended 9 to 15 there, with an average of −21 points [−78, 34], and on a third twelve 13 to 11, with +11 points [−62, 79]. Over all 72 matches that is 30 to 42 with an average of −31 points [−73, 9]: no side of a model against itself is ahead. Of the 36 pairs of matches on one map, 20 went to the same seat both times and 16 did not, close to what chance alone gives.',
      'No request failed in 192 matches. The LLM answered in about 3.3 s, Jev in 0.26 s, Snap in 0.38 s (median).',
    ],
  },
  {
    title: 'Experiment 2: the LLM models',
    status: 'done',
    progress: '264 matches',
    question: 'Does a larger or more capable LLM command better than a smaller one?',
    setup:
      'Claude Haiku, Sonnet, Opus and Fable without a decision model: Haiku, Opus and Fable against the rules (Sonnet’s matches are Experiment 1’s), and the four against each other. The same 12 maps, both sides. Fable’s 96 matches were played after the other 120, with the same game and settings. The two pairings that showed no leader, Haiku against Sonnet and Fable against Opus, were then played on 12 more maps: their rows count 48 matches on 24 maps.',
    rows: [
      row('Haiku', 'Rules', 22, 2, 0, 24, [439, 302, 563]),
      row('Opus', 'Rules', 24, 0, 0, 24, [702, 651, 744]),
      row('Haiku', 'Sonnet', 30, 18, 0, 48, [75, 32, 120]),
      row('Sonnet', 'Opus', 3, 21, 0, 24, [-237, -306, -161]),
      row('Haiku', 'Opus', 5, 19, 0, 24, [-144, -249, -36]),
      row('Fable', 'Rules', 23, 1, 0, 24, [639, 548, 715]),
      row('Fable', 'Haiku', 22, 2, 0, 24, [253, 178, 337]),
      row('Fable', 'Sonnet', 23, 1, 0, 24, [235, 162, 304]),
      row('Fable', 'Opus', 22, 26, 0, 48, [6, -56, 66]),
    ],
    findings: [
      'Opus and Fable are the strongest: Opus won all 24 matches against the rules and Fable 23, by about one and a half times the points of Haiku and Sonnet, and each won 19 to 23 of 24 against Sonnet and Haiku.',
      'Opus and Fable cannot be told apart: 11 to 13 on the first 12 maps and 11 to 13 again on the second, 22 to 26 over 48 matches with an average of +6 points for Fable and an interval that includes 0. On 16 of the 24 maps the same seat won both matches; Fable won both on 3 and lost both on 5. The step from Sonnet to Opus shows in the results; the step from Opus to Fable, the most capable model, does not.',
      'Haiku is not behind Sonnet, and over 48 matches it is ahead: 13 to 11 on the first 12 maps, 17 to 7 on the second, 30 to 18 in all with an average lead of 75 points. Both win 22 of 24 against the rules. The smaller model is not the weaker commander here.',
      'Four requests got no answer in time, all in Fable against Opus on the second 12 maps, and were asked again at the next report; no other request failed in 264 matches.',
    ],
  },
  {
    title: 'Experiment 3: the other objectives',
    status: 'done',
    progress: '96 of 96 matches',
    question: 'Does the LLM’s lead over the rules hold when the objective changes?',
    setup:
      'Sonnet against the rules in Base (destroy the enemy base) and Elimination (destroy the enemy army; when time runs out, the side with more HP left wins), on the same 12 maps from both sides, and the rules against themselves on each map as its baseline.',
    rows: [
      row('Sonnet in Base', 'Rules', 22, 2, 0, 24, null),
      row('Sonnet in Elimination', 'Rules', 17, 7, 0, 24, null),
    ],
    findings: [
      'In Base the lead holds as in Control: Sonnet won 22 of 24, on 10 of the 12 maps from both sides, and its 2 losses came on sides where the rules lost too. Its matches ended after 162 s on average, the rules’ against themselves after 255 s.',
      'In Elimination the lead is smaller: 17 of 24. Nearly every match ran to the 500 s limit and went to the side with more HP left (2 ended by elimination), and on 5 maps each side won once. Over the maps Sonnet won a share of 0.71 [0.50, 0.88]: the interval reaches an even result.',
      'No request failed in 96 matches. Sonnet answered in about 3.3 s (median).',
    ],
  },
  {
    title: 'Experiment 4: real-time decisions',
    status: 'done',
    progress: '72 of 72 matches',
    question: 'What does the LLM’s answer time cost when the battle does not wait for it?',
    setup:
      'Sonnet and Haiku against the rules and Haiku against Opus with the battle running while the LLM thinks: its orders arrive seconds late, and a report that comes due while the LLM is still answering is skipped. The same 12 maps, both sides. Compared with the paused matches of Experiments 1 and 2, in which the battle waits for every answer.',
    rows: [
      row('Sonnet', 'Rules', 22, 2, 0, 24, [405, 296, 508]),
      row('Haiku', 'Rules', 19, 5, 0, 24, [336, 235, 430]),
      row('Haiku', 'Opus', 4, 20, 0, 24, [-174, -252, -106]),
    ],
    findings: [
      'The answer time cost nothing that 24 matches can show. Sonnet won 22 of 24 against the rules, as in the paused matches; Haiku won 19 (paused: 22) and lost 20 of 24 to Opus (paused: 19).',
      'An order reached the battle about 3 s after its report with Sonnet, 7 s with Opus and 8 s with Haiku on average; the longest wait was 35 s. A report is due every 15 s, so an answer nearly always came before the next one: of the 32 reports of a match Sonnet missed none, Opus 1 and Haiku 3 to 4.',
      'No request failed in 72 matches, and no match fell more than 0.12 s behind real time.',
    ],
  },
  {
    title: 'Experiment 5: LLMs of other providers',
    status: 'done',
    progress: '108 of 108 matches',
    question: 'How do the models of other companies command against Claude’s?',
    setup:
      'Google’s four Gemini models (Carbon, Neon, Helium, Hydrogen) each against the Claude model of the same place in its line-up (Fable, Opus, Sonnet, Haiku), and OpenAI’s GPT-6 Luna, the smallest GPT-6 model, against Haiku, Sonnet, Opus and Fable and against Gemini Hydrogen. No pairing plays the rules. Six maps, both sides: 12 matches per pairing. Five maps are random: two of the 12 maps of the other experiments and three chosen because both armies have nearly the same way to both points. The sixth was drawn for this experiment, its eastern half the western half turned around. Gemini and GPT ran through their makers’ command-line programs on an account’s sign-in, one conversation per side and match, as Claude does: Gemini at its low reasoning level, GPT and Claude as those programs set them.',
    rows: [
      row('Gemini Carbon', 'Fable', 10, 2, 0, 12, null),
      row('Gemini Neon', 'Opus', 8, 4, 0, 12, null),
      row('Gemini Helium', 'Sonnet', 9, 3, 0, 12, null),
      row('Gemini Hydrogen', 'Haiku', 9, 3, 0, 12, null),
      row('GPT-6 Luna', 'Haiku', 5, 7, 0, 12, null),
      row('GPT-6 Luna', 'Sonnet', 6, 6, 0, 12, null),
      row('GPT-6 Luna', 'Opus', 2, 10, 0, 12, null),
      row('GPT-6 Luna', 'Fable', 1, 11, 0, 12, null),
      row('GPT-6 Luna', 'Gemini Hydrogen', 2, 10, 0, 12, null),
    ],
    findings: [
      'Gemini led Claude in every pairing and won 36 of the 48 matches, by 188 points on average. On 13 of the 24 map and pairing combinations the Gemini model won from both sides, on 1 the Claude model did.',
      'GPT-6 Luna was close to Haiku (5 to 7) and level with Sonnet (6 to 6), and lost clearly to the two largest models: 2 to 10 against Opus and 1 to 11 against Fable. Gemini Hydrogen beat it 10 to 2. Among the smallest models the order was Hydrogen, Haiku, Luna.',
      '12 matches per pairing show large differences only (Sonnet against itself gave 8 to 16 at 24 matches): the totals over 48 matches carry the result, a single row of 8 to 4 or 5 to 7 does not.',
      'The models are compared as they could be reached, not at equal settings: Gemini at its low reasoning level, and of OpenAI’s models only the smallest.',
      'Three requests in 108 matches got no answer in time (one each of Carbon, Luna and Fable) and were asked again at the next report. Median answer: Carbon 10.6 s, Neon 10.0 s, Helium 5.5 s, Hydrogen 5.2 s, Luna 7.1 s; the battle waited for every answer.',
    ],
  },
];

// Under a table with the point difference: what the two last columns are
const MARGIN_NOTE =
  'Average point difference: side A’s points at the end of a match minus side B’s, averaged over the maps played (12, or 24 where a row counts 48 matches). A positive number means A led. The 95% interval is the range that average is expected to fall in on other maps; a range that includes 0 means no side is shown to be ahead.';

const LIMITS: string[] = [
  '24 matches per pairing show large differences only. An LLM against itself gave 8 to 16 on 12 maps, and 30 to 42 over 72 matches on 36.',
  'The decision models were measured in Experiment 1 only: with them a match sends about a million tokens per side to a paid service, so the later experiments run without them.',
  'The models of other companies with 12 matches per pairing and at the settings they could be reached with, real time with three pairings only, and the other objectives with Sonnet only.',
  'A match with an LLM cannot be replayed exactly: the same request can get a different answer.',
];

function row(
  subject: string,
  opponent: string,
  won: number,
  lost: number,
  drawn: number,
  planned: number,
  margin: [number, number, number] | null
): Row {
  return { subject, opponent, won, lost, drawn, planned, margin };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = ''
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

function list(items: string[]): HTMLUListElement {
  const ul = el('ul', 'exp-list');
  for (const item of items) ul.appendChild(el('li', '', item));
  return ul;
}

// A whole number with its sign, the minus as a real minus sign
function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}

// A whole number, the minus as a real minus sign
function plain(n: number): string {
  return n < 0 ? `−${-n}` : String(n);
}

// The results of an experiment: a row per pairing as a scoreline, side A's wins, the share of the
// matches each side won as a bar, side B's wins
function table(exp: Experiment): HTMLTableElement {
  const t = el('table', 'exp-table');
  const withMargin = exp.rows.some((r) => r.margin !== null);
  const thead = el('thead');
  const head = el('tr');
  thead.appendChild(head);
  t.appendChild(thead);
  const heads: [string, string][] = [
    ['Side A', 'exp-a'],
    ['A won', 'exp-num'],
    ['', ''],
    ['B won', 'exp-num exp-b-wins'],
    ['Side B', ''],
    ['Draws', 'exp-num'],
    ['Matches', 'exp-num'],
  ];
  if (withMargin) heads.push(['Average points, A − B', 'exp-num'], ['95% interval', 'exp-num']);
  for (const [h, cls] of heads) head.appendChild(el('th', cls, h));
  const body = el('tbody');
  t.appendChild(body);
  for (const r of exp.rows) {
    const played = r.won + r.lost + r.drawn;
    const tr = el('tr');
    body.appendChild(tr);
    tr.appendChild(el('td', 'exp-name exp-a', r.subject));
    tr.appendChild(
      el('td', `exp-num exp-wins-a${r.won > r.lost ? ' exp-ahead' : ''}`, String(r.won))
    );
    const share = played > 0 ? Math.round((100 * r.won) / played) : 0;
    const bar = el('progress', 'exp-bar');
    bar.max = 100;
    bar.value = share;
    bar.setAttribute(
      'aria-label',
      `${r.subject} won ${r.won}, ${r.opponent} won ${r.lost} of ${played} matches`
    );
    const barCell = el('td', 'exp-bar-cell');
    barCell.appendChild(bar);
    tr.appendChild(barCell);
    tr.appendChild(
      el('td', `exp-num exp-wins-b exp-b-wins${r.lost > r.won ? ' exp-ahead' : ''}`, String(r.lost))
    );
    tr.appendChild(el('td', 'exp-name', r.opponent));
    tr.appendChild(el('td', 'exp-num exp-draws', String(r.drawn)));
    tr.appendChild(
      el(
        'td',
        'exp-num exp-matches',
        played === r.planned ? `${played}` : `${played} of ${r.planned}`
      )
    );
    if (withMargin) {
      tr.appendChild(el('td', 'exp-num', r.margin ? signed(r.margin[0]) : '–'));
      tr.appendChild(
        el('td', 'exp-num', r.margin ? `[${plain(r.margin[1])}, ${plain(r.margin[2])}]` : '–')
      );
    }
  }
  return t;
}

function card(exp: Experiment): HTMLElement {
  const c = el('section', 'exp-card panel');
  c.dataset.status = exp.status;
  const head = el('header', 'exp-card-head');
  head.appendChild(el('h2', 'card-title', exp.title));
  const status = el('span', 'exp-status');
  status.appendChild(el('span', 'exp-status-label', STATUS_LABEL[exp.status]));
  status.appendChild(el('span', 'exp-status-progress', exp.progress));
  head.appendChild(status);
  c.appendChild(head);
  c.appendChild(el('p', 'exp-question', exp.question));
  c.appendChild(el('p', 'exp-setup', exp.setup));
  if (exp.rows.length > 0) {
    const wrap = el('div', 'exp-table-wrap');
    wrap.appendChild(table(exp));
    c.appendChild(wrap);
    if (exp.rows.some((r) => r.margin !== null)) c.appendChild(el('p', 'exp-note', MARGIN_NOTE));
  }
  if (exp.findings.length > 0) c.appendChild(list(exp.findings));
  return c;
}

function method(): HTMLElement {
  const c = el('section', 'exp-card panel');
  c.appendChild(el('h2', 'card-title', 'How a match is measured'));
  c.appendChild(
    list([
      `Every match is played without a screen by the game’s own engine: ${BATTLE_CONFIG.warriorCount} soldiers and ${BATTLE_CONFIG.heroesPerSide} heroes per side, the Control objective (hold the points A and B, ${CONTROL_TIME_LIMIT / 60} minutes).`,
      'The maps are random and chosen before any AI match: the rules played themselves on 200 maps, and 12 were taken from the balanced, the medium and the lopsided ones.',
      'Each pairing plays every map twice, once from each side, so a map that favours a side favours both commanders once.',
      'The battle waits while an AI answers (paused timing), so a slow answer costs nothing. Experiment 4 is the exception: there the battle runs on.',
      'Every match keeps a log: the settings, the code version, both armies per second, every AI request and its answer.',
    ])
  );
  return c;
}

function limits(): HTMLElement {
  const c = el('section', 'exp-card panel');
  c.appendChild(el('h2', 'card-title', 'What these numbers cannot say'));
  c.appendChild(list(LIMITS));
  return c;
}

// Fills the Experiments screen (`#experiments-body`) once, at page load
export function buildExperiments(): void {
  const body = document.getElementById('experiments-body');
  if (!body) return;
  for (const part of [method(), ...EXPERIMENTS.map(card), limits()]) body.appendChild(part);
}
