import assert from 'node:assert/strict';
import { offerList, recapList } from '../src/extract/offer-list.js';
import { statedCounts, noteStated } from '../src/stated.js';
import { settledDate, markUndated, writtenRepost, recapMention, FEED } from '../src/dates.js';
import { lateMovers, bestLevel, trendScores } from '../site/logic.js';
import { buildBoard, eliteList } from '../src/board.js';
import { fetchHistory } from '../src/collect/history.js';
import { applyHistory, historyQueue, nextProgress, bioEvidence } from '../src/histories.js';
import { openLedger, upsert, mergeDuplicates } from '../src/ledger.js';
import { ingestOffers } from '../src/ingest.js';
import { newCommitDb, applyStanding, extractCommit, upsertCommit, commitCandidate, tidyEvents, applyOthers } from '../src/commits.js';
import { findReportedName } from '../src/extract/rules.js';
import { reportedPlayer } from '../src/extract/offers.js';
import { commitSignals } from '../src/extract/commits.js';
import { parseProfileRecruiting } from '../src/collect/public-recruiting.js';
import { newProfileCache } from '../src/resolve/profiles.js';
import { loadStaff } from '../src/resolve/staff.js';
import { loadBios } from '../src/resolve/coachbio.js';
import { byId } from '../src/resolve/schools.js';
import { repairName } from '../src/resolve/names.js';
import { fillHandles } from '../src/resolve/positions.js';
import { mergeInto, fuzzyKey } from '../src/resolve/players.js';
import { resolveOfferTarget } from '../src/resolve/attribution.js';

assert.deepEqual(offerList('Blessed to have offers from Toledo, Akron and Bowling Green!'), ['toledo', 'akron', 'bowling-green']);
assert.deepEqual(offerList('He currently holds offers from many top schools, including Florida, Indiana, and Auburn'), []);
assert.deepEqual(offerList('Douglas TE Xavien Littleton is rising. Offers from Florida, FSU, UGA'), []);
assert.deepEqual(offerList('My dog @jamarii_10 now has offers from SMU, Oregon, and Texas State'), []);
assert.deepEqual(offerList('Ohio defenders already drawing interest. Offers: Miami (OH), Toledo'), []);
assert.deepEqual(offerList('Offers: Houston, Tulane', { classYear: 2029 }), []);
assert.deepEqual(offerList('2029 ATH first 4 games. Offers: Houston, Tulane', { classYear: 2029 }), ['houston', 'tulane']);
assert.deepEqual(offerList('Blessed to receive an offer from Texas\nA&amp;M!!! #GigEm'), []);
assert.deepEqual(offerList('Current offers:\nAlabama\nGeorgia\nTennessee State\nOhio State\n\nThank you God for blessing me'), ['alabama', 'georgia', 'ohio-state']);
assert.deepEqual(offerList('My offers: Kent State | Ohio | Houston Christian | Southern Utah | Liberty'), ['kent-state', 'ohio', 'liberty']);
assert.deepEqual(offerList('My offers: Alabama, Georgia\nInterest: Texas, LSU'), ['alabama', 'georgia']);
assert.deepEqual(offerList('My offers - @AlabamaFTBL @GeorgiaFootball'), ['alabama', 'georgia']);
assert.deepEqual(offerList('My offers: USC, OSU, Miami (OH), Western Michigan'), ['miami-oh', 'western-michigan']);
assert.deepEqual(offerList('Thank you for the offers! Upcoming visits: Alabama, Auburn'), []);
assert.deepEqual(offerList('Blessed to receive an offer from Georgia after a great call with Coach Smart, and Coach Bobo'), []);
assert.deepEqual(offerList('Congrats to him on offers from Toledo, Akron'), []);
assert.equal(recapList('Blessed to receive offers from Toledo and Akron', 2), false);
assert.equal(recapList('I currently hold offers from Toledo and Akron', 2), true);

assert.deepEqual(statedCounts('Blessed to receive my 21st D1 offer from TCU'), [{ n: 21, scope: 'd1' }]);
assert.deepEqual(statedCounts('Dorman High | 26 D1 Offers | WR'), [{ n: 26, scope: 'd1' }]);
assert.deepEqual(statedCounts('Received my first Power 4 offer from Duke'), [{ n: 1, scope: 'p4' }]);
assert.deepEqual(statedCounts('3 new offers this week'), []);
assert.deepEqual(statedCounts('Blessed to receive my 3️⃣5️⃣th offer'), [{ n: 35, scope: 'all' }]);
assert.deepEqual(statedCounts('Congrats my teammate on his 4th offer'), []);
const counted = {};
noteStated(counted, '5th D1 offer', '2026-05-01T00:00:00Z', 'u1');
noteStated(counted, '12 offers', '2026-09-01T00:00:00Z', 'u2');
noteStated(counted, '9th offer', '2026-10-01T00:00:00Z', 'u3');
assert.equal(counted.stated.n, 12);

