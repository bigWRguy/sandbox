import { setTimeout as sleep } from 'node:timers/promises';
import { normalizeApifyPosts } from './apify-posts.js';
import { tierQueries, signingQueries, wireQueries, withWindow } from './apify-queries.js';
import { signingDays } from '../signing-calendar.js';

const API = 'https://api.apify.com/v2';
export const ACTOR = 'Z5bVbtCKG1DTk1oVb';
export const PRICE_USD = 0.00015;
export const TIER_ORDER = ['offers', 'commits', 'extra'];
const DEFAULT_RATE = { offers: 25, commits: 10, extra: 12, signing: 400, wire: 15 };
const SEPARATE = new Set(['wire', 'signing']);
const HOUR = 3600e3;
const DAY = 864e5;
const LAG = 4 * 60e3;
const MIN_WINDOW = 20 * 60e3;
const MAX_WINDOW = 12 * HOUR;
const MAX_AGE = 48 * HOUR;
const SIGNING_MAX_AGE = 6 * DAY;
const FIRST_WINDOW = 2 * HOUR;
const MIN_CHARGE = 0.002;
const TIER_SHARE = { offers: 1, commits: 0.3, extra: 0.35 };
const HOUR_WEIGHT = [1.2, 1.17, 1.05, 0.87, 0.67, 0.58, 0.52, 0.5, 0.48, 0.48, 0.52, 0.7, 0.86, 1.06, 1.28, 1.45, 1.47, 1.46, 1.42, 1.39, 1.28, 1.2, 1.2, 1.17];
const WEIGHT_TOTAL = HOUR_WEIGHT.reduce((a, b) => a + b, 0);

export function dayShare(nowMs) {
  const date = new Date(nowMs);
  const hour = date.getUTCHours();
  const done = HOUR_WEIGHT.slice(0, hour).reduce((a, b) => a + b, 0) + HOUR_WEIGHT[hour] * (date.getUTCMinutes() / 60);
  return done / WEIGHT_TOTAL;
}

export function budgetPlan({ usedUsd, capUsd, cycleEnd, nowMs, spentToday = 0 }) {
  const remaining = Math.max(0, capUsd - usedUsd);
  const startOfDay = Math.floor(nowMs / DAY) * DAY;
  const end = Number.isFinite(Date.parse(cycleEnd)) ? Date.parse(cycleEnd) : startOfDay + 30 * DAY;
  const daysLeft = Math.max(1, Math.ceil((end - startOfDay) / DAY));
  const dailyUsd = (remaining + spentToday) / daysLeft;
  const released = dailyUsd * Math.min(1, dayShare(nowMs) + 0.12);
  return { remainingUsd: remaining, daysLeft, dailyUsd, allowanceUsd: Math.max(0, Math.min(remaining, released - spentToday)) };
}

export function signingAllowance({ days, nowMs, spent = 0, dailyUsd, remainingUsd }) {
  if (!days) return 0;
  const target = nowMs - days.start < 3 * DAY ? dailyUsd : dailyUsd / 4;
  const released = target * Math.min(1, dayShare(nowMs) + 0.25) - spent;
  return Math.max(0, Math.min(released, remainingUsd * 0.25));
}

export function wireAllowance({ nowMs, spent = 0, dailyUsd, remainingUsd }) {
  return Math.max(0, Math.min(dailyUsd * Math.min(1, dayShare(nowMs) + 0.25) - spent, remainingUsd * 0.1));
}

export function tierWindow(prior = {}, nowMs, tier, allowanceUsd, queryCount = 1, start = null) {
  const to = nowMs - LAG;
  const through = Date.parse(prior.through);
  let from = Number.isFinite(through) ? through : to - FIRST_WINDOW;
  if (start && (!Number.isFinite(through) || through < start)) from = start;
  const maxAge = start ? SIGNING_MAX_AGE : MAX_AGE;
  const expired = from < to - maxAge ? to - maxAge : null;
  if (expired) from = expired;
  if (to - from < MIN_WINDOW) return { skip: 'not_due', from, to, expired };
  const rate = Math.max(prior.rate > 0 ? prior.rate : DEFAULT_RATE[tier], DEFAULT_RATE[tier] / 2);
  const affordableHours = (allowanceUsd / PRICE_USD) / (rate * 1.25);
  const span = Math.min(to - from, MAX_WINDOW, affordableHours * HOUR);
  if (allowanceUsd < MIN_CHARGE || span < MIN_WINDOW) return { skip: 'budget', from, to, expired };
  const hours = span / HOUR;
  const perQuery = Math.min(1000, Math.max(60, Math.ceil((rate * hours * 3) / Math.max(1, Math.sqrt(queryCount)))));
  return { from, to: from + span, hours, perQuery, expired };
}

