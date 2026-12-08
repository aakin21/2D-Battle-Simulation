// 2026-10-23 security fix: the replay panels' sanitizer (Replay.ts sanitizeHtml) in a real
// browser (headless Chrome, run by sec-sanitize.sh). Every hostile panel HTML is cleaned, put in
// the page with innerHTML (as ReplayPlayer.showPanel does) and must run no script and load
// nothing; what comes out has only allowed elements and attributes, parses back to the same
// markup and is cleaned to itself again. The real panels (out/sec-panels.json from sec-panels-dump.ts)
// come out unchanged. Repro of hunt-1022/ui/mxss.html and replay-xss.ts.
import { sanitizeHtml, encodeReplay, decodeReplay, REPLAY_FORMAT } from '../../src/replay/Replay';
import panels from './out/sec-panels.json';

const w = window as any;
w.fired = [];
const fire = (k: string) => `fired.push('${k}')`;
const vectors: Record<string, string> = {
  noscript_xmp: `<noscript><xmp></noscript><img src=x onerror="${fire('xmp')}"></xmp></noscript>`,
  noscript_noembed: `<noscript><noembed></noscript><img src=x onerror="${fire('noembed')}"></noembed></noscript>`,
  noscript_noframes: `<noscript><noframes></noscript><img src=x onerror="${fire('noframes')}"></noframes></noscript>`,
  noscript_iframe: `<noscript><iframe></noscript><img src=x onerror="${fire('niframe')}"></iframe></noscript>`,
  noscript_style: `<noscript><style></noscript><img src=x onerror="${fire('nstyle')}"></style></noscript>`,
  noscript_title_attr: `<noscript><p title="</noscript><img src=x onerror=${fire('nattr')}>"></p></noscript>`,
  xmp_plain: `<xmp><img src=x onerror="${fire('xmp2')}"></xmp>`,
  textarea: `<textarea></textarea><img src=x onerror="${fire('ta')}">`,
  template: `<template><img src=x onerror="${fire('tpl')}"></template>`,
  plain_img: `<img src=x onerror="${fire('plain')}">`,
  script: `<script>${fire('script')}</script>`,
  details: `<details open ontoggle="${fire('details')}">x</details>`,
  div_on: `<div onmouseover="${fire('div')}" class="a" onclick=x>hi</div>`,
  math: `<math><mtext><table><mglyph><style><img src=x onerror="${fire('math')}">`,
  math2: `<math><mi><mglyph><svg><mtext><textarea><path id="</textarea><img onerror='${fire('math2')}' src=1>"></path></textarea></mtext></svg></mglyph></mi></math>`,
  svg: `<svg><style><img src=x onerror="${fire('svg')}"></style></svg>`,
  svg_onload: `<svg onload="${fire('svgload')}"></svg>`,
  form_input: `<form><input type=image src=/leak-input.png onfocus="${fire('input')}" autofocus></form>`,
  video_poster: `<video poster="/leak-poster.png"></video>`,
  audio: `<audio src=x onerror="${fire('audio')}"></audio>`,
  table_bg: `<table background="/leak-tablebg.png"><tr><td background="/leak-td.png">a</td></tr></table>`,
  css_escape: `<div style="width:9px;height:9px;background:\\75 rl(/leak-cssesc.png)"></div>`,
  image_set: `<div style="width:9px;height:9px;background-image:image-set('/leak-imageset.png' 1x)"></div>`,
  css_url: `<div style="width:9px;height:9px;background:url(/leak-url.png)"></div>`,
  css_comment: `<div style="width:9px;height:9px;background:u/**/rl(/leak-comment.png)"></div>`,
  css_import: `<div style="@import '/leak-import.css'"></div>`,
  link: `<a href="javascript:${fire('a')}">x</a><link rel=stylesheet href=/leak-link.css>`,
  iframe: `<iframe srcdoc="<script>parent.fired.push('srcdoc')</script>"></iframe>`,
  object: `<object data="/leak-object.png"></object><embed src="/leak-embed.png">`,
  base_meta: `<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=javascript:${fire('meta')}">`,
  comment: `<!--><img src=x onerror="${fire('comment')}">-->`,
  cdata: `<![CDATA[><img src=x onerror="${fire('cdata')}">]]>`,
  attr_namespace: `<div xlink:href="javascript:x" data-ok="1" data-x:y="z">ns</div>`,
  nested_table: `<table><div><img src=x onerror="${fire('foster')}"></div></table>`,
};