const e = (postedAt, extra = {}) => ({ postedAt, text: 'offer', ...extra });
assert.equal(settledDate({ evidence: [e('2026-11-20T00:00:00Z')] }).kind, 'post');
assert.equal(settledDate({ evidence: [e('2026-11-20T00:00:00Z', { dateKind: 'listed' })] }).kind, 'unknown');
assert.equal(settledDate({ evidence: [e('2026-08-01T00:00:00Z', { dateKind: 'listed' }), e('2026-11-28T00:00:00Z')] }).kind, 'unknown');
assert.equal(settledDate({ evidence: [e('2026-04-06T00:00:00Z'), e('2026-11-15T00:00:00Z', { dateKind: 'listed' })] }).at, '2026-04-06T00:00:00Z');
assert.equal(settledDate({ evidence: [e('2026-11-20T00:00:00Z', { via: FEED })] }).kind, 'tracker');
assert.equal(settledDate({ evidence: [e('2026-10-02T00:00:00Z', { via: FEED }), e('2026-11-28T00:00:00Z')] }).at, '2026-10-02T00:00:00Z');
assert.equal(settledDate({ evidence: [e('2026-11-20T00:00:00Z', { via: FEED }), e('2026-11-21T00:00:00Z')] }).kind, 'post');
assert.equal(writtenRepost('Grateful to receive an official offer from Georgia', '2026-11-15T16:00:00Z', 2027), true);
assert.equal(writtenRepost('After a great conversation I received an official offer', '2026-11-16T16:00:00Z', 2027), false);
assert.equal(writtenRepost('Official offer from Rutgers!', '2026-11-30T16:00:00Z', 2027), false);
assert.equal(writtenRepost('Official offer from Rutgers!', '2026-11-15T16:00:00Z', 2028), false);
const reposted = [{ playerId: 'p', evidence: [e('2026-11-15T12:00:00Z', { text: 'Official offer!' })] }];
assert.equal(markUndated(reposted, [{ id: 'p', classYear: 2027 }]), 1);
assert.equal(markUndated(reposted, [{ id: 'p', classYear: 2027 }]), 0);
assert.equal(recapMention('Oklahoma State offers 2029 ATH. He holds additional offers from Duke and Oregon', 'oregon'), true);
assert.equal(recapMention('Oklahoma State offers 2029 ATH. He holds additional offers from Duke and Oregon', 'oklahoma-state'), false);
assert.equal(recapMention('Blessed to have an offer from @WakeFB', 'wake-forest'), false);
assert.equal(reposted[0].dateKind, 'unknown');

const now = Date.parse('2026-12-10T00:00:00Z');
const at = (day) => Date.parse(`2026-${day}T12:00:00Z`);
const people = new Map(['new', 'old', 'undated', 'signed', 'open', 'wr', 'lb'].map((id) => [id, { position: id === 'lb' ? 'LB' : 'WR' }]));
const offer = (player, school, day, extra = {}) => ({ player, school, at: at(day), dated: true, unconfirmed: false, ...extra });
const offers = [
  offer('new', 'toledo', '11-01'), offer('new', 'georgia', '12-08'),
  offer('old', 'georgia', '09-01'),
  offer('undated', 'georgia', '12-08', { dated: false }),
  offer('signed', 'georgia', '12-08'),
  offer('wr', 'alabama', '08-01'), offer('lb', 'alabama', '08-01'),
];
const moves = [
  { player: 'signed', school: 'georgia', at: at('12-02'), kind: 'signed' },
  { player: 'gone', school: 'alabama', at: at('12-07'), kind: 'decommit' },
  { player: 'open', school: 'toledo', at: at('12-05'), kind: 'decommit' },
];
people.set('gone', { position: 'WR' });
const level = (school) => (['georgia', 'alabama'].includes(school) ? 'P4' : 'G5');
const run = (extra = {}) => lateMovers({ players: people, offers, moves, level, elite: new Set(['georgia']), now, days: 7, ...extra });
const rows = new Map(run().map((r) => [r.id, r]));
assert.deepEqual(rows.get('new').reasons.map((r) => r.type), ['elite', 'p4', 'offers', 'opening']);
assert.ok(!rows.has('old'), 'an old offer is not new');
assert.ok(!rows.has('undated'), 'an undated offer is not counted');
assert.ok(!rows.has('signed'), 'signed players are excluded');
assert.deepEqual(rows.get('open').reasons.map((r) => r.type), ['decommit']);
assert.deepEqual(rows.get('wr').reasons.map((r) => r.type), ['opening']);
assert.ok(!rows.has('lb'), 'openings are matched by position');
assert.ok(!run({ days: 7, now: at('10-01') }).some((r) => r.id === 'new' && r.reasons.some((x) => x.type === 'offers')), 'events after the cutoff are ignored');
const later = lateMovers({ players: people, offers: [offer('new', 'alabama', '10-01', { dated: false }), offer('new', 'georgia', '12-08')], moves: [], level, elite: new Set(), now, days: 7 });
assert.deepEqual(later[0].reasons.map((r) => r.type), ['offers'], 'an undated Power 4 offer blocks a first Power 4 claim');
assert.equal(later[0].undated, 1);
assert.equal(bestLevel([{ school: 'georgia' }], level, new Set(['georgia'])), 'Elite');

