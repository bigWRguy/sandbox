import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { DATA, readJson, writeJson } from '../src/lib/store.js';
import { ingestOffers, isOfferCandidate, hydrate, enrichPlayers, playersNeedingProfiles } from '../src/ingest.js';
import { openLedger, mergeDuplicates } from '../src/ledger.js';
import { commitCandidate, newCommitDb, processCommits, tidyEvents } from '../src/commits.js';
import { ingestSignings } from '../src/signings.js';
import { signCandidate } from '../src/extract/signed.js';
import { applyHistory, bioEvidence } from '../src/histories.js';
import { markUndated } from '../src/dates.js';
import { knownAccounts, writeSite } from '../src/pipeline.js';
import { buildAffiliations } from '../src/resolve/affiliations.js';
import { newProfileCache, lookupProfiles } from '../src/resolve/profiles.js';
import { loadStaff, pruneOffers, pruneStaff } from '../src/resolve/staff.js';
import { loadBios, bioVeto } from '../src/resolve/coachbio.js';
import { settlePositions } from '../src/resolve/coaches.js';
import { fillPositions } from '../src/resolve/positions.js';
import { decorateOffers } from '../src/resolve/tiers.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const write = args.includes('--write');
const from = option('from', '2000-01-01');
const to = option('to', '2100-01-01');
const lookupCap = Number(option('lookups', 0));
const enrichCap = Number(option('enrich', 0));
const report = option('report', null);

const known = knownAccounts();
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const db = openLedger(readJson('players.json', []), readJson('offers.json', []), removed.blocked, removed.offers);
const cdb = newCommitDb(readJson('commits.json', []));
const staff = loadStaff(readJson('staff.json', null));
const bios = loadBios(readJson('coachbios.json', null));
const profiles = newProfileCache(readJson('profiles.json', null));
const before = { offers: db.offers.length, players: db.players.length, commits: cdb.events.length };

