// A fake DOM with a small HTML parser (2026-10-12, UI edge-case pass). Unlike ../../fakedom.ts it
// turns innerHTML / outerHTML into a real element tree, so markup that slipped through unescaped
// shows up as elements and attributes a test can look for. Enough for AiPanel, AiRequestLog,
// Hud and index.html: getElementById, querySelector(All) with simple selectors (tag, .class,
// #id, compound, descendant), classList, hidden, details/open with "toggle" events, prepend,
// append, remove, outerHTML replacement, textContent.
// Import first, before any module that touches the DOM. Also blocks the real fetch.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);

export const stats = { innerHtmlWrites: 0, innerHtmlChars: 0, parse: true, writesByKey: new Map<string, number>() };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return named[e.toLowerCase()] ?? m;
  });
}
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

export class FText {
  parent: FElement | null = null;
  nodeType = 3;
  constructor(public text: string) {}
  get textContent() { return this.text; }
  remove() { this.parent?.removeChild(this); }
}

type FNode = FElement | FText;

class ClassList {
  constructor(private el: FElement) {}
  private get list() { return (this.el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean); }
  private set list(v: string[]) { this.el.setAttribute('class', v.join(' ')); }
  contains(c: string) { return this.list.includes(c); }
  add(...cs: string[]) { const l = this.list; for (const c of cs) if (!l.includes(c)) l.push(c); this.list = l; }
  remove(...cs: string[]) { this.list = this.list.filter((c) => !cs.includes(c)); }
  toggle(c: string, force?: boolean) {
    const on = force ?? !this.contains(c);
    if (on) this.add(c); else this.remove(c);
    return on;
  }
}

export class FElement extends EventTarget {
  nodeType = 1;
  parent: FElement | null = null;
  childNodes: FNode[] = [];
  attrs = new Map<string, string>();
  style: Record<string, string> = {};
  classList = new ClassList(this);
  key = ''; // for counting innerHTML writes per element
  constructor(public tagName: string) { super(); this.tagName = tagName.toLowerCase(); }

