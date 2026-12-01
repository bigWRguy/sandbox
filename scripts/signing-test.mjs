import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { earlyStart, regularStart, signingCycle, signingDays } from '../src/signing-calendar.js';
import { extractSigned, signCandidate } from '../src/extract/signed.js';
import { processSignings } from '../src/signings.js';
import { newCommitDb, playerStatus, buildCommitView } from '../src/commits.js';
import { openLedger } from '../src/ledger.js';
import { newProfileCache, rememberProfile } from '../src/resolve/profiles.js';
import { statusOf, lostCommits } from '../site/logic.js';
import { signingAllowance, collectApify } from '../src/collect/apify.js';
import { timelineTargets } from '../src/collect/timelines.js';
import { signingQueries, QUERY_LIMIT } from '../src/collect/apify-queries.js';

const iso = (value) => new Date(value).toISOString();
assert.equal(iso(earlyStart(2027)), '2026-12-02T11:00:00.000Z');
assert.equal(iso(regularStart(2027)), '2027-02-03T11:00:00.000Z');
assert.equal(iso(earlyStart(2028)), '2027-12-01T11:00:00.000Z');
assert.equal(iso(regularStart(2028)), '2028-02-02T11:00:00.000Z');
assert.equal(signingCycle('2026-12-01T20:00:00Z'), null);
assert.equal(signingCycle('2026-12-02T15:00:00Z'), 2027);
assert.equal(signingCycle('2027-02-05T15:00:00Z'), 2027);
assert.equal(signingCycle('2027-09-05T15:00:00Z'), null);
assert.equal(signingDays('2026-12-03T15:00:00Z').period, 'early');
assert.equal(signingDays('2026-12-20T15:00:00Z'), null);
assert.equal(signingDays('2027-02-04T15:00:00Z').period, 'regular');

const day = '2026-12-02T15:00:00.000Z';
const bio = "Class of 2027 | QB | 6'2 190 | Central HS (OH)";
const kid = (id, handle, name, extra = {}) => ({ id, handle, name, classYear: 2027, position: 'QB', aliases: [], firstSeen: day, ...extra });
const players = [
  kid('p_a', 'jordanqb7', 'Jordan Example'), kid('p_b', 'marcuswr', 'Marcus Reed', { position: 'WR' }),
  kid('p_c', 'owenrb', 'Owen Sample', { position: 'RB' }), kid('p_d', 'young28', 'Young Player', { classYear: 2028 }),
];
const commit = (playerId, schoolId, at = '2026-09-01T00:00:00.000Z', kind = 'commit') => ({ id: `${playerId}${schoolId}${kind}`, kind, playerId, schoolId, at, evidence: [] });
const cdb = newCommitDb([commit('p_a', 'georgia'), commit('p_b', 'alabama'), commit('p_d', 'alabama')]);
const db = openLedger(structuredClone(players), [{ playerId: 'p_c', schoolId: 'alabama', evidence: [] }]);
const profiles = newProfileCache(null);
rememberProfile(profiles, 'newsignee', { name: 'Nate Newsign', bio: 'Class of 2027 | TE | football' });
const ctx = {
  known: new Set(['someinsider']), affiliations: { accounts: {} },
  playerByHandle: (h) => db.players.find((p) => p.handle === h) || null,
  profile: (h) => (profiles.handles[h] ? profiles.handles[h] : undefined),
  commitOf: (id) => playerStatus(cdb, id).school,
  linked: (school) => db.players.filter((p) => [...db.offers, ...cdb.events].some((r) => r.playerId === p.id && r.schoolId === school && r.kind !== 'decommit')),
};
let n = 0;
const post = (author, text, extra = {}) => ({ id: `s${++n}`, author, authorName: '', createdAt: day, text, ...extra });
const said = (author, text, extra) => extractSigned(post(author, text, { authorBio: bio, authorName: 'Jordan Example', ...extra }), ctx);
const signedAt = (result, school, why) => {
  assert.equal(result.status, 'accepted', `${why}: ${result.reason}`);
  assert.deepEqual(result.records.map((r) => r.school_id), [school], why);
  return result.records;
};

