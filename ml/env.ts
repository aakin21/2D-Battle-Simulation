// The battle as a training environment (D66): the real engine (SimulationEngine.step, the fixed
// 1/60 s step, D65) on the fixed map with the control objective, set up as experiments/match.ts
// sets a match up. A side is commanded by a policy ("ml": the caller gives each of its heroes an
// action every 4 s) or by the rule layer ("rules"). Orders go through engine.issueCommand (D20);
// courage and the reflexes stay the engine's (D14, D18).
import '../experiments/node';
import { StateManager } from '../src/state/StateManager';
import { SimulationEngine, type AIController } from '../src/engine/SimulationEngine';
import { decodeGrid } from '../src/state/MapStore';
import { FIXED_MAP } from '../src/maps/fixedMap';
import { STEPS_PER_SECOND } from '../src/engine/Rules';
import { wholePoints } from '../src/engine/Objectives';
import { isStray } from '../src/engine/Strays';
import {
  BATTLE_CONFIG,
  Faction,
  UnitType,
  type IHero,
  type Objective,
  type SimConfig,
} from '../src/types/types';
import type { Renderer } from '../src/rendering/Renderer';
import type { MinimapRenderer } from '../src/rendering/MinimapRenderer';
import {
  actionMask,
  ACTION_NAMES,
  ACTIONS,
  commandOf,
  HEROES_PER_SIDE,
  MOVE_POINT,
} from '../src/ai/trained/Actions';
import { Observer } from '../src/ai/trained/Observe';
import {
  DECISION_SECONDS,
  FOLLOW_PLAN,
  PLAN_AGE_SECONDS,
  REPORT_SECONDS,
  TrainedController,
} from '../src/ai/trained/TrainedController';
import type { TrainedModel } from '../src/ai/trained/Model';
import { ReplayRecorder } from '../src/replay/ReplayRecorder';
import { encodeReplay, PANEL_SELECTORS } from '../src/replay/Replay';
import { armiesHtml, armyStart, bannerHtml, type ArmyStart } from '../src/replay/Panels';

export type Side = 'west' | 'east';
// 'ml': a policy outside gives the orders (step); 'trained': a model file plays by itself, as in
// the game (TrainedController); 'rules': the rule layer
export type Commander = 'ml' | 'rules' | 'trained';
export const SIDES: readonly Side[] = ['west', 'east'];

const DECISION_STEPS = DECISION_SECONDS * STEPS_PER_SECOND;
const REPORT_STEPS = REPORT_SECONDS * STEPS_PER_SECOND;
const PANEL_STEPS = STEPS_PER_SECOND; // a recorded match's panels: once a second

// The reward of one decision, for the side. The goal is the result at the end (the rules count
// nothing else, D56). The change of the side's standing since the last decision (`standing`:
// in control mode the points' difference) is a helper that says early which way the match is
// going; the trainer fades it out (`shaping`, 1 to 0). In control mode killing soldiers earns
// nothing.
const POINTS_WEIGHT = 1 / 240; // both points held alone for the whole match: 4
const RESULT_REWARD = 1;
// A second helper, off unless a reset asks for it (`gather`, its weight): the change of the share
// of the side's soldiers that have no hero of their side in sight (strays, D35). Collecting
// soldiers earns at once what it otherwise earns only fights later; leaving them behind costs
// the same. With weight 0.5, collecting a whole army that starts scattered (D36) is worth 0.5.
// It fades with `shaping` as the other helper does. Each side has its own: it is not a
// difference of the sides.

export interface ResetOptions {
  seed: number;
  west: Commander;
  east: Commander;
  soldiers?: number;
  objective?: Objective; // default 'control'
  // 'fixed' (default): the fixed map of D5, which favours East (P11). 'random': a new map from
  // each match's seed, on which the sides are even; the policy is then given the sectors' ground
  map?: 'fixed' | 'random';
  shaping?: number; // weight of the points helper in the reward (default 1)
  gather?: number; // weight of the helper for collecting stray soldiers (default 0: none)
  // The policy also makes a plan for each of its heroes after every report (15 s), as the LLM
  // does, and each hero's order is chosen knowing its plan, as the tactical layer knows the
  // LLM's order: an extra action "follow the plan", and the plan among the hero's values
  plans?: boolean;
  record?: boolean; // keep the match as a replay the app can play (saveReplay)
  // For a 'trained' side: its model, whether it always takes its likeliest choice (default: by
  // likelihood, as in training), and the seed of its own random numbers
  models?: Partial<Record<Side, TrainedModel>>;
  likeliest?: boolean;
  modelSeed?: number;
}

