const POSITION_TOKEN = /(?:^|\s)(?:QB|RB|FB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH|JUCO)(?=\s|$)/;
const TRAILING = /\s+(?:commits|earns|picks|listed|player|profile|for|he|she|visited|top|don['’]t|huskers|cornhuskers|football|all[\s-]state|sophomore|freshman|tackle|guard|lb|linebacker|cornerback|quarterback|defensive back|safety n|safety|lbs|fs|fr|tm|official page|yrs old|lands|it|from|del)$/i;
const LEADING = /^(?:prospect|flex|recruit|athlete|running\s+back|wide\s+receiver|tight\s+end|quarterback|linebacker|cornerback|safety|defensive\s+(?:end|tackle|lineman|back)|offensive\s+(?:tackle|guard|lineman))\.?\s+(?=\S+\s+\S)/i;
const NOT_NAME_WORD = /\b(?:route\s+runner|usa|smg|hasn['’]t|commit|from|wire|today|machine|counsel|high|highschool|school|county|hybrid|tackling|sophomore|prospect|university|college|football|recruiting|sports|media|network|nation|report|athletics)\b/i;
const PLACE_END = /\s(?:city|creek|springs|falls|ranch|village|beach|rapids|gap|central|seminary|academy|prep|moines|rouge)$/i;
const PLACE_START = /^(?:fort|mount|mt\.?|st\.|baton|salt|greater|archbishop|pope|santa|las|rancho|la grange)\s/i;
const PLACES = new Set(['american fork', 'brother rice', 'cypress ranch', 'denton guyer', 'drexel hill', 'fuquay varina', 'gulf shores', 'lake zurich', 'marvin ridge',
  'orange beach', 'trophy club', 'tarpon springs', 'waverly-shell rock', 'warner robins', 'good counsel', 'midwest city', 'southlake carroll', 'missouri state',
  'omaha westside', 'lincoln southeast', 'bassfield mississippi', 'katy cinco ranch', 'rabun gap-nacoochee', 'sandy creek', 'ridge point', 'traverse city', 'poland seminary', 'yea alabama', 'six star', 'five star',
  'villa park', 'sierra canyon', 'mansfield timberview', 'st louis']);

export function repairName(value) {
  let name = String(value || '').replace(/\s+/g, ' ').trim();
  name = name.replace(/(?<=\S)\s*[-–—]\s+.*$/, '').replace(LEADING, '').replace(/^[A-Z][a-z]+['’]s\s+(?=[A-Z]\S+\s+[A-Z])/, '');
  const cut = name.match(/^(\S{2,}\s+[^\s.]{3,})\.\s+\S/);
  if (cut && !/\b(?:jr|sr)$/i.test(cut[1])) name = cut[1];
  while (name.split(' ').length > 2 && TRAILING.test(name)) name = name.replace(TRAILING, '');
  return name.replace(/['’]s$/i, '').trim();
}

export function looksLikePlace(value) {
  const name = String(value || '').trim();
  return PLACES.has(name.toLowerCase()) || PLACE_END.test(name) || PLACE_START.test(name);
}

const STATE_WORDS = new Set(['alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'florida', 'georgia', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maryland', 'michigan', 'minnesota', 'mississippi', 'missouri', 'nebraska', 'ohio', 'oklahoma', 'oregon', 'tennessee', 'texas', 'wisconsin']);

export function trimTail(name, raw = '') {
  const text = String(raw).replace(/\s+/g, ' ');
  let words = String(name || '').split(' ').filter(Boolean);
  while (words.length > 2) {
    const last = words[words.length - 1];
    const bare = last.toLowerCase().replace(/[^a-z]/g, '');
    if (/^(?:jr|sr|ii|iii|iv|v)$/.test(bare)) break;
    const at = text.indexOf(words.join(' '));
    const before = at > 0 ? text.slice(0, at) : '';
    const after = at >= 0 ? text.slice(at + words.join(' ').length) : '';
    const repeated = bare.length > 3 && new RegExp('\\b' + bare + '\\b', 'i').test(before);
    const school = /^\s*(?:HS\b|High School\b)/.test(after);
    const adverb = bare.length >= 8 && bare.endsWith('ly') && /^\s+[a-z]/.test(after);
    if (!(STATE_WORDS.has(bare) || repeated || school || adverb)) break;
    words = words.slice(0, -1);
  }
  return words.join(' ');
}

export function junkName(value) {
  const name = String(value || '').trim();
  if (name.split(/\s+/).filter(Boolean).length < 2) return true;
  return POSITION_TOKEN.test(name) || NOT_NAME_WORD.test(name);
}

const FOOTBALL_SIGN = /football|\u{1F3C8}|@\w*(?:football|fball|_?fb)\b/iu;
const FOOTBALL_POSITION = /\b(?:QB|RB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH)\b/;
const FOOTBALL_WORD = /\b(?:wr|qb|cb|db)\b|\b(?:free|strong)\s+safety\b|\bwide\s+receiver\b|\b(?:quarterback|linebacker|cornerback|lineman)\b/i;
const HOOPS = /\b(?:shooting|point)\s+guard\b|\bEYBL\b/i;
const SOFTBALL = /\u{1F94E}|\bsoftball\b/iu;
const NOT_AN_ATHLETE = /\b(?:MBA|PhD|MAGA)\b/;

export const OTHER_SPORT_SOURCES = new Set(['verbalcommits']);

const TRACK_SIGN = /\btrack\s*(?:&|and|n|\+)\s*field\b|\btrack\s+(?:coach(?:es|ing)?(?:\s+staff)?|program|team|scholarship)\b|#track(?:and|n)?field\b|@\w*track\w*/i;

export const trackOffer = (raw) => {
  const text = String(raw || '').replace(/&amp;/g, '&');
  return TRACK_SIGN.test(text) && !FOOTBALL_SIGN.test(text) && !/@\w*(?:ftbl|ftball)\b/i.test(text) && !FOOTBALL_POSITION.test(text) && !FOOTBALL_WORD.test(text);
};

export function notFootball(bio, texts = []) {
  const about = String(bio || '');
  if (!about || FOOTBALL_POSITION.test(about) || FOOTBALL_WORD.test(about)) return false;
  if (NOT_AN_ATHLETE.test(about)) return true;
  if (SOFTBALL.test(about)) return true;
  return HOOPS.test(about) && ![about, ...texts].some((text) => FOOTBALL_SIGN.test(String(text)));
}
