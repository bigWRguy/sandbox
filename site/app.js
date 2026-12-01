import { statusOf, lateMovers, bestLevel, byPlayer } from './logic.js';

const BASE = ['localhost', '127.0.0.1'].includes(location.hostname) ? '' : 'https://raw.githubusercontent.com/bigWRguy/sandbox/main/site/';
const PAGE = 100;
const DAY = 864e5;
const VISIT_GAP = 30 * 60e3;
const FANTASY = ['QB', 'RB', 'FB', 'WR', 'TE', 'ATH'];
const GROUPS = { fantasy: FANTASY, QB: ['QB'], RB: ['RB', 'FB'], WR: ['WR'], TE: ['TE'], ATH: ['ATH'], 'Offensive line': ['OL', 'OT', 'OG', 'IOL', 'C', 'OC', 'LT', 'RT', 'LG', 'RG'], 'Defensive tackle': ['DL', 'DT'], Edge: ['DE', 'EDGE'], LB: ['LB', 'OLB', 'ILB'], 'Defensive back': ['DB', 'CB', 'S', 'SAF'], 'Kicker, punter, snapper': ['K', 'P', 'LS'] };
const COLORS = { SEC: '#e8a13a', B1G: '#4c8fe8', ACC: '#e0605c', B12: '#3dbb74', AAC: '#a173dc', MW: '#d964a8', SBC: '#3aaecb', CUSA: '#c7a52f', MAC: '#38bda6', PAC: '#6f8bd0' };
const KINDS = { c: 'commit', d: 'decommit', s: 'signed' };
const LABEL = { o: 'Offer', c: 'Commit', d: 'Decommit', s: 'Signed' };
const TONE = { o: '', c: 'good', d: 'bad', s: 'best' };
const FILTERS = ['q', 'cls', 'pos', 'school', 'conf', 'state', 'level', 'days', 'reason', 'range', 'kind', 'status', 'sort'];
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
const store = {
  get(key, fallback) { try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch { return fallback; } },
  set(key, value) { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};

let board = null;
let model = null;
let view = 'movers';
let shown = PAGE;
let open = null;
let table = [];
let stars = store.get('ow.stars', {});
let visit = store.get('ow.visit', null);

const senior = () => {
  const made = new Date(board.generatedAt);
  return made.getUTCFullYear() + (made.getUTCMonth() >= 6 ? 1 : 0);
};
const defaults = () => ({ q: '', cls: String(senior()), pos: 'fantasy', school: '', conf: '', state: '', level: '', days: '7', reason: '', range: '168', kind: '', status: '', sort: 'recent' });

const shortDate = (seconds) => {
  const date = new Date(seconds * 1000);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' });
};
const dated = (row) => (row.k === 'x' ? 'date unknown' : shortDate(row.t) + (row.k === 'r' ? ' (tracker date)' : ''));
const ago = (seconds) => {
  const minutes = Math.max(0, (Date.now() / 1000 - seconds) / 60);
  if (minutes < 60) return Math.max(1, Math.round(minutes)) + 'm';
  if (minutes < 1440) return Math.round(minutes / 60) + 'h';
  return Math.round(minutes / 1440) + 'd';
};
const link = (item) => {
  if (!item) return '';
  if (item.i && /^\d+$/.test(item.i)) return 'https://x.com/' + encodeURIComponent(item.a) + '/status/' + item.i;
  try {
    const url = new URL(item.u);
    return url.protocol === 'https:' && /(^|\.)(x\.com|twitter\.com|sticktothemodel\.com|profilefb\.com|commitodds\.com|247sports\.com)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
};
const sourceLink = (item) => {
  const url = link(item);
  if (!url) return '';
  const label = item.i ? '@' + item.a : /x\.com/.test(url) ? 'Bio' : item.a;
  return '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(label) + ' ↗</a>';
};

const schoolName = (id) => board.schools[id]?.[0] || id;
const tier = (id) => board.schools[id]?.[2] || '';
const schoolTag = (id) => '<b style="color:' + (COLORS[board.schools[id]?.[1]] || 'inherit') + '">' + esc(schoolName(id)) + '</b>';
const playerKey = (p) => p.h || p.id;
const size = (p) => [p.ht, p.wt].filter(Boolean).join(' ');
const hometown = (p) => [p.hs, p.st].filter(Boolean).join(', ');
const meta = (p) => [p.p || 'Position not listed', "'" + String(p.c).slice(-2), size(p), hometown(p), p.j ? 'JUCO' : ''].filter(Boolean).map(esc).join(' · ');
const elite = () => model.elite;

function build() {
  const offers = board.offers;
  const commits = board.commits;
  const own = new Map(board.players.map((p, i) => [i, { offers: [], commits: [] }]));
  for (const row of offers) own.get(row.p)?.offers.push(row);
  for (const row of commits) own.get(row.p)?.commits.push(row);
  const asOffer = (o) => ({ player: o.p, school: o.s, at: o.t * 1000, dated: o.k !== 'x', unconfirmed: !!o.u, row: o });
  const asMove = (c) => ({ player: c.p, school: c.s, at: c.t * 1000, kind: KINDS[c.m] });
  const offerRows = offers.map(asOffer);
  const moveRows = commits.map(asMove);
  const status = new Map();
  for (const [id, list] of byPlayer(moveRows)) status.set(id, statusOf(list));
  const keys = new Map();
  board.players.forEach((p, i) => { for (const key of [p.id, ...(p.a || []), p.h]) if (key) keys.set(key, i); });
  const custom = store.get('ow.elite', null);
  model = {
    own, offerRows, moveRows, status, keys,
    elite: new Set((custom || board.elite || []).filter((id) => board.schools[id])),
    players: new Map(board.players.map((p, i) => [i, { position: p.p }])),
  };
}

const visible = (row) => $('all').checked || !row.u;
const offersOf = (i) => model.own.get(i).offers.filter(visible);
const statusFor = (i) => model.status.get(i) || { state: 'open' };
const level = (i) => bestLevel(offersOf(i).map((o) => ({ school: o.s })), tier, elite());
const statusPill = (i) => {
  const s = statusFor(i);
  if (s.state === 'signed') return '<span class="pill best">SIGNED ' + esc(schoolName(s.school)) + '</span>';
  if (s.state === 'committed') return '<span class="pill good">COMMITTED ' + esc(schoolName(s.school)) + '</span>';
  return '<span class="pill">OPEN</span>';
};
const levelPill = (i) => {
  const value = level(i);
  return value && value !== 'Group of 5 or lower' ? '<span class="pill ' + (value === 'Elite' ? 'warn' : '') + '">' + value.toUpperCase() + '</span>' : '';
};
const star = (i) => {
  const on = !!stars[playerKey(board.players[i])];
  return '<button class="star' + (on ? ' on' : '') + '" data-star="' + i + '" aria-pressed="' + on + '" aria-label="Star ' + esc(board.players[i].n) + '">' + (on ? '★' : '☆') + '</button>';
};

const filters = () => Object.fromEntries([...FILTERS.map((id) => [id, $(id).value]), ['all', $('all').checked]]);

function playerMatches(i, f, { schools = true } = {}) {
  const p = board.players[i];
  if (f.cls !== '' && String(p.c) !== f.cls) return false;
  if (f.pos && !GROUPS[f.pos]?.includes(p.p)) return false;
  if (f.state && p.st !== f.state) return false;
  if (!f.level && p.j) return false;
  if (f.level === 'juco' && !p.j) return false;
  const offered = model.own.get(i).offers.filter(visible).map((o) => o.s).concat(model.own.get(i).commits.map((c) => c.s));
  if (schools && f.school && !offered.includes(f.school)) return false;
  if (schools && f.conf && !offered.some((s) => board.schools[s]?.[1] === f.conf)) return false;
  if (f.q) {
    const text = (p.n + ' @' + (p.h || '') + ' ' + (p.hs || '') + ' ' + offered.map(schoolName).join(' ')).toLowerCase();
    if (!f.q.toLowerCase().trim().split(/\s+/).every((word) => text.includes(word))) return false;
  }
  return true;
}

function reasonText(reason) {
  const on = ' · ' + shortDate(reason.at / 1000);
  if (reason.type === 'elite') return 'First elite offer on record: ' + schoolTag(reason.school) + on;
  if (reason.type === 'p4') return 'First Power 4 offer on record: ' + schoolTag(reason.school) + on;
  if (reason.type === 'decommit') return '<span class="bad">Decommitted</span> from ' + schoolTag(reason.school) + on;
  if (reason.type === 'opening') {
    const other = board.players[reason.who];
    return 'Opening: ' + schoolTag(reason.school) + ' lost ' + esc(other.p || '') + ' <a href="#" data-p="' + reason.who + '">' + esc(other.n) + '</a> (' + esc(reason.how === 'decommit' ? 'decommitted' : reason.how) + ')' + on;
  }
  return '';
}

function moverRow(row) {
  const p = board.players[row.id];
  const fresh = offersOf(row.id).filter((o) => !o.u && o.k !== 'x' && o.t * 1000 >= Date.now() - Number($('days').value) * DAY);
  const lines = [];
  for (const type of ['decommit', 'elite', 'p4']) for (const r of row.reasons.filter((x) => x.type === type)) lines.push(reasonText(r));
  if (fresh.length) lines.push(plural(fresh.length, 'new offer') + ': ' + fresh.map((o) => schoolTag(o.s) + ' <span class="dim">' + esc(dated(o)) + '</span>').join(', '));
  const openings = row.reasons.filter((x) => x.type === 'opening').sort((a, b) => b.at - a.at);
  for (const r of openings.slice(0, 2)) lines.push(reasonText(r));
  if (openings.length > 2) lines.push('<span class="dim">' + plural(openings.length - 2, 'more opening') + '</span>');
  return '<div class="row" data-p="' + row.id + '">' + star(row.id) + '<div class="body"><div class="top"><button class="name" data-p="' + row.id + '">' + esc(p.n) + '</button>' + statusPill(row.id) + levelPill(row.id) + '</div>'
    + '<div class="meta">' + meta(p) + ' · ' + plural(offersOf(row.id).length, 'offer') + ' on record' + (p.sn && p.sn[0] > offersOf(row.id).length ? ', player says ' + p.sn[0] : '') + '</div><ul>' + lines.map((l) => '<li>' + l + '</li>').join('') + '</ul>'
    + (row.undated ? '<div class="meta">' + plural(row.undated, 'offer') + ' with no known date not counted as new</div>' : '') + '</div></div>';
}

function movers(f) {
  const rows = lateMovers({
    players: model.players, offers: model.offerRows, moves: model.moveRows, level: tier, elite: elite(), now: Date.now(), days: Number(f.days),
    include: (player, i) => playerMatches(i, f),
  }).filter((row) => !f.reason || row.reasons.some((r) => r.type === f.reason));
  const groups = [['Changes to the player', rows.filter((r) => r.own)], ['Only an opening: a school that offered them lost a commit at their position', rows.filter((r) => !r.own)]];
  let left = shown;
  let html = '';
  for (const [title, list] of groups) {
    if (!list.length) continue;
    const slice = list.slice(0, Math.max(0, left));
    left -= slice.length;
    if (slice.length) html += '<h2 class="day">' + esc(title) + ' (' + list.length + ')</h2><div class="list">' + slice.map(moverRow).join('') + '</div>';
  }
  const undated = rows.reduce((n, r) => n + r.undated, 0);
  const csv = [['Player', 'Handle', 'Class', 'Position', 'State', 'Status', 'School', 'Reasons', 'Undated offers not counted'],
    ...rows.map((r) => {
      const p = board.players[r.id];
      const s = statusFor(r.id);
      return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.st, s.state, s.school ? schoolName(s.school) : '',
        r.reasons.map((x) => x.type + (x.school ? ' ' + schoolName(x.school) : '') + (x.count ? ' ' + x.count : '') + ' ' + new Date(x.at).toISOString().slice(0, 10)).join('; '), r.undated];
    })];
  const summary = '<b>' + rows.length.toLocaleString() + '</b> unsigned ' + (rows.length === 1 ? 'player' : 'players') + ' with changes since ' + shortDate((Date.now() - Number(f.days) * DAY) / 1000)
    + (undated ? ' · ' + plural(undated, 'offer') + ' with no known date left out of new counts' : '');
  return { html, total: rows.length, summary, csv, empty: 'No unsigned players changed in this window.' };
}

function feed(f) {
  const cutoff = f.range ? Date.now() / 1000 - Number(f.range) * 3600 : 0;
  const match = (row) => playerMatches(row.p, f, { schools: false }) && (!f.school || row.s === f.school) && (!f.conf || board.schools[row.s]?.[1] === f.conf);
  const all = [
    ...(!f.kind || f.kind === 'o' ? board.offers.filter(visible).map((row) => ({ ...row, m: 'o' })) : []),
    ...board.commits.filter((row) => !f.kind || row.m === f.kind),
  ].filter(match);
  const skipped = cutoff ? all.filter((r) => r.k === 'x' && r.t >= cutoff).length : 0;
  const rows = all.filter((r) => !cutoff || (r.t >= cutoff && r.k !== 'x')).sort((a, b) => b.t - a.t);
  let html = '';
  let day = '';
  for (const row of rows.slice(0, shown)) {
    const p = board.players[row.p];
    const label = new Date(row.t * 1000).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    if (label !== day) { html += (day ? '</div>' : '') + '<h2 class="day">' + esc(label) + '</h2><div class="list">'; day = label; }
    html += '<div class="row" data-p="' + row.p + '">' + star(row.p) + '<div class="body"><div class="top"><button class="name" data-p="' + row.p + '">' + esc(p.n) + '</button><span class="pill ' + TONE[row.m] + '">' + LABEL[row.m].toUpperCase() + '</span>' + schoolTag(row.s)
      + (row.f ? '<span class="dim">from ' + esc(schoolName(row.f)) + '</span>' : '') + (row.u ? '<span class="pill warn">UNCONFIRMED</span>' : '') + '</div>'
      + '<div class="meta">' + meta(p) + ' · ' + esc(row.k === 'x' ? 'date unknown, listed by this day' : row.k === 'r' ? 'tracker date' : ago(row.t) + ' ago') + ' · ' + (row.e || []).slice(0, 1).map(sourceLink).join('') + '</div></div></div>';
  }
  if (day) html += '</div>';
  const people = new Set(rows.map((r) => r.p)).size;
  const csv = [['Player', 'Handle', 'Class', 'Position', 'State', 'Event', 'School', 'Date', 'Date source', 'Source'],
    ...rows.map((r) => { const p = board.players[r.p]; return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.st, LABEL[r.m], schoolName(r.s), r.k === 'x' ? '' : new Date(r.t * 1000).toISOString().slice(0, 10), r.k === 'x' ? 'unknown' : r.k === 'r' ? 'tracker' : 'post', link(r.e?.[0])]; })];
  return { html, total: rows.length, csv, empty: 'Nothing matches.',
    summary: '<b>' + rows.length.toLocaleString() + '</b> events · <b>' + people.toLocaleString() + '</b> players' + (skipped ? ' · ' + plural(skipped, 'undated offer') + ' hidden in this time range' : '') };
}

