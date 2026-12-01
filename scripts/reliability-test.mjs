import assert from 'node:assert/strict';
import { resolveOfferTarget } from '../src/resolve/attribution.js';
import { liveWindowQuery, advanceLiveWindow } from '../src/collect/search.js';
import { fetchPublicRecruiting, parse247Commitments, parseCommitOdds, parseProfileRecruiting, parsePublicRecruiting } from '../src/collect/public-recruiting.js';
import { budgetPlan, tierWindow, collectApify } from '../src/collect/apify.js';
import { tierQueries, withWindow } from '../src/collect/apify-queries.js';
import { xLaneState, xLaneAfter } from '../src/collect/x-lane.js';
import { timelineTargets, fetchTimelines } from '../src/collect/timelines.js';
import { normalizeApifyPosts } from '../src/collect/apify-posts.js';
import { commitSignals } from '../src/extract/commits.js';
import { ensurePlayer } from '../src/resolve/ledger.js';
import { indexPlayers } from '../src/resolve/players.js';
const p = (text, mentioned = []) => ({ text, mentioned });
assert.deepEqual(commitSignals("@RecruitingNews Hasn't Jordan Example committed to Missouri for 2027?", 'reporter'), []);
assert.equal(commitSignals('Jordan Example has committed to Missouri. Who is next?', 'reporter').length, 1);

const jan = new Date('2027-01-02T16:00:00Z');
const publicOfferHtml = `<div class="day"><b>Thursday, Dec 31</b></div>
<div class="lb og" data-e="offer" data-lv="fbs" data-p="Texas A&amp;M">
  <a href="/college-recruiting/texas-am">Texas A&amp;M</a> offered <b class="on">2</b>
  <span class="oi" data-st="TX" data-pos="QB" data-cls="2028"><a class="nm" href="/college/recruits/jordan-example-2028">Jordan Example QB</a> <i>2028</i><span class="sk">3 stars</span></span>
  <span class="oi" data-st="" data-pos="LB" data-cls="2026"><span class="nm">Owen Example</span> <i>2026</i></span>
</div>`;
const publicOffers = parsePublicRecruiting(publicOfferHtml, jan);
assert.deepEqual(publicOffers.incompleteGroups, []);
assert.equal(publicOffers.records.length, 1);
assert.equal(publicOffers.records[0].post.createdAt, '2026-12-31T00:00:00.000Z');
assert.equal(publicOffers.records[0].record.player_name, 'Jordan Example');
assert.equal(publicOffers.records[0].record.school_id, 'texas-am');
assert.equal(publicOffers.records[0].post.datePrecision, 'day');
const oddsTable = `<table class='cohub cod'>
<tr data-s='football'><td>Jan 1, 2027</td><td><a href='/players/jordan-example-2028/'>Jordan Example</a></td><td>2028</td><td>QB</td><td>Committed</td><td><a href='/schools/texas-am/'>Texas A&amp;M</a></td></tr>
<tr data-s='basketball'><td>Jan 2, 2027</td><td>Other Player</td><td>2028</td><td>PG</td><td>Committed</td><td>Texas A&amp;M</td></tr>
</table>`;
assert.equal(parseCommitOdds(oddsTable, jan).records.length, 1);
assert.equal(parseCommitOdds(oddsTable, jan).records[0].record.kind, 'commit');
assert.throws(() => parsePublicRecruiting('<h1>Service unavailable</h1>', jan), /no dated event rows/);
const publicOnly = await fetchPublicRecruiting(jan, async (url) => url.includes('sticktothemodel.com')
  ? new Response(publicOfferHtml) : new Response('', { status: 503 }));
assert.equal(publicOnly.records.length, 1);
assert.equal(publicOnly.health['https://commitodds.com/offers/'].error, 'HTTP 503');
await assert.rejects(fetchPublicRecruiting(jan, async () => new Response('', { status: 503 })), /No recent FBS records/);

