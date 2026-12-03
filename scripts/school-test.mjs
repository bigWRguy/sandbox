import assert from 'node:assert/strict';
import { confirmSchool, verifySchool } from '../src/resolve/confirm.js';
import { junkName, looksLikePlace, repairName, notFootball, trimTail, trackOffer } from '../src/resolve/names.js';
import { fillListed } from '../src/resolve/positions.js';
import { bioPositions, looksLikeRecruit } from '../src/resolve/players.js';
import { extractOffer, reportedPlayer } from '../src/extract/offers.js';

const cases = [
  ['georgia', 'I am Blessed to receive an offer from community Christian college Georgia knights after great conversations with @JWesley_Jr', 'conflict'],
  ['georgia', 'Blessed to receive an offer from Georgia Military College', 'conflict'],
  ['georgia', 'Blessed to receive an offer from Georgia Tech', 'conflict'],
  ['georgia', 'After a great conversation I am blessed to receive an offer from Georgia!', 'confirmed'],
  ['ohio-state', 'THE OHIO STATE OFFERED‼️‼️ @Coach_Hankton @ryandaytime', 'confirmed'],
  ['florida', 'Blessed to receive my 3rd offer by ccc florida #AGTG', 'conflict'],
  ['texas-am', 'Blessed to receive an offer from Texas A&M!!!', 'confirmed'],
  ['mississippi-state', 'Blessed to receive an offer from East Mississippi', 'unclear'],
  ['marshall', 'Blessed to receive an offer from UT Martin', 'conflict'],
  ['ohio', 'I am blessed to receive an offer from Miami University (Ohio)!', 'conflict'],
  ['miami-oh', 'I am blessed to receive an offer from Miami University (Ohio)!', 'confirmed'],
  ['florida', 'Blessed to receive an offer from Florida Atlantic University', 'conflict'],
  ['missouri-state', 'Blessed to receive my first D1 offer from @MSUBearsFB', 'conflict'],
  ['missouri', 'Blessed to receive an offer Missouri! #ag2g', 'confirmed'],
  ['michigan-state', 'Michigan State extends an offer to rising 2028 St. Louis cornerback Tyrell Johnson Jr.', 'confirmed'],
  ['michigan', '#Michigan has offered Orlando (Fla.) The First Academy 2029 DT', 'confirmed'],
  ['ole-miss', '2030 OT Javareon Mack - Rosa Scott HS, MS. Offer - Ole Miss', 'confirmed'],
  ['toledo', '#AGTG Toledo re-offered! @CoachSampson90', 'confirmed'],
  ['texas', '2027 LB RJ Hudson was offered by #Texas in September.', 'confirmed'],
  ['army', 'OTTAWA UNIVERSITY ARIZONA has offered 2027 QB Parker Armstrong! Congrats ARMY!', 'unclear'],
  ['rice', 'After a great phone call with Coach Rice from Kalamazoo I am blessed to receive my first official offer.', 'unclear'],
  ['oregon', 'Class of 2027 Oregon HS (WI) WR @EWilk09 adds a Lake Forest offer.', 'unclear'],
  ['georgia', 'Blessed to receive an offer from Georgia State University', 'conflict'],
  ['georgia', 'Blessed to receive an offer from University of West Georgia', 'conflict'],
  ['washington', 'Blessed to receive an offer from Central Washington University', 'conflict'],
  ['arizona', 'Blessed to receive an offer from Northern Arizona University', 'conflict'],
  ['colorado', 'Blessed to receive an offer from Colorado School of Mines', 'conflict'],
  ['iowa', 'Blessed to receive an offer from Iowa Western', 'conflict'],
  ['kansas', 'Blessed to receive an offer from Kansas Wesleyan', 'conflict'],
  ['kentucky', 'Blessed to receive an offer from Kentucky Christian University', 'conflict'],
  ['houston', 'Blessed to receive an offer from Houston Christian', 'conflict'],
  ['oklahoma', 'Blessed to receive an offer from Southwestern Oklahoma State', 'conflict'],
  ['texas', 'Blessed to receive an offer from East Texas A&M', 'conflict'],
  ['michigan', 'Blessed to receive an offer from Northern Michigan', 'conflict'],
  ['illinois', 'Blessed to receive an offer from Illinois Wesleyan', 'conflict'],
];

for (const [school, text, want] of cases) {
  const got = confirmSchool(text, school).verdict;
  assert.equal(got === 'confirmed', want === 'confirmed', school + ' ' + want + ' got ' + got + ': ' + text);
}