assert.equal(eliteList().length, 15);
assert.ok(eliteList().every((id) => byId.has(id)));
const board = buildBoard(
  [{ playerId: 'p', schoolId: 'toledo', evidence: [e('2026-11-15T00:00:00Z', { dateKind: 'listed', written: true, author: 'kid', postId: '5' })] }],
  [{ id: 'p', name: 'Jordan Example', classYear: 2027, position: 'WR', mergedIds: ['old_id'], stated: { n: 4, scope: 'd1', at: '2026-11-01T00:00:00Z', url: 'https://x.com/a/status/1' } }],
  [{ playerId: 'p', schoolId: 'toledo', kind: 'signed', evidence: [e('2026-12-02T15:00:00Z', { author: 'kid', postId: '6' })] }],
  '2026-12-03T00:00:00Z');
assert.equal(board.offers[0].k, 'x');
assert.equal(board.offers[0].e[0].k, 'w');
assert.equal(board.commits[0].m, 's');
assert.deepEqual(board.players[0].a, ['old_id']);
assert.equal(board.players[0].sn[0], 4);

const status = (id, handle, text, day) => ({ id, created_timestamp: Date.parse(day) / 1000, text, author: { screen_name: handle, name: 'Jordan Example', description: 'Class of 2027 | WR | football' } });
const pages = {
  '': { results: [status('2000000000000000003', 'jordan', 'Blessed to receive an offer from @AkronZipsFB', '2026-10-01T00:00:00Z')], cursor: { bottom: 'a' } },
  a: { results: [status('2000000000000000002', 'jordan', 'Blessed to receive my 2nd D1 offer from the University of Toledo', '2026-05-01T00:00:00Z')], cursor: { bottom: 'b' } },
  b: { results: [status('2000000000000000001', 'jordan', 'My current offers: Kent State, Ohio', '2023-01-01T00:00:00Z')], cursor: { bottom: null } },
};
let flaky = 0;
const fake = async (url) => {
  const cursor = new URL(url).searchParams.get('cursor') || '';
  if (cursor === 'a' && flaky++ === 0) return new Response('{"code":404,"results":[]}', { status: 404 });
  return Response.json(pages[cursor]);
};
const pulled = await fetchHistory('Jordan', { since: '2024-01-01', pauseMs: 1, fetchImpl: fake });
assert.equal(pulled.done, true);
assert.equal(pulled.posts.length, 3);
const stopped = await fetchHistory('jordan', { pauseMs: 1, attempts: 2, maxPages: 1, fetchImpl: fake });
assert.equal(stopped.done, false);
assert.equal(stopped.cursor, 'a');

const players = [{ id: 'p_j', name: 'Jordan Example', handle: 'jordan', classYear: 2027, position: 'WR', aliases: [] }];
const db = openLedger(players, []);
const cdb = newCommitDb([]);
const ctx = { db, cdb, affiliations: { accounts: {} }, known: new Set(), staff: loadStaff(null), bios: loadBios(null), profiles: newProfileCache(null), observedAt: '2026-12-01T00:00:00.000Z' };
await applyHistory(players[0], pulled.posts, ctx);
assert.deepEqual(db.offers.map((o) => [o.schoolId, o.offeredAt.slice(0, 10), o.dateKind || 'post']).sort(), [
  ['kent-state', '2023-01-01', 'unknown'], ['ohio', '2023-01-01', 'unknown'], ['toledo', '2026-05-01', 'post'], ...(db.offers.some((o) => o.schoolId === 'akron') ? [['akron', '2026-10-01', 'post']] : []),
].sort());
assert.equal(players[0].stated.n, 2);
const size = db.offers.length;
await applyHistory(players[0], pulled.posts, ctx);
assert.equal(db.offers.length, size);
players[0].bio = 'Class of 2027 | Offers: Marshall, Liberty | 9 D1 offers';
assert.equal(bioEvidence(db, ctx.profiles, ctx.observedAt).listed, 2);
assert.equal(players[0].stated.n, 9);

