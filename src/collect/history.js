import { setTimeout as sleep } from 'node:timers/promises';
import { timelinePost } from './timelines.js';
import { rememberProfile } from '../resolve/profiles.js';

const API = 'https://api.fxtwitter.com/2/profile/';

async function readPage(handle, cursor, { fetchImpl, attempts, pauseMs }) {
  const address = API + handle + '/statuses?count=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  let blank = 0;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await sleep(pauseMs);
    try {
      const response = await fetchImpl(address, { headers: { 'user-agent': 'collector/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      const body = await response.json();
      if ((body?.results || []).length) return { results: body.results, next: body.cursor?.bottom || null };
      if (response.status === 200 && cursor && ++blank >= 3) return { results: [], next: null };
    } catch {}
  }
  return null;
}

export async function fetchHistory(handle, { since = '2024-01-01', maxPages = 60, cursor = null, pauseMs = 900, attempts = 9, profiles = null, deadline = Infinity, fetchImpl = fetch } = {}) {
  const owner = String(handle).toLowerCase();
  const posts = new Map();
  const floor = Date.parse(since);
  let next = cursor;
  let pages = 0;
  let oldest = null;
  let done = false;
  let failed = false;
  while (pages < maxPages && Date.now() < deadline) {
    const page = await readPage(owner, next, { fetchImpl, attempts, pauseMs });
    if (!page) { failed = true; break; }
    pages++;
    let added = 0;
    let ownOldest = Infinity;
    for (const status of page.results) {
      const repost = !!status?.reposted_by;
      for (const item of status?.quote ? [status, status.quote] : [status]) {
        const post = timelinePost(item);
        if (!post || posts.has(post.id)) continue;
        added++;
        posts.set(post.id, { ...post, via: 'history', seenOn: owner, ...(repost && item === status ? { repost: true, isRetweet: true } : {}) });
        if (post.author === owner) {
          if (profiles && post.authorBio) rememberProfile(profiles, post.author, { name: post.authorName, bio: post.authorBio });
        }
        if (post.author === owner && !repost && item === status) ownOldest = Math.min(ownOldest, Date.parse(post.createdAt));
      }
    }
    if (Number.isFinite(ownOldest)) oldest = oldest == null ? ownOldest : Math.min(oldest, ownOldest);
    next = page.next;
    if (!next || !added || (Number.isFinite(ownOldest) && ownOldest < floor)) { done = true; break; }
    await sleep(pauseMs);
  }
  return { posts: [...posts.values()], cursor: done ? null : next, pages, done, failed, oldest: oldest == null ? null : new Date(oldest).toISOString() };
}
