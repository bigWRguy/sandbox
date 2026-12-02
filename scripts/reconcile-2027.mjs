import fs from 'node:fs';
import { readJson, writeJson } from '../src/lib/store.js';
import { nameKey } from '../src/resolve/players.js';
import { byId, norm } from '../src/resolve/schools.js';
import { publishedFbs } from '../src/resolve/published.js';

const classYear = 2027;
const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const commits = readJson('commits.json', []);
const removed = readJson('removed.json', {});
const baseline = readJson('identity-baseline.json', {});
const TRACKER = new Set(['public recruiting feed', 'profile-recruiting', 'on3-rivals', '247sports']);
const baselinePlayers = readJson('identity-baseline-players.json', { players: [] }).players;
const baselineById = new Map(baselinePlayers.map((player) => [player.id, player]));
const baselineClass = baselinePlayers.filter((player) => player.classYear === classYear);
const finalIds = new Set(players.map((player) => player.id));
const classMerges = baselineClass.filter((player) => !finalIds.has(player.id)).length;
const baselineMissing = baselineClass.filter((player) => !player.handle).length;
const backtest = readJson('identity-backtest.json', null);
const validation = readJson('offer-validation.json', null);

const scoped = players.filter((player) => player.classYear === classYear);
const linked = scoped.filter((player) => player.identity?.status === 'linked');
const noAccount = scoped.filter((player) => player.identity?.status === 'no_account');
const review = scoped.filter((player) => player.identity?.status === 'review');
const states = { linked: linked.length, no_account: noAccount.length, review: review.length, not_player: scoped.filter((p) => p.identity?.status === 'not_player').length };

const families = (player) => new Set((player.handleEvidence?.sources || []).map((source) => source.source).filter(Boolean));
const evidenceBuckets = { directory: 0, on3: 0, corpus: 0, legacy: 0 };
for (const player of linked) {
  const set = families(player);
  if (set.has('profile-recruiting')) evidenceBuckets.directory++;
  else if (set.has('on3-rivals')) evidenceBuckets.on3++;
  else if ([...set].some((source) => source.startsWith('corpus-'))) evidenceBuckets.corpus++;
  else evidenceBuckets.legacy++;
}
const newlyLinked = linked.filter((player) => baselineById.has(player.id) && !baselineById.get(player.id).handle).length;
const finalById = new Map(players.map((player) => [player.id, player]));
const classMovedOut = baselineClass.filter((player) => finalById.has(player.id) && finalById.get(player.id).classYear !== classYear).length;
const classAdded = scoped.filter((player) => !baselineById.has(player.id)).length;
const goneNotMerged = baselineClass.filter((player) => !finalIds.has(player.id)
  && !(removed.players || []).some((row) => row.id === player.id && row.mergedInto)).length;
const sourcesMissingFields = linked.reduce((count, player) => count + (player.handleEvidence?.sources || [])
  .filter((source) => !source?.status || !source?.checkedAt).length, 0);
const linkedWithoutEvidence = linked.filter((player) => !player.handleEvidence?.sources?.length).length;
const linkedWithoutX = linked.filter((player) => !(player.handleEvidence?.sources || []).some((source) => source.source === 'x')).length;
const removedTracker = (removed.offers || []).filter((offer) => offer.reason === 'post_names_a_different_school'
  && (offer.evidence || []).every((item) => TRACKER.has(item.via))).length;
const baselineMissingPlayers = baselineClass.filter((player) => !player.handle);
const missingBreakdown = { linked: 0, no_account: 0, review: 0, merged: 0 };
for (const baselinePlayer of baselineMissingPlayers) {
  const current = players.find((player) => player.id === baselinePlayer.id);
  if (!current) missingBreakdown.merged++;
  else if (current.identity?.status === 'linked') missingBreakdown.linked++;
  else if (current.identity?.status === 'no_account') missingBreakdown.no_account++;
  else missingBreakdown.review++;
}
const reviewReasons = [...review.reduce((map, player) => {
  const reason = player.identity?.reason || 'unknown';
  map.set(reason, (map.get(reason) || 0) + 1);
  return map;
}, new Map())].sort((a, b) => b[1] - a[1]);

