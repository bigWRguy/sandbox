import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { DATA, readJson, writeJson } from '../src/lib/store.js';
import { openLedger, mergeDuplicates, offerKey, blockKeys, isVerified, listedOnly } from '../src/ledger.js';
import { newCommitDb, buildCommitView, tidyEvents } from '../src/commits.js';
import { reportedPlayer, validPlayerName } from '../src/extract/offers.js';
import { verifySchool, confirmSchool } from '../src/resolve/confirm.js';
import { junkName, looksLikePlace, repairName } from '../src/resolve/names.js';
import { cleanPersonName, indexPlayers, nameKey } from '../src/resolve/players.js';
import { byId } from '../src/resolve/schools.js';
import { newProfileCache, cachedProfile } from '../src/resolve/profiles.js';
import { fillPositions, fillListed } from '../src/resolve/positions.js';
import { fetchPublicRecruiting } from '../src/collect/public-recruiting.js';
import { notFootball, trimTail, trackOffer, OTHER_SPORT_SOURCES } from '../src/resolve/names.js';
import { settlePositions } from '../src/resolve/coaches.js';
import { loadBios } from '../src/resolve/coachbio.js';
import { knownAccounts, writeSite } from '../src/pipeline.js';
import { decorateOffers } from '../src/resolve/tiers.js';
import { sha1 } from '../src/lib/store.js';
import { settleOffer, markUndated } from '../src/dates.js';
import { offerList } from '../src/extract/offer-list.js';

const write = process.argv.includes('--write');
const observedAt = new Date().toISOString();
const TRACKER_VIA = new Set(['public recruiting feed', 'profile-recruiting', 'on3-rivals', '247sports']);
const stripCheck = (item) => {
  const attribution = { ...(item.attribution || {}) };
  delete attribution.check;
  return { ...item, attribution };
};
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const db = openLedger(readJson('players.json', []), readJson('offers.json', []), removed.blocked, removed.offers);
const cdb = newCommitDb(readJson('commits.json', []));
const profiles = newProfileCache(readJson('profiles.json', null));
const before = { offers: db.offers.length, players: db.players.length, commits: cdb.events.length };
const log = { corrected: [], removedOffers: [], removedCommits: [], renamed: [], removedPlayers: [] };

