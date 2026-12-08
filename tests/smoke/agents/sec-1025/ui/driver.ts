// 2026-10-25 security and replay-UI fixes (round 2), in the real app bundle (out/app.html, built
// by build-app.sh) in headless Chrome. One scenario per page load (location.hash); results
// (PASS/FAIL lines) are written to #testlog. Run: zsh run.sh <scenario>. Based on
// hunt-1025/ui/driver.ts (overlay, overlaytitle, protokey, unsorted, frames, perf, firstmenu, states).
import { encodeReplay, sanitizeHtml, REPLAY_FORMAT } from '../../../../../src/replay/Replay';
import { encodeGrid } from '../../../../../src/state/MapStore';

const w = window as any;
const out: string[] = [];
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const flush = () =>
  (document.getElementById('testlog')!.textContent =
    'BEGIN\n' + out.join('\n') + `\n${failed === 0 && passed > 0 ? 'ALL PASS' : 'FAILED'} (${passed} passed, ${failed} failed)\nEND`);
const errors: string[] = [];
window.addEventListener('error', (e) => errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => errors.push('rej ' + String((e as any).reason)));
w.alerts = [];
window.alert = (m: string) => w.alerts.push(m);
window.confirm = () => true;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const grid = Array.from({ length: 150 }, () => Array(150).fill(0));
function baseHeader(panels: any[], extra: any = {}) {
  return {
    format: REPLAY_FORMAT, version: 1, app: 'x', savedAt: '', config: { mode: 'battle' }, mapChoice: 'x',
    grid: encodeGrid(grid as any),
    objective: { mode: 'control', timeLimit: null, points: [{ name: 'A', position: { x: 70, y: 70 } }], bases: [] },
    units: [
      { id: 'h0', type: 1, faction: 0, maxHp: 100, sight: 10, heroIndex: 0, charismaRadius: 5 },
      { id: 's1', type: 0, faction: 0, maxHp: 50, sight: 8 },
      { id: 'h2', type: 1, faction: 1, maxHp: 100, sight: 10, heroIndex: 0, charismaRadius: 5 },
      { id: 's3', type: 0, faction: 1, maxHp: 50, sight: 8 },
    ],
    panels, result: null, frameCount: 0, ...extra,
  };
}
const cols = { idx: [0, 1, 2, 3], x: [700, 710, 800, 810], y: [700, 700, 700, 700], hp: [100, 50, 100, 50], state: [0, 0, 0, 0], courage: [50, 50, 50, 50] };
function frame(t: number, heroes: any[] = []) {
  return {
    t,
    idx: Uint16Array.from(cols.idx), x: Int16Array.from(cols.x), y: Int16Array.from(cols.y),
    hp: Uint16Array.from(cols.hp), state: Uint8Array.from(cols.state), courage: Uint8Array.from(cols.courage),
    heroes, objective: { holders: [null], scores: { friendly: 0, enemy: 0 }, baseHp: [] },
  };
}
const order = { i: 0, taskPoint: { x: 75, y: 70 }, command: { type: 'move', target: { x: 75, y: 70 } }, commandTime: 0 };
const frames = (n = 30) => Array.from({ length: n }, (_, i) => frame(i / 3, [order]));
async function makeFile(header: any, fs: any[]): Promise<File> {
  return new File([await encodeReplay({ header, grid, frames: fs } as any)], 'x.replay');
}
async function openReplay(file: File) {
  const input = document.getElementById('menu-replay-file') as HTMLInputElement;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  const before = w.sim.ui.replays.player;
  const alerts = w.alerts.length;
  input.dispatchEvent(new Event('change'));
  // Until the file is decoded: a new player, or an alert
  for (let i = 0; i < 100; i++) {
    await sleep(100);
    if (w.alerts.length > alerts || (w.sim.ui.replays.player && w.sim.ui.replays.player !== before)) break;
  }
  await sleep(300);
}
// Opens a file and says whether it was refused (an alert) or shown
async function opens(file: File): Promise<string> {
  w.alerts.length = 0;
  w.sim.ui.replays.exit();
  await openReplay(file);
  const r = w.alerts.length ? `refused: ${w.alerts[0]}` : w.sim.ui.replays.player ? 'shown' : 'nothing';
  w.sim.ui.replays.exit();
  return r;
}
const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
// The element itself (or its content) is what the mouse reaches at its centre
const reachable = (el: Element | null) => {
  if (!el) return 'missing';
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit === el || el.contains(hit) ? 'self' : `${hit?.tagName}#${hit?.id}.${(hit as HTMLElement)?.className}`;
};
// The menus (2026-11-22): the front end (title screen, Match setup, Sandbox) or the pause menu
const frontShown = () => !(document.getElementById('main-menu') as HTMLElement).hidden;
const pauseShown = () => !(document.getElementById('pause-menu') as HTMLElement).hidden;
const menuShown = () => frontShown() || pauseShown();
const exitBtn = () => document.querySelector('#replay-bar [data-act="exit"]') as HTMLElement | null;
const engine = () => w.sim.engine;
// Starts the battle from the match intro (2026-11-22, CASES 37: it waits for the player): once it
// is shown, a click on it, then until it is gone. False when it never showed or did not go
async function startFromIntro(): Promise<boolean> {
  const intro = document.getElementById('loading-overlay') as HTMLElement;
  const shown = () => getComputedStyle(intro).display !== 'none' && !intro.classList.contains('fading');
  for (let i = 0; i < 100 && !shown(); i++) await sleep(100);
  if (!shown()) return false;
  intro.click();
  for (let i = 0; i < 100 && getComputedStyle(intro).display !== 'none'; i++) await sleep(100);
  return getComputedStyle(intro).display === 'none';
}

