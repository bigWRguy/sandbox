import { statusOf, bestLevel, byPlayer } from './logic.js';

const BASE = ['localhost', '127.0.0.1'].includes(location.hostname) ? '' : 'https://raw.githubusercontent.com/bigWRguy/sandbox/main/site/';
const PAGE = 100;
const DAY = 864e5;
const FANTASY = ['QB', 'RB', 'FB', 'WR', 'TE', 'ATH'];
const GROUPS = { fantasy: FANTASY, QB: ['QB'], RB: ['RB', 'FB'], WR: ['WR'], TE: ['TE'], ATH: ['ATH'], 'Offensive line': ['OL', 'OT', 'OG', 'IOL', 'C', 'OC', 'LT', 'RT', 'LG', 'RG'], 'Defensive tackle': ['DL', 'DT'], Edge: ['DE', 'EDGE'], LB: ['LB', 'OLB', 'ILB'], 'Defensive back': ['DB', 'CB', 'S', 'SAF'], 'Kicker, punter, snapper': ['K', 'P', 'LS'] };
const CONF = { SEC: '#e8a13a', B1G: '#4c8fe8', ACC: '#e0605c', B12: '#3dbb74', AAC: '#a173dc', MW: '#d964a8', SBC: '#3aaecb', CUSA: '#c7a52f', MAC: '#38bda6', PAC: '#6f8bd0' };
const KINDS = { c: 'commit', d: 'decommit', s: 'signed' };
const LABEL = { o: 'Offer', c: 'Commit', d: 'Decommit', s: 'Signed' };
const RANGES = [['', 'All'], ['168', '7d'], ['24', '24h'], ['6', '6h'], ['1', '1h']];
const FILTERS = ['q', 'cls', 'pos', 'school', 'conf', 'state', 'level', 'range', 'kind', 'status', 'sort'];
const CHECKS = ['all', 'current'];
const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
const store = {
  get(key, fallback) { try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch { return fallback; } },
  set(key, value) { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};

let board = null;
let model = null;
let view = 'offers';
let shown = PAGE;
let open = null;
let table = [];

const senior = () => {
  const made = new Date(board.generatedAt);
  return made.getUTCFullYear() + (made.getUTCMonth() >= 6 ? 1 : 0);
};
const defaults = () => ({ q: '', cls: String(senior()), pos: 'fantasy', school: '', conf: '', state: '', level: '', range: '168', kind: '', status: '', sort: 'recent' });

const shortDate = (seconds) => {
  const date = new Date(seconds * 1000);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' });
};
const ago = (seconds) => {
  const minutes = Math.max(0, (Date.now() / 1000 - seconds) / 60);
  if (minutes < 60) return Math.max(1, Math.round(minutes)) + 'm';
  if (minutes < 1440) return Math.round(minutes / 60) + 'h';
  return Math.round(minutes / 1440) + 'd';
};
const dayLabel = (seconds) => {
  const date = new Date(seconds * 1000);
  const today = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(date, today)) return 'Today';
  if (same(date, new Date(today.getTime() - DAY))) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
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
const conference = (id) => board.schools[id]?.[1] || '';
const tier = (id) => board.schools[id]?.[2] || '';
const elite = () => model.elite;
const schoolTag = (id) => '<b class="sch" style="color:' + (CONF[conference(id)] || 'var(--text)') + '">' + esc(schoolName(id)) + '</b>';
const levelTag = (id) => (elite().has(id) ? '<span class="lv gold">ELITE</span>' : tier(id) === 'P4' ? '<span class="lv p4">P4</span>' : tier(id) ? '<span class="lv">' + esc(tier(id)) + '</span>' : '');
const sourceTag = (row) => {
  const n = (row.e || []).length;
  if (!n) return '';
  return '<span class="src' + (n > 1 ? ' many' : '') + '">' + (n > 1 ? n + ' sources' : 'single source') + '</span>';
};
const playerKey = (p) => p.h || p.id;
const size = (p) => [p.ht, p.wt].filter(Boolean).join(' ');
const hometown = (p) => [p.hs, p.st].filter(Boolean).join(', ');
const meta = (p) => [p.p || 'Position not listed', "'" + String(p.c).slice(-2), size(p), hometown(p), p.j ? 'JUCO' : ''].filter(Boolean).map(esc).join(' · ');

function build() {
  const own = new Map(board.players.map((p, i) => [i, { offers: [], commits: [] }]));
  for (const row of board.offers) own.get(row.p)?.offers.push(row);
  for (const row of board.commits) own.get(row.p)?.commits.push(row);
  const status = new Map();
  for (const [id, list] of byPlayer(board.commits.map((c) => ({ player: c.p, school: c.s, at: c.t * 1000, kind: KINDS[c.m] })))) status.set(id, statusOf(list));
  const keys = new Map();
  board.players.forEach((p, i) => { for (const key of [p.id, ...(p.a || []), p.h]) if (key) keys.set(key, i); });
  const custom = store.get('ow.elite', null);
  model = { own, status, keys, elite: new Set((custom || board.elite || []).filter((id) => board.schools[id])) };
}

const visible = (row) => $('all').checked || !row.u;
const offersOf = (i) => model.own.get(i).offers.filter(visible);
const statusFor = (i) => model.status.get(i) || { state: 'open' };
const level = (i) => bestLevel(offersOf(i).map((o) => ({ school: o.s })), tier, elite());
const statusTag = (i, always = false) => {
  const s = statusFor(i);
  if (s.state === 'signed') return '<span class="st best">Signed ' + esc(schoolName(s.school)) + '</span>';
  if (s.state === 'committed') return '<span class="st good">Committed ' + esc(schoolName(s.school)) + '</span>';
  const outside = board.players[i].oc;
  if (outside) return '<span class="st warn" title="Committed to a school outside FBS">Committed ' + esc(outside[0]) + ' (not FBS)</span>';
  return always ? '<span class="st">Open</span>' : '';
};
const isCurrent = (row) => {
  const s = statusFor(row.p);
  if (row.m === 'd') return s.state === 'open' && s.left === row.s && s.at === row.t * 1000;
  return (s.state === 'committed' || s.state === 'signed') && s.school === row.s && s.at === row.t * 1000;
};

const filters = () => ({ ...Object.fromEntries(FILTERS.map((id) => [id, $(id).value])), ...Object.fromEntries(CHECKS.map((id) => [id, $(id).checked])) });

function playerMatches(i, f, { schools = true } = {}) {
  const p = board.players[i];
  if (f.cls !== '' && String(p.c) !== f.cls) return false;
  if (f.pos && !GROUPS[f.pos]?.includes(p.p)) return false;
  if (f.state && p.st !== f.state) return false;
  if (!f.level && p.j) return false;
  if (f.level === 'juco' && !p.j) return false;
  const offered = model.own.get(i).offers.filter(visible).map((o) => o.s).concat(model.own.get(i).commits.map((c) => c.s));
  if (schools && f.school && !offered.includes(f.school)) return false;
  if (schools && f.conf && !offered.some((s) => conference(s) === f.conf)) return false;
  if (f.q) {
    const text = (p.n + ' @' + (p.h || '') + ' ' + (p.hs || '') + ' ' + offered.map(schoolName).join(' ')).toLowerCase();
    if (!f.q.toLowerCase().trim().split(/\s+/).every((word) => text.includes(word))) return false;
  }
  return true;
}

const when = (row) => '<div class="t" title="' + esc(row.k === 'x' ? 'Date unknown. Listed by ' + shortDate(row.t) : new Date(row.t * 1000).toLocaleString() + (row.k === 'r' ? ' (date from a tracker)' : '')) + '">' + (row.k === 'x' ? '—' : ago(row.t)) + '</div>';

function nameLine(i, extra = '') {
  const p = board.players[i];
  return '<div class="top1"><button class="name" data-p="' + i + '">' + esc(p.n) + '</button><span class="meta mono">' + meta(p) + '</span>' + extra + '</div>';
}

function alsoLine(i, skip) {
  const others = offersOf(i).filter((o) => o.s !== skip).sort((a, b) => elite().has(b.s) - elite().has(a.s) || (tier(b.s) === 'P4') - (tier(a.s) === 'P4') || b.t - a.t);
  if (!others.length) return '';
  return '<div class="also">Also ' + others.slice(0, 7).map((o) => esc(schoolName(o.s))).join(' · ') + (others.length > 7 ? ' <em>+' + (others.length - 7) + ' more</em>' : '') + '</div>';
}

function offerRow(row) {
  const count = offersOf(row.p).length;
  return '<div class="row" data-p="' + row.p + '">' + when(row) + '<div class="body">' + nameLine(row.p, statusTag(row.p))
    + '<div class="l2">' + schoolTag(row.s) + levelTag(row.s) + '<span class="cf">' + esc(conference(row.s)) + '</span>' + (row.u ? '<span class="st warn">Unconfirmed</span>' : '') + sourceTag(row)
    + (board.players[row.p].h ? '<span class="hd">@' + esc(board.players[row.p].h) + '</span>' : '') + '</div>' + alsoLine(row.p, row.s) + '</div>'
    + '<div class="side"><b>' + count + '</b><small>offers</small></div></div>';
}

function commitRow(row) {
  const stale = !isCurrent(row);
  const badge = '<span class="ev ' + row.m + '">' + LABEL[row.m].toUpperCase() + '</span>';
  const flip = row.m === 'c' && row.f ? '<span class="flip">flip from ' + esc(schoolName(row.f)) + '</span>' : '';
  return '<div class="row' + (stale ? ' stale' : '') + '" data-p="' + row.p + '">' + when(row) + '<div class="body">' + nameLine(row.p)
    + '<div class="l2">' + badge + (row.m === 'd' ? '<span class="dim">from</span>' : '') + schoolTag(row.s) + levelTag(row.s) + '<span class="cf">' + esc(conference(row.s)) + '</span>' + flip + sourceTag(row)
    + (board.players[row.p].h ? '<span class="hd">@' + esc(board.players[row.p].h) + '</span>' : '') + '</div></div>'
    + '<div class="side"><b>' + offersOf(row.p).length + '</b><small>offers</small></div></div>';
}

function grouped(rows, render) {
  let html = '';
  let day = '';
  for (const row of rows.slice(0, shown)) {
    const label = row.k === 'x' ? 'Date unknown' : dayLabel(row.t);
    if (label !== day) { html += '<div class="day">' + esc(label) + '</div>'; day = label; }
    html += render(row);
  }
  return html;
}

const change = (now, before, inverse = false) => {
  if (now === before) return '<span class="d flat">— vs prior 24h</span>';
  const up = now > before;
  const good = inverse ? !up : up;
  return '<span class="d ' + (good ? 'up' : 'down') + '">' + (up ? '▲ +' : '▼ −') + Math.abs(now - before) + ' vs prior 24h</span>';
};
const tile = (label, value, extra = '') => '<div class="tile"><span class="k">' + label + '</span><span class="v">' + value.toLocaleString() + '</span>' + extra + '</div>';
const windowCount = (rows, hours, back = 0) => {
  const now = Date.now() / 1000;
  return rows.filter((r) => r.k !== 'x' && r.t >= now - (back + 1) * hours * 3600 && r.t < now - back * hours * 3600 + (back ? 0 : 1)).length;
};

function offersView(f) {
  const cutoff = f.range ? Date.now() / 1000 - Number(f.range) * 3600 : 0;
  const scoped = board.offers.filter(visible).filter((r) => playerMatches(r.p, f, { schools: false }) && (!f.school || r.s === f.school) && (!f.conf || conference(r.s) === f.conf));
  const skipped = cutoff ? scoped.filter((r) => r.k === 'x' && r.t >= cutoff).length : 0;
  const rows = scoped.filter((r) => !cutoff || (r.t >= cutoff && r.k !== 'x')).sort((a, b) => b.t - a.t);
  const p4 = (list) => list.filter((r) => tier(r.s) === 'P4');
  const people = new Set(rows.map((r) => r.p)).size;
  const stats = tile('Offers · 24h', windowCount(scoped, 24), change(windowCount(scoped, 24), windowCount(scoped, 24, 1)))
    + tile('Power 4 · 24h', windowCount(p4(scoped), 24), change(windowCount(p4(scoped), 24), windowCount(p4(scoped), 24, 1)))
    + tile('Players with offers · 24h', new Set(scoped.filter((r) => r.k !== 'x' && r.t >= Date.now() / 1000 - 86400).map((r) => r.p)).size)
    + tile('Offers on record', scoped.length);
  const csv = [['Player', 'Handle', 'Class', 'Position', 'State', 'School', 'Date', 'Date source', 'Source'],
    ...rows.map((r) => { const p = board.players[r.p]; return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.st, schoolName(r.s), r.k === 'x' ? '' : new Date(r.t * 1000).toISOString().slice(0, 10), r.k === 'x' ? 'unknown' : r.k === 'r' ? 'tracker' : 'post', link(r.e?.[0])]; })];
  return { html: grouped(rows, offerRow), total: rows.length, csv, stats, empty: 'No offers match.', cols: ['Age', 'Player and school', 'Offers'],
    summary: '<b>' + rows.length.toLocaleString() + '</b> offers · <b>' + people.toLocaleString() + '</b> players' + (skipped ? ' · ' + plural(skipped, 'undated offer') + ' hidden in this time range' : '') };
}

