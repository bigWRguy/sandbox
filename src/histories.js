import { ingestOffers, isOfferCandidate, hydrate, ledgerLookups } from './ingest.js';
import { commitCandidate, processCommits } from './commits.js';
import { ingestSignings } from './signings.js';
import { signCandidate } from './extract/signed.js';
import { offerList } from './extract/offer-list.js';
import { upsert } from './ledger.js';
import { noteStated } from './stated.js';
import { nameKey } from './resolve/players.js';
import { cachedProfile } from './resolve/profiles.js';

const DAY = 864e5;
const FANTASY = new Set(['QB', 'RB', 'FB', 'WR', 'TE', 'ATH']);
const REFRESH = 21 * DAY;
const GIVE_UP = 6;

export const about = (post, owner, name) => post.author === owner
  || (post.seenOn === owner && (new RegExp(`@${owner}\\b`, 'i').test(post.text || '') || (!!name && String(post.text || '').toLowerCase().includes(String(name).toLowerCase()))));

export const relevant = (post, player) => about(post, player.handle, player.name)
  && (isOfferCandidate(post) || commitCandidate(post) || signCandidate(post));

export async function applyHistory(player, posts, { db, cdb, affiliations, known, staff, bios, profiles, observedAt }) {
  const owner = player.handle;
  const key = nameKey(player.name);
  const mine = posts.filter((p) => relevant(p, player)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const only = (record) => {
    if (record.player_handle && String(record.player_handle).toLowerCase() === owner) return true;
    if (record.player_handle || nameKey(record.player_name) !== key) return false;
    record.player_handle = owner;
    return true;
  };
  const offers = db.newOffers.length;
  const events = cdb.newEvents.length;
  await ingestOffers(mine, { db, affiliations, known, staff, bios, profiles, observedAt, rounds: 1, only });
  const theirs = new Set([player.id]);
  const own = mine.filter((p) => p.author === owner && commitCandidate(p)).map((p) => hydrate(p, profiles));
  if (own.length) processCommits(own, { cdb, db, affiliations, known, observedAt, audit: {} });
  await ingestSignings(mine.filter((p) => signCandidate(p) && p.author === owner), { cdb, db, affiliations, known, profiles, observedAt });
  for (const post of posts) {
    if (post.author === owner && !post.repost) noteStated(player, post.text, post.createdAt, post.url);
  }
  return { posts: mine.length, offers: db.newOffers.length - offers, events: cdb.newEvents.length - events, theirs };
}

export function bioEvidence(db, profiles, observedAt) {
  let listed = 0;
  let stated = 0;
  const lookups = ledgerLookups(db);
  for (const player of db.players) {
    if (!player.handle || lookups.playerByHandle(player.handle) !== player) continue;
    const profile = cachedProfile(profiles, player.handle);
    const bio = profile?.bio || player.bio;
    if (!bio || !player.classYear) continue;
    const at = profile?.at || player.profileCheckedAt || player.firstSeen || observedAt;
    const url = `https://x.com/${player.handle}`;
    if (noteStated(player, bio, at, url)) stated++;
    for (const schoolId of offerList(bio, player, { bio: true })) {
      const existing = db.offerMap.get(`${player.id}::${schoolId}`);
      if (existing) continue;
      const record = { player_name: player.name, player_handle: player.handle, class_year: player.classYear, position: player.position ?? null,
        school_id: schoolId, voice: 'player', attribution: { targetText: '', schoolEvidenceType: 'offer_list', affiliationSource: 'offer_list', check: 'confirmed' } };
      const post = { id: `bio_${player.handle}`, author: player.handle, url, createdAt: at, dateKind: 'listed', via: 'bio', text: bio };
      if (upsert(db, record, post, 0.45, observedAt)) listed++;
    }
  }
  return { listed, stated };
}

export function historyQueue(db, progress, { senior, nowMs = Date.now(), limit = 6 }) {
  const latest = new Map();
  for (const offer of db.offers) {
    const at = Date.parse(offer.offeredAt) || 0;
    if (at > (latest.get(offer.playerId) || 0)) latest.set(offer.playerId, at);
  }
  const rank = (p) => (p.classYear === senior && FANTASY.has(p.position) ? 0 : p.classYear === senior ? 1 : FANTASY.has(p.position) ? 2 : 3);
  return db.players.filter((p) => {
    if (!p.handle || !p.classYear || p.classYear < senior) return false;
    const held = progress[p.handle];
    if (!held) return true;
    const age = nowMs - Date.parse(held.at);
    return held.done ? age > REFRESH : (held.misses || 0) < GIVE_UP || age > REFRESH;
  }).sort((a, b) => rank(a) - rank(b)
    || (Date.parse(progress[a.handle]?.at) || 0) - (Date.parse(progress[b.handle]?.at) || 0)
    || (latest.get(b.id) || 0) - (latest.get(a.id) || 0))
    .slice(0, limit);
}

export function nextProgress(held, result, nowIso) {
  const misses = result.pages ? 0 : (held?.misses || 0) + 1;
  return { at: nowIso, done: result.done, cursor: result.done ? null : result.cursor ?? held?.cursor ?? null, pages: (held?.done ? 0 : held?.pages || 0) + result.pages, ...(misses ? { misses } : {}) };
}
