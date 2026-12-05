// The deployed Jev proxy (api/jev.ts, a Vercel function) with fake upstream fetch: the key,
// the origin check, the size limit, TypeSafe errors passed through, and TypeSafe unreachable
// or hanging. No real TypeSafe call is made.
import { POST } from '../../api/jev';

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};
const site = 'https://battle.example.vercel.app';
const req = (body: string, origin: string | null = site) =>
  new Request(`${site}/api/jev`, { method: 'POST', body, headers: origin ? { origin, 'content-type': 'application/json' } : { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;
async function call(r: Request, upstream: typeof fetch, ms = 5000) {
  globalThis.fetch = upstream;
  try {
    const res = await Promise.race([POST(r), new Promise<'hang'>((ok) => setTimeout(() => ok('hang'), ms))]);
    if (res === 'hang') return { status: -1, body: 'no response' };
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { status: -2, body: `threw: ${e}` };
  } finally {
    globalThis.fetch = realFetch;
  }
}
const typesafe = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch;

async function main() {
  delete process.env.TYPESAFE_API_KEY;
  let r = await call(req('{}'), typesafe(200, {}));
  check('no key set: 500 with a reason', r.status === 500 && /TYPESAFE_API_KEY/.test(r.body), r.body);
  process.env.TYPESAFE_API_KEY = 'test-key';

  r = await call(req('{}', 'https://evil.example'), typesafe(200, {}));
  check('another site: 403', r.status === 403, r.body);
  r = await call(req('{}', null), typesafe(200, {}));
  check('no Origin: 403', r.status === 403, r.body);
  r = await call(req('{}', 'null'), typesafe(200, {}));
  check('Origin "null": 403', r.status === 403, r.body);
  r = await call(req('x'.repeat(100_001)), typesafe(200, {}));
  check('a body over 100 KB: 413', r.status === 413, r.body);

  let sentAuth = '';
  r = await call(req('{"model":"jev-latest"}'), (async (_u: any, init: any) => { sentAuth = init.headers.Authorization; return new Response('{"model":"jev-1.13.0","answers":{}}', { status: 200, headers: { 'content-type': 'application/json' } }); }) as typeof fetch);
  check('a valid request is passed on with the key, the answer comes back', r.status === 200 && /jev-1\.13\.0/.test(r.body) && sentAuth === 'Bearer test-key', `${r.status} ${sentAuth}`);
  for (const status of [401, 422, 429, 529]) {
    r = await call(req('{}'), typesafe(status, { error: `upstream ${status}` }));
    check(`TypeSafe ${status} is passed through with its body`, r.status === status && r.body.includes(`upstream ${status}`), `${r.status} ${r.body}`);
  }
  r = await call(req('{}'), (async () => { throw new TypeError('fetch failed'); }) as typeof fetch);
  check('TypeSafe unreachable: a JSON 502 that says so (not an unhandled error)', r.status === 502 && /TypeSafe/.test(r.body), `${r.status} ${r.body}`);
  r = await call(req('{}'), ((_u: any, init: any) => new Promise((_ok, fail) => init?.signal?.addEventListener('abort', () => fail(new DOMException('aborted', 'TimeoutError'))))) as typeof fetch, 40_000);
  check('TypeSafe hangs: the proxy answers 504 before the browser gives up (30 s)', r.status === 504, `${r.status} ${r.body}`);

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
void main();
