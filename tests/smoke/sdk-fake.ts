// A controllable stand-in for the Agent SDK's query(), so the LLM endpoint's sessions can be
// tested without any model. globalThis.__fakeSdk.mode decides how the next session behaves:
//   'silent' never answers (until closed), 'end' finishes at once, 'echo' answers every prompt,
//   'script' answers each prompt with the next result fields from __fakeSdk.script (as the real
//   SDK's result message: subtype, is_error, result, total_cost_usd, usage, modelUsage, ...).
// The options of the latest query() are kept in __fakeSdk.lastOptions.
type Mode = 'silent' | 'end' | 'echo' | 'script';
const state = ((globalThis as any).__fakeSdk ??= { mode: 'silent' as Mode, created: 0, script: [] as any[], lastOptions: null as unknown });

export function query({ prompt, options }: { prompt: AsyncIterable<any>; options: unknown }) {
  const mode: Mode = state.mode;
  state.created++;
  state.lastOptions = options;
  let closed = false;
  let wake: (() => void) | null = null;
  async function* run() {
    if (mode === 'end') return;
    if (mode === 'echo') {
      for await (const m of prompt) {
        if (closed) return;
        yield { type: 'result', subtype: 'success', result: `echo: ${m.message.content}` };
      }
      return;
    }
    if (mode === 'script') {
      for await (const m of prompt) {
        if (closed) return;
        const next = state.script.shift() ?? { subtype: 'success', is_error: false, result: `echo: ${m.message.content}` };
        yield { type: 'result', ...next };
      }
      return;
    }
    void (async () => {
      for await (const _ of prompt) if (closed) break;
    })();
    while (!closed) await new Promise<void>((r) => (wake = r));
  }
  return Object.assign(run(), {
    close() {
      closed = true;
      wake?.();
    },
  });
}
export type Query = any;
export type SDKUserMessage = any;
