// 2026-10-25 security fixes (round 2): the dev server's Jev/Snap proxies and the access guard.
// The whole /api stack as `npm run dev` builds it (vite.config.ts: guard, LLM endpoint with a fake
// SDK, proxies), in-process on port 5394, the proxy targets pointed at a local fake upstream. No
// network, no real AI. Repro of hunt-1025/server/stack.ts (hdr, guard) H1, H1b, H7, H8, G1, G3.
// Build: esbuild proxy2.ts --bundle --platform=node --format=esm --external:vite
//   --alias:@anthropic-ai/claude-agent-sdk=../../sdk-fake.ts --outfile=out/proxy2.mjs
// Takes ~35 s (two cases wait for the proxy's 14 s timeout).
import http from 'node:http';
import net from 'node:net';
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import configFn from '../../../../vite.config';
import { JEV_PROXY_TIMEOUT_MS } from '../../../../src/ai/Limits';

const HERE = new URL('.', import.meta.url).pathname.replace(/out\/$/, '');
process.chdir(HERE);
writeFileSync('.env.local', '');
process.env.AI_PASSWORD = 'test-pass-123';
process.env.TYPESAFE_API_KEY = 'fake-ts-key';
delete process.env.SUBQ_API_KEY;
const PORT = 5394;

let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
let seen: { url?: string; method?: string; headers?: http.IncomingHttpHeaders; body?: string } = {};
let upstreamClosed = 0;
const answer = (status: number, headers: Record<string, string>, body: string): Handler => (req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    seen = { url: req.url, method: req.method, headers: req.headers, body: b };
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(body);
  });
};
let handler: Handler = answer(200, {}, '{}');
const upstream = http.createServer((req, res) => {
  req.socket.on('close', () => upstreamClosed++);
  handler(req, res);
});

function raw(head: string, body?: string, opts: { split?: Buffer[]; delay?: number; timeout?: number } = {}) {
  return new Promise<{ status: number; head: string; body: string; err?: string; ms: number; closedBy?: string }>((resolve) => {
    const t0 = Date.now();
    const s = net.connect(PORT, '127.0.0.1');
    let data = '';
    let finished = false;
    let closedBy: string | undefined;
    const done = (err?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(tm);
      const parts = data.split('\r\n\r\n');
      while (parts.length > 1 && /^HTTP\/1\.1 1\d\d/.test(parts[0])) parts.shift(); // 100 Continue
      const [h, ...rest] = parts;
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(h)?.[1] ?? -1), head: h, body: rest.join('\r\n\r\n'), err, ms: Date.now() - t0, closedBy });
      s.destroy();
    };
    s.on('data', (c) => (data += c.toString('utf8')));
    s.on('end', () => {
      closedBy = 'server';
      done();
    });
    s.on('error', (e) => done(e.message));
    const tm = setTimeout(() => done('client timeout'), opts.timeout ?? 4000);
    s.on('connect', async () => {
      s.write(head.replace(/\n/g, '\r\n') + '\r\n');
      if (opts.split) {
        for (const part of opts.split) {
          if (s.destroyed) break;
          s.write(part);
          await new Promise((r) => setTimeout(r, opts.delay ?? 50));
        }
      } else if (body !== undefined) s.write(body);
    });
  });
}
const post = (path: string, host: string, body: string, extra = '', timeout?: number) =>
  raw(`POST ${path} HTTP/1.1\nHost: ${host}\nContent-Type: application/json\nContent-Length: ${Buffer.byteLength(body)}\nConnection: close\n${extra}`, body, { timeout });

const ALLOWED = new Set(['host', 'content-type', 'content-length', 'transfer-encoding', 'accept', 'authorization', 'connection']);
const SECRETS = 'x-ai-key: test-pass-123\nCookie: sid=localhost-session\nReferer: https://aakin21.github.io/x\nOrigin: https://aakin21.github.io\nAuthorization: Bearer browser-supplied\nX-Forwarded-For: 1.2.3.4\n';
const headerLines = (head: string) => head.toLowerCase().split('\r\n');
// A chunked body's text without the chunk sizes
const dechunk = (head: string, body: string) => {
  if (!/transfer-encoding: chunked/i.test(head)) return body;
  let out = '';
  let rest = body;
  for (;;) {
    const m = /^([0-9a-f]+)\r\n/i.exec(rest);
    if (!m) return out;
    const n = parseInt(m[1], 16);
    if (n === 0) return out;
    out += rest.slice(m[0].length, m[0].length + n);
    rest = rest.slice(m[0].length + n + 2);
  }
};