const queue = historyQueue(openLedger([
  { id: '1', handle: 'a', classYear: 2028, position: 'WR' }, { id: '2', handle: 'b', classYear: 2027, position: 'OL' },
  { id: '3', handle: 'c', classYear: 2027, position: 'QB' }, { id: '4', handle: 'd', classYear: 2027, position: 'RB' }, { id: '5', handle: 'e', classYear: 2026, position: 'QB' },
], []), { d: { at: '2026-11-30T00:00:00Z', done: true } }, { senior: 2027, nowMs: Date.parse('2026-12-01T00:00:00Z') });
assert.deepEqual(queue.map((p) => p.handle), ['c', 'b', 'a']);
assert.equal(nextProgress({ misses: 1 }, { pages: 0, done: false, cursor: null }, 'now').misses, 2);

const guarded = openLedger([{ id: 'g', name: 'Jordan Example', handle: 'jordan', classYear: 2027, aliases: [] }], [], [], [{ reason: 'reviewed_wrong_school', schoolId: 'georgia', evidence: [{ postId: '77' }] }]);
const record = { player_name: 'Jordan Example', player_handle: 'jordan', class_year: 2027, school_id: 'georgia', voice: 'player', attribution: null };
assert.equal(upsert(guarded, record, { id: '77', author: 'jordan', createdAt: '2026-10-01T00:00:00Z', text: 'offer' }, 0.5), null);
assert.ok(upsert(guarded, record, { id: '78', author: 'jordan', createdAt: '2026-10-02T00:00:00Z', text: 'offer' }, 0.5));
const known = openLedger([{ id: 'k', name: 'Jordan Example', handle: 'jordan', classYear: 2027, aliases: [] }], []);
const standingDb = newCommitDb([]);
const directory = JSON.stringify({ CLASS_2027: [{ id: 'A', name: 'Jordan Example', pos: 'WR', socialTag: '@jordan', commitment: 'Toledo', commitDate: '5.31.26' }, { id: 'B', name: 'Nobody Known', pos: 'WR', commitment: 'Toledo', commitDate: '5.31.26' }] });
const parsed = parseProfileRecruiting(directory, new Date('2026-12-01T00:00:00Z'));
assert.equal(parsed.records.length, 0);
assert.equal(applyStanding(standingDb, known, parsed.standing, '2026-12-01T00:00:00Z'), 1);
assert.equal(applyStanding(standingDb, known, parsed.standing, '2026-12-01T00:00:00Z'), 0);
assert.equal(known.players.length, 1);
assert.equal(settledDate(standingDb.events[0]).kind, 'tracker');
assert.equal(commitSignals('I\u2019m excited to announce that I have committed to The United States Military Academy!!!', 'player').length, 1);
assert.equal(commitSignals('Proud to say that I am still committed to Toledo', 'player').length, 0);
assert.equal(commitSignals('Reports that I have committed to Toledo are not true until Friday', 'reporter').length, 0);
const walker = openLedger([{ id: 'w', name: 'Jordan Example', handle: 'jordan', classYear: 2027, aliases: [] }], []);
await ingestOffers([{ id: '91', author: 'jordan', createdAt: '2026-10-01T00:00:00Z', text: 'My preferred walk-on offers: Toledo, Akron' }, { id: '92', author: 'jordan', createdAt: '2026-10-01T00:00:00Z', text: 'My offers: Marshall, Liberty for track and field' }], { db: walker, affiliations: { accounts: {} }, known: new Set(), staff: loadStaff(null), bios: loadBios(null), profiles: newProfileCache(null) });
assert.deepEqual(walker.offers.map((o) => o.schoolId), []);
assert.equal(reportedPlayer('Nebraska offers 2028 Palatine (Ill.) four-star EDGE Eliaz Egbe\n\nRidiculously explosive LB/EDGE prospect'), 'Eliaz Egbe');
assert.equal(reportedPlayer('Oklahoma State offers C/O 2029 ATH Jaxson Patterson\n\nBuford HS | Buford, GA'), 'Jaxson Patterson');
assert.equal(findReportedName('OFFER: 2027 Running Back Michael Colburn (@ColburnMichael0) has received an offer from Akron!'), 'Michael Colburn');

