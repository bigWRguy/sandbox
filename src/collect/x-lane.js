const RETRY_MS = 7 * 24 * 3600e3;

export function xLaneState(lane, credentials, nowMs = Date.now()) {
  if (!credentials.length) return { eligible: false, reason: 'no session configured', ids: '' };
  const ids = credentials.map((c) => c.id).sort().join(',');
  if (lane?.refused === ids && nowMs - Date.parse(lane.at) < RETRY_MS) {
    return { eligible: false, reason: `session refused on ${lane.at.slice(0, 10)}; a new session is needed`, ids };
  }
  return { eligible: true, reason: null, ids };
}

export function xLaneAfter(previous, lane, result, nowMs = Date.now()) {
  if (result.ok) return null;
  const refused = (result.errors || []).some((e) => /HTTP (?:401|403|404)|session expired|account challenged/i.test(e));
  return refused ? { refused: lane.ids, at: new Date(nowMs).toISOString(), reason: result.reason } : previous || null;
}
