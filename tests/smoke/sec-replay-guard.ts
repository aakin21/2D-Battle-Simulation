// 2026-10-23 security fix: decodeReplay refuses damaged or hostile files with a message
// (sec-render-replay.ts covers edited headers and frames): a gzip bomb is stopped while it is
// unpacked, frame JSON that does not parse, a newer version, and a normal file still opens.
// Build: see run-all.sh (bu)
import './fakedom';
import { gzipSync } from 'node:zlib';
import { decodeReplay, encodeReplay, REPLAY_FORMAT, REPLAY_VERSION } from '../../src/replay/Replay';

let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const open = (b: Blob) => decodeReplay(b).then(() => 'opened', (e) => (e as Error).message);
const grid = Array.from({ length: 150 }, () => Array(150).fill(0));
const header = (extra: object = {}): any => ({
  format: REPLAY_FORMAT, version: REPLAY_VERSION, app: 'x', savedAt: '', config: {}, mapChoice: 'x', grid: '',
  objective: { mode: 'elimination', timeLimit: null, points: [], bases: [] },
  units: [{ id: 'u0', type: 0, faction: 0, maxHp: 100, sight: 10 }], panels: [], result: null, frameCount: 0, ...extra,
});
const frame = (t: number) => ({
  t, idx: new Uint16Array([0]), x: new Int16Array([10]), y: new Int16Array([10]), hp: new Uint16Array([100]),
  state: new Uint8Array([0]), courage: new Uint8Array([50]), heroes: [],
  objective: { holders: [], scores: { friendly: 0, enemy: 0 }, baseHp: [] },
});

(async () => {
  const good = await encodeReplay({ header: header(), grid, frames: [frame(0), frame(1)] } as any);
  check('a normal replay opens', (await open(good)) === 'opened');

  // 300 MB of zeros, gzip: a file of ~300 KB
  const t0 = Date.now();
  const rss0 = process.memoryUsage().rss;
  const bomb = new Blob([gzipSync(Buffer.alloc(300 * 1024 * 1024))]);
  const m = await open(bomb);
  check('gzip bomb (300 MB unpacked) refused while unpacking', /too large/.test(m), `${m}; ${bomb.size} bytes, ${Date.now() - t0} ms, rss +${Math.round((process.memoryUsage().rss - rss0) / 1e6)} MB`);

  const newer = await encodeReplay({ header: header({ version: REPLAY_VERSION + 1 }), grid, frames: [] } as any);
  check('a newer version: refused as newer', /newer version/.test(await open(newer)));
  const frac = await encodeReplay({ header: header({ version: 0.5 }), grid, frames: [] } as any);
  check('version 0.5: refused as damaged', /damaged/.test(await open(frac)));

  // Frame meta that is not JSON: the meta length of frame 0 points into the columns
  const raw = new Uint8Array(await new Response(good.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const hl = new DataView(raw.buffer).getUint32(0, true);
  const at = 4 + hl;
  const metaLen = new DataView(raw.buffer).getUint32(at + 12, true);
  raw[at + 16] = 0x7b; raw[at + 17] = 0x7b; // "{{"
  const regz = async (b: Uint8Array) => new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  check('frame JSON that does not parse: refused as damaged', /damaged/.test(await open(await regz(raw))), `meta ${metaLen} bytes`);

  const order = await encodeReplay({ header: header(), grid, frames: [frame(1), frame(0.5)] } as any);
  check('frame times going back: refused', /damaged/.test(await open(order)));
  const inf = await encodeReplay({ header: header(), grid, frames: [frame(0), frame(Infinity)] } as any);
  check('frame time Infinity: refused', /damaged/.test(await open(inf)));
  const noGrid = await encodeReplay({ header: header(), grid, frames: [] } as any).then(async (b) => {
    const r = new Uint8Array(await new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const h = JSON.parse(new TextDecoder().decode(r.subarray(4, 4 + new DataView(r.buffer).getUint32(0, true))));
    h.grid = 42;
    const hb = new TextEncoder().encode(JSON.stringify(h));
    const out = new Uint8Array(4 + hb.length);
    new DataView(out.buffer).setUint32(0, hb.length, true);
    out.set(hb, 4);
    return regz(out);
  });
  check('grid that is not text: refused with the map message', /no readable map/.test(await open(noGrid)));
  const heroIdx = await encodeReplay({ header: header({ units: [{ id: 'h', type: 1, faction: 1, maxHp: 150, sight: 10, heroIndex: 2.5, charismaRadius: 5 }] }), grid, frames: [] } as any);
  check('hero index 2.5: refused', /damaged/.test(await open(heroIdx)));
  const idNum = await encodeReplay({ header: header({ units: [{ id: 7, type: 0, faction: 0, maxHp: 100, sight: 10 }] }), grid, frames: [] } as any);
  check('unit id that is not text: refused', /damaged/.test(await open(idNum)));
  console.log(failed ? `${failed} FAILED (${passed} passed)` : `ALL PASS (${passed})`);
  process.exit(failed ? 1 : 0);
})();