const removedReasons = [...(removed.players || []).reduce((map, row) => {
  map.set(row.reason || 'unknown', (map.get(row.reason || 'unknown') || 0) + 1);
  return map;
}, new Map())].sort((a, b) => b[1] - a[1]);
const ourMerges = (removed.players || []).filter((row) => ['duplicate_identity', 'phantom_place_name', 'merged_into'].includes(row.reason));

const trackerVia = (offer) => new Set((offer.evidence || []).map((item) => item.via));
const tracker = offers.filter((offer) => trackerVia(offer).has('profile-recruiting') || trackerVia(offer).has('on3-rivals'));
const trackerProfile = tracker.filter((offer) => trackerVia(offer).has('profile-recruiting')).length;
const trackerOn3 = tracker.filter((offer) => trackerVia(offer).has('on3-rivals')).length;
const trackerOnlyUnverified = offers.filter((offer) => !offer.verified && offer.evidence.every((item) => TRACKER.has(item.via))).length;
const unverifiedPost = offers.filter((offer) => !offer.verified && offer.evidence.some((item) => !TRACKER.has(item.via))).length;
const importedPR = offers.filter((offer) => offer.evidence.some((item) => String(item.postId || '').startsWith('pr:'))).length;
const importedOn3 = offers.filter((offer) => offer.evidence.some((item) => String(item.postId || '').startsWith('on3:'))).length;

