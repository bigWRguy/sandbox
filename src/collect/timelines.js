import { setTimeout as sleep } from 'node:timers/promises';
import { rememberProfile } from '../resolve/profiles.js';

const API = 'https://api.fxtwitter.com/2/profile/';
const DAY = 864e5;
export const TIMELINE_MAX_AGE = 45 * DAY;
const ACTIVE_WINDOW = 150 * DAY;
const SOURCE_MIN_PLAYERS = 5;
const SOURCE_REFRESH = 50 * 60e3;
const PLAYER_REFRESH = 18 * 3600e3;
const PRIORITY_REFRESH = 15 * 60e3;
const PRIORITY_ATTEMPTS = 8;
const MAX_REMEMBERED = 8000;

export function busyReporters(offers, players, nowMs = Date.now()) {
  const handles = new Map(players.map((p) => [p.id, p.handle]));
  const tallies = new Map();
  for (const offer of offers) {
    if (nowMs - Date.parse(offer.offeredAt) > 60 * DAY) continue;
    for (const item of offer.evidence || []) {
      const author = String(item.author || '');
      if (!/^[a-z0-9_]{1,15}$/.test(author) || author === handles.get(offer.playerId)) continue;
      if (!tallies.has(author)) tallies.set(author, new Set());
      tallies.get(author).add(offer.playerId);
    }
  }
  const busy = [...tallies].filter(([, set]) => set.size >= SOURCE_MIN_PLAYERS).sort((a, b) => b[1].size - a[1].size).map(([handle]) => handle);
  return busy.slice(0, 45);
}

export function reportingAccounts(offers, players, known = new Set(), nowMs = Date.now()) {
  return [...new Set([...busyReporters(offers, players, nowMs).slice(0, 40), ...known])];
}

export function priorityReporters(rows, players, { configured = [], program = new Set(), nowMs = Date.now(), limit = 30 } = {}) {
  const own = new Map(players.map((p) => [p.id, p.handle]));
  const tallies = new Map();
  for (const row of rows) {
    if (nowMs - Date.parse(row.offeredAt || row.at) > 60 * DAY) continue;
    for (const item of row.evidence || []) {
      const author = String(item.author || '');
      if (!/^[a-z0-9_]{1,15}$/.test(author) || author === own.get(row.playerId) || program.has(author)) continue;
      if (!tallies.has(author)) tallies.set(author, new Set());
      tallies.get(author).add(row.playerId);
    }
  }
  const busy = [...tallies].filter(([, set]) => set.size >= SOURCE_MIN_PLAYERS).sort((a, b) => b[1].size - a[1].size).map(([handle]) => handle);
  const first = configured.map((h) => String(h).toLowerCase()).filter((h) => /^[a-z0-9_]{1,15}$/.test(h) && !program.has(h));
  return [...new Set([...first, ...busy])].slice(0, limit);
}

export function timelineTargets({ offers, players, known, polled = {}, nowMs = Date.now(), sources = 25, recruits = 80, signing = null, priority = [] }) {
  const due = (handle, every) => nowMs - (Date.parse(polled[handle]) || 0) >= every;
  const oldestFirst = (a, b) => (Date.parse(polled[a]) || 0) - (Date.parse(polled[b]) || 0);
  const first = priority.map((h) => String(h).toLowerCase()).filter((h) => due(h, PRIORITY_REFRESH)).sort(oldestFirst);
  const reporters = reportingAccounts(offers, players, known, nowMs).filter((h) => due(h, SOURCE_REFRESH) && !first.includes(h)).sort(oldestFirst).slice(0, sources);
  const latest = new Map();
  for (const offer of offers) {
    const at = Date.parse(offer.offeredAt);
    if (nowMs - at <= ACTIVE_WINDOW && at > (latest.get(offer.playerId) || 0)) latest.set(offer.playerId, at);
  }
  const urgent = signing ? [
    ...signing.programs.map((h) => h.toLowerCase()).filter((h) => due(h, 3 * 3600e3)).sort(oldestFirst).slice(0, 70),
    ...signing.players.filter((h) => due(h, 8 * 3600e3)).sort(oldestFirst).slice(0, 60),
  ] : [];
  const taken = new Set([...first, ...urgent, ...reporters]);
  const active = players.filter((p) => p.handle && p.identity?.status !== 'review' && latest.has(p.id) && !taken.has(p.handle) && due(p.handle, PLAYER_REFRESH))
    .sort((a, b) => oldestFirst(a.handle, b.handle) || latest.get(b.id) - latest.get(a.id))
    .slice(0, signing ? recruits / 2 : recruits).map((p) => p.handle);
  return [...new Set([...first, ...urgent, ...reporters, ...active])];
}

