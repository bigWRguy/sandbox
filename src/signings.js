import { sha1 } from './lib/store.js';
import { extractSigned } from './extract/signed.js';
import { hydrate, ledgerLookups } from './ingest.js';
import { cachedProfile } from './resolve/profiles.js';
import { ensurePlayer } from './resolve/ledger.js';
import { byId } from './resolve/schools.js';
import { playerStatus } from './commits.js';

export function upsertSigned(cdb, player, rec, post, confidence, observedAt) {
  const school = byId.get(rec.school_id);
  if (!school || !player) return null;
  const key = `${player.id}::${school.id}::signed`;
  const evidence = {
    postId: post.id, author: post.author, url: post.url || `https://x.com/${post.author}/status/${post.id}`, postedAt: post.createdAt,
    via: post.via || null, voice: rec.voice, confidence, text: String(post.text || '').slice(0, 400), attribution: rec.attribution || null,
  };
  let event = cdb.eventMap.get(key);
  if (!event) {
    event = { id: 's_' + sha1(key), kind: 'signed', playerId: player.id, playerName: player.name, schoolId: school.id, schoolName: school.name,
      conference: school.conference, at: post.createdAt, firstSeenAt: observedAt, lastSeenAt: observedAt, confidence, corroborations: 1, flipFrom: null, evidence: [evidence] };
    cdb.events.push(event);
    cdb.eventMap.set(key, event);
    cdb.newEvents.push(event);
    return event;
  }
  if (event.evidence.some((e) => e.postId === post.id)) return event;
  event.evidence.push(evidence);
  event.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  event.at = event.evidence[0].postedAt;
  event.lastSeenAt = observedAt;
  event.corroborations = new Set(event.evidence.map((e) => e.author)).size;
  event.confidence = Math.max(event.confidence, confidence);
  return event;
}

function context({ cdb, db, affiliations, known, profiles }) {
  const lookups = ledgerLookups(db);
  const tied = new Map();
  const players = new Map(db.players.map((p) => [p.id, p]));
  for (const row of [...db.offers, ...cdb.events]) {
    if (row.kind === 'decommit') continue;
    if (!tied.has(row.schoolId)) tied.set(row.schoolId, new Set());
    tied.get(row.schoolId).add(row.playerId);
  }
  return {
    known, affiliations, playerByHandle: lookups.playerByHandle, players,
    profile: (handle) => cachedProfile(profiles, handle),
    commitOf: (id) => { const status = playerStatus(cdb, id); return status.state === 'open' ? null : status.school; },
    linked: (schoolId) => [...(tied.get(schoolId) || [])].map((id) => players.get(id) || db.players.find((p) => p.id === id)).filter(Boolean),
  };
}

export function processSignings(posts, { cdb, db, affiliations, known, profiles, observedAt }) {
  const stats = { candidates: posts.length, accepted: 0, events: 0, reasons: {}, samples: [] };
  const waiting = [];
  const wants = new Set();
  const ctx = context({ cdb, db, affiliations, known, profiles });
  const bump = (reason) => { stats.reasons[reason] = (stats.reasons[reason] || 0) + 1; };
  const before = cdb.newEvents.length;
  for (const original of [...posts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const post = hydrate(original, profiles);
    let result;
    try { result = extractSigned(post, ctx); } catch (error) { bump('extractor_error:' + error.message); continue; }
    for (const handle of result.wants) wants.add(handle);
    if (result.status === 'pending') { waiting.push(original); bump(result.reason); continue; }
    if (result.status !== 'accepted') { bump(result.reason); continue; }
    let made = 0;
    for (const rec of result.records) {
      const player = (rec.playerId && db.players.find((p) => p.id === rec.playerId)) || ensurePlayer(db, rec, post, observedAt);
      if (!player) continue;
      ctx.players.set(player.id, player);
      const other = cdb.events.find((e) => e.kind === 'signed' && e.playerId === player.id && e.schoolId !== rec.school_id);
      if (other && rec.voice !== 'school') { bump('already_signed_elsewhere'); continue; }
      if (upsertSigned(cdb, player, rec, post, rec.voice === 'school' ? 0.95 : 0.7, observedAt)) made++;
    }
    if (made) { stats.accepted++; if (stats.samples.length < 12) stats.samples.push({ author: post.author, text: String(post.text).replace(/\s+/g, ' ').slice(0, 160) }); }
    else bump('invalid_or_incomplete_signing_record');
  }
  stats.events = cdb.newEvents.length - before;
  return { stats, waiting, wants: [...wants] };
}

export async function ingestSignings(posts, options, lookup = null) {
  const first = processSignings(posts, options);
  if (!lookup || !first.wants.length) return first;
  await lookup(first.wants);
  if (!first.waiting.length) return first;
  const second = processSignings(first.waiting, options);
  for (const [reason, n] of Object.entries(second.stats.reasons)) first.stats.reasons[reason] = (first.stats.reasons[reason] || 0) + n;
  first.stats.accepted += second.stats.accepted;
  first.stats.events += second.stats.events;
  first.stats.samples.push(...second.stats.samples);
  return { stats: first.stats, waiting: second.waiting, wants: second.wants };
}
