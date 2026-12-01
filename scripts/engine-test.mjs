import assert from 'node:assert/strict';
import { extractOffer, scrubName } from '../src/extract/offers.js';
import { parseBio, cleanPersonName } from '../src/resolve/players.js';
import { ingestOffers, applyProfile } from '../src/ingest.js';
import { openLedger, mergeDuplicates, upsert } from '../src/ledger.js';
import { tidyPlayerName } from '../src/resolve/ledger.js';
import { newProfileCache, rememberProfile, cachedProfile, lookupProfiles } from '../src/resolve/profiles.js';
import { loadStaff } from '../src/resolve/staff.js';
import { loadBios } from '../src/resolve/coachbio.js';

let count = 0;
const bio = "C/O 2027 | WR | 6'1 185 | Central HS (OH)";
const post = (text, extra = {}) => ({ id: `t${++count}`, author: 'kidwr', authorName: 'Jordan Example', authorBio: bio, createdAt: '2026-11-16T14:40:09Z', text, ...extra });
const nothing = { profile: () => null };
const run = (text, extra, ctx = nothing) => extractOffer(post(text, extra), ctx);
const one = (result, school) => {
  assert.equal(result.status, 'accepted', `${school}: ${result.reason}`);
  assert.deepEqual(result.records.map((r) => r.school_id), [school]);
  return result.records[0];
};

const gio = one(extractOffer({
  id: '2122338940858311093', author: 'giojacksonjr', authorName: 'Gio Jackson JR', createdAt: '2026-11-16T14:40:09Z',
  text: 'THE OHIO STATE OFFERED‼️‼️\n@Coach_Hankton @ryandaytime @CoachJordan82 https://t.co/8LBH5ygL4a',
  authorBio: "massillon washington highschool 3 sport ATH | c/o '27 | WR | 3.7 gpa | 6'4 200 |hudl | 18 D1 offers | 3 ⭐️",
}, nothing), 'ohio-state');
assert.equal(gio.class_year, 2027);
assert.equal(gio.position, 'WR');
assert.equal(gio.height, '6-4');
assert.equal(gio.weight, 200);

one(run('NC State Offered🐺\n@PackFootball @ZBlostein247'), 'nc-state');
one(run('Official Offer!! 🎩🎩 @WakeFB'), 'wake-forest');
one(run('After a great conversation with @Coach I am overly blessed to receive my first D1 offer to play football at SMU!!'), 'smu');
one(run('Beyond blessed to announce I have received an official offer to play tight end at the University of Miami.'), 'miami');
one(run('Honored to receive my official offer from the United States Military Academy at West Point!'), 'army');
one(run('Blessed to receive an offer from\nOhio State University! @CoachX'), 'ohio-state');
one(run('Blessed to receive my 21st D1 offer from Texas Christian University @IC_PioneersFB'), 'tcu');
one(run('All glory to god truly blessed to receive my 28th 🅾️ffer from Arizona State University'), 'arizona-state');
one(run('𝗕𝗹𝗲𝘀𝘀𝗲𝗱 𝘁𝗼 𝗿𝗲𝗰𝗲𝗶𝘃𝗲 𝗮𝗻 𝗼𝗳𝗳𝗲𝗿 from 𝗔𝘂𝗯𝘂𝗿𝗻!'), 'auburn');
one(run('Blessed to receive an offer from Missouri State @MoStateFootball'), 'missouri-state');
assert.notEqual(run('Blessed to receive my first D1 offer from @MSUBearsFB').status, 'accepted', 'Morgan State is not Missouri State');

for (const [text, why] of [
  ['Blessed to receive a offer from \n\nColorado State Pueblo.', 'lower level campus'],
  ['I am blessed to receive an offer from @UHCougarWBB 🐾🏀', 'basketball'],
  ['Blessed to receive a preferred walk-on offer from @HawkeyeFootball', 'walk-on'],
  ['Still looking for that first offer from Alabama, all I need is a chance', 'aspiration'],
  ['Great visit to Penn State, loved seeing what the program has to offer!', 'not an offer'],
  ['Blessed to receive a offer to @GeorgiaStateFB! Full qualifier JUCO bounce back', 'college player'],
  ['Season highlights! Offers: Alabama, Georgia, LSU', 'recap'],
  ['Committed to Alabama! Thank you for the offer', 'commitment'],
  ['@someoneelse congrats on the offer from Ohio State', 'reply'],
  ['Blessed to receive an offer from Harvard University!', 'not FBS'],
]) assert.notEqual(run(text).status, 'accepted', why);