const ALLOWED_TAGS = new Set(['DIV', 'SPAN', 'I', 'B', 'EM', 'STRONG', 'SMALL', 'BR', 'H2', 'H3', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD']);
const okAttr = (n: string) => ['class', 'title', 'hidden', 'aria-hidden', 'colspan', 'rowspan', 'style'].includes(n) || /^data-[a-z0-9-]+$/.test(n);
const lines: string[] = [];
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
function bad(root: Element): string[] {
  const out: string[] = [];
  for (const e of Array.from(root.querySelectorAll('*'))) {
    if (!ALLOWED_TAGS.has(e.tagName) || e.namespaceURI !== 'http://www.w3.org/1999/xhtml') out.push(`<${e.tagName}>`);
    for (const a of Array.from(e.attributes)) {
      if (!okAttr(a.name)) out.push(`${e.tagName}[${a.name}]`);
      if (a.name === 'style' && /url|image|import|expression|\\|\/\*/i.test(a.value)) out.push(`style=${a.value}`);
    }
  }
  return out;
}

(async () => {
  const host = document.getElementById('host')!;
  for (const [k, v] of Object.entries(vectors)) {
    const clean = sanitizeHtml(v);
    const d = document.createElement('div');
    d.innerHTML = clean; // what ReplayPlayer.showPanel does
    host.appendChild(d);
    const b = bad(d);
    check(`${k}: only allowed elements and attributes`, b.length === 0, `${JSON.stringify(clean)} ${b.join(' ')}`);
    check(`${k}: parses back to the same markup and cleans to itself`, d.innerHTML === clean && sanitizeHtml(clean) === clean, `${JSON.stringify(clean)} -> ${JSON.stringify(d.innerHTML)}`);
  }
  // Allowed markup survives: classes, titles, data-*, bar widths and colours
  const keep = `<div class="army-row hero-row" title="a &quot;b&quot; &lt;c&gt;"><span class="lbl">Hero 1</span><div class="bar"><i style="width:40%;background:var(--hp-low)"></i></div><span class="ai-more" data-toggle="west-plan">▸ more</span><table><tbody><tr><th>x</th><td>1 &amp; 2</td></tr></tbody></table><br><h2 class="west-text">West wins</h2></div>`;
  check('allowed markup is kept as it is', sanitizeHtml(keep) === keep, sanitizeHtml(keep));
  check('a style with a url() keeps its other declarations', sanitizeHtml('<i style="width:5%;background:url(x)"></i>') === '<i style="width:5%"></i>', sanitizeHtml('<i style="width:5%;background:url(x)"></i>'));

  // The real panels of a battle (Hud and AiPanel) come out unchanged
  let changed = 0;
  let first = '';
  for (const p of panels as { key: string; html: string }[]) {
    const d = document.createElement('div');
    d.innerHTML = p.html;
    const normal = d.innerHTML; // the browser's own serialization of the panel
    const clean = sanitizeHtml(p.html);
    if (clean !== normal) {
      changed++;
      if (!first) {
        let i = 0;
        while (clean[i] === normal[i]) i++;
        first = `${p.key} at ${i}: ${JSON.stringify(normal.slice(i - 40, i + 60))} -> ${JSON.stringify(clean.slice(i - 40, i + 60))}`;
      }
    }
  }
  check(`real panels (${(panels as unknown[]).length}) unchanged by the sanitizer`, (panels as unknown[]).length > 0 && changed === 0, first);

  // End to end: a replay file with the payloads, read with decodeReplay
  const header: any = {
    format: REPLAY_FORMAT, version: 1, app: 'x', savedAt: '', config: {}, mapChoice: 'x', grid: '',
    objective: { mode: 'elimination', timeLimit: null, points: [], bases: [] },
    units: [], result: null, frameCount: 0,
    panels: Object.values(vectors).map((html) => ({ t: 0, key: 'west', html })),
  };
  const grid = Array.from({ length: 150 }, () => Array(150).fill(0));
  const replay = await decodeReplay(await encodeReplay({ header, grid, frames: [] } as any));
  for (const p of replay.header.panels) {
    const d = document.createElement('div');
    d.innerHTML = p.html;
    host.appendChild(d);
  }
  check('decodeReplay cleans every panel', replay.header.panels.every((p) => p.html === sanitizeHtml(p.html) && bad(Object.assign(document.createElement('div'), { innerHTML: p.html })).length === 0));

  setTimeout(() => {
    const res = performance.getEntriesByType('resource').map((e) => e.name.split('/').pop()).filter((n) => n !== 'sanitize.js');
    check('no script ran', w.fired.length === 0, JSON.stringify(w.fired));
    check('nothing was loaded', res.length === 0, JSON.stringify(res));
    lines.push(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
    document.getElementById('log')!.textContent = lines.join('\n');
  }, 1500);
})().catch((e) => (document.getElementById('log')!.textContent = `ERROR ${e}\n${lines.join('\n')}`));
