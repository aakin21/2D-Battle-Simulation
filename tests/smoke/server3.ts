// Pass 4 (2026-10-09): the LLM endpoint against the Agent SDK's result messages, with a fake SDK
// (sdk-fake.ts, mode 'script'); no model is ever called. API errors that end a turn as
// "success" with is_error, plan and budget limits, error subtypes, and the cost and token
// figures of each answer. Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts
import { Readable } from 'node:stream';
import { llmPlugin } from '../../server/llmPlugin';

const fake = (globalThis as any).__fakeSdk as { mode: string; created: number; script: any[]; lastOptions: any };
let failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  (' + extra + ')' : ''}`);
};

type Handler = (req: any, res: any, next: () => void) => void;
function handlerOf(plugin: any): Handler {
  let h: Handler | null = null;
  plugin.configureServer({ middlewares: { use: (a: any, b?: any) => (h = (b ?? a) as Handler) }, httpServer: { on() {} } });
  return h!;
}
function call(h: Handler, side: string, matchId: string): Promise<{ status: number; body: any }> {
  const body = JSON.stringify({ side, matchId, system: 'rules', prompt: 'report', model: 'sonnet' });
  const req: any = Readable.from([body]);
  Object.assign(req, { method: 'POST', url: '/api/llm', headers: { host: 'localhost:5173' }, destroy() {} });
  return new Promise((resolve) => {
    const res: any = { statusCode: 200, setHeader() {}, on() {}, off() {} };
    res.end = (b?: string) => resolve({ status: res.statusCode, body: b ? JSON.parse(b) : null });
    setTimeout(() => resolve({ status: -1, body: 'pending' }), 3000);
    void h(req, res, () => resolve({ status: -2, body: 'next' }));
  });
}
const ok = (result: string, extra: Record<string, unknown> = {}) => ({ subtype: 'success', is_error: false, result, ...extra });

async function main() {
  const llm = handlerOf(llmPlugin());
  fake.mode = 'script';

  // API errors after the CLI's own retries come back as "success" with is_error
  fake.script = [{ subtype: 'success', is_error: true, result: 'API Error: Repeated 529 Overloaded errors', total_cost_usd: 0 }];
  let r = await call(llm, 'west', 'm1');
  check('an API error (is_error) is an error, not the model\'s reply', r.status === 500 && /529 Overloaded/.test(r.body?.error), JSON.stringify(r.body));
  check('an overload may pass later: retryable', r.body?.retryable === true);
  check('the session runs the pinned model id, not the CLI alias (D44)', fake.lastOptions?.model === 'claude-sonnet-5-5', String(fake.lastOptions?.model));
  check('the session is given the budget cap (maxBudgetUsd)', typeof fake.lastOptions?.maxBudgetUsd === 'number' && fake.lastOptions.maxBudgetUsd > 0, String(fake.lastOptions?.maxBudgetUsd));

  fake.script = [{ subtype: 'success', is_error: true, result: "You've hit your session limit · resets 3:45pm" }];
  r = await call(llm, 'west', 'm2');
  check('a plan limit is not retryable and its text reaches the browser', r.status === 500 && r.body?.retryable === false && /session limit/.test(r.body?.error), JSON.stringify(r.body));

  fake.script = [{ subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }];
  r = await call(llm, 'west', 'm3');
  check('a login problem is not retryable', r.status === 500 && r.body?.retryable === false, JSON.stringify(r.body));

  fake.script = [{ subtype: 'error_max_budget_usd', is_error: true, errors: ['budget of $5 reached'] }];
  r = await call(llm, 'west', 'm4');
  check('the budget cap is not retryable and says why', r.status === 500 && r.body?.retryable === false && /error_max_budget_usd/.test(r.body?.error) && /budget of \$5/.test(r.body?.error), JSON.stringify(r.body));

  fake.script = [{ subtype: 'error_during_execution', is_error: true, errors: [] }];
  r = await call(llm, 'west', 'm5');
  check('an execution error is retryable', r.status === 500 && r.body?.retryable === true, JSON.stringify(r.body));

  fake.script = [{ subtype: 'success', is_error: true, result: '' }];
  r = await call(llm, 'west', 'm6');
  check('an API error without text still says it is an API error', r.status === 500 && r.body?.error === 'LLM API error', JSON.stringify(r.body));

  // Cost and tokens per answer: the SDK reports a running total per session
  const usage = (i: number, o: number, cr: number) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: 0 });
  fake.script = [
    ok('{"a":1}', { total_cost_usd: 0.01, usage: usage(3000, 200, 0), duration_api_ms: 1800, num_turns: 1, modelUsage: { 'claude-sonnet-5-5': {} } }),
    ok('{"a":2}', { total_cost_usd: 0.025, usage: usage(400, 250, 3000), duration_api_ms: 1500, num_turns: 1, modelUsage: { 'claude-sonnet-5-5': {} } }),
  ];
  const a1 = await call(llm, 'east', 'm7');
  const a2 = await call(llm, 'east', 'm7');
  check('answer 1: cost of this answer, tokens, API time, model id', a1.status === 200 && Math.abs(a1.body.costUsd - 0.01) < 1e-9 && a1.body.inputTokens === 3000 && a1.body.outputTokens === 200 && a1.body.apiMs === 1800 && a1.body.modelIds?.[0] === 'claude-sonnet-5-5', JSON.stringify(a1.body));
  check('answer 2: only its own cost (running total minus the last), cached tokens', a2.status === 200 && Math.abs(a2.body.costUsd - 0.015) < 1e-9 && a2.body.cacheReadTokens === 3000, JSON.stringify(a2.body));
  check('the reply text itself is unchanged', a1.body.text === '{"a":1}' && a2.body.text === '{"a":2}');

  // An error result with zeroed figures in between must not reset the running total
  fake.script = [{ subtype: 'success', is_error: true, result: 'API Error: Repeated 529 Overloaded errors', total_cost_usd: 0 }, ok('{"a":2b}', { total_cost_usd: 0.03 })];
  await call(llm, 'east', 'm7');
  const a2b = await call(llm, 'east', 'm7');
  check('a zeroed total in an error result does not inflate the next answer\'s cost', a2b.status === 200 && Math.abs(a2b.body.costUsd - 0.005) < 1e-9, JSON.stringify(a2b.body));

  fake.script = [ok('{"a":3}')];
  const a3 = await call(llm, 'east', 'm8');
  check('an answer without figures still works (figures null)', a3.status === 200 && a3.body.costUsd === null && a3.body.inputTokens === null && Array.isArray(a3.body.modelIds), JSON.stringify(a3.body));

  // A session that reported an error keeps working for the next request of the same match
  fake.script = [{ subtype: 'success', is_error: true, result: 'API Error: Request rejected (429)' }, ok('{"after":"429"}')];
  const e1 = await call(llm, 'west', 'm9');
  const sessionsBefore = fake.created;
  const e2 = await call(llm, 'west', 'm9');
  check('after a rate-limit error the same session (with its memory) answers the next request', e1.status === 500 && e1.body.retryable === true && e2.status === 200 && e2.body.text === '{"after":"429"}' && fake.created === sessionsBefore, `${JSON.stringify(e1.body)} / ${JSON.stringify(e2.body)}, sessions ${sessionsBefore} → ${fake.created}`);

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
void main();