const profile = parseProfileRecruiting(JSON.stringify({ CLASS_2028: [{
  id: 'TEST', name: 'Jordan Example', pos: 'QB', socialTag: '@JordanExample',
  offerDates: { 'Miami (OH)': '12.31.26', 'Miami (FL)': '1.1.27', Yale: '1.1.27', Texas: '1.4.27' },
  commitment: 'Miami (FL)', commitDate: '1.1.27',
  decommitLog: [{ school: 'Texas A&M', decommitDate: '2027-01-02' }],
}] }), jan);
assert.deepEqual(profile.records.map(({ record }) => [record.kind, record.school_id]), [
  ['offer', 'miami-oh'], ['offer', 'miami'], ['commit', 'miami'], ['decommit', 'texas-am'],
]);
assert.deepEqual(profile.unknownSchools, ['Yale']);
assert.equal(profile.records[0].post.url, 'https://profilefb.com/#recruit/TEST');
assert.equal(profile.records[0].record.published_handle, 'jordanexample');
const twins = ['alternate', 'jordanexample'].map(handle => ({
  id: handle, handle, name: 'Jordan Example', classYear: 2028, position: 'QB',
}));
const identityDb = { players: twins, _index: indexPlayers(twins), review: [], _new: [] };
const { post: duplicateNamePost, record: duplicateNameRecord } = profile.records[0];
assert.equal(ensurePlayer(identityDb, duplicateNameRecord, duplicateNamePost, jan)?.id, 'jordanexample');
assert.equal(ensurePlayer(identityDb, { ...duplicateNameRecord, published_handle: 'unknown' }, duplicateNamePost, jan), null);
assert.ok(twins.every(player => !player.published_handle));
const cbsHtml = `<ul data-js="recruit-list"><li class="ri-page__list-item">
<a class="ri-page__name-link" href="//247sports.com/Player/jordan-example-987/">Jordan Example</a>
<span class="meta"> Decommitted: <b>1/1/2027</b> </span>
<div class="status"><div class="decommit-status"><img alt="Texas A&amp;M"></div></div>
<div class="position">QB</div></li></ul>`;
const cbsEvents = parse247Commitments(cbsHtml, jan, 2028, 'decommit').records;
assert.equal(cbsEvents.length, 1);
assert.equal(cbsEvents[0].record.school_id, 'texas-am');

const noon = Date.parse('2027-01-02T12:00:00Z');
const plan = budgetPlan({ usedUsd: 0.7, capUsd: 4.5, cycleEnd: '2027-01-27T23:59:59Z', nowMs: noon });
assert.equal(plan.daysLeft, 26);
assert.ok(plan.allowanceUsd > 0 && plan.allowanceUsd <= plan.dailyUsd);
assert.equal(budgetPlan({ usedUsd: 4.6, capUsd: 4.5, cycleEnd: '2027-01-27T23:59:59Z', nowMs: noon }).allowanceUsd, 0);
assert.ok(budgetPlan({ usedUsd: 0.7, capUsd: 4.5, cycleEnd: '2027-01-27T23:59:59Z', nowMs: noon, spentToday: 1 }).allowanceUsd === 0);

const firstWindow = tierWindow({}, noon, 'offers', 0.1, 30);
assert.equal(firstWindow.to, noon - 4 * 60e3);
assert.equal(firstWindow.to - firstWindow.from, 2 * 3600e3);
const poor = tierWindow({ through: '2027-01-02T00:00:00Z', rate: 100 }, noon, 'offers', 0.015, 30);
assert.ok(poor.to - poor.from <= 3600e3 && poor.from === Date.parse('2027-01-02T00:00:00Z'), 'a small allowance shortens the window from its oldest end');
assert.equal(tierWindow({ through: '2027-01-02T00:00:00Z', rate: 100 }, noon, 'offers', 0.0001, 30).skip, 'budget');
assert.equal(tierWindow({ through: '2027-01-02T11:50:00Z' }, noon, 'offers', 0.1, 30).skip, 'not_due');
assert.equal(tierWindow({ through: '2026-12-01T00:00:00Z' }, noon, 'offers', 0.5, 30).expired, noon - 4 * 60e3 - 48 * 3600e3);

const queries = tierQueries();
for (const list of Object.values(queries)) assert.ok(list.every((query) => withWindow(query, noon - 3600e3, noon).length <= 512));
assert.ok(queries.offers.some((query) => query.includes('"Ohio State offered"')));
assert.ok(queries.offers.some((query) => query.includes('@OhioStateFB')));
assert.ok(queries.offers.every((query) => query.includes('-filter:replies')));

const fakePosts = [
  { id: '1234567890123456789', created_at: '2027-01-02T10:30:00Z', author: { username: 'Jordan_Example' }, text: 'THE OHIO STATE OFFERED @Coach' },
  { id: '2234567890123456789', created_at: '2027-01-02T10:31:00Z', author: { username: 'reporter' }, text: 'Big news',
    quoted_tweet: { id: '3234567890123456789', created_at: '2027-01-02T09:00:00Z', author: { username: 'kid_two' }, text: 'Blessed to receive an offer from @AuburnFootball' } },
];
const normalized = normalizeApifyPosts(fakePosts);
assert.deepEqual(normalized.map((post) => post.author), ['jordan_example', 'reporter', 'kid_two']);
assert.equal(normalized[0].authorHandle, 'Jordan_Example');
const duplicateWithBio = { ...fakePosts[0], author: { username: 'Jordan_Example', description: 'Class of 2028 QB' } };
const duplicateWithLongText = { ...fakePosts[0], text: fakePosts[0].text + ' Thanks @ExampleCoach' };
const [mergedPost] = normalizeApifyPosts([duplicateWithBio, duplicateWithLongText]);
assert.equal(mergedPost.authorBio, 'Class of 2028 QB');
assert.deepEqual(mergedPost.mentions, ['coach', 'examplecoach']);

