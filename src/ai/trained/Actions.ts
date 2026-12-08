// The orders the trained commander can give a hero (D66): the command set the tactical layer and
// the LLM have (HeroCommand, D20), as a fixed list a policy network chooses one entry of. Left
// out: `continueLlm` and `regroupOne` (both mean "then follow the LLM", and there is none above
// this model) and `attackBase` (base mode; the model is trained on the control objective).
//
// A move goes to control point A or B, or to the centre of one of MOVE_GRID × MOVE_GRID equal
// squares of the map. The LLM can name any of 900 sub-sectors; the list is kept short so that a
// policy can try every entry often enough to learn what it does.
//
// In base mode the two point entries are the two bases: `move_point_A` is "attack the enemy base"
// (attackBase) and `move_point_B` "go to our base". In elimination there is neither.
import { StateManager } from '../../state/StateManager';
import { GRID_SIZE, type HeroCommand, type IHero } from '../../types/types';
import { enemyBase, ownBase } from '../../engine/Objectives';

export const MOVE_GRID = 5;
const CELL = GRID_SIZE / MOVE_GRID;
export const HEROES_PER_SIDE = 3;

export const ACTION_NAMES: string[] = [
  'keep', // no new order: the hero goes on with the one it has
  'hold',
  'retreat',
  'attack',
  'lead',
  'regroup',
  ...Array.from({ length: HEROES_PER_SIDE }, (_, i) => `attack_hero_${i + 1}`),
  'move_point_A',
  'move_point_B',
  ...Array.from(
    { length: MOVE_GRID * MOVE_GRID },
    (_, i) => `move_cell_${i % MOVE_GRID}_${Math.floor(i / MOVE_GRID)}`
  ),
];
export const ACTIONS = ACTION_NAMES.length;
const ATTACK_HERO = 6;
export const MOVE_POINT = ATTACK_HERO + HEROES_PER_SIDE; // the first of the move orders
const MOVE_CELL = MOVE_POINT + 2;

// The command an action stands for, or null for "keep" and for an action that cannot be given
// now (see actionMask)
export function commandOf(sm: StateManager, hero: IHero, action: number): HeroCommand | null {
  if (!actionMask(sm, hero)[action]) return null;
  switch (action) {
    case 0:
      return null;
    case 1:
      return { type: 'hold', at: { x: hero.position.x, y: hero.position.y } };
    case 2:
      return { type: 'retreat' };
    case 3:
      return { type: 'attack' };
    case 4:
      return { type: 'lead' };
    case 5:
      return { type: 'regroup' };
  }
  if (action < MOVE_POINT) return { type: 'attackHero', heroIndex: action - ATTACK_HERO + 1 };
  if (action < MOVE_CELL) {
    const o = sm.getBattlefield().objective;
    if (o.mode === 'base') {
      if (action === MOVE_POINT) return { type: 'attackBase' };
      const home = ownBase(sm, hero.faction)!;
      return { type: 'move', target: { x: home.position.x, y: home.position.y } };
    }
    const p = o.points[action - MOVE_POINT];
    return { type: 'move', target: { x: p.position.x, y: p.position.y } };
  }
  const i = action - MOVE_CELL;
  return {
    type: 'move',
    target: {
      x: Math.floor((i % MOVE_GRID) * CELL + CELL / 2),
      y: Math.floor(Math.floor(i / MOVE_GRID) * CELL + CELL / 2),
    },
  };
}

// Which actions can be given to the hero now (1) and which cannot (0): a dead hero only "keeps",
// an enemy hero that is dead cannot be attacked, a point that is not on the map cannot be gone to
export function actionMask(sm: StateManager, hero: IHero): number[] {
  const mask = new Array<number>(ACTIONS).fill(hero.hp > 0 ? 1 : 0);
  mask[0] = 1;
  if (hero.hp <= 0) return mask;
  for (let i = 0; i < HEROES_PER_SIDE; i++) {
    const target = sm
      .getHeroes()
      .find((h) => h.faction !== hero.faction && h.heroIndex === i + 1 && h.hp > 0);
    if (!target) mask[ATTACK_HERO + i] = 0;
  }
  const o = sm.getBattlefield().objective;
  if (o.mode === 'base') {
    const target = enemyBase(sm, hero.faction);
    const home = ownBase(sm, hero.faction);
    if (!target || target.hp <= 0) mask[MOVE_POINT] = 0;
    if (!home || home.hp <= 0) mask[MOVE_POINT + 1] = 0;
  } else for (let i = 0; i < 2; i++) if (!o.points[i]) mask[MOVE_POINT + i] = 0;
  return mask;
}