const unplaced = new Set(db.players.filter((p) => !p.position && p.handle).map((p) => p.handle));
const ownTexts = new Map();
const wanted = new Set([...db.offers, ...cdb.events].flatMap((row) => row.evidence.map((e) => e.postId)));
const raw = new Map();
const feedOnly = new Set(db.offers.filter(listedOnly).map((o) => nameKey(o.playerName)).filter(Boolean));
const own = new Map();
const rawDir = path.join(DATA, 'raw');
for (const file of fs.existsSync(rawDir) ? fs.readdirSync(rawDir).sort() : []) {
  const lines = readline.createInterface({ input: fs.createReadStream(path.join(rawDir, file)), crlfDelay: Infinity });
  for await (const line of lines) {
    const id = line.match(/"id":"(\d+)"/)?.[1];
    if (!id) continue;
    let post;
    try { post = JSON.parse(line); } catch { continue; }
    if (wanted.has(id) && !raw.has(id)) raw.set(id, post);
    if (unplaced.has(post.author)) ownTexts.set(post.author, [...(ownTexts.get(post.author) || []), post.text]);
    const author = nameKey(cleanPersonName(String(post.authorName || '').split(/[|•(\[]/)[0]) || '');
    if (author && feedOnly.has(author) && /offer/i.test(post.text || '')) {
      if (!own.has(author)) own.set(author, new Map());
      own.get(author).set(id, post.text);
    }
  }
}
const fullText = (e) => { const post = raw.get(e.postId); return post ? [post.text, post.extra].filter(Boolean).join('\n') : e.text; };
const players = () => new Map(db.players.map((p) => [p.id, p]));
let byPlayer = players();
const namesAnother = (text, schoolId) => {
  const result = confirmSchool(text, schoolId);
  const said = String(result.phrase || '').toLowerCase();
  return result.verdict === 'conflict' && said.includes(byId.get(schoolId).name.toLowerCase());
};

const moved = new Map();
const kept = [];
for (const offer of db.offers) {
  const player = byPlayer.get(offer.playerId);
  const evidence = [];
  const elsewhere = [];
  let contradicted = false;
  let track = false;
  for (const item of offer.evidence) {
    if (TRACKER_VIA.has(item.via) || item.attribution?.reviewed) {
      evidence.push(TRACKER_VIA.has(item.via) ? stripCheck(item) : item);
      continue;
    }
    if (trackOffer(fullText(item))) { track = true; continue; }
    if (item.attribution?.schoolEvidenceType === 'offer_list') {
      if (offerList(fullText(item), player || {}, { bio: item.via === 'bio' }).includes(offer.schoolId)) evidence.push(item); else contradicted = true;
      continue;
    }
    const result = verifySchool(fullText(item), offer.schoolId);
    if (!result) { contradicted = true; continue; }
    const attribution = { ...item.attribution, check: result.check };
    if (result.corrected) elsewhere.push({ schoolId: result.schoolId, item: { ...item, attribution: { ...attribution, schoolEvidenceType: 'full_school_name', affiliationSource: 'name' } } });
    else evidence.push({ ...item, attribution });
  }
  for (const { schoolId, item } of elsewhere) {
    const key = offerKey(offer.playerId, schoolId);
    if (!moved.has(key)) moved.set(key, { from: offer, schoolId, items: [] });
    moved.get(key).items.push(item);
    log.corrected.push({ player: offer.playerName, from: offer.schoolId, to: schoolId, text: item.text });
  }
  if (evidence.length && listedOnly({ evidence })) {
    const posts = [...(own.get(nameKey(offer.playerName))?.values() || [])];
    const keys = blockKeys(player?.name || offer.playerName, player?.handle, offer.schoolId);
    if (keys.some((key) => db.blocked.has(key)) || posts.some((text) => namesAnother(text, offer.schoolId))) contradicted = true;
  }
  const wrong = contradicted || elsewhere.length > 0 || track;
  if (!evidence.length || (wrong && listedOnly({ evidence }))) {
    if (wrong) for (const key of blockKeys(player?.name || offer.playerName, player?.handle, offer.schoolId)) db.blocked.add(key);
    db.removed.push({ ...offer, reason: track ? 'other_sport_offer' : 'post_names_a_different_school' });
    log.removedOffers.push({ player: offer.playerName, school: offer.schoolId, text: offer.evidence[0]?.text });
    continue;
  }
  offer.evidence = evidence;
  settleOffer(offer);
  offer.corroborations = new Set(evidence.map((e) => e.author)).size;
  offer.verified = isVerified(offer);
  kept.push(offer);
}
db.offers = kept;
db.offerMap = new Map(db.offers.map((o) => [offerKey(o.playerId, o.schoolId), o]));
for (const [key, { from, schoolId, items }] of moved) {
  const school = byId.get(schoolId);
  let offer = db.offerMap.get(key);
  if (!offer) {
    offer = { ...from, id: 'o_' + sha1(key), schoolId, schoolName: school.name, conference: school.conference, evidence: [], status: 'new' };
    db.offers.push(offer);
    db.offerMap.set(key, offer);
  }
  const seen = new Set(offer.evidence.map((e) => e.postId));
  offer.evidence.push(...items.filter((e) => !seen.has(e.postId)));
  offer.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  settleOffer(offer);
  offer.corroborations = new Set(offer.evidence.map((e) => e.author)).size;
  offer.verified = isVerified(offer);
}

const keptCommits = [];
for (const event of cdb.events) {
  const flip = event.flipFrom || event.evidence.some((e) => e.attribution?.schoolEvidenceType === 'last_known_commit')
    || cdb.events.some((other) => other.playerId === event.playerId && other.flipFrom === event.schoolId);
  const evidence = [];
  for (const item of event.evidence) {
    if (/^\s*RT @/.test(item.text || '')) continue;
    if (TRACKER_VIA.has(item.via) || flip || item.attribution?.schoolEvidenceType === 'official_account') {
      evidence.push(TRACKER_VIA.has(item.via) ? stripCheck(item) : item);
      continue;
    }
    const result = verifySchool(fullText(item), event.schoolId, 'commit');
    if (result) evidence.push({ ...item, attribution: { ...item.attribution, check: result.check } });
  }
  if (!evidence.length) { log.removedCommits.push({ player: event.playerName, school: event.schoolId, text: event.evidence[0]?.text }); removed.commits.push({ ...event, reason: event.evidence.every((e) => /^\s*RT @/.test(e.text || '')) ? 'retweet' : 'post_names_a_different_school' }); continue; }
  event.evidence = evidence;
  keptCommits.push(event);
}
cdb.events = keptCommits;

const nameFromHandle = (handle) => {
  const words = String(handle || '').replace(/\d+/g, ' ').split(/[_\s]+/).filter((w) => w.length > 1);
  return words.length === 2 ? cleanPersonName(words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')) : null;
};
const usable = (name) => name && validPlayerName(name) && !looksLikePlace(name);
const fromPosts = (rows) => {
  for (const row of rows) {
    for (const item of row.evidence) {
      if (TRACKER_VIA.has(item.via)) continue;
      const name = reportedPlayer(fullText(item));
      if (name && usable(repairName(name))) return repairName(name);
    }
  }
  return null;
};

byPlayer = players();
const gone = new Set();
const otherSport = (row) => row.evidence.every((item) => OTHER_SPORT_SOURCES.has(item.author));
removed.commits.push(...cdb.events.filter(otherSport).map((e) => ({ ...e, reason: 'other_sport_source' })));
db.removed.push(...db.offers.filter(otherSport).map((o) => ({ ...o, reason: 'other_sport_source' })));
db.offers = db.offers.filter((o) => !otherSport(o));
cdb.events = cdb.events.filter((e) => !otherSport(e));
for (const player of [...db.players]) {
  const rows = [...db.offers, ...cdb.events].filter((row) => row.playerId === player.id);
  if (!notFootball(player.bio, rows.flatMap((row) => row.evidence.map(fullText)))) continue;
  for (const row of rows) gone.add(row.id);
  log.removedPlayers.push({ name: player.name, handle: player.handle, rows: rows.length, text: player.bio });
  removed.players.push({ ...player, reason: 'not_a_football_recruit' });
  db.players = db.players.filter((p) => p.id !== player.id);
}
for (const player of [...db.players]) {
  const rows = [...db.offers, ...cdb.events].filter((row) => row.playerId === player.id);
  const listed = rows.length && rows.every(listedOnly);
  const repaired = repairName(player.name);
  const known = player.handle ? cachedProfile(profiles, player.handle) : null;
  const claimed = nameKey(cleanPersonName(String(known?.name || '').split(/[|•(\[]/)[0]) || '') === nameKey(repaired);
  const bad = junkName(repaired) || (!listed && !claimed && looksLikePlace(repaired));
  let name = repaired;
  if (!bad && !player.handle && !listed && repaired.split(' ').length > 2) {
    for (const row of rows) for (const item of row.evidence) name = trimTail(name, fullText(item));
  }
  if (bad) {
    const profile = player.handle ? cachedProfile(profiles, player.handle) : null;
    const lead = String(player.bio || profile?.bio || '').match(/^\s*([A-Z][a-z'’-]+\s+[A-Z][a-zA-Z'’-]+)\s*(?:[|•,]|\d)/)?.[1];
    const own = [profile && cleanPersonName(String(profile.name || '').split(/[|•(\[]/)[0]), lead, player.handle && nameFromHandle(player.handle)]
      .map((value) => value && repairName(value)).find((value) => value && validPlayerName(value));
    name = player.handle ? own || fromPosts(rows) : null;
    if (!name) {
      const split = new Map();
      for (const row of rows) {
        const found = fromPosts([row]);
        if (found) split.set(row, found);
      }
      for (const [row, found] of split) {
        const key = `${nameKey(found)}|${player.classYear}`;
        let target = db.players.find((p) => p.id !== player.id && `${nameKey(p.name)}|${p.classYear}` === key);
        if (!target) {
          target = { ...player, id: 'p_' + sha1(`${found}|${player.classYear}|`), name: found, handle: null, bio: null, aliases: [found] };
          if (!db.players.some((p) => p.id === target.id)) db.players.push(target);
        }
        row.playerId = target.id;
        row.playerName = found;
        log.renamed.push({ from: player.name, to: found });
      }
      const left = rows.filter((row) => !split.has(row));
      if (left.length && player.handle) {
        log.removedPlayers.push({ name: player.name, handle: player.handle, rows: left.length, text: left[0].evidence[0]?.text });
      } else if (left.length) {
        log.removedPlayers.push({ name: player.name, handle: null, rows: left.length, text: left[0].evidence[0]?.text });
      }
      for (const row of left) gone.add(row.id);
      removed.players.push({ ...player, reason: split.size ? 'split_by_post' : 'not_a_player_name' });
      db.players = db.players.filter((p) => p.id !== player.id);
      continue;
    }
  }
  if (name !== player.name) {
    log.renamed.push({ from: player.name, to: name });
    player.name = name;
    player.aliases = [...new Set([name, ...(player.aliases || [])])];
    for (const row of rows) row.playerName = name;
  }
}
db.removed.push(...db.offers.filter((o) => gone.has(o.id)).map((o) => ({ ...o, reason: 'not_a_football_player_record' })));
removed.commits.push(...cdb.events.filter((e) => gone.has(e.id)).map((e) => ({ ...e, reason: 'not_a_football_player_record' })));
db.offers = db.offers.filter((o) => !gone.has(o.id));
cdb.events = cdb.events.filter((e) => !gone.has(e.id));

const rekeyed = new Map();
for (const offer of db.offers) {
  const key = offerKey(offer.playerId, offer.schoolId);
  const first = rekeyed.get(key);
  offer.id = 'o_' + sha1(key);
  if (!first) { rekeyed.set(key, offer); continue; }
  const seen = new Set(first.evidence.map((e) => e.postId));
  first.evidence.push(...offer.evidence.filter((e) => !seen.has(e.postId)));
  first.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  settleOffer(first);
  first.corroborations = new Set(first.evidence.map((e) => e.author)).size;
  first.verified = isVerified(first);
}
db.offers = [...rekeyed.values()];
db.offerMap = rekeyed;
db._index = indexPlayers(db.players);
const merged = mergeDuplicates(db, cdb.events);
cdb.events = tidyEvents(cdb.events);

const used = new Set([...db.offers, ...cdb.events].map((row) => row.playerId));
const idle = db.players.filter((p) => !used.has(p.id));
removed.players.push(...idle.map((p) => ({ ...p, reason: 'no_offers_or_commitments_left' })));
db.players = db.players.filter((p) => used.has(p.id));

let directory = [];
if (!process.argv.includes('--offline')) {
  try { directory = (await fetchPublicRecruiting(new Date())).directory; } catch (error) { console.log(`position directory unavailable: ${error.message}`); }
}
const placed = fillListed(db.players, directory) + fillPositions(db.players, [...db.offers, ...cdb.events], profiles, ownTexts);
settlePositions(db.offers, db.players, knownAccounts(), loadBios(readJson('coachbios.json', null)));
console.log(`positions filled ${placed}, players still without one ${db.players.filter((p) => !p.position).length}`);
console.log(`written-offer reposts and recaps newly treated as undated: ${markUndated(db.offers, db.players)}`);
const tiers = decorateOffers(db.offers);
for (const p of db.players) {
  const stats = tiers.get(p.id);
  if (stats) p.offerCounts = { total: stats.total, p4: stats.p4, g5: stats.g5 };
  else delete p.offerCounts;
}

console.log(`offers ${before.offers} -> ${db.offers.length} (${db.offers.filter((o) => o.verified).length} confirmed by a post)`);
console.log(`players ${before.players} -> ${db.players.length}, commitments ${before.commits} -> ${cdb.events.length}`);
console.log(`school corrected ${log.corrected.length}, offers removed ${log.removedOffers.length}, commitments removed ${log.removedCommits.length}`);
console.log(`names fixed ${log.renamed.length}, non-player records removed ${log.removedPlayers.length}, idle players ${idle.length}, merged ${merged.length}`);
const reportAt = process.argv.indexOf('--report');
if (reportAt >= 0) fs.writeFileSync(process.argv[reportAt + 1], JSON.stringify(log, null, 1));

if (write) {
  db.offers.sort((a, b) => new Date(b.offeredAt) - new Date(a.offeredAt));
  writeJson('offers.json', db.offers);
  writeJson('players.json', db.players);
  writeJson('commits.json', cdb.events);
  writeJson('removed.json', { ...removed, blocked: [...db.blocked].sort(), offers: [...(removed.offers || []), ...db.removed], players: [...(removed.players || []), ...(db.mergedPlayers || [])] });
  const state = readJson('state.json', {});
  writeSite(db, cdb, { observedAt: state.collectedAt || observedAt, state, sources: { recheck: { ok: true } }, audit: state.lastAudit || { sources: {} }, lines: [`records rechecked ${observedAt}`], pending: 0, runMs: 0, wl: readJson('watchlist.json', { handles: {} }) });
  console.log('written');
} else console.log('dry run: nothing written (add --write)');