const calls = [];
const fakeApify = (used, rows, message = 'Done') => async (url, options) => {
  if (url.endsWith('/users/me/limits')) return Response.json({ data: { current: { monthlyUsageUsd: used }, monthlyUsageCycle: { endAt: '2027-01-27T23:59:59Z' }, limits: { maxMonthlyUsageUsd: 5 } } });
  if (url.includes('/runs?')) {
    calls.push({ cap: +new URL(url).searchParams.get('maxTotalChargeUsd'), input: JSON.parse(options.body) });
    return Response.json({ data: { id: 'run', status: 'SUCCEEDED', statusMessage: message, defaultDatasetId: 'set' } });
  }
  return Response.json(rows);
};
const run = await collectApify({ token: 'fixture', state: {}, nowMs: noon, capUsd: 4.5, fetchImpl: fakeApify(0.5, fakePosts) });
assert.equal(calls.length, 3);
assert.equal(run.posts.length, 3);
assert.ok(calls.every((call) => call.cap > 0 && call.cap <= 0.16));
assert.equal(run.state.tiers.offers.through, new Date(noon - 4 * 60e3).toISOString());
assert.equal(run.state.spentToday, +(6 * 0.00015).toFixed(5));
calls.length = 0;
const broke = await collectApify({ token: 'fixture', state: {}, nowMs: noon, capUsd: 4.5, fetchImpl: fakeApify(4.5, []) });
assert.equal(calls.length, 0, 'nothing is bought once the cycle cap is reached');
assert.equal(broke.state.tiers.offers.skipped, 'budget');
const cut = await collectApify({ token: 'fixture', state: {}, nowMs: noon, capUsd: 4.5, fetchImpl: fakeApify(0.5, fakePosts, 'Reached the maximum cost you set') });
assert.equal(cut.state.tiers.offers.truncated, true);
assert.equal(cut.state.tiers.offers.through, new Date(noon - 4 * 60e3 - 2 * 3600e3).toISOString(), 'a truncated window is kept for a repeat');

let attempt = 0;
const asked = [];
const flaky = async (url, options) => {
  if (url.includes('/runs?')) {
    const input = JSON.parse(options.body).searchQueries;
    asked.push(input.length);
    const failed = attempt++ === 0 ? `Done: 0 items from ${input.length - 1} of ${input.length} input(s). Skipped: ${input[2]} (200 Response was not valid JSON)` : 'Done';
    return Response.json({ data: { id: 'run', status: 'SUCCEEDED', statusMessage: failed, defaultDatasetId: 'set' } });
  }
  return fakeApify(0.5, [])(url, options);
};
const healed = await collectApify({ token: 'fixture', state: {}, nowMs: noon, capUsd: 4.5, fetchImpl: flaky });
assert.equal(asked[1], 1, 'only the failed search is run again');
assert.equal(healed.state.tiers.offers.skippedQueries, 0);
assert.equal(healed.state.tiers.offers.through, new Date(noon - 4 * 60e3).toISOString());

const lane = xLaneState(null, [{ id: 's:abc' }], noon);
assert.equal(lane.eligible, true);
const refused = xLaneAfter(null, lane, { ok: false, errors: ['alabama: SearchTimeline HTTP 404 (slice left pending)'] }, noon);
assert.equal(xLaneState(refused, [{ id: 's:abc' }], noon + 3600e3).eligible, false);
assert.equal(xLaneState(refused, [{ id: 's:new' }], noon + 3600e3).eligible, true, 'a new session is tried at once');
assert.equal(xLaneState(refused, [{ id: 's:abc' }], noon + 8 * 24 * 3600e3).eligible, true);