const ludwig = openLedger([], []);
await ingestOffers([{ id: '93', author: 'liamludwig47312', createdAt: '2026-09-30T00:00:00Z', text: 'MID SZN FILM 2026 SEASON \ud83d\udccf 6\u20197.5 | 285 LBS CLASS OF 2028 FLORIDA 6A FOOTBALL \u2b50 D1 OFFERED \ud83c\udfa5 HIGHLIGHTS #AGTG' }], { db: ludwig, affiliations: { accounts: {} }, known: new Set(), staff: loadStaff(null), bios: loadBios(null), profiles: newProfileCache(null), rounds: 1 });
assert.deepEqual(ludwig.offers, []);

const wallet = [{ id: 'p_w', name: 'Carter Wallace', classYear: 2027, position: 'RB', handle: 'carterwallace27', aliases: [] }];
const walletEvents = () => [
  { id: 'c1', kind: 'commit', playerId: 'p_w', playerName: 'Carter Wallace', schoolId: 'arkansas-state', at: '2026-06-01T00:00:00.000Z', evidence: [] },
  { id: 'c2', kind: 'decommit', playerId: 'p_w', playerName: 'Carter Wallace', schoolId: 'arkansas-state', at: '2026-11-18T00:00:00.000Z', evidence: [] },
  { id: 'c3', kind: 'commit', playerId: 'p_w', playerName: 'Carter Wallace', schoolId: 'navy', at: '2026-11-19T00:00:00.000Z', evidence: [] }];
const reopen = { id: '95', author: 'carterwallace27', authorName: 'Carter Wallace', authorBio: 'RB | Class of 2027', createdAt: '2026-11-18T20:41:39Z', text: 'With the recent firing of Coach Butch Jones at Arkansas State, and a lot of prayer I have decided to re-open my recruitment. I am thankful for Coach Jones.' };
const ctxAt = (events) => ({ db: openLedger(wallet.map((p) => ({ ...p })), []), cdb: newCommitDb(events), affiliations: { accounts: {} }, known: new Set() });
assert.notEqual(extractCommit(reopen, ctxAt(walletEvents())).status, 'accepted');
assert.deepEqual(extractCommit(reopen, ctxAt(walletEvents().slice(0, 1))).records.map((r) => [r.kind, r.school_id]), [['decommit', 'arkansas-state']]);

