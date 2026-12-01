import { byId } from './resolve/schools.js';
import { tierOf } from './resolve/tiers.js';
import { looksLikeRecruit } from './resolve/players.js';
import { statusOf } from '../site/logic.js';

const JUCO = /\bjucos?\b|junior college|community college/i;
const FEED = 'public recruiting feed';
const seconds = (iso) => Math.round(Date.parse(iso) / 1000) || 0;
const tidy = (value, size) => String(value || '').replace(/https:\/\/t\.co\/\S+/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, size);
const cased = (name) => {
  const text = String(name || '');
  if (text !== text.toUpperCase() || !/[A-Z]{3}/.test(text)) return text;
  return text.split(' ').map((word) => (word === 'JR' || word === 'SR' ? word[0] + word[1].toLowerCase()
    : word.length <= 2 || /^(?:III|IV)$/.test(word) ? word
      : word.toLowerCase().replace(/(^|['’.-])([a-z])/g, (all, lead, letter) => lead + letter.toUpperCase()))).join(' ');
};
const clean = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value != null && value !== '' && value !== false));

const reported = (row, field) => {
  const post = row.evidence.find((e) => e.via !== FEED && e.postedAt);
  return seconds(post?.postedAt || row.firstSeenAt || row[field]);
};

const rank = (item) => (item.via === FEED ? 2 : item.attribution?.check === 'confirmed' ? 0 : 1);

const source = (item, first) => clean({
  a: item.author,
  i: item.via === FEED ? null : item.postId,
  u: item.via === FEED ? item.url : null,
  t: first ? tidy(item.text, 280) : null,
});

export function buildBoard(offers, players, commits, generatedAt = new Date().toISOString()) {
  const made = new Date(generatedAt);
  const senior = made.getUTCFullYear() + (made.getUTCMonth() >= 6 ? 1 : 0);
  const index = new Map();
  const list = [];
  const used = new Set();
  const byPlayer = new Map(players.map((p) => [p.id, p]));
  const juco = new Set();
  for (const row of [...offers, ...commits]) {
    if (row.evidence.some((e) => JUCO.test(e.text || ''))) juco.add(row.playerId);
  }
  const place = (id) => {
    if (index.has(id)) return index.get(id);
    const p = byPlayer.get(id);
    if (!p || !p.classYear) return null;
    index.set(id, list.length);
    list.push(clean({
      n: cased(p.name), h: p.handle, c: p.classYear, p: p.position, pc: p.positionBy === 'coach', hs: p.highSchool, st: p.state,
      ht: p.height, wt: p.weight, g: p.gpa, b: tidy(p.bio, 240),
      j: juco.has(id) || JUCO.test(`${p.bio || ''} ${p.highSchool || ''}`) || p.classYear < senior
        || (!!p.bio && looksLikeRecruit(p.bio, p.name).why === 'not high-school recruit'),
    }));
    return index.get(id);
  };
  const rows = (items, field, extra) => items.flatMap((row) => {
    const p = place(row.playerId);
    if (p == null || !byId.has(row.schoolId)) return [];
    used.add(row.schoolId);
    return [clean({
      p, s: row.schoolId, t: reported(row, field), ...extra(row),
      e: [...row.evidence].sort((a, b) => rank(a) - rank(b)).slice(0, 4).map((item, i) => source(item, i === 0)),
    })];
  }).sort((a, b) => b.t - a.t);
  const offerRows = rows(offers, 'offeredAt', (row) => ({ u: !row.evidence.some((e) => e.attribution?.check === 'confirmed') }));
  const commitRows = rows(commits, 'at', (row) => ({ d: row.kind === 'decommit', g: row.kind === 'signed', f: row.flipFrom }));
  const moves = new Map();
  for (const row of commits) {
    if (!moves.has(row.playerId)) moves.set(row.playerId, []);
    moves.get(row.playerId).push({ kind: row.kind, school: row.schoolId, at: Date.parse(row.at) });
  }
  for (const [id, events] of moves) {
    if (!index.has(id)) continue;
    const status = statusOf(events);
    if (status.state === 'open') continue;
    Object.assign(list[index.get(id)], { x: status.state === 'signed' ? 's' : 'c', xs: status.school });
    used.add(status.school);
  }
  for (const row of commitRows) if (row.f) used.add(row.f);
  const schools = Object.fromEntries([...used].sort().map((id) => {
    const school = byId.get(id);
    return [id, [school.name, school.conference, tierOf(school)]];
  }));
  return { generatedAt, schools, players: list, offers: offerRows, commits: commitRows };
}