function commitsView(f) {
  const cutoff = f.range ? Date.now() / 1000 - Number(f.range) * 3600 : 0;
  const scoped = board.commits.filter((r) => playerMatches(r.p, f, { schools: false }) && (!f.school || r.s === f.school) && (!f.conf || conference(r.s) === f.conf));
  const kind = scoped.filter((r) => !f.kind || r.m === f.kind).filter((r) => !f.current || isCurrent(r));
  const rows = kind.filter((r) => !cutoff || (r.t >= cutoff && r.k !== 'x')).sort((a, b) => b.t - a.t);
  const only = (list, m) => list.filter((r) => r.m === m);
  const people = new Set(rows.map((r) => r.p)).size;
  const state = (name) => board.players.reduce((n, p, i) => n + (playerMatches(i, f, { schools: false }) && statusFor(i).state === name ? 1 : 0), 0);
  const stats = tile('Commits · 24h', windowCount(only(scoped, 'c'), 24), change(windowCount(only(scoped, 'c'), 24), windowCount(only(scoped, 'c'), 24, 1)))
    + tile('Decommits · 24h', windowCount(only(scoped, 'd'), 24), change(windowCount(only(scoped, 'd'), 24), windowCount(only(scoped, 'd'), 24, 1), true))
    + tile('Committed now', state('committed'))
    + tile('Signed', state('signed'));
  const csv = [['Player', 'Handle', 'Class', 'Position', 'State', 'Event', 'School', 'Flip from', 'Date', 'Date source', 'Source'],
    ...rows.map((r) => { const p = board.players[r.p]; return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.st, LABEL[r.m], schoolName(r.s), r.f ? schoolName(r.f) : '', r.k === 'x' ? '' : new Date(r.t * 1000).toISOString().slice(0, 10), r.k === 'x' ? 'unknown' : r.k === 'r' ? 'tracker' : 'post', link(r.e?.[0])]; })];
  return { html: grouped(rows, commitRow), total: rows.length, csv, stats, empty: 'No commitment changes match.', cols: ['Age', 'Player and school', 'Offers'],
    summary: '<b>' + rows.length.toLocaleString() + '</b> events · <b>' + people.toLocaleString() + '</b> players' };
}

