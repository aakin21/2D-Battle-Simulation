// Test-only replay fixtures for frontend.sh (2026-11-21, as welcome-fixture.ts; 2026-11-22: a
// "many" folder with two entries): a SYNTHETIC battle (made-up frames, no
// simulation, no AI) written as a .replay with the repository's own encodeReplay, plus the
// replays/index.json files the title screen reads. Never shipped: written under out/frontend/.
// Usage: node out/frontend/fixture.js <out dir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeReplay, REPLAY_FORMAT } from '@repo/src/replay/Replay';

const dir = process.argv[2];
const grid = Array.from({ length: 150 }, () => Array(150).fill(0));
const units: any[] = [];
for (const faction of [0, 1]) {
  for (let h = 1; h <= 3; h++) units.push({ id: `h${faction}${h}`, type: 1, faction, maxHp: 200, sight: 20, heroIndex: h, charismaRadius: 8 });
  for (let s = 0; s < 30; s++) units.push({ id: `s${faction}${s}`, type: 0, faction, maxHp: 50, sight: 12 });
}
// Each unit walks from its side toward the middle over 40 s, 3 frames per second
const frames: any[] = [];
for (let k = 0; k <= 120; k++) {
  const t = k / 3;
  const n = units.length;
  const f = { t, idx: new Uint16Array(n), x: new Int16Array(n), y: new Int16Array(n), hp: new Uint16Array(n), state: new Uint8Array(n), courage: new Uint8Array(n), heroes: [] as any[], objective: { holders: [], scores: { friendly: 0, enemy: 0 }, baseHp: [] } };
  units.forEach((u, i) => {
    const row = i % 33;
    const startX = u.faction === 0 ? 30 : 120;
    const x = startX + (u.faction === 0 ? 1 : -1) * Math.min(35, t);
    f.idx[i] = i;
    f.x[i] = Math.round(x * 10);
    f.y[i] = Math.round((40 + row * 2) * 10);
    f.hp[i] = u.maxHp;
    f.state[i] = t > 0 ? 1 : 0;
    f.courage[i] = 60;
    if (u.type === 1) f.heroes.push({ i, taskPoint: { x: 75, y: 75 }, command: { type: 'move', target: { x: 75, y: 75 } }, commandTime: 0 });
  });
  frames.push(f);
}
const col = (side: string) => `<div class="ai-head"><span class="ai-side-name ${side}-text">${side === 'west' ? 'West' : 'East'}</span></div><div class="ai-plan">Test fixture: no real AI answered.</div>`;
const header = {
  format: REPLAY_FORMAT, version: 1, app: 'frontend-fixture', savedAt: '2026-11-21T00:00:00Z',
  config: { mode: 'battle', warriorCount: 30, waveMultiplier: 0, terrainDensity: 'normal', heroesPerSide: 3, friendlyAI: 'jev+llm', enemyAI: 'llm', objective: 'elimination' },
  mapChoice: 'random', grid: '',
  objective: { mode: 'elimination', timeLimit: 500, points: [], bases: [] },
  units,
  panels: [
    { t: 0, key: 'layout', html: JSON.stringify({ west: true, east: true, two: true }) },
    { t: 0, key: 'west', html: col('west') },
    { t: 0, key: 'east', html: col('east') },
  ],
  result: null, frameCount: 0,
};

(async () => {
  const blob = await encodeReplay({ header, grid, frames } as any);
  const withDir = join(dir, 'fixture');
  const emptyDir = join(dir, 'empty');
  const badDir = join(dir, 'bad');
  const manyDir = join(dir, 'many');
  for (const d of [withDir, emptyDir, badDir, manyDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(withDir, 'test-battle.replay'), Buffer.from(await blob.arrayBuffer()));
  writeFileSync(join(withDir, 'index.json'), JSON.stringify({ replays: [{ file: '../index.html' }, { file: 'test-battle.replay', title: 'Test fixture battle' }] }));
  writeFileSync(join(emptyDir, 'index.json'), JSON.stringify({ replays: [] }));
  // Two shipped battles: Watch opens a short list
  for (const f of ['first.replay', 'second.replay']) writeFileSync(join(manyDir, f), Buffer.from(await blob.arrayBuffer()));
  writeFileSync(join(manyDir, 'index.json'), JSON.stringify({ replays: [{ file: 'first.replay', title: 'First fixture battle' }, { file: 'second.replay', title: 'Second fixture battle' }] }));
  // An index whose only entry is a damaged file: Watch is offered, and opening it is refused
  writeFileSync(join(badDir, 'broken.replay'), 'not a replay');
  writeFileSync(join(badDir, 'index.json'), JSON.stringify({ replays: [{ file: 'broken.replay' }] }));
  console.log(`fixtures in ${dir}`);
})();