assert.equal(run('Blessed to receive an offer from @AlabamaFTBL', { authorBio: "C/O 2025 | WR | 6'1 185" }).reason, 'player_already_graduated');
assert.equal(one(run('Blessed to receive an offer from @AlabamaFTBL', { authorBio: "WR | 6'1 185 | Class of 2029" }), 'alabama').class_year, 2029);

const noBio = { authorBio: null, authorName: 'Jordan Example' };
const asks = run('Blessed to receive an offer from @AuburnFootball', noBio, { profile: () => undefined });
assert.equal(asks.status, 'pending');
assert.deepEqual(asks.wants, ['kidwr']);
const answered = one(run('Blessed to receive an offer from @AuburnFootball', noBio, { profile: () => ({ name: 'Jordan Example', bio }) }), 'auburn');
assert.equal(answered.class_year, 2027);

const scout = { id: 's1', author: 'scout', authorBio: 'Recruiting reporter', createdAt: '2026-11-17T00:00:00Z' };
const recipient = one(extractOffer({ ...scout, text: 'NEWS: Philip Rivers & NC State extend an offer to Tulane LB commit Gus Faulkner. @gusfaulkner14' },
  { profile: () => ({ name: 'Gus Faulkner', bio: 'C/O 2027 LB 6-2 220' }) }), 'nc-state');
assert.equal(recipient.player_name, 'Gus Faulkner');
const reported = one(extractOffer({ ...scout, text: 'Texas A&M offers 2030 St. Thomas Aquinas (FL) OT Kohlton Harris. @KohltonH football' }, { profile: () => null }), 'texas-am');
assert.equal(reported.class_year, 2030);

const coach = { accounts: { coachtre: { handle: 'coachtre', fbsSchoolId: 'tulsa', affiliationType: 'coach', expiresAt: '2099-01-01T00:00:00Z' } } };
one(run('Beyond blessed to receive my official offer from @CoachTre', {}, { profile: () => null, affiliations: coach }), 'tulsa');
assert.notEqual(run('Blessed to receive another offer @SCWarriorFB @CoachTre', {}, { profile: () => null, affiliations: coach }).status, 'accepted');
const listed = run('Blessed to receive offers from Toledo and Akron today!');
assert.equal(listed.status, 'accepted', listed.reason);
assert.deepEqual(listed.records.map((r) => r.school_id).sort(), ['akron', 'toledo']);

assert.equal(parseBio("4 ⭐️| 29 OL | 6'4 285 | Dorman High | 26 D1 Offers", 2026).classYear, 2029);
assert.equal(parseBio("Central High '28 | WR", 2026).classYear, 2028);
assert.equal(cleanPersonName('Luke McCain Lukepmccain@gmail.com'), 'Luke McCain');
assert.equal(cleanPersonName('4⭐️ CB Zayden Williams 2028'), 'Zayden Williams');
assert.equal(scrubName('Kyson Wanjara. This'), 'Kyson Wanjara');
assert.equal(scrubName('Jaden Irons Longhorns'), 'Jaden Irons');
for (const [from, to] of [['Bryce Evins It’s', 'Bryce Evins'], ['Adam Barnett Dt', 'Adam Barnett'], ['Asa Benjamin. He', 'Asa Benjamin'], ['Robert Jones Jr.', 'Robert Jones Jr.'], ['De La Cruz', 'De La Cruz']]) assert.equal(tidyPlayerName(from), to);

