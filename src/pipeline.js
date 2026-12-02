import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson, appendNdjson, CONFIG } from './lib/store.js';
import { sweep, configured as searchConfigured, loadCredentials } from './collect/search.js';
import { fetchPublicRecruiting } from './collect/public-recruiting.js';
import { normalizeApifyPosts } from './collect/apify-posts.js';
import { collectApify } from './collect/apify.js';
import { allJobs, commitJobsDue } from './collect/queries.js';
import { xLaneState, xLaneAfter } from './collect/x-lane.js';
import { timelineTargets, fetchTimelines, rememberPolled, busyReporters, priorityReporters, TIMELINE_MAX_AGE } from './collect/timelines.js';
import { commitCandidate, newCommitDb, processCommits, upsertCommit, buildCommitView, playerStatus, applyStanding, applyOthers, tidyEvents } from './commits.js';
import { ingestSignings } from './signings.js';
import { signCandidate } from './extract/signed.js';
import { signingCycle, signingDays, earlyStart } from './signing-calendar.js';
import { fetchHistory } from './collect/history.js';
import { applyHistory, bioEvidence, historyQueue, nextProgress, relevant } from './histories.js';
import { markUndated } from './dates.js';
import { seniorClass } from './extract/offers.js';
import { ingestOffers, hydrate, isOfferCandidate, playersNeedingProfiles, enrichPlayers } from './ingest.js';
import { openLedger, upsert, mergeDuplicates, isVerified } from './ledger.js';
import { settlePositions } from './resolve/coaches.js';
import { fillPositions, fillListed, fillHandles } from './resolve/positions.js';
import { SCHOOLS, HANDLES } from './resolve/schools.js';
import { decorateOffers } from './resolve/tiers.js';
import { buildAffiliations } from './resolve/affiliations.js';
import { newProfileCache, lookupProfiles } from './resolve/profiles.js';
import { loadStaff, pruneStaff, pruneOffers } from './resolve/staff.js';
import { loadBios, bioVeto } from './resolve/coachbio.js';
import * as watch from './watchlist.js';

export { upsert };

const HOUR = 3600e3;
const RECENT_MS = 96 * HOUR;
const PENDING_TTL = 7 * 864e5;
const PENDING_MAX = 1500;
const LOOKUPS_PER_RUN = Number(process.env.OFFERWIRE_LOOKUPS || 300);
const ENRICH_PER_RUN = Number(process.env.OFFERWIRE_ENRICH || 80);
const HISTORY_PER_RUN = Number(process.env.OFFERWIRE_HISTORY || 6);
const HISTORY_MS = 150_000;
const FAILED_RUNS_BEFORE_ALARM = 6;

export const wireReporters = (db, cdb, nowMs) => {
  const configured = JSON.parse(fs.readFileSync(path.join(CONFIG, 'accounts.json'), 'utf8')).reporters || [];
  return priorityReporters([...db.offers, ...cdb.events], db.players, { configured, program: new Set(HANDLES.keys()), nowMs });
};

export const knownAccounts = () => {
  const a = JSON.parse(fs.readFileSync(path.join(CONFIG, 'accounts.json'), 'utf8'));
  return new Set([...(a.reporters || []), ...(a.aggregators || []), ...(a.stateScouts?.handles || [])].map((h) => String(h).toLowerCase()));
};

const slim = (post) => Object.fromEntries(Object.entries({
  id: post.id, author: post.author, authorHandle: post.authorHandle, authorName: post.authorName, authorBio: post.authorBio,
  createdAt: post.createdAt, text: post.text, mentions: post.mentions, mentioned: post.mentioned?.filter((m) => m.name), url: post.url,
  via: post.via, seenOn: post.seenOn, repost: post.repost,
}).filter(([, value]) => value != null && !(Array.isArray(value) && !value.length)));

function freshPosts(posts, seenList, nowMs, maxAge) {
  const seen = new Set(seenList || []);
  const out = [];
  for (const post of posts) {
    const created = Date.parse(post.createdAt);
    if (!post.id || seen.has(post.id) || !Number.isFinite(created)) continue;
    if (nowMs - created > (post.via === 'timeline' ? Math.max(maxAge, TIMELINE_MAX_AGE) : maxAge) || created - nowMs > 2 * HOUR) continue;
    seen.add(post.id);
    out.push(post);
  }
  return { fresh: out, seen: [...seen] };
}

