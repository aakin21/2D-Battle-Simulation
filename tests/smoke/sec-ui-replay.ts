// 2026-10-23 security fix (copy of hunt-1022/ui/ui-replay.ts; A2-A4 now watch the hostile replay
// directly, since decodeReplay refuses it: the tooltip and the order row must hold on their own).
// 2026-10-22 hunt: a replay file from anyone, watched in the real UIController on index.html
// (fake DOM of ui-1012). Unit facts in the header (heroIndex, maxHp) are not type-checked by
// decodeReplay and the canvas tooltip writes them with innerHTML; commands from the file reach
// describeCommand; replay of a battle over a classic live run; exit and resume of the live run.
import { doc, check, done, settle, allElements, FElement, injected } from './agents/ui-1012/lib';
import { SIM_STEP } from '../../src/engine/Rules';

const g = globalThis as any;
// The fake DOM has no attribute selectors; the replay bar uses [data-act="..."] / [data-el="..."]
const qsa = FElement.prototype.querySelectorAll;
(FElement.prototype as any).querySelectorAll = function (sel: string) {
  const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
  if (!m) return qsa.call(this, sel);
  return allElements(this).filter((e: any) => e !== this && e.attrs.has(m[1]) && (m[2] === undefined || e.attrs.get(m[1]) === m[2]));
};
const mt = FElement.prototype.matches;
(FElement.prototype as any).matches = function (sel: string) {
  const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
  if (!m) return mt.call(this, sel);
  return this.attrs.has(m[1]) && (m[2] === undefined || this.attrs.get(m[1]) === m[2]);
};
const intervals: Array<() => void> = [];
g.setInterval = (fn: () => void) => { intervals.push(fn); return intervals.length; };
g.ResizeObserver = class { constructor(private cb: () => void) {} observe() {} disconnect() {} };
const alerts: string[] = [];
g.alert = (m: string) => alerts.push(m);
g.Option = class extends FElement { constructor(text = '', value = '') { super('option'); this.textContent = text; this.value = value; } };
g.fetch = async (url: string) => { throw new Error(`blocked: ${url}`); };
const grid0 = { x: 50, y: 50 };
const viewDefaults: Record<string, unknown> = { getViewSize: { width: 1000, height: 800 }, getCamera: { x: 0, y: 0, zoom: 5 }, isEffectsEnabled: true, getBarsMode: 'smart', getTerrainArt: null, getSpeed: 1, canvasToGrid: grid0 };
const stub: any = new Proxy({}, { get: (_t, k) => () => viewDefaults[k as string] });
const errors: string[] = [];
const runIntervals = () => { for (const f of intervals) { try { f(); } catch (e) { errors.push(String((e as Error).message)); } } };

