// index.html vs the code (2026-10-12): every id and selector the UI code looks up exists in
// index.html (the old #ai-section / #ai-body / #ai-log were removed on 2026-10-11), and the real
// UIController starts on the page without throwing: construction, the 100 ms refresh, a Battle
// start with Jev + LLM on both sides, a restart, a start with one AI side. The AI services are a
// fake global fetch that answers /api/jev and /api/llm in-process (nothing leaves the machine).
import { doc, check, done, json, jevAnswer, settle, REPO, allElements, FElement } from './lib';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// ---------- static: ids and selectors in the source vs index.html ----------
const files: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
walk(`${REPO}/src`);
const ids = new Map<string, string>();
const sels = new Map<string, string>();
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const short = f.replace(`${REPO}/`, '');
  for (const m of src.matchAll(/getElementById\(\s*(['"`])([^'"`]+)\1/g)) {
    const id = m[2];
    if (id.includes('${side}')) for (const s of ['west', 'east']) ids.set(id.replace('${side}', s), short);
    else if (!id.includes('${')) ids.set(id, short);
  }
  for (const m of src.matchAll(/querySelector(?:All)?\(\s*(['"`])([^'"`]+)\1/g)) sels.set(m[2], short);
}
// ids passed as constructor arguments (Renderer('battleCanvas'), InputHandler(...), ...)
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/new (?:Renderer|MinimapRenderer|InputHandler)\(\s*'([^']+)'/g)) ids.set(m[1], f.replace(`${REPO}/`, ''));
}
const missing = [...ids].filter(([id]) => !doc.getElementById(id)).map(([id, f]) => `#${id} (${f})`);
check(`every id looked up in src exists in index.html (${ids.size} ids)`, missing.length === 0, missing.join(', '));
const old = ['ai-section', 'ai-body', 'ai-log'].filter((id) => ids.has(id) || doc.getElementById(id));
check('removed ids (#ai-section, #ai-body, #ai-log) neither looked up nor in the page', old.length === 0, old.join(', '));
const cols = ['west', 'east'].map((s) => doc.getElementById(`ai-col-${s}`)!);
for (const sel of ['.ai-col-main', '.ai-log-list', '.ai-log-count'])
  check(`each AI column has ${sel}`, cols.every((c) => c.querySelectorAll(sel).length === 1));
check('the AI columns are inside #side-panel and hidden at load', cols.every((c) => c.closest('#side-panel') && c.hidden));
// selectors looked up on index.html elements (others are run on HTML the code builds itself)
const generated = new Set(['summary', 'pre', '.ai-x-body', 'button', 'button.active', '[data-act="restart"]', '[data-act="menu"]', '[data-act="log"]']);
const unknownSel = [...sels].filter(([s]) => !generated.has(s) && doc.querySelectorAll(s).length === 0).map(([s, f]) => `${s} (${f})`);
check('every other selector matches something in index.html', unknownSel.length === 0, unknownSel.join(', '));
// CSS: classes the panels write must have rules (cosmetic)
const css = readFileSync(`${REPO}/src/ui/layout.css`, 'utf8') + readFileSync(`${REPO}/src/ui/theme.css`, 'utf8');
const used = new Set<string>();
for (const f of ['src/ui/AiPanel.ts', 'src/ui/AiRequestLog.ts']) for (const m of readFileSync(`${REPO}/${f}`, 'utf8').matchAll(/class="([^"$]+)"/g)) for (const c of m[1].split(/\s+/)) if (c) used.add(c);
const noRule = [...used].filter((c) => !new RegExp(`\\.${c.replace(/[-]/g, '\\-')}(?![\\w-])`).test(css));
console.log(`INFO  classes written by the AI panels without a CSS rule: ${noRule.join(', ') || 'none'}`);

// ---------- dynamic: the real UIController on index.html ----------
const g = globalThis as any;
const intervals: Array<() => void> = [];
g.setInterval = (fn: () => void) => { intervals.push(fn); return intervals.length; };
g.ResizeObserver = class { constructor(private cb: () => void) {} observe() {} disconnect() {} };
g.alert = () => {};
g.Option = class extends FElement { constructor(text = '', value = '') { super('option'); this.textContent = text; this.value = value; } };
let jevCalls = 0;
let llmCalls = 0;
g.fetch = async (url: string, init: any) => {
  if (/\/api\/jev$/.test(String(url))) { jevCalls++; return json(jevAnswer(JSON.parse(init.body))); }
  if (/\/api\/llm$/.test(String(url))) { llmCalls++; return json({ text: JSON.stringify({ situation: 's', stance: 'aggressive', plan: 'p', orders: [{ hero: 1, command: 'attack', reason: 'r' }] }) }); }
  throw new Error(`blocked: ${url}`);
};
const viewDefaults: Record<string, unknown> = { getViewSize: { width: 1000, height: 800 }, getCamera: { x: 0, y: 0, zoom: 5 }, isEffectsEnabled: true, getBarsMode: 'smart', getTerrainArt: null, getSpeed: 1 };
const stub: any = new Proxy({}, { get: (_t, k) => () => viewDefaults[k as string] });

(async () => {
  const { StateManager } = await import('../../../../src/state/StateManager');
  const { SimulationEngine } = await import('../../../../src/engine/SimulationEngine');
  const { UIController } = await import('../../../../src/ui/UIController');
  const { DEFAULT_CONFIG } = await import('../../../../src/types/types');
  let ui: any;
  let err = '';
  const sm = new StateManager();
  const engine: any = new SimulationEngine(sm, stub, stub);
  try {
    ui = new UIController(engine, sm, stub, stub);
    sm.reset(DEFAULT_CONFIG);
    engine.applyConfig(DEFAULT_CONFIG);
    engine.start();
    engine.pause();
    for (const f of intervals) f();
  } catch (e) { err = String((e as Error).stack ?? e); }
  check('UIController starts on index.html and refreshes without throwing', !err && intervals.length > 0, err.split('\n').slice(0, 3).join(' | '));
  if (!ui) return done();

  // Battle, Jev + LLM on both sides, from the menu
  const step = async (seconds: number) => {
    const bf = sm.getBattlefield();
    for (let t = 0; t < seconds; t += 0.1) {
      if (!engine.isPaused() && !engine.isWaitingForAI() && !engine.getResult()) { engine.update(0.1); bf.elapsedTime += 0.1; }
      await settle(2);
      for (const f of intervals) f();
    }
  };
  const start = async (west: string, east: string) => {
    for (const t of ['tab-default', 'tab-custom', 'tab-stress', 'tab-battle']) doc.getElementById(t)!.classList.toggle('active', t === 'tab-battle');
    ui.setOptActive('cfg-west', west);
    ui.setOptActive('cfg-opponent', east);
    ui.setOptActive('cfg-west-model', 'haiku');
    ui.setOptActive('cfg-east-model', 'opus');
    doc.getElementById('cfg-warriors')!.value = '60';
    doc.getElementById('menu-start')!.click();
    await settle(2);
    doc.getElementById('loading-overlay')!.click(); // skip the loading screen
    for (let i = 0; i < 50 && engine.isPaused(); i++) { await new Promise((r) => setTimeout(r, 20)); doc.getElementById('loading-overlay')!.click(); }
  };
  const sidePanel = doc.getElementById('side-panel')!;
  const list = (s: string) => doc.getElementById(`ai-col-${s}`)!.querySelector('.ai-log-list')!;
  try {
    await start('jev+llm', 'jev+llm');
    await step(6);
  } catch (e) { err = String((e as Error).stack ?? e); }
  check('Battle start, Jev + LLM both sides: no exception', !err, err.split('\n').slice(0, 3).join(' | '));
  check('both AI columns shown, two columns', !cols[0].hidden && !cols[1].hidden && sidePanel.classList.contains('ai-two'), sidePanel.className);
  check('requests went to the fake services only', jevCalls > 0 && llmCalls > 0, `jev ${jevCalls}, llm ${llmCalls}`);
  const nW = list('west').childElementCount;
  check('request logs filled', nW > 0 && list('east').childElementCount > 0, `west ${nW}, east ${list('east').childElementCount}`);
  check('Log button shown', !doc.getElementById('btn-log')!.hidden);

  // Restart (R button): new controllers, logs start empty
  try {
    doc.getElementById('btn-restart')!.click();
    for (const f of intervals) f();
  } catch (e) { err = String((e as Error).stack ?? e); }
  check('restart: no exception, logs cleared', !err && list('west').childElementCount === 0, err || `${list('west').childElementCount} entries`);

  // Back to the menu, one AI side
  try {
    await start('none', 'llm');
    await step(2);
  } catch (e) { err = String((e as Error).stack ?? e); }
  check('start with east LLM only: west column hidden, one column', !err && cols[0].hidden && !cols[1].hidden && !sidePanel.classList.contains('ai-two'), err || sidePanel.className);
  const eastWho = cols[1].querySelector('.army-who')?.textContent;
  check('east header names the layers of this match', eastWho === 'LLM Opus', eastWho);

  // A non-battle start: no AI columns
  try {
    for (const t of ['tab-default', 'tab-custom', 'tab-stress', 'tab-battle']) doc.getElementById(t)!.classList.toggle('active', t === 'tab-default');
    doc.getElementById('menu-start')!.click();
    await settle(2);
    for (let i = 0; i < 50 && engine.isPaused(); i++) { await new Promise((r) => setTimeout(r, 20)); doc.getElementById('loading-overlay')!.click(); }
    for (const f of intervals) f();
  } catch (e) { err = String((e as Error).stack ?? e); }
  check('classic start: no AI columns, Log button hidden', !err && cols.every((c) => c.hidden) && doc.getElementById('btn-log')!.hidden && !sidePanel.classList.contains('ai-two'), err || sidePanel.className);
  const stray = allElements(doc.body).filter((e) => e.tagName === 'img' && !e.closest('#help-table'));
  check('no stray images in the page', stray.length === 0, `${stray.length}`);
  done();
  process.exit(0);
})();