export function migrateState(state) {
  if (!state.apify && state.apifySearch?.through) state.apify = { tiers: { offers: { through: state.apifySearch.through } } };
  delete state.apifySearch;
  delete state.publicRecruiting;
  delete state.collectionMode;
  return state;
}

export function signingTargets(db, cdb, nowMs) {
  const days = signingDays(nowMs);
  if (!days) return null;
  const unsigned = new Set(cdb.events.filter((e) => playerStatus(cdb, e.playerId).state === 'committed').map((e) => e.playerId));
  return { programs: [...HANDLES.keys()], players: db.players.filter((p) => p.handle && p.classYear === days.cycle && unsigned.has(p.id)).map((p) => p.handle) };
}

async function readHistories(db, progress, { nowMs, profiles }) {
  const queue = historyQueue(db, progress, { senior: seniorClass(nowMs), nowMs, limit: HISTORY_PER_RUN });
  const deadline = Date.now() + HISTORY_MS;
  const out = [];
  for (const player of queue) {
    if (Date.now() > deadline) break;
    const held = progress[player.handle];
    const result = await fetchHistory(player.handle, { cursor: held && !held.done ? held.cursor : null, maxPages: 10, attempts: 6, profiles, deadline });
    out.push({ handle: player.handle, result });
  }
  return out;
}

async function collect(state, { nowMs, inputPosts, dryRun, log, db, cdb, known, profiles, progress }) {
  const sources = {};
  const posts = new Map();
  const add = (list) => { for (const post of list) if (post?.id && !posts.has(post.id)) posts.set(post.id, post); };

  if (inputPosts) {
    add(inputPosts);
    sources.import = { ok: true, posts: inputPosts.length };
    return { posts: [...posts.values()], sources, records: [], directory: [], histories: [], standing: [] };
  }

  const priority = wireReporters(db, cdb, nowMs);
  const lane = xLaneState(state.xLane, loadCredentials(), nowMs);
  if (process.env.OFFERWIRE_X === '1' && searchConfigured() && lane.eligible && !dryRun) {
    try {
      const result = await sweep([...allJobs(), ...commitJobsDue(state, nowMs)], state, { log });
      state.xLane = xLaneAfter(state.xLane, lane, result, nowMs);
      add(result.posts.filter((p) => p.searchKind !== 'bio').map((p) => ({ ...p, via: 'x:search' })));
      sources.x = { ok: result.ok, posts: result.posts.length, swept: result.swept, jobs: result.jobs, ...(result.ok ? {} : { error: result.reason }) };
    } catch (error) {
      sources.x = { ok: false, error: error.message };
    }
  } else if (searchConfigured()) {
    sources.x = { ok: false, idle: true, error: lane.reason || 'not enabled for this run' };
  }

  const token = process.env.APIFY_TOKEN;
  const apifyJob = token && !dryRun
    ? collectApify({ token, state: state.apify, nowMs, capUsd: Number(process.env.OFFERWIRE_APIFY_CAP_USD || 4.5), log,
      signingUsd: Number(process.env.OFFERWIRE_SIGNING_USD || 0.3), wireUsd: Number(process.env.OFFERWIRE_WIRE_USD || 0.05), wire: priority,
      sources: busyReporters(db.offers, db.players, nowMs) }) : null;
  const targets = dryRun || process.env.OFFERWIRE_TIMELINES === '0' ? []
    : timelineTargets({ offers: db.offers, players: db.players, known, polled: state.timelines, nowMs, signing: signingTargets(db, cdb, nowMs), priority });
  const [apify, trackers, timelines, histories] = await Promise.allSettled([apifyJob,
    dryRun || process.env.OFFERWIRE_TRACKERS === '0' ? null : fetchPublicRecruiting(new Date(nowMs)),
    targets.length ? fetchTimelines(targets, { profiles, priority: new Set(priority) }) : null,
    dryRun || process.env.OFFERWIRE_TIMELINES === '0' ? [] : readHistories(db, progress, { nowMs, profiles })]);
  const pulled = histories.status === 'fulfilled' ? histories.value : [];
  if (pulled.length) sources.histories = { ok: pulled.some((h) => h.result.pages), idle: !pulled.some((h) => h.result.pages), accounts: pulled.length, pages: pulled.reduce((n, h) => n + h.result.pages, 0) };
  if (apifyJob) {
    if (apify.status === 'fulfilled' && apify.value) {
      state.apify = apify.value.state;
      add(apify.value.posts);
      sources.apify = { ok: !apify.value.state.lastError, posts: apify.value.posts.length, ...(apify.value.state.lastError ? { error: apify.value.state.lastError } : {}) };
    } else {
      const message = apify.reason?.message || 'no result';
      state.apify = { ...state.apify, lastError: message };
      sources.apify = { ok: false, error: message };
      log(`  apify: ${message}`);
    }
  }
  if (timelines.status === 'fulfilled' && timelines.value) {
    const { posts: found, answered, stats } = timelines.value;
    add(found);
    const missed = targets.filter((handle) => !answered.includes(handle));
    state.timelines = rememberPolled(rememberPolled(state.timelines, missed, new Date(nowMs - 12 * HOUR).toISOString()), answered, new Date(nowMs).toISOString());
    sources.timelines = { ok: stats.answered > 0, posts: found.length, ...stats, ...(stats.answered ? {} : { error: 'no timeline answered' }) };
    log(`  timelines: ${stats.answered} of ${stats.asked} accounts answered, ${found.length} posts`);
  } else if (timelines.status === 'rejected') {
    sources.timelines = { ok: false, error: timelines.reason.message };
  }
  let records = [];
  let directory = [];
  let standing = [];
  let others = [];
  if (trackers.status === 'fulfilled' && trackers.value) {
    records = trackers.value.records;
    directory = trackers.value.directory || [];
    standing = trackers.value.standing || [];
    others = trackers.value.others || [];
    sources.trackers = { ok: true, records: records.length, detail: trackers.value.health };
  } else if (trackers.status === 'rejected') {
    sources.trackers = { ok: false, error: trackers.reason.message };
  }
  return { posts: [...posts.values()], sources, records, directory, histories: pulled, standing, others };
}