const knights = 'I am Blessed to receive an offer from community Christian college Georgia knights after great conversations with @JWesley_Jr';
assert.equal(verifySchool(knights, 'georgia'), null);
assert.equal(verifySchool('Blessed to receive an offer from Florida Atlantic University', 'florida').schoolId, 'florida-atlantic');
assert.equal(verifySchool('I am blessed to receive an offer from Miami University (Ohio)!', 'ohio').schoolId, 'miami-oh');

const post = (text) => ({ id: '1', author: 'jordanexample', authorName: 'Jordan Example', authorBio: "Class of 2028 | QB | 6'2 190 | Football", text, createdAt: new Date().toISOString() });
for (const text of [knights, 'Blessed to receive an offer from Georgia Military College', 'Blessed to receive my first offer from Alabama ray football']) {
  assert.notEqual(extractOffer(post(text)).status, 'accepted', text);
}
const real = extractOffer(post('Blessed to receive an offer from the University of Georgia! #GoDawgs'));
assert.equal(real.status, 'accepted');
assert.equal(real.records[0].school_id, 'georgia');
assert.equal(real.records[0].attribution.check, 'confirmed');

for (const name of ['AL DT', 'Shadow Creek WR', 'Cambridge High', 'ATH It’s', 'USA TODAY SMG', 'CCC DB']) assert.ok(junkName(repairName(name)), name);
for (const name of ['Fort Wayne', 'Powder Springs', 'Southlake Carroll', 'Orange Beach', 'Baton Rouge']) assert.ok(looksLikePlace(name), name);
for (const name of ['AJ Hodge', 'CJ Jones', 'TK Gaines', 'Michael Hills', 'Zyon Robinson', 'Rex George-Taylor']) assert.ok(!junkName(repairName(name)) && !looksLikePlace(name), name);
assert.equal(repairName('Dante Wade COMMITS'), 'Dante Wade');
assert.equal(repairName('Asa Benjamin. He'), 'Asa Benjamin');
assert.equal(repairName('Newman’s Hendrix Hill'), 'Hendrix Hill');

for (const [bio, want] of [['6’5 310lbs Offensive Linemen', 'OL'], ['6’2 310DT parker high school', 'DT'], ['Southlake Carroll | 6’1 | 283lbs | C/G | 380 bench', 'OL'],
  ['Crean Lutheran, CA / D-tackle / O-line / 6’5', 'DT'], ['Toreign Edmonds Junior Class of 2028 O,D tackle', 'OT'], ['Hybrid Backer, 6’3 230lbs', 'LB'], ['QB1 .. I Hoop Too!', 'QB'],
  ['5’9 170|4.1GPA|2027|Athlete|Football/track', 'ATH']]) assert.equal(bioPositions(bio)[0], want, bio);
assert.equal(bioPositions('2 sport student athlete at Corner Canyon High School').length, 0);

for (const bio of ['Class of 28 | 6\u20195 190 lb | Shooting Guard | 4.0 GPA', 'Southern Force 18u Red Lady Devils \u{1F94E}', 'Michigan Ross MBA 28 | Theater Director']) assert.ok(notFootball(bio, ['Blessed to receive an offer']), bio);
assert.ok(!notFootball('6\u20194 Point Guard | Football | Safety', []));
assert.ok(!notFootball('co/2027 6,0 170 point guard wr/free safety', []));
assert.equal(confirmSchool('I have received my 6th d1 offer from university of Florida #Gobulls', 'florida').verdict, 'unclear');
assert.equal(confirmSchool('Blessed to receive an offer from the University of Florida #GoGators', 'florida').verdict, 'confirmed');
assert.ok(!notFootball('Basketball | Point Guard', ['Blessed to receive an offer from @AuburnFootball']));

const players = [{ name: 'Jaxon Austin', handle: 'jaxon1', classYear: 2028 }, { name: 'Jaylen Smith', classYear: 2027 }];
assert.equal(fillListed(players, [{ name: 'Jaxon Austin', handle: 'jaxon1', classYear: 2028, position: 'TE' }, { name: 'Jaylen Smith', classYear: 2027, position: 'EDGE' }, { name: 'Jaylen Smith', classYear: 2027, position: 'DT' }]), 1);
assert.equal(players[0].position, 'TE');

