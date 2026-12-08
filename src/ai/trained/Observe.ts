// What the trained commander is given (D66): the content the tactical layer is told per hero
// (src/ai/JevSituation.ts) and the content of the LLM's whole-map report (src/ai/LlmReport.ts),
// as numbers instead of text, at their rhythm: the hero's part is new at every decision (4 s),
// the report's part is the last one made (every 15 s) and is kept in between.
//
// Left out, on purpose: the rulebook's text (the model learns the rules by playing), the terrain
// by sector (the same on the one map it is trained on), the commander's order, reason and
// fallback (there is no commander above it) and the way ahead of a commander's move. The events
// of a report (hero deaths, survival reflexes) are in the heroes' alive and status values.
import { StateManager } from '../../state/StateManager';
import {
  BehaviorState,
  Faction,
  GRID_SIZE,
  UnitType,
  type HeroCommand,
  type IHero,
  type IUnit,
  type Position,
} from '../../types/types';
import {
  armyHp,
  groupStats,
  localForce,
  LOCAL_RADIUS,
  secondsLeft,
  sideScores,
  VIEW_RADIUS,
  type GroupStats,
} from '../Observations';
import { localMap } from '../JevSituation';
import { strayClusters, type StrayCluster } from '../../engine/Strays';
import { enemyBase, ownBase, pointCounts, wholePoints } from '../../engine/Objectives';
import { opponent } from '../../engine/Sides';
import { SECTORS_PER_SIDE, SECTOR_SIZE } from '../../engine/Sectors';
import { TerrainType } from '../../types/types';
import { CONTROL_TIME_LIMIT } from '../../engine/Rules';
import { HEROES_PER_SIDE } from './Actions';

const SOLDIERS = 150; // counts of soldiers are given as a share of this
const LOCAL_STRAYS = 2; // stray groups near a hero
const REPORT_STRAYS = 3; // stray groups of each side in the report's part
const MOST_POINTS = 2 * CONTROL_TIME_LIMIT; // both points held for the whole match
const ORDER_TYPES = ['move', 'hold', 'retreat', 'attack', 'lead', 'attackHero', 'regroup'];

// A list of numbers with a name for each, so that a value can be found again when checking
class Values {
  readonly v: number[] = [];
  readonly names: string[] = [];
  add(name: string, value: number): void {
    this.names.push(name);
    this.v.push(Number.isFinite(value) ? value : 0);
  }
  // A force ratio: its base-2 logarithm between -3 and 3 as -1 to 1, and whether there is an
  // enemy at all (the layers read "no enemies near" there)
  ratio(name: string, ratio: number | undefined | null): void {
    const known = ratio !== undefined && ratio !== null;
    const finite = known && Number.isFinite(ratio);
    this.add(name, finite ? Math.max(-3, Math.min(3, Math.log2(Math.max(ratio, 1e-3)))) / 3 : 0);
    this.add(`${name}.no_enemy`, known && !finite ? 1 : 0);
    this.add(`${name}.known`, known ? 1 : 0);
  }
  oneHot(name: string, labels: readonly string[], chosen: string | null): void {
    for (const l of labels) this.add(`${name}.${l}`, l === chosen ? 1 : 0);
  }
}

function statusOf(hero: IHero): string {
  switch (hero.state) {
    case BehaviorState.ATTACK:
      return 'fighting';
    case BehaviorState.FLEE:
      return 'fleeing';
    case BehaviorState.REST:
      return 'resting';
    default:
      return hero.path.length > 0 ? 'moving' : 'standing';
  }
}
const STATUSES = ['fighting', 'fleeing', 'resting', 'moving', 'standing'];

function orderPoint(c: HeroCommand | null): Position | null {
  if (!c) return null;
  if (c.type === 'move') return c.target;
  if (c.type === 'hold') return c.at;
  if (c.type === 'retreat') return c.to ?? null;
  return null;
}