signedAt(said('jordanqb7', 'I have officially signed my letter of intent to play football at the University of Georgia!'), 'georgia', 'letter');
signedAt(said('jordanqb7', 'SIGNED ✍️ #GoDawgs'), 'georgia', 'emoji and hashtag');
signedAt(said('jordanqb7', 'Officially signed! 🔒'), 'georgia', 'falls back to the recorded commitment');
signedAt(said('jordanqb7', '✍🏾 @GeorgiaFootball'), 'georgia', 'pen emoji tagged commit school');
signedAt(said('owenrb', 'Officially signed to @AlabamaFTBL #RollTide', { authorName: 'Owen Sample' }), 'alabama', 'handle');
signedAt(said('jordanqb7', 'Flip complete. I have signed with Ohio State University!'), 'ohio-state', 'signing day flip');
signedAt(said('freshkid', "I've signed with the University of Toledo!", { authorName: 'Fresh Kid' }), 'toledo', 'unknown recruit');

for (const [author, text, why] of [
  ['jordanqb7', 'So excited to sign with Georgia tomorrow!', 'future'],
  ['jordanqb7', 'I will be signing my letter of intent Wednesday at 2pm', 'plan'],
  ['jordanqb7', 'Congrats to my teammate who signed with Auburn today!', 'someone else'],
  ['jordanqb7', 'Blessed to say I signed my first NIL deal today', 'nil'],
  ['jordanqb7', 'I have signed with Tennessee State University!', 'not FBS'],
  ['jordanqb7', 'I have signed with Georgia Military College!', 'junior college'],
  ['jordanqb7', 'Officially signed as a preferred walk-on at @AlabamaFTBL', 'walk-on'],
  ['jordanqb7', 'Thank you @AlabamaFTBL for the offer', 'offer, not signing'],
  ['jordanqb7', 'Have you signed yet?', 'question'],
  ['young28', 'I have signed with the University of Alabama', 'wrong class'],
  ['someinsider', 'SIGNED ✍️ @AlabamaFTBL', 'reporter account'],
]) assert.notEqual(said(author, text, author === 'young28' ? { authorBio: 'Class of 2028 | QB', authorName: 'Young Player' } : {}).status, 'accepted', why);
assert.equal(extractSigned(post('jordanqb7', 'I have signed with Georgia', { createdAt: '2026-11-30T15:00:00Z', authorBio: bio }), ctx).reason, 'outside_signing_period');

const bama = (text, extra) => extractSigned(post('alabamaftbl', text, extra), ctx);
assert.equal(signedAt(bama('Welcome to the family, @marcuswr! ✍️ #NSD27'), 'alabama', 'official handle')[0].playerId, 'p_b');
assert.equal(signedAt(bama('𝗦𝗜𝗚𝗡𝗘𝗗 ✍️\n\nOwen Sample | RB'), 'alabama', 'official name with a recorded offer')[0].playerId, 'p_c');
assert.equal(signedAt(bama('Signed. Sealed. @newsignee'), 'alabama', 'signee never seen before')[0].player_name, 'Nate Newsign');
assert.equal(bama('It is official! Welcome @mystery_kid').status, 'pending');
assert.deepEqual(bama('Signed ✍️ @marcuswr and @owenrb, welcome! Also @young28').records.map((r) => r.playerId).sort(), ['p_b', 'p_c']);
for (const [text, why] of [
  ['Welcome Coach @marcuswr, our new coordinator', 'staff'],
  ['Congrats @marcuswr on signing with the Cowboys #NFL', 'pros'],
  ['Signed ✍️ @marcuswr out of the transfer portal', 'portal'],
  ['Signed up for our camp? @marcuswr will be there', 'camp'],
  ['Signing day is here! Follow along all day', 'no player'],
  ['Signed ✍️ @young28', 'wrong class'],
]) assert.notEqual(bama(text).status, 'accepted', why);
assert.notEqual(bama('Welcome to campus @marcuswr', { createdAt: '2026-12-20T15:00:00Z' }).status, 'accepted', 'a visit after signing days');
assert.equal(signCandidate(post('alabamaftbl', 'SIGNED ✍️ @marcuswr')), true);
assert.equal(signCandidate(post('anyone', 'Great practice today')), false);

