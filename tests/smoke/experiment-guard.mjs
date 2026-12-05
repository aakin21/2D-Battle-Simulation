// Preloaded (node --import) into every process of the experiment runner that experiment.ts
// starts, and into each of its worker threads (they inherit the option): any connection to a host
// other than 127.0.0.1 is refused and written to $EXP_GUARD_LOG, so the suite can show that the
// runner never asked anything of any other host.
import net from 'node:net';
import tls from 'node:tls';
import { appendFileSync } from 'node:fs';

const log = process.env.EXP_GUARD_LOG;
const note = (what) => {
  if (log) appendFileSync(log, `${what}\n`);
};

const fetch0 = globalThis.fetch;
globalThis.fetch = function guardedFetch(input, init) {
  let host = '';
  try {
    host = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      .hostname;
  } catch {
    // not an address
  }
  if (host !== '127.0.0.1') {
    note(`fetch ${host || String(input)}`);
    return Promise.reject(new TypeError('guard: only 127.0.0.1'));
  }
  return fetch0(input, init);
};

for (const [mod, name] of [
  [net, 'net'],
  [tls, 'tls'],
]) {
  const connect = mod.connect;
  const guarded = function (...args) {
    const a = args[0];
    const host =
      a && typeof a === 'object'
        ? (a.host ?? (a.path ? '(ipc)' : 'localhost'))
        : typeof args[1] === 'string'
          ? args[1]
          : 'localhost';
    if (host !== '127.0.0.1' && host !== '(ipc)') {
      note(`${name} ${host}`);
      throw new Error('guard: only 127.0.0.1');
    }
    return connect.apply(this, args);
  };
  mod.connect = guarded;
  if (mod === net) mod.createConnection = guarded;
}