const latestOf = (i) => Math.max(0, ...offersOf(i).filter((o) => o.k !== 'x').map((o) => o.t), ...model.own.get(i).commits.map((c) => c.t));

function playerRow(i) {
  const p = board.players[i];
  const list = offersOf(i);
  const ranked = [...list].sort((a, b) => elite().has(b.s) - elite().has(a.s) || (tier(b.s) === 'P4') - (tier(a.s) === 'P4') || b.t - a.t);
  const chips = ranked.slice(0, 8).map((o) => '<span class="chip">' + schoolTag(o.s) + '</span>').join('') + (list.length > 8 ? '<span class="chip">+' + (list.length - 8) + '</span>' : '');
  const latest = latestOf(i);
  return '<div class="row" data-p="' + i + '">' + star(i) + '<div class="body"><div class="top"><button class="name" data-p="' + i + '">' + esc(p.n) + '</button>' + statusPill(i) + levelPill(i) + '</div>'
    + '<div class="meta">' + meta(p) + ' · ' + plural(list.length, 'offer') + ' on record, ' + list.filter((o) => tier(o.s) === 'P4').length + ' Power 4' + (p.sn ? ' · says ' + p.sn[0] : '') + (latest ? ' · latest ' + ago(latest) + ' ago' : '') + '</div><div class="chips">' + chips + '</div></div></div>';
}

