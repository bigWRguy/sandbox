import fs from 'node:fs';
import { readJson, writeJson } from '../src/lib/store.js';
import { nameKey, fuzzyKey } from '../src/resolve/players.js';
import { directoryRows, indexDirectory, profileIndex, decidePlayer } from '../src/resolve/identity.js';
import { newProfileCache, cachedProfile } from '../src/resolve/profiles.js';
import { normalizeHandle } from '../src/resolve/handles.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const sampleSize = Number(option('sample', 100));
const write = has('write');

const players = readJson('players.json', []);
const profiles = newProfileCache(readJson('profiles.json', null));
const directory = JSON.parse(fs.readFileSync('data/cache/offerwire-public-profile.json', 'utf8'));
const directoryIndex = indexDirectory(directoryRows(directory));
const profileIdx = profileIndex(profiles);
const corpus = readJson('cache/identity-corpus.json', null);
const authorIndex = new Map(Object.entries(corpus?.authors || {}));
const authorLetters = new Map(Object.entries(corpus?.authorLetters || {}));
const mentionIndex = new Map(Object.entries(corpus?.mentions || {}));

const on3Search = readJson('cache/on3-search.json', {});
const on3Profiles = readJson('cache/on3-profiles.json', {});
const on3BySlug = new Map(Object.entries(on3Profiles).filter(([, value]) => value && !value.miss));
function on3For(player) {
  const entry = on3Search[nameKey(player.name)];
  if (!entry || !entry.rows) return [];
  const key = nameKey(player.name);
  return entry.rows.filter((row) => nameKey(row.name) === key
    && (row.classYear == null || row.classYear === player.classYear)
    && (!player.state || !row.state || player.state === row.state))
    .map((row) => ({ ...row, ...(on3BySlug.get(row.slug) || {}) }))
    .filter((row) => row.profileId);
}

const linked = players.filter((player) => player.classYear === classYear && player.handle && player.identity?.status === 'linked');
const nameCounts = new Map();
for (const player of players) {
  const key = nameKey(player.name);
  if (key) nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
}
const stable = linked.filter((player) => !players.some((other) => other.id !== player.id && other.handle === player.handle)
  && (nameCounts.get(nameKey(player.name)) || 0) === 1);
const ranked = stable
  .map((player) => {
    const rows = directoryIndex.get(nameKey(player.name)) || [];
    const dir = rows.filter((row) => row.classYear === player.classYear).length;
    const author = (authorIndex.get(nameKey(player.name)) || []).length;
    return { player, score: dir ? 2 : author ? 1 : 0 };
  })
  .sort((a, b) => b.score - a.score || a.player.name.localeCompare(b.player.name));
const sample = [];
const buckets = [ranked.filter((x) => x.score === 2), ranked.filter((x) => x.score === 1), ranked.filter((x) => x.score === 0)];
const per = Math.ceil(sampleSize / 3);
for (const bucket of buckets) sample.push(...bucket.slice(0, per));
const chosen = sample.slice(0, sampleSize);

const assignments = new Map();
for (const player of players) {
  const handle = normalizeHandle(player.handle).handle;
  if (!handle) continue;
  if (!assignments.has(handle)) assignments.set(handle, []);
  assignments.get(handle).push(player);
}
const lookup = async (handle) => {
  const normalized = normalizeHandle(handle).handle;
  const found = normalized ? cachedProfile(profiles, normalized) : undefined;
  return { found: found === undefined ? null : found, cached: true };
};

const results = [];
for (const { player, score } of chosen) {
  const original = player.handle;
  const blank = { ...player, handle: null, xId: null, handleEvidence: null, identity: undefined };
  const decision = await decidePlayer(blank, {
    players: players.map((other) => other.id === player.id ? blank : other),
    directoryIndex, profiles: profileIdx, authorIndex, authorLetters, mentionIndex,
    on3Index: new Map([[nameKey(player.name), on3For(player)]]), assignments, lookup, nowIso: new Date().toISOString(),
  });
  const recovered = decision.status === 'linked' && decision.handle === original;
  const wrong = decision.status === 'linked' && decision.handle !== original;
  results.push({
    id: player.id, name: player.name, original, bucket: score === 2 ? 'directory' : score === 1 ? 'corpus' : 'no_source',
    status: decision.status, handle: decision.handle || null,
    recovered, wrong, reason: decision.reason || null, candidates: decision.candidates || [],
  });
}
const counts = {
  sample: results.length,
  recovered: results.filter((r) => r.recovered).length,
  wrong: results.filter((r) => r.wrong).length,
  review: results.filter((r) => r.status === 'review').length,
  no_account: results.filter((r) => r.status === 'no_account').length,
  not_player: results.filter((r) => r.status === 'not_player').length,
};
const precision = counts.recovered + counts.wrong ? counts.recovered / (counts.recovered + counts.wrong) : null;
const recall = counts.recovered / counts.sample;
const byBucket = {};
for (const row of results) {
  byBucket[row.bucket] ||= { sample: 0, recovered: 0, wrong: 0, review: 0 };
  byBucket[row.bucket].sample++;
  if (row.recovered) byBucket[row.bucket].recovered++;
  if (row.wrong) byBucket[row.bucket].wrong++;
  if (row.status === 'review') byBucket[row.bucket].review++;
}
const report = { classYear, sampleSize: counts.sample, counts, precision, recall, byBucket, results };
if (write) writeJson('identity-backtest.json', report);
console.log(JSON.stringify({ classYear, ...counts, precision, recall }, null, 2));
console.log(results.filter((r) => r.wrong || r.status !== 'linked').slice(0, 20).map((r) =>
  `${r.name}: original @${r.original} -> ${r.status}${r.handle ? ` @${r.handle}` : ''}${r.reason ? ` (${r.reason})` : ''}`).join('\n'));
if (!write) console.log('dry run: add --write to save the backtest report');
