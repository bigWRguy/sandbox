import fs from 'node:fs';
import path from 'node:path';
import { byId, SCHOOLS } from './resolve/schools.js';
import { tierOf } from './resolve/tiers.js';
import { looksLikeRecruit } from './resolve/players.js';
import { settledDate, FEED } from './dates.js';
import { CONFIG } from './lib/store.js';

const JUCO = /\bjucos?\b|junior college|community college/i;
const KIND = { commit: 'c', decommit: 'd', signed: 's' };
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

const rank = (item) => (item.dateKind === 'listed' ? 2 : item.via === FEED ? 3 : item.attribution?.check === 'confirmed' ? 0 : 1);

const source = (item, first) => clean({
  a: item.author,
  i: item.via === FEED || item.via === 'bio' ? null : item.postId,
  u: item.via === FEED || item.via === 'bio' ? item.url : null,
  d: seconds(item.postedAt),
  k: item.written ? 'w' : item.dateKind === 'listed' ? 'x' : item.via === FEED ? 'r' : null,
  t: first ? tidy(item.text, 280) : null,
});

const evidenceFor = (row) => [...row.evidence]
  .sort((a, b) => rank(a) - rank(b) || new Date(a.postedAt) - new Date(b.postedAt))
  .slice(0, 3)
  .map((item, i) => source(item, i === 0));

export const eliteList = () => {
  try { return JSON.parse(fs.readFileSync(path.join(CONFIG, 'elite.json'), 'utf8')).filter((id) => byId.has(id)); } catch { return []; }
};

const stated = (value) => (value ? [value.n, value.scope, seconds(value.at), value.url || ''] : null);

export function buildBoard(offers, players, commits, generatedAt = new Date().toISOString(), elite = eliteList()) {
  const made = new Date(generatedAt);
  const senior = made.getUTCFullYear() + (made.getUTCMonth() >= 6 ? 1 : 0);
  const index = new Map();
  const list = [];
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
      id: p.id, a: p.mergedIds?.length ? p.mergedIds : null,
      n: cased(p.name), h: p.handle, c: p.classYear, p: p.position, pc: p.positionBy === 'coach', hs: p.highSchool, st: p.state,
      oc: p.otherCommit?.school ? [p.otherCommit.school, p.otherCommit.at ? Math.floor(Date.parse(p.otherCommit.at) / 1000) : null] : null,
      ht: p.height, wt: p.weight, g: p.gpa, b: tidy(p.bio, 240), sn: stated(p.stated), s4: stated(p.statedP4),
      j: juco.has(id) || JUCO.test(`${p.bio || ''} ${p.highSchool || ''}`) || p.classYear < senior
        || (!!p.bio && looksLikeRecruit(p.bio, p.name).why === 'not high-school recruit'),
    }));
    return index.get(id);
  };
  const rows = (items, extra) => items.flatMap((row) => {
    const p = place(row.playerId);
    if (p == null || !byId.has(row.schoolId)) return [];
    const date = settledDate(row);
    return [clean({
      p, s: row.schoolId, t: seconds(date.at), k: date.kind === 'tracker' ? 'r' : date.kind === 'unknown' ? 'x' : null, ...extra(row),
      e: evidenceFor(row),
    })];
  }).sort((a, b) => b.t - a.t);
  const offerKeys = new Set(offers.map((o) => `${o.playerId}|${o.schoolId}`));
  const implied = [];
  for (const event of commits) {
    const key = `${event.playerId}|${event.schoolId}`;
    if (offerKeys.has(key)) continue;
    offerKeys.add(key);
    implied.push({ playerId: event.playerId, schoolId: event.schoolId, offeredAt: event.at, evidence: event.evidence.map((item) => ({ ...item, dateKind: 'listed' })) });
  }
  const offerRows = [
    ...rows(offers, (row) => ({ u: !row.evidence.some((e) => e.attribution?.check === 'confirmed') })),
    ...rows(implied, () => ({ i: 1 })),
  ].sort((a, b) => b.t - a.t);
  const commitRows = rows(commits, (row) => ({ m: KIND[row.kind], f: row.flipFrom }));
  for (const row of commitRows) {
    if (row.m !== 'd') continue;
    const pair = commitRows.find((c) => c.p === row.p && c.m === 'c' && c.f === row.s && row.t >= c.t && row.t - c.t <= 3 * 86400);
    if (pair) row.t = pair.t;
  }
  const RANK = { s: 0, c: 1, d: 2 };
  commitRows.sort((a, b) => b.t - a.t || (RANK[a.m] ?? 3) - (RANK[b.m] ?? 3));
  const schools = Object.fromEntries([...SCHOOLS].sort((a, b) => a.id.localeCompare(b.id)).map((s) => [s.id, [s.name, s.conference, tierOf(s)]]));
  return { generatedAt, schools, elite, players: list, offers: offerRows, commits: commitRows };
}
