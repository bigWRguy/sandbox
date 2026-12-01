import { HANDLES } from './schools.js';
import { parseCoachBio } from './coachbio.js';

const DAY = 864e5;

const entry = (handle, school, source, nowMs, ttlDays) => ({ handle, fbsSchoolId: school, affiliationType: 'coach', source,
  checkedAt: new Date(nowMs).toISOString(), expiresAt: new Date(nowMs + ttlDays * DAY).toISOString() });

export function buildAffiliations({ cached, bios, profiles, nowMs = Date.now() }) {
  const accounts = {};
  for (const [handle, account] of Object.entries(cached?.accounts || {})) {
    if (Date.parse(account.expiresAt) > nowMs && account.source !== 'ledger') accounts[handle] = account;
  }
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