(async () => {
  const { StateManager } = await import('../../src/state/StateManager');
  const { SimulationEngine } = await import('../../src/engine/SimulationEngine');
  const { UIController } = await import('../../src/ui/UIController');
  const { DEFAULT_CONFIG, UnitType, Faction, BATTLE_CONFIG } = await import('../../src/types/types');
  const { encodeReplay, decodeReplay, REPLAY_FORMAT } = await import('../../src/replay/Replay');
  const sm = new StateManager();
  const engine: any = new SimulationEngine(sm, stub, stub);
  const ui: any = new UIController(engine, sm, stub, stub);
  sm.reset(DEFAULT_CONFIG);
  engine.applyConfig(DEFAULT_CONFIG);
  engine.start();
  engine.pause();
  runIntervals();

  const XSS1 = '<img src=x onerror=alert(1)>';
  const XSS2 = '<svg onload=alert(2)></svg>';
  const frame = (t: number, dx: number, command: any) => ({
    t, idx: new Uint16Array([0, 1]), x: new Int16Array([500 + dx, 520]), y: new Int16Array([500, 500]),
    hp: new Uint16Array([150, 80]), state: new Uint8Array([0, 0]), courage: new Uint8Array([50, 50]),
    heroes: [{ i: 0, taskPoint: { x: 60, y: 60 }, command, commandTime: t }],
    objective: { holders: [], scores: { friendly: 0, enemy: 0 }, baseHp: [] },
  });
  const hostile: any = {
    grid: sm.getBattlefield().grid,
    frames: [frame(0, 0, { type: 'move' /* no target */ }), frame(1, 5, { type: 'teleport' })],
    header: {
      format: REPLAY_FORMAT, version: 1, app: 'x', savedAt: '', config: { ...BATTLE_CONFIG }, mapChoice: 'x', grid: '',
      objective: { mode: 'elimination', timeLimit: null, points: [], bases: [] },
      units: [
        { id: 'h1', type: UnitType.HERO, faction: Faction.FRIENDLY, maxHp: XSS2, sight: 10, heroIndex: XSS1 },
        { id: 's1', type: UnitType.WARRIOR, faction: Faction.ENEMY, maxHp: 100, sight: 10 },
      ],
      panels: [], result: null, frameCount: 2,
    },
  };
  let decoded: any = null;
  let msg = '';
  try { decoded = await decodeReplay(await encodeReplay(hostile)); } catch (e) { msg = String((e as Error).message); }
  check('A1 decodeReplay refuses unit facts of the wrong type (heroIndex/maxHp as HTML)', decoded === null, decoded ? 'accepted' : msg);
  // Defense in depth: the UI must also be safe with such units (watched without decodeReplay)
  if (!decoded) decoded = hostile;

  ui.replays.watch(decoded);
  ui.replays.player.battlefield(); // what the renderer's frame does (the renderer is a stub here)
  runIntervals();
  // Hover over the hero (renderer.canvasToGrid -> 50,50)
  const tooltip = doc.getElementById('tooltip')!;
  ui.canvas.updateTooltip(10, 10);
  const bad = injected(tooltip);
  check('A2 hovering a replay unit: no markup from the file in the tooltip', bad.length === 0, `tooltip innerHTML: ${tooltip.innerHTML}`);

  // Select the hero: its card describes the command from the file
  errors.length = 0;
  ui.canvas.selectedUnitId = 'h1';
  runIntervals();
  check('A3 selected replay hero whose move has no target: the refresh does not throw', errors.length === 0, errors[0] ?? '');
  const order = doc.getElementById('unit-order')?.textContent;
  ui.replays.player.seek(1);
  ui.replays.player.battlefield();
  errors.length = 0;
  runIntervals();
  const order2 = doc.getElementById('unit-order')?.textContent ?? '(no #unit-order)';
  check('A4 unknown command type from the file is shown as something readable', !/undefined/.test(order2), `order row: "${order2}" (first frame: "${order}")`);
  ui.replays.exit();

  // --- A real battle replay watched over a classic live run ---
  const { ReplayRecorder } = await import('../../src/replay/ReplayRecorder');
  const sm2 = new StateManager();
  const e2: any = new SimulationEngine(sm2, stub, stub);
  const cfg = { ...BATTLE_CONFIG, warriorCount: 30, heroesPerSide: 2, objective: 'elimination' } as any;
  e2.applyConfig(cfg); e2.restart(); e2.stop?.();
  const rec = new ReplayRecorder(cfg, 'random', sm2.getBattlefield());
  for (let t = 0; t < 3; t += SIM_STEP) { e2.step(); rec.sample(); }
  const battleReplay = rec.replay();
  ui.replays.watch(battleReplay);
  ui.replays.player.pause(); ui.replays.player.seek(1); ui.replays.player.battlefield();
  runIntervals();
  const shown = ui.replays.player.units();
  const soldier = shown.find((u: any) => u.unitType !== UnitType.HERO);
  const hero = shown.find((u: any) => u.unitType === UnitType.HERO);
  ui.canvas.selectedUnitId = soldier.id; runIntervals();
  const soldierTitle = doc.getElementById('unit-type')?.textContent ?? '(no #unit-type)';
  ui.canvas.selectedUnitId = hero.id; runIntervals();
  const heroTitle = doc.getElementById('unit-type')?.textContent ?? '';
  viewDefaults.canvasToGrid = { ...soldier.position };
  ui.canvas.lastTooltipX = -999;
  ui.canvas.updateTooltip(500, 500);
  check('A5 battle replay over a classic live run: unit card and tooltip use battle names', /West|East/.test(soldierTitle) && /hero \d/.test(heroTitle) && /soldier/.test(tooltip.textContent ?? ''),
    `soldier card "${soldierTitle}", hero card "${heroTitle}", tooltip "${tooltip.textContent}"`);
  ui.replays.exit();

  // (A6 of the hunt, the live run going on after a replay watched from the menu, is not part of
  // this fix: UIController)
  // Restart (R) during the replay
  ui.replays.watch(battleReplay);
  const tBefore = sm.getBattlefield().elapsedTime;
  doc.getElementById('btn-restart')!.click();
  check('A7 R in a replay seeks the replay, not the live run', sm.getBattlefield().elapsedTime === tBefore && ui.replays.player !== null);
  ui.replays.exit();
  done();
  process.exit(0);
})();
