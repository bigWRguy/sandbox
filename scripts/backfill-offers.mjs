import fs from 'node:fs';
import { readJson, writeJson, sha1 } from '../src/lib/store.js';
import { openLedger, upsert, blockKeys, offerKey } from '../src/ledger.js';
import { buildAffiliations } from '../src/resolve/affiliations.js';
import { loadStaff } from '../src/resolve/staff.js';
import { loadBios } from '../src/resolve/coachbio.js';
import { newProfileCache } from '../src/resolve/profiles.js';
import { knownAccounts } from '../src/pipeline.js';
import { norm } from '../src/resolve/schools.js';
import { publishedFbs } from '../src/resolve/published.js';
import { nameKey, fuzzyKey } from '../src/resolve/players.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const write = has('write');
const limit = Number(option('limit', 0));
const observedAt = new Date().toISOString();

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const profiles = newProfileCache(readJson('profiles.json', null));
const db = openLedger(players, offers, removed.blocked, removed.offers);
const offersBefore = db.offers.length;
const originalOfferIds = new Set(db.offers.map((offer) => offer.id));
const originalPlayerIds = new Set(db.players.map((player) => player.id));
const affiliations = buildAffiliations({ cached: readJson('affiliations.json', null), offers: db.offers, players: db.players, known: knownAccounts(), bios: loadBios(readJson('coachbios.json', null)), profiles });
const directory = readJson('cache/identity-directory.json', null) || readJson('cache/offerwire-public-profile.json', null) || {};
const rows = Object.entries(directory).filter(([key]) => key === `CLASS_${classYear}`).flatMap(([, list]) => list);
const byName = new Map();
for (const row of rows) {
  const key = nameKey(row.name);
  if (!key) continue;
  if (!byName.has(key)) byName.set(key, []);
  byName.get(key).push(row);
}

const FAMILY = { QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', OL: 'OL', OT: 'OL', OG: 'OL', IOL: 'OL', C: 'OL', DL: 'DL', DT: 'DL', DE: 'DL', EDGE: 'DL', LB: 'LB', ILB: 'LB', OLB: 'LB', DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB' };
const family = (value) => FAMILY[String(value || '').toUpperCase()] || null;
const sameFamily = (a, b) => !family(a) || !family(b) || family(a) === family(b);
const compatible = (player, row) => {
  if (row.classYear != null && Number(row.classYear) !== player.classYear) return false;
  if (player.state && row.state && player.state !== row.state) return false;
  if (player.highSchool && row.hs && norm(player.highSchool) !== norm(row.hs)) return false;
  return true;
};
const firstCompatible = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  if (fuzzyKey(a) === fuzzyKey(b)) return true;
  if (a.length <= 2 && b.startsWith(a[0])) return true;
  if (b.length <= 2 && a.startsWith(b[0])) return true;
  return false;
};
function findRow(player) {
  const key = nameKey(player.name);
  let candidates = (byName.get(key) || []).filter((row) => compatible(player, row));
  if (!candidates.length) {
    const [first, ...rest] = (key || '').split(' ');
    const last = rest.length ? rest[rest.length - 1] : null;
    if (!last) return null;
    candidates = rows.filter((row) => {
      const rowKey = nameKey(row.name);
      if (!rowKey) return false;
      const [rowFirst, ...rowRest] = rowKey.split(' ');
      const rowLast = rowRest.length ? rowRest[rowRest.length - 1] : null;
      return rowLast === last && firstCompatible(first, rowFirst) && compatible(player, row);
    });
  }
  if (candidates.length === 1) return candidates[0];
  const samePosition = candidates.filter((row) => sameFamily(player.position, row.pos));
  if (samePosition.length === 1) return samePosition[0];
  if (samePosition.length > 1) candidates = samePosition;
  const narrowed = candidates.filter((row) => (player.state && row.state === player.state) || (player.highSchool && row.hs && norm(player.highSchool) === norm(row.hs)));
  return narrowed.length === 1 ? narrowed[0] : null;
}

function profileDate(value) {
  if (typeof value !== 'string') return NaN;
  const date = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2})$/);
  return date ? Date.parse(`${date[1]}/${date[2]}/20${date[3]} 00:00:00 GMT`) : NaN;
}