function players(f) {
  const ids = board.players.map((p, i) => i).filter((i) => {
    if (!playerMatches(i, f)) return false;
    const state = statusFor(i).state;
    return !f.status || (f.status === 'unsigned' ? state !== 'signed' : state === f.status);
  });
  const count = (i) => offersOf(i).length;
  const p4 = (i) => offersOf(i).filter((o) => tier(o.s) === 'P4').length;
  ids.sort((a, b) => (f.sort === 'total' ? count(b) - count(a) : f.sort === 'p4' ? p4(b) - p4(a) : f.sort === 'name' ? board.players[a].n.localeCompare(board.players[b].n) : 0) || latestOf(b) - latestOf(a));
  const csv = [['Player', 'Handle', 'Class', 'Position', 'Height', 'Weight', 'High school', 'State', 'Status', 'Committed or signed school', 'Best level', 'Offers', 'Power 4 offers', 'Stated count', 'Schools'],
    ...ids.map((i) => { const p = board.players[i]; const s = statusFor(i); return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.ht, p.wt, p.hs, p.st, s.state, s.school ? schoolName(s.school) : '', level(i), count(i), p4(i), p.sn?.[0], offersOf(i).map((o) => schoolName(o.s)).join('; ')]; })];
  return { html: ids.length ? '<div class="list gap">' + ids.slice(0, shown).map(playerRow).join('') + '</div>' : '', total: ids.length, csv, empty: 'No players match.', summary: '<b>' + ids.length.toLocaleString() + '</b> players' };
}