const latestOf = (i) => Math.max(0, ...offersOf(i).filter((o) => o.k !== 'x').map((o) => o.t), ...model.own.get(i).commits.map((c) => c.t));

function playerRow(i) {
  const p = board.players[i];
  const list = offersOf(i);
  const ranked = [...list].sort((a, b) => elite().has(b.s) - elite().has(a.s) || (tier(b.s) === 'P4') - (tier(a.s) === 'P4') || b.t - a.t);
  const latest = latestOf(i);
  const p4 = list.filter((o) => tier(o.s) === 'P4').length;
  return '<div class="row" data-p="' + i + '"><div class="t">' + (latest ? ago(latest) : '—') + '</div><div class="body">' + nameLine(i, statusTag(i, true))
    + '<div class="l2"><span class="meta">' + p4 + ' Power 4' + (p.sn ? ' · says ' + p.sn[0] : '') + (p.h ? '' : '') + '</span>' + (p.h ? '<span class="hd">@' + esc(p.h) + '</span>' : '') + '</div>'
    + (ranked.length ? '<div class="also">' + ranked.slice(0, 8).map((o) => esc(schoolName(o.s))).join(' · ') + (ranked.length > 8 ? ' <em>+' + (ranked.length - 8) + ' more</em>' : '') + '</div>' : '') + '</div>'
    + '<div class="side"><b>' + list.length + '</b><small>offers</small></div></div>';
}