const taylorDb = openLedger([], []);
const taylorCommits = newCommitDb([{ id: 'c9', kind: 'commit', playerId: 'p_t', playerName: 'Jamar Taylor', schoolId: 'rutgers', schoolName: 'Rutgers', at: '2026-05-13T00:00:00.000Z', evidence: [{ postId: 'd1', author: 'profile', postedAt: '2026-05-13T00:00:00.000Z' }], corroborations: 1, confidence: 0.8 }]);
const repeat = upsertCommit(taylorCommits, taylorDb, { kind: 'commit', school_id: 'rutgers', player_name: 'Jamar Taylor', voice: 'player', attribution: {} }, { id: 'x1', author: 'iamjamartaylor1', createdAt: '2026-09-25T17:50:42Z', text: 'Game day #Committed' }, 0.55, '2026-12-01T00:00:00Z', { id: 'p_t', name: 'Jamar Taylor' });
assert.equal(taylorCommits.events.length, 1);
assert.equal(repeat.evidence.length, 2);
assert.equal(taylorCommits.newEvents.length, 0);
assert.equal(resolveOfferTarget({ text: 'Blessed to receive an offer from KSU!!! @kennesawstfb @Coach_Blocker' }).schoolId, 'kennesaw-state');
assert.equal(resolveOfferTarget({ text: 'Blessed to receive an offer from KSU!!! @KStateFB @Coach_Blocker' }).schoolId, 'kansas-state');
assert.notEqual(resolveOfferTarget({ text: 'Blessed to receive an offer from KSU!!!' }).status, 'accepted');
assert.deepEqual(offerList('First D1 offer earned. \u2b50 D1 Offer: Texas State University\n\n\ud83c\udfa5 Hudl: \n\nRECRUITING TAGS:\n@northshorerecruits @txstatefootball @lsufootball @canesfootball', { name: 'Michael Camacho Jr.', classYear: 2029 }), []);
assert.deepEqual(offerList('Blessed to receive an offer from KSU!!! @kennesawstfb @Coach_Blocker', { name: 'Dylan Haley', classYear: 2027 }), []);
assert.deepEqual(offerList('Blessed to receive offers from Toledo, Akron and Bowling Green! @CoachX'), ['toledo', 'akron', 'bowling-green']);
assert.notEqual(resolveOfferTarget({ text: '#AGTG blessed to receive an offer from North Carolina AT&T #grind @TheUCReport' }).schoolId, 'north-carolina');
assert.notEqual(resolveOfferTarget({ text: 'Massive news out of Louisiana! Huge D1 offer for @_Shifty1k from Grambling State. Big congrats!' }).status, 'accepted');
assert.equal(resolveOfferTarget({ text: 'Blessed to receive an offer from North Carolina #AGTG' }).schoolId, 'north-carolina');
const retweetPost = { id: '96', author: 'brice_mccurdy', authorName: 'Brice McCurdy', authorBio: 'QB | Class of 2027', createdAt: '2026-06-01T22:38:45Z', text: 'RT @Medlock_Dylan09: #AGTG Dreams to Reality !! Blessed to say I am Committing to @UTSAFTBL let\u2019s to get work !!' };
assert.equal(commitCandidate(retweetPost), false);
assert.equal(commitCandidate({ ...retweetPost, text: retweetPost.text.replace('RT @Medlock_Dylan09: ', ''), isRetweet: true }), false);
assert.equal(extractCommit(retweetPost, ctxAt([])).reason, 'retweet');
assert.equal(commitCandidate({ ...retweetPost, text: retweetPost.text.replace('RT @Medlock_Dylan09: ', '') }), true);
assert.equal(repairName('Athlete Tavarco Jackson'), 'Tavarco Jackson');
assert.equal(repairName('Running Back Michael Colburn'), 'Michael Colburn');
assert.equal(repairName('Safety Smith'), 'Safety Smith');
const merged = mergeInto({ name: 'Tavarco Jackson', position: 'ATH', aliases: [] }, { name: 'Tavarco Jackson', position: 'WR' });
assert.equal(merged.position, 'WR');
assert.equal(mergeInto({ name: 'A B', position: 'CB', aliases: [] }, { name: 'A B', position: 'WR' }).position, 'CB');
assert.equal(mergeInto({ name: 'A B', position: 'WR', aliases: [] }, { name: 'A B', position: 'ATH' }).position, 'WR');
const mk = (id, kind, school, at, extra = {}) => ({ id, kind, playerId: 'p', playerName: 'P Q', schoolId: school, at, evidence: [{ postId: id, author: 'a' + id, postedAt: at, text: 'x' }], corroborations: 1, confidence: 0.5, ...extra });
const tidy = tidyEvents([mk('1', 'decommit', 'washington', '2026-11-04T17:00:00Z'), mk('2', 'decommit', 'washington', '2026-11-09T17:00:00Z'), mk('3', 'commit', 'north-carolina', '2026-12-01T20:34:14Z'), mk('4', 'decommit', 'washington', '2026-12-01T20:35:41Z'), mk('3', 'commit', 'north-carolina', '2026-12-01T20:34:14Z')]);
assert.deepEqual(tidy.map((e) => e.id), ['1', '3']);
assert.equal(tidy[0].evidence.length, 3);
assert.equal(tidy[0].at, '2026-11-04T17:00:00Z');
const flipKept = tidyEvents([mk('a', 'commit', 'utsa', '2026-06-01T00:00:00Z'), mk('b', 'commit', 'baylor', '2026-12-01T20:59:00Z', { flipFrom: 'utsa' }), mk('c', 'decommit', 'utsa', '2026-12-01T21:00:00Z')]);
assert.deepEqual(flipKept.map((e) => e.id).sort(), ['a', 'b', 'c']);
const recommit = tidyEvents([mk('a', 'commit', 'toledo', '2026-05-01T00:00:00Z'), mk('b', 'decommit', 'toledo', '2026-08-01T00:00:00Z'), mk('c', 'commit', 'toledo', '2026-10-01T00:00:00Z')]);
assert.equal(recommit.length, 3);
assert.equal(tidyEvents([mk('a', 'commit', 'rutgers', '2026-05-13T00:00:00Z'), mk('b', 'commit', 'rutgers', '2026-09-25T00:00:00Z')]).length, 1);
const repeatDb = newCommitDb([mk('a', 'commit', 'washington', '2026-06-01T00:00:00Z'), mk('b', 'decommit', 'washington', '2026-11-04T17:00:00Z')]);
upsertCommit(repeatDb, openLedger([], []), { kind: 'decommit', school_id: 'washington', player_name: 'P Q', voice: 'reporter', attribution: {} }, { id: 'z9', author: 'rivals', createdAt: '2026-11-09T17:15:02Z', text: 'x' }, 0.5, '2026-12-01T00:00:00Z', { id: 'p', name: 'P Q' });
assert.equal(repeatDb.events.filter((e) => e.kind === 'decommit').length, 1);
assert.equal(repeatDb.newEvents.length, 0);
const flipBoard = buildBoard([], [{ id: 'p', name: 'P Q', classYear: 2027, position: 'QB' }], [mk('b', 'commit', 'baylor', '2026-12-01T20:34:14Z', { flipFrom: 'utsa' }), mk('c', 'decommit', 'utsa', '2026-12-01T20:35:41Z')], '2026-12-02T00:00:00Z');
assert.deepEqual(flipBoard.commits.map((r) => r.m), ['c', 'd']);
assert.equal(flipBoard.commits[0].t, flipBoard.commits[1].t);
assert.deepEqual(flipBoard.offers.map((o) => o.s).sort(), ['baylor', 'utsa']);
assert.ok(flipBoard.offers.every((o) => o.i === 1 && o.k === 'x' && !o.u));
const withOffer = buildBoard([{ id: 'o9', playerId: 'p', playerName: 'P Q', schoolId: 'baylor', schoolName: 'Baylor', offeredAt: '2026-10-01T00:00:00Z', evidence: [{ postId: 'z', author: 'pq', postedAt: '2026-10-01T00:00:00Z', text: 'offer', attribution: { check: 'confirmed' } }] }], [{ id: 'p', name: 'P Q', classYear: 2027, position: 'QB' }], [mk('b', 'commit', 'baylor', '2026-12-01T20:34:14Z')], '2026-12-02T00:00:00Z');
assert.equal(withOffer.offers.length, 1);
assert.equal(withOffer.offers[0].i, undefined);
const dir = parseProfileRecruiting(JSON.stringify({ CLASS_2027: [
  { id: 'abc1', name: 'Myles McDonald', pos: 'WR', socialTag: '@mylesmc', state: 'SC', commitment: 'South Carolina State', commitDate: '2026-06-01' },
  { id: 'abc2', name: 'Plain Open', pos: 'WR', socialTag: '@plainopen', state: 'SC' },
  { id: 'abc3', name: 'Real Fbs', pos: 'WR', socialTag: '@realfbs', state: 'SC', commitment: 'Toledo', commitDate: '2026-06-01' }] }), new Date('2026-12-02T00:00:00Z'));
