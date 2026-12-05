// Stands in for the Workers runtime's `cloudflare:workers` module when tacticalproxy.ts is built
// for Node (esbuild --alias:cloudflare:workers=./tacticalproxy-cf.ts): the base class keeps ctx
// and env, as the runtime's does.
export class DurableObject<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;
  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
