import type { AIController, SimulationEngine } from '../../engine/SimulationEngine';
import type { StateManager } from '../../state/StateManager';
import { STEPS_PER_SECOND } from '../../engine/Rules';
import type { Faction, IHero } from '../../types/types';
import {
  actionMask,
  ACTION_NAMES,
  ACTIONS,
  commandOf,
  HEROES_PER_SIDE,
  MOVE_POINT,
} from './Actions';
import { Observer } from './Observe';
import { choose, scoresOf, type TrainedModel } from './Model';

// The rhythm of the layers it stands for: the tactical layer's decision and the LLM's report
// (D50). The trainer's environment plays by the same numbers (ml/env.ts).
export const DECISION_SECONDS = 4;
export const REPORT_SECONDS = 15;
export const PLAN_AGE_SECONDS = 20; // a plan's age among a hero's values: 1 at this age and beyond
export const FOLLOW_PLAN = ACTIONS; // the tactician's extra choice: carry out the plan
const DECISION_STEPS = DECISION_SECONDS * STEPS_PER_SECOND;
const REPORT_STEPS = REPORT_SECONDS * STEPS_PER_SECOND;

interface TrainedOptions {
  model: TrainedModel;
  // How a choice is made: by its likelihood, as the policy chose in training (the default), or
  // always the likeliest
  likeliest?: boolean;
  // The seed of the layer's own random numbers (never Math.random: the simulation draws from
  // it); without one, from the browser's or Node's crypto
  seed?: number;
}

// What the commander decided at one decision, for whoever shows or logs it
export interface TrainedDecision {
  time: number;
  planned: boolean; // new plans were made at this decision (a report had come)
  heroes: Array<{ heroIndex: number; plan: string | null; order: string } | null>;
}

// The trained commander (D66): one model in the place of both AI layers of a side. It is given
// what they are given, as numbers and at their rhythm (Observe.ts), and gives the orders they
// can give (Actions.ts), through the command interface (D20). It asks no server: the networks
// run here, within the step, so the battle never waits for it.
//
// It plays exactly as the trainer's environment plays a policy (ml/env.ts with plans, and the
// loop of ml/watch.py): after every report the planner gives each living hero a plan, one hero
// after the other, each knowing the plans given before it; at every decision the tactician
// chooses each hero's order, or "follow the plan". ml/check.ts plays the same match both ways
// and compares the battlefields.
export class TrainedController implements AIController {
  private observer: Observer;
  private steps = 0;
  private plans = new Array<number>(HEROES_PER_SIDE).fill(0);
  private planAt = new Array<number>(HEROES_PER_SIDE).fill(0);
  private planDue = true;
  private disposed = false;
  private state: number;
  readonly decisions: TrainedDecision[] = [];

  constructor(
    private engine: SimulationEngine,
    private stateManager: StateManager,
    readonly faction: Faction,
    private opts: TrainedOptions
  ) {
    const h = opts.model.header;
    const objective = stateManager.getBattlefield().objective.mode;
    if (h.objective !== objective)
      throw new Error(`this commander was trained for ${h.objective}, not for ${objective}`);
    // The sector terrain is part of what a commander trained on changing maps is given
    this.observer = new Observer(stateManager, faction, h.map === 'random');
    this.observer.makeReport();
    const sizes = this.observer.reportValues().values.length;
    if (h.heroes !== HEROES_PER_SIDE || h.plans !== ACTIONS || h.actions !== ACTIONS + 1)
      throw new Error('this commander was trained with other orders than the game has now');
    if (h.report !== sizes)
      throw new Error(
        `this commander was trained on a report of ${h.report} values; the game's has ${sizes}`
      );
    if (opts.seed !== undefined) this.state = opts.seed | 0;
    else {
      const word = new Uint32Array(1);
      crypto.getRandomValues(word);
      this.state = word[0] | 0;
    }
  }

  isWaiting(): boolean {
    return false;
  }

  dispose(): void {
    this.disposed = true;
  }

  // Simulation time of the next decision (for a panel)
  get nextDecisionAt(): number {
    return (Math.ceil(this.steps / DECISION_STEPS) * DECISION_STEPS) / STEPS_PER_SECOND;
  }

  // Called by the engine at the start of every simulation step
  tick(elapsed: number): void {
    if (this.disposed) return;
    const n = this.steps++;
    if (n > 0 && n % REPORT_STEPS === 0) {
      this.observer.makeReport();
      this.planDue = true;
    }
    if (n % DECISION_STEPS === 0) this.decide(elapsed);
  }

