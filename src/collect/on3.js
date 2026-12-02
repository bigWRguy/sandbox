import { nameKey } from '../resolve/players.js';
import { norm } from '../resolve/schools.js';
import { normalizeHandle } from '../resolve/handles.js';

const SEARCH = 'https://www.on3.com/rivals/search/?searchText=';
const PROFILE = 'https://www.on3.com/rivals/';
const HEADERS = { 'user-agent': 'OfferWire identity audit (contact: matth)', accept: 'text/html' };
export const ON3_TTL = 30 * 864e5;
export const ON3_MISS_TTL = 2 * 864e5;

function nextData(html) {
  const found = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s);
  if (!found) throw new Error('On3 page has no Next data');
  return JSON.parse(found[1]);
}

function stateOf(row) {
  return row?.hometown?.state?.abbreviation || row?.currentState?.abbreviation || null;
}

function positionOf(row) {
  return row?.position?.abbreviation || row?.positionAbbreviation || row?.primaryPosition?.abbreviation || null;
}

export function normalizeSearchRow(row) {
  const name = row?.name || row?.fullName;
  if (!name || !row?.slug) return null;
  return {
    source: 'on3-rivals',
    profileId: row.key ?? row.personKey ?? null,
    slug: row.slug,
    url: `${PROFILE}${row.slug}/`,
    name,
    classYear: Number(row.classYear) || null,
    position: positionOf(row),
    highSchool: row.highSchoolName || row.highSchool?.name || null,
    state: stateOf(row),
    level: row.organizationLevel || null,
  };
}

export async function searchOn3(name, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const url = SEARCH + encodeURIComponent(name);
  const response = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`On3 search HTTP ${response.status}`);
  const data = nextData(await response.text());
  const rows = data?.props?.pageProps?.searchData?.list || [];
  return rows.map(normalizeSearchRow).filter(Boolean);
}

function uniqueBySlug(rows) {
  const seen = new Map();
  for (const row of rows) if (!seen.has(row.slug)) seen.set(row.slug, row);
  return [...seen.values()];
}

export function matchOn3Rows(player, rows = []) {
  const key = nameKey(player.name);
  if (!key) return { candidates: [], conflicts: [] };
  const exact = rows.filter((row) => nameKey(row.name) === key);
  const candidates = [];
  const conflicts = [];
  for (const row of exact) {
    if (row.classYear != null && player.classYear != null && row.classYear !== player.classYear) {
      conflicts.push({ source: 'on3-rivals', url: row.url, reason: 'class year conflict', expected: player.classYear, found: row.classYear, name: row.name });
      continue;
    }
    if (player.state && row.state && player.state !== row.state) {
      conflicts.push({ source: 'on3-rivals', url: row.url, reason: 'state conflict', expected: player.state, found: row.state, name: row.name });
      continue;
    }
    if (player.highSchool && row.highSchool && norm(player.highSchool) !== norm(row.highSchool)) {
      conflicts.push({ source: 'on3-rivals', url: row.url, reason: 'high school conflict', expected: player.highSchool, found: row.highSchool, name: row.name });
      continue;
    }
    candidates.push(row);
  }
  return { candidates: uniqueBySlug(candidates), conflicts };
}

export async function fetchOn3Profile(slug, { fetchImpl = fetch, timeoutMs = 25_000 } = {}) {
  const url = `${PROFILE}${slug}/`;
  const response = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`On3 profile HTTP ${response.status}`);
  const data = nextData(await response.text());
  const page = data?.props?.pageProps;
  const player = page?.player;
  if (!player) throw new Error('On3 profile has no player');
  const twitter = page?.contacts?.twitterHandle?.value;
  const handle = twitter && twitter !== 'Private' ? normalizeHandle(twitter).handle : null;
  const offers = (page?.topTeams?.list || [])
    .filter((team) => /^offered$/i.test(team?.status || ''))
    .map((team) => team?.team?.fullName || team?.team?.name)
    .filter(Boolean);
  return {
    source: 'on3-rivals',
    profileId: player.key ?? null,
    slug,
    url: `${PROFILE}${player.slug || slug}/`,
    name: player.name,
    classYear: player.classYear ?? null,
    position: player.positionAbbreviation || null,
    highSchool: player.highSchoolName || player.highSchool?.name || null,
    state: player.hometownState?.abbreviation || player.currentState?.abbreviation || null,
    ncaaId: player.ncaaId && /^\d+$/.test(String(player.ncaaId)) ? String(player.ncaaId) : null,
    handle,
    twitterVisibility: page?.contacts?.twitterHandle?.visibility || null,
    verified: !!(player.athleteVerified || player.prospectVerified),
    offers,
    checkedAt: new Date().toISOString(),
  };
}

export function freshOn3(entry, nowMs = Date.now()) {
  if (!entry?.at) return false;
  return nowMs - Date.parse(entry.at) < (entry.miss ? ON3_MISS_TTL : ON3_TTL);
}