const scoped = players.filter((player) => player.classYear === classYear);
const report = {
  classYear, observedAt, players: scoped.length,
  matchedRows: 0, withOffers: 0, added: 0, already: 0, blocked: 0, unresolvedSchool: 0, ambiguousPlayer: 0, wrongPlayer: 0,
  skippedNotPlayer: 0, unresolved: {}, byPlayer: [],
};
let playerCount = 0;
for (const player of scoped) {
  if (limit && playerCount >= limit) break;
  playerCount++;
  if (player.identity?.status === 'not_player') { report.skippedNotPlayer++; continue; }
  const row = findRow(player);
  if (!row) continue;
  report.matchedRows++;
  const schoolNames = Array.isArray(row.offers) ? row.offers : [];
  if (!schoolNames.length) continue;
  report.withOffers++;
  const current = new Set(db.offers.filter((offer) => offer.playerId === player.id).map((offer) => offer.schoolId));
  const added = [];
  for (const name of schoolNames) {
    const published = publishedFbs(name);
    if (!published) { report.unresolvedSchool++; report.unresolved[name] = (report.unresolved[name] || 0) + 1; continue; }
    const id = published.id;
    const school = { id, name: published.name };
    if (current.has(id)) { report.already++; continue; }
    if (blockKeys(player.name, player.handle, id).some((key) => db.blocked.has(key))) { report.blocked++; continue; }
    const at = profileDate(row.offerDates?.[name]);
    const createdAt = Number.isFinite(at) ? new Date(at).toISOString() : (player.firstSeen || observedAt);
    const post = {
      id: `pr:${row.id || sha1(row.name)}:${id}`,
      author: 'Profile Recruiting',
      authorName: 'Profile Recruiting',
      createdAt,
      ...(Number.isFinite(at) ? { datePrecision: 'day' } : { dateKind: 'listed' }),
      text: `${player.name} received a football offer from ${school.name}.`,
      via: 'profile-recruiting',
      url: `https://profilefb.com/#recruit/${row.id || ''}`,
    };
    const record = {
      player_name: player.name,
      player_handle: player.handle || null,
      class_year: player.classYear,
      position: player.position || null,
      school_id: id,
      voice: 'tracker',
      attribution: { targetText: school.name, schoolEvidenceType: 'published_recruiting_record', affiliationSource: 'profile-recruiting' },
    };
    const beforePlayers = db.players.length;
    const offer = upsert(db, record, post, 0.4, observedAt);
    if (!offer) { report.ambiguousPlayer++; continue; }
    if (db.players.length !== beforePlayers && !originalPlayerIds.has(offer.playerId)) {
      report.wrongPlayer++;
      db.players = db.players.filter((p) => p.id !== offer.playerId);
      if (!originalOfferIds.has(offer.id)) db.offers = db.offers.filter((o) => o.id !== offer.id);
      continue;
    }
    if (offer.playerId !== player.id) {
      report.wrongPlayer++;
      if (!originalOfferIds.has(offer.id)) {
        db.offers = db.offers.filter((o) => o !== offer);
        db.offerMap.delete(offerKey(offer.playerId, offer.schoolId));
      }
      continue;
    }
    current.add(id);
    report.added++;
    added.push({ schoolId: id, school: school.name, date: Number.isFinite(at) ? createdAt.slice(0, 10) : null });
  }
  if (added.length) report.byPlayer.push({ name: player.name, handle: player.handle || null, added });
}

report.offersBefore = offersBefore;
report.offersAfter = db.offers.length;
report.playersBefore = originalPlayerIds.size;
report.playersAfter = db.players.length;

if (write) {
  db.offers.sort((a, b) => new Date(b.offeredAt) - new Date(a.offeredAt));
  writeJson('offers.json', db.offers);
  writeJson('players.json', db.players);
  writeJson('offer-backfill-report.json', report);
}
console.log(JSON.stringify({
  classYear, write,
  matchedRows: report.matchedRows,
  withOffers: report.withOffers,
  added: report.added,
  already: report.already,
  blocked: report.blocked,
  unresolvedSchool: report.unresolvedSchool,
  ambiguousPlayer: report.ambiguousPlayer,
  wrongPlayer: report.wrongPlayer,
  skippedNotPlayer: report.skippedNotPlayer,
  offers: `${report.offersBefore} -> ${report.offersAfter}`,
  players: `${report.playersBefore} -> ${report.playersAfter}`,
  playersWithAdditions: report.byPlayer.length,
  topUnresolved: Object.entries(report.unresolved).sort((a, b) => b[1] - a[1]).slice(0, 20),
}, null, 2));
if (!write) console.log('dry run: nothing written (add --write)');