export function timelinePost(status) {
  const author = status?.author;
  const handle = String(author?.screen_name || '').toLowerCase();
  const at = Number(status?.created_timestamp) * 1000;
  const text = String(status?.raw_text?.text && status.text ? status.text : status?.text || '');
  if (!/^\d+$/.test(status?.id || '') || !/^[a-z0-9_]{1,15}$/.test(handle) || !text.trim() || !Number.isFinite(at)) return null;
  const mentioned = [...new Set([...text.matchAll(/@([A-Za-z0-9_]{1,15})\b/g)].map((m) => m[1].toLowerCase()))];
  return {
    id: status.id, text, author: handle, authorHandle: author.screen_name, authorName: author.name || '',
    authorBio: String(author.description || '').replace(/\s+/g, ' ').trim() || null,
    createdAt: new Date(at).toISOString(), mentions: mentioned, mentioned: mentioned.map((h) => ({ handle: h, name: null })),
    url: `https://x.com/${handle}/status/${status.id}`, source: 'x', via: 'timeline',
    isRetweet: /^\s*RT @/.test(text),
  };
}

export async function fetchTimelines(handles, { profiles = null, concurrency = 2, pauseMs = 500, deadlineMs = 300_000, attempts = 4, priority = new Set(), fetchImpl = fetch } = {}) {
  const started = Date.now();
  const posts = new Map();
  const answered = new Set();
  const queue = [...new Set(handles.map((h) => String(h).toLowerCase()))];
  const stats = { asked: queue.length, answered: 0, statuses: {} };
  let next = 0;
  let streak = 0;
  let rested = false;
  const late = () => Date.now() - started > deadlineMs;
  const read = async (handle) => {
    try {
      const response = await fetchImpl(API + handle + '/statuses?count=20', { headers: { 'user-agent': 'collector/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
      const status = String(response.status || 'ok');
      stats.statuses[status] = (stats.statuses[status] || 0) + 1;
      return (await response.json())?.results || [];
    } catch {
      stats.statuses.failed = (stats.statuses.failed || 0) + 1;
      return [];
    }
  };
  const worker = async () => {
    while (next < queue.length && !late()) {
      const handle = queue[next];
      const first = priority.has(handle);
      if (streak >= 12 && !first) {
        if (rested) return;
        rested = true;
        await sleep(pauseMs * 40);
        streak = 0;
      }
      next++;
      let list = [];
      const tries = first ? PRIORITY_ATTEMPTS : attempts;
      for (let attempt = 0; attempt < tries && !list.length && !late(); attempt++) {
        if (attempt) await sleep(first ? pauseMs * 2 : pauseMs * attempt * 2);
        list = await read(handle);
        if (streak >= 6 && !first) break;
      }
      if (list.length) {
        streak = 0;
        answered.add(handle);
        for (const status of list.flatMap((s) => (s?.quote ? [s, s.quote] : [s]))) {
          const post = timelinePost(status);
          if (!post) continue;
          posts.set(post.id, post);
          if (profiles && post.authorBio) rememberProfile(profiles, post.author, { name: post.authorName, bio: post.authorBio });
        }
      } else if (!first) streak++;
      await sleep(pauseMs);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  stats.answered = answered.size;
  return { posts: [...posts.values()], answered: [...answered], stats };
}

export function rememberPolled(polled = {}, handles, nowIso) {
  const next = { ...polled };
  for (const handle of handles) next[handle] = nowIso;
  const entries = Object.entries(next);
  if (entries.length <= MAX_REMEMBERED) return next;
  return Object.fromEntries(entries.sort((a, b) => b[1].localeCompare(a[1])).slice(0, MAX_REMEMBERED));
}
