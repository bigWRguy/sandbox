import { sha1 } from './lib/store.js';
import { byId } from './resolve/schools.js';
import { ensurePlayer, schoolOnlyFromPlayerName } from './resolve/ledger.js';
import { indexPlayers, mergeInto, nameKey } from './resolve/players.js';
import { settleOffer } from './dates.js';

export const offerKey = (playerId, schoolId) => `${playerId}::${schoolId}`;

export const blockKeys = (name, handle, schoolId) => [
  ...(nameKey(name) ? [`${nameKey(name)}|${schoolId}`] : []),
  ...(handle ? [`@${String(handle).toLowerCase()}|${schoolId}`] : []),
];

export const isVerified = (row) => (row.evidence || []).some((e) => e.attribution?.check === 'confirmed');

export const listedOnly = (row) => (row.evidence || []).every((e) => e.via === 'public recruiting feed');

export function block(db, name, handle, schoolId) {
  const keys = blockKeys(name, handle, schoolId);
  if (!keys.length) return [];
  for (const key of keys) db.blocked.add(key);
  const byId = new Map(db.players.map((p) => [p.id, p]));
  const gone = db.offers.filter((o) => o.schoolId === schoolId && listedOnly(o)
    && blockKeys(byId.get(o.playerId)?.name || o.playerName, byId.get(o.playerId)?.handle, schoolId).some((key) => keys.includes(key)));
  if (gone.length) {
    db.offers = db.offers.filter((o) => !gone.includes(o));
    db.offerMap = new Map(db.offers.map((o) => [offerKey(o.playerId, o.schoolId), o]));
    db.newOffers = db.newOffers.filter((o) => !gone.includes(o));
    db.removed.push(...gone.map((o) => ({ ...o, reason: 'post_names_a_different_school' })));
  }
  return gone;
}

const FINAL_REMOVALS = new Set(['reviewed_wrong_school', 'other_sport_offer', 'other_sport_source', 'not_a_football_player_record']);

export const rejectedPosts = (removed = []) => new Set(removed.filter((o) => FINAL_REMOVALS.has(o.reason))
  .flatMap((o) => (o.evidence || []).map((e) => `${e.postId}|${o.schoolId}`)));

export function openLedger(players, offers, blocked = [], removed = []) {
  return {
    players, offers, review: [], removed: [], blocked: new Set(blocked), rejected: rejectedPosts(removed),
    cited: new Set(offers.flatMap((o) => (o.evidence || []).map((e) => `${e.postId}|${o.schoolId}`))),
    offerMap: new Map(offers.map((o) => [offerKey(o.playerId, o.schoolId), o])),
    _index: indexPlayers(players),
    _new: [], newOffers: [],
  };
}

export function upsert(db, rec, post, confidence, observedAt = new Date().toISOString()) {
  const school = byId.get(rec.school_id);
  if (!school) return null;
  if (db.rejected?.has(`${post.id}|${school.id}`)) return null;
  if (schoolOnlyFromPlayerName(rec, post)) return null;
  if (post.via === 'public recruiting feed' && db.blocked
    && blockKeys(rec.player_name, rec.published_handle || rec.player_handle, school.id).some((key) => db.blocked.has(key))) return null;

  const player = ensurePlayer(db, rec, post, observedAt, { create: !db.cited?.has(`${post.id}|${school.id}`) });
  if (!player) return null;

  const key = offerKey(player.id, school.id);
  let offer = db.offerMap.get(key);
  if (offer && post.datePrecision === 'day') return null;
  const evidence = {
    postId: post.id,
    author: post.author,
    url: post.url || `https://x.com/${post.author}/status/${post.id}`,
    postedAt: post.createdAt,
    ...(post.datePrecision ? { datePrecision: post.datePrecision } : {}),
    ...(post.dateKind ? { dateKind: post.dateKind } : {}),
    via: post.via || null,
    confidence,
    text: String(post.text || '').slice(0, 400),
    attribution: rec.attribution || null,
  };

  if (!offer) {
    offer = {
      id: 'o_' + sha1(key),
      playerId: player.id,
      playerName: player.name,
      schoolId: school.id,
      schoolName: school.name,
      conference: school.conference,
      offeredAt: post.createdAt,
      firstSeenAt: observedAt,
      lastSeenAt: observedAt,
      confidence,
      corroborations: 1,
      evidence: [evidence],
      status: 'new',
    };
    settleOffer(offer);
    db.offers.push(offer);
    db.offerMap.set(key, offer);
    db.newOffers.push(offer);
  } else {
    if (offer.evidence.some((e) => e.postId === post.id)) return offer;
    offer.evidence.push(evidence);
    offer.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
    settleOffer(offer);
    offer.lastSeenAt = observedAt;
    offer.corroborations = new Set(offer.evidence.map((e) => e.author)).size;
    offer.confidence = Math.min(0.99, Math.max(offer.confidence, confidence) + 0.08 * (offer.corroborations - 1));
    offer.status = offer.corroborations > 1 ? 'corroborated' : offer.status;
  }
  offer.playerName ||= player.name;
  offer.verified = isVerified(offer);
  return offer;
}