export async function main(argv = process.argv.slice(2)) {
  const started = Date.now();
  const observedAt = new Date(started).toISOString();
  const day = observedAt.slice(0, 10);
  const inputIndex = argv.indexOf('--apify-input');
  const inputPath = inputIndex >= 0 ? argv[inputIndex + 1] : null;
  if (inputIndex >= 0 && (!inputPath || inputPath.startsWith('--'))) throw new Error('Supply a JSON export after --apify-input');
  const inputPosts = inputPath ? normalizeApifyPosts(JSON.parse(fs.readFileSync(inputPath, 'utf8'))) : null;
  if (inputPosts && !inputPosts.length) throw new Error('Apify export contained no readable posts');
  const dryRun = argv.includes('--dry-run');
  const lines = [];
  const log = (line) => { lines.push(line); console.log(line); };

  log(`run @ ${observedAt}`);
  const state = readJson('state.json', { seenPostIds: [], health: {} });
  const known = knownAccounts();
  watch.seedKnown([...known]);
  migrateState(state);
  const staff = loadStaff(readJson('staff.json', null));
  const bios = loadBios(readJson('coachbios.json', null));
  const profiles = newProfileCache(readJson('profiles.json', null));
  const wl = readJson('watchlist.json', { handles: {} });
  const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
  const db = openLedger(readJson('players.json', []), readJson('offers.json', []), removed.blocked, removed.offers);
  const cdb = newCommitDb(readJson('commits.json', []));
  const affiliations = buildAffiliations({ cached: readJson('affiliations.json', null), offers: db.offers, players: db.players, known, bios, profiles, nowMs: started });
  const pending = readJson('pending.json', { version: 2, candidates: {} });

  const progress = readJson('history.json', {});
  log('collect:');
  const { posts, sources, records, directory, histories, standing, others } = await collect(state, { nowMs: started, inputPosts, dryRun, log, db, cdb, known, profiles, progress });
  const maxAge = inputPosts ? Infinity : RECENT_MS;
  const offerSet = freshPosts(posts.filter(isOfferCandidate), state.seenPostIds, started, maxAge);
  const commitSet = freshPosts(posts.filter(commitCandidate), state.seenCommitPostIds, started, maxAge);
  state.seenPostIds = offerSet.seen.slice(-60000);
  state.seenCommitPostIds = commitSet.seen.slice(-40000);
  const cycle = signingCycle(started);
  const signMaxAge = inputPosts ? Infinity : Math.max(RECENT_MS, cycle ? Math.min(started - earlyStart(cycle), 10 * 864e5) : 0);
  const signSet = freshPosts(posts.filter(signCandidate), state.seenSignPostIds, started, signMaxAge);
  state.seenSignPostIds = signSet.seen.slice(-40000);
  const signRetries = Object.values(pending.signings || {}).filter((c) => c.post && Date.parse(c.expiresAt) > started).map((c) => c.post);
  const signIds = new Set(signSet.fresh.map((p) => p.id));
  const signPosts = [...signSet.fresh, ...signRetries.filter((p) => !signIds.has(p.id))];
  const retries = Object.values(pending.candidates || {}).filter((c) => c.post && Date.parse(c.expiresAt) > started).map((c) => c.post);
  const retryIds = new Set(offerSet.fresh.map((p) => p.id));
  const offerPosts = [...offerSet.fresh, ...retries.filter((p) => !retryIds.has(p.id))];
  log(`  ${posts.length} posts collected, ${offerSet.fresh.length} new offer posts, ${commitSet.fresh.length} new commitment posts, ${retries.length} waiting retried`);

  let lookupBudget = dryRun ? 0 : LOOKUPS_PER_RUN;
  const lookups = { asked: 0, found: 0, missed: 0 };
  const lookup = async (handles) => {
    if (lookupBudget <= 0) return;
    const stats = await lookupProfiles(profiles, handles, { limit: lookupBudget, deadlineMs: 150_000 });
    lookupBudget -= stats.asked;
    lookups.asked += stats.asked; lookups.found += stats.found; lookups.missed += stats.missed;
  };
  await lookup([...offerPosts, ...commitSet.fresh].filter((p) => !p.authorBio).map((p) => p.author));

  log('extract:');
  const offers = await ingestOffers(offerPosts, { db, affiliations, known, staff, bios, profiles, lookup, observedAt });
  log(`  offers: ${offers.stats.candidates} candidates, ${offers.stats.accepted} posts recorded, ${offers.stats.brandNew} new offers, ${offers.stats.pending} waiting`);
  const postsById = new Map(offerPosts.map((p) => [p.id, p]));
  for (const post of offerPosts) {
    const made = db.newOffers.filter((o) => o.evidence.some((e) => e.postId === post.id));
    if (made.length) watch.observe(wl, post, made.map((o) => ({ player_handle: db.players.find((p) => p.id === o.playerId)?.handle, player_name: o.playerName })));
  }

  const commitPosts = commitSet.fresh.map((p) => hydrate(p, profiles));
  const commitStats = processCommits(commitPosts, { cdb, db, affiliations, known, observedAt, audit: {} });
  let trackerOffers = 0;
  for (const { record, post } of records) {
    if (record.kind === 'offer') {
      const before = db.newOffers.length;
      upsert(db, record, post, 0.55, observedAt);
      trackerOffers += db.newOffers.length - before;
    } else upsertCommit(cdb, db, record, post, 0.55, observedAt);
  }
  log(`  commits: ${commitStats.candidates} candidates, ${commitStats.accepted} accepted, ${cdb.newEvents.length} new events (${cdb.events.length} total)`);
  if (records.length) log(`  trackers: ${records.length} records, ${trackerOffers} offers not already found`);
  const older = applyStanding(cdb, db, standing, observedAt);
  if (older) log(`  trackers: ${older} older commitment events filled in`);
  const outside = applyOthers(db, others, directory.length > 0);
  if (outside) log(`  trackers: ${outside} players committed to schools outside FBS`);
  const signings = await ingestSignings(signPosts, { cdb, db, affiliations, known, profiles, observedAt }, lookup);
  if (signPosts.length) log(`  signings: ${signings.stats.candidates} candidates, ${signings.stats.accepted} accepted, ${signings.stats.events} new signings, ${signings.waiting.length} waiting`);

  const historyRaw = [];
  for (const { handle, result } of histories) {
    const player = db.players.find((p) => p.handle === handle);
    if (!player) continue;
    historyRaw.push(...result.posts.filter((p) => relevant(p, player)));
    await applyHistory(player, result.posts, { db, cdb, affiliations, known, staff, bios, profiles, observedAt });
    progress[handle] = nextProgress(progress[handle], result, observedAt);
  }
  if (histories.length) log(`  histories: ${histories.length} accounts, ${historyRaw.length} relevant older posts`);

  log('profiles:');
  await lookup(playersNeedingProfiles(db, profiles, ENRICH_PER_RUN));
  const enriched = enrichPlayers(db, profiles, observedAt);
  log(`  ${lookups.asked} looked up, ${lookups.found} found; ${enriched.filled} players filled, ${enriched.classChanged} class years corrected from bios`);
  bioEvidence(db, profiles, observedAt);

  const swept = pruneOffers(db.offers, staff, known, bios, bioVeto);
  if (swept.removed.length) {
    db.offers = swept.kept;
    db.offerMap = new Map(db.offers.map((o) => [`${o.playerId}::${o.schoolId}`, o]));
    db.newOffers = db.newOffers.filter((o) => !swept.removed.includes(o));
    log(`  offers removed (tagged coach belongs to a non-FBS program): ${swept.removed.map((o) => `${o.playerName} / ${o.schoolName}`).join(', ')}`);
  }
  pruneStaff(staff);
  const handled = fillHandles(db.players, directory);
  if (handled) log(`  handles: ${handled} players matched to a handle in the public directory`);
  const merged = mergeDuplicates(db, cdb.events);
  cdb.events = tidyEvents(cdb.events);
  if (merged.length) log(`  merged ${merged.length} duplicate player record(s)`);
  const unplaced = new Set(db.players.filter((player) => !player.position && player.handle).map((player) => player.handle));
  const own = new Map();
  for (const post of posts) if (unplaced.has(post.author)) own.set(post.author, [...(own.get(post.author) || []), post.text]);
  const placed = fillListed(db.players, directory) + fillPositions(db.players, [...db.offers, ...cdb.events], profiles, own);
  if (placed) log(`  positions: ${placed} filled from bios and posts`);
  const positions = settlePositions(db.offers, db.players, known, bios);
  if (positions.length) log(`  positions: ${positions.length} settled from tagged coaches`);
  markUndated(db.offers, db.players);
  const playerStats = decorateOffers(db.offers);
  for (const p of db.players) {
    const stats = playerStats.get(p.id);
    if (stats) p.offerCounts = { total: stats.total, p4: stats.p4, g5: stats.g5 };
    else delete p.offerCounts;
  }
  watch.promote(wl);
  watch.prune(wl);

  const nextPending = {};
  for (const item of offers.waiting) {
    const previous = pending.candidates?.[item.post.id];
    const expiresAt = previous?.expiresAt || new Date(started + PENDING_TTL).toISOString();
    nextPending[item.post.id] = { post: slim(postsById.get(item.post.id) || item.post), reason: item.reason, createdAt: item.post.createdAt, expiresAt };
  }
  const kept = Object.entries(nextPending).sort((a, b) => b[1].createdAt.localeCompare(a[1].createdAt)).slice(0, PENDING_MAX);

  const nextSignings = {};
  for (const post of signings.waiting) {
    const expiresAt = pending.signings?.[post.id]?.expiresAt || new Date(started + PENDING_TTL).toISOString();
    nextSignings[post.id] = { post: slim(post), createdAt: post.createdAt, expiresAt };
  }

  const succeeded = Object.entries(sources).some(([name, s]) => name !== 'histories' && s.ok);
  const searchOk = !!(sources.apify?.ok || sources.x?.ok || sources.import?.ok);
  state.failedRuns = succeeded ? 0 : (state.failedRuns || 0) + 1;
  state.searchFailedRuns = searchOk || (!sources.apify && !sources.x) ? 0 : (state.searchFailedRuns || 0) + 1;
  const audit = {
    at: observedAt, sources: Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, { ...v, detail: undefined }])),
    offers: { ...offers.stats, samples: offers.stats.samples.slice(0, 12) },
    commits: { candidates: commitStats.candidates, accepted: commitStats.accepted, reasons: commitStats.reasons },
    signings: { candidates: signings.stats.candidates, accepted: signings.stats.accepted, events: signings.stats.events, reasons: signings.stats.reasons },
    trackers: { records: records.length, newOffers: trackerOffers }, lookups,
  };
  state.lastAudit = { ...audit, offers: { ...audit.offers, samples: undefined } };
  state.collectedAt = observedAt;

  if (dryRun) {
    log(`dry run: ${db.newOffers.length} new offers, ${cdb.newEvents.length} new commitment events`);
    return { db, cdb, audit };
  }

  if (offerSet.fresh.length) appendNdjson(`raw/${day}.ndjson`, offerSet.fresh.map(slim));
  if (commitSet.fresh.length) appendNdjson(`raw/commits-${day}.ndjson`, commitSet.fresh.map(slim));
  if (signSet.fresh.length) appendNdjson(`raw/signed-${day}.ndjson`, signSet.fresh.map(slim));
  if (historyRaw.length) appendNdjson(`raw/history-${day}.ndjson`, historyRaw.map(slim));
  writeJson('history.json', progress);
  appendNdjson(`audit/${day}.ndjson`, [audit]);
  appendNdjson(`decisions/${day}.ndjson`, [...offers.decisions.values()].map((d) => ({ ...d, at: observedAt })));
  if (db.review.length) appendNdjson('review.ndjson', db.review);

  db.offers.sort((a, b) => new Date(b.offeredAt) - new Date(a.offeredAt));
  writeJson('offers.json', db.offers);
  writeJson('players.json', db.players);
  writeJson('removed.json', { ...removed, blocked: [...db.blocked].sort(), offers: [...(removed.offers || []), ...db.removed], players: [...(removed.players || []), ...(db.mergedPlayers || [])] });
  writeJson('commits.json', cdb.events);
  writeJson('watchlist.json', wl);
  writeJson('affiliations.json', affiliations);
  writeJson('profiles.json', profiles);
  writeJson('pending.json', { version: 2, candidates: Object.fromEntries(kept), signings: Object.fromEntries(Object.entries(nextSignings).slice(-PENDING_MAX)) });
  writeJson('staff.json', staff);
  writeJson('coachbios.json', bios);
  writeSite(db, cdb, { observedAt, state, sources, audit, lines, pending: kept.length, runMs: Date.now() - started, wl });
  writeJson('state.json', state);
  log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${db.newOffers.length} new offers (${db.offers.length} total)`);
  return { db, cdb, audit };
}

export function writeSite(db, cdb, { observedAt, state, sources, audit, lines, pending, runMs, wl }) {
  const playerById = new Map(db.players.map((p) => [p.id, p]));
  const recent = db.offers.filter(isVerified).slice(0, 10000).map((offer) => {
    const player = playerById.get(offer.playerId) || {};
    return {
      ...offer,
      verified: isVerified(offer),
      playerName: player.name || offer.playerName,
      playerHandle: player.handle || null,
      classYear: player.classYear ?? null,
      position: player.position ?? null,
      positionBy: player.positionBy ?? null,
      highSchool: player.highSchool ?? null,
      state: player.state ?? null,
    };
  });
  writeJson('site/wire.json', {
    generatedAt: observedAt,
    counts: { offers: db.offers.length, players: db.players.length, newThisRun: db.newOffers.length, watchlist: Object.keys(wl.handles || {}).length },
    offers: recent,
  });
  writeJson('site/commits.json', buildCommitView(cdb, db));
  const succeeded = Object.entries(sources).some(([name, s]) => name !== 'histories' && s.ok);
  writeJson('site/status.json', {
    generatedAt: observedAt,
    runMs,
    searchConfigured: succeeded || (state.failedRuns || 0) < FAILED_RUNS_BEFORE_ALARM,
    searchCoverage: { at: observedAt },
    sources: audit.sources,
    apify: state.apify?.budget ? { ...state.apify.budget, spentToday: state.apify.spentToday, lastError: state.apify.lastError || null } : null,
    failedRuns: state.failedRuns || 0,
    searchFailedRuns: state.searchFailedRuns || 0,
    quality: {
      completeOffers: recent.filter((o) => o.playerName && o.classYear).length,
      incompleteOffers: recent.filter((o) => !o.playerName || !o.classYear).length,
      players: db.players.length,
      withPosition: db.players.filter((p) => p.position).length,
      withState: db.players.filter((p) => p.state).length,
    },
    pending: { total: pending },
    schools: SCHOOLS.length,
    audit,
    log: lines,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => { console.error('FATAL', error); process.exit(1); });
}