  // A number from 0 to 1 of the layer's own (mulberry32), or null to take the likeliest choice
  private random(): number | null {
    if (this.opts.likeliest) return null;
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // The side's heroes by number (hero 1 first); undefined for one that is gone
  private heroes(): Array<IHero | undefined> {
    const all = this.stateManager.getHeroes().filter((h) => h.faction === this.faction);
    return Array.from({ length: HEROES_PER_SIDE }, (_, i) =>
      all.find((h) => h.heroIndex === i + 1)
    );
  }

  private decide(now: number): void {
    const sm = this.stateManager;
    const model = this.opts.model;
    const heroes = this.heroes();
    const living = heroes.map((h) => h !== undefined && h.hp > 0);
    const { rows } = this.observer.observe();

    // Each hero's values and allowed choices, with its plan: the plan, its age, and "follow"
    // while the plan can still be carried out. Where a hero goes is the plan's to say (as the
    // LLM's): the tactician gives no move of its own.
    const masks = heroes.map((h, i) => {
      const mask = h ? actionMask(sm, h) : actionMask(sm, { hp: 0 } as IHero);
      const plan = living[i] ? this.plans[i] : 0;
      const row = rows[i];
      for (let k = 0; k < ACTIONS; k++) row.push(plan > 0 && k === plan ? 1 : 0);
      row.push(plan > 0 ? Math.min(1, (now - this.planAt[i]) / PLAN_AGE_SECONDS) : 0);
      for (let k = MOVE_POINT; k < ACTIONS; k++) mask[k] = 0;
      mask.push(living[i] && plan > 0 && commandOf(sm, h!, plan) ? 1 : 0);
      return mask;
    });
    if (rows[0].length !== model.header.features)
      throw new Error(
        `this commander was trained on ${model.header.features} values per hero; the game gives ${rows[0].length}`
      );

    const planned = this.planDue;
    if (planned) {
      // The planner: hero after hero, each knowing the plans given before it. A plan is any
      // order the hero can be given, moves included; "keep" leaves the plan it has as it is
      // (not for a hero without one).
      const report = this.observer.reportValues().values;
      const x = new Float32Array(report.length + HEROES_PER_SIDE + HEROES_PER_SIDE * ACTIONS);
      x.set(report);
      const given = report.length + HEROES_PER_SIDE;
      heroes.forEach((h, i) => {
        let mask: number[];
        if (!h || !living[i]) mask = ACTION_NAMES.map((_, k) => (k === 0 ? 1 : 0));
        else {
          mask = actionMask(sm, h);
          mask[0] = this.plans[i] > 0 ? 1 : 0;
        }
        for (let k = 0; k < HEROES_PER_SIDE; k++) x[report.length + k] = k === i ? 1 : 0;
        const pick = choose(scoresOf(model.planner, x), mask, this.random());
        if (!h || !living[i]) return;
        x[given + i * ACTIONS + pick] = 1;
        // The hero's values as they are with the new plan: the plan chosen, its age 0, "follow"
        // allowed (as the trainer gave them)
        const row = rows[i];
        const at = row.length - ACTIONS - 1;
        for (let k = 0; k < ACTIONS; k++) row[at + k] = k === pick ? 1 : 0;
        row[row.length - 1] = 0;
        masks[i][FOLLOW_PLAN] = 1;
        if (pick > 0 && actionMask(sm, h)[pick]) {
          this.plans[i] = pick;
          this.planAt[i] = now;
        }
      });
      this.planDue = false;
    }

    const decision: TrainedDecision = { time: now, planned, heroes: [] };
    heroes.forEach((h, i) => {
      if (!h || !living[i]) {
        decision.heroes.push(null);
        return;
      }
      const chosen = choose(
        scoresOf(model.tactician, Float32Array.from(rows[i])),
        masks[i],
        this.random()
      );
      const follow = chosen === FOLLOW_PLAN;
      decision.heroes.push({
        heroIndex: h.heroIndex,
        plan: this.plans[i] > 0 ? ACTION_NAMES[this.plans[i]] : null,
        order: follow ? 'follow the plan' : ACTION_NAMES[chosen],
      });
      if (h.controller !== 'ai') return;
      const command = commandOf(sm, h, follow ? this.plans[i] : chosen);
      // The source "llm": the side's commander, as the engine knows one (CommandSource), so the
      // heroes take its orders exactly as they took them in training
      if (command) this.engine.issueCommand(h, command, 'llm');
    });
    this.decisions.push(decision);
  }
}