function playersView(f) {
  const ids = board.players.map((p, i) => i).filter((i) => {
    if (!playerMatches(i, f)) return false;
    const state = statusFor(i).state;
    return !f.status || (f.status === 'unsigned' ? state !== 'signed' : state === f.status);
  });
  const count = (i) => offersOf(i).length;
  const p4 = (i) => offersOf(i).filter((o) => tier(o.s) === 'P4').length;
  ids.sort((a, b) => (f.sort === 'total' ? count(b) - count(a) : f.sort === 'p4' ? p4(b) - p4(a) : f.sort === 'name' ? board.players[a].n.localeCompare(board.players[b].n) : 0) || latestOf(b) - latestOf(a));
  const of = (name) => ids.filter((i) => statusFor(i).state === name).length;
  const stats = tile('Players', ids.length) + tile('Open', ids.length - of('committed') - of('signed')) + tile('Committed', of('committed')) + tile('Signed', of('signed'));
  const csv = [['Player', 'Handle', 'Class', 'Position', 'Height', 'Weight', 'High school', 'State', 'Status', 'Committed or signed school', 'Best level', 'Offers', 'Power 4 offers', 'Stated count', 'Schools'],
    ...ids.map((i) => { const p = board.players[i]; const s = statusFor(i); return [p.n, p.h ? '@' + p.h : '', p.c, p.p, p.ht, p.wt, p.hs, p.st, s.state, s.school ? schoolName(s.school) : '', level(i), count(i), p4(i), p.sn?.[0], offersOf(i).map((o) => schoolName(o.s)).join('; ')]; })];
  return { html: ids.slice(0, shown).map(playerRow).join(''), total: ids.length, csv, stats, empty: 'No players match.', cols: ['Latest', 'Player', 'Offers'], summary: '<b>' + ids.length.toLocaleString() + '</b> players' };
}

