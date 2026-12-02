import { findSchools, HANDLES } from './resolve/schools.js';

const DAY = 864e5;
export const FEED = 'public recruiting feed';
const TRACKER = new Set([FEED, 'profile-recruiting', '247sports', 'on3-rivals']);
const RECAP_PHRASE = /\b(?:holds?|holding|boasts?|currently\s+(?:has|have))\s+(?:(?:an?|other|additional|several|multiple|more|\d+\+?|d-?1|fbs|college|p4|power\s*4)\s+){0,4}offers?\s+(?:from|at|including)\b|\b(?:additional|other)\s+offers?\b|\boffers\s+(?:also\s+)?include\b/i;

export function recapMention(text, schoolId) {
  const body = String(text || '').normalize('NFKC');
  const match = body.match(RECAP_PHRASE);
  if (!match) return false;
  const before = body.slice(0, match.index);
  return !findSchools(before).some((s) => s.id === schoolId) && ![...before.matchAll(/@([A-Za-z0-9_]+)/g)].some((m) => HANDLES.get(m[1].toLowerCase()) === schoolId);
}

export function settledDate(row) {
  const evidence = [...(row.evidence || [])].filter((e) => e.postedAt).sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  if (!evidence.length) return { at: row.offeredAt || row.at || row.firstSeenAt, kind: 'unknown' };
  const listed = evidence.find((e) => e.dateKind === 'listed');
  let dated = evidence.find((e) => e.dateKind !== 'listed');
  if (!dated || (listed && Date.parse(dated.postedAt) - Date.parse(listed.postedAt) > DAY)) return { at: (listed || evidence[0]).postedAt, kind: 'unknown' };
  if (TRACKER.has(dated.via)) {
    const start = Date.parse(dated.postedAt);
    dated = evidence.find((e) => !TRACKER.has(e.via) && e.dateKind !== 'listed' && Date.parse(e.postedAt) - start <= 3 * DAY) || dated;
  }
  return { at: dated.postedAt, kind: TRACKER.has(dated.via) ? 'tracker' : 'post' };
}

const WRITTEN = /\b(?:official|written)\s+(?:(?:d-?1|division\s*(?:1|i|one)|fbs|full|scholarship|football|athletics?)\s+){0,2}(?:offer|scholarship)\b|\boffer\s+letter\b/i;
const ANNOUNCED_NEW = /\bafter\s+(?:a|an|having)\b[^.!?\n]{0,60}\b(?:conversation|call|talk|visit|camp|practice|chat)|\b(?:first|new)\s+(?:[\w-]+\s+){0,3}offer\b/i;

export function writtenRepost(text, postedAt, classYear) {
  const at = Date.parse(postedAt);
  if (!classYear || !(at >= Date.UTC(classYear - 1, 10, 15, 4) && at < Date.UTC(classYear - 1, 10, 22, 8))) return false;
  const body = String(text || '').normalize('NFKC');
  return WRITTEN.test(body) && !ANNOUNCED_NEW.test(body);
}

export function markUndated(offers, players) {
  const years = new Map(players.map((p) => [p.id, p.classYear]));
  let marked = 0;
  for (const offer of offers) {
    let changed = false;
    for (const item of offer.evidence || []) {
      if (item.dateKind || item.via === FEED) continue;
      const written = writtenRepost(item.text, item.postedAt, years.get(offer.playerId));
      if (!written && !recapMention(item.text, offer.schoolId)) continue;
      item.dateKind = 'listed';
      if (written) item.written = true;
      changed = true;
      marked++;
    }
    if (changed || offer.dateKind === undefined) settleOffer(offer);
  }
  return marked;
}

export function settleOffer(offer) {
  const { at, kind } = settledDate(offer);
  offer.offeredAt = at;
  if (kind === 'post') delete offer.dateKind;
  else offer.dateKind = kind;
  return offer;
}
