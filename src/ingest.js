import { extractOffer, offerText, screenOffer, OFFER_WORD, seniorClass } from './extract/offers.js';
import { upsert, block } from './ledger.js';
import { seedDisplayAffiliations } from './resolve/attribution.js';
import { nameKey, parseBio, cleanPersonName } from './resolve/players.js';
import { observeNonFbs, observeFbs, NON_FBS_REASONS } from './resolve/staff.js';
import { parseCoachBio } from './resolve/coachbio.js';
import { cachedProfile } from './resolve/profiles.js';
import { offerList, recapList } from './extract/offer-list.js';
import { noteStated } from './stated.js';
import { junkName, looksLikePlace } from './resolve/names.js';

export const isOfferCandidate = (post) => OFFER_WORD.test(offerText(post.text));

export function hydrate(post, profiles) {
  if (post.authorBio) return post;
  const profile = cachedProfile(profiles, post.author);
  if (!profile) return post;
  return { ...post, authorBio: profile.bio || null, authorName: post.authorName || profile.name || '' };
}

export function ledgerLookups(db) {
  let seen = 0;
  let list = db.players;
  let handles = new Map();
  let names = new Map();
  const refresh = () => {
    if (list !== db.players) { list = db.players; seen = 0; handles = new Map(); names = new Map(); }
    for (; seen < list.length; seen++) {
      const p = list[seen];
      if (p.handle && p.identity?.status !== 'review') handles.set(p.handle, p);
      const key = nameKey(p.name);
      if (key) names.set(key, names.has(key) ? null : p);
    }
  };
  return {
    playerByHandle: (handle) => { refresh(); return handles.get(String(handle || '').toLowerCase()) || null; },
    playerByName: (name) => { refresh(); return names.get(nameKey(name)) || null; },
  };
}

function learnCoaches(affiliations, profiles, handles, nowMs) {
  for (const handle of handles) {
    const profile = cachedProfile(profiles, handle);
    if (!profile?.bio || !/coach|coordinator|recruiting|director of/i.test(`${handle} ${profile.bio}`)) continue;
    const parsed = parseCoachBio(profile.bio);
    if (parsed.school) {
      affiliations.accounts[handle] = { handle, fbsSchoolId: parsed.school, affiliationType: 'coach', source: 'profile',
        checkedAt: new Date(nowMs).toISOString(), expiresAt: new Date(nowMs + 30 * 864e5).toISOString() };
    }
  }
}

const NOT_FOOTBALL_LIST = new Set(['walk_on', 'other_sport', 'lower_level', 'college_or_transfer', 'aspiration']);

function ownList(post, ledger, db, observedAt) {
  const player = ledger.playerByHandle(post.author);
  if (!player?.classYear) return 0;
  noteStated(player, post.text, post.createdAt, post.url || `https://x.com/${post.author}/status/${post.id}`);
  let made = 0;
  if (junkName(player.name) || looksLikePlace(player.name) || post.isRetweet || NOT_FOOTBALL_LIST.has(screenOffer(offerText(post.text)))) return 0;
  for (const schoolId of offerList([post.text, post.extra].filter(Boolean).join('\n'), player)) {
    const record = { player_name: player.name, player_handle: player.handle, class_year: player.classYear, position: player.position ?? null,
      school_id: schoolId, voice: 'player', attribution: { targetText: '', schoolEvidenceType: 'offer_list', affiliationSource: 'offer_list', check: 'confirmed' } };
    if (upsert(db, record, { ...post, dateKind: 'listed' }, 0.5, observedAt)) made++;
  }
  return made;
}