export function client(token, fetchImpl = fetch) {
  return async (route, body) => {
    const headers = { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) };
    const response = await fetchImpl(API + route, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error(`Apify HTTP ${response.status}`);
    return response.json();
  };
}

export async function accountUsage(request) {
  const { data } = await request('/users/me/limits');
  const usedUsd = data?.current?.monthlyUsageUsd;
  if (!Number.isFinite(usedUsd) || usedUsd < 0) throw new Error('Apify monthly usage could not be read');
  return { usedUsd, cycleEnd: data?.monthlyUsageCycle?.endAt || null, accountCapUsd: data?.limits?.maxMonthlyUsageUsd ?? null };
}

export async function runSearch(request, queries, { perQuery, chargeUsd, waitMs = 420_000 }) {
  const params = new URLSearchParams({ maxTotalChargeUsd: chargeUsd.toFixed(4), timeout: '360', waitForFinish: '60' });
  let { data: run } = await request(`/acts/${ACTOR}/runs?${params}`, {
    mode: 'searchTweets', searchCategory: 'Latest', maxItems: perQuery, maxPages: Math.ceil(perQuery / 15) + 2, searchQueries: queries });
  const active = new Set(['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING']);
  const deadline = Date.now() + waitMs;
  while (active.has(run?.status) && Date.now() < deadline) {
    await sleep(4000);
    ({ data: run } = await request(`/actor-runs/${encodeURIComponent(run.id)}`));
  }
  if (!run?.defaultDatasetId) throw new Error(`Apify run ended with status ${run?.status || 'unknown'}`);
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await request(`/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?format=json&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return { rows, status: run.status, message: run.statusMessage || '' };
}

export const skippedQueries = (message, queries) => (/skipped/i.test(message || '') ? queries.filter((q) => message.includes(q.slice(0, 90))) : []);

async function searchAll(request, queries, options) {
  const first = await runSearch(request, queries, options);
  const missed = skippedQueries(first.message, queries);
  if (!missed.length) return { ...first, skipped: 0 };
  const left = options.chargeUsd - first.rows.length * PRICE_USD;
  if (left < PRICE_USD) return { ...first, skipped: missed.length };
  const again = await runSearch(request, missed, { ...options, chargeUsd: left });
  return { rows: [...first.rows, ...again.rows], status: again.status === 'SUCCEEDED' ? first.status : again.status,
    message: first.message, skipped: skippedQueries(again.message, missed).length };
}

export async function collectApify({ token, state = {}, nowMs = Date.now(), capUsd = 4.5, signingUsd = 0.3, wireUsd = 0.05, wire = [], fetchImpl = fetch, log = () => {}, sources = [] }) {
  const request = client(token, fetchImpl);
  const usage = await accountUsage(request);
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const spend = state.day === day ? state.spentToday || 0 : 0;
  const next = { ...state, day, spentToday: spend, tierSpend: state.day === day ? { ...(state.tierSpend || {}) } : {},
    tiers: { ...(state.tiers || {}) }, lastError: null };
  const cap = Math.min(capUsd, usage.accountCapUsd ?? capUsd);
  const plan = budgetPlan({ usedUsd: usage.usedUsd, capUsd: cap, cycleEnd: usage.cycleEnd, nowMs, spentToday: Math.max(0, spend - (next.tierSpend.signing || 0) - (next.tierSpend.wire || 0)) });
  const days = signingDays(nowMs);
  next.budget = { usedUsd: +usage.usedUsd.toFixed(4), capUsd: cap, cycleEnd: usage.cycleEnd, dailyUsd: +plan.dailyUsd.toFixed(4), checkedAt: new Date(nowMs).toISOString() };
  log(`  apify: $${usage.usedUsd.toFixed(2)} of $${cap.toFixed(2)} used this cycle, ${plan.daysLeft} day(s) left, $${plan.allowanceUsd.toFixed(4)} available now`);
  const queries = { ...tierQueries(sources), signing: days ? signingQueries() : [], wire: wireQueries(wire) };
  const posts = new Map();
  let allowance = plan.allowanceUsd;
  let remaining = plan.remainingUsd;
  for (const tier of [...(queries.wire.length ? ['wire'] : []), ...(days ? ['signing'] : []), ...TIER_ORDER]) {
    const prior = next.tiers[tier] || {};
    const released = plan.dailyUsd * Math.min(1, dayShare(nowMs) + 0.12);
    const tierAllowance = tier === 'wire'
      ? wireAllowance({ nowMs, spent: next.tierSpend.wire || 0, dailyUsd: wireUsd, remainingUsd: remaining })
      : tier === 'signing'
        ? signingAllowance({ days, nowMs, spent: next.tierSpend.signing || 0, dailyUsd: signingUsd, remainingUsd: remaining })
        : tier === 'offers' ? Math.min(allowance, remaining) : Math.min(allowance, remaining, Math.max(0, released * TIER_SHARE[tier] - (next.tierSpend[tier] || 0)));
    const window = tierWindow(prior, nowMs, tier, tierAllowance, queries[tier].length, tier === 'signing' ? days.start : null);
    if (window.expired) log(`  apify ${tier}: posts before ${new Date(window.expired).toISOString()} were too old and never searched`);
    if (window.skip) {
      next.tiers[tier] = { ...prior, through: new Date(window.from).toISOString(), skipped: window.skip };
      if (window.skip === 'budget') log(`  apify ${tier}: waiting for budget (window kept from ${new Date(window.from).toISOString()})`);
      continue;
    }
    const chargeUsd = Math.min(tierAllowance, Math.max(MIN_CHARGE, window.perQuery * PRICE_USD * 8));
    let result;
    try {
      result = await searchAll(request, queries[tier].map((q) => withWindow(q, window.from, window.to)), { perQuery: window.perQuery, chargeUsd });
    } catch (error) {
      next.lastError = `${tier}: ${error.message}`;
      next.tiers[tier] = { ...prior, through: new Date(window.from).toISOString(), error: error.message };
      log(`  apify ${tier}: ${error.message}`);
      break;
    }
    const cost = result.rows.length * PRICE_USD;
    if (!SEPARATE.has(tier)) allowance = Math.max(0, allowance - cost);
    remaining = Math.max(0, remaining - cost);
    next.spentToday = +(next.spentToday + cost).toFixed(5);
    next.tierSpend[tier] = +((next.tierSpend[tier] || 0) + cost).toFixed(5);
    const perInput = new Map();
    for (const row of result.rows) if (typeof row?.input === 'string') perInput.set(row.input, (perInput.get(row.input) || 0) + 1);
    const full = [...perInput.values()].some((count) => count >= window.perQuery);
    const charged = result.rows.length >= Math.floor(chargeUsd / PRICE_USD) - 1 || /maximum cost/i.test(result.message);
    const unfinished = result.status !== 'SUCCEEDED';
    const truncated = full || charged || unfinished;
    const found = normalizeApifyPosts(result.rows);
    for (const post of found) posts.set(post.id, post);
    const rate = Math.max(1, result.rows.length / window.hours);
    const incomplete = truncated || result.skipped > 0;
    const retries = incomplete ? (prior.retries || 0) + 1 : 0;
    const giveUp = retries >= 3;
    next.tiers[tier] = {
      through: new Date(incomplete && !giveUp ? window.from : window.to).toISOString(),
      rate: +(truncated ? Math.max(prior.rate || DEFAULT_RATE[tier], rate) * 1.7 : (prior.rate || rate) * 0.6 + rate * 0.4).toFixed(2),
      retries: giveUp ? 0 : retries,
      lastItems: result.rows.length, lastHours: +window.hours.toFixed(2), lastRunAt: new Date(nowMs).toISOString(), truncated, skippedQueries: result.skipped,
    };
    log(`  apify ${tier}: ${result.rows.length} results, ${found.length} posts for ${window.hours.toFixed(1)}h ($${cost.toFixed(4)})${truncated ? (giveUp ? ', truncated; moving on' : ', truncated; window will be repeated in smaller pieces') : ''}${result.skipped ? `, ${result.skipped} search(es) failed${giveUp ? '; moving on' : '; window kept'}` : ''}`);
    if (charged && tier === 'offers') break;
  }
  return { posts: [...posts.values()], state: next };
}