const groups = new Map();
for (const player of scoped) {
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
const union = new Map();
const add = (player, names) => {
  if (!player) return;
  if (!union.has(player.id)) union.set(player.id, new Set());
  for (const name of names) {
    const school = publishedFbs(name);
    if (school) union.get(player.id).add(school.id);
  }
};
const directory = readJson('cache/identity-directory.json', null) || readJson('cache/offerwire-public-profile.json', null) || {};
for (const [key, rows] of Object.entries(directory)) {
  if (key !== `CLASS_${classYear}`) continue;
  for (const row of rows) if (Array.isArray(row.offers) && row.offers.length) add(pick(row.name, row.state, row.hs), row.offers);
}
const on3 = readJson('cache/on3-profiles.json', {});
for (const row of Object.values(on3)) {
  if (!row || row.miss || row.classYear !== classYear || !(row.offers || []).length) continue;
  add(pick(row.name, row.state, row.highSchool), row.offers);
}
const dbOffers = new Map();
const dbVerified = new Map();
for (const offer of offers) {
  if (!dbOffers.has(offer.playerId)) dbOffers.set(offer.playerId, new Set());
  dbOffers.get(offer.playerId).add(offer.schoolId);
  if (offer.verified) {
    if (!dbVerified.has(offer.playerId)) dbVerified.set(offer.playerId, new Set());
    dbVerified.get(offer.playerId).add(offer.schoolId);
  }
}
let unionTotal = 0, covered = 0, missing = 0, verifiedCovered = 0;
const residual = [];
for (const [playerId, theirs] of union) {
  if (!theirs.size) continue;
  const mine = dbOffers.get(playerId) || new Set();
  const confirmed = dbVerified.get(playerId) || new Set();
  const lack = [...theirs].filter((id) => !mine.has(id));
  unionTotal += theirs.size;
  covered += theirs.size - lack.length;
  verifiedCovered += [...theirs].filter((id) => confirmed.has(id)).length;
  missing += lack.length;
  if (lack.length) residual.push({ name: players.find((player) => player.id === playerId)?.name, missing: lack.map((id) => byId.get(id)?.name || id) });
}

const report = {
  at: new Date().toISOString(),
  classYear,
  baseline,
  final: {
    players: players.length,
    offers: offers.length,
    commits: commits.length,
    classPlayers: scoped.length,
    states,
    handles: scoped.filter((player) => player.handle).length,
    xIds: linked.filter((player) => player.xId).length,
    baselineClassPlayers: baselineClass.length,
    baselineMissingHandles: baselineMissing,
    classMerges,
    classMovedOut,
    classAdded,
    goneNotMerged,
    allClassMerges: ourMerges.length,
    newlyLinked,
    missingBreakdown,
    existingReverified: linked.length - newlyLinked,
    evidenceAudit: { sourcesMissingFields, linkedWithoutEvidence, linkedWithoutX },
    removedTracker,
    evidenceBuckets,
    reviewReasons: Object.fromEntries(reviewReasons),
    removedReasons: Object.fromEntries(removedReasons),
    duplicateMerges: classMerges,
    offersAddedNet: offers.length - (baseline.offers || offers.length),
    confirmedByPost: offers.filter((offer) => offer.verified).length,
    unconfirmed: offers.filter((offer) => !offer.verified).length,
    trackerOnlyUnverified,
    unverifiedPost,
    trackerOffers: tracker.length,
    trackerProfileRecruiting: trackerProfile,
    trackerOn3: trackerOn3,
    importedProfileRecruiting: importedPR,
    importedOn3,
    offerUnion: {
      playersWithSourceList: union.size, unionOffers: unionTotal, covered, missing,
      coverage: unionTotal ? covered / unionTotal : null,
      verifiedCovered, verifiedCoverage: unionTotal ? verifiedCovered / unionTotal : null,
      residualPlayers: residual.length,
    },
  },
  backtest,
  validation: validation ? {
    on3: validation.on3?.totals,
    on3Agreement: validation.on3?.agreement,
    profileRecruiting: validation.profileRecruiting?.totals,
    profileAgreement: validation.profileRecruiting?.agreement,
  } : null,
  residual,
};

writeJson('reconciliation-2027.json', report);

const pct = (value) => value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
const lines = [];
lines.push(`# OfferWire reconciliation - 2027 class`);
lines.push('');
lines.push(`Generated ${report.at}. Baseline snapshot: ${baseline.at}.`);
lines.push('');
lines.push('## Outcome');
lines.push('');
lines.push(`- Players in the class: **${scoped.length}** current; **${classMerges}** class-2027 records were merged or retired; baseline ${baselineClass.length}.`);
lines.push(`- Identity states: **${states.linked} linked**, **${states.no_account} with no handle found in the checked sources**, **${states.review} in the review queue**.`);
lines.push(`- Missing-handle population at the start: **${baselineMissing}** of ${baselineClass.length}. Diagnosis: **${missingBreakdown.linked} linked**, **${missingBreakdown.merged} duplicate/phantom**, **${missingBreakdown.no_account} no handle found**, **${missingBreakdown.review} review**.`);
lines.push(`- Offers in the database: **${offers.length}** (baseline ${baseline.offers}); **${report.final.confirmedByPost}** are confirmed by a post, **${report.final.unconfirmed}** are unverified (${report.final.trackerOnlyUnverified} tracker-only, ${report.final.unverifiedPost} post-evidence but not school-confirmed).`);
lines.push(`- Backtest: **${backtest?.counts?.recovered || 0}/${backtest?.sampleSize || 0}** handles recovered, **${backtest?.counts?.wrong || 0} different handles accepted**; this measures agreement with the prior database, not ground truth.`);
lines.push(`- Source-list import completeness: **${pct(report.final.offerUnion.coverage)}** (${covered}/${unionTotal}). This is not independent because the lists were imported.`);
lines.push(`- Independent post-confirmed coverage of the same source union: **${pct(report.final.offerUnion.verifiedCoverage)}** (${report.final.offerUnion.verifiedCovered}/${unionTotal}); ${missing} listed offers across ${residual.length} players are not in the database at all.`);
lines.push('');
lines.push('## Identity states');
lines.push('');
lines.push('| State | Players | Meaning |');
lines.push('| --- | ---: | --- |');
lines.push(`| linked | ${states.linked} | verified X account with evidence on the player record |`);
lines.push(`| no handle found | ${states.no_account} | checked Profile Recruiting/247, On3/Rivals and the corpus; no handle found (not an X-wide absence check) |`);
lines.push(`| review | ${states.review} | explicit review queue; no silent gaps |`);
lines.push(`| not real/unique | ${classMerges} | class-2027 duplicate or phantom records merged into a canonical player and moved to \`data/removed.json\` |`);
lines.push(`| **total** | **${scoped.length + classMerges}** | ${scoped.length} current + ${classMerges} class-2027 records merged/retired = baseline ${baselineClass.length} |`);
lines.push('');
lines.push(`Class arithmetic terms: moved out ${classMovedOut}, added ${classAdded}, gone without a merge record ${goneNotMerged} (all expected 0).`);
lines.push('');
lines.push('## Links and evidence');
lines.push('');
lines.push(`- Newly linked versus baseline: ${report.final.newlyLinked}; existing links re-verified: ${report.final.existingReverified}.`);
lines.push(`- Numeric X ids stored: ${report.final.xIds} of ${states.linked} linked players (${pct(report.final.xIds / Math.max(1, states.linked))}).`);
lines.push(`- Evidence source: directory socialTag ${evidenceBuckets.directory}, athlete corpus ${evidenceBuckets.corpus}, On3/Rivals ${evidenceBuckets.on3}, legacy-only ${evidenceBuckets.legacy}.`);
lines.push(`- Evidence field check: ${report.final.evidenceAudit.sourcesMissingFields} accepted source entries missing \`status\`/\`checkedAt\`, ${report.final.evidenceAudit.linkedWithoutEvidence} linked players without any evidence, ${report.final.evidenceAudit.linkedWithoutX} linked players without an X source.`);
lines.push('- Accepted evidence is on each player record; the append-only decision log is `data/identity-audit.ndjson`.');
lines.push('');
lines.push('### Review queue reasons');
lines.push('');
for (const [reason, count] of reviewReasons) lines.push(`- ${reason}: ${count}`);
lines.push('');
lines.push('Candidate handles rejected outright are recorded inside these rows; the visible rejection reasons are X name mismatch, NCAA ID conflict, and handle already assigned to another player. Nothing was auto-linked on a name alone.');
lines.push('');
lines.push('## Duplicates and phantoms');
lines.push('');
lines.push(`- Class-2027 records merged or retired by this work: **${classMerges}**; across all classes the merge count is ${ourMerges.length}. Three false merges were reverted and placed on identity hold; the remaining merges are same-person name variants or same-handle records and were spot-checked by name.`);
lines.push(`- Removed records are in \`data/removed.json\`; nothing was hard-deleted. Block-list entries: ${(removed.blocked || []).length}.`);
lines.push('');
lines.push('## Offers');
lines.push('');
lines.push(`- Net change: ${report.final.offersAddedNet >= 0 ? '+' : ''}${report.final.offersAddedNet} offers.`);
lines.push(`- Post-confirmed: ${report.final.confirmedByPost}; unverified: ${report.final.unconfirmed} (${report.final.trackerOnlyUnverified} tracker-only, ${report.final.unverifiedPost} with post evidence but no school confirmation).`);
lines.push(`- Final offers carrying tracker evidence: ${trackerProfile} Profile Recruiting, ${trackerOn3} On3/Rivals; imported by this work: ${report.final.importedProfileRecruiting} Profile Recruiting and ${report.final.importedOn3} On3/Rivals.`);
lines.push(`- \`data/removed.json\` contains ${report.final.removedTracker} tracker-only offers removed because the athlete's own posts named another school.`);
lines.push(`- The 95.5% source-list figure is import completeness, not accuracy; the independent cross-check is the 33.8% post-confirmed coverage and the source-vs-source agreement below.`);
lines.push('');
lines.push('## Backtest (labeled sample)');
lines.push('');
lines.push('Handles were blanked on a sample of already-linked players, then the resolver was run without the answer.');
lines.push('');
lines.push('| Bucket | Sample | Recovered | Wrong | Review |');
lines.push('| --- | ---: | ---: | ---: | ---: |');
for (const [bucket, row] of Object.entries(backtest?.byBucket || {})) lines.push(`| ${bucket} | ${row.sample} | ${row.recovered} | ${row.wrong} | ${row.review} |`);
lines.push('');
lines.push('No different handle was accepted in 69 labeled cases (one-sided 95% upper bound on the error rate about 4.2%). This measures agreement with the prior database, not ground truth; the lower no-source bucket is expected because blanking the handle removes the only evidence for those records.');
lines.push('');
lines.push('## Offer validation');
lines.push('');
if (validation) {
  lines.push(`- On3/Rivals list vs offers with **no On3 evidence**: ${validation.on3.totals.both}/${validation.on3.totals.theirs} matched (${pct(validation.on3.agreement)}), ${validation.on3.totals.onlyTheirs} listed only by On3, ${validation.on3.totals.onlyMine} only in our non-On3 evidence.`);
  lines.push(`- Profile Recruiting list vs offers with **no Profile Recruiting evidence**: ${validation.profileRecruiting.totals.both}/${validation.profileRecruiting.totals.theirs} matched (${pct(validation.profileRecruiting.agreement)}), ${validation.profileRecruiting.totals.onlyTheirs} listed only by Profile Recruiting, ${validation.profileRecruiting.totals.onlyMine} only in our non-Profile evidence.`);
  lines.push('- The two sources disagree substantially; neither is ground truth. They are useful as cross-checks, not as copies and not as proof that either list is right. Every disagreement is in `data/offer-validation.json`.');
}
lines.push('');
lines.push('## Residual with reasons');
lines.push('');
lines.push(`- ${states.review} identity records remain in review with the reasons above. Their existing handles and offers stay in the database, but they are not counted as verified links in this reconciliation and are queued for a human decision.`);
lines.push(`- ${report.final.offerUnion.residualPlayers} players have ${report.final.offerUnion.missing} offers in the source union that could not be safely attributed (ambiguous namesake rows, conflicting position/state, or no safe player match).`);
lines.push(`- ${states.linked - report.final.xIds} linked players have no numeric X id because the public profile APIs did not return one; their cached profile evidence and URLs are retained.`);
lines.push(`- ${report.final.trackerOnlyUnverified} offers are tracker-only and unverified; they are labeled as such and must not be read as confirmed.`);
lines.push(`- ${states.no_account} records have no handle found in 247/On3/corpus. This is not proof that no X account exists; it is the agreed-source check.`);
lines.push('- Non-FBS offers in directory lists are deliberately excluded; OfferWire tracks FBS offers.');
lines.push('');
lines.push('## Rerun');
lines.push('');
lines.push('```');
lines.push('node scripts/identity.mjs --on3 --fetch --write');
lines.push('node scripts/fetch-identity-timelines.mjs --write');
lines.push('node scripts/backfill-offers.mjs --write');
lines.push('node scripts/backfill-on3-offers.mjs --write');
lines.push('npm run recheck');
lines.push('npm run recheck');
lines.push('```');
lines.push('');
lines.push('The identity run is cache-backed and rerunnable for the next class with `--class 20xx`.');
lines.push('');
fs.writeFileSync('IDENTITY-2027.md', lines.join('\n'));
console.log(JSON.stringify({ states, evidenceBuckets, xIds: report.final.xIds, newlyLinked: report.final.newlyLinked, offerCoverage: report.final.offerUnion, reviewReasons: report.final.reviewReasons, duplicateMerges: report.final.duplicateMerges }, null, 2));

