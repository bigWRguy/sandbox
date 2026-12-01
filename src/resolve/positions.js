import { findPosition } from '../extract/rules.js';
import { bioPositions, nameKey } from './players.js';
import { cachedProfile } from './profiles.js';

const coarse = (list) => {
  const tally = new Map();
  for (const position of list) tally.set(position, (tally.get(position) || 0) + 1);
  const [best] = [...tally].sort((a, b) => b[1] - a[1]);
  return best && best[1] / list.length >= 2 / 3 ? best[0] : null;
};

export function positionFromText(player, texts, bio) {
  const own = bio ? bioPositions(bio)[0] : null;
  if (own) return own;
  const found = texts.map((text) => bioPositions(String(text).replace(/@[A-Za-z0-9_]+/g, ' '))[0] || findPosition(text)).filter(Boolean);
  return found.length ? coarse(found) : null;
}

export function fillPositions(players, rows, profiles = null, posts = new Map()) {
  const texts = new Map();
  for (const row of rows) {
    if (!texts.has(row.playerId)) texts.set(row.playerId, new Map());
    for (const item of row.evidence || []) if (item.postId) texts.get(row.playerId).set(item.postId, item.text || '');
  }
  let filled = 0;
  for (const player of players) {
    if (player.position) continue;
    const profile = player.handle && profiles ? cachedProfile(profiles, player.handle) : null;
    const same = profile && nameKey(player.name)?.split(' ')[1];
    const bio = player.bio || (same && `${profile.name || ''} ${player.handle}`.toLowerCase().includes(same) ? profile.bio : null);
    const position = positionFromText(player, [...(texts.get(player.id)?.values() || []), ...(posts.get(player.handle) || [])], bio);
    if (!position) continue;
    player.position = position;
    filled++;
  }
  return filled;
}

export function fillListed(players, directory = []) {
  const handles = new Map();
  const names = new Map();
  const add = (map, key, position) => map.set(key, map.has(key) && map.get(key) !== position ? null : position);
  for (const entry of directory) {
    if (entry.handle) add(handles, entry.handle, entry.position);
    const name = nameKey(entry.name);
    if (name) add(names, name + '|' + entry.classYear, entry.position);
  }
  let filled = 0;
  for (const player of players) {
    if (player.position) continue;
    const position = (player.handle && handles.get(player.handle)) || names.get(nameKey(player.name) + '|' + player.classYear);
    if (!position) continue;
    player.position = position;
    filled++;
  }
  return filled;
}