function dist(a: Position, b: Position): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// One side's view of the battle for its policy
export class Observer {
  private report: Values = new Values();
  // What the last report counted, for the changes in the next one (LlmReport's ReportMemory)
  private memory: {
    forceRatio: number | null;
    soldiers: { ours: number; enemy: number } | null;
    followers: Map<number, number>;
  } = { forceRatio: null, soldiers: null, followers: new Map() };
  // At the previous decision: each hero's local force ratio, and where the enemy heroes were
  private previousForce = new Map<number, number>();
  private previousEnemyAt = new Map<number, Position>();

  // The ground of each sector as the LLM's report words it (LlmReport's terrainMap): open 0,
  // forest 0.33, swamp 0.66, mostly mountains 1. Given only on a map that changes from match
  // to match; null on the fixed map, where it is always the same.
  private terrain: number[] | null = null;

  constructor(
    private sm: StateManager,
    private faction: Faction,
    withTerrain = false
  ) {
    if (!withTerrain) return;
    const grid = sm.getBattlefield().grid;
    this.terrain = [];
    for (let r = 0; r < SECTORS_PER_SIDE; r++)
      for (let c = 0; c < SECTORS_PER_SIDE; c++) {
        const counts = [0, 0, 0, 0];
        for (let y = r * SECTOR_SIZE; y < (r + 1) * SECTOR_SIZE; y++)
          for (let x = c * SECTOR_SIZE; x < (c + 1) * SECTOR_SIZE; x++) counts[grid[y][x]]++;
        if (counts[TerrainType.MOUNTAIN] > (SECTOR_SIZE * SECTOR_SIZE) / 3) this.terrain.push(1);
        else {
          const top = [TerrainType.OPEN, TerrainType.FOREST, TerrainType.SWAMP].reduce((a, b) =>
            counts[b] > counts[a] ? b : a
          );
          this.terrain.push(
            top === TerrainType.FOREST ? 0.33 : top === TerrainType.SWAMP ? 0.66 : 0
          );
        }
      }
  }

  private heroesOf(faction: Faction): Array<IHero | null> {
    const out: Array<IHero | null> = new Array<IHero | null>(HEROES_PER_SIDE).fill(null);
    for (const h of this.sm.getHeroes())
      if (h.faction === faction && h.hp > 0 && h.heroIndex <= HEROES_PER_SIDE)
        out[h.heroIndex - 1] = h;
    return out;
  }

  private order(o: Values, name: string, hero: IHero | null, from: Position | null): void {
    const c = hero?.command ?? null;
    o.add(`${name}.none`, hero && !c ? 1 : 0);
    o.oneHot(name, ORDER_TYPES, c ? c.type : null);
    const p = orderPoint(c);
    // Where the order leads: from the hero in its own part, on the map in the report's part
    const origin = from ?? { x: 0, y: 0 };
    o.add(`${name}.has_point`, p ? 1 : 0);
    o.add(`${name}.x`, p ? (p.x - origin.x) / GRID_SIZE : 0);
    o.add(`${name}.y`, p ? (p.y - origin.y) / GRID_SIZE : 0);
  }

  private group(o: Values, name: string, g: GroupStats | undefined): void {
    o.add(`${name}.followers`, (g?.followers ?? 0) / SOLDIERS);
    o.add(`${name}.avg_hp`, (g?.avgHpPercent ?? 0) / 100);
    o.add(`${name}.avg_courage`, (g?.avgCourage ?? 0) / 100);
    o.add(`${name}.fleeing`, (g?.fleeing ?? 0) / SOLDIERS);
  }

