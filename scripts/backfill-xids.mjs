import { setTimeout as sleep } from 'node:timers/promises';
import { readJson, writeJson } from '../src/lib/store.js';
import { newProfileCache, lookupProfile } from '../src/resolve/profiles.js';
import { normalizeHandle } from '../src/resolve/handles.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const limit = Number(option('limit', 900));
const write = has('write');
const concurrency = Number(option('concurrency', 3));
const pauseMs = Number(option('pause', 250));
const observedAt = new Date().toISOString();

const players = readJson('players.json', []);
const profiles = newProfileCache(readJson('profiles.json', null));
const targets = players.filter((player) => player.classYear === classYear && player.identity?.status === 'linked' && player.handle && !player.xId)
  .slice(0, limit);
const stats = { targets: targets.length, found: 0, missing: 0, failed: 0 };

let next = 0;
const worker = async () => {
  while (next < targets.length) {
    const player = targets[next++];
    const handle = normalizeHandle(player.handle).handle;
    if (!handle) { stats.failed++; continue; }
    const result = await lookupProfile(profiles, handle, { force: true, nowIso: observedAt });
    if (result.found?.id) {
      player.xId = String(result.found.id);
      if (player.handleEvidence) {
        player.handleEvidence.xId = player.xId;
        for (const source of player.handleEvidence.sources || []) {
          if (source?.source === 'x') source.detail = { ...(source.detail || {}), xId: player.xId };
        }
      }
      stats.found++;
    } else if (result.answered) stats.missing++;
    else stats.failed++;
    await sleep(pauseMs);
  }
};
await Promise.all(Array.from({ length: concurrency }, worker));

if (write) {
  writeJson('players.json', players);
  writeJson('profiles.json', profiles);
}
console.log(JSON.stringify({ classYear, write, ...stats }, null, 2));
if (!write) console.log('dry run: add --write to save X ids');
