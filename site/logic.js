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
