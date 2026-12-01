import { HANDLES } from './schools.js';
import { NOISE_HANDLE } from './staff.js';
import { parseCoachBio } from './coachbio.js';

const DAY = 864e5;
const WINDOW = 150 * DAY;
const MIN_PLAYERS = 3;
const MIN_SHARE = 0.85;
const TRUSTED = new Set(['official_school_tag', 'full_school_name', 'published_recruiting_record']);

const tagsOf = (text) => [...new Set([...String(text || '').matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((m) => m[1].toLowerCase()))];

const entry = (handle, school, source, nowMs, ttlDays) => ({ handle, fbsSchoolId: school, affiliationType: 'coach', source,
  checkedAt: new Date(nowMs).toISOString(), expiresAt: new Date(nowMs + ttlDays * DAY).toISOString() });

export function learnedAffiliations(offers, players, known = new Set(), nowMs = Date.now()) {
  const playerHandles = new Set(players.map((p) => p.handle).filter(Boolean));
  const tallies = new Map();
  for (const offer of offers) {
    if (nowMs - Date.parse(offer.offeredAt) > WINDOW) continue;
    for (const item of offer.evidence || []) {
      if (!TRUSTED.has(item.attribution?.schoolEvidenceType)) continue;
      for (const handle of tagsOf(item.text)) {
        if (handle === item.author || HANDLES.has(handle) || known.has(handle) || playerHandles.has(handle) || NOISE_HANDLE.test(handle)) continue;
        let tally = tallies.get(handle);
        if (!tally) tallies.set(handle, tally = new Map());
        if (!tally.has(offer.schoolId)) tally.set(offer.schoolId, new Set());
        tally.get(offer.schoolId).add(offer.playerId);
      }
    }
  }
  const accounts = {};
  for (const [handle, schools] of tallies) {
    const ranked = [...schools].map(([school, set]) => [school, set.size]).sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((sum, [, count]) => sum + count, 0);
    const [school, count] = ranked[0];
    if (count >= MIN_PLAYERS && count / total >= MIN_SHARE) accounts[handle] = entry(handle, school, 'ledger', nowMs, 7);
  }
  return accounts;
}

export function buildAffiliations({ cached, offers, players, known, bios, profiles, nowMs = Date.now() }) {
  const accounts = {};
  for (const [handle, account] of Object.entries(cached?.accounts || {})) {
    if (Date.parse(account.expiresAt) > nowMs) accounts[handle] = account;
  }
  Object.assign(accounts, learnedAffiliations(offers, players, known, nowMs));
  for (const [handle, bio] of Object.entries(bios?.handles || {})) {
    if (bio.school) accounts[handle] = entry(handle, bio.school, 'coach_bio', nowMs, 30);
    else if (bio.nonFbs) delete accounts[handle];
  }
  for (const [handle, profile] of Object.entries(profiles?.handles || {})) {
    if (profile.miss || HANDLES.has(handle) || !/coach|coordinator|recruiting|director of/i.test(`${handle} ${profile.bio || ''}`)) continue;
    const parsed = parseCoachBio(profile.bio);
    if (parsed.school) accounts[handle] = entry(handle, parsed.school, 'profile', nowMs, 30);
    else if (parsed.nonFbs) delete accounts[handle];
  }
  return { version: 1, accounts };
}