assert.equal(reportedPlayer('Cincinnati Bearcats offer 2027 3-star Mississippi State DB commit Julian McDonald. McDonald is from Mobile, Alabama, the same area as current Cincy DB Ty Goodwill'), 'Julian McDonald');
assert.equal(reportedPlayer('Oregon offers 2029 WR from Sierra Canyon. @georgewrighster'), null);
assert.equal(reportedPlayer('Texas A&M has offered Villa Park (IL) Willowbrook 2028 OL Liam Pagan #GigEm'), 'Liam Pagan');
assert.equal(reportedPlayer('Oregon offers 2029 WR John Smith from Sierra Canyon.'), 'John Smith');
assert.equal(trimTail('Cortez Jones Westlake', 'Nebraska offers 2028 Atlanta (Ga.) Westlake LB Cortez Jones Westlake is the alma mater'), 'Cortez Jones');
assert.equal(trimTail('Nosiah Davis Alabama', 'Nebraska offers 2028 EDGE Nosiah Davis Alabama and Ole Miss'), 'Nosiah Davis');
assert.equal(trimTail('Antwaun Adams Coley', 'DB Antwaun Adams Coley picks up an offer'), 'Antwaun Adams Coley');
assert.equal(repairName('Merrick Ham Lands'), 'Merrick Ham');
assert.equal(repairName('Kash Olson LINEBACKER'), 'Kash Olson');
assert.ok(junkName(repairName('Commit From Arizona')));
assert.equal(extractOffer({ ...post('2028 Peoria (IL) G Jordan Example has received an offer from Northern Illinois.'), author: 'verbalcommits' }).status, 'rejected');

const scout = extractOffer({ ...post('FIRST OFFER Class of 2030 OL Bex Mason (@BexMason2030) of Providence Day has picked up his first offer from East Carolina'), author: 'sixstarfootball', authorName: 'Six Star', authorBio: 'Class of 2030 OL Football' });
assert.ok(scout.records.every((r) => r.player_name !== 'Six Star'));
assert.equal(trimTail('Cortez Jones Westlake', 'Nebraska offers Atlanta (Ga.) Westlake LB Cortez Jones\nWestlake is the alma mater'), 'Cortez Jones');

assert.equal(confirmSchool('Blessed To Receive a Offer From University Of Southern Miss TGFAO', 'southern-miss').verdict, 'confirmed');
assert.equal(extractOffer({ ...post('After a Conversation with Coach I have received an offer from the University of Alabama at Birmingham'), authorBio: "Class of 2028 | WR | football", authorName: 'Jordan Example' }).records?.[0]?.school_id, 'uab');
assert.ok(looksLikeRecruit("C/O 27 | 6'0 190 | SF Giants Scout Team | 17 D1 Offers @cowboyfb Commit", 'Jordan Example').ok);
assert.ok(junkName('ROUTE RUNNER'));
for (const [said, school] of [
  ['Blessed to receive a offer from Eastern Carolina University', 'east-carolina'],
  ['I am blessed to receive my 1st D1 Offer from The University of Texas at San Antonio!', 'utsa'],
  ['Grateful to receive an offer from University of Colorado Boulder #agtg', 'colorado'],
  ['Grateful to receive a offer from Rice University#GoOwls', 'rice'],
  ['Grateful to receive an offer from The Pennsylvania State University.#GONITTANYLIONS', 'penn-state'],
  ['Grateful to receive an offer from the University of North Carolina Charlotte#agtg', 'charlotte'],
  ['Grateful to receive an offer from Georgia Institute of Technology#agtg', 'georgia-tech'],
  ['Grateful to receive an D1 offer from University of University of Mississippi #agtg', 'ole-miss'],
  ['@HokiesFB offered💪🏿 Thank you @camphil5 and the coaching staff for the opportunity. Grateful!', 'virginia-tech'],
]) assert.deepEqual(extractOffer({ ...post(said), authorBio: 'Class of 2028 | WR | football', authorName: 'Jordan Example' }).records?.map((r) => r.school_id), [school], said);
assert.ok(trackOffer('Blessed to receive an offer from Mississippi State University. Grateful to have a great conversation with the Mississippi State track & field coaching staff'));
assert.ok(trackOffer('Blessed to receive my 1st D1 Offer from university of Oklahoma #BoomerSooner @OU_Athletics @OU_Track'));
assert.ok(!trackOffer('Blessed to receive an offer to play football at Auburn @AuburnTrack'));
assert.ok(!trackOffer('Offer from Auburn! @AuburnFootball @AuburnTrack'));
console.log('school, name and position assertions passed');
