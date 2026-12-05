// Converts one logged Jev request to Snap's format (src/ai/Snap.ts) and prints it as JSON.
import { readFileSync } from 'node:fs';
import { toSnapRequest } from '../../../src/ai/Snap';
const log = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const x = log.ai.east.jev.exchanges[5];
process.stdout.write(JSON.stringify(toSnapRequest(x.request)));