const run = () => processSignings([
  post('alabamaftbl', 'SIGNED ✍️ @marcuswr', { id: 'x1' }),
  post('marcuswr', 'I have officially signed with @AlabamaFTBL!', { id: 'x2', authorName: 'Marcus Reed', authorBio: bio, createdAt: '2026-12-02T14:00:00.000Z' }),
], { cdb, db, affiliations: { accounts: {} }, known: new Set(), profiles, observedAt: day });
const first = run();
assert.equal(first.stats.events, 1);
const event = cdb.events.find((e) => e.kind === 'signed');
assert.equal(event.evidence.length, 2);
assert.equal(event.at, '2026-12-02T14:00:00.000Z');
assert.equal(run().stats.events, 0);
assert.equal(playerStatus(cdb, 'p_b').state, 'signed');
assert.ok(buildCommitView(cdb, db).events.every((e) => e.kind !== 'signed'));

const e = (kind, school, at, player = 'p') => ({ kind, school, at: Date.parse(at), player });
assert.equal(statusOf([]).state, 'open');
assert.equal(statusOf([e('commit', 'a', '2026-09-01')]).state, 'committed');
assert.equal(statusOf([e('commit', 'a', '2026-09-01'), e('decommit', 'a', '2026-10-01')]).state, 'open');
assert.equal(statusOf([e('commit', 'a', '2026-09-01'), e('commit', 'b', '2026-10-01'), e('decommit', 'a', '2026-10-01')]).school, 'b');
assert.equal(statusOf([e('commit', 'a', '2026-09-01'), e('decommit', 'b', '2026-10-01')]).school, 'a');
assert.equal(statusOf([e('signed', 'b', '2026-12-02'), e('decommit', 'a', '2026-12-03'), e('commit', 'a', '2026-12-04')]).school, 'b');
assert.equal(statusOf([e('signed', 'b', '2026-12-02'), e('decommit', 'b', '2027-01-20')]).state, 'open');
assert.deepEqual(lostCommits([e('commit', 'a', '2026-09-01'), e('signed', 'b', '2026-12-02')]).map((l) => [l.school, l.how]), [['a', 'signed elsewhere']]);
assert.deepEqual(lostCommits([e('commit', 'a', '2026-09-01'), e('commit', 'b', '2026-10-01'), e('decommit', 'a', '2026-10-01')]).map((l) => l.school), ['a']);

assert.ok(signingQueries().every((q) => q.length <= QUERY_LIMIT + 120));
assert.equal(signingAllowance({ days: null, nowMs: Date.now(), dailyUsd: 0.25, remainingUsd: 3 }), 0);
const allow = signingAllowance({ days: signingDays(day), nowMs: Date.parse(day), dailyUsd: 0.25, remainingUsd: 3 });
assert.ok(allow > 0 && allow <= 0.25);
assert.equal(signingAllowance({ days: signingDays(day), nowMs: Date.parse(day), dailyUsd: 0.25, remainingUsd: 0 }), 0);
const targets = timelineTargets({ offers: [], players: [], known: new Set(), nowMs: Date.parse(day), signing: { programs: ['AlabamaFTBL'], players: ['jordanqb7'] } });
assert.deepEqual(targets.slice(0, 2), ['alabamaftbl', 'jordanqb7']);

