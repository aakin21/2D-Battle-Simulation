// /api/llm with a client that goes away mid-body (no 'end', no 'error'): must be answered, not
// left pending. Build with --format=esm --alias:@anthropic-ai/claude-agent-sdk=./sdk-fake.ts
import { EventEmitter } from 'node:events';
import { llmPlugin } from '../../server/llmPlugin';
let h: any = null;
(llmPlugin() as any).configureServer({ middlewares: { use: (a: any, b?: any) => (h = b ?? a) }, httpServer: { on() {} } });
const req: any = new EventEmitter();
Object.assign(req, { method: 'POST', url: '/api/llm', headers: { host: 'localhost:5173' }, destroy() {} });
const res: any = { statusCode: 200, setHeader() {}, end: (b: string) => { console.log(`answered ${res.statusCode} ${b}`); done = true; } };
let done = false;
const p = h(req, res, () => {});
req.emit('data', '{"side":"we');
req.emit('close'); // the client went away mid-body: no 'end', no 'error'
setTimeout(() => { console.log(done ? 'PASS  a request closed mid-body is answered (not left pending)' : 'FAIL  a request closed mid-body stays pending forever'); process.exit(0); }, 500);
void p;
