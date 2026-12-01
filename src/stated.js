import { decodeEntities } from './lib/store.js';

const WORDS = String.raw`(?:(?:official|total|overall|current|college|collegiate|football|scholarship|full[\s-]?ride|d-?1|d-?i|division\s*(?:1|i|one)|fbs|fcs|p4|p5|power\s*(?:4|5|four|five)|ncaa)\s+){0,3}`;
const ORDINAL = new RegExp(String.raw`(?<![#\d.])\b(\d{1,2})\s*(?:st|nd|rd|th)\s+(${WORDS})offer\b(?!\s*(?:from\s+(?:coach|them)|list))`, 'gi');
const FIRST = new RegExp(String.raw`\bmy\s+(?:very\s+)?first\s+(?:ever\s+)?(${WORDS})offer\b`, 'gi');
const TOTAL = new RegExp(String.raw`(?<![#\d.\/-])\b(\d{1,2})\s*\+?\s*(${WORDS})offers\b`, 'gi');
const LABELLED = new RegExp(String.raw`\b(${WORDS})offers\s*[:=]\s*(\d{1,2})\b(?!\s*(?:st|nd|rd|th|\/|-\d))`, 'gi');
const NOT_MINE = /\b(?:congrat\w*|my\s+(?:teammate|brother|guy)|his)\b/i;
const NOT_TOTAL = /\b(?:new|more|another|additional|these|those|two|both)\s*$/i;

const scopeOf = (words) => {
  const text = String(words || '').toLowerCase();
  if (/p4|p5|power/.test(text)) return 'p4';
  if (/fbs/.test(text)) return 'fbs';
  if (/d-?1|d-?i\b|division/.test(text)) return 'd1';
  return 'all';
};

export function statedCounts(raw) {
  const text = decodeEntities(String(raw || '')).normalize('NFKC').replace(/https?:\/\/\S+/g, ' ').replace(/️?⃣/g, '');
  if (NOT_MINE.test(text)) return [];
  const out = [];
  const add = (n, words) => { if (n >= 1 && n <= 80) out.push({ n, scope: scopeOf(words) }); };
  for (const m of text.matchAll(ORDINAL)) add(Number(m[1]), m[2]);
  for (const m of text.matchAll(FIRST)) add(1, m[1]);
  for (const m of text.matchAll(TOTAL)) if (!NOT_TOTAL.test(text.slice(Math.max(0, m.index - 14), m.index))) add(Number(m[1]), m[2]);
  for (const m of text.matchAll(LABELLED)) add(Number(m[2]), m[1]);
  return out;
}

export function noteStated(player, text, at, url) {
  let changed = false;
  for (const { n, scope } of statedCounts(text)) {
    const slot = scope === 'p4' ? 'statedP4' : 'stated';
    const held = player[slot];
    if (held && (held.n > n || (held.n === n && held.at <= at))) continue;
    player[slot] = { n, scope, at, url };
    changed = true;
  }
  return changed;
}