const cache = newProfileCache(null);
let tries = 0;
const flaky = async (url) => {
  tries++;
  if (tries < 3) return Response.json({ message: 'not found' }, { status: 404 });
  return Response.json({ user: { screen_name: 'kidwr', name: 'Jordan Example', description: bio } });
};
const stats = await lookupProfiles(cache, ['KidWR'], { pauseMs: 1, fetchImpl: flaky });
assert.equal(stats.found, 1);
assert.equal(cachedProfile(cache, 'kidwr').bio, bio);
rememberProfile(cache, 'gone', null);
assert.equal(cachedProfile(cache, 'gone'), null);
assert.equal(cachedProfile(cache, 'never_asked'), undefined);

const db = openLedger([], []);
const profiles = newProfileCache(null);
const asked = [];
const lookup = async (handles) => { asked.push(...handles); for (const h of handles) if (h.toLowerCase() === 'kidwr') rememberProfile(profiles, h, { name: 'Jordan Example', bio }); else rememberProfile(profiles, h, null); };
const result = await ingestOffers([post('Blessed to receive an offer from @AuburnFootball', noBio)], {
  db, affiliations: { accounts: {} }, known: new Set(), staff: loadStaff(null), bios: loadBios(null), profiles, lookup });
assert.deepEqual(asked, ['kidwr']);
assert.equal(result.stats.brandNew, 1);
assert.equal(db.players[0].classYear, 2027);
assert.equal(db.players[0].handle, 'kidwr');
assert.equal(db.players[0].height, '6-1');

const stale = { id: 'p1', name: 'Jordan Lewis', handle: 'jordanlewis', classYear: 2026 };
const changes = applyProfile(stale, { name: 'Jordan Lewis', bio: "Class of 2029 | OL | 6'4 285" }, '2026-11-30T00:00:00Z');
assert.equal(stale.classYear, 2029);
assert.ok(changes.some((c) => c.field === 'classYear'));
const stranger = { id: 'p2', name: 'Jordan Lewis', handle: 'someoneelse', classYear: 2028 };
assert.deepEqual(applyProfile(stranger, { name: 'Marcus Reed', bio: 'Class of 2027 | QB' }), []);

const twins = openLedger([], []);
const base = { player_name: 'Sam Carter', class_year: 2028, school_id: 'toledo' };
upsert(twins, { ...base, player_handle: 'samc' }, { id: 'a', author: 'samc', createdAt: '2026-11-01T00:00:00Z', text: 'offer' }, 0.6);
twins.players.push({ id: 'p_dupe', name: 'Sam Carter', classYear: 2028, handle: null, aliases: [], firstSeen: '2026-11-02T00:00:00Z' });
twins.offers.push({ ...twins.offers[0], id: 'o_dupe', playerId: 'p_dupe', evidence: [{ postId: 'b', author: 'scout', postedAt: '2026-10-30T00:00:00Z' }] });
assert.equal(mergeDuplicates(twins).length, 1);
assert.equal(twins.players.length, 1);
assert.equal(twins.offers.length, 1);
assert.equal(twins.offers[0].offeredAt, '2026-10-30T00:00:00Z');

console.log('engine assertions passed');

const coaches = { accounts: Object.fromEntries([['coachmac', 'georgia'], ['coachg', 'oklahoma-state'], ['coachluther', 'ucf'], ['ob_aztecs', 'san-diego-state']]
  .map(([handle, fbsSchoolId]) => [handle, { handle, fbsSchoolId, affiliationType: 'coach', expiresAt: '2099-01-01T00:00:00Z' }])) };
