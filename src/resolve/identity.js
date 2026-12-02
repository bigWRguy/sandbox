import { nameKey, fuzzyKey, parseBio, bioPositions, cleanPersonName } from './players.js';
import { norm } from './schools.js';
import { cachedProfile, lookupProfile } from './profiles.js';
import { normalizeHandle, ncaaIdFromBio, nameMatch, xProfileUrl, sourceFamily, independentSources } from './handles.js';

const FAMILY = { QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', OL: 'OL', OT: 'OL', OG: 'OL', IOL: 'OL', C: 'OL', DL: 'DL', DT: 'DL', DE: 'DL', EDGE: 'DL', LB: 'LB', ILB: 'LB', OLB: 'LB', DB: 'DB', CB: 'DB', S: 'DB', SAF: 'DB', FS: 'DB', SS: 'DB' };
const harmful = (a, b) => a != null && b != null && String(a).toLowerCase() !== String(b).toLowerCase();
const sameFamily = (a, b) => !FAMILY[String(a || '').toUpperCase()] || !FAMILY[String(b || '').toUpperCase()] || FAMILY[String(a).toUpperCase()] === FAMILY[String(b).toUpperCase()];
const year = (value) => (value == null || value === '' ? null : Number(value));

export function directoryRows(raw) {
  const out = [];
  for (const [key, rows] of Object.entries(raw || {})) {
    if (!/^CLASS_20\d\d$/.test(key) || !Array.isArray(rows)) continue;
    const classYear = Number(key.slice(6));
    for (const row of rows) {
      if (!row || typeof row.name !== 'string') continue;
      const handle = normalizeHandle(row.socialTag);
      out.push({
        source: 'profile-recruiting',
        profileId: row.id || null,
        url: `https://profilefb.com/#recruit/${row.id || ''}`,
        name: row.name,
        classYear: year(row.classYear) ?? classYear,
        position: row.pos || null,
        highSchool: row.hs || null,
        state: row.state || null,
        city: row.city || null,
        height: row.htStr || null,
        weight: row.wt ?? null,
        stars: row.stars ?? null,
        offers: Array.isArray(row.offers) ? row.offers : [],
        offerDates: row.offerDates || {},
        socialTag: row.socialTag ?? null,
        handle: handle.handle,
        handleIssue: handle.reason,
        raw: row,
      });
    }
  }
  return out;
}

export function indexDirectory(rows = []) {
  const byName = new Map();
  const byHandle = new Map();
  for (const row of rows) {
    const key = nameKey(row.name);
    if (key) {
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(row);
    }
    if (row.handle) {
      if (!byHandle.has(row.handle)) byHandle.set(row.handle, []);
      byHandle.get(row.handle).push(row);
    }
  }
  byName.byHandle = byHandle;
  return byName;
}

export function directoryCandidates(player, index) {
  const key = nameKey(player.name);
  if (!key) return { candidates: [], conflicts: [] };
  let rows = index.get(key) || [];
  if (!rows.length) {
    const [first, ...rest] = key.split(' ');
    const last = rest.length ? rest[rest.length - 1] : null;
    rows = [...index.values()].flat().filter((row) => {
      const rowKey = nameKey(row.name);
      if (!rowKey || !last) return false;
      const [rowFirst, ...rowRest] = rowKey.split(' ');
      const rowLast = rowRest.length ? rowRest[rowRest.length - 1] : null;
      return rowLast === last && rowFirst && first && firstCompatible(first, rowFirst);
    });
    if (rows.length > 1) rows = rows.filter((row) => row.classYear === player.classYear
      && sameFamily(player.position, row.position)
      && !harmful(player.state, row.state)
      && !harmful(player.highSchool && norm(player.highSchool), row.highSchool && norm(row.highSchool)));
  }
  const candidates = [];
  const conflicts = [];
  for (const row of rows) {
    if (row.classYear != null && player.classYear != null && row.classYear !== player.classYear) {
      conflicts.push({ source: row.source, url: row.url, reason: 'class year conflict', expected: player.classYear, found: row.classYear, name: row.name });
      continue;
    }
    if (!sameFamily(player.position, row.position)) {
      conflicts.push({ source: row.source, url: row.url, reason: 'position family conflict', expected: player.position, found: row.position, name: row.name });
      continue;
    }
    if (harmful(player.highSchool && norm(player.highSchool), row.highSchool && norm(row.highSchool))) {
      conflicts.push({ source: row.source, url: row.url, reason: 'high school conflict', expected: player.highSchool, found: row.highSchool, name: row.name });
      continue;
    }
    if (harmful(player.state, row.state)) {
      conflicts.push({ source: row.source, url: row.url, reason: 'state conflict', expected: player.state, found: row.state, name: row.name });
      continue;
    }
    candidates.push(row);
  }
  return { candidates, conflicts };
}

export function profileIndex(profiles) {
  const byName = new Map();
  const byFuzzy = new Map();
  const byHandle = new Map();
  for (const [handle, entry] of Object.entries(profiles?.handles || {})) {
    if (!entry || entry.miss) continue;
    const clean = cleanPersonName(String(entry.name || ''));
    const key = clean && nameKey(clean);
    if (key) {
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push({ handle, entry });
      const fuzzy = fuzzyKey(clean);
      if (fuzzy) {
        if (!byFuzzy.has(fuzzy)) byFuzzy.set(fuzzy, []);
        byFuzzy.get(fuzzy).push({ handle, entry });
      }
    }
    byHandle.set(handle, entry);
  }
  return { byName, byFuzzy, byHandle };
}

const lettersKey = (value) => String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '');