assert.deepEqual(dir.others.map((o) => [o.name, o.school]), [['Myles McDonald', 'South Carolina State']]);
const othersDb = openLedger([{ id: 'p1', name: 'Myles McDonald', handle: 'mylesmc', classYear: 2027, aliases: [], otherCommit: { school: 'Old School', at: null } }, { id: 'p2', name: 'Plain Open', handle: 'plainopen', classYear: 2027, aliases: [], otherCommit: { school: 'Gone', at: null } }], []);
assert.equal(applyOthers(othersDb, [], false), 0);
assert.equal(othersDb.players[1].otherCommit.school, 'Gone');
assert.equal(applyOthers(othersDb, dir.others, true), 1);
assert.equal(othersDb.players[0].otherCommit.school, 'South Carolina State');
assert.equal(othersDb.players[1].otherCommit, undefined);
const resolveVariant = (db, name) => db._index.get(fuzzyKey(name))?.[0]?.id;
const person = (id, name, extra = {}) => ({ id, name, classYear: 2027, position: 'QB', aliases: [name], firstSeen: '2026-11-01T00:00:00Z', ...extra });
const moveOf = (playerId, kind, school, at) => ({ id: `${playerId}${kind}${school}`, kind, playerId, playerName: 'x', schoolId: school, at, evidence: [{ postId: `${playerId}${kind}${school}`, author: 'a', postedAt: at }] });
const khy = openLedger([person('a', 'Khy Davis', { handle: 'thekhylandavis' }), person('b', 'Khylan Davis', { state: 'TX' })],
  [{ id: 'o1', playerId: 'a', playerName: 'Khy Davis', schoolId: 'utsa', schoolName: 'UTSA', offeredAt: '2026-03-01T00:00:00Z', evidence: [{ postId: '1', author: 'a', postedAt: '2026-03-01T00:00:00Z' }] }]);
