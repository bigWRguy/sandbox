import { setTimeout as sleep } from 'node:timers/promises';
import { readJson, writeJson } from '../src/lib/store.js';
import { newProfileCache } from '../src/resolve/profiles.js';
import { normalizeHandle } from '../src/resolve/handles.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const limit = Number(option('limit', 300));
const write = has('write');
const pauseMs = Number(option('pause', 500));

const players = readJson('players.json', []);
const profiles = newProfileCache(readJson('profiles.json', null));
const targets = players.filter((player) => player.classYear === classYear && player.identity?.status === 'linked' && player.handle && !player.xId).slice(0, limit);
const stats = { targets: targets.length, found: 0, notFound: 0, failed: 0 };

for (const player of targets) {
  const handle = normalizeHandle(player.handle).handle;
  if (!handle) { stats.failed++; continue; }
  try {
    const response = await fetch(`https://api.fxtwitter.com/${handle}`, {
      headers: { 'user-agent': 'collector/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) { stats.notFound++; await sleep(pauseMs); continue; }
    const body = await response.json();
    const id = body?.user?.id;
    if (!id || !/^\d+$/.test(String(id))) { stats.notFound++; await sleep(pauseMs); continue; }
    player.xId = String(id);
    const entry = profiles.handles[handle] || {};
    profiles.handles[handle] = {
      ...entry, at: new Date().toISOString(), id: String(id),
      name: body.user.name || entry.name || null,
      bio: String(body.user.description || entry.bio || '').replace(/\s+/g, ' ').trim() || null,
      location: body.user.location || entry.location || null,
      followers: body.user.followers ?? entry.followers ?? null,
    };
    if (player.handleEvidence) {
      player.handleEvidence.xId = player.xId;
      for (const source of player.handleEvidence.sources || []) {
        if (source?.source === 'x') source.detail = { ...(source.detail || {}), xId: player.xId };
      }
    }
    stats.found++;
  } catch {
    stats.failed++;
  }
  await sleep(pauseMs);
}
if (write) {
  writeJson('players.json', players);
  writeJson('profiles.json', profiles);
}
console.log(JSON.stringify({ classYear, write, ...stats }, null, 2));