async function main() {
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', () => r()));
  const up = `http://127.0.0.1:${(upstream.address() as net.AddressInfo).port}`;
  const cfg: any = await (configFn as any)({ mode: 'development', command: 'serve' });
  cfg.server.proxy['/api/jev'].target = up;
  cfg.server.proxy['/api/snap'].target = up;
  const vite = await createServer({
    ...cfg,
    configFile: false,
    root: HERE,
    logLevel: 'silent',
    clearScreen: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { ...cfg.server, port: PORT, strictPort: true, hmr: false, host: '127.0.0.1' },
  });
  await vite.listen();
  let r;

  // --- Fix 1: Expect: 100-continue no longer skips the header allowlist (H1, H1b) ---
  seen = {};
  r = await post('/api/jev', 'abc.trycloudflare.com', '{"x":1}', SECRETS + 'Expect: 100-continue\n');
  let h = seen.headers ?? {};
  check('E1 tunnel + Expect: 100-continue: answered', r.status === 200, `status ${r.status} ${r.err ?? ''}`);
  check('E1 upstream gets only the allowed headers (no expect, x-ai-key, cookie, origin, referer, x-forwarded-for)',
    Object.keys(h).length > 0 && Object.keys(h).every((n) => ALLOWED.has(n)), `upstream: ${Object.keys(h).join(',')}`);
  check('E1 upstream gets the server key and the body', h.authorization === 'Bearer fake-ts-key' && seen.body === '{"x":1}');
  seen = {};
  r = await post('/api/snap', 'localhost:5394', '{"x":2}', 'Authorization: Bearer browser-supplied\nCookie: a=b\nExpect: 100-continue\n');
  h = seen.headers ?? {};
  check('E2 local snap without SUBQ key + Expect: no Authorization or cookie upstream', r.status === 200 && !('authorization' in h) && !('cookie' in h) && !('expect' in h),
    `status ${r.status}; upstream: ${Object.keys(h).join(',')}`);
  seen = {};
  r = await raw(`POST /api/jev HTTP/1.1\nHost: abc.trycloudflare.com\nx-ai-key: test-pass-123\nX-Other: 1\nContent-Length: 7\nConnection: keep-alive, x-other, content-type\n`, '{"x":4}');
  h = seen.headers ?? {};
  check('E3 Connection naming headers: still only allowed headers upstream', r.status === 200 && Object.keys(h).every((n) => ALLOWED.has(n)), `upstream: ${Object.keys(h).join(',')}`);

  // --- Fix 1: only POST is proxied (H7) ---
  for (const m of ['GET', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
    seen = {};
    r = await raw(`${m} /api/jev HTTP/1.1\nHost: localhost:5394\nConnection: close\n`);
    check(`M1 ${m} /api/jev: 405, nothing upstream`, r.status === 405 && seen.method === undefined && /allow: post/i.test(r.head), `status ${r.status}, upstream ${seen.method ?? '-'}`);
  }
  seen = {};
  r = await raw(`GET /api/snap?x=1 HTTP/1.1\nHost: localhost:5394\nConnection: close\n`);
  check('M1 GET /api/snap?x=1: 405', r.status === 405 && seen.method === undefined, `status ${r.status}`);
  r = await raw(`OPTIONS /api/jev HTTP/1.1\nHost: localhost:5394\nOrigin: https://aakin21.github.io\nConnection: close\n`);
  check('M2 OPTIONS preflight still answered by the guard (204)', r.status === 204, `status ${r.status}`);
  r = await raw(`GET /api/jev HTTP/1.1\nHost: abc.trycloudflare.com\nConnection: close\n`);
  check('M3 GET through the tunnel without the password: the guard refuses first (401)', r.status === 401, `status ${r.status}`);

  // --- Fix 1: Location and Vary from the service do not reach the browser (H8) ---
  handler = answer(302, { location: 'https://evil.example/steal', 'set-cookie': 'x=1', 'Access-Control-Allow-Credentials': 'true', vary: '*' }, '');
  r = await post('/api/jev', 'localhost:5394', '{}', 'Origin: https://aakin21.github.io\n');
  let lines = headerLines(r.head);
  check('L1 upstream 302: 502 Bad Gateway, no Location', /^http\/1\.1 502 bad gateway$/.test(lines[0]) && !lines.some((l) => l.startsWith('location')), r.head.replace(/\r\n/g, ' | '));
  check("L1 Vary is the guard's (Origin), no set-cookie or allow-credentials",
    lines.filter((l) => l.startsWith('vary')).join() === 'vary: origin' && !lines.some((l) => l.startsWith('set-cookie') || l.startsWith('access-control-allow-credentials')));
  handler = answer(200, { vary: 'Accept-Encoding, Cookie' }, '{"answers":{}}');
  r = await post('/api/jev', 'localhost:5394', '{}');
  lines = headerLines(r.head);
  check("L2 upstream 200 with Vary: the service's Vary is not passed back (Vite's own Vary: Origin only), body passed",
    r.status === 200 && lines.filter((l) => l.startsWith('vary')).every((l) => l === 'vary: origin') && dechunk(r.head, r.body) === '{"answers":{}}', r.head.replace(/\r\n/g, ' | '));
  handler = answer(429, { 'retry-after': '3' }, '{"error":"rate"}');
  r = await post('/api/jev', 'localhost:5394', '{}');
  check('L3 429 and retry-after still passed back', r.status === 429 && headerLines(r.head).includes('retry-after: 3'));

  // --- Fix 1: an upstream timeout like api/jev.ts's ---
  check('T0 JEV_PROXY_TIMEOUT_MS is 14 s (api/jev.ts keeps the same literal)', JEV_PROXY_TIMEOUT_MS === 14_000);
  handler = (req) => req.resume(); // never answers
  const closedBefore = upstreamClosed;
  r = await post('/api/jev', 'localhost:5394', '{}', '', JEV_PROXY_TIMEOUT_MS + 5000);
  await new Promise((res) => setTimeout(res, 200));
  check('T1 silent upstream: 504 with a JSON reason after ~14 s (before the browser\'s 30 s)', r.status === 504 && /did not answer within 14 s/.test(dechunk(r.head, r.body)) && r.ms >= JEV_PROXY_TIMEOUT_MS - 500 && r.ms < JEV_PROXY_TIMEOUT_MS + 3000,
    `status ${r.status} after ${r.ms} ms, body ${dechunk(r.head, r.body)}`);
  check('T1 the request to the service is closed', upstreamClosed > closedBefore);
  handler = (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
    res.write('{"answers":');
  };
  r = await post('/api/jev', 'localhost:5394', '{}', '', JEV_PROXY_TIMEOUT_MS + 5000);
  check('T2 body that stalls: the answer is cut at ~14 s (not left open)', r.status === 200 && r.ms < JEV_PROXY_TIMEOUT_MS + 3000 && r.body.length < 100,
    `status ${r.status} after ${r.ms} ms, ${r.closedBy ?? r.err}`);
  handler = answer(200, {}, '{"ok":1}');
  r = await post('/api/jev', 'localhost:5394', '{}');
  check('T3 a normal answer after the timeouts', r.status === 200 && dechunk(r.head, r.body) === '{"ok":1}', `status ${r.status} ${dechunk(r.head, r.body)}`);

  // An unreachable service: 502, not Vite's empty 500
  const closed = net.createServer();
  await new Promise<void>((res) => closed.listen(0, '127.0.0.1', () => res()));
  const port = (closed.address() as net.AddressInfo).port;
  closed.close();
  await vite.close();
  cfg.server.proxy['/api/jev'].target = `http://127.0.0.1:${port}`;
  const vite2 = await createServer({
    ...cfg,
    configFile: false,
    root: HERE,
    logLevel: 'silent',
    clearScreen: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { ...cfg.server, port: PORT, strictPort: true, hmr: false, host: '127.0.0.1' },
  });
  await vite2.listen();
  r = await post('/api/jev', 'localhost:5394', '{}');
  check('U1 service unreachable: 502 with a reason', r.status === 502 && /cannot reach/.test(dechunk(r.head, r.body)), `status ${r.status} ${dechunk(r.head, r.body)}`);

  // --- Fix 2: a refused request's connection is closed (G1, G3) ---
  const srv = vite2.httpServer as http.Server;
  r = await raw(`POST /api/llm HTTP/1.1\nHost: abc.trycloudflare.com\nContent-Length: 100000000\nConnection: keep-alive\n`, 'abc', { timeout: 4000 });
  const conns = await new Promise<number>((res) => srv.getConnections((_e, n) => res(n)));
  check('G1 100 MB Content-Length, 3 bytes sent, no password: 401 with Connection: close, closed by the server',
    r.status === 401 && /connection: close/i.test(r.head) && r.closedBy === 'server' && r.ms < 2500, `status ${r.status} after ${r.ms} ms, ${r.closedBy ?? r.err}`);
  check('G1 no connection left open on the server', conns === 0, `connections ${conns}`);
  const big = Buffer.alloc(5_000_000, 0x61);
  r = await raw(`POST /api/jev HTTP/1.1\nHost: abc.trycloudflare.com\nContent-Length: ${big.length}\nConnection: keep-alive\n`, undefined, {
    split: Array.from({ length: 50 }, (_, i) => big.subarray(i * 100_000, (i + 1) * 100_000)),
    delay: 5,
    timeout: 6000,
  });
  check('G2 5 MB body, no password, keep-alive: the 401 arrives and the server closes', r.status === 401 && r.closedBy === 'server', `status ${r.status} ${r.err ?? ''} ${r.closedBy ?? ''}`);
  r = await raw(`POST /api/llm HTTP/1.1\nHost: localhost:5394\nOrigin: https://evil.example\nContent-Length: 1000000000\nConnection: keep-alive\n`, undefined, {
    split: Array.from({ length: 100 }, () => Buffer.alloc(1000, 0x61)),
    delay: 30,
    timeout: 6000,
  });
  check('G3 foreign Origin that keeps sending: 403, then cut within ~1 s', r.status === 403 && r.ms < 2500, `status ${r.status} after ${r.ms} ms ${r.closedBy ?? r.err}`);
  r = await post('/api/snap', 'abc.trycloudflare.com', '{}', 'x-ai-key: test-pass-123\n');
  check('G4 an allowed request still works', r.status === 200, `status ${r.status}`);

  await vite2.close();
  upstream.close();
  console.log(`${failed === 0 ? 'ALL PASS' : 'FAILED'} (${passed} passed, ${failed} failed)`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error('ERROR', e);
  process.exit(1);
});