const khyMoves = [moveOf('a', 'commit', 'baylor', '2026-12-01T20:00:00Z'), moveOf('a', 'decommit', 'utsa', '2026-11-30T20:00:00Z'), moveOf('b', 'commit', 'baylor', '2026-11-30T21:00:00Z'), moveOf('b', 'decommit', 'utsa', '2026-12-01T21:00:00Z')];
assert.equal(mergeDuplicates(khy, khyMoves).length, 1);
assert.equal(khy.players.length, 1);
assert.equal(khy.players[0].name, 'Khylan Davis');
assert.ok(khyMoves.every((e) => e.playerId === khy.players[0].id));
assert.equal(resolveVariant(khy, 'Khy Davis'), khy.players[0].id);
assert.equal(tidyEvents(khyMoves).length, 2);
const twins = openLedger([person('c', 'Jay Smith', { position: 'WR' }), person('d', 'Jayden Smith', { position: 'WR' })], []);
assert.equal(mergeDuplicates(twins, [moveOf('c', 'commit', 'toledo', '2026-11-01T00:00:00Z'), moveOf('d', 'commit', 'toledo', '2026-11-02T00:00:00Z')]).length, 0);
assert.equal(mergeDuplicates(openLedger([person('e', 'Jay Smith', { handle: 'jaysmith1' }), person('f', 'Jayden Smith', { handle: 'jaydensmith2' })], []), []).length, 0);
assert.equal(mergeDuplicates(openLedger([person('g', 'Jay Smith', { position: 'WR' }), person('h', 'Jayden Smith', { position: 'CB' })], []), []).length, 0);
const typo = openLedger([person('t1', 'Brice McCurdy', { handle: 'brice_mccurdy', state: 'TX' }), person('t2', 'Brice McCury', { position: 'ATH' })], []);
assert.equal(mergeDuplicates(typo, [moveOf('t1', 'commit', 'baylor', '2026-12-01T20:00:00Z'), moveOf('t2', 'commit', 'baylor', '2026-12-01T20:30:00Z')]).length, 1);
assert.equal(typo.players[0].name, 'Brice McCurdy');
const notTypo = openLedger([person('u1', 'Brice McCurdy', { handle: 'brice_mccurdy' }), person('u2', 'Brice McCury')], []);
assert.equal(mergeDuplicates(notTypo, []).length, 0);
const shortened = openLedger([person('s1', 'Namajay Thompson', { position: 'WR', state: 'NC' }), person('s2', 'Majay Thompson', { position: 'WR', state: 'NC' })], []);
assert.equal(mergeDuplicates(shortened, [moveOf('s1', 'commit', 'nc-state', '2026-12-01T00:00:00Z'), moveOf('s2', 'commit', 'nc-state', '2026-12-01T01:00:00Z')]).length, 1);
const unrelated = openLedger([person('v1', 'Jayden Smith', { position: 'WR', state: 'NC' }), person('v2', 'Jayden Smyth', { position: 'WR', state: 'NC' })], []);
assert.equal(mergeDuplicates(unrelated, []).length, 0);
const handleDb = [{ id: 'h1', name: 'Kane Morris', classYear: 2027, position: 'WR', aliases: [] }, { id: 'h2', name: 'Same Name', classYear: 2027, position: 'WR', aliases: [] }, { id: 'h3', name: 'Wrong Spot', classYear: 2027, position: 'QB', aliases: [] }, { id: 'h4', name: 'Has Handle', classYear: 2027, position: 'WR', handle: 'kept', aliases: [] }, { id: 'h5', name: 'Taken Handle', classYear: 2027, position: 'WR', aliases: [] }];
const handleDirectory = [{ name: 'Kane Morris', classYear: 2027, position: 'WR', handle: 'kanemorris21' }, { name: 'Same Name', classYear: 2027, position: 'WR', handle: 'samename1' }, { name: 'Same Name', classYear: 2027, position: 'WR', handle: 'samename2' }, { name: 'Wrong Spot', classYear: 2027, position: 'CB', handle: 'wrongspot' }, { name: 'Has Handle', classYear: 2027, position: 'WR', handle: 'other' }, { name: 'Taken Handle', classYear: 2027, position: 'WR', handle: 'kept' }];
assert.equal(fillHandles(handleDb, handleDirectory), 1);
const twinsDb = [{ id: 'k1', name: 'Jordan Reed', classYear: 2027, position: 'WR', aliases: [] }, { id: 'k2', name: 'Jordan Reed', classYear: 2027, position: 'WR', aliases: [] }];
assert.equal(fillHandles(twinsDb, [{ name: 'Jordan Reed', classYear: 2027, position: 'WR', handle: 'jordanreed' }]), 0);
assert.deepEqual(handleDb.map((p) => p.handle), ['kanemorris21', undefined, undefined, 'kept', undefined]);
const trend = trendScores([{ p: 1, s: 'a', t: 100 }, { p: 1, s: 'b', t: 90 }, { p: 2, s: 'a', t: 50 }, { p: 3, s: 'a', t: 100, k: 'x' }], { since: 60, weight: (school) => (school === 'a' ? 3 : 1) });
assert.equal(trend.get(1).score, 4);
assert.equal(trend.get(1).rows.length, 2);
assert.equal(trend.get(2), undefined);
assert.equal(trend.get(3), undefined);
console.log('movers, history and date assertions passed');
process.exit(0);