function combineOffers(target, source) {
  const seen = new Set(target.evidence.map((e) => e.postId));
  target.evidence.push(...source.evidence.filter((e) => !seen.has(e.postId)));
  target.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  settleOffer(target);
  target.corroborations = new Set(target.evidence.map((e) => e.author)).size;
  target.confidence = Math.max(target.confidence, source.confidence);
  if (target.corroborations > 1) target.status = 'corroborated';
  if (source.firstSeenAt < target.firstSeenAt) target.firstSeenAt = source.firstSeenAt;
  target.verified = isVerified(target);
}

const differs = (a, b) => a != null && b != null && String(a).toLowerCase() !== String(b).toLowerCase();

export function duplicateGroups(players) {
  const groups = [];
  const byHandle = new Map();
  for (const p of players) {
    if (!p.handle) continue;
    if (!byHandle.has(p.handle)) byHandle.set(p.handle, []);
    byHandle.get(p.handle).push(p);
  }
  for (const list of byHandle.values()) {
    if (list.length < 2) continue;
    const keys = new Set(list.map((p) => nameKey(p.name)?.split(' ')[1]));
    if (keys.size === 1) groups.push(list);
  }
  const grouped = new Set(groups.flat().map((p) => p.id));
  const byName = new Map();
  for (const p of players) {
    const key = nameKey(p.name);
    if (!key || grouped.has(p.id)) continue;
    const full = `${key}|${p.classYear}`;
    if (!byName.has(full)) byName.set(full, []);
    byName.get(full).push(p);
  }
  for (const list of byName.values()) {
    if (list.length < 2 || list.filter((p) => p.handle).length > 1) continue;
    const clash = list.some((a) => list.some((b) => differs(a.state, b.state) || differs(a.highSchool, b.highSchool)));
    if (!clash) groups.push(list);
  }
  return groups;
}

function mergeRepeatedIds(db) {
  const first = new Map();
  const players = [];
  for (const player of db.players) {
    const kept = first.get(player.id);
    if (!kept) { first.set(player.id, player); players.push(player); continue; }
    (db.mergedPlayers ||= []).push({ ...player, reason: 'repeated_id', mergedInto: kept.id });
    mergeInto(kept, player);
    kept.aliases = [...new Set([...(kept.aliases || []), ...(player.aliases || [])])];
  }
  if (players.length !== db.players.length) {
    db.players = players;
    db._index = indexPlayers(players);
  }
}

export function mergeDuplicates(db, commits = []) {
  mergeRepeatedIds(db);
  const merged = [];
  const gone = new Map();
  const counts = new Map();
  for (const o of db.offers) counts.set(o.playerId, (counts.get(o.playerId) || 0) + 1);
  for (const group of duplicateGroups(db.players)) {
    const ranked = [...group].sort((a, b) => String(a.firstSeen).localeCompare(String(b.firstSeen))
      || (b.handle ? 1 : 0) - (a.handle ? 1 : 0) || (counts.get(b.id) || 0) - (counts.get(a.id) || 0));
    const keep = ranked[0];
    for (const other of ranked.slice(1)) {
      (db.mergedPlayers ||= []).push({ ...other, reason: 'merged_into', mergedInto: keep.id });
      keep.mergedIds = [...new Set([...(keep.mergedIds || []), other.id, ...(other.mergedIds || [])])];
      mergeInto(keep, other);
      keep.aliases = [...new Set([...(keep.aliases || []), ...(other.aliases || [])])];
      if (other.firstSeen < keep.firstSeen) keep.firstSeen = other.firstSeen;
      gone.set(other.id, keep);
      merged.push({ kept: keep.id, removed: other.id, name: keep.name });
    }
  }
  if (!gone.size) return merged;
  db.players = db.players.filter((p) => !gone.has(p.id));
  const offers = [];
  const map = new Map();
  for (const offer of [...db.offers].sort((a, b) => (gone.has(a.playerId) ? 1 : 0) - (gone.has(b.playerId) ? 1 : 0))) {
    const keep = gone.get(offer.playerId);
    if (keep) { offer.playerId = keep.id; offer.playerName = keep.name; }
    const key = offerKey(offer.playerId, offer.schoolId);
    if (map.has(key)) { combineOffers(map.get(key), offer); continue; }
    offer.id = 'o_' + sha1(key);
    map.set(key, offer);
    offers.push(offer);
  }
  db.offers = offers;
  db.offerMap = map;
  db.newOffers = db.newOffers.filter((o) => offers.includes(o));
  db._index = indexPlayers(db.players);
  for (const event of commits) {
    const keep = gone.get(event.playerId);
    if (keep) { event.playerId = keep.id; event.playerName = keep.name; }
  }
  return merged;
}