  private points(o: Values, name: string, from: Position | null, counts: boolean): void {
    const bf = this.sm.getBattlefield();
    const scores = sideScores(this.sm, this.faction);
    const left = secondsLeft(this.sm);
    o.add(`${name}.our_points`, wholePoints(scores.ours) / MOST_POINTS);
    o.add(`${name}.enemy_points`, wholePoints(scores.theirs) / MOST_POINTS);
    o.add(`${name}.seconds_left`, left === 'n/a' ? 0 : left / CONTROL_TIME_LIMIT);
    const side = (f: Faction | null) => (f === null ? 0 : f === this.faction ? 1 : -1);
    if (bf.objective.mode === 'base') {
      // Base mode: the two places are the bases, the enemy's first (as the actions name them);
      // "holder" is the base's HP share, and the units counted are the enemies within 15 tiles
      [enemyBase(this.sm, this.faction), ownBase(this.sm, this.faction)].forEach((b, i) => {
        const origin = from ?? { x: 0, y: 0 };
        o.add(`${name}.point${i}.x`, b ? (b.position.x - origin.x) / GRID_SIZE : 0);
        o.add(`${name}.point${i}.y`, b ? (b.position.y - origin.y) / GRID_SIZE : 0);
        o.add(`${name}.point${i}.holder`, b ? b.hp / b.maxHp : 0);
        o.add(`${name}.point${i}.leader`, 0);
        if (!counts) return;
        let attackers = 0;
        if (b)
          this.sm.forEachInRadius(b.position.x, b.position.y, 15, (u) => {
            if (u.hp > 0 && u.faction !== b.faction) attackers++;
          });
        o.add(`${name}.point${i}.our_units`, i === 0 ? attackers / SOLDIERS : 0);
        o.add(`${name}.point${i}.enemy_units`, i === 1 ? attackers / SOLDIERS : 0);
      });
      return;
    }
    for (let i = 0; i < 2; i++) {
      const p = bf.objective.points[i];
      const origin = from ?? { x: 0, y: 0 };
      o.add(`${name}.point${i}.x`, p ? (p.position.x - origin.x) / GRID_SIZE : 0);
      o.add(`${name}.point${i}.y`, p ? (p.position.y - origin.y) / GRID_SIZE : 0);
      o.add(`${name}.point${i}.holder`, p ? side(p.holder) : 0);
      o.add(`${name}.point${i}.leader`, p ? side(p.leader) : 0);
      if (!counts) continue;
      const c = p ? pointCounts(this.sm, p) : { friendly: 0, enemy: 0 };
      const west = this.faction === Faction.FRIENDLY;
      o.add(`${name}.point${i}.our_units`, (west ? c.friendly : c.enemy) / SOLDIERS);
      o.add(`${name}.point${i}.enemy_units`, (west ? c.enemy : c.friendly) / SOLDIERS);
    }
  }

  private strays(o: Values, name: string, clusters: StrayCluster[], n: number): void {
    for (let i = 0; i < n; i++) {
      const c = clusters[i];
      o.add(`${name}${i}.there`, c ? 1 : 0);
      o.add(`${name}${i}.x`, c ? c.center.x / GRID_SIZE : 0);
      o.add(`${name}${i}.y`, c ? c.center.y / GRID_SIZE : 0);
      o.add(`${name}${i}.soldiers`, c ? c.soldiers / SOLDIERS : 0);
      o.add(`${name}${i}.avg_hp`, c ? c.avgHpPercent / 100 : 0);
      o.add(`${name}${i}.avg_courage`, c ? c.avgCourage / 100 : 0);
      o.add(`${name}${i}.fleeing`, c ? c.fleeing / SOLDIERS : 0);
    }
    const rest = clusters.slice(n).reduce((sum, c) => sum + c.soldiers, 0);
    o.add(`${name}.elsewhere`, rest / SOLDIERS);
  }

