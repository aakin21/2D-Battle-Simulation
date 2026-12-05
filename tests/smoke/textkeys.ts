// CASES 23.5 (fixed 2026-11-21): the page's keyboard shortcuts and the menu's text fields, in the
// real app on index.html in headless Chrome (textkeys.sh builds and runs it). A character typed
// into a text field stays with the field (no preventDefault, no shortcut); on the page, buttons,
// sliders and the drop-down, Space, +, =, -, r and R are shortcuts as before. Real elements, real
// focus and the app's own InputHandler (window.sim in a DEV build). Each key is a KeyboardEvent
// sent to the focused element, as a browser sends a key press, bubbling up to the window.
// Synthetic events type nothing, so what is checked is what decides whether a real key types:
// its default not prevented and no shortcut called. No AI layer is started.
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
window.alert = (m: string) => errors.push(`alert: ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const $ = (id: string) => document.getElementById(id) as HTMLElement;

const KEYS = ['-', 'r', 'R', ' ', '+', '='];
const shown = (keys: string[]) => JSON.stringify(keys.join(''));
let seen: string[] = [];

// A key press on the focused element (the body when nothing is focused)
function press(key: string, init: KeyboardEventInit = {}) {
  seen = [];
  const target = document.activeElement ?? document.body;
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(ev);
  return { prevented: ev.defaultPrevented, shortcut: seen.slice(), ev };
}
// Every key in turn: which were prevented, which reached the shortcuts
function pressAll(keys: string[], init: KeyboardEventInit = {}) {
  const prevented: string[] = [];
  const shortcut: string[] = [];
  for (const k of keys) {
    const r = press(k, init);
    if (r.prevented) prevented.push(k);
    shortcut.push(...r.shortcut);
  }
  return { prevented, shortcut };
}
const focus = (el: HTMLElement) => {
  el.focus();
  return document.activeElement === el;
};
const label = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el instanceof HTMLInputElement ? `[${el.type}]` : ''}`;
// Text fields as the fix defines them, read from the page itself
const TEXT_TYPES = ['text', 'search', 'url', 'number', 'password', 'email', 'tel'];
const isTextField = (el: Element) =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable) || (el instanceof HTMLInputElement && TEXT_TYPES.includes(el.type));
const choose = (groupId: string, val: string) => ($(groupId).querySelector(`button[data-val="${val}"]`) as HTMLElement).click();
// Starts the battle from the match intro (2026-11-22, CASES 37: it waits for the player): once it
// is shown, Enter on the focused element (the intro has the focus), then until it is gone. Whether
// it was shown, the key taken (prevented) and it went
async function startFromIntro(): Promise<boolean> {
  const intro = $('loading-overlay');
  const shown = () => getComputedStyle(intro).display !== 'none' && !intro.classList.contains('fading');
  for (let i = 0; i < 100 && !shown(); i++) await sleep(100);
  if (!shown()) return false;
  const taken = press('Enter').prevented;
  for (let i = 0; i < 100 && getComputedStyle(intro).display !== 'none'; i++) await sleep(100);
  return taken && getComputedStyle(intro).display === 'none';
}

// A field takes every key: nothing prevented, no shortcut
function takes(el: HTMLElement, name: string, keys = KEYS) {
  const focused = focus(el);
  const r = pressAll(keys);
  check(`${name}: ${shown(keys)} typed there are text, not shortcuts`, focused && r.prevented.length === 0 && r.shortcut.length === 0, `focused ${focused}, prevented ${shown(r.prevented)}, shortcuts ${shown(r.shortcut)}`);
}
// On this element every key is a shortcut, as before: prevented and passed on
function shortcuts(el: HTMLElement | null, name: string, keys = KEYS) {
  const focused = el ? focus(el) : ((document.activeElement as HTMLElement | null)?.blur(), document.activeElement === document.body);
  const r = pressAll(keys);
  check(`${name}: ${shown(keys)} are shortcuts (prevented and passed on)`, focused && r.prevented.join('') === keys.join('') && r.shortcut.join('') === keys.join(''), `focused ${focused}, prevented ${shown(r.prevented)}, shortcuts ${shown(r.shortcut)}`);
}