export function corpusCandidates(player, { profiles, authorIndex, authorLetters, mentionIndex }) {
  const out = [];
  const key = nameKey(player.name);
  const fuzzy = fuzzyKey(player.name);
  for (const { handle, entry } of profiles.byName.get(key) || []) {
    out.push({
      handle, source: 'corpus-profile', method: 'x profile display name', url: xProfileUrl(handle),
      name: entry.name, bio: entry.bio, weight: 0.45,
    });
  }
  for (const { handle, entry } of profiles.byFuzzy?.get(fuzzy) || []) {
    if (nameKey(cleanPersonName(String(entry.name || ''))) === key) continue;
    out.push({
      handle, source: 'corpus-profile', method: 'x profile fuzzy name', url: xProfileUrl(handle),
      name: entry.name, bio: entry.bio, weight: 0.3,
    });
  }
  for (const item of authorIndex.get(key) || []) {
    out.push({ handle: item.handle, source: 'corpus-author', method: 'post author display name', url: item.url, name: item.name, bio: item.bio, text: item.text, weight: 0.55 });
  }
  if (authorLetters) {
    for (const alias of new Set([player.name, ...(player.aliases || [])].filter(Boolean))) {
      const letters = lettersKey(alias);
      if (letters.length < 8) continue;
      for (const item of authorLetters.get(letters) || []) {
        out.push({ handle: item.handle, source: 'corpus-author', method: 'post author name letters', url: item.url, name: item.name, bio: item.bio, text: item.text, weight: 0.5 });
      }
    }
  }
  for (const item of mentionIndex.get(player.id) || []) {
    if (!item.handle) continue;
    out.push({ handle: item.handle, source: 'corpus-mention', method: 'post naming the player tags the handle', url: item.url, name: item.name, bio: item.bio, weight: 0.5 });
  }
  return out;
}

