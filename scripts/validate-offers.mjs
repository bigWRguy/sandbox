import { readJson, writeJson } from '../src/lib/store.js';
import { nameKey } from '../src/resolve/players.js';
import { byId, norm } from '../src/resolve/schools.js';
import { publishedSchoolId, publishedFbs } from '../src/resolve/published.js';

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const on3 = readJson('cache/on3-profiles.json', {});
const directory = readJson('cache/identity-directory.json', null) || readJson('cache/offerwire-public-profile.json', null) || {};

const sources = (offer) => new Set((offer.evidence || []).map((item) => item.via));
const all = new Map();
const nonOn3 = new Map();
const nonProfile = new Map();
for (const offer of offers) {
  const via = sources(offer);
  for (const [map, keep] of [[all, true], [nonOn3, !via.has('on3-rivals')], [nonProfile, !via.has('profile-recruiting')]]) {
    if (!keep) continue;
    if (!map.has(offer.playerId)) map.set(offer.playerId, new Set());
    map.get(offer.playerId).add(offer.schoolId);
  }
}

const groups = new Map();
for (const player of players.filter((player) => player.classYear === 2027)) {
  const key = nameKey(player.name);
  if (!key) continue;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(player);
}
const pick = (name, state, highSchool) => {
  const list = groups.get(nameKey(name)) || [];
  if (list.length === 1) return list[0];
  return list.find((player) => state && player.state === state)
    || list.find((player) => highSchool && player.highSchool && norm(player.highSchool) === norm(highSchool))
    || null;
};

function compare(playersSeen, mineSets, offerNames, meta = {}) {
  const rows = [];
  for (const entry of playersSeen) {
    const mine = mineSets.get(entry.player.id) || new Set();
    const theirs = new Set();
    const nonFbs = [];
    for (const name of offerNames(entry)) {
      const school = publishedFbs(name);
      if (school) theirs.add(school.id);
      else nonFbs.push(name);
    }
    if (!theirs.size) continue;
    const both = [...theirs].filter((id) => mine.has(id));
    const onlyTheirs = [...theirs].filter((id) => !mine.has(id));
    const onlyMine = [...mine].filter((id) => !theirs.has(id));
    rows.push({
      name: entry.player.name, playerId: entry.player.id, handle: entry.player.handle || null, ...meta(entry),
      dbIndependent: mine.size, theirFbs: theirs.size, both: both.length,
      onlyTheirs: onlyTheirs.map((id) => byId.get(id)?.name || id),
      onlyMine: onlyMine.map((id) => byId.get(id)?.name || id),
      nonFbs,
    });
  }
  const totals = rows.reduce((acc, row) => {
    acc.players++;
    acc.db += row.dbIndependent;
    acc.theirs += row.theirFbs;
    acc.both += row.both;
    acc.onlyTheirs += row.onlyTheirs.length;
    acc.onlyMine += row.onlyMine.length;
    return acc;
  }, { players: 0, db: 0, theirs: 0, both: 0, onlyTheirs: 0, onlyMine: 0 });
  return {
    totals,
    agreement: totals.theirs ? totals.both / totals.theirs : null,
    jaccard: totals.both ? totals.both / (totals.both + totals.onlyTheirs + totals.onlyMine) : null,
    rows,
  };
}

const on3Entries = [];
for (const profile of Object.values(on3)) {
  if (!profile || profile.miss || profile.classYear !== 2027 || !(profile.offers || []).length) continue;
  const player = pick(profile.name, profile.state, profile.highSchool);
  if (!player) continue;
  on3Entries.push({ player, profile });
}
const on3Check = compare(on3Entries, nonOn3, (entry) => entry.profile.offers, (entry) => ({ source: entry.profile.url }));

const rows = Object.entries(directory).filter(([key]) => key === 'CLASS_2027').flatMap(([, list]) => list);
const profileEntries = [];
for (const row of rows) {
  if (!Array.isArray(row.offers) || !row.offers.length) continue;
  const player = pick(row.name, row.state, row.hs);
  if (!player) continue;
  profileEntries.push({ player, row });
}
const profileCheck = compare(profileEntries, nonProfile, (entry) => entry.row.offers,
  (entry) => ({ source: `https://profilefb.com/#recruit/${entry.row.id || ''}` }));

const report = {
  at: new Date().toISOString(),
  on3: { source: 'On3/Rivals profile topTeams offers; compared against offers with no On3 evidence', ...on3Check },
  profileRecruiting: { source: 'Profile Recruiting/247 directory offers; compared against offers with no Profile Recruiting evidence', ...profileCheck },
};
writeJson('offer-validation.json', report);

const summary = (label, check) => {
  console.log(`\n${label}: players=${check.totals.players} theirFbs=${check.totals.theirs} both=${check.totals.both} missing=${check.totals.onlyTheirs} extra=${check.totals.onlyMine} agreement=${(check.agreement * 100).toFixed(1)}% jaccard=${(check.jaccard * 100).toFixed(1)}%`);
  for (const row of check.rows.filter((row) => row.onlyTheirs.length || row.onlyMine.length).slice(0, 25)) {
    console.log(`  ${row.name} @${row.handle || '-'}: missing=${row.onlyTheirs.join(',') || '-'} extra=${row.onlyMine.slice(0, 8).join(',') || '-'}`);
  }
};
summary('On3/Rivals vs non-On3 evidence', on3Check);
summary('Profile Recruiting vs non-Profile evidence', profileCheck);