  getAttribute(n: string) { return this.attrs.has(n) ? this.attrs.get(n)! : null; }
  setAttribute(n: string, v: string) { this.attrs.set(n.toLowerCase(), String(v)); }
  hasAttribute(n: string) { return this.attrs.has(n); }
  removeAttribute(n: string) { this.attrs.delete(n); }
  get id() { return this.getAttribute('id') ?? ''; }
  set id(v: string) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(v: string) { this.setAttribute('class', v); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v: boolean) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  // details: `open` as an attribute; setting it fires "toggle" when it changes (a browser fires it
  // a moment later; here at once)
  get open() { return this.hasAttribute('open'); }
  set open(v: boolean) {
    const was = this.open;
    if (v) this.setAttribute('open', ''); else this.removeAttribute('open');
    if (was !== !!v) this.dispatchEvent(new Event('toggle'));
  }
  get href() { return this.getAttribute('href') ?? ''; }
  set href(v: string) { this.setAttribute('href', v); }
  get download() { return this.getAttribute('download') ?? ''; }
  set download(v: string) { this.setAttribute('download', v); }
  click() { this.dispatchEvent(new Event('click')); }
  // data-* attributes, as element.dataset
  get dataset(): Record<string, string | undefined> {
    const el = this;
    const attr = (k: string) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_t, k) => (typeof k === 'string' ? el.getAttribute(attr(k)) ?? undefined : undefined),
      set: (_t, k, v) => { el.setAttribute(attr(String(k)), String(v)); return true; },
    });
  }
  get value(): string { return this.getAttribute('value') ?? ''; }
  set value(v: string) { this.setAttribute('value', String(v)); }

  get children(): FElement[] { return this.childNodes.filter((n): n is FElement => n instanceof FElement); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0] ?? null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] ?? null; }
  get parentElement() { return this.parent; }

  appendChild<T extends FNode>(n: T): T { n.parent?.removeChild(n); n.parent = this; this.childNodes.push(n); return n; }
  append(...ns: FNode[]) { for (const n of ns) this.appendChild(n); }
  add(n: FElement) { this.appendChild(n); } // <select>.add(option)
  get options() { return this.children.filter((c) => c.tagName === 'option'); }
  prepend(...ns: FNode[]) { for (const n of [...ns].reverse()) { n.parent?.removeChild(n); n.parent = this; this.childNodes.unshift(n); } }
  removeChild(n: FNode) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parent = null; return n; }
  remove() { this.parent?.removeChild(this); }

  get textContent(): string { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(t: string) {
    for (const n of this.childNodes) n.parent = null;
    this.childNodes = [];
    if (t !== '' && t !== null && t !== undefined) this.appendChild(new FText(String(t)));
  }
  get innerText() { return this.textContent; }

  get innerHTML(): string { return this.childNodes.map(serialize).join(''); }
  set innerHTML(html: string) {
    stats.innerHtmlWrites++;
    stats.innerHtmlChars += html.length;
    if (this.key) stats.writesByKey.set(this.key, (stats.writesByKey.get(this.key) ?? 0) + 1);
    for (const n of this.childNodes) n.parent = null;
    this.childNodes = [];
    if (!stats.parse) { this.appendChild(new FText(html)); return; } // perf mode: no parsing
    for (const n of parseHtml(html, this.tagName)) this.appendChild(n);
  }
  get outerHTML(): string { return serialize(this); }
  set outerHTML(html: string) {
    const p = this.parent;
    if (!p) throw new Error('outerHTML on an element without a parent');
    const i = p.childNodes.indexOf(this);
    const nodes = parseHtml(html, p.tagName);
    p.childNodes.splice(i, 1, ...nodes);
    for (const n of nodes) n.parent = p;
    this.parent = null;
  }

  // Selectors: comma lists of descendant chains of compound selectors (tag, #id, .class, [attr])
  querySelectorAll(sel: string): FElement[] {
    const out: FElement[] = [];
    const groups = sel.split(',').map((s) => s.trim().split(/\s+/).map(parseCompound));
    const walk = (el: FElement) => {
      for (const c of el.children) {
        if (groups.some((chain) => matchesChain(c, chain, this))) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FElement | null { return this.querySelectorAll(sel)[0] ?? null; }
  getElementById(id: string): FElement | null { return this.querySelectorAll(`#${id}`)[0] ?? null; }
  getElementsByTagName(t: string) { return this.querySelectorAll(t); }
  matches(sel: string) { return sel.split(',').some((s) => matchesChain(this, s.trim().split(/\s+/).map(parseCompound), null)); }
  closest(sel: string): FElement | null { let e: FElement | null = this; while (e) { if (e.matches(sel)) return e; e = e.parent; } return null; }
  // Layout values a browser would compute
  get clientWidth() { return 1000; }
  get clientHeight() { return 800; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }; }
  getContext() { return new Proxy({}, { get: () => () => ({}) }); }
  focus() {}
  blur() {}
}

interface Compound { tag?: string; id?: string; classes: string[]; attrs: string[] }
function parseCompound(s: string): Compound {
  const c: Compound = { classes: [], attrs: [] };
  const re = /([#.]?)([\w-]+)|\[([\w-]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[3]) c.attrs.push(m[3]);
    else if (m[1] === '#') c.id = m[2];
    else if (m[1] === '.') c.classes.push(m[2]);
    else c.tag = m[2].toLowerCase();
  }
  return c;
}
function matchesCompound(el: FElement, c: Compound): boolean {
  if (c.tag && el.tagName !== c.tag) return false;
  if (c.id && el.id !== c.id) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const a of c.attrs) if (!el.hasAttribute(a)) return false;
  return true;
}
function matchesChain(el: FElement, chain: Compound[], root: FElement | null): boolean {
  if (!matchesCompound(el, chain[chain.length - 1])) return false;
  let i = chain.length - 2;
  let p = el.parent;
  while (i >= 0 && p && p !== root) {
    if (matchesCompound(p, chain[i])) i--;
    p = p.parent;
  }
  return i < 0;
}

function serialize(n: FNode): string {
  if (n instanceof FText) return escText(n.text);
  const attrs = [...n.attrs].map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('');
  if (VOID.has(n.tagName)) return `<${n.tagName}${attrs}>`;
  return `<${n.tagName}${attrs}>${n.childNodes.map(serialize).join('')}</${n.tagName}>`;
}

// A forgiving parser in the spirit of the browser's: an end tag closes the nearest open element
// of that name (and everything opened inside it), a stray end tag is dropped, void elements have
// no children, script/style/textarea/title hold raw text.
export function parseHtml(html: string, _context = 'div'): FNode[] {
  const root = new FElement('#fragment');
  const stack: FElement[] = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  const pushText = (t: string) => { if (t) top().appendChild(new FText(decode(t))); };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { pushText(html.slice(i)); break; }
    pushText(html.slice(i, lt));
    i = lt;
    if (html.startsWith('<!--', i)) { const e = html.indexOf('-->', i + 4); i = e < 0 ? html.length : e + 3; continue; }
    if (/^<![a-z]/i.test(html.slice(i, i + 3))) { const e = html.indexOf('>', i); i = e < 0 ? html.length : e + 1; continue; }
    const end = /^<\/([a-zA-Z][\w-]*)\s*>/.exec(html.slice(i));
    if (end) {
      const name = end[1].toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].tagName === name) { stack.length = k; break; }
      i += end[0].length;
      continue;
    }
    const open = /^<([a-zA-Z][\w-]*)/.exec(html.slice(i));
    if (!open) { pushText('<'); i++; continue; } // a "<" that starts no tag is text
    const el = new FElement(open[1]);
    i += open[0].length;
    // attributes
    const attrRe = /^\s*([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/;
    let selfClose = false;
    for (;;) {
      const rest = html.slice(i);
      const close = /^\s*(\/?)>/.exec(rest);
      if (close) { selfClose = close[1] === '/'; i += close[0].length; break; }
      const a = attrRe.exec(rest);
      if (!a) { i = html.length; break; }
      el.attrs.set(a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? ''));
      i += a[0].length;
    }
    top().appendChild(el);
    if (RAW.has(el.tagName)) {
      const close = html.toLowerCase().indexOf(`</${el.tagName}`, i);
      const text = html.slice(i, close < 0 ? html.length : close);
      if (text) el.appendChild(new FText(el.tagName === 'textarea' || el.tagName === 'title' ? decode(text) : text));
      i = close < 0 ? html.length : html.indexOf('>', close) + 1;
      continue;
    }
    if (!VOID.has(el.tagName) && !selfClose) stack.push(el);
  }
  const nodes = root.childNodes.slice();
  for (const n of nodes) n.parent = null;
  return nodes;
}

