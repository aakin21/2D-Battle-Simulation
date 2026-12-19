import { wholePoints } from '../engine/Objectives';
import { sideName } from '../engine/Sides';
import { Faction, UnitType, BehaviorState, type IBattlefield } from '../types/types';
import { clock } from '../ui/format';

// A replay keeps the page's panels as the page drew them (ReplayRecorder.samplePanels), and a
// match played without a page (the experiment runner, experiments/match.ts; the training
// environment, ml/env.ts) has none. These write the two panels a watcher needs, in the markup of
// the app's own (src/ui/Hud.ts: bannerHtml, armiesHtml), so the replay shows the score.

const FACTIONS = [Faction.FRIENDLY, Faction.ENEMY] as const;

function bar(ratio: number, cls = ''): string {
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return `<div class="bar ${cls}"><i style="width:${pct}%"></i></div>`;
}

// The top bar: each side's score by the objective's own measure, and the time left
export function bannerHtml(bf: IBattlefield): string {
  const o = bf.objective;
  const left = o.timeLimit === null ? 0 : o.timeLimit - bf.elapsedTime;
  const time = `<span class="clock${left < 30 ? ' low' : ''}">${clock(left)}</span>`;
  let west = '';
  let east = '';
  let mid = '';
  if (o.mode === 'control') {
    west = String(wholePoints(o.scores.friendly));
    east = String(wholePoints(o.scores.enemy));
    const flags = o.points
      .map((p) => {
        const cls = p.holder === null ? '' : ` ${sideName(p.holder)}`;
        return `<span class="flag${cls}" title="Point ${p.name}">${p.name}</span>`;
      })
      .join('');
    mid = `${flags}${time}`;
  } else if (o.mode === 'base') {
    const pct = (f: Faction) => {
      const b = o.bases.find((x) => x.faction === f);
      return b ? b.hp / b.maxHp : 0;
    };
    west = `<span class="base-bar">${bar(pct(Faction.FRIENDLY), 'west')}</span>`;
    east = `<span class="base-bar">${bar(pct(Faction.ENEMY), 'east')}</span>`;
    mid = `Base${time}`;
  } else {
    const count = [0, 0];
    for (const u of bf.units) if (u.hp > 0) count[u.faction]++;
    west = String(count[Faction.FRIENDLY]);
    east = String(count[Faction.ENEMY]);
    mid = `Elimination${time}`;
  }
  return (
    `<div class="banner well">` +
    `<span class="side"><span class="side-name west-text">West</span><span class="side-val west-text">${west}</span></span>` +
    `<span class="mid">${mid}</span>` +
    `<span class="side"><span class="side-val east-text">${east}</span><span class="side-name east-text">East</span></span>` +
    `</div>`
  );
}

export interface ArmyStart {
  soldiers: number[];
  hp: number[];
}

// What the armies panel measures against: each side's soldiers and HP as the match begins
export function armyStart(bf: IBattlefield): ArmyStart {
  const start: ArmyStart = { soldiers: [0, 0], hp: [0, 0] };
  for (const u of bf.units) {
    if (u.hp <= 0) continue;
    if (u.unitType !== UnitType.HERO) start.soldiers[u.faction]++;
    start.hp[u.faction] += u.maxHp;
  }
  return start;
}

// The side panel: who commands each side, and what is left of its army
export function armiesHtml(bf: IBattlefield, start: ArmyStart, who: [string, string]): string {
  const soldiers = [0, 0];
  const hp = [0, 0];
  const fleeing = [0, 0];
  const heroes = [0, 0];
  for (const u of bf.units) {
    if (u.hp <= 0) continue;
    hp[u.faction] += u.hp;
    if (u.unitType === UnitType.HERO) {
      heroes[u.faction]++;
      continue;
    }
    soldiers[u.faction]++;
    if (u.state === BehaviorState.FLEE) fleeing[u.faction]++;
  }
  let html = '';
  for (const f of FACTIONS) {
    const side = sideName(f);
    const name = side === 'west' ? 'West' : 'East';
    const share = hp[f] / (start.hp[f] || 1);
    html +=
      `<div class="army"><div class="army-head"><span class="${side}-text">${name}</span><span class="army-who">${who[f]}</span></div>` +
      `<div class="army-row"><span class="lbl">Soldiers</span>${bar(soldiers[f] / (start.soldiers[f] || 1), side)}<span class="val">${soldiers[f]}</span></div>` +
      `<div class="army-row"><span class="lbl">HP</span>${bar(share)}<span class="val">${Math.round(100 * share)}%</span></div>` +
      `<div class="army-row"><span class="lbl">Heroes</span><span class="val">${heroes[f]}</span></div>` +
      `<div class="army-row"><span class="lbl">Fleeing</span><span class="val">${fleeing[f]}</span></div></div>`;
  }
  return html;
}