const withCoaches = { profile: () => null, affiliations: coaches };
for (const text of [
  'Blessed to receive a offer from el Camino college @Coachmac',
  'Blessed to receive my second offer from @LEADPrepAcad. Thank you @CoachG',
  'Great gameday, honored to receive an offer @LutherFootball @CoachLuther',
  'blessed to receive a offer from east ms @CoachMac',
]) assert.notEqual(run(text, {}, withCoaches).status, 'accepted', text);
one(run('After a great talk I am blessed to receive an offer from @OB_Aztecs', {}, withCoaches), 'san-diego-state');
for (const text of [
  'Why did Cooper Clark get his first offer at the Boys From Oklahoma concert',
  'Blessed to have multiple offers. Looking for an opportunity to compete at the University of Nebraska. Give me a chance!',
  'Zion Coger earned an Alabama offer during the summer and visits this weekend.',
]) assert.notEqual(run(text, { author: 'scout', authorBio: 'Recruiting reporter' }).status, 'accepted', text);
one(run('Blessed to receive an offer to play football at Ohio State!'), 'ohio-state');
one(run('Brother Rice 2028 WR was offered by Boston College and is visiting Penn State this weekend @PennStateFball'), 'boston-college');
for (const text of [
  'Notre Dame hasn’t offered him yet. If I received an offer from Notre Dame it would mean a lot',
  '#Mizzou offered Class of 2028 CB Jordan Hall in June.',
]) assert.notEqual(run(text).status, 'accepted', text);
assert.notEqual(run('Blessed to receive an offer from @AlabamaFTBL', { authorName: 'Six Star Football', author: 'sixstar' }).records[0]?.player_name, 'Six Star Football');
console.log('attribution guard assertions passed');
for (const name of ['OFFENSIVE TACKLE', 'Tight End', 'Quarterback Willis']) assert.notEqual(run('Blessed to receive an offer from @AlabamaFTBL', { authorName: name, author: 'zz_1' }).records[0]?.player_name, name);

const wire = { author: 'wiredesk', authorName: 'Wire Desk', authorBio: 'Recruiting reporter' };
assert.equal(one(run('SMU offers 2029 Wichita Falls (Tex.) Legacy OT Daniel Washington, who is seeing his recruiting pick up.', wire), 'smu').player_name, 'Daniel Washington');
for (const text of [
  '#Michigan has offered Haw River (NC) Southeast Alamance 2028 four-star WR',
  'Peoria 2028 SG Kayden Turner lands Northern Illinois offer!',
  'Appreciate the love! I am a 2029 safety out of California with 1 D1 offer. Would appreciate a follow back',
]) assert.ok(run(text, wire).records.every((r) => !/Haw River|Kayden Turner/.test(r.player_name)) && !(/SG|follow back/.test(text) && run(text).status === 'accepted'), text);

const reporter = { author: 'statnitee', authorName: 'Statnite', authorBio: 'Recruiting reporter' };
assert.equal(one(run('Wyoming offered 2028 Clear Lake (TX) ATH Terrell Stinson', reporter), 'wyoming').player_name, 'Terrell Stinson');
const hogs = run('Offer from the Hogs a “dream come true” for 2028 wideout from Georgia. #wps First interview @_AkeemCox11_.', reporter,
  { profile: () => ({ name: 'Akeem Cox', bio: 'C/O 2028 WR football' }) });
assert.ok(hogs.status !== 'accepted' || hogs.records.every((r) => r.school_id === 'arkansas'), 'a home state is not the offering school: ' + JSON.stringify(hogs.records));
assert.equal(cleanPersonName('Cornerback Damontae Butler'), 'Damontae Butler');

const namesakes = openLedger([], []);
const sam = { player_name: 'Jordan Lewis', class_year: 2029 };
for (const [id, handle, school] of [['n1', null, 'toledo'], ['n2', 'jlewis', 'akron'], ['n3', null, 'miami'], ['n4', null, 'iowa'], ['n5', null, 'navy']]) {
  upsert(namesakes, { ...sam, player_handle: handle, school_id: school, position: school === 'akron' ? 'OL' : null }, { id, author: 'scout', createdAt: '2026-11-01T00:00:00Z', text: 'offer' }, 0.5);
}
namesakes.players.push({ ...namesakes.players[0] });
mergeDuplicates(namesakes);
const ids = new Set(namesakes.players.map((p) => p.id));
assert.equal(ids.size, namesakes.players.length, 'player ids stay unique');
assert.ok(namesakes.offers.every((o) => ids.has(o.playerId)), 'no offer is left without its player');
assert.equal(namesakes.offers.length, 5);
console.log('ledger integrity assertions passed');