const offerPosts = new Map();
const commitPosts = new Map();
const signPosts = new Map();
const histories = new Map();
const rawDir = path.join(DATA, 'raw');
for (const file of fs.existsSync(rawDir) ? fs.readdirSync(rawDir).sort() : []) {
  const day = file.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '';
  if (!file.startsWith('history-') && (day < from || day > to)) continue;
  const lines = readline.createInterface({ input: fs.createReadStream(path.join(rawDir, file)), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    let post;
    try { post = JSON.parse(line); } catch { continue; }
    if (!post.id || !post.createdAt) continue;
    if (file.startsWith('history-')) {
      if (!post.seenOn) continue;
      if (!histories.has(post.seenOn)) histories.set(post.seenOn, new Map());
      histories.get(post.seenOn).set(post.id, post);
      continue;
    }
    if (!offerPosts.has(post.id) && isOfferCandidate(post)) offerPosts.set(post.id, post);
    if (!commitPosts.has(post.id) && commitCandidate(post)) commitPosts.set(post.id, post);
    if (!signPosts.has(post.id) && signCandidate(post)) signPosts.set(post.id, post);
  }
}
const ordered = (map) => [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
console.log(`archive: ${offerPosts.size} offer posts, ${commitPosts.size} commitment posts`);

let budget = lookupCap;
const lookup = async (handles) => {
  if (budget <= 0) return;
  const stats = await lookupProfiles(profiles, handles, { limit: budget, deadlineMs: 45 * 60e3, concurrency: 4 });
  budget -= stats.asked;
  console.log(`  profile lookups: ${stats.asked} asked, ${stats.found} found, ${budget} left`);
};

const observedAt = new Date().toISOString();
const context = () => buildAffiliations({ cached: readJson('affiliations.json', null), offers: db.offers, players: db.players, known, bios, profiles });
let affiliations = context();
const first = await ingestOffers(ordered(offerPosts), { db, affiliations, known, staff, bios, profiles, lookup, observedAt, rounds: 2 });
console.log(`pass 1: ${first.stats.accepted} posts recorded, ${db.newOffers.length} new offers, ${first.stats.pending} unresolved`);
affiliations = context();
const second = await ingestOffers(first.waiting.map((w) => w.post).reverse(), { db, affiliations, known, staff, bios, profiles, lookup, observedAt, rounds: 2 });
console.log(`pass 2: ${second.stats.accepted} more posts recorded, ${db.newOffers.length} new offers total`);

const commits = processCommits(ordered(commitPosts).map((p) => hydrate(p, profiles)), { cdb, db, affiliations, known, observedAt, audit: {} });
console.log(`commits: ${commits.accepted} accepted, ${cdb.newEvents.length} new events`);
const signings = await ingestSignings(ordered(signPosts), { cdb, db, affiliations, known, profiles, observedAt }, lookup);
console.log(`signings: ${signPosts.size} posts, ${signings.stats.accepted} accepted, ${signings.stats.events} new signings`);

const owners = new Map(db.players.filter((p) => p.handle).map((p) => [p.handle, p]));
const fromHistory = { accounts: 0, offers: 0, events: 0 };
for (const [handle, posts] of histories) {
  const player = owners.get(handle);
  if (!player) continue;
  const result = await applyHistory(player, [...posts.values()], { db, cdb, affiliations, known, staff, bios, profiles, observedAt });
  fromHistory.accounts++;
  fromHistory.offers += result.offers;
  fromHistory.events += result.events;
}
console.log(`histories: ${fromHistory.accounts} accounts, ${fromHistory.offers} new offers, ${fromHistory.events} new commitment events`);

const swept = pruneOffers(db.offers, staff, known, bios, bioVeto);
db.offers = swept.kept;
db.offerMap = new Map(db.offers.map((o) => [`${o.playerId}::${o.schoolId}`, o]));
db.newOffers = db.newOffers.filter((o) => !swept.removed.includes(o));
pruneStaff(staff);
const merged = mergeDuplicates(db, cdb.events);
cdb.events = tidyEvents(cdb.events);
if (enrichCap) {
  budget = enrichCap;
  await lookup(playersNeedingProfiles(db, profiles, enrichCap));
}
const enriched = enrichPlayers(db, profiles, observedAt);
const bio = bioEvidence(db, profiles, observedAt);
console.log(`bios: ${bio.listed} listed offers, ${bio.stated} stated counts`);
fillPositions(db.players, [...db.offers, ...cdb.events], profiles);
const positions = settlePositions(db.offers, db.players, known, bios);
console.log(`written-offer reposts and recaps treated as undated: ${markUndated(db.offers, db.players)}`);
const tiers = decorateOffers(db.offers);
for (const p of db.players) {
  const stats = tiers.get(p.id);
  if (stats) p.offerCounts = { total: stats.total, p4: stats.p4, g5: stats.g5 };
  else delete p.offerCounts;
}
console.log(`removed by coach veto: ${swept.removed.length}, merged duplicates: ${merged.length}, profiles applied: ${enriched.filled} (class changed ${enriched.classChanged}), positions settled: ${positions.length}`);
console.log(`offers ${before.offers} -> ${db.offers.length}, players ${before.players} -> ${db.players.length}, commit events ${before.commits} -> ${cdb.events.length}`);
console.log('rejections:', Object.entries(first.stats.reasons).sort((a, b) => b[1] - a[1]).slice(0, 20));

writeJson('profiles.json', profiles);
if (report) fs.writeFileSync(report, JSON.stringify({ newOffers: db.newOffers, players: db.players, newEvents: cdb.newEvents, merged, removed: swept.removed }));
if (write) {
  db.offers.sort((a, b) => new Date(b.offeredAt) - new Date(a.offeredAt));
  writeJson('offers.json', db.offers);
  writeJson('players.json', db.players);
  writeJson('removed.json', { ...removed, blocked: [...db.blocked].sort(), offers: [...(removed.offers || []), ...db.removed], players: [...(removed.players || []), ...(db.mergedPlayers || [])] });
  writeJson('commits.json', cdb.events);
  writeJson('affiliations.json', affiliations);
  writeJson('staff.json', staff);
  const state = readJson('state.json', {});
  writeSite(db, cdb, { observedAt, state, sources: { replay: { ok: true } }, audit: state.lastAudit || { sources: {} }, lines: [`archive replayed ${observedAt}`], pending: 0, runMs: 0, wl: readJson('watchlist.json', { handles: {} }) });
  console.log('written');
} else console.log('dry run: nothing written (add --write)');
