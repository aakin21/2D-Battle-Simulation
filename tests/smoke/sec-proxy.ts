// 2026-10-23 security fix: the dev server's Jev/Snap proxies (vite.config.ts) send the service
// only what it needs, and pass none of its cookies or CORS headers back. The whole /api stack
// as `npm run dev` builds it (aiAccess guard, proxies, LLM endpoint with a fake SDK), in-process
// on port 5293, with the proxy targets pointed at a local fake upstream. No network, no real AI.
// Repro of hunt-1022/server/vstack.ts P1-P3.
// Build (run-all.sh): esbuild sec-proxy.ts --bundle --platform=node --format=esm --external:vite
//   --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts --outfile=out/sec-proxy.mjs
// `vite` is loaded at run time through node_modules (a link to the repository's)
import http from 'node:http';
import net from 'node:net';
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import configFn from '../../vite.config';

// Runs in out/: vite.config reads .env.local from the working folder, an empty one here
const HERE = new URL('.', import.meta.url).pathname;
process.chdir(HERE);
writeFileSync('.env.local', '');
process.env.AI_PASSWORD = 'test-pass-123';
process.env.TYPESAFE_API_KEY = 'fake-ts-key';
delete process.env.SUBQ_API_KEY;
const PORT = 5293;

let failed = 0;
let passed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

let seen: { url?: string; headers: http.IncomingHttpHeaders; body: string } = { headers: {}, body: '' };
let reply = { status: 200, headers: {} as Record<string, string>, body: '{}' };
const upstream = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    seen = { url: req.url, headers: req.headers, body };
    res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
    res.end(reply.body);
  });
});

function raw(head: string, body: string) {
  return new Promise<{ status: number; head: string; body: string }>((resolve) => {
    const s = net.connect(PORT, '127.0.0.1');
    let data = '';
    const done = () => {
      const [h, ...rest] = data.split('\r\n\r\n');
      resolve({ status: Number(/^HTTP\/1\.1 (\d+)/.exec(h)?.[1] ?? -1), head: h, body: rest.join('\r\n\r\n') });
      s.destroy();
    };
    s.on('data', (c) => (data += c.toString('utf8')));
    s.on('end', done);
    s.on('error', done);
    setTimeout(done, 4000);
    s.on('connect', () => s.write(head.replace(/\n/g, '\r\n') + '\r\n' + body));
  });
}
const post = (path: string, host: string, body: string, extra = '') =>
  raw(`POST ${path} HTTP/1.1\nHost: ${host}\nContent-Type: application/json\nContent-Length: ${Buffer.byteLength(body)}\nConnection: close\n${extra}`, body);

const ALLOWED = new Set(['host', 'content-type', 'content-length', 'transfer-encoding', 'accept', 'authorization', 'connection']);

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

  // P1: through the tunnel with the password, cookies, referrer, ngrok header and Origin
  let r = await post('/api/jev', 'abc.trycloudflare.com', '{"x":1}',
    'x-ai-key: test-pass-123\nCookie: sid=other-app\nReferer: https://aakin21.github.io/2D-Battle-Simulation/\nngrok-skip-browser-warning: 1\nOrigin: https://aakin21.github.io\nAccept: application/json\n');
  const h = seen.headers;
  const extra = Object.keys(h).filter((n) => !ALLOWED.has(n));
  check('P1 jev through the tunnel: answered', r.status === 200, `status ${r.status}`);
  check('P1 upstream gets only host, content-type, content-length, accept, authorization', extra.length === 0, `upstream headers: ${Object.keys(h).join(',')}`);
  check('P1 upstream gets the server key, the path and the body', h.authorization === 'Bearer fake-ts-key' && seen.url === '/v1/systemone' && seen.body === '{"x":1}' && h.accept === 'application/json' && h['content-type'] === 'application/json');
  check('P1 no x-ai-key, cookie, referer, ngrok or origin upstream', !['x-ai-key', 'cookie', 'referer', 'ngrok-skip-browser-warning', 'origin'].some((n) => n in h));

  // P2: Snap without a key: the browser's own Authorization is not forwarded
  r = await post('/api/snap', 'localhost:5293', '{"x":2}', 'Authorization: Bearer browser-supplied\n');
  check('P2 snap, SUBQ_API_KEY unset: no Authorization from the browser upstream', r.status === 200 && !('authorization' in seen.headers), `status ${r.status}, upstream auth=${JSON.stringify(seen.headers.authorization ?? 'none')}`);

  // P3: the service's cookies and CORS headers are not passed back; retry-after is
  reply = { status: 429, headers: { 'retry-after': '3', 'set-cookie': 'upstream=1', 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' }, body: '{"error":"rate"}' };
  r = await post('/api/jev', 'localhost:5293', '{}', 'Origin: https://aakin21.github.io\n');
  const lines = r.head.toLowerCase().split('\r\n');
  check('P3 upstream 429: status and retry-after passed back', r.status === 429 && lines.includes('retry-after: 3'), r.head.replace(/\r\n/g, ' | '));
  check('P3 no set-cookie from upstream', !lines.some((l) => l.startsWith('set-cookie')));
  const acao = lines.filter((l) => l.startsWith('access-control-allow-origin'));
  check("P3 CORS is the guard's (the demo origin, not the service's *), no allow-credentials", acao.length === 1 && acao[0] === 'access-control-allow-origin: https://aakin21.github.io' && !lines.some((l) => l.startsWith('access-control-allow-credentials')), acao.join(' | '));
  check("P3 the guard's other CORS headers stand", lines.some((l) => l.startsWith('access-control-expose-headers: x-ai-access')));

  // A chunked body still reaches the service
  reply = { status: 200, headers: {}, body: '{}' };
  const body = '{"chunked":true}';
  r = await raw(`POST /api/jev HTTP/1.1\nHost: localhost:5293\nContent-Type: application/json\nTransfer-Encoding: chunked\nConnection: close\n`, `${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`);
  check('chunked request body reaches the service', r.status === 200 && seen.body === body, `status ${r.status}, upstream body ${JSON.stringify(seen.body)}`);

  // The guard still refuses a tunnel request without the password before the proxy
  seen = { headers: {}, body: '' };
  r = await post('/api/jev', 'abc.trycloudflare.com', '{}');
  check('tunnel request without the password: 401, nothing upstream', r.status === 401 && seen.url === undefined, `status ${r.status}`);

  await vite.close();
  upstream.close();
  console.log(`${failed === 0 ? 'ALL PASS' : 'FAILED'} (${passed} passed, ${failed} failed)`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error('ERROR', e);
  process.exit(1);
});