(async () => {
  await sleep(500);
  try {
    const ui = w.sim.ui;
    ui.inputHandler.onKeyDown((k: string) => seen.push(k));

    // ===== The page's text fields =====
    // This dev page's own AI server says it runs everything (2026-11-22: Match setup asks it once,
    // GET /api/bridge; here answered in the page, the page being a file), so Codex's and Gemini's
    // name fields are offered too
    const realFetch = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === '/api/bridge'
        ? Promise.resolve(new Response(JSON.stringify({ bridge: false, version: '1.1.0', llm: { claude: true, codex: { available: true }, gemini: true, openrouter: true, local: { url: 'http://localhost:11434', models: ['qwen3:14b'] }, custom: [] } }), { status: 200 }))
        : realFetch(input, init)) as typeof fetch;
    $('title-battle').click(); // the title screen first (2026-11-22), then Match setup (Battle, CASES 39)
    await sleep(100);
    const all = [...document.querySelectorAll('input, textarea, [contenteditable]')];
    const text = all.filter(isTextField).map((el) => el.id);
    const expected = ['cfg-west-router-id', 'cfg-west-local-id', 'cfg-west-codex-id', 'cfg-west-gemini-id', 'cfg-east-router-id', 'cfg-east-local-id', 'cfg-east-codex-id', 'cfg-east-gemini-id', 'cfg-warriors-num', 'sb-warriors-num'];
    check('F0 the page\'s text fields are both sides\' OpenRouter id, local name, Codex and Gemini model names (2026-11-22) and the soldiers and warriors numbers (no textarea or contenteditable); its other inputs are the replay file picker and three sliders', JSON.stringify(text) === JSON.stringify(expected) && all.filter((el) => !isTextField(el)).map(label).join() === 'input#menu-replay-file[file],input#cfg-warriors[range],input#sb-warriors[range],input#cfg-wave-slider[range]', all.map(label).join(', '));

    // A side's model list: an item picked as the mouse picks it
    const pick = (side: string, label: string) => {
      ($(`cfg-${side}-model`).querySelector('.dd-button') as HTMLElement).click();
      ([...$(`cfg-${side}-model`).querySelectorAll('.dd-item')].find((i) => i.textContent === label) as HTMLElement).click();
    };
    // Both sides LLM (this dev page's AI server) with an OpenRouter id typed: the id fields are shown
    choose('cfg-west', 'llm');
    choose('cfg-opponent', 'llm');
    for (const side of ['west', 'east']) pick(side, 'Other model id…');
    takes($('cfg-warriors-num'), 'F1 warriors number field');
    for (const side of ['west', 'east']) takes($(`cfg-${side}-router-id`), `F2 ${side} OpenRouter id field`, [...KEYS, ...'openai/gpt-r1:free']);
    // The drop-down's button stays a button (Space opens its list, so it is left out here)
    shortcuts($('cfg-west-model').querySelector('.dd-button'), 'F3 the model list\'s button', ['-', 'r', 'R', '+', '=']);
    for (const side of ['west', 'east']) {
      pick(side, 'Other name…');
      takes($(`cfg-${side}-local-id`), `F4 ${side} local model name field`, [...KEYS, ...'deepseek-r1:14b']);
    }
    // 2026-11-22: Codex's and Gemini's model names
    for (const side of ['west', 'east']) {
      pick(side, 'A Codex model by name…');
      takes($(`cfg-${side}-codex-id`), `F5 ${side} Codex model name field`, [...KEYS, ...'gpt-6.1-sol']);
      pick(side, 'Other Gemini model…');
      takes($(`cfg-${side}-gemini-id`), `F6 ${side} Gemini model name field`, [...KEYS, ...'gemini-4.1-pro']);
    }
    pick('west', 'Other name…');

    // Named keys in a text field reach the page as before (Esc goes back one screen, or opens or
    // closes the pause menu)
    focus($('cfg-west-local-id'));
    const named = ['Escape', 'Enter', 'Tab', 'Backspace', 'ArrowLeft'].map((k) => press(k));
    check('N1 Esc, Enter, Tab, Backspace, arrows in a text field still reach the shortcuts, not prevented', named.map((r) => r.shortcut.join()).join() === 'Escape,Enter,Tab,Backspace,ArrowLeft' && named.every((r) => !r.prevented), JSON.stringify(named.map((r) => [r.shortcut, r.prevented])));
    // That Esc went back one screen (2026-11-22: Match setup to the title screen); back to Match setup
    $('title-battle').click();

    // ===== Everywhere else, as before =====
    shortcuts(null, 'P1 nothing focused (the body)');
    shortcuts($('menu-start'), 'P2 a button (Start)');
    shortcuts($('cfg-objective').querySelector('button'), 'P3 a button of a button group (the objective)');
    shortcuts($('cfg-warriors'), 'P4 the warriors range slider');

    // ===== Cmd / Ctrl / AltGr and held keys, unchanged =====
    for (const [where, el] of [['a text field', $('cfg-west-local-id')], ['the body', null]] as const) {
      if (el) focus(el); else (document.activeElement as HTMLElement | null)?.blur();
      const ctrl = pressAll(KEYS, { ctrlKey: true });
      const meta = pressAll(KEYS, { metaKey: true });
      check(`C1 Ctrl and Cmd combos in ${where} are left to the browser (nothing prevented, no shortcut)`, ctrl.prevented.length + ctrl.shortcut.length + meta.prevented.length + meta.shortcut.length === 0, JSON.stringify({ ctrl, meta }));
    }
    focus($('cfg-west-local-id'));
    const altgrField = pressAll(KEYS, { ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit);
    (document.activeElement as HTMLElement).blur();
    const altgrBody = pressAll(KEYS, { ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit);
    const altgrState = press('-', { ctrlKey: true, modifierAltGraph: true } as KeyboardEventInit).ev.getModifierState('AltGraph');
    check('C2 AltGr (Ctrl+Alt) characters: typed in a text field; on the body still shortcuts, as before', altgrState && altgrField.prevented.length + altgrField.shortcut.length === 0 && altgrBody.prevented.join('') === KEYS.join('') && altgrBody.shortcut.join('') === KEYS.join(''), `AltGraph state ${altgrState}, field ${JSON.stringify(altgrField)}, body ${JSON.stringify(altgrBody)}`);

    focus($('cfg-west-local-id'));
    const heldField = pressAll(KEYS, { repeat: true });
    const heldEsc = press('Escape', { repeat: true });
    check('H1 held keys in a text field: typed again (not prevented), no shortcut; a held Esc acts once, as before', heldField.prevented.length + heldField.shortcut.length === 0 && !heldEsc.prevented && heldEsc.shortcut.length === 0, JSON.stringify({ heldField, esc: [heldEsc.prevented, heldEsc.shortcut] }));
    (document.activeElement as HTMLElement).blur();
    const heldBody = pressAll(KEYS, { repeat: true });
    check('H2 held keys on the body: all prevented, only +, = and - act again, as before', heldBody.prevented.join('') === KEYS.join('') && heldBody.shortcut.join('') === '-+=', JSON.stringify(heldBody));

    // ===== Which elements count, as the browser reads them =====
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:0;top:0;z-index:9999';
    document.body.appendChild(box);
    const make = (html: string) => {
      box.innerHTML = html;
      return box.firstElementChild as HTMLElement;
    };
    const textLike = ['<input>', '<input type="TEXT">', '<input type="bogus">', ...TEXT_TYPES.map((t) => `<input type="${t}">`), '<textarea></textarea>', '<div contenteditable="true">x</div>', '<div contenteditable="plaintext-only">x</div>'];
    for (const html of textLike) takes(make(html), `E1 ${html}`);
    const notText = ['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].map((t) => `<input type="${t}">`).concat(['<button>b</button>', '<div tabindex="0">x</div>', '<div contenteditable="false" tabindex="0">x</div>']);
    for (const html of notText) shortcuts(make(html), `E2 ${html}`);
    box.remove();

    // ===== The shortcuts still act on the run =====
    choose('cfg-west', 'none');
    choose('cfg-opponent', 'none');
    $('tab-default').click();
    $('sandbox-start').click(); // the Sandbox's Classic
    const begun = await startFromIntro();
    (document.activeElement as HTMLElement | null)?.blur();
    const engine = w.sim.engine;
    const running = !engine.isPaused();
    press(' ');
    const paused = engine.isPaused();
    press(' ');
    const speed0 = engine.getSpeed();
    press('+');
    const faster = engine.getSpeed();
    press('-');
    const back = engine.getSpeed();
    check('S1 in the run (started from the intro with Enter), Space on the body pauses and resumes, + and - change the speed', begun && running && paused && !engine.isPaused() && faster > speed0 && back === speed0, `begun ${begun}, running ${running}, paused ${paused}, speed ${speed0} → ${faster} → ${back}`);
    check('S2 no page errors', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  } catch (e) {
    check('suite ran', false, (e as Error).stack ?? String(e));
  }
  flush();
})();
