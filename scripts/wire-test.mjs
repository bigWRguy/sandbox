import assert from 'node:assert/strict';
import { findCommitName } from '../src/extract/rules.js';
import { extractCommit, newCommitDb } from '../src/commits.js';
import { commitSignals } from '../src/extract/commits.js';
import { openLedger } from '../src/ledger.js';
import { wireQueries, QUERY_LIMIT, withWindow } from '../src/collect/apify-queries.js';
import { wireAllowance, collectApify } from '../src/collect/apify.js';
import { timelineTargets, fetchTimelines, priorityReporters } from '../src/collect/timelines.js';

for (const text of [
  'BREAKING: Four-Star WR Dylan Medlock has Flipped his Commitment from UTSA to Baylor, he tells me for @Rivals',
  'BREAKING: Four-Star WR Dylan Medlock has flipped his commitment to Baylor',
  'Four-Star WR Dylan Medlock Has Just Committed to Baylor',
  'BREAKING: Four-Star WR Dylan Medlock has Verbally Committed to Baylor, he tells me',
  'BREAKING: Class of 2027 RB Dylan Medlock has Decommitted from UTSA',
]) assert.equal(findCommitName(text), 'Dylan Medlock', text);

for (const [text, name] of [
  [`'27 WR Trysten Shaw (@ShawTrysten) out of Mansfield Timberview flips his commitment to North Texas.`, 'Trysten Shaw'],
  [`Trysten Shaw (@ShawTrysten) out of Mansfield Timberview commits to North Texas.`, 'Trysten Shaw'],
  [`Trysten Shaw from Mansfield Timberview committed to North Texas.`, 'Trysten Shaw'],
  [`Four-Star Trysten Shaw from Mansfield Timberview commits to North Texas.`, 'Trysten Shaw'],
  [`Four-Star Trysten Shaw has committed to North Texas.`, 'Trysten Shaw'],
  [`Missouri State lands a verbal commitment from St. Louis (MO) Lindbergh 2027 big-time 6'3" 260 DE prospect Jameson Honey:@JamesonHoney_52 @MoStateFootball`, 'Jameson Honey'],
  [`2027 3⭐ QB RJ Day (OH) and son of Ohio State head coach Ryan Day committed to Northwestern over Purdue, Virginia Tech and USF.`, 'RJ Day'],
]) assert.equal(findCommitName(text), name, text);

for (const text of [
  'out of Mansfield Timberview flips his commitment to North Texas.',
  'head coach Ryan Day committed to Ohio State.',
]) assert.equal(findCommitName(text), null, text);
assert.equal(findCommitName('WKU Football gets a commitment from Kevin Davis, a 6-1 205lb linebacker from Alabaster, AL.'), 'Kevin Davis');

const trysten = extractCommit({ id: 'm1', author: 'tfloss32', authorHandle: 'TFloss32', authorName: 'Todd Glawson',
  createdAt: '2026-12-03T02:46:20.000Z', mentions: ['shawtrysten', 'jcolemanfb', 'tviewwolves'],
  mentioned: [{ handle: 'shawtrysten', name: 'ROUTE RUNNER' }, { handle: 'jcolemanfb', name: 'Coach Coleman' }, { handle: 'tviewwolves', name: 'Timberview "The Pack" Wolves' }],
  text: `'27 WR Trysten Shaw (@ShawTrysten) out of Mansfield Timberview flips his commitment to North Texas. #GMG\n\n@JColemanFB | @TViewWolves` },
{ db: openLedger([{ id: 'p_trysten', name: 'Trysten Shaw', classYear: 2027, position: 'WR', handle: 'shawtrysten', aliases: ['Trysten Shaw'] }], []),
  cdb: newCommitDb([]), affiliations: { accounts: {} }, known: new Set(['shawtrysten']) });
assert.equal(trysten.status, 'accepted');
assert.equal(trysten.records[0].player_name, 'Trysten Shaw');
assert.equal(trysten.records[0].player_handle, 'shawtrysten');
assert.equal(trysten.records[0].school_id, 'north-texas');

const players = [{ id: 'p_m', name: 'Dylan Medlock', classYear: 2027, position: 'WR', handle: 'medlock_dylan09', aliases: [] }];
const ctx = { db: openLedger(players, []), cdb: newCommitDb([]), affiliations: { accounts: {} }, known: new Set(['hayesfawcett3']) };
const flip = extractCommit({ id: '1', author: 'hayesfawcett3', authorName: 'Hayes Fawcett', createdAt: '2026-12-01T18:54:03Z', mentions: ['rivals'],
  text: 'BREAKING: Four-Star WR Dylan Medlock has Flipped his Commitment from UTSA to Baylor, he tells me for @Rivals\n\nThe 6’0 175 WR had been Committed to the Roadrunners since June' }, ctx);
assert.equal(flip.status, 'accepted');
assert.deepEqual(flip.records.map((r) => [r.kind, r.school_id]), [['commit', 'baylor'], ['decommit', 'utsa']]);

