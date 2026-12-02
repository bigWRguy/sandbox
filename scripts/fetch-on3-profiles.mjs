import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { readJson, writeJson } from '../src/lib/store.js';
import { nameKey } from '../src/resolve/players.js';
import { fetchOn3Profile, freshOn3 } from '../src/collect/on3.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const limit = Number(option('limit', 200));
const write = has('write');

const players = readJson('players.json', []);
const p27 = players.filter((player) => player.classYear === 2027);
const byName = new Map();
for (const player of p27) {
  const key = nameKey(player.name);
  if (!key) continue;
  if (!byName.has(key)) byName.set(key, []);
  byName.get(key).push(player);
}
const xml = fs.readFileSync('data/cache/on3-football-2027.xml', 'utf8');
const rows = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => {
  const url = match[1];
  const full = url.match(/\/rivals\/([^/]+)\/$/)?.[1] || '';
  const slug = full.replace(/-\d+$/, '');
  const name = slug.split('-').filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
  return { name, slug: full, url };
});
const byKey = new Map();
for (const row of rows) {
  const key = nameKey(row.name);
  if (!key) continue;
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key).push(row);
}
const cache = readJson('cache/on3-profiles.json', {});
const targets = [];
for (const player of p27) {
  const matches = (byKey.get(nameKey(player.name)) || []).filter((row) => row.slug);
  if (matches.length !== 1) continue;
  const row = matches[0];
  const existing = cache[row.slug];
  if (existing && !existing.miss && existing.classYear === player.classYear) continue;
  targets.push({ player, row });
}
const chosen = targets.slice(0, limit);
console.log(`On3 profile targets ${targets.length}, fetching ${chosen.length}`);
const stats = { asked: 0, found: 0, failed: 0 };
for (const { row } of chosen) {
  stats.asked++;
  try {
    const profile = await fetchOn3Profile(row.slug);
    profile.at = new Date().toISOString();
    cache[row.slug] = profile;
    stats.found++;
  } catch (error) {
    cache[row.slug] = { at: new Date().toISOString(), miss: true, error: error.message };
    stats.failed++;
  }
  await sleep(1100);
}
if (write) writeJson('cache/on3-profiles.json', cache);
console.log(JSON.stringify({ ...stats, write }, null, 2));
if (!write) console.log('dry run: add --write to save the On3 profiles');