  // The report's part: what LlmReport.buildReport counts. Called every 15 s of the battle.
  makeReport(): void {
    const sm = this.sm;
    const bf = sm.getBattlefield();
    const o = new Values();
    const enemy = opponent(this.faction);
    const mine = groupStats(sm, this.faction);
    const theirs = groupStats(sm, enemy);
    o.add('report.time', bf.elapsedTime / CONTROL_TIME_LIMIT);

    this.heroesOf(this.faction).forEach((h, i) => {
      const name = `report.our_hero${i + 1}`;
      const g = h ? mine.get(h.id) : undefined;
      o.add(`${name}.alive`, h ? 1 : 0);
      o.add(`${name}.x`, h ? h.position.x / GRID_SIZE : 0);
      o.add(`${name}.y`, h ? h.position.y / GRID_SIZE : 0);
      o.add(`${name}.hp`, h ? h.hp / h.maxHp : 0);
      o.oneHot(`${name}.status`, STATUSES, h ? statusOf(h) : null);
      this.order(o, `${name}.order`, h, null);
      this.group(o, name, g);
      const before = this.memory.followers.get(i + 1);
      o.add(
        `${name}.followers_change`,
        before === undefined ? 0 : ((g?.followers ?? 0) - before) / SOLDIERS
      );
      o.ratio(`${name}.local_force`, h ? localForce(sm, h).ratio : null);
    });
    this.heroesOf(enemy).forEach((h, i) => {
      const name = `report.enemy_hero${i + 1}`;
      o.add(`${name}.alive`, h ? 1 : 0);
      o.add(`${name}.x`, h ? h.position.x / GRID_SIZE : 0);
      o.add(`${name}.y`, h ? h.position.y / GRID_SIZE : 0);
      o.add(`${name}.hp`, h ? h.hp / h.maxHp : 0);
      o.oneHot(`${name}.status`, STATUSES, h ? statusOf(h) : null);
      this.group(o, name, h ? theirs.get(h.id) : undefined);
    });

    // Armies and sectors: [count, sum of HP share, sum of courage, fleeing]
    const cells = SECTORS_PER_SIDE * SECTORS_PER_SIDE;
    const sectors = { ours: new Float64Array(cells * 3), enemy: new Float64Array(cells * 3) };
    const army = { ours: [0, 0, 0, 0], enemy: [0, 0, 0, 0] };
    for (const u of bf.units) {
      if (u.hp <= 0 || u.unitType === UnitType.HERO) continue;
      const key = u.faction === this.faction ? 'ours' : 'enemy';
      const a = army[key];
      a[0]++;
      a[1] += u.hp / u.maxHp;
      a[2] += u.courage;
      if (u.state === BehaviorState.FLEE) a[3]++;
      const col = Math.min(
        SECTORS_PER_SIDE - 1,
        Math.max(0, Math.floor(u.position.x / SECTOR_SIZE))
      );
      const row = Math.min(
        SECTORS_PER_SIDE - 1,
        Math.max(0, Math.floor(u.position.y / SECTOR_SIZE))
      );
      const at = (row * SECTORS_PER_SIDE + col) * 3;
      sectors[key][at]++;
      sectors[key][at + 1] += u.hp / u.maxHp;
      sectors[key][at + 2] += u.courage;
    }
    const hp = armyHp(sm);
    const west = this.faction === Faction.FRIENDLY;
    const ourHp = west ? hp.friendly : hp.enemy;
    const enemyHp = west ? hp.enemy : hp.friendly;
    const forceRatio = enemyHp > 0 ? ourHp / enemyHp : Infinity;
    for (const key of ['ours', 'enemy'] as const) {
      const a = army[key];
      const before = this.memory.soldiers?.[key];
      o.add(`report.army.${key}.soldiers`, a[0] / SOLDIERS);
      o.add(`report.army.${key}.lost`, before === undefined ? 0 : (before - a[0]) / SOLDIERS);
      o.add(`report.army.${key}.avg_hp`, a[0] ? a[1] / a[0] : 0);
      o.add(`report.army.${key}.avg_courage`, a[0] ? a[2] / a[0] / 100 : 0);
      o.add(`report.army.${key}.fleeing`, a[3] / SOLDIERS);
    }
    o.ratio('report.army.force', forceRatio);
    o.ratio('report.army.force_before', this.memory.forceRatio);

    this.strays(o, 'report.our_strays', strayClusters(sm, this.faction), REPORT_STRAYS);
    this.strays(o, 'report.enemy_strays', strayClusters(sm, enemy), REPORT_STRAYS);

    for (const key of ['ours', 'enemy'] as const) {
      const s = sectors[key];
      for (let i = 0; i < cells; i++) {
        const n = s[i * 3];
        const name = `report.sector${i % SECTORS_PER_SIDE}_${Math.floor(i / SECTORS_PER_SIDE)}.${key}`;
        o.add(`${name}.soldiers`, n / SOLDIERS);
        o.add(`${name}.avg_hp`, n ? s[i * 3 + 1] / n : 0);
        o.add(`${name}.avg_courage`, n ? s[i * 3 + 2] / n / 100 : 0);
      }
    }
    this.points(o, 'report.objective', null, true);
    this.terrain?.forEach((t, i) =>
      o.add(`report.terrain${i % SECTORS_PER_SIDE}_${Math.floor(i / SECTORS_PER_SIDE)}`, t)
    );

    this.report = o;
    this.memory = {
      forceRatio,
      soldiers: { ours: army.ours[0], enemy: army.enemy[0] },
      followers: new Map(
        this.heroesOf(this.faction).map((h, i) => [i + 1, h ? (mine.get(h.id)?.followers ?? 0) : 0])
      ),
    };
  }