for (const text of [
  'Brayden Atwood received an offer from SEMO Redhawks. Go Miami RedHawks!',
  'Blessed to receive an offer from Community Christian College. Go Cyclones!',
  'Offer from Calhoun softball Warhawks',
  'Offer from Wisconsin River Falls', 'Offer from Wisconsin Lutheran College',
  'Offer from Eastern New Mexico', 'Offer from Chattanooga',
]) assert.equal(resolveOfferTarget(p(text)).status, 'rejected', text);
assert.equal(resolveOfferTarget(p('Blessed to receive an offer from @RFootball', [{handle:'RFootball', name:'Rutgers Football'}])).schoolId, 'rutgers');
assert.equal(resolveOfferTarget(p('Blessed to receive an offer from @CanesFootball', [{handle:'CanesFootball', name:'Miami Hurricanes Football'}])).schoolId, 'miami');
const cache={accounts:{coachx:{handle:'coachx', affiliationType:'coach', fbsSchoolId:'virginia', expiresAt:'2099-01-01T00:00:00Z'}}};
assert.equal(resolveOfferTarget(p('After a great talk, I received an offer from @CoachX', [{handle:'coachx',name:'Coach X'}]),cache).schoolId,'virginia');
assert.equal(resolveOfferTarget(p('Blessed to receive an offer from @Unknown', [{handle:'unknown',name:'Unknown'}])).status,'pending');
for (const text of [
  'After a great conversation I am blessed to receive my 5th offer from CCC Florida!! @Apes_Tampa',
  'I am grateful to announce another offer from the Valley Huskers! Thank you Coach',
  'Extremely blessed to receive an offer from Texas A&M Texarkana! @TAMUT_football',
  'Blessed to receive an offer from CSU Pueblo @CoachX',
  'Blessed to receive my 2nd official offer from South Carolina Gladiators!!',
  'Blessed to receive an offer from UNC Pembroke!',
  'Blessed to receive an offer from Missouri S&T to continue my career',
]) assert.equal(resolveOfferTarget(p(text)).status, 'rejected', text);
for (const [text, id] of [
  ['Blessed to receive an offer from Miami Ohio University #AGTG', 'miami-oh'],
  ['Blessed to receive an offer from Florida \nAtlantic University #WIP', 'florida-atlantic'],
  ['Blessed to receive an offer from Auburn University #AGTG', 'auburn'],
  ['Blessed to receive an offer from Virginia Tech 🖤 #AGTG https://t.co/abc', 'virginia-tech'],
  ['Blessed to receive an offer from San Diego State University thank you @AztecFB!!', 'san-diego-state'],
  ['Blessed to receive an offer from Texas A&M! #AGTG', 'texas-am'],
]) assert.equal(resolveOfferTarget(p(text)).schoolId, id, text);
const mark={at:'2026-08-31T00:00:00.000Z'}; const w=liveWindowQuery({query:'offer'},mark,Date.parse('2026-08-31T02:00:00Z'),0);
assert.match(w.query,/since_time:.*until_time:/); assert.equal(advanceLiveWindow(mark,w.window,[{createdAt:'2026-08-31T01:00:00Z'}],true),false); assert.ok(mark.window);
const q2=liveWindowQuery({query:'offer'},mark,Date.parse('2026-08-31T03:00:00Z'),0); assert.equal(q2.window.upper,w.window.upper); assert.ok(new Date(q2.window.until_time)<new Date(w.window.until_time));
assert.equal(advanceLiveWindow(mark,q2.window,[],false),true); assert.equal(mark.at,w.window.upper); console.log('reliability assertions passed');

const now = Date.parse('2027-01-02T12:00:00Z');
const people = [{ id: 'a', handle: 'recruit_a' }, { id: 'b', handle: 'recruit_b' }, { id: 'c', handle: 'recruit_c' }];
const ledger = people.map((player, i) => ({ playerId: player.id, offeredAt: `2026-12-2${i}T00:00:00Z`, evidence: [{ author: player.handle }] }));
const targets = timelineTargets({ offers: ledger, players: people, known: new Set(['reporter_x']), polled: { recruit_c: '2027-01-02T11:00:00Z' }, nowMs: now });
assert.deepEqual(targets, ['reporter_x', 'recruit_b', 'recruit_a']);
let attempts = 0;
const timeline = await fetchTimelines(['recruit_a'], { pauseMs: 1, fetchImpl: async () => {
  if (!attempts++) return Response.json({ code: 404, results: [] });
  return Response.json({ results: [{ id: '123', text: 'Blessed to receive an offer from @AuburnFootball', created_timestamp: now / 1000 - 60,
    author: { screen_name: 'Recruit_A', name: 'Recruit A', description: "C/O 2028 | WR" },
    quote: { id: '122', text: 'older post', created_timestamp: now / 1000 - 600, author: { screen_name: 'coach', name: 'Coach' } } }] });
} });
assert.equal(timeline.stats.answered, 1);
assert.deepEqual(timeline.posts.map((post) => [post.id, post.author]), [['123', 'recruit_a'], ['122', 'coach']]);
assert.equal(timeline.posts[0].authorBio, 'C/O 2028 | WR');
console.log('timeline assertions passed');
