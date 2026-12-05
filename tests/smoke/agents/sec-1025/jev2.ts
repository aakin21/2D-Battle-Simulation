// 2026-10-25 security fixes (round 2): api/jev.ts (the Vercel function) against local fake
// TypeSafe servers. The global fetch is wrapped so https://api.typesafe.ai goes to a local server.
// Fake key only, no network. Repro of hunt-1025/server/jev.ts J1, J1b, J2, J7.
// Build: esbuild jev2.ts --bundle --platform=node --format=esm --outfile=out/jev2.mjs
// Takes ~15 s (one case waits for the 14 s timeout).
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { POST } from '../../../../api/jev';
import { JEV_PROXY_TIMEOUT_MS } from '../../../../src/ai/Limits';

process.env.TYPESAFE_API_KEY = 'fake-ts-key';
let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
type H = (req: http.IncomingMessage, res: http.ServerResponse) => void;
let handler: H = (_q, s) => s.end('{}');
let otherSeen: Record<string, unknown> | null = null;
const up = http.createServer((q, s) => handler(q, s));
const other = http.createServer((q, s) => {
  q.resume();
  q.on('end', () => {
    otherSeen = { ...q.headers, ':method': q.method };
    s.end('{"from":"other"}');
  });
});
const realFetch = globalThis.fetch;
let upUrl = '';
globalThis.fetch = ((url: any, init: any) => realFetch(String(url).replace('https://api.typesafe.ai', upUrl), init)) as typeof fetch;
const req = (body = '{}') =>
  new Request('https://site.vercel.app/api/jev', {
    method: 'POST',
    headers: { origin: 'https://site.vercel.app', 'content-type': 'application/json' },
    body,
  });

async function main() {
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', () => r()));
  upUrl = `http://127.0.0.1:${(up.address() as AddressInfo).port}`;
  const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;

  // J1: a redirect is not followed (the key would go with it) and becomes a 502
  for (const code of [301, 302, 303, 307, 308]) {
    otherSeen = null;
    handler = (q, s) => {
      q.resume();
      s.writeHead(code, { location: `${otherUrl}/elsewhere` });
      s.end();
    };
    const r = await POST(req('{"a":1}'));
    const body = await r.text();
    check(`J1 TypeSafe ${code} to another server: 502, not followed, no Location`, r.status === 502 && otherSeen === null && !r.headers.has('location') && /redirect/.test(body),
      `status ${r.status}, other server got ${otherSeen ? 'a request' : 'nothing'}, ${body}`);
  }
  // J1b same-origin redirect
  let pathsSeen: string[] = [];
  handler = (q, s) => {
    pathsSeen.push(q.url ?? '');
    q.resume();
    if (q.url === '/v1/systemone') {
      s.writeHead(301, { location: '/x' });
      return s.end();
    }
    s.end('{}');
  };
  let r = await POST(req('{"a":1}'));
  check('J1b 301 on the same server: 502, not followed', r.status === 502 && pathsSeen.join() === '/v1/systemone', `status ${r.status}, paths ${pathsSeen.join()}`);

  // J2: headers at once, body after 20 s: a 504 at ~14 s, not a 200 whose body breaks
  handler = (q, s) => {
    q.resume();
    s.writeHead(200, { 'content-type': 'application/json' });
    s.write('{"answers":');
    setTimeout(() => s.end('{}}'), 20_000).unref();
  };
  let t0 = Date.now();
  r = await POST(req());
  const ms = Date.now() - t0;
  const text = await r.text();
  check('J2 body that stalls: 504 after ~14 s', r.status === 504 && ms >= JEV_PROXY_TIMEOUT_MS - 500 && ms < JEV_PROXY_TIMEOUT_MS + 3000 && /did not answer within 14 s/.test(text), `status ${r.status} after ${ms} ms: ${text}`);

  // J7: the answer is cut mid-body: 502, not a broken 200
  handler = (q, s) => {
    q.resume();
    s.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
    s.write('{"answers":');
    setTimeout(() => s.socket?.destroy(), 50);
  };
  r = await POST(req());
  let readOk = true;
  try {
    await r.text();
  } catch {
    readOk = false;
  }
  check('J7 TypeSafe resets mid-body: 502 with a body that reads', r.status === 502 && readOk, `status ${r.status}`);

  // Normal answers and passed headers still work
  handler = (q, s) => {
    q.resume();
    s.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3', 'set-cookie': 'a=b', location: '/x' });
    s.end('{"error":"rate"}');
  };
  r = await POST(req());
  check('J3 429 passed through with retry-after, without set-cookie or location', r.status === 429 && r.headers.get('retry-after') === '3' && !r.headers.has('set-cookie') && !r.headers.has('location') && (await r.text()) === '{"error":"rate"}');
  handler = (q, s) => {
    q.resume();
    s.writeHead(200, { 'content-type': 'application/json' });
    s.end('{"answers":{"1":"x"}}');
  };
  t0 = Date.now();
  r = await POST(req());
  check('J4 normal 200 answer passed through', r.status === 200 && (await r.text()) === '{"answers":{"1":"x"}}' && Date.now() - t0 < 2000);

  // The literal copy of the timeout stays in step with src/ai/Limits.ts
  const src = readFileSync(new URL('../../../../../api/jev.ts', import.meta.url), 'utf8');
  const literal = Number(/UPSTREAM_TIMEOUT_MS = ([\d_]+);/.exec(src)?.[1].replace(/_/g, ''));
  check('J5 api/jev.ts UPSTREAM_TIMEOUT_MS equals JEV_PROXY_TIMEOUT_MS', literal === JEV_PROXY_TIMEOUT_MS, `${literal} vs ${JEV_PROXY_TIMEOUT_MS}`);

  up.close();
  other.close();
  console.log(`${failed === 0 ? 'ALL PASS' : 'FAILED'} (${passed} passed, ${failed} failed)`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error('ERROR', e);
  process.exit(1);
});