const eventsOf = (i) => [...offersOf(i).map((o) => ({ ...o, m: 'o' })), ...model.own.get(i).commits];
const eventKey = (row) => row.m + ':' + row.s + (row.m === 'o' ? '' : ':' + new Date(row.t * 1000).toISOString().slice(0, 10));
const rawEvents = (i) => [...model.own.get(i).offers.map((o) => ({ ...o, m: 'o' })), ...model.own.get(i).commits];

function openVisit() {
  const now = Date.now();
  const fresh = !visit || now - visit.at > VISIT_GAP;
  if (fresh) {
    const since = visit?.at || now;
    for (const entry of Object.values(stars)) entry.base = entry.now || entry.base || [];
    visit = { at: now, since };
  }
  visit.at = now;
  store.set('ow.visit', visit);
}

function track() {
  for (const [key, entry] of Object.entries(stars)) {
    const i = model.keys.get(key);
    if (i == null) continue;
    entry.now = rawEvents(i).map(eventKey);
    entry.base ||= entry.now;
  }
  store.set('ow.stars', stars);
}

function news(i) {
  const entry = stars[playerKey(board.players[i])];
  if (!entry) return { fresh: [], late: [] };
  const seen = new Set(entry.base || []);
  const added = rawEvents(i).filter((row) => !seen.has(eventKey(row)) && visible(row)).sort((a, b) => b.t - a.t);
  const recent = (row) => row.k !== 'x' && row.t * 1000 >= (visit?.since || Date.now()) - 2 * DAY;
  return { fresh: added.filter(recent), late: added.filter((row) => !recent(row)) };
}

