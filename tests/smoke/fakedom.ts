// Just enough of a browser for the Renderer and MinimapRenderer to run in node: canvases whose
// 2D context accepts every call and records nothing, images that never load (sprites and
// terrain art stay in their fallback), and getElementById returning a canvas.
// Import this before any module that touches the DOM.
function fakeContext(canvas: any): any {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'getImageData' || k === 'createImageData')
        return (a: any, b?: any, w?: number, h?: number) => {
          const width = Math.max(1, Math.floor(w ?? a ?? 1));
          const height = Math.max(1, Math.floor(h ?? b ?? 1));
          return { data: new Uint8ClampedArray(4 * width * height), width, height };
        };
      if (k === 'measureText') return () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern')
        return () => ({ addColorStop() {} });
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (k === 'isPointInPath') return () => false;
      return typeof k === 'string' ? () => {} : undefined;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

export function fakeCanvas(): any {
  const canvas: any = { width: 300, height: 150, style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height }) };
  let ctx: any = null;
  canvas.getContext = () => (ctx ??= fakeContext(canvas));
  canvas.addEventListener = () => {};
  canvas.toDataURL = () => 'data:,';
  return canvas;
}

// Width and height from a PNG data URL (build with --loader:.png=dataurl); null otherwise
function pngSize(src: string): [number, number] | null {
  const m = /^data:image\/png;base64,(.*)$/.exec(src);
  if (!m) return null;
  const head = Buffer.from(m[1].slice(0, 48), 'base64');
  return head.length >= 24 ? [head.readUInt32BE(16), head.readUInt32BE(20)] : null;
}

// Set globalThis.__fakeImagesLoad = true before the images are created to let them load.
class FakeImage {
  onload: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  width = 0;
  height = 0;
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  private _src = '';
  get src() { return this._src; }
  set src(v: string) {
    this._src = v;
    const size = pngSize(v);
    if ((globalThis as any).__fakeImagesLoad && size) {
      // Loads with the real image's size (read from its PNG header); its pixels read as zeros
      [this.width, this.height] = size;
      [this.naturalWidth, this.naturalHeight] = size;
      this.complete = true;
      setTimeout(() => this.onload?.(), 0);
      return;
    }
    // Never loads: report an error on the next tick, as a missing file would
    setTimeout(() => this.onerror?.(new Error('no images in tests')), 0);
  }
  decode() {
    return this.complete ? Promise.resolve() : Promise.reject(new Error('no images in tests'));
  }
  addEventListener(type: string, cb: any) { if (type === 'error') this.onerror = cb; if (type === 'load') this.onload = cb; }
}

const canvases = new Map<string, any>();
(globalThis as any).document = {
  getElementById: (id: string) => {
    if (!canvases.has(id)) canvases.set(id, fakeCanvas());
    return canvases.get(id);
  },
  createElement: (tag: string) => (tag === 'canvas' ? fakeCanvas() : { style: {}, appendChild() {}, remove() {}, click() {} }),
};
(globalThis as any).Image = FakeImage;
(globalThis as any).requestAnimationFrame ??= () => 0;
(globalThis as any).cancelAnimationFrame ??= () => {};
(globalThis as any).HTMLImageElement = FakeImage;
(globalThis as any).HTMLCanvasElement ??= class {};
(globalThis as any).Path2D ??= class { moveTo() {} lineTo() {} rect() {} arc() {} closePath() {} addPath() {} ellipse() {} quadraticCurveTo() {} bezierCurveTo() {} };
(globalThis as any).DOMMatrix ??= class { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0; };
