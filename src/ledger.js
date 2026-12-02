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

const TRACKER_VIA = new Set(['public recruiting feed', 'profile-recruiting', 'on3-rivals', '247sports']);
export const listedOnly = (row) => (row.evidence || []).every((e) => TRACKER_VIA.has(e.via));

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

const FAMILY = { QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', OL: 'OL', OT: 'OL', OG: 'OL', IOL: 'OL', C: 'OL', DL: 'DL', DT: 'DL', DE: 'DL', EDGE: 'DL', LB: 'LB', ILB: 'LB', OLB: 'LB', DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB' };
const sameFamily = (a, b) => !FAMILY[a] || !FAMILY[b] || FAMILY[a] === FAMILY[b];
const letters = (value) => String(value || '').toLowerCase().replace(/[^a-z]/g, '');
const PAIR_DAYS = 3 * 864e5;

const related = (a, b) => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length <= short.length) return false;
  return (short.length >= 3 && long.startsWith(short)) || (short.length >= 4 && long.endsWith(short));
};

function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}

function variantGroups(players, offers, commits) {
  const moves = new Map();
  for (const e of commits) {
    if (!moves.has(e.playerId)) moves.set(e.playerId, []);
    moves.get(e.playerId).push({ key: `${e.schoolId}|${e.kind}`, at: Date.parse(e.at) });
  }
  const given = new Map();
  for (const o of offers) {
    if (!given.has(o.playerId)) given.set(o.playerId, new Set());
    given.get(o.playerId).add(o.schoolId);
  }
  const buckets = new Map();
  for (const p of players) {
    const key = nameKey(p.name);
    if (!key || p.classYear == null) continue;
    const bucket = `${p.classYear}|${key.split(' ')[1].slice(0, 3)}`;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(p);
  }
  const closeness = (a, b) => {
    const shared = new Set();
    for (const x of moves.get(a.id) || []) for (const y of moves.get(b.id) || []) if (x.key === y.key && Math.abs(x.at - y.at) <= PAIR_DAYS) shared.add(x.key);
    const other = given.get(b.id) || new Set();
    return { pairs: shared.size, common: [...(given.get(a.id) || [])].filter((s) => other.has(s)).length };
  };
  const out = [];
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const ka = nameKey(a.name);
        const kb = nameKey(b.name);
        if (ka === kb) continue;
        if (differs(a.handle, b.handle) || differs(a.state, b.state) || differs(a.highSchool, b.highSchool) || !sameFamily(a.position, b.position)) continue;
        const [fa, la] = ka.split(' ');
        const [fb, lb] = kb.split(' ');
        const firstName = la === lb && related(fa, fb);
        const letterA = letters(a.name);
        const letterB = letters(b.name);
        const typo = !firstName && letterA.length >= 8 && oneEdit(letterA, letterB);
        if (!firstName && !typo) continue;
        const { pairs, common } = closeness(a, b);
        const sameSchool = !!(a.highSchool && b.highSchool);
        let ok = sameSchool || (typo && pairs >= 1);
        if (firstName) {
          const target = letters((fa.length >= fb.length ? fa : fb) + la);
          const sameState = !!(a.state && a.state === b.state && a.position && a.position === b.position);
          ok = ok || letters(a.handle).includes(target) || letters(b.handle).includes(target) || pairs >= 2 || (pairs >= 1 && (common >= 2 || sameState));
        }
        if (ok) out.push([a, b]);
      }
    }
  }
  return out;
}

function fullestName(player) {
  if (!player.handle) return null;
  const handle = letters(player.handle);
  let best = null;
  for (const alias of new Set([player.name, ...(player.aliases || [])])) {
    const parts = String(alias || '').trim().split(/\s+/);
    if (parts.length < 2) continue;
    const joined = letters(parts[0]) + letters(parts[parts.length - 1]);
    if (joined && handle.includes(joined) && (!best || joined.length > best.joined.length)) best = { alias, joined };
  }
  return best?.alias || null;
}

export function duplicateGroups(players, offers = [], commits = []) {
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
  const joined = [];
  for (const group of [...groups, ...variantGroups(players, offers, commits)]) {
    const hits = joined.filter((m) => m.some((p) => group.includes(p)));
    for (const hit of hits) joined.splice(joined.indexOf(hit), 1);
    joined.push([...new Set([...hits.flat(), ...group])]);
  }
  return joined;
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
  for (const group of duplicateGroups(db.players, db.offers, commits)) {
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
    const display = fullestName(keep);
    if (display && display !== keep.name) keep.name = display;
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
