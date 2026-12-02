import { setTimeout as sleep } from 'node:timers/promises';

const SOURCES = [
  { base: 'https://api.fxtwitter.com/', read: (body) => body?.user && {
    id: body.user.id, handle: body.user.screen_name, name: body.user.name, bio: body.user.description,
    location: body.user.location, followers: body.user.followers, joined: body.user.joined } },
  { base: 'https://api.vxtwitter.com/', read: (body) => body?.screen_name && {
    id: body.id, handle: body.screen_name, name: body.name, bio: body.description,
    location: body.location, followers: body.followers_count } },
];
const DAY = 864e5;
const FOUND_TTL = 45 * DAY;
const MISS_TTL = 40 * 60e3;
const MAX_MISSES = 6;
const MAX_CACHE = 20000;

export function newProfileCache(raw) {
  return raw?.handles ? raw : { version: 1, handles: {} };
}

export function profileFresh(entry, nowMs = Date.now()) {
  if (!entry) return false;
  const age = nowMs - Date.parse(entry.at);
  if (entry.miss) return age < (entry.misses >= MAX_MISSES ? FOUND_TTL : MISS_TTL);
  return age < FOUND_TTL;
}

export function cachedProfile(cache, handle) {
  const entry = cache.handles[String(handle || '').toLowerCase()];
  if (!entry) return undefined;
  if (entry.miss) return profileFresh(entry) ? null : undefined;
  return entry;
}

export function rememberProfile(cache, handle, found, nowIso = new Date().toISOString()) {
  const key = String(handle).toLowerCase();
  const previous = cache.handles[key];
  if (!found) {
    if (previous && !previous.miss) return previous;
    cache.handles[key] = { at: nowIso, miss: true, misses: (previous?.misses || 0) + 1 };
    return null;
  }
  const bio = String(found.bio || '').replace(/\s+/g, ' ').trim() || null;
  const id = found.id && /^\d+$/.test(String(found.id)) ? String(found.id) : null;
  cache.handles[key] = {
    at: nowIso, id, name: found.name || null, bio, location: found.location || null,
    followers: found.followers ?? null, ...(found.joined ? { joined: String(found.joined) } : {}),
  };
  return cache.handles[key];
}

export async function lookupProfile(cache, handle, { fetchImpl = fetch, nowIso = new Date().toISOString(), force = false } = {}) {
  const key = String(handle || '').toLowerCase();
  if (!/^[a-z0-9_]{1,15}$/.test(key)) return { found: null, answered: false, cached: false };
  const previous = force ? undefined : cachedProfile(cache, key);
  if (previous !== undefined) return { found: previous, answered: true, cached: true };
  const { found, answered } = await readOne(key, fetchImpl);
  const stored = rememberProfile(cache, key, found, nowIso);
  return { found: stored, answered, cached: false };
}

async function readOne(handle, fetchImpl) {
  let answered = false;
  for (const source of SOURCES) {
    try {
      const response = await fetchImpl(source.base + encodeURIComponent(handle), {
        headers: { 'user-agent': 'collector/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
      if (response.status === 429) continue;
      const found = source.read(await response.json());
      if (found && String(found.handle).toLowerCase() === handle) return { found };
      if (response.status === 404) answered = true;
    } catch {}
  }
  return { found: null, answered };
}

export async function lookupProfiles(cache, handles, { limit = 150, concurrency = 3, pauseMs = 300, deadlineMs = 240_000, passes = 3, fetchImpl = fetch } = {}) {
  let queue = [...new Set(handles.map((h) => String(h || '').toLowerCase()).filter((h) => /^[a-z0-9_]{1,15}$/.test(h)))]
    .filter((h) => !profileFresh(cache.handles[h])).slice(0, limit);
  const started = Date.now();
  const stats = { asked: 0, found: 0, missed: 0, skipped: 0 };
  let failures = 0;
  for (let pass = 0; pass < passes && queue.length; pass++) {
    const batch = queue;
    const retry = [];
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        if (Date.now() - started > deadlineMs || failures >= 12) { stats.skipped += batch.length - next; next = batch.length; return; }
        const handle = batch[next++];
        if (!pass) stats.asked++;
        const { found, answered } = await readOne(handle, fetchImpl);
        if (found) { rememberProfile(cache, handle, found); stats.found++; failures = 0; }
        else if (answered) { retry.push(handle); failures = 0; }
        else { retry.push(handle); failures++; }
        await sleep(pauseMs);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, worker));
    if (pass === passes - 1) {
      for (const handle of retry) rememberProfile(cache, handle, null);
      stats.missed = retry.length;
    } else if (retry.length) await sleep(Math.min(4000, pauseMs * 10));
    queue = retry;
  }
  const keys = Object.keys(cache.handles);
  if (keys.length > MAX_CACHE) {
    keys.sort((a, b) => Date.parse(cache.handles[a].at) - Date.parse(cache.handles[b].at))
      .slice(0, keys.length - MAX_CACHE).forEach((k) => delete cache.handles[k]);
  }
  return stats;
}
