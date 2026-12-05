// Makes fakedom.ts contexts throw where a real browser's CanvasRenderingContext2D does:
// arc/ellipse with a negative radius (IndexSizeError), gradients with non-finite arguments
// (TypeError), addColorStop with a bad offset or colour (IndexSizeError / SyntaxError), drawImage
// of a 0x0 canvas (InvalidStateError). Non-finite arc/lineTo arguments are ignored, as in browsers.
import './fakedom';
const doc = (globalThis as any).document;
const strict = (ctx: any) => new Proxy(ctx, {
  get(t, k) {
    const v = t[k];
    if (k === 'arc') return (x: number, y: number, r: number, ...rest: number[]) => { if (r < 0) throw new Error(`IndexSizeError: arc radius ${r}`); };
    if (k === 'ellipse') return (x: number, y: number, rx: number, ry: number) => { if (rx < 0 || ry < 0) throw new Error(`IndexSizeError: ellipse radius ${rx},${ry}`); };
    if (k === 'createRadialGradient' || k === 'createLinearGradient') return (...a: number[]) => {
      if (!a.every(Number.isFinite)) throw new Error(`TypeError: ${String(k)} non-finite ${a}`);
      if (k === 'createRadialGradient' && (a[2] < 0 || a[5] < 0)) throw new Error('IndexSizeError: gradient radius');
      return { addColorStop(o: number, c: string) { if (!(o >= 0 && o <= 1)) throw new Error(`IndexSizeError: color stop ${o}`); if (typeof c !== 'string' || /undefined|NaN/.test(c)) throw new Error(`SyntaxError: color ${c}`); } };
    };
    if (k === 'drawImage') return (img: any) => { if (img && 'width' in img && 'getContext' in img && (img.width === 0 || img.height === 0)) throw new Error('InvalidStateError: drawImage 0x0 canvas'); };
    return v;
  },
  set(t, k, v) { t[k] = v; return true; },
});
const wrap = (c: any) => { if (c && c.getContext && !c.__strict) { const g = c.getContext; c.getContext = (...a: any[]) => strict(g.apply(c, a)); c.__strict = true; } return c; };
const gid = doc.getElementById; doc.getElementById = (id: string) => wrap(gid(id));
const ce = doc.createElement; doc.createElement = (tag: string) => wrap(ce(tag));
