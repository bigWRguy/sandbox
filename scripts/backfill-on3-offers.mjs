import { readJson, writeJson, sha1 } from '../src/lib/store.js';
import { openLedger, upsert, blockKeys, offerKey } from '../src/ledger.js';
import { nameKey } from '../src/resolve/players.js';
import { publishedFbs } from '../src/resolve/published.js';

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const write = has('write');
const observedAt = new Date().toISOString();

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const db = openLedger(players, offers, removed.blocked, removed.offers);
const offersBefore = db.offers.length;
const originalOfferIds = new Set(db.offers.map((offer) => offer.id));
const originalPlayerIds = new Set(db.players.map((player) => player.id));
const on3 = readJson('cache/on3-profiles.json', {});
const groups = new Map();
for (const player of players.filter((player) => player.classYear === 2027)) {
  const key = nameKey(player.name);
  if (!key) continue;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(player);
}
const FAMILY = { QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', OL: 'OL', OT: 'OL', OG: 'OL', IOL: 'OL', C: 'OL', DL: 'DL', DT: 'DL', DE: 'DL', EDGE: 'DL', LB: 'LB', ILB: 'LB', OLB: 'LB', DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB' };
const family = (value) => FAMILY[String(value || '').toUpperCase()] || null;
const sameFamily = (a, b) => !family(a) || !family(b) || family(a) === family(b);

const report = { at: observedAt, profiles: 0, matchedPlayers: 0, added: 0, already: 0, nonFbs: 0, blocked: 0, ambiguous: 0, wrongPlayer: 0, byPlayer: [] };
for (const profile of Object.values(on3)) {
  if (!profile || profile.miss || profile.classYear !== 2027 || !(profile.offers || []).length) continue;
  report.profiles++;
  let candidates = (groups.get(nameKey(profile.name)) || []).filter((player) =>
    profile.state == null || player.state == null || profile.state === player.state);
  if (candidates.length > 1) {
    const samePosition = candidates.filter((player) => sameFamily(profile.position, player.position));
    if (samePosition.length) candidates = samePosition;
  }
  const player = candidates.length === 1 ? candidates[0] : null;
  if (!player) { report.ambiguous++; continue; }
  if (player.identity?.status === 'not_player') continue;
  report.matchedPlayers++;
  const current = new Set(db.offers.filter((offer) => offer.playerId === player.id).map((offer) => offer.schoolId));
  const added = [];
  for (const name of profile.offers) {
    const school = publishedFbs(name);
    if (!school) { report.nonFbs++; continue; }
    if (current.has(school.id)) { report.already++; continue; }
    if (blockKeys(player.name, player.handle, school.id).some((key) => db.blocked.has(key))) { report.blocked++; continue; }
    const post = {
      id: `on3:${profile.profileId || sha1(profile.slug)}:${school.id}`,
      author: 'On3/Rivals',
      authorName: 'On3/Rivals',
      createdAt: player.firstSeen || observedAt,
      dateKind: 'listed',
      text: `${player.name} received a football offer from ${school.name}.`,
      via: 'on3-rivals',
      url: profile.url,
    };
    const record = {
      player_name: player.name,
      player_handle: player.handle || null,
      class_year: player.classYear,
      position: player.position || null,
      school_id: school.id,
      voice: 'tracker',
      attribution: { targetText: school.name, schoolEvidenceType: 'published_recruiting_record', affiliationSource: 'on3-rivals' },
    };
    const offer = upsert(db, record, post, 0.4, observedAt);
    if (!offer) { report.ambiguous++; continue; }
    if (offer.playerId !== player.id) {
      report.wrongPlayer++;
      if (!originalOfferIds.has(offer.id)) {
        db.offers = db.offers.filter((row) => row !== offer);
        db.offerMap.delete(offerKey(offer.playerId, offer.schoolId));
      }
      if (db.players.length > originalPlayerIds.size) {
        db.players = db.players.filter((p) => originalPlayerIds.has(p.id));
      }
      continue;
    }
    current.add(school.id);
    report.added++;
    added.push(school.name);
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
  writeJson('offer-backfill-on3.json', report);
}
console.log(JSON.stringify({
  profiles: report.profiles, matchedPlayers: report.matchedPlayers, added: report.added, already: report.already,
  nonFbs: report.nonFbs, blocked: report.blocked, ambiguous: report.ambiguous, wrongPlayer: report.wrongPlayer,
  offers: `${report.offersBefore} -> ${report.offersAfter}`, playersWithAdditions: report.byPlayer.length, write,
}, null, 2));
if (!write) console.log('dry run: add --write to save On3 offer backfill');