const eventsOf = (i) => [...offersOf(i).map((o) => ({ ...o, m: 'o' })), ...model.own.get(i).commits];

const VIEWS = { offers: offersView, commits: commitsView, players: playersView };

function tape(f) {
  const scope = { cls: f.cls, pos: f.pos, level: f.level, q: '', school: '', conf: '', state: '' };
  const events = [...board.offers.filter(visible).map((r) => ({ ...r, m: 'o' })), ...board.commits]
    .filter((r) => r.k !== 'x' && playerMatches(r.p, scope, { schools: false })).sort((a, b) => b.t - a.t).slice(0, 18);
  if (!events.length) { $('tape').innerHTML = ''; return; }
  const glyph = { o: '＋ OFFER', c: '▲ COMMIT', d: '▼ DECOMMIT', s: '◆ SIGNED' };
  const item = (r) => '<span class="tk" data-p="' + r.p + '"><b class="' + r.m + '">' + glyph[r.m] + '</b> <i>' + esc(board.players[r.p].n) + '</i> ' + esc(board.players[r.p].p || '') + ' · ' + esc(schoolName(r.s)) + ' · ' + ago(r.t) + '</span>';
  const html = events.map(item).join('');
  $('tape').innerHTML = '<div class="track" style="--dur:' + events.length * 7 + 's">' + html + html + '</div>';
}

