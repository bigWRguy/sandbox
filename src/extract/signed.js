import { decodeEntities } from '../lib/store.js';
import { signingCycle, signingDays } from '../signing-calendar.js';
import { wrongSport } from './commits.js';
import { resolveCommitTarget } from '../resolve/attribution.js';
import { confirmSchool, verifySchool } from '../resolve/confirm.js';
import { HANDLES, HASHTAGS, byId, findSchools, foreignInstitution, norm } from '../resolve/schools.js';
import { cleanPersonName, looksLikeRecruit, parseBio } from '../resolve/players.js';
import { junkName, repairName } from '../resolve/names.js';
import { findPosition, NEVER_THE_RECRUIT } from './rules.js';

const SCHOOL_HINT = /\bsign(?:s|ed|ing|ee|ees)?\b|[✍✒]|\u{1F4DD}|\u{1F58A}|\u{1F58B}|letter\s+of\s+intent|\bN\.?L\.?I\b|\bNSD\d*\b|signing\s*day|\binked\b|\bofficial(?:ly)?\b|\bwelcome\b/iu;
const SCHOOL_STRICT = /\bsigned\b|\bsignees?\b|✍|letter\s+of\s+intent|\bNLI\b|\binked\b/iu;
const SCHOOL_EXCLUDE = /\bwalk[\s-]?on\b|\bPWO\b|\btransfer(?:s|red|ring)?\b|\bportal\b|\bhir(?:e|ed|es|ing)\b|\bnamed\b[^.!?\n]{0,50}\b(?:coach|coordinator|director)\b|\bwelcome\s+(?:back\b|coach\b)|\bNFL\b|\bpro\s*day\b|\bdraft(?:ed)?\b|\balum\w*|\brookie\b|\bfree\s+agent\b|\bcontract\b|\bextension\b|\bauction\b|\bgiveaway\b|\bautograph\w*|\bsign(?:ed|ing)?[\s-]?ups?\b|\bseason\s+tickets?\b|\bbasketball\b|\bbaseball\b|\bsoftball\b|\bvolleyball\b|\bsoccer\b|\bgolf\b|\btennis\b|\bgymnastics\b|\bswim(?:ming)?\b/i;

