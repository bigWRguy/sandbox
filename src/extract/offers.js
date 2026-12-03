import { decodeEntities } from '../lib/store.js';
import { classify, findClassYear, findPosition, findReportedName, handleClassYear, maskAwardYears, parseRoundup, NEVER_THE_RECRUIT } from './rules.js';
import { cleanPersonName, looksLikeRecruit, parseBio, nameKey } from '../resolve/players.js';
import { resolveOfferTarget, listedTargets, linkedSchools } from '../resolve/attribution.js';
import { HANDLES, SCHOOLS, findSchools } from '../resolve/schools.js';
import { NOISE_HANDLE, staffVeto, tagsFor } from '../resolve/staff.js';
import { bioVeto } from '../resolve/coachbio.js';
import { verifySchool } from '../resolve/confirm.js';
import { junkName, looksLikePlace, repairName, notFootball, trimTail, trackOffer, OTHER_SPORT_SOURCES } from '../resolve/names.js';

export const OFFER_WORD = /\bofff?er(?:s|d|ed|ing)?\b/i;

export const seniorClass = (at) => {
  const date = new Date(at);
  return date.getUTCFullYear() + (date.getUTCMonth() >= 6 ? 1 : 0);
};

export function offerText(raw) {
  return decodeEntities(String(raw || ''))
    .replace(/\b(from|by|at|with|to|of|the)[ \t]*(?:\r?\n[ \t]*)+/gi, '$1 ')
    .replace(/(?:\u{1F17E}️?|⭕️?)\s*(?=ff(?:er|a))/giu, 'O')
    .normalize('NFKC')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\bAT&T\b/g, 'A&T')
    .replace(/\b(university of)(?:\s+university of)+\b/gi, '$1')
    .replace(/(?<=[A-Za-z])#(?=[A-Za-z])/g, ' #')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const OTHER_SPORT_HANDLE = /@\w*(?:wbb|mbb|_bsb|baseball|softball|soccer|volleyball|_vb\b|wsoc|msoc|wbasketball|mbasketball|basketball|hoops|lacrosse|_lax\b)\w*/i;
const OTHER_SPORT_ICON = /[\u{1F3C0}\u{26BE}\u{1F94E}\u{26BD}\u{1F3D0}]/u;
const HOOPS_POSITION = /\b(?:20\d{2}\s+(?:\d-star\s+)?(?:PG|SG|SF|PF)\b|point\s+guard|shooting\s+guard)|\([A-Z]{2}\)\s+(?:PG|SG|SF|PF|G\/F|F\/C)\s+[A-Z]/;
const HOLDING_COUNT = /\bwith\s+\d{1,3}\s+(?:(?:d-?1|fbs|division\s*(?:1|i|one)|college)\s+)?offers?\b/i;
const WALK_ON = /\b(?:preferred\s+)?walk[\s-]?on\b|\bpwo\b/i;
const OTHER_SPORT = /\b(?:baseball|basketball|softball|soccer|volleyball|lacrosse|hockey|wrestling|golf|tennis|track(?:\s*(?:and|&)\s*field)?|rowing)\s+(?:scholarship\s+)?offer\b|\boffer\s+to\s+play\s+(?:baseball|basketball|softball|soccer|volleyball|lacrosse|hockey|golf)\b|\bflag\s+football\b/i;
const LOWER_LEVEL = /\b(?:d(?:iv(?:ision)?\.?\s*)?(?:2|3|ii|iii)|naia|njcaa|juco|sprint\s+football|prep\s+school)\b\s*(?:football\s+)?(?:scholarship\s+)?offer\b|\boffer\b[^.!?\n]{0,12}\b(?:d2|d3|naia|njcaa)\b/i;
const COLLEGE_PLAYER = /@\w*juco\w*|\b(?:junior|community|jr\.?)\s+college\s+(?:\w+\s+){0,2}?(?:QB|RB|WR|TE|OT|OL|DL|DE|EDGE|LB|CB|DB|ATH|lineman|prospect)\b|\bjunior\s+college\b|\btransfer\s+portal\b|\bin\s+the\s+portal\b|\bgrad(?:uate)?\s+transfer\b|\bjuco\s*(?:bounce\s*back|product|prospect)?\b|\bfull\s+qualifier\b|\bbounce[\s-]?back\b/i;
const NOT_AN_OFFER = /\bto\s+offer\b|\b(?:job|contract|trade|buyout)\s+offer\b|\boffer(?:s|ed)?\s+(?:\$|\d+(?:\.\d+)?\s*(?:million|billion)|free\b|great\b|unique\b|students\b|discounts?\b)/i;
const ASPIRATION = /\b(?:looking|searching|waiting|hoping|praying|grinding|ready|trying|working)\s+(?:hard\s+)?(?:for|on|to\s+(?:get|earn|receive|land))\b[^.!?\n]{0,40}\boffers?\b|\b(?:need|needs|deserves?|wants?|would\s+love|dreaming\s+of)\b[^.!?\n]{0,30}\boffers?\b|\b(?:no|zero)\s+(?:d1\s+|college\s+|fbs\s+)?offers?\b|\bwithout\s+(?:an?\s+|any\s+)?offers?\b|\b(?:should|gotta|needs?\s+to|better)\b[^.!?\n]{0,30}\boffer\s+(?:him|her|this|that)\b|\boffer\s+(?:this\s+(?:kid|man|young\s+man|dude|guy)|him\s+now)\b|\boffer\s+would\s+be\b|\bwho(?:'s|\s+is)?\s+(?:going\s+to|gonna)\s+offer\b/i;
const NOT_YET = /\b(?:hasn'?t|haven'?t|has\s+not|have\s+not|yet\s+to|not\s+yet)\b[^.!?\n]{0,40}\boffer|\bif\s+i\s+(?:received?|recieve|got|get|earned?)\b[^.!?\n]{0,40}\boffer/i;
const DATED_EARLIER = /\boffer(?:ed|s)?\b[^.!?\n]{0,90}\b(?:(?:back\s+)?in\s+(?:january|february|march|april|june|july|august)|(?:during|over)\s+the\s+(?:summer|spring)|this\s+past\s+(?:summer|spring))\b/i;
const SEEKING = /\blooking\s+(?:for|to\s+find)\s+(?:an?\s+)?(?:opportunity|chance|home)\b|\bgive\s+me\s+(?:a|an)\s+(?:chance|shot|opportunity)\b/i;
const THROWBACK = /\bthrowback\b|\bon\s+this\s+day\b|\byears?\s+ago\b|\blast\s+(?:year|season|spring|summer|fall|winter)\b|\b(?:previously|already|formerly)\s+(?:had\s+)?offered\b/i;
const COMMIT_EVENT = /\bde-?commit\w*\b|\b(?:committed|commits|commitment|pledged)\s+to\s+(?!the\s+(?:grind|process|work|game|journey)|getting|being|my\b)|\b(?:i'?m|i\s+am)\s+(?:100\s*%\s*)?committed\b|\bflipped\s+(?:to|from|my)\b|\bsigned\s+with\b|\b(?:national\s+)?signing\s+day\b/i;
const RECAP = /\boffer\s*list\b|\bofferlist\b|\boffers\s*(?:so\s+far\s*)?[:\-–—]\s*[#@A-Z]|\boffers\s+include\b|\b(?:\d{1,3}\+?)\s+(?:total\s+|current\s+)?(?:(?:d1|division\s*(?:1|i|one)|fbs|college|p4|power\s*4|d-?1)\s+)?offers\b|\b(?:holds?|boasts?|has|have|with)\s+(?:\w+\s+){0,2}offers\s+(?:from|to|at)\b/i;
const HAS_TO_OFFER = /\bto\s+offer\b/i;

const FRESH_PLURAL = /\b(?:blessed|honou?red|grateful|thankful|excited|humbled|received?|earned)\b[^.!?\n]{0,80}\boffers\s+(?:from|to)\b/i;

const FRESH = [
  /\b(?:blessed|bless|honou?red|humbled|excited|grateful|thankful|happy|proud|thrilled|fortunate|appreciative|glad|ecstatic)\b[^.!?\n]{0,140}\bofff?er(?:ed)?\b/i,
  /\b(?:received|recieved|receive|recieve|earned|earn|got|picked\s+up|landed|secured)\b[^.!?\n]{0,70}\bofff?er\b/i,
  /\bofff?er(?:ed)?\s+(?:from|by|to\s+(?:play|continue|further|attend|join))\b/i,
  /\b(?:after|following)\b[\s\S]{0,170}\bofff?er(?:ed)?\b/i,
  /\b(?:official|first|1st|2nd|3rd|\d{1,2}th|second|third|fourth|fifth|another|new|d-?1|division\s*(?:1|i|one)|fbs|power\s*(?:4|5|four|five)|p4|sec|scholarship|full[\s-]?ride)\s+(?:[\w.]+\s+){0,2}?offer\b/i,
  /\bthank(?:s|\s+you)?\b[^.!?\n]{0,140}\boffer\b/i,
  /\boffer(?:ed)?\s*(?:[!‼]|🙏|🔥|🎩)/iu,
  /\b(?:wo+w+|omg|agtg)\b[\s\S]{0,120}\boffer(?:ed)?\b/i,
  /\boffered\b\s*(?:[!‼.]|$)/i,
  /(?<!\b(?:d1|d-1|division\s*1|fbs|fcs|p4|p5|power\s*[45])\s)\boffered\b\s*\p{Extended_Pictographic}/iu,
];

const POINTS_ELSEWHERE = /\bcongrat\w*\b|\bhis\s+(?:[\w.]+\s+){0,3}offer\b|\bproud\s+of\b|\b(?:my|our)\s+(?:teammate|brother|player|guy|son|dawg|bro|athlete|qb)\b|\boffer\s+alert\b/i;
const THIRD_PARTY = [
  /\b(?:has|have)\s+(?:been\s+)?offered\b/i,
  /\boffered\s+(?:class\s+of\s+)?20\d\d\b/i,
  /\boffers?\s+(?:class\s+of\s+)?20\d\d\b/i,
  /\b(?:received|receives|receiving|picks?\s+up|picked\s+up|lands?|landed|earns?|earned|adds?|added|reports?|reported)\s+(?:an?\s+|his\s+|another\s+|a\s+new\s+)?(?:[\w'’.-]+\s+){0,4}?offer\b/i,
  /(?:^|\n)\W*(?:new\s+)?offer\s*(?:alert|wire)?\s*[:!\-–—🚨]/iu,
  /\boffer\s+alert\b/i,
  /\boffered\s+by\b/i,
];

const FIRST_PERSON = /\b(?:i|i'm|i’m|im|i've|i’ve|ive|my|me|myself)\b|^\W*(?:blessed|agtg|extremely|beyond|truly|so\s+blessed|after|wow|thank|grateful|thankful|honou?red|excited|humbled)/iu;
const MEDIA_BIO = /\b(?:reporter|insider|analyst|journalist|writer|editor|publisher|media|news|network|podcast|magazine|coverage|recruiting\s+(?:service|coordinator|director|analyst|insider|reporter|writer)|scouting\s+service|official\s+(?:x\s+|twitter\s+)?(?:account|page|feed)|head\s+(?:football\s+)?coach|assistant\s+(?:[\w-]+\s+)?coach|(?:offensive|defensive)\s+coordinator|position\s+coach|coach\s+(?:at|@)|athletic\s+director|trainer|agency|booster|fan\s+(?:page|account)|parent\s+of|proud\s+(?:dad|mom|father|mother|parent))\b/i;
const FOOTBALL = /\bfootball\b|🏈|\b(?:QB|RB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH|LS)\b|\b(?:quarterback|running\s+back|wide\s+receiver|tight\s+end|linebacker|cornerback|safety|lineman|long\s+snapper|kicker|punter)\b/;
const FOOTBALL_HANDLE = /@\w*(?:football|fball|ftbl|_?fb)\b/i;

export function authorKind(handle, name, bio, known = new Set()) {
  const h = String(handle || '').toLowerCase();
  if (HANDLES.has(h)) return 'program';
  if (known.has(h)) return 'media';
  if (!bio) return NOISE_HANDLE.test(h) ? 'media' : 'unknown';
  const verdict = looksLikeRecruit(bio, name);
  if (verdict.ok && verdict.signals >= 3) return 'recruit';
  if (MEDIA_BIO.test(bio)) return 'media';
  if (verdict.ok) return 'recruit';
  if (verdict.why === 'different sport' || verdict.why === 'not high-school recruit') return verdict.why;
  if (NOISE_HANDLE.test(h)) return 'media';
  return 'unclear';
}

export function screenOffer(text) {
  if (!OFFER_WORD.test(text)) return 'no_offer_term';
  if (WALK_ON.test(text)) return 'walk_on';
  if (OTHER_SPORT.test(text) || HOOPS_POSITION.test(text) || trackOffer(text)) return 'other_sport';
  const footballSign = /\u{1F3C8}|football/iu.test(text);
  if (!footballSign && (OTHER_SPORT_HANDLE.test(text) || OTHER_SPORT_ICON.test(text))) return 'other_sport';
  if (LOWER_LEVEL.test(text)) return 'lower_level';
  if (COLLEGE_PLAYER.test(text)) return 'college_or_transfer';
  if (ASPIRATION.test(text) || NOT_YET.test(text) || SEEKING.test(text)) return 'aspiration';
  if (THROWBACK.test(text) || DATED_EARLIER.test(text)) return 'old_news';
  const fresh = FRESH.some((re) => re.test(text));
  const announced = /^\W*(?:(?:update|new|breaking)\s*:?\s*)?(?:the\s+university\s+of\s+)?#?[A-Z][\w&.'’]*(?:\s+[A-Z&][\w&.'’]*){0,3}\s+(?:has\s+(?:offered|extended)|offers|extends)\b/.test(text.replace(/^\W+/u, ''));
  if (!announced && NOT_AN_OFFER.test(text) && !(fresh && !HAS_TO_OFFER.test(text)) && !/\b(?:receive|received|earned)\b[^.!?\n]{0,60}\boffer\b/i.test(text)) return 'not_a_scholarship_offer';
  if (COMMIT_EVENT.test(text) && !(fresh && /\b(?:receive|received|recieved|earned)\b/i.test(text))) return 'commitment_post';
  const singular = announced || /\b(?:receive|received|recieved|earned|picked\s+up|landed|announce|blessed|honou?red|grateful|thankful|humbled|excited)\b[^.!?\n]{0,120}\boffer\b(?!s)/i.test(text)
    || /\boffered\s+by\b/i.test(text);
  if ((RECAP.test(text) || HOLDING_COUNT.test(text)) && !singular) return 'recap_of_offers';
  const rules = classify(text);
  if (rules.hardNegative && !singular && /\b(?:previously|already|formerly|had\s+offers?|recent\s+offer|list|among\s+others)\b/i.test(text)) return 'recap_of_offers';
  return null;
}

const isReply = (post, text) => {
  const lead = text.match(/^@([A-Za-z0-9_]{1,15})\b/);
  return !!lead && lead[1].toLowerCase() !== post.author && !HANDLES.has(lead[1].toLowerCase());
};

const profileOf = (ctx, handle) => ctx.profile?.(handle);

export function recruitTags(post, text, known) {
  const names = new Map((post.mentioned || []).map((m) => [String(m.handle || '').toLowerCase(), m.name || null]));
  const handles = [...new Set([...text.matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((m) => m[1].toLowerCase()))];
  return handles.filter((h) => h !== post.author && !HANDLES.has(h) && !known.has(h) && !NEVER_THE_RECRUIT.test(h) && !/coach|recruit|football|_fb$|fb$/i.test(h))
    .map((handle) => ({ handle, name: names.get(handle) || null }));
}

const explicitClass = (text, senior) => {
  const m = maskAwardYears(text).match(/\b(?:class\s+of|class|c\/o|c\/|co)\s*['‘’]?\s*(20\d{2}|\d{2})\b/i)
    || text.match(/(?<![\w\d])['‘’](2[6-9]|3[0-4])\b/);
  if (!m) return null;
  const year = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
  return year >= senior && year <= senior + 5 ? year : null;
};

const reportedClass = (text, senior) => {
  const year = findClassYear(text, senior - 1);
  return year != null && year >= senior && year <= senior + 5 ? year : null;
};

const tidy = (value) => cleanPersonName(String(value || '').split(/[|•(\[]/)[0]) || cleanPersonName(value);

function nameFromHandle(raw) {
  const words = String(raw || '').replace(/\d+/g, ' ').split(/[_\s]+/).filter((w) => w.length > 1);
  return words.length === 2 ? cleanPersonName(words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')) : null;
}

const bioLead = (bio) => {
  const m = String(bio || '').match(/^\s*([A-Z][a-z'’-]+\s+[A-Z][a-zA-Z'’-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*(?:[|•,]|\d)/);
  return m ? cleanPersonName(m[1]) : null;
};

const NAME_NOISE = new Set(['this', 'the', 'yrs', 'old', 'offer', 'offered', 'has', 'is', 'from', 'class', 'football', 'recruit', 'prospect', 'commit',
  ...SCHOOLS.flatMap((s) => s.nickname.toLowerCase().split(' '))]);

const NOT_A_PLAYER = /\b(?:quarterback|cornerback|linebacker|safety|receiver|wideout|lineman|tackle|offensive|defensive|tight|coach|football|recruit(?:s|ing)?|sports|media|scout(?:ing)?|nation|report|network|academy|athletics|all[\s-]state|official)\b|^the\s/i;

export const validPlayerName = (name) => !!name && !!nameKey(name) && !NOT_A_PLAYER.test(name) && !junkName(repairName(name));

export function scrubName(name) {
  const words = [];
  for (const word of String(name || '').split(/\s+/).filter(Boolean)) {
    words.push(word);
    if (/\.$/.test(word) && word.replace(/\./g, '').length > 2 && !/^(?:jr|sr|iii)\.$/i.test(word)) break;
  }
  while (words.length > 2 && NAME_NOISE.has(words[words.length - 1].toLowerCase().replace(/[^a-z]/g, ''))) words.pop();
  return words.join(' ').replace(/(?<![A-Z]|Jr|Sr)\.$/, '');
}

const NOT_A_PERSON = /\b(?:QB|RB|FB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH)\b|\b(?:university|college|state|high|school|football|offer)\b/i;

const AFTER_POSITION = /\b(?:QB|RB|FB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH|LS|K|P|S)(?:\/(?:[A-Z]{1,5}))*(?:\s+(?:commit|prospect|recruit|signee))?\s+((?:[A-Z][a-zA-Z'’.-]+)(?:[ \t]+(?:Jr\.?|Sr\.?|II|III|IV|[A-Z][a-zA-Z'’.-]+)){1,2})(?!\s*\([A-Z]{2}\))/g;

const placeName = (text, name) => {
  const at = text.indexOf(name);
  return at >= 0 && /^\s*(?:\([A-Za-z]{2,4}\.?\)|(?:High School|HS|High)\b)/.test(text.slice(at + name.length));
};

const PLACE_LEAD = /\b(?:out\s+of|from|at|in)\s+(?:the\s+)?$/i;
const placeLead = (text, at) => at > 0 && PLACE_LEAD.test(text.slice(Math.max(0, at - 48), at).replace(/\s+/g, ' '));

export function reportedPlayer(text) {
  const source = String(text || '').split(/\u{1F4F8}|\u{1F4F7}/u)[0].replace(/@[A-Za-z0-9_]+/g, ' ');
  for (const match of source.matchAll(AFTER_POSITION)) {
    if (/\b(?:current|former|alum\w*|same|like|alongside)\b[^.!?\n]{0,40}$/i.test(source.slice(0, match.index))) continue;
    const name = personOnly(trimTail(match[1], source));
    const at = match.index + match[0].lastIndexOf(match[1]);
    if (name && name.includes(' ') && !placeName(source, name) && !placeLead(source, at) && !NOT_A_PLAYER.test(name)) return name;
  }
  const prose = personOnly(trimTail(findReportedName(source) || '', source));
  return prose && !placeName(source, prose) && !placeLead(source, source.indexOf(prose)) ? prose : null;
}

function personOnly(name) {
  const clean = scrubName(name);
  if (!clean || NOT_A_PERSON.test(clean)) return null;
  if (findSchools(clean.split(' ')[0]).some((s) => s.id && s.confidence >= 0.9)) return null;
  return clean;
}

const reject = (reason, extra = {}) => ({ status: 'rejected', reason, records: [], wants: [], ...extra });
const wait = (reason, wants = [], extra = {}) => ({ status: 'pending', reason, records: [], wants, ...extra });

function selfRecord(post, text, ctx, author, senior) {
  const known = ctx.playerByHandle?.(post.author) || null;
  const bio = author.bio || null;
  const display = post.authorName || author.name || '';
  const name = [known?.name, tidy(display), tidy(author.name), bioLead(bio), nameFromHandle(post.authorHandle || post.author)]
    .map((value) => value && repairName(value)).find(validPlayerName) || null;
  if (!validPlayerName(name)) return { reason: 'player_name_unusable' };
  if (notFootball(bio, [text])) return { reason: 'other_sport' };
  const info = parseBio([bio, display].filter(Boolean).join(' | '), senior - 1);
  const stated = explicitClass(text, senior);
  const fromBio = info.classYear ?? null;
  const fromHandle = handleClassYear(post.author, senior - 1);
  let classYear = null;
  let classSource = null;
  if (fromBio != null && fromBio >= senior && fromBio <= senior + 5) { classYear = fromBio; classSource = 'bio'; }
  else if (stated != null) { classYear = stated; classSource = 'post'; }
  else if (fromBio != null && fromBio < senior) return { reason: 'player_already_graduated' };
  else if (fromHandle != null && fromHandle >= senior && fromHandle <= senior + 5) { classYear = fromHandle; classSource = 'handle'; }
  else if (known?.classYear >= senior) { classYear = known.classYear; classSource = 'ledger'; }
  return {
    record: {
      player_name: name,
      player_handle: post.author,
      class_year: classYear,
      class_source: classSource,
      position: info.position ?? known?.position ?? findPosition(text) ?? null,
      high_school: info.highSchool ?? known?.highSchool ?? null,
      state: info.state ?? known?.state ?? null,
      height: info.height ?? null,
      weight: info.weight ?? null,
      author_bio: bio,
      voice: 'player',
    },
  };
}

function matchTag(tags, name, ctx) {
  const key = nameKey(name);
  if (!key) return null;
  const last = key.split(' ')[1];
  const hits = tags.filter((t) => {
    const display = t.name || profileOf(ctx, t.handle)?.name || ctx.playerByHandle?.(t.handle)?.name;
    return (display && nameKey(tidy(display) || '') === key) || t.handle.includes(last.replace(/[^a-z]/g, ''));
  });
  return hits.length === 1 ? hits[0] : null;
}

function thirdRecord(post, text, ctx, senior) {
  const known = ctx.known || new Set();
  const tags = recruitTags(post, text, known);
  const prose = reportedPlayer(text);
  let tag = prose ? matchTag(tags, prose, ctx) : null;
  if (!tag) {
    const unread = tags.filter((t) => profileOf(ctx, t.handle) === undefined && !ctx.playerByHandle?.(t.handle)).map((t) => t.handle);
    if (unread.length) return { reason: 'reporter_player_lookup', wants: unread.slice(0, 4) };
    const players = tags.filter((t) => {
      if (ctx.playerByHandle?.(t.handle)) return true;
      const profile = profileOf(ctx, t.handle);
      return profile && authorKind(t.handle, profile.name, profile.bio, known) === 'recruit';
    });
    if (players.length === 1) tag = players[0];
    else if (players.length > 1 && !prose) return { reason: 'reporter_names_several_players' };
  }
  const ledger = tag ? ctx.playerByHandle?.(tag.handle) || null : null;
  const profile = tag ? profileOf(ctx, tag.handle) || null : null;
  if (tag && profile?.bio && authorKind(tag.handle, profile.name, profile.bio, known) === 'not high-school recruit') return { reason: 'college_or_transfer' };
  const name = ledger?.name || [prose, profile && tidy(profile.name), tag?.name && tidy(tag.name)]
    .map((value) => value && repairName(value)).find((value) => validPlayerName(value) && (tag || !looksLikePlace(value))) || null;
  if (!validPlayerName(name)) return { reason: 'reporter_missing_player_name' };
  const named = !ledger ? ctx.playerByName?.(name) || null : null;
  const info = profile?.bio ? parseBio([profile.bio, profile.name].filter(Boolean).join(' | '), senior - 1) : {};
  const inRange = (year) => year != null && year >= senior && year <= senior + 5;
  let classYear = null;
  let classSource = null;
  if (inRange(info.classYear)) { classYear = info.classYear; classSource = 'bio'; }
  else if (reportedClass(text, senior) != null) { classYear = reportedClass(text, senior); classSource = 'post'; }
  else if (info.classYear != null && info.classYear < senior) return { reason: 'player_already_graduated' };
  else if (inRange(handleClassYear(tag?.handle, senior - 1))) { classYear = handleClassYear(tag.handle, senior - 1); classSource = 'handle'; }
  else if (inRange(ledger?.classYear)) { classYear = ledger.classYear; classSource = 'ledger'; }
  else if (inRange(named?.classYear)) { classYear = named.classYear; classSource = 'ledger'; }
  const position = findPosition(text) ?? info.position ?? ledger?.position ?? named?.position ?? null;
  const football = FOOTBALL.test(`${text} ${profile?.bio || ''}`) || FOOTBALL_HANDLE.test(text) || !!ledger || !!named;
  if (!football) return { reason: 'reporter_missing_football_context' };
  return {
    record: {
      player_name: name,
      player_handle: tag?.handle || named?.handle || null,
      class_year: classYear,
      class_source: classSource,
      position,
      high_school: info.highSchool ?? ledger?.highSchool ?? named?.highSchool ?? null,
      state: info.state ?? ledger?.state ?? named?.state ?? null,
      height: info.height ?? null,
      weight: info.weight ?? null,
      author_bio: profile?.bio || null,
      voice: 'reporter',
    },
  };
}

const coachTags = (post, text, ctx) => [...new Set([...tagsFor({ ...post, text }, ctx.known), ...[...text.matchAll(/@([A-Za-z0-9_]{2,15})/g)]
  .map((m) => m[1].toLowerCase()).filter((h) => /coach|^c[a-z]+_?\d*ol$|hc$/i.test(h) && !HANDLES.has(h))])].filter((h) => h !== post.author);

function verified(post, records) {
  const text = [post.text, post.extra].filter(Boolean).join('\n');
  const checks = new Map();
  const out = [];
  for (const record of records) {
    if (!checks.has(record.school_id)) checks.set(record.school_id, verifySchool(text, record.school_id));
    const result = checks.get(record.school_id);
    if (!result || out.some((r) => r.school_id === result.schoolId && r.player_name === record.player_name)) continue;
    out.push({ ...record, school_id: result.schoolId, attribution: { ...record.attribution, check: result.check,
      ...(result.corrected ? { schoolEvidenceType: 'full_school_name', affiliationSource: 'name' } : {}) } });
  }
  return out;
}

export function extractOffer(post, ctx = {}) {
  const context = { known: new Set(), affiliations: { accounts: {} }, ...ctx };
  const text = offerText([post.text, post.extra].filter(Boolean).join('\n'));
  if (!OFFER_WORD.test(text)) return reject('no_offer_term');
  if (post.isRetweet || /^RT @/.test(text)) return reject('retweet');
  if (OTHER_SPORT_SOURCES.has(String(post.author || '').toLowerCase())) return reject('other_sport');
  const screened = screenOffer(text);
  if (screened) return reject(screened);

  const fresh = FRESH.some((re) => re.test(text));
  const third = THIRD_PARTY.some((re) => re.test(text)) || classify(text).kind === 'reporter_voice';
  const elsewhere = POINTS_ELSEWHERE.test(text);
  const firstPerson = FIRST_PERSON.test(text);
  if (isReply(post, text) && !(fresh && /\b(?:i|i'm|im)\b/i.test(text) && !elsewhere)) return reject('reply');
  if (!fresh && !third && text.length > 220) return reject('no_offer_event');
  if (!fresh && !third && /\?/.test(text)) return reject('question');

  const known = context.known;
  let author = { bio: post.authorBio || null, name: post.authorName || null };
  const lookup = profileOf(context, post.author);
  if (!author.bio && lookup) author = { bio: lookup.bio || null, name: post.authorName || lookup.name || null };
  const kind = authorKind(post.author, author.name, author.bio, known);

  const probe = { ...post, text };
  let target = resolveOfferTarget(probe, context.affiliations);
  const listed = firstPerson && (fresh || FRESH_PLURAL.test(text)) ? listedTargets(probe) : [];
  if (target.status === 'rejected') return reject(target.reason, { target });
  if (target.status !== 'accepted' && listed.length < 2) {
    const tags = coachTags(post, text, context);
    const missing = tags.filter((h) => !context.affiliations.accounts?.[h] && profileOf(context, h) === undefined);
    const mightBePlayer = kind === 'recruit' || kind === 'unknown' || third;
    if (target.reason === 'unresolved_offer_target' && !mightBePlayer) return reject(target.reason, { target });
    return wait(target.reason, missing.slice(0, 4), { target });
  }

  if (kind === 'unknown' && lookup === undefined) return wait('author_lookup', [post.author]);

  const selfShaped = !elsewhere && (
    (kind === 'recruit' && (fresh || text.length <= 220))
    || ((kind === 'unknown' || kind === 'unclear') && fresh && firstPerson));
  const aboutOthers = third && !firstPerson && (/\bhis\b/i.test(text) || recruitTags(post, text, known).length >= 2);
  const useSelf = selfShaped && !aboutOthers && !(third && !firstPerson && recruitTags(post, text, known).length && findReportedName(text));

  if (!useSelf) {
    if (kind === 'different sport' && !third) return reject('other_sport');
    if (kind === 'not high-school recruit' && !third && !elsewhere) return reject('college_or_transfer');
    if (!third && !elsewhere) return reject('no_offer_event');
  }

  const senior = seniorClass(post.createdAt || Date.now());
  const schools = listed.length >= 2 && useSelf ? listed : target.status === 'accepted' ? [target.schoolId] : [];
  if (!schools.length) return wait(target.reason, [], { target });

  const official = [...text.matchAll(/@([A-Za-z0-9_]{2,15})/g)].some((m) => HANDLES.has(m[1].toLowerCase()));
  if (target.status === 'accepted' && target.evidence?.schoolEvidenceType !== 'official_school_tag' && context.staff) {
    const veto = staffVeto(context.staff, probe, target.schoolId, known) || (context.bios && bioVeto(context.bios, probe, target.schoolId, known));
    if (veto) return reject('tagged_staff_of_non_fbs_program', { target });
  }

  let built;
  if (useSelf) {
    built = selfRecord(post, text, context, author, senior);
    if (built.record && !official && !FOOTBALL.test(`${text} ${author.bio || ''}`) && !FOOTBALL_HANDLE.test(text)
      && !context.playerByHandle?.(post.author) && !linkedSchools(coachTags(post, text, context), context.affiliations).length) {
      return reject('player_missing_football_context');
    }
  } else {
    const roundup = parseRoundup(text);
    if (roundup?.length && schools.length === 1) {
      const records = roundup.filter((e) => e.classYear >= senior && e.classYear <= senior + 5).map((e) => ({
        player_name: e.name, player_handle: e.handle ? e.handle.toLowerCase() : null, class_year: e.classYear, class_source: 'post',
        position: e.position, high_school: null, state: null, voice: 'reporter', school_id: schools[0], attribution: target.evidence,
      }));
      if (!records.length) return reject('player_already_graduated');
      const kept = verified(post, records);
      return kept.length ? { status: 'accepted', reason: 'roundup', records: kept, wants: [] } : reject('school_conflict');
    }
    built = thirdRecord(post, text, context, senior);
  }

  if (!built.record) {
    if (built.wants?.length) return wait(built.reason, built.wants);
    return reject(built.reason);
  }
  if (built.record.class_year == null) {
    const handle = built.record.player_handle;
    const wants = handle && profileOf(context, handle) === undefined ? [handle] : [];
    return wait('player_missing_class_year', wants, { target });
  }
  const records = verified(post, schools.map((school_id) => ({
    ...built.record,
    school_id,
    attribution: school_id === target.schoolId ? target.evidence
      : { targetText: '', schoolEvidenceType: 'full_school_name', affiliationSource: 'listed_offer' },
  })));
  if (!records.length) return reject('school_conflict', { blocked: schools.map((schoolId) => ({ schoolId, handle: built.record.player_handle, name: built.record.player_name })) });
  return { status: 'accepted', reason: target.reason || 'listed_offer', records, wants: [] };
}
