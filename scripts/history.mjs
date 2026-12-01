import fs from 'node:fs';
import path from 'node:path';
import { DATA, readJson, writeJson, appendNdjson, readNdjson } from '../src/lib/store.js';
import { fetchHistory } from '../src/collect/history.js';
import { relevant, historyQueue, nextProgress } from '../src/histories.js';
import { seniorClass } from '../src/extract/offers.js';
import { newProfileCache } from '../src/resolve/profiles.js';
import { openLedger } from '../src/ledger.js';
import { fetchPublicRecruiting } from '../src/collect/public-recruiting.js';
import { newCommitDb, applyStanding } from '../src/commits.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const from = option('from', null);
const count = Number(option('players', 0));
const minutes = Number(option('minutes', 60));
const now = new Date().toISOString();
const players = readJson('players.json', []);
const db = openLedger(players, readJson('offers.json', []), []);
const progress = readJson('history.json', {});
const profiles = newProfileCache(readJson('profiles.json', null));
const byHandle = new Map(players.filter((p) => p.handle).map((p) => [p.handle, p]));
const rawDir = path.join(DATA, 'raw');
const file = `raw/history-${now.slice(0, 10)}.ndjson`;
const seen = new Set((fs.existsSync(rawDir) ? fs.readdirSync(rawDir) : []).filter((f) => f.startsWith('history-'))
  .flatMap((f) => readNdjson(`raw/${f}`).map((p) => `${p.seenOn}:${p.id}`)));
let added = 0;
const keep = (player, posts) => {
  const rows = posts.filter((p) => relevant(p, player) && !seen.has(`${p.seenOn}:${p.id}`));
  for (const p of rows) seen.add(`${p.seenOn}:${p.id}`);
  appendNdjson(file, rows.map(({ mentioned, ...p }) => p));
  added += rows.length;
};

if (from) {
  let used = 0;
  for (const name of fs.readdirSync(from)) {
    const pulled = JSON.parse(fs.readFileSync(path.join(from, name), 'utf8'));
    const player = byHandle.get(pulled.handle);
    if (!player) continue;
    keep(player, pulled.posts);
    progress[player.handle] = { at: now, done: !!pulled.done, cursor: pulled.done ? null : pulled.cursor, pages: pulled.pages };
    used++;
  }
  console.log(`history: ${used} pulled accounts, ${added} relevant posts added to data/${file}`);
} else {
  const queue = historyQueue(db, progress, { senior: seniorClass(now), limit: count || 25 });
  const deadline = Date.now() + minutes * 60e3;
  for (const player of queue) {
    if (Date.now() > deadline) break;
    const held = progress[player.handle];
    const result = await fetchHistory(player.handle, { cursor: held && !held.done ? held.cursor : null, maxPages: 30, profiles, deadline: Math.min(deadline, Date.now() + 120e3) });
    keep(player, result.posts);
    progress[player.handle] = nextProgress(held, result, new Date().toISOString());
    console.log(`${player.handle}: ${result.pages} pages, ${result.done ? 'complete' : 'partial'}`);
  }
  console.log(`history: ${queue.length} accounts asked, ${added} relevant posts added to data/${file}`);
  writeJson('profiles.json', profiles);
}
writeJson('history.json', progress);
if (args.includes('--commitments')) {
  const cdb = newCommitDb(readJson('commits.json', []));
  const { standing } = await fetchPublicRecruiting(new Date());
  console.log(`commitments: ${applyStanding(cdb, db, standing, now)} older commitment events from the public directory`);
  writeJson('commits.json', cdb.events);
}
console.log('run npm run replay to read them');