const PLAYER_HINT = /\bsigned\b|letter\s+of\s+intent|\bN\.?L\.?I\b|pen\s+to\s+(?:the\s+)?paper|✍|\bofficially\s+(?:an?\s+)?\w+/iu;
const PLAYER_SIGNED = [
  /\b(?:i|i'm|i’m|im|i've|i’ve|i\s+have|i\s+am)\s+(?:(?:just|officially|proudly|now|finally)\s+)*signed\b/i,
  /\b(?:officially|proudly|just)\s+signed\b/i,
  /\bsigned\s+(?:my\s+)?(?:national\s+)?(?:letter\s+of\s+intent|NLI\b|LOI\b|athletics?\s+aid|(?:financial\s+)?aid\s+agreement|scholarship\s+(?:papers|agreement))/i,
  /\bsigned\s+(?:with\b|to\s+(?:play|continue|further)\b|to\s+(?=(?:[Tt]he\s+)?[@#A-Z]))/,
  /(?:^|\n)\W*(?:i(?:t|t's|t’s)\s+(?:is\s+)?official\W+)?signed\b(?!\s+(?:up|jersey|by|a\b|an\b))/i,
  /\bsigned\s*(?:[!‼✍\u{1F4DD}\u{1F512}]|and\s+(?:sealed|official|delivered))/iu,
  /\bpen\s+(?:has\s+)?(?:hit\s+(?:the\s+)?|to\s+(?:the\s+)?)paper\b/i,
];
const NOT_SIGNED = /\b(?:will|won't|gonna|going\s+to|about\s+to|ready\s+to|excited\s+to(?!\s+(?:have|announce\s+(?:that\s+)?i))|can(?:'|’)?t\s+wait\s+to|set\s+to|plan(?:s|ning)?\s+to|looking\s+forward\s+to|waiting\s+to|before|until|if|once|when\s+i|haven(?:'|’)?t|not\s+yet|yet\s+to)\b[^.!?\n]{0,40}\bsign|\bsigned\s+(?:up\b|a\s+(?:contract|deal|nil)|an?\s+(?:nil|deal|agreement\s+with(?!\s+(?:the\s+)?(?:university|@)))|(?:the\s+|a\s+|my\s+first\s+)?(?:jersey|autograph|football|copy|ball)\b)|\bnil\b|\bautograph|\bre-?signed\b|\bsigning\s+(?:tomorrow|next\s+week|on\s+(?:wednesday|thursday|friday|monday|tuesday)\s+(?:at|i))/i;
const ABOUT_OTHERS = /\b(?:my|our)\s+(?:teammate|brother|bro|boy|dawg|guy|cousin|friend|qb|wr|rb)s?\b|\bcongrat\w*|\bproud\s+of\b|\bhe\s+(?:has\s+)?signed\b/i;
const OWN_SIGN = /\b(?:i|i'm|i’m|im|i've|i’ve|i\s+have|i\s+am)\s+(?:(?:just|officially|proudly|now|finally)\s+)*signed\b|\bmy\s+(?:national\s+)?(?:letter|NLI)\b/i;
const LOWER = /\bwalk[\s-]?on\b|\bPWO\b|\bjuco\b|junior\s+college|community\s+college|\bportal\b|\btransfer(?:s|red|ring)?\b|\bNAIA\b|\bNJCAA\b|\bD(?:IV(?:ISION)?\.?\s*)?(?:2|3|II|III)\b/i;
const ORG = new RegExp(NEVER_THE_RECRUIT.source + '|rankings|radar|classic|club|show|podcast', 'i');

const sentences = (text) => text.split(/(?<=[.!?‼])\s+(?=[A-Z@#\d✅\u{1F300}-\u{1FAFF}])|\n+/u).map((s) => s.trim()).filter(Boolean);
const plain = (post) => decodeEntities(post.text || '').normalize('NFKC').replace(/https?:\/\/\S+/g, ' ');

export function signCandidate(post) {
  if (post.isRetweet || /^RT @/.test(post.text || '') || signingCycle(post.createdAt) == null) return false;
  const text = plain(post);
  return HANDLES.has(post.author) ? SCHOOL_HINT.test(text) : PLAYER_HINT.test(text);
}

const reject = (reason, extra = {}) => ({ status: 'rejected', reason, records: [], wants: [], ...extra });
const wait = (reason, wants) => ({ status: 'pending', reason, records: [], wants });

const record = (player, schoolId, voice, attribution, extra = {}) => ({
  playerId: player.id || null, player_name: player.name, player_handle: player.handle || null, class_year: player.classYear,
  position: player.position ?? null, high_school: player.highSchool ?? null, state: player.state ?? null,
  school_id: schoolId, voice, attribution, ...extra,
});

const bare = (name) => norm(name).replace(/\b(?:jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim();

const fromProfile = (handle, profile) => {
  if (!profile?.bio || !looksLikeRecruit(profile.bio, profile.name).ok) return null;
  const name = cleanPersonName(String(profile.name || '').split(/[|•([]/)[0]);
  if (!name || junkName(repairName(name))) return null;
  const info = parseBio([profile.bio, profile.name].filter(Boolean).join(' | '));
  if (!info.classYear) return null;
  return { id: null, name: repairName(name), handle, classYear: info.classYear, position: info.position ?? null, highSchool: info.highSchool ?? null, state: info.state ?? null };
};

function schoolSigning(post, ctx, schoolId, cycle) {
  const text = plain(post);
  if (!(signingDays(post.createdAt) ? SCHOOL_HINT : SCHOOL_STRICT).test(text)) return reject('no_signing_signal');
  if (SCHOOL_EXCLUDE.test(text)) return reject('not_a_recruit_signing');
  const handles = [...new Set([...(post.mentions || []), ...[...text.matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((m) => m[1])].map((h) => String(h).toLowerCase()))]
    .filter((h) => h !== post.author && !HANDLES.has(h) && !ctx.known.has(h));
  const found = new Map();
  const wants = [];
  for (const handle of handles) {
    const player = ctx.playerByHandle(handle);
    if (player) { if (player.classYear === cycle) found.set(player.id, player); continue; }
    const profile = ctx.profile(handle);
    if (profile === undefined) { if (!ORG.test(handle)) wants.push(handle); continue; }
    const fresh = fromProfile(handle, profile);
    if (fresh?.classYear === cycle) found.set('@' + handle, fresh);
  }
  const said = ` ${norm(text)} `;
  for (const player of ctx.linked(schoolId)) {
    if (player.classYear !== cycle) continue;
    const name = bare(player.name);
    if (name.split(' ').length >= 2 && said.includes(` ${name} `)) found.set(player.id, player);
  }
  const all = [...found.values()];
  if (!all.length) return wants.length ? wait('signee_lookup', wants.slice(0, 6)) : reject('no_player_identified');
  const tied = new Set(ctx.linked(schoolId).map((p) => p.id));
  const linked = all.filter((p) => p.id && tied.has(p.id));
  const chosen = linked.length ? linked : all.length === 1 ? all : [];
  if (!chosen.length) return reject('several_unlinked_players');
  const attribution = { targetText: byId.get(schoolId).name, schoolEvidenceType: 'official_account', affiliationSource: 'fbs_handle', check: 'confirmed' };
  return { status: 'accepted', reason: 'official_school', records: chosen.map((p) => record(p, schoolId, 'school', attribution)), wants: wants.slice(0, 6) };
}

function signingSentence(text) {
  return sentences(text).find((sentence) => PLAYER_SIGNED.some((re) => re.test(sentence)) && !NOT_SIGNED.test(sentence) && !/\?\s*$/.test(sentence)) || null;
}

const CLAUSE = /\b(?:signed|signing|(?:letter\s+of\s+intent|NLI|LOI)|aid\s+agreement)\s+(?:(?:my\s+)?(?:national\s+)?(?:letter\s+of\s+intent|NLI|LOI|(?:athletics?\s+|financial\s+)?aid\s+agreement|scholarship(?:\s+papers)?)\s+)?(?:with|to(?:\s+(?:play|continue|further)\b[^.!?\n]{0,70}?\b(?:at|for|with))?|at)\s+(.{2,80})/i;
const CUT = /[.!?,;\n|]|\s[-–—]\s|\bto\s+(?:play|continue|further)\b|\band\b|\btoday\b|\bfootball\s+(?:program\s+)?(?:and|to)\b/i;

function claimedSchool(post, sentence, ctx) {
  const match = sentence.match(CLAUSE);
  if (!match) return null;
  const clause = match[1].split(CUT)[0].trim();
  if (!clause) return null;
  const target = resolveCommitTarget({ ...post, text: clause }, { clause, form: 'object' }, ctx.affiliations);
  if (target.status === 'accepted') return { schoolId: target.schoolId, evidence: target.evidence };
  return /^(?:the\s+)?[@#A-Z]/.test(clause) && foreignInstitution(clause) ? { foreign: true } : null;
}

function referencedSchools(text) {
  const out = new Set();
  for (const m of text.matchAll(/@([A-Za-z0-9_]{2,15})/g)) if (HANDLES.has(m[1].toLowerCase())) out.add(HANDLES.get(m[1].toLowerCase()));
  for (const m of text.matchAll(/#([A-Za-z0-9_]{2,30})/g)) if (HASHTAGS.has(m[1].toLowerCase())) out.add(HASHTAGS.get(m[1].toLowerCase()));
  for (const hit of findSchools(text.replace(/[@#][A-Za-z0-9_]+/g, ' '))) if (hit.id && hit.confidence >= 0.9) out.add(hit.id);
  return [...out];
}

function playerSigning(post, ctx, cycle) {
  const text = plain(post);
  let player = ctx.playerByHandle(post.author);
  if (ctx.known.has(post.author) || (!player && ORG.test(post.author))) return reject('not_a_player');
  if (wrongSport(post)) return reject('other_sport');
  if (LOWER.test(text)) return reject('lower_level_or_transfer');
  if (text.length > 700) return reject('roundup_too_long');
  const commit = player ? ctx.commitOf(player.id) : null;
  const days = signingDays(post.createdAt);
  let sentence = signingSentence(text);
  let soft = false;
  if (!sentence && days && commit && !NOT_SIGNED.test(text)) {
    const nickname = byId.get(commit)?.nickname.replace(/s$/i, '');
    const wrote = /✍/u.test(text) && referencedSchools(text).includes(commit);
    const became = nickname && new RegExp(`\\bofficially\\s+an?\\s+${nickname}`, 'i').test(text);
    if (wrote || became) { sentence = text; soft = true; }
  }
  if (!sentence) return reject('no_signing_statement');
  if (ABOUT_OTHERS.test(text) && !OWN_SIGN.test(text)) return reject('about_someone_else');
  if (!player) {
    const profile = post.authorBio ? { bio: post.authorBio, name: post.authorName } : ctx.profile(post.author);
    if (profile === undefined) return wait('author_lookup', [post.author]);
    player = fromProfile(post.author, profile);
    if (!player) return reject('author_not_a_recruit');
  }
  if (player.classYear !== cycle) return reject('class_not_signing');
  const claim = soft ? null : claimedSchool(post, sentence, ctx);
  if (claim?.foreign) return reject('non_fbs_school');
  let schoolId = claim?.schoolId || null;
  let attribution = claim?.evidence || null;
  if (!schoolId) {
    const named = referencedSchools(text);
    if (commit && (!named.length || named.includes(commit))) {
      schoolId = commit;
      attribution = { targetText: byId.get(commit).name, schoolEvidenceType: named.includes(commit) ? 'school_reference' : 'last_known_commit', affiliationSource: named.includes(commit) ? 'name' : 'commit_ledger' };
    } else if (!commit && named.length === 1) {
      schoolId = named[0];
      attribution = { targetText: byId.get(schoolId).name, schoolEvidenceType: 'school_reference', affiliationSource: 'name' };
    }
  }
  if (!schoolId) return reject('signed_school_unclear');
  const fallback = attribution.schoolEvidenceType === 'last_known_commit';
  if (!fallback && confirmSchool(text, schoolId, 'commit').verdict === 'conflict' && schoolId !== commit) return reject('school_conflict');
  const checked = fallback ? null : verifySchool(text, schoolId, 'commit');
  const sure = schoolId === commit || checked?.check === 'confirmed';
  return { status: 'accepted', reason: 'player_post', wants: [], records: [record(player, schoolId, 'player', { ...attribution, check: sure ? 'confirmed' : 'unconfirmed' })] };
}

export function extractSigned(post, ctx) {
  if (post.isRetweet || /^RT @/.test(post.text || '')) return reject('retweet');
  const cycle = signingCycle(post.createdAt);
  if (cycle == null) return reject('outside_signing_period');
  const official = HANDLES.get(post.author);
  const result = official ? schoolSigning(post, ctx, official, cycle) : playerSigning(post, ctx, cycle);
  if (result.status === 'accepted') result.records = result.records.map((r) => ({ ...r, position: r.position ?? (official && result.records.length === 1 ? findPosition(post.text) : null) }));
  return result;
}