function render() {
  if (!board) return;
  const f = filters();
  const out = VIEWS[view](f);
  table = out.csv;
  $('list').innerHTML = out.html || '<div class="empty">' + esc(out.empty) + '</div>';
  $('cols').innerHTML = out.cols.map((c) => '<span>' + c + '</span>').join('');
  $('stats').innerHTML = out.stats;
  $('summary').innerHTML = out.summary;
  $('more').hidden = out.total <= shown;
  const base = defaults();
  $('clear').hidden = !(FILTERS.some((id) => $(id).value !== base[id]) || f.all || f.current);
  for (const id of FILTERS) $(id).classList.toggle('set', $(id).value !== base[id]);
  for (const el of document.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(view);
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', b.dataset.view === view);
  for (const b of document.querySelectorAll('#ranges button')) b.setAttribute('aria-pressed', b.dataset.range === f.range);
  tape(f);
  placeDetail();
  save();
}

function timeline(i) {
  const rows = eventsOf(i).sort((a, b) => (a.k === 'x') - (b.k === 'x') || b.t - a.t);
  return rows.map((row) => {
    const sources = (row.e || []).map(sourceLink).filter(Boolean).join(' · ');
    const stamp = row.k === 'x' ? 'Date unknown' : shortDate(row.t);
    const note = row.k === 'x' ? ((row.e || []).some((e) => e.k === 'w') ? 'written offer posted ' : 'listed by ') + shortDate(row.t) : row.k === 'r' ? 'tracker date' : '';
    const text = (row.e || []).find((e) => e.t)?.t;
    return '<div class="event"><div class="when">' + esc(stamp) + (note ? '<small>' + esc(note) + '</small>' : '') + '</div><div><span class="ev ' + row.m + '">' + LABEL[row.m].toUpperCase() + '</span> ' + schoolTag(row.s)
      + ' ' + levelTag(row.s) + (row.u ? ' <span class="st warn">Unconfirmed</span>' : '')
      + '<div class="meta">' + sources + '</div>' + (text ? '<details><summary>Post text</summary><div class="post">' + esc(text) + '</div></details>' : '') + '</div></div>';
  }).join('');
}

function detailHtml(i) {
  const p = board.players[i];
  const list = offersOf(i);
  const sure = model.own.get(i).offers.filter((o) => !o.u).length;
  const loose = model.own.get(i).offers.length - sure;
  const unknown = list.filter((o) => o.k === 'x').length;
  const said = (value) => (value ? value[0] + ({ d1: ' Division I', fbs: ' FBS', p4: ' Power 4' }[value[1]] || '') + ' offers (' + shortDate(value[2]) + (link({ u: value[3] }) || value[3]?.includes('/status/') ? ' <a href="' + esc(value[3]) + '" target="_blank" rel="noopener">source ↗</a>' : '') + ')' : '');
  const status = statusFor(i);
  const facts = [['Position', p.p ? p.p + (p.pc ? ' (from coaches tagged)' : '') : 'Not listed'], ['Class', p.c], ['Size', size(p)], ['High school', p.hs], ['State', p.st],
    ['Status', status.state === 'open' ? (p.oc ? 'Committed to ' + p.oc[0] + ' (not FBS)' : 'Open') : (status.state === 'signed' ? 'Signed with ' : 'Committed to ') + schoolName(status.school)], ['Best offer level', level(i) || 'No offer on record'], ['GPA', p.g]]
    .filter(([, v]) => v).map(([k, v]) => '<div class="fact"><span>' + k + '</span>' + esc(v) + '</div>').join('');
  const ranked = [...list].sort((a, b) => elite().has(b.s) - elite().has(a.s) || (tier(b.s) === 'P4') - (tier(a.s) === 'P4') || b.t - a.t);
  return '<div class="detail-head"><h2>' + esc(p.n) + '</h2><button class="btn small" id="close">Close</button></div><div class="actions">'
    + (p.h ? '<a href="https://x.com/' + encodeURIComponent(p.h) + '" target="_blank" rel="noopener">@' + esc(p.h) + ' ↗</a>' : '') + statusTag(i, true) + (p.j ? '<span class="st">JUCO</span>' : '') + '</div>'
    + '<div class="facts">' + facts + '</div>'
    + '<div class="counts"><div><b>' + sure + '</b> FBS offers on record' + (loose ? ', plus ' + loose + ' unconfirmed' : '') + (unknown ? ' · ' + unknown + ' with no known date' : '') + '</div>'
    + (p.sn || p.s4 ? '<div>Player has said: ' + [said(p.sn), said(p.s4)].filter(Boolean).join(' · ') + '</div><div class="meta">Their count can include schools below FBS.</div>' : '<div class="meta">No offer count stated by the player.</div>') + '</div>'
    + (ranked.length ? '<h3>Offers</h3><div class="offerlist">' + ranked.map((o) => '<span>' + schoolTag(o.s) + '<small>' + (o.k === 'x' ? 'date unknown' : esc(shortDate(o.t))) + '</small></span>').join('') + '</div>' : '')
    + (p.b ? '<div class="bio">' + esc(p.b) + '</div>' : '')
    + '<h3>Timeline</h3>' + (timeline(i) || '<div class="meta">Nothing on record yet.</div>');
}

function placeDetail() {
  for (const el of document.querySelectorAll('.detail')) el.remove();
  if (!open) return;
  const i = model.keys.get(open);
  if (i == null) { open = null; return; }
  const html = '<section class="detail" id="detail">' + detailHtml(i) + '</section>';
  const row = $('list').querySelector('.row[data-p="' + i + '"]');
  if (row) row.insertAdjacentHTML('afterend', html); else $('list').insertAdjacentHTML('afterbegin', html);
}

function showPlayer(i) {
  const p = board.players[i];
  if (!p) return close();
  open = playerKey(p);
  placeDetail();
  const el = $('detail');
  if (el) el.scrollIntoView({ block: 'nearest' });
  save();
}

function close() {
  open = null;
  for (const el of document.querySelectorAll('.detail')) el.remove();
  save();
}

function editElite() {
  const chosen = elite();
  const names = Object.entries(board.schools).sort((a, b) => chosen.has(b[0]) - chosen.has(a[0]) || a[1][0].localeCompare(b[1][0]));
  $('drawer').innerHTML = '<div class="detail-head"><h2>Elite schools</h2><button class="btn small" id="closedrawer">Close</button></div><p class="meta">' + chosen.size + ' selected. Used for the ELITE tag and “best offer level”. Saved in this browser only.</p>'
    + '<div class="actions"><button class="btn small" id="reset">Use the default list</button></div><div class="picker">'
    + names.map(([id, s]) => '<label><input type="checkbox" data-elite="' + id + '"' + (chosen.has(id) ? ' checked' : '') + '> ' + esc(s[0]) + ' <span class="dim">' + esc(s[1]) + '</span></label>').join('') + '</div>';
  $('drawer').hidden = false;
  $('drawer').scrollIntoView({ block: 'nearest' });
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
  if (view !== 'offers') params.set('view', view);
  for (const id of FILTERS) if ($(id).value !== base[id]) params.set(id, $(id).value);
  for (const id of CHECKS) if ($(id).checked) params.set(id, '1');
  if (open) params.set('player', open);
  const text = params.toString();
  try { history.replaceState(null, '', text ? '#' + text : location.pathname + location.search); } catch {}
}

function restore() {
  const params = new URLSearchParams(location.hash.slice(1));
  view = Object.hasOwn(VIEWS, params.get('view')) ? params.get('view') : 'offers';
  const base = defaults();
  for (const id of FILTERS) {
    const value = params.has(id) ? params.get(id) : base[id];
    $(id).value = value;
    if ($(id).tagName === 'SELECT' && $(id).value !== value) $(id).value = base[id];
  }
  for (const id of CHECKS) $(id).checked = params.get(id) === '1';
  if (['conf', 'state', 'level', 'all', 'current', 'kind', 'status', 'sort'].some((id) => params.get(id))) more(true);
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
  $('ranges').innerHTML = RANGES.map(([value, label]) => '<button data-range="' + value + '" aria-pressed="false">' + label + '</button>').join('');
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
    if (first) restore();
    health(info && info.ok ? await info.json() : null);
    render();
  } catch (error) {
    $('note').hidden = false;
    $('note').textContent = 'Could not load the data (' + error.message + '). It will retry in 5 minutes.';
  }
}

