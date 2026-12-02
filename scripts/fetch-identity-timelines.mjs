import fs from 'node:fs';
import path from 'node:path';
import { DATA, readJson, writeJson } from '../src/lib/store.js';
import { newProfileCache } from '../src/resolve/profiles.js';
import { normalizeHandle, nameMatch } from '../src/resolve/handles.js';
import { fetchTimelines } from '../src/collect/timelines.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const limit = Number(option('limit', 40));
const write = has('write');
const day = new Date().toISOString().slice(0, 10);

const players = readJson('players.json', []);
const profiles = newProfileCache(readJson('profiles.json', null));
const polled = readJson('cache/identity-timelines.json', {});
const scoped = players.filter((player) => player.classYear === classYear && player.identity?.status === 'review');

const targets = new Map();
for (const player of scoped) {
  const checked = player.identity?.sourcesChecked || [];
  const handles = new Set();
  for (const source of checked) for (const handle of source.handles || []) {
    const normalized = normalizeHandle(handle).handle;
    if (!normalized) continue;
    const entry = profiles.handles[normalized];
    if (!entry || entry.miss || nameMatch(player, entry.name || '').level === 'none') continue;
    handles.add(normalized);
  }
  for (const source of player.handleEvidence?.sources || []) {
    const normalized = normalizeHandle(source?.value).handle;
    if (!normalized) continue;
    const entry = profiles.handles[normalized];
    if (entry && !entry.miss && nameMatch(player, entry.name || '').level !== 'none') handles.add(normalized);
  }
  if (player.handle) {
    const normalized = normalizeHandle(player.handle).handle;
    if (normalized) handles.add(normalized);
  }
  for (const handle of handles) {
    if (!targets.has(handle)) targets.set(handle, []);
    targets.get(handle).push(player);
  }
}

const due = [...targets.keys()].filter((handle) => {
  const at = polled[handle]?.at;
  return !at || Date.now() - Date.parse(at) > 18 * 3600e3;
}).slice(0, limit);

console.log(`review players ${scoped.length}, candidate handles ${targets.size}, due ${due.length}`);
if (!due.length) process.exit(0);
const result = await fetchTimelines(due, { profiles, concurrency: 2, pauseMs: 650, deadlineMs: 360_000, attempts: 3, priority: new Set(due) });
console.log(`timelines: ${result.stats.answered} of ${result.stats.asked} answered, ${result.posts.length} posts`);

const file = path.join(DATA, 'raw', `timelines-${day}.ndjson`);
const existing = fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean)
  : [];
const byId = new Map(existing.map((post) => [post.id, post]));
for (const post of result.posts) byId.set(post.id, post);
const posts = [...byId.values()].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

if (write) {
  fs.writeFileSync(file, posts.map((post) => JSON.stringify(post)).join('\n') + '\n');
  const now = new Date().toISOString();
  for (const handle of due) {
    polled[handle] = {
      at: now,
      answered: result.answered.includes(handle),
      posts: result.posts.filter((post) => post.author === handle).length,
    };
  }
  writeJson('cache/identity-timelines.json', polled);
  writeJson('profiles.json', profiles);
  console.log(`wrote ${posts.length} timeline posts to data/raw/${path.basename(file)} and ${due.length} poll marks`);
} else {
  console.log('dry run: add --write to save the timeline posts');
}