const newsCount = () => Object.keys(stars).reduce((n, key) => { const i = model.keys.get(key); return n + (i == null ? 0 : news(i).fresh.length); }, 0);

function starred() {
  const ids = Object.keys(stars).map((key) => model.keys.get(key)).filter((i) => i != null);
  const unique = [...new Set(ids)];
  unique.sort((a, b) => news(b).fresh.length - news(a).fresh.length || latestOf(b) - latestOf(a));
  const item = (row) => '<li><span class="pill ' + TONE[row.m] + '">' + LABEL[row.m].toUpperCase() + '</span> ' + schoolTag(row.s) + ' <span class="dim">' + esc(dated(row)) + '</span></li>';
  const html = unique.map((i) => {
    const { fresh, late } = news(i);
    const p = board.players[i];
    return '<div class="row" data-p="' + i + '">' + star(i) + '<div class="body"><div class="top"><button class="name" data-p="' + i + '">' + esc(p.n) + '</button>' + statusPill(i) + levelPill(i) + '</div><div class="meta">' + meta(p) + '</div>'
      + (fresh.length ? '<div class="since">New since your last visit</div><ul>' + fresh.map(item).join('') + '</ul>' : '')
      + (late.length ? '<div class="since dim">Older, added to the data since your last visit</div><ul>' + late.map(item).join('') + '</ul>' : '')
      + (!fresh.length && !late.length ? '<div class="meta">Nothing new since your last visit</div>' : '') + '</div></div>';
  }).join('');
  const csv = [['Player', 'Handle', 'Class', 'Position', 'Status', 'New since last visit'],
    ...unique.map((i) => { const p = board.players[i]; return [p.n, p.h ? '@' + p.h : '', p.c, p.p, statusFor(i).state, news(i).fresh.map((r) => LABEL[r.m] + ' ' + schoolName(r.s)).join('; ')]; })];
  return { html: unique.length ? '<div class="list gap">' + html + '</div>' : '', total: unique.length, csv, empty: 'Tap ☆ on any player to follow them here. Stars are kept in this browser.',
    summary: '<b>' + unique.length + '</b> starred' + (unique.length ? ' · <button class="btn small" id="seen">Mark all seen</button>' : '') };
}

