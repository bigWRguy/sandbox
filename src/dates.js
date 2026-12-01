const DAY = 864e5;
export const FEED = 'public recruiting feed';

export function settledDate(row) {
  const evidence = [...(row.evidence || [])].filter((e) => e.postedAt).sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  if (!evidence.length) return { at: row.offeredAt || row.at || row.firstSeenAt, kind: 'unknown' };
  const listed = evidence.find((e) => e.dateKind === 'listed');
  let dated = evidence.find((e) => e.dateKind !== 'listed');
  if (!dated || (listed && Date.parse(dated.postedAt) - Date.parse(listed.postedAt) > DAY)) return { at: (listed || evidence[0]).postedAt, kind: 'unknown' };
  if (dated.via === FEED) {
    const start = Date.parse(dated.postedAt);
    dated = evidence.find((e) => e.via !== FEED && e.dateKind !== 'listed' && Date.parse(e.postedAt) - start <= 3 * DAY) || dated;
  }
  return { at: dated.postedAt, kind: dated.via === FEED ? 'tracker' : 'post' };
}

const WRITTEN = /\b(?:official|written)\s+(?:(?:d-?1|division\s*(?:1|i|one)|fbs|full|scholarship|football|athletics?)\s+){0,2}(?:offer|scholarship)\b|\boffer\s+letter\b/i;
const ANNOUNCED_NEW = /\bafter\s+(?:a|an|having)\b[^.!?\n]{0,60}\b(?:conversation|call|talk|visit|camp|practice|chat)|\b(?:first|new)\s+(?:[\w-]+\s+){0,3}offer\b/i;

export function writtenRepost(text, postedAt, classYear) {
  const at = Date.parse(postedAt);
  if (!classYear || !(at >= Date.UTC(classYear - 1, 10, 15, 4) && at < Date.UTC(classYear - 1, 10, 22, 8))) return false;
  const body = String(text || '').normalize('NFKC');
  return WRITTEN.test(body) && !ANNOUNCED_NEW.test(body);
}

export function markWritten(offers, players) {
  const years = new Map(players.map((p) => [p.id, p.classYear]));
  let marked = 0;
  for (const offer of offers) {
    let changed = false;
    for (const item of offer.evidence || []) {
      if (item.dateKind || item.via === FEED || !writtenRepost(item.text, item.postedAt, years.get(offer.playerId))) continue;
      item.dateKind = 'listed';
      item.written = true;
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