// What a side's policy is given: per hero its values, the actions it can take, whether it lives
export interface SideView {
  obs: number[][];
  mask: number[][];
  alive: number[];
  // With plans: a report has come since the side's last plans, so new ones are asked for with
  // the next step; the report they are made from; the plans each hero can be given
  planDue?: boolean;
  report?: number[];
  planMask?: number[][];
}

export interface StepResult {
  views: Partial<Record<Side, SideView>>;
  rewards: Partial<Record<Side, number>>;
  done: boolean;
  info: {
    time: number;
    winner: Side | 'draw' | null;
    points: Record<Side, number>;
    // How far ahead each side is by the objective's own measure (see `standing`)
    margin: Record<Side, number>;
    soldiers: Record<Side, number>;
  };
}

// The smoke tests' generator (tests/smoke/same.ts): the simulation's Math.random, from the seed
function seedRandom(seed: number): void {
  let s = seed;
  Math.random = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const drawNothing = new Proxy(
  {},
  { get: (_t, k) => (k === 'getCamera' ? () => ({ x: 0, y: 0, zoom: 5 }) : () => undefined) }
);

// The engine's loop asks for frames; an environment steps the engine itself and draws none
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => undefined;

// The recorder reads the page's panels, and there is no page here: the panels are written
// into `page` (drawPanels)
const g = globalThis as unknown as { document?: unknown; __APP_VERSION__?: string };
const page: Record<string, string> = {}; // a selector's HTML, for the panels a replay keeps
g.document ??= {
  querySelector: (selector: string) => (selector in page ? { innerHTML: page[selector] } : null),
  // The AI columns of the page: hidden, as no AI layer's panel is recorded
  getElementById: () => ({ hidden: true, classList: { contains: () => false } }),
};
g.__APP_VERSION__ ??= 'ml';

const factionOf = (side: Side) => (side === 'west' ? Faction.FRIENDLY : Faction.ENEMY);

export class BattleEnv {
  private sm!: StateManager;
  private engine!: SimulationEngine;
  private commanders: Record<Side, Commander> = { west: 'rules', east: 'rules' };
  private observers: Partial<Record<Side, Observer>> = {};
  private steps = 0;
  private before = 0; // `standing` at the last decision
  private start = { west: 1, east: 1 }; // each army's HP at the start
  private shaping = 1;
  private gather = 0;
  private strayShare = { west: 0, east: 0 }; // at the last decision
  private soldiersAtStart = { west: 1, east: 1 };
  private recorder: ReplayRecorder | null = null;
  private armyStart: ArmyStart = { soldiers: [0, 0], hp: [0, 0] };
  private planMode = false;
  // Per side and hero: the plan (an action's number, 0: none yet) and when it was given
  private plans: Record<Side, number[]> = { west: [], east: [] };
  private planAt: Record<Side, number[]> = { west: [], east: [] };
  private planDue: Record<Side, boolean> = { west: false, east: false };
  reportNames: string[] = [];
  featureNames: string[] = [];

  reset(options: ResetOptions): StepResult {
    seedRandom(options.seed);
    const grid = decodeGrid(FIXED_MAP);
    if (!grid) throw new Error('the fixed map cannot be read');
    this.commanders = { west: options.west, east: options.east };
    // A side with a policy is an AI side to the engine (its heroes take orders from outside and
    // the rule layer leaves them alone); no AI layer is attached, the caller gives the orders
    const config: SimConfig = {
      ...BATTLE_CONFIG,
      warriorCount: options.soldiers ?? 150,
      objective: options.objective ?? 'control',
      ...(options.map === 'random' ? {} : { presetGrid: grid }),
      friendlyAI: options.west === 'rules' ? 'none' : 'llm',
      enemyAI: options.east === 'rules' ? 'none' : 'llm',
      aiTiming: 'paused',
      recordReplay: options.record === true,
    };
    this.sm = new StateManager();
    this.engine = new SimulationEngine(
      this.sm,
      drawNothing as unknown as Renderer,
      drawNothing as unknown as MinimapRenderer
    );
    this.engine.applyConfig(config);
    this.engine.restart();
    // The browser offers Rules only for East: a West commanded by the rules gets its heroes
    // given to the rule layer before the first step (experiments/match.ts)
    if (options.west === 'rules')
      for (const hero of this.sm.getHeroes())
        if (hero.faction === Faction.FRIENDLY) hero.controller = 'rule';
    const controllers: AIController[] = [];
    for (const side of SIDES) {
      if (options[side] !== 'trained') continue;
      const model = options.models?.[side];
      if (!model) throw new Error(`${side}: a trained side needs its model`);
      controllers.push(
        new TrainedController(this.engine, this.sm, factionOf(side), {
          model,
          likeliest: options.likeliest,
          seed: (options.modelSeed ?? options.seed) + (side === 'west' ? 0 : 1),
        })
      );
    }
    this.engine.setControllers(controllers);

    this.recorder = options.record
      ? new ReplayRecorder(config, options.map ?? 'fixed', this.sm.getBattlefield())
      : null;
    this.armyStart = armyStart(this.sm.getBattlefield());
    this.recorder?.sample();
    this.drawPanels();
    this.planMode = options.plans === true;
    for (const side of SIDES) {
      this.plans[side] = new Array<number>(HEROES_PER_SIDE).fill(0);
      this.planAt[side] = new Array<number>(HEROES_PER_SIDE).fill(0);
      this.planDue[side] = this.planMode && this.commanders[side] === 'ml';
    }
    this.observers = {};
    for (const side of SIDES)
      if (this.commanders[side] === 'ml') {
        const observer = new Observer(this.sm, factionOf(side), options.map === 'random');
        observer.makeReport();
        this.observers[side] = observer;
      }
    this.steps = 0;
    this.start = this.armyHp();
    this.before = this.standing();
    this.shaping = options.shaping ?? 1;
    this.gather = options.gather ?? 0;
    if (this.gather) {
      const n = this.soldiers();
      this.soldiersAtStart = { west: Math.max(1, n.west), east: Math.max(1, n.east) };
      this.strayShare = this.strays();
    }
    return this.result({});
  }

  private heroes(side: Side): Array<IHero | undefined> {
    const all = this.sm.getHeroes().filter((h) => h.faction === factionOf(side));
    return Array.from({ length: HEROES_PER_SIDE }, (_, i) =>
      all.find((h) => h.heroIndex === i + 1)
    );
  }

  // The score and the armies as a replay shows them, once a second of battle
  private drawPanels(): void {
    if (!this.recorder) return;
    const bf = this.sm.getBattlefield();
    const who = (side: Side) => (this.commanders[side] === 'rules' ? 'Rules' : 'Trained');
    page[PANEL_SELECTORS.banner] = bannerHtml(bf);
    page[PANEL_SELECTORS.armies] = armiesHtml(bf, this.armyStart, [who('west'), who('east')]);
    page[PANEL_SELECTORS.armiesTitle] = 'Armies';
    this.recorder.samplePanels();
  }

  private soldiers(): Record<Side, number> {
    const n = { west: 0, east: 0 };
    for (const u of this.sm.getBattlefield().units)
      if (u.hp > 0 && u.unitType !== UnitType.HERO)
        n[u.faction === Faction.FRIENDLY ? 'west' : 'east']++;
    return n;
  }

  // Each side's stray soldiers as a share of its soldiers at the start
  private strays(): Record<Side, number> {
    const n = { west: 0, east: 0 };
    for (const u of this.sm.getBattlefield().units)
      if (u.hp > 0 && u.unitType !== UnitType.HERO && isStray(this.sm, u))
        n[u.faction === Faction.FRIENDLY ? 'west' : 'east']++;
    return {
      west: n.west / this.soldiersAtStart.west,
      east: n.east / this.soldiersAtStart.east,
    };
  }

  private points(): Record<Side, number> {
    const s = this.sm.getBattlefield().objective.scores;
    return { west: wholePoints(s.friendly), east: wholePoints(s.enemy) };
  }

  private armyHp(): Record<Side, number> {
    const hp = { west: 0, east: 0 };
    for (const u of this.sm.getBattlefield().units)
      if (u.hp > 0) hp[u.faction === Faction.FRIENDLY ? 'west' : 'east'] += u.hp;
    return hp;
  }

  // How far West is ahead of East by the objective's own measure, about -2 to 2 (control: -4 to
  // 4). The reward's helper is the change of this number between two decisions.
  //   control:     the points' difference
  //   base:        the bases' HP difference, and a smaller share for the armies' HP (which
  //                decides a match that reaches the time limit)
  //   elimination: the armies' HP difference
  private standing(): number {
    const o = this.sm.getBattlefield().objective;
    if (o.mode === 'control') {
      const p = this.points();
      return (p.west - p.east) * POINTS_WEIGHT;
    }
    const hp = this.armyHp();
    const army = hp.west / this.start.west - hp.east / this.start.east;
    if (o.mode !== 'base') return 2 * army;
    const share = (f: Faction) => {
      const b = o.bases.find((x) => x.faction === f);
      return b ? b.hp / b.maxHp : 0;
    };
    return 1.5 * (share(Faction.FRIENDLY) - share(Faction.ENEMY)) + 0.5 * army;
  }

  // The orders of the sides with a policy (an action per hero, hero 1 first), then 4 s of battle
  step(
    actions: Partial<Record<Side, number[]>>,
    plans: Partial<Record<Side, number[]>> = {}
  ): StepResult {
    if (this.engine.getResult()) throw new Error('the match is over: reset first');
    for (const side of SIDES) {
      if (this.commanders[side] !== 'ml') continue;
      const chosen = actions[side];
      if (!chosen || chosen.length !== HEROES_PER_SIDE)
        throw new Error(`${side}: ${HEROES_PER_SIDE} actions are needed`);
      const planned = this.planMode ? plans[side] : undefined;
      if (planned) {
        const now = this.sm.getBattlefield().elapsedTime;
        this.heroes(side).forEach((hero, i) => {
          const plan = planned[i];
          if (!hero || hero.hp <= 0 || !(plan > 0) || !actionMask(this.sm, hero)[plan]) return;
          this.plans[side][i] = plan;
          this.planAt[side][i] = now;
        });
        this.planDue[side] = false;
      }
      this.heroes(side).forEach((hero, i) => {
        if (!hero || hero.hp <= 0 || hero.controller !== 'ai') return;
        const follow = this.planMode && chosen[i] === FOLLOW_PLAN;
        const command = commandOf(this.sm, hero, follow ? this.plans[side][i] : chosen[i]);
        // The source "llm": this side's commander, as the engine knows one (CommandSource)
        if (command) this.engine.issueCommand(hero, command, 'llm');
      });
    }
    for (let i = 0; i < DECISION_STEPS && !this.engine.getResult(); i++) {
      this.engine.step();
      this.steps++;
      this.recorder?.sample();
      if (this.steps % PANEL_STEPS === 0) this.drawPanels();
      if (this.steps % REPORT_STEPS === 0)
        for (const side of SIDES) {
          this.observers[side]?.makeReport();
          if (this.planMode && this.observers[side]) this.planDue[side] = true;
        }
    }
    const now = this.standing();
    const west = (now - this.before) * this.shaping;
    this.before = now;
    const result = this.engine.getResult();
    if (result && this.recorder) {
      this.drawPanels();
      this.recorder.finish(result);
    }
    const won = !result || result.winner === null ? 0 : result.winner === Faction.FRIENDLY ? 1 : -1;
    const rewards: Partial<Record<Side, number>> = {};
    for (const side of SIDES)
      if (this.commanders[side] === 'ml')
        rewards[side] = (side === 'west' ? 1 : -1) * (west + won * RESULT_REWARD);
    if (this.gather) {
      const strays = this.strays();
      for (const side of SIDES)
        if (rewards[side] !== undefined)
          rewards[side] += (this.strayShare[side] - strays[side]) * this.gather * this.shaping;
      this.strayShare = strays;
    }
    return this.result(rewards);
  }

  private result(rewards: Partial<Record<Side, number>>): StepResult {
    const result = this.engine.getResult();
    const views: Partial<Record<Side, SideView>> = {};
    for (const side of SIDES) {
      const observer = this.observers[side];
      if (!observer) continue;
      const { rows, names } = observer.observe();
      const heroes = this.heroes(side);
      const masks = heroes.map((h) =>
        h ? actionMask(this.sm, h) : actionMask(this.sm, { hp: 0 } as IHero)
      );
      const view: SideView = {
        obs: rows,
        mask: masks,
        alive: heroes.map((h) => (h && h.hp > 0 ? 1 : 0)),
      };
      let all = names;
      if (this.planMode) {
        const now = this.sm.getBattlefield().elapsedTime;
        const report = observer.reportValues();
        this.reportNames = report.names;
        heroes.forEach((h, i) => {
          const living = h !== undefined && h.hp > 0;
          const plan = living ? this.plans[side][i] : 0;
          for (let k = 0; k < ACTIONS; k++) rows[i].push(plan > 0 && k === plan ? 1 : 0);
          rows[i].push(plan > 0 ? Math.min(1, (now - this.planAt[side][i]) / PLAN_AGE_SECONDS) : 0);
          // With a planner, where a hero goes is the plan's to say (as the LLM's): the
          // tactician keeps, holds, retreats, fights, regroups or follows the plan, and gives
          // no move of its own. So a hero is not sent somewhere new every 4 s.
          for (let k = MOVE_POINT; k < ACTIONS; k++) masks[i][k] = 0;
          // Follow the plan: when the hero has one that can still be carried out
          masks[i].push(living && plan > 0 && commandOf(this.sm, h, plan) ? 1 : 0);
        });
        all = names.concat(
          ACTION_NAMES.map((n) => `hero.plan.${n}`),
          'hero.plan.age'
        );
        view.planDue = this.planDue[side];
        view.report = report.values;
        // A plan is any order the hero can be given, moves included; "keep" leaves the plan it
        // has as it is (not for a hero without one). A dead hero's only choice is "keep".
        view.planMask = heroes.map((h, i) => {
          if (!h || h.hp <= 0) return ACTION_NAMES.map((_, k) => (k === 0 ? 1 : 0));
          const mask = actionMask(this.sm, h);
          mask[0] = this.plans[side][i] > 0 ? 1 : 0;
          return mask;
        });
      }
      if (names.length) this.featureNames = all;
      views[side] = view;
    }
    return {
      views,
      rewards,
      done: result !== null,
      info: {
        time: this.sm.getBattlefield().elapsedTime,
        winner: !result
          ? null
          : result.winner === null
            ? 'draw'
            : result.winner === Faction.FRIENDLY
              ? 'west'
              : 'east',
        points: this.points(),
        margin: { west: this.standing(), east: -this.standing() },
        soldiers: this.soldiers(),
      },
    };
  }

  // The recorded match as the bytes of a .replay file (reset with `record`), as far as it went
  async replayBytes(): Promise<Uint8Array> {
    if (!this.recorder) throw new Error('the match is not recorded: reset with "record": true');
    const blob = await encodeReplay(this.recorder.replay());
    return new Uint8Array(await blob.arrayBuffer());
  }

  // The battlefield as text, to compare two plays of the same match
  snapshot(): string {
    const bf = this.sm.getBattlefield();
    return JSON.stringify({ units: bf.units, objective: bf.objective, t: bf.elapsedTime });
  }
}