const VIEWS = { movers, feed, players, starred };

function render() {
  if (!board) return;
  const f = filters();
  const out = VIEWS[view](f);
  table = out.csv;
  $('list').innerHTML = out.html || '<div class="empty">' + esc(out.empty) + '</div>';
  $('summary').innerHTML = out.summary;
  $('more').hidden = out.total <= shown;
  const base = defaults();
  $('clear').hidden = !(FILTERS.some((id) => $(id).value !== base[id]) || f.all);
  for (const id of FILTERS) $(id).classList.toggle('set', $(id).value !== base[id]);
  for (const el of document.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(view);
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', b.dataset.view === view);
  const count = newsCount();
  $('badge').textContent = count ? String(count) : '';
  $('badge').hidden = !count;
  save();
}

function timeline(i) {
  const rows = eventsOf(i).sort((a, b) => (a.k === 'x') - (b.k === 'x') || b.t - a.t);
  return rows.map((row) => {
    const sources = (row.e || []).map(sourceLink).filter(Boolean).join(' · ');
    const when = row.k === 'x' ? 'Date unknown' : shortDate(row.t);
    const note = row.k === 'x' ? ((row.e || []).some((e) => e.k === 'w') ? 'written offer posted ' : 'listed by ') + shortDate(row.t) : row.k === 'r' ? 'tracker date' : '';
    const text = (row.e || []).find((e) => e.t)?.t;
    return '<div class="event"><div class="when">' + esc(when) + (note ? '<small>' + esc(note) + '</small>' : '') + '</div><div><span class="pill ' + TONE[row.m] + '">' + LABEL[row.m].toUpperCase() + '</span> ' + schoolTag(row.s)
      + ' <span class="dim">' + esc(elite().has(row.s) ? 'Elite' : tier(row.s) === 'P4' ? 'Power 4' : '') + '</span>' + (row.u ? ' <span class="pill warn">UNCONFIRMED</span>' : '')
      + '<div class="meta">' + sources + '</div>' + (text ? '<details><summary>Post text</summary><div class="post">' + esc(text) + '</div></details>' : '') + '</div></div>';
  }).join('');
}

function showPlayer(i) {
  const p = board.players[i];
  if (!p) return close();
  open = playerKey(p);
  const list = offersOf(i);
  const sure = model.own.get(i).offers.filter((o) => !o.u).length;
  const loose = model.own.get(i).offers.length - sure;
  const unknown = list.filter((o) => o.k === 'x').length;
  const said = (value) => (value ? value[0] + ({ d1: ' Division I', fbs: ' FBS', p4: ' Power 4' }[value[1]] || '') + ' offers (' + shortDate(value[2]) + (link({ u: value[3] }) || value[3]?.includes('/status/') ? ' <a href="' + esc(value[3]) + '" target="_blank" rel="noopener">source ↗</a>' : '') + ')' : '');
  const status = statusFor(i);
  const facts = [['Position', p.p ? p.p + (p.pc ? ' (from coaches tagged)' : '') : 'Not listed'], ['Class', p.c], ['Size', size(p)], ['High school', p.hs], ['State', p.st],
    ['Status', status.state === 'open' ? 'Open' : (status.state === 'signed' ? 'Signed with ' : 'Committed to ') + schoolName(status.school)], ['Best offer level', level(i) || 'No offer on record'], ['GPA', p.g]]
    .filter(([, v]) => v).map(([k, v]) => '<div class="fact"><span>' + k + '</span>' + esc(v) + '</div>').join('');
  $('panel').innerHTML = '<button class="btn close" id="close">Close</button><h2>' + star(i) + ' ' + esc(p.n) + '</h2><div class="actions">'
    + '<button class="btn small" id="copy">Copy link</button>' + (p.h ? '<a href="https://x.com/' + encodeURIComponent(p.h) + '" target="_blank" rel="noopener">@' + esc(p.h) + ' ↗</a>' : '') + statusPill(i) + (p.j ? '<span class="pill">JUCO</span>' : '') + '</div>'
    + '<div class="facts">' + facts + '</div>'
    + '<div class="counts"><div><b>' + sure + '</b> FBS offers on record' + (loose ? ', plus ' + loose + ' unconfirmed' : '') + (unknown ? ' · ' + unknown + ' with no known date' : '') + '</div>'
    + (p.sn || p.s4 ? '<div>Player has said: ' + [said(p.sn), said(p.s4)].filter(Boolean).join(' · ') + '</div><div class="meta">Their count can include schools below FBS.</div>' : '<div class="meta">No offer count stated by the player.</div>') + '</div>'
    + (p.b ? '<div class="bio">' + esc(p.b) + '</div>' : '')
    + '<h3>Timeline</h3>' + (timeline(i) || '<div class="meta">Nothing on record yet.</div>');
  $('panel').hidden = false;
  $('shade').hidden = false;
  $('panel').scrollTop = 0;
  save();
}

function close() {
  open = null;
  $('panel').hidden = true;
  $('shade').hidden = true;
  save();
}

function editElite() {
  const chosen = elite();
  const names = Object.entries(board.schools).sort((a, b) => chosen.has(b[0]) - chosen.has(a[0]) || a[1][0].localeCompare(b[1][0]));
  $('panel').innerHTML = '<button class="btn close" id="close">Close</button><h2>Elite schools</h2><p class="meta">' + chosen.size + ' selected. Used for “first elite offer” and “best offer level”. Saved in this browser only.</p>'
    + '<div class="actions"><button class="btn small" id="reset">Use the default list</button></div><div class="picker">'
    + names.map(([id, s]) => '<label><input type="checkbox" data-elite="' + id + '"' + (chosen.has(id) ? ' checked' : '') + '> ' + esc(s[0]) + ' <span class="dim">' + esc(s[1]) + '</span></label>').join('') + '</div>';
  open = null;
  $('panel').hidden = false;
  $('shade').hidden = false;
  $('panel').scrollTop = 0;
}

function toggleStar(i) {
  const p = board.players[i];
  const keys = [playerKey(p), p.id, ...(p.a || [])];
  const held = keys.find((key) => stars[key]);
  if (held) for (const key of keys) delete stars[key];
  else { const now = rawEvents(i).map(eventKey); stars[playerKey(p)] = { base: now, now }; }
  store.set('ow.stars', stars);
  const inPanel = open;
  render();
  if (inPanel) showPlayer(model.keys.get(inPanel));
}

function download() {
  const cell = (v) => {
    const text = String(v ?? '');
    return '"' + (/^[=+\-@]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
  };
  const url = URL.createObjectURL(new Blob([table.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'offer-wire-' + view + '-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function save() {
  if (!board) return;
  const base = defaults();
  const params = new URLSearchParams();
  if (view !== 'movers') params.set('view', view);
  for (const id of FILTERS) if ($(id).value !== base[id]) params.set(id, $(id).value);
  if ($('all').checked) params.set('all', '1');
  if (open) params.set('player', open);
  const text = params.toString();
  try { history.replaceState(null, '', text ? '#' + text : location.pathname + location.search); } catch {}
}

function restore() {
  const params = new URLSearchParams(location.hash.slice(1));
  view = Object.hasOwn(VIEWS, params.get('view')) ? params.get('view') : 'movers';
  const base = defaults();
  for (const id of FILTERS) {
    const value = params.has(id) ? params.get(id) : base[id];
    $(id).value = value;
    if ($(id).tagName === 'SELECT' && $(id).value !== value) $(id).value = base[id];
  }
  $('all').checked = params.get('all') === '1';
  if (['conf', 'state', 'level', 'all', 'reason'].some((id) => params.get(id))) more(true);
  const wanted = params.get('player');
  if (wanted) {
    const i = model.keys.get(wanted);
    if (i != null) open = playerKey(board.players[i]);
  }
}

function more(show) {
  $('extra').hidden = !show;
  $('toggle').setAttribute('aria-expanded', show);
  $('toggle').textContent = show ? 'Fewer filters' : 'More filters';
}

function options(id, first, values) {
  const el = $(id);
  const old = el.value;
  el.innerHTML = (first == null ? '' : '<option value="">' + first + '</option>') + values.map(([v, label]) => '<option value="' + esc(v) + '">' + esc(label) + '</option>').join('');
  el.value = old;
}

function fill() {
  const unique = (list) => [...new Set(list.filter(Boolean))].sort();
  options('cls', 'All classes', unique(board.players.map((p) => p.c)).map((c) => [c, 'Class of ' + c]));
  options('pos', 'All positions', Object.keys(GROUPS).map((g) => [g, g === 'fantasy' ? 'QB RB WR TE ATH' : g]));
  options('school', 'All schools', Object.entries(board.schools).map(([id, s]) => [id, s[0]]).sort((a, b) => a[1].localeCompare(b[1])));
  options('conf', 'All conferences', unique(Object.values(board.schools).map((s) => s[1])).map((c) => [c, c]));
  options('state', 'All states', unique(board.players.map((p) => p.st)).map((s) => [s, s]));
}

function health(info) {
  const stamp = Date.parse(info?.generatedAt || board?.generatedAt) / 1000;
  const old = Date.now() / 1000 - stamp > 6 * 3600;
  const off = info && info.searchConfigured === false;
  $('fresh').className = 'fresh ' + (old || off ? 'bad' : 'ok');
  $('fresh').lastElementChild.textContent = 'Updated ' + ago(stamp) + ' ago';
  $('note').hidden = !(old || off);
  $('note').textContent = off ? 'Collection is failing. New offers may be missing.' : old ? 'No update in over 6 hours. New offers may be missing.' : '';
}

async function load() {
  try {
    const stamp = '?t=' + Date.now();
    const [data, info] = await Promise.all([
      fetch(BASE + 'board.json' + stamp, { cache: 'no-store' }),
      fetch(BASE + 'status.json' + stamp, { cache: 'no-store' }).catch(() => null),
    ]);
    if (!data.ok) throw new Error('error ' + data.status);
    const first = !board;
    board = await data.json();
    build();
    fill();
    if (first) { restore(); openVisit(); } else { visit.at = Date.now(); store.set('ow.visit', visit); }
    track();
    health(info && info.ok ? await info.json() : null);
    const wanted = open;
    render();
    if (wanted && model.keys.has(wanted)) showPlayer(model.keys.get(wanted));
  } catch (error) {
    $('note').hidden = false;
    $('note').textContent = 'Could not load the data (' + error.message + '). It will retry in 5 minutes.';
  }
}

const reset = () => { shown = PAGE; render(); };
for (const id of FILTERS) $(id).addEventListener(id === 'q' ? 'input' : 'change', reset);
$('all').addEventListener('change', reset);
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { view = b.dataset.view; reset(); } });
$('toggle').addEventListener('click', () => more($('extra').hidden));
$('clear').addEventListener('click', () => { const base = defaults(); for (const id of FILTERS) $(id).value = base[id]; $('all').checked = false; reset(); });
$('more').addEventListener('click', () => { shown += PAGE; render(); });
$('export').addEventListener('click', download);
$('elite').addEventListener('click', editElite);
$('shade').addEventListener('click', close);
document.addEventListener('click', async (e) => {
  const starButton = e.target.closest('[data-star]');
  if (starButton) { toggleStar(Number(starButton.dataset.star)); return; }
  if (e.target.id === 'close') { close(); return; }
  if (e.target.id === 'seen') { for (const entry of Object.values(stars)) entry.base = entry.now; store.set('ow.stars', stars); render(); return; }
  if (e.target.id === 'reset') { store.set('ow.elite', null); build(); render(); editElite(); return; }
  if (e.target.id === 'copy') {
    const url = location.origin + location.pathname + '#player=' + encodeURIComponent(open);
    try { await navigator.clipboard.writeText(url); e.target.textContent = 'Link copied'; } catch { prompt('Copy this link', url); }
    return;
  }
  if (e.target.closest('summary') || e.target.closest('label')) return;
  const anchor = e.target.closest('a');
  if (anchor && !anchor.dataset.p) return;
  const target = e.target.closest('[data-p]');
  if (target) { e.preventDefault(); showPlayer(Number(target.dataset.p)); }
});
document.addEventListener('change', (e) => {
  if (!e.target.dataset.elite) return;
  const chosen = new Set(model.elite);
  if (e.target.checked) chosen.add(e.target.dataset.elite); else chosen.delete(e.target.dataset.elite);
  model.elite = chosen;
  store.set('ow.elite', [...chosen]);
  render();
});
window.addEventListener('hashchange', () => { if (!board) return; restore(); render(); if (open) showPlayer(model.keys.get(open)); else { $('panel').hidden = true; $('shade').hidden = true; } });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('panel').hidden) close(); else if ($('q').value) { $('q').value = ''; reset(); } return; }
  if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); $('q').focus(); }
});
load();
setInterval(load, 5 * 60 * 1000);