const reset = () => { shown = PAGE; render(); };
for (const id of FILTERS) $(id).addEventListener(id === 'q' ? 'input' : 'change', reset);
for (const id of CHECKS) $(id).addEventListener('change', reset);
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { view = b.dataset.view; open = null; reset(); } });
$('ranges').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { $('range').value = b.dataset.range; reset(); } });
$('toggle').addEventListener('click', () => more($('extra').hidden));
$('clear').addEventListener('click', () => { const base = defaults(); for (const id of FILTERS) $(id).value = base[id]; for (const id of CHECKS) $(id).checked = false; reset(); });
$('more').addEventListener('click', () => { shown += PAGE; render(); });
$('export').addEventListener('click', download);
$('elite').addEventListener('click', editElite);
document.addEventListener('click', (e) => {
  if (e.target.id === 'close') { close(); return; }
  if (e.target.id === 'reset') { store.set('ow.elite', null); build(); render(); editElite(); return; }
  if (e.target.id === 'closedrawer') { $('drawer').hidden = true; return; }
  if (e.target.closest('summary') || e.target.closest('label')) return;
  const anchor = e.target.closest('a');
  if (anchor && !anchor.dataset.p) return;
  const target = e.target.closest('[data-p]');
  if (target) {
    e.preventDefault();
    const index = Number(target.dataset.p);
    if (open && model.keys.get(open) === index && target.classList.contains('row')) close(); else showPlayer(index);
  }
});
document.addEventListener('change', (e) => {
  if (!e.target.dataset.elite) return;
  const chosen = new Set(model.elite);
  if (e.target.checked) chosen.add(e.target.dataset.elite); else chosen.delete(e.target.dataset.elite);
  model.elite = chosen;
  store.set('ow.elite', [...chosen]);
  render();
});
window.addEventListener('hashchange', () => { if (!board) return; restore(); render(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (open) close(); else if (!$('drawer').hidden) $('drawer').hidden = true; else if ($('q').value) { $('q').value = ''; reset(); } return; }
  if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); $('q').focus(); }
});
load();
setInterval(load, 5 * 60 * 1000);
