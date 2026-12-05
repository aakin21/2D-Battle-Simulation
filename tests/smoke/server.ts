// Dev-server endpoints without calling any AI: the LLM endpoint's request checks and the
// access check for tunnelled requests (D37). Only requests that are refused are sent.
import { Readable } from 'node:stream';
import { llmPlugin } from '../../server/llmPlugin';
import { aiAccessPlugin } from '../../server/aiAccess';

let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

type Handler = (req: any, res: any, next: () => void) => void;
function handlerOf(plugin: any): Handler {
  let h: Handler | null = null;
  const server = { middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) }, httpServer: { on() {} } };
  plugin.configureServer(server);
  return h!;
}
function request(method: string, body: string, headers: Record<string, string> = {}) {
  const req: any = Readable.from(body ? [body] : []);
  req.method = method;
  req.url = '/api/llm';
  req.headers = { host: 'localhost:5173', ...headers };
  req.destroy = () => {};
  return req;
}
function response() {
  const res: any = { statusCode: 200, headers: {} as Record<string, string>, body: '', ended: false };
  res.setHeader = (k: string, v: string) => (res.headers[k.toLowerCase()] = v);
  res.end = (b?: string) => { res.body = b ?? ''; res.ended = true; };
  return res;
}
async function call(h: Handler, req: any) {
  const res = response();
  let nexted = false;
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    const origEnd = res.end; res.end = (b?: string) => { origEnd(b); done(); };
    Promise.resolve(h(req, res, () => { nexted = true; done(); })).then(() => { if (!res.ended && !nexted) setTimeout(done, 50); });
  });
  return { res, nexted };
}

async function main() {
  const llm = handlerOf(llmPlugin());
  let r = await call(llm, request('GET', ''));
  check('LLM: GET is refused', r.res.statusCode === 405, String(r.res.statusCode));
  r = await call(llm, request('POST', '{not json'));
  check('LLM: a body that is not JSON gets 400', r.res.statusCode === 400, `${r.res.statusCode} ${r.res.body}`);
  r = await call(llm, request('POST', JSON.stringify({ side: 'west' })));
  check('LLM: missing fields get 400', r.res.statusCode === 400, `${r.res.statusCode} ${r.res.body}`);
  r = await call(llm, request('POST', JSON.stringify({ side: 'north', matchId: 'm', system: 's', prompt: 'p' })));
  check('LLM: an unknown side gets 400 (no extra session)', r.res.statusCode === 400, `${r.res.statusCode} ${r.res.body}`);
  r = await call(llm, request('POST', 'x'.repeat(1_200_000)));
  check('LLM: a 1.2 MB body gets 413', r.res.statusCode === 413, `${r.res.statusCode} ${r.res.body}`);
  r = await call(llm, request('POST', 'null'));
  check('LLM: a JSON null body gets 400', r.res.statusCode === 400, `${r.res.statusCode} ${r.res.body}`);

  const access = handlerOf(aiAccessPlugin({ AI_PASSWORD: 'secret' }));
  const tunnel = { host: 'abc.trycloudflare.com', origin: 'https://aakin21.github.io' };
  r = await call(access, Object.assign(request('POST', '{}', { host: 'localhost:5173' }), { url: '/api/llm' }));
  check('Access: a local request passes without a password', r.nexted);
  r = await call(access, Object.assign(request('POST', '{}', tunnel), { url: '/api/llm' }));
  check('Access: a tunnelled request without the password gets 401', r.res.statusCode === 401 && r.res.headers['x-ai-access'] === 'denied', String(r.res.statusCode));
  r = await call(access, Object.assign(request('POST', '{}', { ...tunnel, 'x-ai-key': 'wrong!' }), { url: '/api/llm' }));
  check('Access: a wrong password gets 401', r.res.statusCode === 401);
  r = await call(access, Object.assign(request('POST', '{}', { ...tunnel, 'x-ai-key': 'secret' }), { url: '/api/llm' }));
  check('Access: the right password passes', r.nexted);
  r = await call(access, Object.assign(request('POST', '{}', { ...tunnel, host: 'localhost.evil.com', 'x-ai-key': '' }), { url: '/api/llm' }));
  check('Access: a host that only starts with "localhost" is not local', r.res.statusCode === 401);
  r = await call(access, Object.assign(request('OPTIONS', '', tunnel), { url: '/api/llm' }));
  check('Access: the demo origin gets CORS headers on preflight', r.res.statusCode === 204 && r.res.headers['access-control-allow-origin'] === tunnel.origin);
  r = await call(access, Object.assign(request('OPTIONS', '', { ...tunnel, origin: 'https://evil.example' }), { url: '/api/llm' }));
  check('Access: another origin gets no CORS headers', r.res.statusCode === 204 && !r.res.headers['access-control-allow-origin']);
  const open = handlerOf(aiAccessPlugin({}));
  r = await call(open, Object.assign(request('POST', '{}', tunnel), { url: '/api/llm' }));
  check('Access: without AI_PASSWORD, tunnelled requests are refused (503)', r.res.statusCode === 503);
  r = await call(access, Object.assign(request('GET', '', tunnel), { url: '/index.html' }));
  check('Access: pages outside /api/ are not checked', r.nexted);

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
}
void main();