export async function ingestOffers(posts, { db, affiliations, known, staff, bios, profiles, lookup = null, rounds = 3, observedAt = new Date().toISOString(), only = null }) {
  const ledger = ledgerLookups(db);
  const context = { known, affiliations, staff, bios, ...ledger, profile: (handle) => cachedProfile(profiles, handle) };
  const stats = { candidates: 0, accepted: 0, brandNew: 0, rejected: 0, pending: 0, reasons: {}, samples: [] };
  const decisions = new Map();
  const before = db.newOffers.length;
  let queue = posts.filter(isOfferCandidate);
  stats.candidates = queue.length;
  for (const post of queue) seedDisplayAffiliations(post, affiliations);
  let waiting = [];
  for (let round = 0; round < rounds && queue.length; round++) {
    waiting = [];
    const wants = [];
    for (const original of queue) {
      const post = hydrate(original, profiles);
      const result = extractOffer(post, context);
      if (result.status === 'pending') {
        waiting.push({ post: original, reason: result.reason, wants: result.wants });
        wants.push(...result.wants);
        continue;
      }
      if (result.status === 'rejected') {
        for (const item of result.blocked || []) block(db, item.name, item.handle, item.schoolId);
        if (NON_FBS_REASONS.has(result.reason)) observeNonFbs(staff, post, known, post.createdAt);
        decisions.set(post.id, { postId: post.id, status: 'rejected', reason: result.reason });
        stats.rejected++;
        stats.reasons[result.reason] = (stats.reasons[result.reason] || 0) + 1;
        if (stats.samples.length < 24) stats.samples.push({ reason: result.reason, url: post.url || null, author: post.author, text: String(post.text).replace(/\s+/g, ' ').slice(0, 200) });
        continue;
      }
      let made = 0;
      const records = only ? result.records.filter(only) : result.records;
      const several = records.length >= 2 && records.every((r) => r.voice === 'player') && recapList(post.text, records.length);
      for (const record of records) {
        if (upsert(db, record, several ? { ...post, dateKind: 'listed' } : post, record.voice === 'player' ? 0.6 : 0.5, observedAt)) made++;
        else continue;
        const type = record.attribution?.schoolEvidenceType;
        if (type === 'official_school_tag' || type === 'full_school_name') observeFbs(staff, post, record.school_id, known, post.createdAt);
      }
      if (made) stats.accepted++;
      else { stats.rejected++; stats.reasons.not_recorded = (stats.reasons.not_recorded || 0) + 1; }
      decisions.set(post.id, { postId: post.id, status: made ? 'accepted' : 'rejected', reason: made ? result.reason : 'not_recorded' });
    }
    if (round === rounds - 1 || !lookup || !wants.length) break;
    await lookup(wants);
    learnCoaches(affiliations, profiles, wants.map((h) => h.toLowerCase()), Date.parse(observedAt));
    queue = waiting.map((item) => item.post);
  }
  for (const original of posts.filter(isOfferCandidate)) {
    if (ownList(hydrate(original, profiles), ledger, db, observedAt)) stats.listed = (stats.listed || 0) + 1;
  }
  for (const item of waiting) {
    decisions.set(item.post.id, { postId: item.post.id, status: 'pending', reason: item.reason });
    stats.reasons[item.reason] = (stats.reasons[item.reason] || 0) + 1;
  }
  stats.pending = waiting.length;
  stats.brandNew = db.newOffers.length - before;
  return { stats, decisions, waiting };
}

const FIELDS = ['position', 'highSchool', 'state', 'height', 'weight', 'gpa', 'forty', 'stars'];
const lastName = (name) => nameKey(name)?.split(' ')[1] || null;

export function playersNeedingProfiles(db, profiles, limit) {
  const latest = new Map();
  for (const o of db.offers) {
    const at = o.firstSeenAt > o.offeredAt ? o.firstSeenAt : o.offeredAt;
    if (!latest.has(o.playerId) || at > latest.get(o.playerId)) latest.set(o.playerId, at);
  }
  return db.players
    .filter((p) => p.handle && p.identity?.status !== 'review' && !p.profileCheckedAt && cachedProfile(profiles, p.handle) !== null)
    .sort((a, b) => String(latest.get(b.id) || '').localeCompare(String(latest.get(a.id) || '')))
    .slice(0, limit)
    .map((p) => p.handle);
}

export function applyProfile(player, profile, nowIso = new Date().toISOString()) {
  const changes = [];
  if (!profile?.bio) return changes;
  const info = parseBio([profile.bio, profile.name].filter(Boolean).join(' | '));
  const sameName = lastName(player.name) && (lastName(cleanPersonName(profile.name) || '') === lastName(player.name)
    || String(player.handle || '').includes(lastName(player.name)));
  if (!sameName) return changes;
  if (!info.position && !info.classYear && !info.height) return changes;
  const senior = seniorClass(nowIso);
  if (info.classExplicit && info.classYear >= senior && info.classYear <= senior + 5 && info.classYear !== player.classYear) {
    changes.push({ field: 'classYear', from: player.classYear ?? null, to: info.classYear });
    player.classYear = info.classYear;
    player.classBy = 'bio';
  }
  for (const field of FIELDS) {
    if (player[field] == null && info[field] != null) {
      player[field] = info[field];
      changes.push({ field, from: null, to: info[field] });
    }
  }
  if (!player.bio) { player.bio = profile.bio; changes.push({ field: 'bio' }); }
  return changes;
}

export function enrichPlayers(db, profiles, nowIso = new Date().toISOString()) {
  const stats = { checked: 0, filled: 0, classChanged: 0 };
  for (const player of db.players) {
    if (!player.handle || player.identity?.status === 'review') continue;
    const profile = cachedProfile(profiles, player.handle);
    if (!profile?.bio || player.profileCheckedAt === profile.at) continue;
    const changes = applyProfile(player, profile, nowIso);
    player.profileCheckedAt = profile.at;
    stats.checked++;
    if (changes.some((c) => c.field === 'classYear')) stats.classChanged++;
    if (changes.length) stats.filled++;
  }
  return stats;
}