const queries = wireQueries(['Hayesfawcett3', 'ChadSimmons_', 'SWiltfong_', 'adamgorney', 'RivalsFriedman', 'GregSmithRivals', 'BrianDohn247', 'SamSpiegs', 'On3Recruits', 'On3sports', '247Sports', 'Rivals', 'bad handle!']);
assert.ok(queries.length >= 1 && queries.every((q) => /from:/.test(q) && /flipped/.test(q) && q.length <= QUERY_LIMIT));
assert.ok(queries.every((q) => withWindow(q, 1796209200000, 1796230800000).length <= 512));
assert.ok(!queries.join(' ').includes('bad handle'));
assert.deepEqual(wireQueries([]), []);
const noon = Date.parse('2026-12-01T17:00:00Z');
assert.ok(wireAllowance({ nowMs: noon, dailyUsd: 0.06, remainingUsd: 3 }) > 0);
assert.equal(wireAllowance({ nowMs: noon, dailyUsd: 0.06, remainingUsd: 3, spent: 0.06 }), 0);
assert.ok(wireAllowance({ nowMs: noon, dailyUsd: 0.06, remainingUsd: 3 }) <= 0.3);

const searched = [];
const fake = async (url, options) => {
  const address = String(url);
  if (address.endsWith('/users/me/limits')) return Response.json({ data: { current: { monthlyUsageUsd: 0.8 }, monthlyUsageCycle: { endAt: '2026-12-26T23:59:59Z' }, limits: { maxMonthlyUsageUsd: 5 } } });
  if (address.includes('/runs?')) { searched.push(JSON.parse(options.body).searchQueries); return Response.json({ data: { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' } }); }
  return Response.json([]);
};
const ran = await collectApify({ token: 't', nowMs: noon, fetchImpl: fake, wire: ['Hayesfawcett3', 'ChadSimmons_'] });
assert.match(searched[0][0], /from:Hayesfawcett3/);
assert.ok(ran.state.tiers.wire.through);
assert.ok(ran.state.tierSpend.wire >= 0);
searched.length = 0;
await collectApify({ token: 't', nowMs: noon, fetchImpl: fake, wire: [] });
assert.ok(searched.flat().every((q) => !q.includes('from:Hayesfawcett3')));

const rows = [];
for (let i = 0; i < 6; i++) rows.push({ playerId: 'p' + i, offeredAt: '2026-11-25T00:00:00Z', evidence: [{ author: 'newsguy' }, { author: 'p' + i + 'self' }] });
const named = priorityReporters(rows, [], { configured: ['Hayesfawcett3', 'UTSAFTBL'], program: new Set(['utsaftbl']), nowMs: Date.parse('2026-12-01T00:00:00Z') });
assert.deepEqual(named.slice(0, 2), ['hayesfawcett3', 'newsguy']);
assert.ok(!named.includes('utsaftbl'));

const targets = timelineTargets({ offers: [], players: [], known: new Set(['other']), polled: { hayesfawcett3: new Date(noon - 10 * 60e3).toISOString(), chadsimmons_: new Date(noon - 30 * 60e3).toISOString() }, nowMs: noon, priority: ['Hayesfawcett3', 'ChadSimmons_'] });
assert.deepEqual(targets, ['chadsimmons_', 'other']);

let calls = 0;
const patient = async (url) => {
  const handle = String(url).match(/profile\/([^/]+)\//)[1];
  if (handle === 'hayesfawcett3' && ++calls < 6) return new Response('{"code":404,"results":[]}', { status: 404 });
  if (handle === 'hayesfawcett3') return Response.json({ results: [{ id: '2127838655284650042', created_timestamp: 1796151243, text: 'BREAKING: flip', author: { screen_name: 'Hayesfawcett3', name: 'Hayes' } }] });
  return new Response('{"code":404,"results":[]}', { status: 404 });
};
const got = await fetchTimelines(['hayesfawcett3', 'someone_else'], { pauseMs: 1, concurrency: 1, priority: new Set(['hayesfawcett3']), fetchImpl: patient });
assert.deepEqual(got.answered, ['hayesfawcett3']);
assert.equal(got.posts.length, 1);
let blocked = 0;
const dead = async () => { blocked++; return new Response('{"code":404,"results":[]}', { status: 404 }); };
const none = await fetchTimelines(Array.from({ length: 30 }, (_, i) => 'acct' + i), { pauseMs: 1, concurrency: 1, attempts: 2, fetchImpl: dead });
assert.equal(none.answered.length, 0);
assert.ok(blocked < 30 * 2, 'ordinary accounts still give up early when the service is down');

assert.equal(commitSignals('I\u2019m excited to announce that I have committed to The United States Military Academy!!!', 'player').length, 1);
assert.equal(commitSignals('Proud to say that I am still committed to Toledo', 'player').length, 0);
assert.equal(commitSignals('Reports that I have committed to Toledo are not true until Friday', 'reporter').length, 0);
console.log('wire assertions passed');
process.exit(0);
