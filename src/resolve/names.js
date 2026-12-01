const POSITION_TOKEN = /(?:^|\s)(?:QB|RB|FB|WR|TE|OT|OG|OL|IOL|DL|DE|DT|EDGE|LB|ILB|OLB|CB|DB|SAF|ATH|JUCO)(?=\s|$)/;
const TRAILING = /\s+(?:commits|earns|picks|listed|player|profile|for|he|she|visited|top|don['’]t|huskers|cornhuskers|football|all[\s-]state|sophomore|freshman|tackle|guard|lb)$/i;
const LEADING = /^(?:prospect|flex|recruit)\.?\s+/i;
const NOT_NAME_WORD = /\b(?:usa|smg|hasn['’]t|wire|today|machine|counsel|high|highschool|school|county|hybrid|tackling|sophomore|prospect|university|college|football|recruiting|sports|media|network|nation|report|athletics)\b/i;
const PLACE_END = /\s(?:city|creek|springs|falls|ranch|village|beach|rapids|gap|central|seminary|academy|prep|moines|rouge)$/i;
const PLACE_START = /^(?:fort|mount|mt\.?|st\.|baton|salt|greater|archbishop|pope|santa|las|rancho|la grange)\s/i;
const PLACES = new Set(['american fork', 'brother rice', 'cypress ranch', 'denton guyer', 'drexel hill', 'fuquay varina', 'gulf shores', 'lake zurich', 'marvin ridge',
  'orange beach', 'trophy club', 'tarpon springs', 'waverly-shell rock', 'warner robins', 'good counsel', 'midwest city', 'southlake carroll', 'missouri state',
  'omaha westside', 'lincoln southeast', 'bassfield mississippi', 'katy cinco ranch', 'rabun gap-nacoochee', 'sandy creek', 'ridge point', 'traverse city', 'poland seminary']);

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

export function notFootball(bio, texts = []) {
  const about = String(bio || '');
  if (!about || FOOTBALL_POSITION.test(about) || FOOTBALL_WORD.test(about)) return false;
  if (NOT_AN_ATHLETE.test(about)) return true;
  if (SOFTBALL.test(about)) return true;
  return HOOPS.test(about) && ![about, ...texts].some((text) => FOOTBALL_SIGN.test(String(text)));
}