  // The report's part alone, as last made: what a plan for the side is made from
  reportValues(): { values: number[]; names: string[] } {
    return { values: this.report.v, names: this.report.names };
  }

  // A hero's own part: what JevSituation.heroSituation tells the tactical layer about it
  private heroPart(
    o: Values,
    hero: IHero,
    groups: Map<string, GroupStats>,
    enemyGroups: Map<string, GroupStats>,
    strays: StrayCluster[]
  ): void {
    const sm = this.sm;
    const at = hero.position;
    o.add('hero.hp', hero.hp / hero.maxHp);
    o.oneHot('hero.status', STATUSES, statusOf(hero));
    o.add('hero.x', at.x / GRID_SIZE);
    o.add('hero.y', at.y / GRID_SIZE);
    this.order(o, 'hero.order', hero, at);
    o.add(
      'hero.order.age',
      hero.command ? Math.min(1, (sm.getBattlefield().elapsedTime - hero.commandTime) / 60) : 0
    );
    this.group(o, 'hero', groups.get(hero.id));
    const force = localForce(sm, hero);
    o.add('hero.allies_nearby', force.allies / SOLDIERS);
    o.add('hero.enemies_nearby', force.enemies / SOLDIERS);
    o.ratio('hero.force', force.ratio);
    o.ratio('hero.force_before', this.previousForce.get(hero.heroIndex));

    let nearest: IUnit | null = null;
    let nearestD = Infinity;
    sm.forEachInRadius(at.x, at.y, LOCAL_RADIUS, (u) => {
      if (u.hp <= 0 || u.faction === hero.faction) return;
      const d = dist(at, u.position);
      if (d < nearestD) {
        nearestD = d;
        nearest = u;
      }
    });
    const near = nearest as IUnit | null;
    o.add('hero.nearest_enemy.there', near ? 1 : 0);
    o.add('hero.nearest_enemy.x', near ? (near.position.x - at.x) / LOCAL_RADIUS : 0);
    o.add('hero.nearest_enemy.y', near ? (near.position.y - at.y) / LOCAL_RADIUS : 0);

    // Enemy heroes within the tactical layer's wider view, and how each moved since the last
    // decision
    this.heroesOf(opponent(this.faction)).forEach((e, i) => {
      const name = `hero.enemy_hero${i + 1}`;
      const seen = e && dist(at, e.position) <= VIEW_RADIUS ? e : null;
      const before = seen ? this.previousEnemyAt.get(i + 1) : undefined;
      o.add(`${name}.in_view`, seen ? 1 : 0);
      o.add(`${name}.x`, seen ? (seen.position.x - at.x) / VIEW_RADIUS : 0);
      o.add(`${name}.y`, seen ? (seen.position.y - at.y) / VIEW_RADIUS : 0);
      o.add(`${name}.hp`, seen ? seen.hp / seen.maxHp : 0);
      o.add(`${name}.followers`, seen ? (enemyGroups.get(seen.id)?.followers ?? 0) / SOLDIERS : 0);
      o.add(`${name}.moved_x`, seen && before ? (seen.position.x - before.x) / LOCAL_RADIUS : 0);
      o.add(`${name}.moved_y`, seen && before ? (seen.position.y - before.y) / LOCAL_RADIUS : 0);
    });

    // The other heroes of the side, wherever they are
    this.heroesOf(this.faction).forEach((a, i) => {
      if (i + 1 === hero.heroIndex) return;
      const name = `hero.ally_hero${i + 1}`;
      o.add(`${name}.alive`, a ? 1 : 0);
      o.add(`${name}.x`, a ? (a.position.x - at.x) / GRID_SIZE : 0);
      o.add(`${name}.y`, a ? (a.position.y - at.y) / GRID_SIZE : 0);
      o.add(`${name}.hp`, a ? a.hp / a.maxHp : 0);
      o.add(`${name}.followers`, a ? (groups.get(a.id)?.followers ?? 0) / SOLDIERS : 0);
      o.add(`${name}.enemies_near`, a ? localForce(sm, a).enemies / SOLDIERS : 0);
    });

    const close = strays
      .map((c) => ({ c, d: dist(at, c.center) }))
      .filter((s) => s.d <= VIEW_RADIUS)
      .sort((a, b) => a.d - b.d);
    for (let i = 0; i < LOCAL_STRAYS; i++) {
      const c = close[i]?.c;
      o.add(`hero.strays${i}.there`, c ? 1 : 0);
      o.add(`hero.strays${i}.x`, c ? (c.center.x - at.x) / VIEW_RADIUS : 0);
      o.add(`hero.strays${i}.y`, c ? (c.center.y - at.y) / VIEW_RADIUS : 0);
      o.add(`hero.strays${i}.soldiers`, c ? c.soldiers / SOLDIERS : 0);
      o.add(`hero.strays${i}.avg_courage`, c ? c.avgCourage / 100 : 0);
    }
    this.points(o, 'hero.objective', at, false);

    // The tactical layer's small map around the hero, read from the very text it is given: who
    // is in each 2×2 tile cell (enemy -1, ally 1) and what ground it is
    const rows = localMap(sm, hero).rows as string[];
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        o.add(`hero.map${x}_${y}.units`, ch === 'e' ? -1 : ch === 'a' ? 1 : 0);
        o.add(
          `hero.map${x}_${y}.ground`,
          ch === 'M' || ch === '#' ? 1 : ch === 's' ? 0.66 : ch === 'f' ? 0.33 : 0
        );
      }
    });
  }

  // What the policy is given now, one list per hero of the side (hero 1 first; a dead hero's
  // list is all zeros). Called at every decision, every 4 s of the battle.
  observe(): { rows: number[][]; names: string[] } {
    const sm = this.sm;
    const enemy = opponent(this.faction);
    const groups = groupStats(sm, this.faction);
    const enemyGroups = groupStats(sm, enemy);
    const strays = strayClusters(sm, this.faction);
    const heroes = this.heroesOf(this.faction);
    let names: string[] = [];
    const rows: Array<number[] | null> = heroes.map((hero, i) => {
      if (!hero) return null;
      const o = new Values();
      for (let k = 0; k < HEROES_PER_SIDE; k++) o.add(`hero.is${k + 1}`, k === i ? 1 : 0);
      o.add('side', this.faction === Faction.FRIENDLY ? 1 : -1);
      this.heroPart(o, hero, groups, enemyGroups, strays);
      names = o.names.concat(this.report.names);
      return o.v.concat(this.report.v);
    });
    for (const hero of heroes)
      if (hero) this.previousForce.set(hero.heroIndex, localForce(sm, hero).ratio);
    this.previousEnemyAt.clear();
    this.heroesOf(enemy).forEach((e, i) => {
      if (e) this.previousEnemyAt.set(i + 1, { x: e.position.x, y: e.position.y });
    });
    const size = names.length || this.size;
    this.size = size;
    return { rows: rows.map((r) => r ?? new Array<number>(size).fill(0)), names };
  }
  private size = 0;
}