const searched = [];
const fake = async (url, options) => {
  const address = String(url);
  if (address.endsWith('/users/me/limits')) return Response.json({ data: { current: { monthlyUsageUsd: 0.8 }, monthlyUsageCycle: { endAt: '2026-12-26T23:59:59Z' }, limits: { maxMonthlyUsageUsd: 5 } } });
  if (address.includes('/runs?')) { searched.push(JSON.parse(options.body).searchQueries); return Response.json({ data: { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' } }); }
  return Response.json([]);
};
const during = await collectApify({ token: 't', nowMs: Date.parse(day), fetchImpl: fake });
assert.match(searched[0][0], /from:/);
assert.match(searched[0][0], new RegExp(`since_time:${earlyStart(2027) / 1000}`));
assert.ok(during.state.tiers.signing.through);
searched.length = 0;
await collectApify({ token: 't', nowMs: Date.parse('2026-11-20T15:00:00Z'), fetchImpl: fake });
assert.ok(searched.flat().every((q) => !q.includes('from:AlabamaFTBL (')) && searched.flat().every((q) => !/signee/.test(q)));

const root = path.resolve(import.meta.dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'signing-'));
for (const dir of ['src', 'config']) fs.cpSync(path.join(root, dir), path.join(sandbox, dir), { recursive: true });
fs.mkdirSync(path.join(sandbox, 'site'));
fs.copyFileSync(path.join(root, 'site', 'logic.js'), path.join(sandbox, 'site', 'logic.js'));
fs.writeFileSync(path.join(sandbox, 'package.json'), '{"type":"module"}');
fs.mkdirSync(path.join(sandbox, 'data'));
const write = (name, value) => fs.writeFileSync(path.join(sandbox, 'data', name), JSON.stringify(value));
const read = (name) => JSON.parse(fs.readFileSync(path.join(sandbox, 'data', name), 'utf8'));
const realNow = Date.now;
const shift = Date.parse('2026-12-02T18:00:00Z') - realNow();
Date.now = () => realNow() + shift;
write('players.json', [kid('p_b', 'marcuswr', 'Marcus Reed', { position: 'WR' }), kid('p_a', 'jordanqb7', 'Jordan Example')]);
write('offers.json', []);
write('commits.json', [{ ...commit('p_b', 'alabama'), playerName: 'Marcus Reed', schoolName: 'Alabama', evidence: [{ postId: '1', author: 'marcuswr', postedAt: '2026-09-01T00:00:00.000Z', text: 'committed' }] }]);
const x = (id, handle, name, text, description = '') => ({ id, created_at: '2026-12-02T16:00:00Z', text, author: { username: handle, name, description } });
let served = false;
globalThis.fetch = async (url) => {
  const address = String(url);
  if (address.endsWith('/users/me/limits')) return Response.json({ data: { current: { monthlyUsageUsd: 0.1 }, monthlyUsageCycle: { endAt: '2026-12-26T23:59:59Z' }, limits: { maxMonthlyUsageUsd: 5 } } });
  if (address.includes('/runs?')) return Response.json({ data: { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' } });
  if (address.includes('/datasets/')) {
    if (served) return Response.json([]);
    served = true;
    return Response.json([
      x('2127900000000000001', 'AlabamaFTBL', 'Alabama Football', 'SIGNED ✍️ Welcome to the family @MarcusWR'),
      x('2127900000000000002', 'jordanqb7', 'Jordan Example', 'I have officially signed with @GeorgiaFootball!', bio),
    ]);
  }
  return new Response('', { status: 503 });
};
process.env.APIFY_TOKEN = 'fixture';
process.env.OFFERWIRE_TRACKERS = '0';
process.env.OFFERWIRE_TIMELINES = '0';
const { main } = await import(pathToFileURL(path.join(sandbox, 'src', 'pipeline.js')).href);
const quiet = console.log;
console.log = () => {};
try { await main([]); } finally { console.log = quiet; Date.now = realNow; }
const signed = read('commits.json').filter((row) => row.kind === 'signed').map((row) => `${row.playerName}:${row.schoolId}`).sort();
assert.deepEqual(signed, ['Jordan Example:georgia', 'Marcus Reed:alabama']);
assert.ok(read('site/commits.json').events.every((row) => row.kind !== 'signed'));
assert.ok(fs.readdirSync(path.join(sandbox, 'data', 'raw')).some((f) => f.startsWith('signed-')));
fs.rmSync(sandbox, { recursive: true, force: true });
console.log('signing assertions passed');
process.exit(0);
