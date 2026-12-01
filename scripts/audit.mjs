import fs from 'node:fs';
import path from 'node:path';
import { DATA, readJson, readNdjson } from '../src/lib/store.js';

const days = Number(process.argv[2] || 3);
const files = fs.existsSync(path.join(DATA, 'audit')) ? fs.readdirSync(path.join(DATA, 'audit')).sort().slice(-days) : [];
const sum = (rows, pick) => rows.reduce((total, row) => total + (pick(row) || 0), 0);
const top = (counts, n = 14) => Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n);
const reasons = {};

console.log('day         runs  apify  timelines  x-search  candidates  recorded  new  tracker-new  waiting  commits');
for (const file of files) {
  const rows = readNdjson(`audit/${file}`).filter((r) => r.offers);
  for (const row of rows) for (const [reason, n] of Object.entries(row.offers.reasons || {})) reasons[reason] = (reasons[reason] || 0) + n;
  console.log([file.slice(0, 10), String(rows.length).padStart(4), String(sum(rows, (r) => r.sources?.apify?.posts)).padStart(6),
    String(sum(rows, (r) => r.sources?.timelines?.posts)).padStart(10),
    String(sum(rows, (r) => r.sources?.x?.posts)).padStart(9), String(sum(rows, (r) => r.offers.candidates)).padStart(11),
    String(sum(rows, (r) => r.offers.accepted)).padStart(9), String(sum(rows, (r) => r.offers.brandNew)).padStart(4),
    String(sum(rows, (r) => r.trackers?.newOffers)).padStart(12), String(rows.at(-1)?.offers.pending ?? 0).padStart(8),
    String(sum(rows, (r) => r.commits?.accepted)).padStart(8)].join(' '));
}

console.log('\nwhy offer posts were not recorded:');
for (const [reason, n] of top(reasons)) console.log(`  ${String(n).padStart(6)}  ${reason}`);

const state = readJson('state.json', {});
const apify = state.apify;
if (apify?.budget) {
  console.log(`\napify: $${apify.budget.usedUsd} of $${apify.budget.capUsd} this cycle (ends ${apify.budget.cycleEnd}), $${apify.spentToday} today`);
  for (const [tier, info] of Object.entries(apify.tiers || {})) console.log(`  ${tier.padEnd(8)} searched through ${info.through}  about ${info.rate ?? '?'} results/hour${info.skipped ? `  (${info.skipped})` : ''}`);
}
if (state.xLane) console.log(`direct search: refused since ${state.xLane.at}; add a different session to turn it back on`);

const samples = readNdjson(`audit/${files.at(-1) || ''}`).at(-1)?.offers?.samples || [];
if (samples.length) {
  console.log('\nrecent rejected samples:');
  for (const s of samples) console.log(`  [${s.reason}] ${s.url || s.author}\n      ${s.text}`);
}

const offers = readJson('offers.json', []);
const players = readJson('players.json', []);
const pct = (field) => `${field} ${Math.round((100 * players.filter((p) => p[field]).length) / Math.max(1, players.length))}%`;
console.log(`\nledger: ${offers.length} offers, ${players.length} players; ${['handle', 'position', 'state', 'highSchool', 'height'].map(pct).join(', ')}`);
