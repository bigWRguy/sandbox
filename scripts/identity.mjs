import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATA, readJson, writeJson, sha1 } from '../src/lib/store.js';
import { mergeInto, nameKey, fuzzyKey } from '../src/resolve/players.js';
import { normalizeHandle, nameMatch, ncaaIdFromBio, sourceFamily, independentSources } from '../src/resolve/handles.js';
import {
  directoryRows, indexDirectory, profileIndex, decidePlayer, applyDecision, reconcile,
} from '../src/resolve/identity.js';
import { newProfileCache, lookupProfile, cachedProfile } from '../src/resolve/profiles.js';
import { searchOn3, matchOn3Rows, fetchOn3Profile, freshOn3 } from '../src/collect/on3.js';
import { offerKey, isVerified } from '../src/ledger.js';
import { settleOffer } from '../src/dates.js';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const classYear = Number(option('class', 2027));
const write = has('write');
const saveCache = write || has('save-cache');
const fetchX = has('fetch') || has('write');
const refreshCorpus = has('refresh-corpus');
const refreshDirectory = has('refresh-directory');
const limit = Number(option('limit', fetchX ? 250 : 0));
const observedAt = new Date().toISOString();
const day = observedAt.slice(0, 10);

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const commits = readJson('commits.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const profiles = newProfileCache(readJson('profiles.json', null));
const before = {
  players: players.length,
  offers: offers.length,
  commits: commits.length,
  handles: players.filter((p) => p.handle).length,
  scopedHandles: players.filter((p) => p.classYear === classYear && p.handle).length,
};

async function loadDirectory() {
  if (refreshDirectory) {
    const response = await fetch('https://profilefb.com/api/logos', {
      headers: { 'user-agent': 'OfferWire identity resolver (contact: matth)' },
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(`profile directory HTTP ${response.status}`);
    const body = await response.json();
    writeJson('cache/identity-directory.json', body);
    return body;
  }
  return readJson('cache/identity-directory.json', null)
    || readJson('cache/offerwire-public-profile.json', null)
    || {};
}

const directoryRaw = await loadDirectory();
const directory = directoryRows(directoryRaw);
const directoryIndex = indexDirectory(directory);
const profileIdx = profileIndex(profiles);

const on3Enabled = has('on3') || write;
const on3All = has('on3-all');
const on3Cache = readJson('cache/on3-search.json', {});
const on3Profiles = readJson('cache/on3-profiles.json', {});
let on3Budget = Number(option('on3-limit', on3Enabled ? 260 : 0));
const on3Stats = { searches: 0, profiles: 0, skipped: 0, errors: 0 };
const on3Seen = new Map();

async function on3For(player) {
  const key = nameKey(player.name);
  if (on3Seen.has(key)) return on3Seen.get(key);
  let entry = on3Cache[key];
  const due = !entry || !freshOn3(entry);
  if (due && on3Enabled && on3Budget > 0 && (on3All || !player.handle)) {
    on3Budget--;
    on3Stats.searches++;
    try {
      const rows = await searchOn3(player.name);
      entry = { at: new Date().toISOString(), rows };
    } catch (error) {
      entry = { at: new Date().toISOString(), miss: true, error: error.message };
      on3Stats.errors++;
    }
    on3Cache[key] = entry;
    await sleep(1100);
  }
  if (!entry || entry.miss) { on3Seen.set(key, []); return []; }
  const { candidates } = matchOn3Rows(player, entry.rows || []);
  const out = [];
  for (const row of candidates.slice(0, 3)) {
    let profile = on3Profiles[row.slug];
    if ((!profile || !freshOn3(profile)) && on3Enabled && on3Budget > 0 && (on3All || !player.handle)) {
      on3Budget--;
      on3Stats.profiles++;
      try {
        profile = await fetchOn3Profile(row.slug);
        profile.at = new Date().toISOString();
        on3Profiles[row.slug] = profile;
      } catch (error) {
        on3Profiles[row.slug] = { at: new Date().toISOString(), miss: true, error: error.message };
        on3Stats.errors++;
        await sleep(1100);
        continue;
      }
      await sleep(1100);
    }
    if (!profile || profile.miss) continue;
    out.push({ ...row, ...profile, source: 'on3-rivals', handle: profile.handle || null, ncaaId: profile.ncaaId || null, offers: profile.offers || [] });
  }
  on3Seen.set(key, out);
  return out;
}

function normText(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function corpusFingerprint(files) {
  return sha1(files.map((file) => `${file}:${fs.statSync(path.join(DATA, 'raw', file)).size}`).join('|'));
}

function scopedNameMap(scoped) {
  const map = new Map();
  for (const player of scoped) {
    const key = normText(player.name);
    if (!key || key.split(' ').length < 2) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(player);
  }
  return map;
}

async function buildCorpus(scoped) {
  const rawDir = path.join(DATA, 'raw');
  const files = fs.existsSync(rawDir) ? fs.readdirSync(rawDir).filter((file) => /^(?:\d{4}-\d\d-\d\d|timelines-\d{4}-\d\d-\d\d)\.ndjson$/.test(file)).sort() : [];
  const fingerprint = corpusFingerprint(files);
  const cached = readJson('cache/identity-corpus.json', null);
  if (!refreshCorpus && cached?.version === 2 && cached.fingerprint === fingerprint && cached.classYear === classYear) {
    const authors = new Map(Object.entries(cached.authors || {}));
    const authorLetters = new Map(Object.entries(cached.authorLetters || {}));
    const mentions = new Map(Object.entries(cached.mentions || {}));
    return { authors, authorLetters, mentions, files: files.length, lines: cached.lines || 0, cached: true };
  }
  const scopedKeys = new Set(scoped.map((player) => nameKey(player.name)).filter(Boolean));
  const scopedLetters = new Set(scoped.flatMap((player) => [player.name, ...(player.aliases || [])])
    .map((name) => String(name || '').toLowerCase().replace(/[^a-z]/g, '')).filter((letters) => letters.length >= 8));
  const nameMap = scopedNameMap(scoped);
  const authors = new Map();
  const authorLetters = new Map();
  const mentions = new Map();
  let lines = 0;
  for (const file of files) {
    const reader = readline.createInterface({ input: fs.createReadStream(path.join(rawDir, file)), crlfDelay: Infinity });
    for await (const line of reader) {
      lines++;
      if (!line) continue;
      let post;
      try { post = JSON.parse(line); } catch { continue; }
      const authorKey = nameKey(post.authorName || '');
      const authorItem = { handle: post.author, name: post.authorName, bio: post.authorBio || null, url: post.url || null, postId: post.id, text: String(post.text || '').slice(0, 300) };
      if (authorKey && scopedKeys.has(authorKey)) {
        if (!authors.has(authorKey)) authors.set(authorKey, []);
        if (!authors.get(authorKey).some((item) => item.handle === post.author && item.url === post.url)) {
          authors.get(authorKey).push(authorItem);
        }
      }
      const authorLettersKey = String(post.authorName || '').toLowerCase().replace(/[^a-z]/g, '');
      if (authorLettersKey.length >= 8 && scopedLetters.has(authorLettersKey)) {
        if (!authorLetters.has(authorLettersKey)) authorLetters.set(authorLettersKey, []);
        if (!authorLetters.get(authorLettersKey).some((item) => item.handle === post.author && item.url === post.url)) {
          authorLetters.get(authorLettersKey).push(authorItem);
        }
      }
      const words = normText(post.text).split(' ').filter(Boolean);
      if (!words.length) continue;
      const seen = new Set();
      for (let size = 2; size <= 4; size++) {
        for (let i = 0; i + size <= words.length; i++) {
          const phrase = words.slice(i, i + size).join(' ');
          const matches = nameMap.get(phrase);
          if (!matches) continue;
          const tagged = [...new Set([...String(post.text || '').matchAll(/@([A-Za-z0-9_]{1,15})\b/g)].map((m) => m[1].toLowerCase()))];
          for (const player of matches) {
            const key = `${post.id}:${player.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (!mentions.has(player.id)) mentions.set(player.id, []);
            mentions.get(player.id).push({
              postId: post.id, author: post.author, authorName: post.authorName, url: post.url,
              text: String(post.text || '').slice(0, 300), handles: tagged,
            });
          }
        }
      }
    }
  }
  const mentionCandidates = new Map();
  for (const [playerId, rows] of mentions) {
    mentionCandidates.set(playerId, rows.flatMap((row) => row.handles.map((handle) => {
      const entry = cachedProfile(profiles, handle);
      return { handle, url: row.url, name: entry?.name || null, bio: entry?.bio || null, postAuthor: row.author, postText: row.text };
    })));
  }
  if (saveCache) writeJson('cache/identity-corpus.json', {
    version: 2, classYear, fingerprint, files: files.length, lines,
    authors: Object.fromEntries(authors), authorLetters: Object.fromEntries(authorLetters),
    mentions: Object.fromEntries(mentions), scannedAt: observedAt,
  });
  return { authors, authorLetters, mentions: mentionCandidates, files: files.length, lines, cached: false };
}

const scoped = players.filter((player) => player.classYear === classYear);
const corpus = await buildCorpus(scoped);
const authorIndex = corpus.authors;
const authorLettersIndex = corpus.authorLetters;
const mentionIndex = corpus.mentions;
const assignments = new Map();
for (const player of players) {
  const handle = normalizeHandle(player.handle).handle;
  if (!handle) continue;
  if (!assignments.has(handle)) assignments.set(handle, []);
  assignments.get(handle).push(player);
}

let lookupBudget = limit;
const lookupCache = new Map();
const lookup = async (handle) => {
  const key = normalizeHandle(handle).handle;
  if (!key) return { found: null };
  if (lookupCache.has(key)) return lookupCache.get(key);
  const cached = cachedProfile(profiles, key);
  if (cached !== undefined) {
    const answer = { found: cached, cached: true };
    lookupCache.set(key, answer);
    return answer;
  }
  if (!fetchX || lookupBudget <= 0) {
    const answer = { found: null, skipped: true };
    lookupCache.set(key, answer);
    return answer;
  }
  lookupBudget--;
  const answer = await lookupProfile(profiles, key, { nowIso: observedAt });
  lookupCache.set(key, answer);
  await sleep(350);
  return answer;
};

const phantoms = new Map([
  ['villa park', { reason: 'place_name', duplicateName: 'Liam Pagan', detail: 'The post says "Villa Park (IL) Willowbrook 2028 OL Liam Pagan"; Villa Park is a school.' }],
  ['belvieu barbers hill', { reason: 'place_name', duplicateName: 'Luke Babin', detail: 'The post is about "Mont Belvieu Barbers Hill" QB Luke Babin; the record is a truncated school name.' }],
]);
const phantomFor = (player) => {
  const found = phantoms.get(String(player.name || '').toLowerCase());
  if (!found) return null;
  return { reason: found.reason, detail: found.detail, duplicateName: found.duplicateName };
};

const activity = new Map();
for (const offer of offers) {
  if (!activity.has(offer.playerId)) activity.set(offer.playerId, { offers: 0, commits: 0 });
  activity.get(offer.playerId).offers++;
}
for (const event of commits) {
  if (!activity.has(event.playerId)) activity.set(event.playerId, { offers: 0, commits: 0 });
  activity.get(event.playerId).commits++;
}
const decisions = new Map();
const acceptedFrom = { missing: 0, existing: 0 };
const rejected = [];
for (const player of scoped) {
  let phantom = phantomFor(player);
  if (phantom) {
    const canonical = players.find((other) => other.name === phantom.duplicateName);
    phantom = { ...phantom, duplicateOf: canonical?.id || null };
  }
  const on3Rows = await on3For(player);
  const on3Index = new Map([[nameKey(player.name), on3Rows]]);
  const decision = await decidePlayer(player, {
    players, directoryIndex, profiles: profileIdx, authorIndex, authorLetters: authorLettersIndex, mentionIndex,
    on3Index, assignments, lookup, nowIso: observedAt, phantom, activity: activity.get(player.id) || { offers: 0, commits: 0 },
  });
  decisions.set(player.id, decision);
  if (process.env.IDENTITY_DEBUG === player.id) console.log('DECISION', JSON.stringify(decision));
  if (decision.status === 'linked') acceptedFrom[player.handle ? 'existing' : 'missing']++;
  if (decision.status === 'review' || decision.status === 'not_player') rejected.push({ player, decision });
}

function changedDecision(player, decision) {
  if (!write) return false;
  const current = player.identity?.status;
  const currentHandle = player.handle || null;
  if (decision.status === 'linked') return current !== 'linked' || currentHandle !== decision.handle || !player.handleEvidence;
  return current !== decision.status;
}

function mergePlayer(keep, gone) {
  mergeInto(keep, gone);
  keep.aliases = [...new Set([...(keep.aliases || []), ...(gone.aliases || []), gone.name].filter(Boolean))];
  if (gone.firstSeen && (!keep.firstSeen || gone.firstSeen < keep.firstSeen)) keep.firstSeen = gone.firstSeen;
  keep.mergedIds = [...new Set([...(keep.mergedIds || []), gone.id, ...(gone.mergedIds || [])])];
  for (const offer of offers) {
    if (offer.playerId !== gone.id) continue;
    offer.playerId = keep.id;
    offer.playerName = keep.name;
    offer.id = 'o_' + sha1(offerKey(keep.id, offer.schoolId));
    settleOffer(offer);
    offer.verified = isVerified(offer);
  }
  for (const event of commits) {
    if (event.playerId !== gone.id) continue;
    event.playerId = keep.id;
    event.playerName = keep.name;
  }
  const seen = new Map();
  for (const offer of offers) {
    const key = offerKey(offer.playerId, offer.schoolId);
    if (!seen.has(key)) { seen.set(key, offer); continue; }
    const target = seen.get(key);
    const ids = new Set(target.evidence.map((e) => e.postId));
    target.evidence.push(...offer.evidence.filter((e) => !ids.has(e.postId)));
    target.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
    settleOffer(target);
    target.corroborations = new Set(target.evidence.map((e) => e.author)).size;
    target.verified = isVerified(target);
  }
  const unique = [...seen.values()];
  offers.length = 0;
  offers.push(...unique);
  const index = players.indexOf(gone);
  if (index >= 0) players.splice(index, 1);
}

const merged = [];
const phantomMarked = [];
for (const player of scoped) {
  const decision = decisions.get(player.id);
  if (!decision) continue;
  const hadHandle = !!player.handle;
  if (write && decision.status === 'not_player' && decision.reason === 'duplicate' && decision.duplicateOf) {
    const canonical = players.find((other) => other.id === decision.duplicateOf);
    if (canonical) {
      if (player.handle && canonical.handle && player.handle !== canonical.handle) {
        player.identity = {
          ...(player.identity || {}), status: 'review', reason: 'duplicate record has a conflicting verified handle',
          checkedAt: observedAt, duplicateOf: canonical.id, previousHandle: player.handle, otherHandle: canonical.handle,
        };
        continue;
      }
      const keep = player.handle && !canonical.handle ? player : canonical;
      const gone = keep === canonical ? player : canonical;
      mergePlayer(keep, gone);
      if (keep === player) {
        keep.identity = { ...(keep.identity || {}), status: 'linked', checkedAt: observedAt, reason: 'canonical record after duplicate merge' };
        keep.handleEvidence ||= { version: 1, handle: keep.handle, status: 'accepted', checkedAt: observedAt, sources: decision.evidence || [] };
        if (!hadHandle) keep.identity.newlyLinkedAt = observedAt;
      }
      merged.push({ kept: keep.id, removed: gone.id, name: keep.name, from: gone.name, reason: 'duplicate_identity' });
      removed.players.push({ ...gone, reason: 'duplicate_identity', mergedInto: keep.id, evidence: decision.evidence });
      continue;
    }
  }
  if (write && decision.status === 'not_player' && decision.reason === 'place_name') {
    if (decision.duplicateOf) {
      const canonical = players.find((other) => other.id === decision.duplicateOf);
      if (canonical) {
        mergePlayer(canonical, player);
        merged.push({ kept: canonical.id, removed: player.id, name: canonical.name, from: player.name, reason: 'phantom_place_name' });
        removed.players.push({ ...player, reason: 'phantom_place_name', mergedInto: canonical.id, evidence: decision.evidence });
        continue;
      }
    }
    phantomMarked.push(player);
    if (changedDecision(player, decision)) applyDecision(player, decision, observedAt);
    continue;
  }
  if (player.handle && decision.status === 'linked' && decision.handle === player.handle) {
    applyDecision(player, decision, observedAt);
    continue;
  }
  if (!changedDecision(player, decision)) {
    if (decision.status === 'review' && player.handle) {
      const reason = decision.reason || 'existing handle needs re-verification';
      if (player.identity?.reason !== reason) {
        player.identity = { ...(player.identity || {}), status: 'review', reason, checkedAt: observedAt, sourcesChecked: decision.sourceChecks || [] };
      }
    }
    continue;
  }
  if (player.handle && decision.status !== 'linked') {
    player.identity = {
      ...(player.identity || {}),
      status: 'review',
      reason: decision.reason || (player.handle ? 'existing handle could not be re-verified' : 'unknown'),
      checkedAt: observedAt,
      sourcesChecked: decision.sourceChecks || [],
      previousStatus: player.identity?.status || null,
    };
    if (!player.handleEvidence) player.handleEvidence = {
      version: 1, handle: player.handle, status: 'review', checkedAt: observedAt,
      reason: 'existing handle could not be re-verified', sources: decision.evidence || [],
    };
    continue;
  }
  if (player.handle && decision.status === 'linked' && decision.handle !== player.handle) {
    player.identity = {
      ...(player.identity || {}), status: 'review', reason: 'existing handle conflicts with the resolved handle',
      checkedAt: observedAt, previousHandle: player.handle, resolvedHandle: decision.handle,
      sourcesChecked: decision.sourceChecks || [],
    };
    continue;
  }
  applyDecision(player, decision, observedAt);
  if (decision.status === 'linked' && !hadHandle) player.identity.newlyLinkedAt = observedAt;
}

const scopedAfter = players.filter((player) => player.classYear === classYear);
for (const player of scopedAfter) {
  if (player.identity?.status !== 'linked' || !player.handleEvidence?.sources) continue;
  const fallback = player.handleEvidence.checkedAt || player.identity.checkedAt || observedAt;
  for (const source of player.handleEvidence.sources) {
    if (!source) continue;
    source.status ||= 'accepted';
    source.checkedAt ||= fallback;
  }
}
const summary = reconcile(players, decisions, classYear);
const missing = before.scopedHandles < scoped.length;

const reviewRows = scopedAfter
  .filter((player) => player.identity?.status === 'review')
  .map((player) => ({
    at: observedAt,
    playerId: player.id,
    name: player.name,
    classYear: player.classYear,
    position: player.position,
    handle: player.handle || null,
    reason: player.identity?.reason || 'unknown',
    candidates: player.identity?.sources?.filter((source) => source.value).map((source) => ({ source: source.source, handle: source.value, url: source.url })).slice(0, 8) || [],
    action: 'review identity manually; do not auto-link',
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const linkedRows = scopedAfter.filter((player) => player.identity?.status === 'linked');
const evidenceFamilies = (player) => independentSources((player.handleEvidence?.sources || []).map((source) => source.source));
const report = {
  version: 1,
  classYear,
  observedAt,
  before,
  after: {
    players: players.length,
    offers: offers.length,
    commits: commits.length,
    handles: players.filter((p) => p.handle).length,
    scopedHandles: scopedAfter.filter((p) => p.handle).length,
  },
  counts: summary,
  decisions: {
    linked: [...decisions.values()].filter((d) => d.status === 'linked').length,
    no_account: [...decisions.values()].filter((d) => d.status === 'no_account').length,
    not_player: [...decisions.values()].filter((d) => d.status === 'not_player').length,
    review: [...decisions.values()].filter((d) => d.status === 'review').length,
    linkedFromMissing: acceptedFrom.missing,
    linkedExisting: acceptedFrom.existing,
    duplicateCandidates: merged.length,
    phantoms: phantomMarked.length,
  },
  reviewReasons: summary.reviewReasons,
  reviewQueue: reviewRows.length,
  evidence: {
    linkedWithXId: linkedRows.filter((p) => p.xId).length,
    linkedWithTwoFamilies: linkedRows.filter((p) => evidenceFamilies(p).length >= 1).length,
    linkedWithThreeFamilies: linkedRows.filter((p) => evidenceFamilies(p).length >= 2).length,
    withoutEvidence: linkedRows.filter((p) => !p.handleEvidence?.sources?.length).length,
    malformedNormalized: directory.filter((row) => row.raw?.socialTag && row.handleIssue === null && row.socialTag !== row.handle).length,
    directoryRows: directory.length,
    directoryWithHandle: directory.filter((row) => row.handle).length,
  },
  corpus: { files: corpus.files, lines: corpus.lines, cached: corpus.cached, authors: authorIndex.size, mentionPlayers: mentionIndex.size },
  on3: { enabled: on3Enabled, all: on3All, ...on3Stats, cachedSearches: Object.keys(on3Cache).length, cachedProfiles: Object.keys(on3Profiles).length, budgetLeft: on3Budget },
  merges: merged,
  phantoms: phantomMarked.map((p) => ({ id: p.id, name: p.name, reason: p.identity?.reason })),
  residual: reviewRows.map((row) => ({ name: row.name, reason: row.reason, handle: row.handle })),
};

if (saveCache) { writeJson('profiles.json', profiles); writeJson('cache/on3-search.json', on3Cache); writeJson('cache/on3-profiles.json', on3Profiles); }
if (write) {
  players.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  writeJson('players.json', players);
  writeJson('offers.json', offers);
  writeJson('commits.json', commits);
  writeJson('removed.json', {
    ...removed,
    blocked: [...removed.blocked || []].sort(),
    offers: removed.offers || [],
    players: removed.players || [],
    commits: removed.commits || [],
  });
  writeJson('profiles.json', profiles);
  fs.writeFileSync(path.join(DATA, 'identity-review.ndjson'), reviewRows.map((row) => JSON.stringify(row)).join('\n') + (reviewRows.length ? '\n' : ''));
  writeJson('identity-report.json', report);
  fs.writeFileSync(path.join(DATA, '..', `IDENTITY-${classYear}.md`), renderMarkdown(report));
  const audit = readJson('identity-audit.ndjson', []);
  const state = readJson('identity-audit-state.json', {});
  const fresh = [];
  for (const player of scopedAfter) {
    const decision = decisions.get(player.id);
    if (!decision) continue;
    const fingerprint = sha1(JSON.stringify({ status: player.identity?.status, handle: player.handle || null, evidence: player.handleEvidence || null }));
    if (state[player.id] === fingerprint) continue;
    state[player.id] = fingerprint;
    fresh.push({
      at: observedAt, playerId: player.id, name: player.name, classYear: player.classYear,
      status: player.identity?.status, handle: player.handle || null, xId: player.xId || null,
      reason: player.identity?.reason || null, decision,
      evidence: player.handleEvidence || null,
    });
  }
  if (fresh.length) fs.appendFileSync(path.join(DATA, 'identity-audit.ndjson'), fresh.map((row) => JSON.stringify(row)).join('\n') + '\n');
  writeJson('identity-audit-state.json', state);
}

function renderMarkdown(data) {
  const lines = [];
  lines.push(`# OfferWire identity reconciliation â€” class ${data.classYear}`);
  lines.push('');
  lines.push(`Run: ${data.observedAt}`);
  lines.push('');
  lines.push('## States');
  lines.push('');
  lines.push('| State | Players |');
  lines.push('| --- | ---: |');
  for (const key of ['linked', 'no_account', 'not_player', 'review']) lines.push(`| ${key.replace('_', ' ')} | ${data.counts.byStatus[key]} |`);
  lines.push(`| **total** | **${data.counts.total}** |`);
  lines.push('');
  lines.push('## Links');
  lines.push('');
  lines.push(`- accepted: ${data.decisions.linked}`);
  lines.push(`- accepted from the missing-handle population: ${data.decisions.linkedFromMissing}`);
  lines.push(`- existing links re-verified: ${data.decisions.linkedExisting}`);
  lines.push(`- no X account after the checked sources: ${data.decisions.no_account}`);
  lines.push(`- duplicates/phantoms: ${data.decisions.not_player}`);
  lines.push(`- sent to review: ${data.decisions.review}`);
  lines.push(`- duplicates merged this run: ${data.decisions.duplicateCandidates}`);
  lines.push('');
  lines.push('## Evidence');
  lines.push('');
  lines.push(`- linked players with a numeric X id: ${data.evidence.linkedWithXId}`);
  lines.push(`- linked players with two independent source families: ${data.evidence.linkedWithTwoFamilies}`);
  lines.push(`- linked players with three or more families: ${data.evidence.linkedWithThreeFamilies}`);
  lines.push(`- linked players without evidence: ${data.evidence.withoutEvidence}`);
  lines.push(`- directory rows: ${data.evidence.directoryRows} (${data.evidence.directoryWithHandle} with a handle)`);
  lines.push('');
  lines.push('## Residual');
  lines.push('');
  if (!data.reviewReasons.length) lines.push('No residual review rows.');
  for (const [reason, count] of data.reviewReasons) lines.push(`- ${reason}: ${count}`);
  lines.push('');
  lines.push('The review queue is `data/identity-review.ndjson`; the append-only decision log is `data/identity-audit.ndjson`.');
  lines.push('');
  return lines.join('\n');
}

if (has('dump-not-player')) {
  for (const { player, decision } of rejected.filter((row) => row.decision.status === 'not_player')) {
    console.log(JSON.stringify({ name: player.name, id: player.id, handle: player.handle || null, classYear: player.classYear, position: player.position, reason: decision.reason, duplicateOf: decision.duplicateOf, evidence: decision.evidence }));
  }
}
if (has('dump-missing')) {
  for (const { player, decision } of rejected.filter((row) => !row.player.handle)) {
    console.log(JSON.stringify({
      name: player.name, id: player.id, position: player.position, classYear: player.classYear,
      offers: player.offerCounts?.total || 0, status: decision.status, reason: decision.reason,
      candidates: (decision.candidates || []).map((c) => c.handle),
      checks: (decision.sourceChecks || []).map((c) => ({ source: c.source, found: c.found, handles: c.handles })),
      evidence: (decision.evidence || []).filter(Boolean).map((e) => ({ source: e.source, value: e.value, name: e.detail?.name, bio: String(e.detail?.bio || '').slice(0, 100) })),
    }));
  }
}
if (has('dump')) {
  for (const { player, decision } of rejected.filter((row) => row.player.handle || row.decision.reason === 'needs a second independent signal').slice(0, 25)) {
    console.log(JSON.stringify({
      name: player.name, handle: player.handle || null, position: player.position, classYear: player.classYear,
      status: decision.status, reason: decision.reason,
      candidates: decision.candidates, sources: decision.sourceChecks,
      evidence: (decision.evidence || []).filter(Boolean).map((e) => ({ source: e.source, value: e.value, name: e.detail?.name, bio: String(e.detail?.bio || '').slice(0, 90) })),
    }));
  }
}

console.log(JSON.stringify({
  classYear, write, fetchX,
  counts: summary,
  linkedFromMissing: acceptedFrom.missing,
  linkedExisting: acceptedFrom.existing,
  reviewQueue: reviewRows.length,
  merges: merged.length,
  phantoms: phantomMarked.length,
  directory: report.evidence,
  corpus: report.corpus,
  reviewReasons: summary.reviewReasons,
}, null, 2));
if (!write) console.log('dry run: nothing written (add --write; add --fetch for X profile lookups)');