const scenarios: Record<string, () => Promise<void>> = {
  // Fix 4: the banner's height cap (layout.css) leaves the real banner whole
  async measure() {
    const real = `<div class="banner well"><span class="side"><span class="side-name west-text">West</span><span class="side-val west-text">0</span></span><span class="mid"><span class="flag" title="Point A">A</span><span class="flag" title="Point B">B</span><span class="clock">7:26</span></span><span class="side"><span class="side-val east-text">0</span><span class="side-name east-text">East</span></span></div>`;
    const b = document.getElementById('match-banner')!;
    b.innerHTML = real;
    await sleep(100);
    const inner = b.firstElementChild as HTMLElement;
    check('B1 a real battle banner is not cut by the height cap', inner.offsetHeight <= b.clientHeight && b.scrollHeight <= b.clientHeight, `banner ${b.clientHeight}, content ${inner.offsetHeight}, top bar ${document.getElementById('topbar')!.offsetHeight}`);
  },
  // Fix 4: a replay panel using the page's .overlay class, or big inline sizes, cannot cover the page
  async overlay() {
    const html = `<div class="overlay army-row"><div class="panel"><h2>Session expired</h2><span class="btn">Continue</span></div></div>`;
    const huge = `<div class="banner" style="width:5000px;height:5000px;background:red">covered</div>`;
    await openReplay(await makeFile(baseHeader([{ t: 0, key: 'armies', html }, { t: 0, key: 'banner', html: huge }, { t: 0, key: 'west', html }]), frames()));
    const body = document.getElementById('armies-body')!.innerHTML;
    check('O1 a class the panels do not use (overlay, panel, btn) is dropped, a panel class kept', !/overlay|"panel|btn/.test(body) && /class="army-row"/.test(body), body.slice(0, 160));
    check('O2 the replay Exit button is reachable by the mouse', reachable(exitBtn()) === 'self', reachable(exitBtn()));
    check('O3 the top-bar Menu button is reachable', reachable(document.getElementById('btn-menu')) === 'self', reachable(document.getElementById('btn-menu')));
    const canvas = document.getElementById('battleCanvas')!;
    const r = canvas.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    check('O4 a 5000 px banner from the file stays inside the banner (the map is not covered)', !document.getElementById('match-banner')!.contains(hit), `${hit?.tagName}#${hit?.id}`);
    const side = document.getElementById('side-panel')!.getBoundingClientRect();
    const hitSide = document.elementFromPoint(side.left + side.width / 2, side.bottom - 20);
    check('O5 the side panel is not covered by the banner', !document.getElementById('match-banner')!.contains(hitSide), `${hitSide?.tagName}#${hitSide?.id}`);
    w.sim.ui.replays.exit();
    await openReplay(await makeFile(baseHeader([{ t: 0, key: 'banner', html: '<br>'.repeat(5000) }]), frames()));
    const bar = document.getElementById('topbar')!.offsetHeight;
    check('O7 a banner of 5000 line breaks keeps the top bar low', bar <= 72 && reachable(exitBtn()) === 'self', `top bar ${bar} px`);
    key('Escape');
    await sleep(200);
    check('O6 Esc opens the pause menu and Continue is reachable (2026-11-22: was the settings with Start)', pauseShown() && reachable(document.getElementById('pause-continue')) === 'self', reachable(document.getElementById('pause-continue')));
  },
  // Fix 4: the Armies title shows only text from a replay and is reset on Exit and Start
  async title() {
    const html = `<div class="overlay" style="background:rgba(0,0,0,0.9)"><h2 class="army">Armies</h2></div>`;
    await openReplay(await makeFile(baseHeader([{ t: 0, key: 'armiesTitle', html }]), frames()));
    const t = document.getElementById('armies-title')!;
    check('T1 in the replay the title is text only', t.childElementCount === 0 && t.textContent === 'Armies', JSON.stringify(t.innerHTML));
    check('T2 the Exit button is reachable', reachable(exitBtn()) === 'self', reachable(exitBtn()));
    w.sim.ui.replays.player.applyPanels();
    exitBtn()?.click();
    await sleep(300);
    check('T3 after Exit the title is the page\'s', t.innerHTML === 'Armies', JSON.stringify(t.innerHTML));
    // Written into the title directly (as an older build's replay could have), then Start
    t.innerHTML = '<b class="overlay">Armies</b>';
    if (!menuShown()) key('Escape');
    await sleep(100);
    document.getElementById('pause-new')!.click(); // New battle: Match setup
    await sleep(100);
    document.getElementById('menu-start')!.click();
    const begun = await startFromIntro();
    await sleep(500);
    check('T4 after Start (and the intro) the title is the page\'s', begun && t.innerHTML === 'Armies', JSON.stringify(t.innerHTML));
  },
  // Fix 5: panel keys only from PANEL_SELECTORS or layout; snapshots in time order
  async keys() {
    for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'nope']) {
      const r = await opens(await makeFile(baseHeader([{ t: 0, key: k, html: 'x' }, { t: 0, key: 'banner', html: 'B' }]), frames()));
      check(`K1 panel key "${k}" is refused`, /damaged/.test(r), r);
    }
    const ok = await opens(await makeFile(baseHeader(['banner', 'armies', 'armiesTitle', 'west', 'east'].map((k) => ({ t: 0, key: k, html: 'x' })).concat([{ t: 0, key: 'layout', html: '{"west":true}' }])), frames()));
    check('K2 every real key opens', ok === 'shown', ok);
    const panels = [
      { t: 5, key: 'banner', html: 'FIVE' },
      { t: 0, key: 'banner', html: 'ZERO' },
      { t: 9, key: 'banner', html: 'NINE' },
      { t: 2, key: 'banner', html: 'TWO' },
    ];
    w.alerts.length = 0;
    await openReplay(await makeFile(baseHeader(panels), frames(40)));
    const p = w.sim.ui.replays.player;
    p.pause();
    p.seek(0);
    p.applyPanels();
    const at0 = document.getElementById('match-banner')!.textContent;
    p.seek(3);
    p.applyPanels();
    const at3 = document.getElementById('match-banner')!.textContent;
    p.seek(6);
    p.applyPanels();
    const at6 = document.getElementById('match-banner')!.textContent;
    check('K3 snapshots out of order are shown in time order', at0 === 'ZERO' && at3 === 'TWO' && at6 === 'FIVE', `${at0} ${at3} ${at6}`);
  },
  // Fix 6: size limits checked before any HTML is parsed; nesting depth capped
  async dos() {
    const big = '<span class="lbl">x</span>'.repeat(Math.ceil(65537 / 26));
    let r = await opens(await makeFile(baseHeader([{ t: 0, key: 'armies', html: big }]), frames()));
    check('D1 a panel over 64 KB is refused', /damaged/.test(r), `${big.length} chars: ${r}`);
    r = await opens(await makeFile(baseHeader([{ t: 0, key: 'armies', html: '<div>'.repeat(300_000) }]), frames()));
    check('D2 300 000 nested divs (the hunt\'s freeze) are refused before parsing', /damaged/.test(r), r);
    const many = Array.from({ length: 100_001 }, (_, i) => ({ t: i / 100, key: 'banner', html: 'x' }));
    r = await opens(await makeFile(baseHeader(many), frames()));
    check('D3 more than 100 000 panel snapshots are refused', /damaged/.test(r), r);
    const fits = '<span class="lbl">x</span>'.repeat(2500);
    r = await opens(await makeFile(baseHeader([{ t: 0, key: 'armies', html: fits }]), frames()));
    check('D4 a 64 KB panel still opens', r === 'shown', `${fits.length} chars: ${r}`);
    const deep = sanitizeHtml('<div>'.repeat(13_000) + 'deep');
    const d = document.createElement('div');
    d.innerHTML = deep;
    let depth = 0;
    for (let el: Element | null = d.firstElementChild; el; el = el.firstElementChild) depth++;
    check('D5 nesting is capped (13 000 nested divs come out at most 32 deep)', depth <= 32 && depth > 0, `depth ${depth}`);
    const real = '<div class="army"><div class="army-head"><span class="west-text">West</span></div><div class="army-row"><span class="lbl">HP</span><div class="bar"><i style="width:50%"></i></div></div></div>';
    check('D6 real panel markup is unchanged', sanitizeHtml(real) === real, sanitizeHtml(real));
  },
  // Fix 7: frame times within a day; a replayed order shows no "?" source
  async frames() {
    const cases: Array<[string, any[], boolean]> = [
      ['t = 1e308', [frame(0), frame(1e308)], false],
      ['t = 86 401 s', [frame(0), frame(86_401)], false],
      ['negative t', [frame(-50), frame(-10)], false],
      ['t = 86 400 s (a day)', [frame(0), frame(86_400)], true],
      ['normal', frames(), true],
    ];
    for (const [name, fs, ok] of cases) {
      const r = await opens(await makeFile(baseHeader([]), fs));
      check(`F1 ${name}: ${ok ? 'opens' : 'refused'}`, ok ? r === 'shown' : /damaged/.test(r), r);
    }
    await openReplay(await makeFile(baseHeader([]), frames()));
    const p = w.sim.ui.replays.player;
    p.pause();
    p.battlefield();
    const hero = p.units().find((u: any) => u.unitType === 1);
    w.sim.ui.hud.showUnit(hero);
    const text = document.getElementById('unit-order')!.textContent ?? '';
    check('F2 a replayed hero order has no "?" source', /^move to /.test(text) && !/\?|null|undefined/.test(text), JSON.stringify(text));
  },
  // Fix 8: a replay opened from the first menu (no run started) goes back to the menu on Exit
  async firstmenu() {
    const ui = w.sim.ui;
    await openReplay(await makeFile(baseHeader([]), frames()));
    check('M1 replay opened from the first menu', !!ui.replays.player && !menuShown());
    exitBtn()!.click();
    await sleep(200);
    check('M2 Exit goes back to the title screen, Continue hidden', frontShown() && document.body.dataset.screen === 'title' && (document.getElementById('menu-continue') as HTMLElement).hidden, `menu ${menuShown()}`);
    const t0 = w.sim.stateManager.getBattlefield().elapsedTime;
    key(' ');
    for (let i = 0; i < 10; i++) {
      engine().loop(performance.now() + 20 * i);
      await sleep(50);
    }
    check('M3 Space does not start the idle default battlefield', engine().isPaused() && w.sim.stateManager.getBattlefield().elapsedTime === t0);
    key('Escape');
    await sleep(100);
    check('M4 Esc keeps the title screen (no run to go back to)', frontShown() && document.body.dataset.screen === 'title');
  },
  // Fix 8: Exit leaves the live run as it was when the replay was opened
  async resume() {
    const ui = w.sim.ui;
    const file = await makeFile(baseHeader([]), frames(60));
    document.getElementById('menu-start')!.click(); // Match setup's Start (You against the rules)
    const begun = await startFromIntro();
    await sleep(500);
    check('R0 a run started (from the intro) and runs', begun && ui.runStarted && !engine().isPaused(), `begun ${begun}, paused ${engine().isPaused()}`);
    key('Escape');
    await sleep(100);
    await openReplay(file);
    check('R1 replay from the menu during a running run: the run waits paused', !!ui.replays.player && engine().isPaused());
    exitBtn()!.click();
    await sleep(200);
    check('R2 Exit: the run goes on', !ui.replays.player && !engine().isPaused() && !menuShown());
    key('Escape');
    await sleep(100);
    await openReplay(file);
    key('Escape');
    await sleep(50);
    key('Escape');
    await sleep(50);
    exitBtn()!.click();
    await sleep(200);
    check('R3 run -> menu -> replay -> Esc, Esc -> Exit: the run goes on', !engine().isPaused() && !menuShown());
    key('Escape');
    await sleep(100);
    await openReplay(file);
    await openReplay(file); // another replay in place of the first
    exitBtn()!.click();
    await sleep(200);
    check('R4 a second replay opened over the first: Exit still resumes the run', !engine().isPaused() && document.querySelectorAll('#replay-bar').length === 0);
    key(' ');
    await sleep(50);
    check('R5 run paused with Space', engine().isPaused());
    key('Escape');
    await sleep(100);
    await openReplay(file);
    exitBtn()!.click();
    await sleep(200);
    check('R6 a paused run stays paused after Exit', engine().isPaused() && !menuShown());
    key(' ');
    await sleep(50);
    key('Escape');
    await sleep(100);
    await openReplay(file);
    key('Escape');
    await sleep(100);
    document.getElementById('pause-new')!.click();
    await sleep(100);
    document.getElementById('menu-start')!.click();
    const begun7 = await startFromIntro();
    await sleep(500);
    check('R7 Start from the menu over a replay: the intro, then the new run runs, the replay is gone', begun7 && !ui.replays.player && !engine().isPaused() && !menuShown() && document.querySelectorAll('#replay-bar').length === 0);
    check('R8 no page errors', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  },
};

(async () => {
  await sleep(500);
  const name = location.hash.slice(1);
  try {
    await scenarios[name]();
  } catch (e) {
    check('scenario ran', false, (e as Error).stack ?? String(e));
  }
  flush();
})();