// Every element below `root`
export function allElements(root: FElement): FElement[] {
  const out: FElement[] = [];
  const walk = (e: FElement) => { for (const c of e.children) { out.push(c); walk(c); } };
  walk(root);
  return out;
}

class FDocument extends FElement {
  body: FElement;
  head: FElement;
  documentElement: FElement;
  constructor() {
    super('#document');
    this.documentElement = this.appendChild(new FElement('html'));
    this.head = this.documentElement.appendChild(new FElement('head'));
    this.body = this.documentElement.appendChild(new FElement('body'));
  }
  createElement(tag: string) { return new FElement(tag); }
  createTextNode(t: string) { return new FText(t); }
  // Loads a page: the <body> of `html` becomes the document's body
  load(html: string) {
    const nodes = parseHtml(html);
    const find = (ns: FNode[], tag: string): FElement | null => {
      for (const n of ns) if (n instanceof FElement) { if (n.tagName === tag) return n; const f = find(n.childNodes, tag); if (f) return f; }
      return null;
    };
    const body = find(nodes, 'body');
    this.body.textContent = '';
    for (const n of (body ? body.childNodes : nodes).slice()) this.body.appendChild(n);
  }
}

export const doc = new FDocument();
const g = globalThis as any;
g.document = doc;
g.window = g;
g.HTMLElement = FElement;
const win = new EventTarget();
g.addEventListener = win.addEventListener.bind(win);
g.removeEventListener = win.removeEventListener.bind(win);
g.dispatchEvent = win.dispatchEvent.bind(win);
g.HTMLDetailsElement = FElement;
g.requestAnimationFrame ??= () => 0;
g.cancelAnimationFrame ??= () => {};
g.__APP_VERSION__ = 'test';
// Never reach a real service: any fetch that is not a test's own fake throws
g.fetch = () => { throw new Error('real fetch blocked in tests'); };
