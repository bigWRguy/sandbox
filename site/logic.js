const DAY = 864e5;
const ORDER = { decommit: 0, commit: 1, signed: 2 };

export function statusOf(events) {
  const sorted = [...events].sort((a, b) => a.at - b.at || ORDER[a.kind] - ORDER[b.kind]);
  let commit = null;
  let signed = null;
  let left = null;
  for (const event of sorted) {
    if (event.kind === 'signed') signed = event;
    else if (event.kind === 'commit') { if (!signed) { commit = event; left = null; } }
    else if (signed) {
      if (event.school === signed.school && event.at - signed.at > 3 * DAY) { signed = null; commit = null; left = event; }
    } else {
      if (commit && commit.school === event.school) commit = null;
      if (!commit) left = event;
    }
  }
  const held = signed || commit;
  if (held) return { state: signed ? 'signed' : 'committed', school: held.school, at: held.at };
  return { state: 'open', school: null, at: left ? left.at : null, left: left ? left.school : null };
}

export const positionGroup = (position) => (position === 'FB' ? 'RB' : position || '');

export const byPlayer = (rows) => {
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row.player)) out.set(row.player, []);
    out.get(row.player).push(row);
  }
  return out;
};

export function bestLevel(offers, level, elite) {
  if (offers.some((o) => elite.has(o.school))) return 'Elite';
  if (offers.some((o) => level(o.school) === 'P4')) return 'Power 4';
  return offers.length ? 'Group of 5 or lower' : '';
}

export function lateMovers({ players, offers, moves, level, elite, now, days = 7, include = () => true }) {
  const since = now - days * DAY;
  const known = byPlayer(offers.filter((o) => o.at <= now));
  const history = moves.filter((m) => m.at <= now);
  const mine = byPlayer(history);
  const lost = new Map();
  for (const item of lostCommits(history)) {
    if (item.at < since) continue;
    const player = players.get(item.player);
    const key = item.school + '|' + positionGroup(player?.position);
    if (!lost.has(key)) lost.set(key, []);
    lost.get(key).push(item);
  }
  const rows = [];
  for (const [id, player] of players) {
    if (!include(player, id)) continue;
    const status = statusOf(mine.get(id) || []);
    if (status.state === 'signed') continue;
    const all = known.get(id) || [];
    const sure = all.filter((o) => !o.unconfirmed);
    const fresh = sure.filter((o) => o.dated && o.at >= since).sort((a, b) => b.at - a.at);
    const reasons = [];
    const first = (type, match) => {
      const held = all.filter(match);
      if (!held.length || held.some((o) => !o.dated)) return;
      const earliest = held.reduce((a, b) => (b.at < a.at ? b : a));
      if (earliest.at >= since && !earliest.unconfirmed) reasons.push({ type, school: earliest.school, at: earliest.at });
    };
    first('elite', (o) => elite.has(o.school));
    first('p4', (o) => level(o.school) === 'P4');
    if (fresh.length) reasons.push({ type: 'offers', count: fresh.length, schools: fresh.map((o) => o.school), at: fresh[0].at });
    for (const move of mine.get(id) || []) {
      if (move.kind === 'decommit' && move.at >= since) reasons.push({ type: 'decommit', school: move.school, at: move.at });
    }
    const group = positionGroup(player.position);
    if (group) {
      for (const school of new Set(sure.map((o) => o.school))) {
        if (status.school === school) continue;
        for (const item of lost.get(school + '|' + group) || []) {
          if (item.player !== id) reasons.push({ type: 'opening', school, who: item.player, how: item.how, at: item.at });
        }
      }
    }
    if (!reasons.length) continue;
    const own = reasons.filter((r) => r.type !== 'opening');
    rows.push({
      id, status, reasons, own: own.length > 0, fresh: fresh.length,
      undated: sure.filter((o) => !o.dated).length,
      at: Math.max(...(own.length ? own : reasons).map((r) => r.at)),
    });
  }
  return rows.sort((a, b) => b.own - a.own || b.at - a.at);
}

export function lostCommits(events) {
  const sorted = [...events].sort((a, b) => a.at - b.at || ORDER[a.kind] - ORDER[b.kind]);
  const held = new Map();
  const lost = [];
  for (const event of sorted) {
    const current = held.get(event.player);
    if (event.kind === 'decommit') {
      lost.push({ school: event.school, player: event.player, at: event.at, how: 'decommit' });
      if (current === event.school) held.delete(event.player);
    } else {
      if (current && current !== event.school) lost.push({ school: current, player: event.player, at: event.at, how: event.kind === 'signed' ? 'signed elsewhere' : 'flipped' });
      held.set(event.player, event.school);
    }
  }
  const seen = new Map();
  for (const item of lost) {
    const key = item.player + '|' + item.school;
    const before = seen.get(key);
    if (!before || item.at - before.at > 21 * DAY) seen.set(key, item);
  }
  return [...seen.values()];
}

export function trendScores(offers, { since, weight }) {
  const out = new Map();
  for (const row of offers) {
    if (row.k === 'x' || row.t < since) continue;
    const item = out.get(row.p) || { score: 0, rows: [] };
    item.score += weight(row.s);
    item.rows.push(row);
    out.set(row.p, item);
  }
  return out;
}