const GRADUATION = /december\s+(?:\d{2}\s*['’]?\s*)?grad|december grad|juco|junior college|\bcc\b/i;
function bioConflicts(player, profile, bioInfo) {
  const conflicts = [];
  const signals = [];
  const graduation = GRADUATION.test(String(profile.bio || ''));
  if (bioInfo.classYear != null) {
    if (player.classYear != null && bioInfo.classYear !== player.classYear && !graduation) {
      conflicts.push({ reason: 'x bio class year conflict', expected: player.classYear, found: bioInfo.classYear });
    } else if (bioInfo.classYear === player.classYear) signals.push('class');
  }
  const positions = bioPositions(profile.bio);
  if (positions.length && player.position) {
    if (!positions.some((position) => sameFamily(player.position, position))) {
      conflicts.push({ reason: 'x bio position conflict', expected: player.position, found: positions.join('/') });
    } else signals.push('position');
  } else if (bioInfo.position && player.position) {
    if (!sameFamily(player.position, bioInfo.position)) conflicts.push({ reason: 'x bio position conflict', expected: player.position, found: bioInfo.position });
    else signals.push('position');
  }
  if (bioInfo.state && player.state) {
    if (String(bioInfo.state).toUpperCase() !== String(player.state).toUpperCase()) {
      conflicts.push({ reason: 'x bio state conflict', expected: player.state, found: bioInfo.state });
    } else signals.push('state');
  }
  const bioNcaa = ncaaIdFromBio(profile.bio);
  const playerNcaa = ncaaIdFromBio(player.bio);
  if (bioNcaa && playerNcaa) {
    if (bioNcaa === playerNcaa) signals.push('ncaa');
    else conflicts.push({ reason: 'ncaa id conflict', expected: playerNcaa, found: bioNcaa });
  }
  return { signals, conflicts, bioNcaa, playerNcaa };
}

export function evaluateCandidate(player, candidate, { xProfile, assigned = [], directoryRow = null, nowIso = new Date().toISOString() } = {}) {
  const normalized = normalizeHandle(candidate.handle);
  if (!normalized.handle) return { handle: null, accepted: false, status: 'rejected', reason: normalized.reason || 'malformed handle', candidate };
  const handle = normalized.handle;
  const name = nameMatch(player, xProfile?.name || candidate.name || '');
  const base = {
    handle, candidate, name, assigned,
    sources: [{ ...candidate, handle }],
    conflicts: [], reasons: [], confidence: 0, status: 'review',
  };
  if (assigned.length) {
    const other = assigned[0];
    const duplicate = nameKey(other.name) === nameKey(player.name) || fuzzyKey(other.name) === fuzzyKey(player.name);
    if (!duplicate) {
      return { ...base, accepted: false, status: 'rejected', reason: 'handle already assigned to another player', assignedTo: other.id };
    }
  }
  if (!xProfile) return { ...base, accepted: false, status: 'review', reason: 'x profile not found or not reachable' };
  if (name.level === 'none') return { ...base, accepted: false, status: 'rejected', reason: 'x profile name does not match' };
  if (player.xId && xProfile.id && String(player.xId) !== String(xProfile.id)) {
    return { ...base, accepted: false, status: 'review', reason: 'x numeric id conflict', expected: player.xId, found: xProfile.id };
  }

  const bioInfo = parseBio([xProfile.bio, xProfile.name].filter(Boolean).join(' | '));
  const { signals, conflicts, bioNcaa, playerNcaa } = bioConflicts(player, xProfile, bioInfo);
  const allConflicts = [...conflicts];
  for (const source of candidate.sources || []) {
    if (source.source === 'x' || !source.bio) continue;
    const info = parseBio(source.bio);
    if (info.classExplicit && info.classYear && player.classYear && info.classYear !== player.classYear && !GRADUATION.test(source.bio)) {
      allConflicts.push({ reason: 'older post bio class conflict', expected: player.classYear, found: info.classYear, source: source.source });
      continue;
    }
    if (info.classYear && player.classYear && info.classYear === player.classYear && !signals.includes('class')) signals.push('class');
    const positions = bioPositions(source.bio);
    if (positions.some((position) => sameFamily(player.position, position)) && !signals.includes('position')) signals.push('position');
    const ncaa = ncaaIdFromBio(source.bio);
    if (ncaa && playerNcaa && ncaa === playerNcaa && !signals.includes('ncaa')) signals.push('ncaa');
  }
  if (directoryRow) {
    if (directoryRow.classYear != null && player.classYear != null && directoryRow.classYear !== player.classYear) {
      allConflicts.push({ reason: 'directory class conflict', expected: player.classYear, found: directoryRow.classYear });
    }
    if (!sameFamily(player.position, directoryRow.position)) {
      allConflicts.push({ reason: 'directory position conflict', expected: player.position, found: directoryRow.position });
    }
  }
  if (allConflicts.length) return { ...base, accepted: false, status: 'review', reason: allConflicts[0].reason, conflicts: allConflicts, signals, bioInfo };

  const assertionSources = (candidate.sources || [candidate]).filter((source) => source.source !== 'corpus-profile');
  const assertionFamilies = independentSources(assertionSources.map((source) => source.source)).filter((family) => family !== 'x');
  const legacy = assertionSources.some((source) => source.source === 'legacy');
  const stable = bioNcaa && playerNcaa && bioNcaa === playerNcaa;
  let confidence = 0.4;
  if (name.level === 'exact') confidence += 0.25;
  else if (name.level === 'initial' || name.level === 'fuzzy') confidence += 0.1;
  confidence += Math.min(0.25, signals.length * 0.08);
  if (stable) confidence += 0.2;
  if (assertionFamilies.includes('profile-recruiting')) confidence += 0.15;
  if (assertionFamilies.includes('on3-rivals')) confidence += 0.15;
  if (assertionFamilies.includes('corpus')) confidence += 0.1;
  if (candidate.sources?.some((source) => source.method === 'post author display name')) confidence += 0.1;
  if (legacy && assertionFamilies.length === 1) confidence = Math.min(confidence, 0.72);
  confidence = Math.min(0.99, Math.round(confidence * 100) / 100);

  const selfPost = (candidate.sources || []).find((source) => source.source === 'corpus-author'
    && /\b(?:offer|offered|commit|committed|blessed)\b/i.test(String(source.text || ''))
    && /@[A-Za-z0-9_]{1,15}\b/.test(String(source.text || '')));
  const strong = name.level === 'exact' && (signals.length >= 1 || stable || !!selfPost);
  const weakName = name.level === 'initial' || name.level === 'fuzzy' || name.level === 'first';
  const weakButCorroborated = weakName && signals.length >= 2 && (stable || signals.includes('class') || signals.includes('position'));
  const independent = assertionFamilies.filter((family) => family !== 'legacy').length >= 1;
  const accepted = independent && (strong || weakButCorroborated)
    && (name.level === 'exact' || stable || signals.length >= 2);
  return {
    ...base, accepted, status: accepted ? 'accepted' : 'review', confidence,
    reason: accepted ? null : 'needs a second independent signal', signals, bioInfo, bioNcaa, playerNcaa, legacy,
    evidence: [
      ...(candidate.sources || [candidate]).map((source) => ({
        source: source.source, url: source.url, method: source.method, value: handle, confidence: source.weight ?? null,
        status: 'supporting', checkedAt: nowIso,
        detail: {
          name: source.name || null, bio: source.bio || null,
          profileId: source.profileId || null, ncaaId: source.ncaaId || null,
        },
      })),
      { source: 'x', url: xProfileUrl(handle), method: 'x profile name and bio', value: handle, confidence: confidence,
        status: 'supporting', checkedAt: nowIso,
        detail: { xId: xProfile.id || null, name: xProfile.name || null, bio: xProfile.bio || null, location: xProfile.location || null, signals, stable, selfPost: !!selfPost } },
    ],
  };
}

const PERSON_SUFFIX = /^(?:jr|sr|ii|iii|iv|v|lv)$/i;
function personTokens(name) {
  return new Set(String(name || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/)
    .filter((word) => word.length > 1 && !PERSON_SUFFIX.test(word)));
}
function subsetOf(tokens, other) {
  if (!tokens.size) return false;
  return [...tokens].every((token) => other.has(token));
}
function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}
function firstCompatible(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (fuzzyKey(a) === fuzzyKey(b) || oneEdit(a, b)) return true;
  if (a.length <= 2 && b.startsWith(a[0])) return true;
  if (b.length <= 2 && a.startsWith(b[0])) return true;
  return false;
}
function firstToken(tokens) {
  return [...tokens].find((token) => !PERSON_SUFFIX.test(token)) || null;
}
function profileHasFirst(profile, first) {
  return [...profile].some((token) => firstCompatible(first, token));
}
function classCompatible(a, b) {
  if (a == null || b == null) return true;
  return Number(a) === Number(b);
}
function samePersonByProfile(player, other, profileName) {
  if (player.handle && other.handle && player.handle !== other.handle) return false;
  if (!classCompatible(player.classYear, other.classYear)) return false;
  if (!sameFamily(player.position, other.position)) return false;
  if (harmful(player.state, other.state)) return false;
  if (harmful(player.highSchool && norm(player.highSchool), other.highSchool && norm(other.highSchool))) return false;
  const profile = personTokens(profileName);
  const a = personTokens([player.name, ...(player.aliases || [])].join(' '));
  const b = personTokens([other.name, ...(other.aliases || [])].join(' '));
  const last = (tokens) => [...tokens].filter((token) => token.length > 2).pop() || null;
  if (!last(a) || last(a) !== last(b) || last(a) !== last(profile)) return false;
  const firstA = firstToken(a);
  const firstB = firstToken(b);
  if (!firstA || !firstB) return false;
  return profileHasFirst(profile, firstA) && profileHasFirst(profile, firstB)
    && (subsetOf(a, b) || subsetOf(b, a) || firstCompatible(firstA, firstB));
}

function duplicateOf(player, players) {
  const key = nameKey(player.name);
  if (!key) return null;
  const candidates = players.filter((other) => other.id !== player.id && (other.handle || other.identity?.status === 'not_player'));
  const clear = (other) => !harmful(player.state, other.state)
    && !harmful(player.highSchool && norm(player.highSchool), other.highSchool && norm(other.highSchool));
  const same = candidates.filter((other) => nameKey(other.name) === key
    && !(player.handle && other.handle && player.handle !== other.handle));
  const sameYear = same.filter((other) => classCompatible(player.classYear, other.classYear) && clear(other));
  if (sameYear.length === 1) return { other: sameYear[0], level: 'exact' };
  const anchored = same.filter((other) => clear(other)
    && classCompatible(player.classYear, other.classYear)
    && ((player.state && other.state && player.state === other.state)
      || (player.highSchool && other.highSchool && norm(player.highSchool) === norm(other.highSchool))));
  if (anchored.length === 1) return { other: anchored[0], level: 'exact' };
  const fuzzy = candidates.filter((other) => fuzzyKey(other.name) === fuzzyKey(player.name)
    && classCompatible(player.classYear, other.classYear) && sameFamily(player.position, other.position) && clear(other)
    && !(player.handle && other.handle && player.handle !== other.handle));
  const strong = fuzzy.filter((other) => (player.state && other.state && player.state === other.state)
    || (player.highSchool && other.highSchool && norm(player.highSchool) === norm(other.highSchool)));
  if (strong.length === 1) return { other: strong[0], level: 'fuzzy' };
  return null;
}

export function phantomReason(player, { directoryMatches = [], on3Matches = [], corpusMentions = [] } = {}) {
  if (directoryMatches.length || on3Matches.length) return null;
  const key = nameKey(player.name);
  const mentions = corpusMentions.length;
  const offers = player.offerCounts?.total || 0;
  const commits = player.commitCount || 0;
  if (mentions === 0 && offers === 0 && commits === 0) return null;
  // Place-name phantoms are curated with evidence in scripts/identity.mjs. Do not
  // infer a non-person from a surname or a generic word such as Park or Hill.
  return null;
}

export async function decidePlayer(player, {
  players, directoryIndex, profiles, authorIndex, authorLetters, mentionIndex, on3Index,
  assignments, lookup = null, nowIso = new Date().toISOString(), phantom = null, activity = null,
} = {}) {
  if (player.identity?.hold) {
    return {
      status: 'review', reason: player.identity.holdReason || 'manual identity hold',
      evidence: [], conflicts: [], sourceChecks: [], checkedAt: nowIso,
    };
  }
  const sourceChecks = [];
  const conflicts = [];
  const dir = directoryCandidates(player, directoryIndex);
  const existingHandle = normalizeHandle(player.handle).handle;
  const handleRows = existingHandle ? (directoryIndex.byHandle?.get(existingHandle) || []).filter((row) => {
    const match = nameMatch(player, row.name);
    return match.level !== 'none'
      && (row.classYear == null || player.classYear == null || row.classYear === player.classYear)
      && sameFamily(player.position, row.position);
  }) : [];
  const dirCandidates = [...dir.candidates, ...handleRows.filter((row) => !dir.candidates.includes(row))];
  sourceChecks.push({ source: 'profile-recruiting', checkedAt: nowIso, found: dirCandidates.length, handles: dirCandidates.map((r) => r.handle).filter(Boolean), conflicts: dir.conflicts });
  conflicts.push(...dir.conflicts);

  const on3Rows = (on3Index?.get(nameKey(player.name)) || []).filter((row) => row.classYear == null || player.classYear == null || row.classYear === player.classYear);
  sourceChecks.push({ source: 'on3-rivals', checkedAt: nowIso, found: on3Rows.length, handles: on3Rows.map((r) => r.handle).filter(Boolean), ids: on3Rows.map((r) => r.profileId || r.id).filter(Boolean) });

  const corpus = corpusCandidates(player, { profiles, authorIndex, authorLetters, mentionIndex });
  sourceChecks.push({ source: 'corpus', checkedAt: nowIso, found: corpus.length, handles: [...new Set(corpus.map((c) => normalizeHandle(c.handle).handle).filter(Boolean))] });

  const duplicate = duplicateOf(player, players);
  if (duplicate) {
    return {
      status: 'not_player', reason: 'duplicate', duplicateOf: duplicate.other.id, duplicateLevel: duplicate.level,
      evidence: [{ source: 'ledger', method: 'duplicate name/class match', value: duplicate.other.name, detail: { handle: duplicate.other.handle || null, classYear: duplicate.other.classYear, level: duplicate.level } }],
      conflicts, sourceChecks, checkedAt: nowIso,
    };
  }

  const ph = phantom || phantomReason(player, { directoryMatches: dirCandidates, on3Matches: on3Rows, corpusMentions: mentionIndex.get(player.id) || [] });
  if (ph) return { status: 'not_player', reason: ph.reason, detail: ph.detail, duplicateOf: ph.duplicateOf || null, evidence: [{ source: 'corpus', method: 'no recruiting profile; name is not a person', detail: ph }], conflicts, sourceChecks, checkedAt: nowIso };

  const byHandle = new Map();
  const add = (candidate, row = null) => {
    const h = normalizeHandle(candidate.handle);
    if (!h.handle) return;
    if (!byHandle.has(h.handle)) byHandle.set(h.handle, { handle: h.handle, sources: [], directoryRow: row });
    byHandle.get(h.handle).sources.push({ ...candidate, handle: h.handle });
    if (row) byHandle.get(h.handle).directoryRow = row;
  };
  for (const row of dirCandidates) if (row.handle) add({ handle: row.handle, source: row.source, url: row.url, method: 'profile socialTag', name: row.name, bio: null, weight: 0.75, profileId: row.profileId || null }, row);
  for (const row of on3Rows) if (row.handle) add({ handle: row.handle, source: 'on3-rivals', url: row.url, method: 'profile contact field', name: row.name, bio: null, weight: 0.7, profileId: row.profileId || null, ncaaId: row.ncaaId || null });
  for (const candidate of corpus) add(candidate);
  if (existingHandle) add({ handle: existingHandle, source: 'legacy', url: xProfileUrl(existingHandle), method: 'handle already on the player record', name: player.name, bio: player.bio || null, weight: 0.4 });

  if (process.env.IDENTITY_DEBUG === player.id) console.log('DEBUG', player.name, JSON.stringify([...byHandle.values()].map((entry) => ({ handle: entry.handle, sources: entry.sources.map((source) => source.source) }))));
  const evaluated = [];
  const duplicateHolders = [];
  for (const { handle, sources, directoryRow } of byHandle.values()) {
    const assigned = (assignments.get(handle) || []).filter((other) => other.id !== player.id);
    const xProfile = lookup ? (await lookup(handle)).found : cachedProfile(profiles, handle);
    const sameHolder = assigned.find((other) => samePersonByProfile(player, other, xProfile?.name || ''));
    if (sameHolder) duplicateHolders.push({ handle, other: sameHolder, xProfile });
    evaluated.push(evaluateCandidate(player, { handle, sources }, { xProfile, assigned, directoryRow, nowIso }));
  }
  if (duplicateHolders.length) {
    const best = duplicateHolders[0];
    return {
      status: 'not_player', reason: 'duplicate', duplicateOf: best.other.id, duplicateLevel: 'handle+profile',
      evidence: [{
        source: 'x', url: xProfileUrl(best.handle), method: 'handle already held by the same person under another name',
        value: best.handle, detail: { xId: best.xProfile?.id || null, name: best.xProfile?.name || null, holder: best.other.name, holderId: best.other.id },
      }],
      conflicts, sourceChecks, checkedAt: nowIso,
    };
  }
  let accepted = evaluated.filter((e) => e.accepted).sort((a, b) => b.confidence - a.confidence);
  if (accepted.length > 1 && existingHandle) {
    const own = accepted.filter((entry) => entry.handle === existingHandle);
    if (own.length === 1) accepted = own;
  }
  if (accepted.length === 1) {
    const best = accepted[0];
    const asserting = new Set((best.candidate?.sources || []).map((source) => source.source)
      .filter((source) => source && source !== 'legacy' && source !== 'corpus-profile' && source !== 'x'));
    if (!asserting.size) {
      return {
        status: 'review', reason: 'legacy handle has no independent asserting source',
        candidates: [{ handle: best.handle, confidence: best.confidence }], evidence: best.evidence,
        conflicts, sourceChecks, checkedAt: nowIso,
      };
    }
    return {
      status: 'linked', handle: best.handle, xId: best.evidence.find((e) => e.source === 'x')?.detail?.xId || null,
      confidence: best.confidence, legacy: !!best.legacy, evidence: best.evidence, conflicts, sourceChecks, checkedAt: nowIso,
    };
  }
  if (accepted.length > 1) {
    return { status: 'review', reason: 'multiple verified handles', candidates: accepted.map((e) => ({ handle: e.handle, confidence: e.confidence })), evidence: accepted.flatMap((e) => e.evidence), conflicts, sourceChecks, checkedAt: nowIso };
  }
  const rejected = evaluated.filter((e) => e.status === 'rejected');
  const review = evaluated.filter((e) => e.status === 'review');
  if (review.length) {
    return {
      status: 'review', reason: review[0].reason || 'needs review',
      candidates: review.map((e) => ({ handle: e.handle, confidence: e.confidence, name: e.name, reasons: e.reasons })),
      evidence: review.flatMap((e) => e.evidence), conflicts: [...conflicts, ...review.flatMap((e) => e.conflicts)], sourceChecks, checkedAt: nowIso,
    };
  }
  if (rejected.length) {
    return { status: 'review', reason: rejected[0].reason || 'candidate rejected', candidates: rejected.map((e) => ({ handle: e.handle, reason: e.reason })), evidence: rejected.flatMap((e) => e.evidence || []), conflicts, sourceChecks, checkedAt: nowIso };
  }

  const recognized = dirCandidates.length || on3Rows.length;
  const noHandle = recognized && !dirCandidates.some((r) => r.handle) && !on3Rows.some((r) => r.handle);
  if (noHandle) return { status: 'no_account', reason: 'no handle in any checked profile source', evidence: sourceChecks, conflicts, sourceChecks, checkedAt: nowIso };
  const active = activity ? (activity.offers || 0) + (activity.commits || 0) > 0 : (player.offerCounts?.total || 0) > 0;
  if (!recognized && !conflicts.length && active) {
    return { status: 'no_account', reason: 'no handle found in 247/On3/corpus', evidence: sourceChecks, conflicts, sourceChecks, checkedAt: nowIso };
  }
  if (!recognized) return { status: 'review', reason: 'no recruiting profile in the checked sources', evidence: sourceChecks, conflicts, sourceChecks, checkedAt: nowIso };
  return { status: 'review', reason: 'no usable identity evidence', evidence: sourceChecks, conflicts, sourceChecks, checkedAt: nowIso };
}

export function applyDecision(player, decision, nowIso = new Date().toISOString()) {
  const current = player.identity || {};
  player.identity = {
    status: decision.status,
    checkedAt: nowIso,
    ...(decision.reason ? { reason: decision.reason } : {}),
    ...(decision.duplicateOf ? { duplicateOf: decision.duplicateOf } : {}),
    ...(decision.confidence != null ? { confidence: decision.confidence } : {}),
    sourcesChecked: decision.sourceChecks || [],
    ...(current.firstLinkedAt ? { firstLinkedAt: current.firstLinkedAt } : {}),
    ...(decision.status === 'linked' && !current.firstLinkedAt ? { firstLinkedAt: nowIso } : {}),
    ...(current.hold ? { hold: current.hold, holdReason: current.holdReason } : {}),
  };
  if (decision.status === 'linked') {
    player.handle = decision.handle;
    if (decision.xId) player.xId = String(decision.xId);
    player.handleEvidence = {
      version: 1,
      handle: decision.handle,
      xId: decision.xId ? String(decision.xId) : null,
      status: 'accepted',
      confidence: decision.confidence,
      method: decision.legacy ? 'legacy+x-profile' : decision.evidence?.some((e) => e.source === 'on3-rivals') ? 'directory+on3+x' : 'directory/corpus+x',
      ...(decision.legacy ? { grandfathered: true } : {}),
      checkedAt: nowIso,
      sources: (decision.evidence || []).map((source) => ({ ...source, status: 'accepted', checkedAt: source.checkedAt || nowIso })),
      conflicts: decision.conflicts || [],
    };
    const directory = (decision.evidence || []).find((source) => source.source === 'profile-recruiting');
    const on3 = (decision.evidence || []).find((source) => source.source === 'on3-rivals');
    if (directory?.detail?.profileId) player.profileRecruitingId = String(directory.detail.profileId);
    if (on3?.detail?.profileId) player.on3Id = String(on3.detail.profileId);
  } else if (decision.status === 'no_account') {
    player.handle = null;
    player.identity.note = 'No handle found in 247/On3/corpus; this is not an X-wide absence check.';
    player.handleEvidence = {
      version: 1, handle: null, status: 'no_account', checkedAt: nowIso,
      sources: decision.evidence || [], conflicts: decision.conflicts || [],
    };
  } else if (decision.status === 'not_player') {
    player.handle = null;
    player.handleEvidence = {
      version: 1, handle: null, status: 'not_player', checkedAt: nowIso,
      reason: decision.reason, duplicateOf: decision.duplicateOf || null,
      sources: decision.evidence || [], conflicts: decision.conflicts || [],
    };
  } else {
    player.handleEvidence = {
      version: 1, handle: null, status: 'review', checkedAt: nowIso,
      reason: decision.reason, candidates: decision.candidates || [],
      sources: decision.evidence || [], conflicts: decision.conflicts || [],
    };
  }
  return player;
}

export function reconcile(players, decisions, classYear) {
  const scoped = players.filter((p) => p.classYear === classYear);
  const by = { linked: [], no_account: [], not_player: [], review: [] };
  for (const p of scoped) {
    const status = p.identity?.status || decisions.get(p.id)?.status || 'review';
    (by[status] || by.review).push(p);
  }
  return {
    classYear,
    total: scoped.length,
    linked: by.linked.length,
    no_account: by.no_account.length,
    not_player: by.not_player.length,
    review: by.review.length,
    byStatus: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length])),
    reviewReasons: [...by.review.reduce((map, p) => {
      const reason = decisions.get(p.id)?.reason || p.identity?.reason || 'unknown';
      map.set(reason, (map.get(reason) || 0) + 1);
      return map;
    }, new Map())].sort((a, b) => b[1] - a[1]),
  };
}


