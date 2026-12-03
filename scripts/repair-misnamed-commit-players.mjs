// Repair bare players whose own commit evidence names a school or coach instead
// of the recruit. Run `node scripts/build-site.mjs` after `--write` to refresh
// the deployable site/ files from data/site/.
import { readJson, writeJson, sha1 } from '../src/lib/store.js';
import { findCommitName } from '../src/extract/rules.js';
import { nameKey } from '../src/resolve/players.js';
import { buildCommitView } from '../src/commits.js';
import { offerKey } from '../src/ledger.js';

const args = process.argv.slice(2);
const write = args.includes('--write');
const observedAt = new Date().toISOString();
const PLACE_LEAD = /\b(?:out\s+of|from|at|in)\s+(?:the\s+)?$/i;
const COACH_LEAD = /\b(?:head\s+)?coach\s+(?:[A-Z][\w'’.-]*\s+){0,3}$/i;
const bare = (p) => !p.handle && !p.bio && !p.highSchool && !p.state;

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const commits = readJson('commits.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const removedIds = new Set();
const renamed = [];
const log = [];

function namedAfterCommitFrom(events, name) {
  const pattern = String(name || '').split(/\s+/).filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[.\\s]+');
  if (!pattern) return false;
  const re = new RegExp(`(?:commitment|commit|pledge|verbal)\\s+from\\s+(?:the\\s+)?${pattern}`, 'i');
  return events.some((event) => (event.evidence || []).some((item) => re.test(String(item.text || ''))));
}

function misleadingEvidence(events, name) {
  const pattern = String(name || '').split(/\s+/).filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[.\\s]+');
  if (!pattern) return null;
  for (const event of events) for (const item of event.evidence || []) {
    const text = String(item.text || '');
    const match = text.match(new RegExp(pattern, 'i'));
    if (!match || match.index <= 0) continue;
    const before = text.slice(Math.max(0, match.index - 48), match.index).replace(/\s+/g, ' ');
    if (PLACE_LEAD.test(before)) return { item, kind: 'place' };
    if (COACH_LEAD.test(before)) return { item, kind: 'coach' };
  }
  return null;
}

function mergeEvent(target, source) {
  const seen = new Set(target.evidence.map((e) => e.postId));
  target.evidence.push(...source.evidence.filter((e) => !seen.has(e.postId)));
  target.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  target.corroborations = new Set(target.evidence.map((e) => e.author)).size;
  target.confidence = Math.min(0.99, Math.max(target.confidence || 0, source.confidence || 0) + 0.08 * (target.corroborations - 1));
  if (!target.flipFrom && source.flipFrom) target.flipFrom = source.flipFrom;
}

function mergeOffer(target, source) {
  const seen = new Set(target.evidence.map((e) => e.postId));
  target.evidence.push(...source.evidence.filter((e) => !seen.has(e.postId)));
  target.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
  target.corroborations = new Set(target.evidence.map((e) => e.author)).size;
  target.confidence = Math.max(target.confidence || 0, source.confidence || 0);
  target.id = 'o_' + sha1(offerKey(target.playerId, target.schoolId));
}

for (const player of [...players]) {
  if (!bare(player)) continue;
  const events = commits.filter((event) => event.playerId === player.id);
  if (!events.length) continue;
  const misleading = misleadingEvidence(events, player.name);
  if (!misleading) continue;
  const corrected = findCommitName(misleading.item.text);
  if (!corrected || nameKey(corrected) === nameKey(player.name)) continue;
  const candidates = players.filter((candidate) => candidate.id !== player.id && candidate.classYear === player.classYear
    && candidate.position === player.position && nameKey(candidate.name) === nameKey(corrected));
  if (candidates.length > 1) {
    log.push({ name: player.name, corrected, status: 'skipped', reason: 'ambiguous_target' });
    continue;
  }
  if (!candidates.length) {
    // "commitment from X" is usually the recruit, not a school; do not rename
    // that record to a different player mentioned elsewhere in the post.
    if (namedAfterCommitFrom(events, player.name)) {
      log.push({ name: player.name, corrected, status: 'skipped', reason: 'manual_review_commit_from' });
      continue;
    }
    // No separate target exists (for example a coach's name on a recruit
    // record): rename the bare record in place and keep its offers/events.
    const oldName = player.name;
    player.name = corrected;
    player.aliases = [...new Set([...(player.aliases || []).filter((alias) => nameKey(alias) !== nameKey(oldName)), corrected])];
    for (const offer of offers) if (offer.playerId === player.id) offer.playerName = corrected;
    for (const event of commits) if (event.playerId === player.id) event.playerName = corrected;
    renamed.push({ from: oldName, to: corrected, id: player.id });
    log.push({ name: oldName, corrected, status: 'renamed', events: events.length, lead: misleading.kind });
    continue;
  }
  const target = candidates[0];
  for (const event of events) {
    const existing = commits.find((candidate) => candidate.playerId === target.id && candidate.schoolId === event.schoolId && candidate.kind === event.kind);
    if (existing) {
      mergeEvent(existing, event);
      commits.splice(commits.indexOf(event), 1);
    } else {
      event.playerId = target.id;
      event.playerName = target.name;
    }
  }
  for (const offer of offers.filter((candidate) => candidate.playerId === player.id)) {
    const existing = offers.find((candidate) => candidate.playerId === target.id && candidate.schoolId === offer.schoolId);
    if (existing) {
      mergeOffer(existing, offer);
      offers.splice(offers.indexOf(offer), 1);
    } else {
      offer.playerId = target.id;
      offer.playerName = target.name;
      offer.id = 'o_' + sha1(offerKey(target.id, offer.schoolId));
    }
  }
  target.mergedIds = [...new Set([...(target.mergedIds || []), player.id])];
  removedIds.add(player.id);
  removed.players = [...(removed.players || []), { ...player, reason: 'misnamed_commit_player', mergedInto: target.id }];
  log.push({ name: player.name, corrected: target.name, status: 'moved', events: events.length, lead: misleading.kind });
}

const remaining = players.filter((player) => !removedIds.has(player.id));
const previous = readJson('misnamed-commit-repair.json', null);
const report = {
  at: observedAt,
  removed: [...new Set([...(previous?.removed || []), ...removedIds])],
  renamed: [...(previous?.renamed || []).filter((item) => !renamed.some((next) => next.id === item.id)), ...renamed],
  log: [...new Map([...(previous?.log || []), ...log].map((item) => [`${item.name}|${item.corrected}|${item.status}`, item])).values()],
};
if (write && (removedIds.size || renamed.length)) {
  writeJson('players.json', remaining);
  writeJson('offers.json', offers);
  writeJson('commits.json', commits);
  writeJson('removed.json', removed);
  const wire = readJson('site/wire.json', null);
  const view = buildCommitView({ events: commits }, { players: remaining });
  if (wire?.generatedAt) view.generatedAt = wire.generatedAt;
  writeJson('site/commits.json', view);
  if (wire?.counts) {
    wire.counts.players = remaining.length;
    writeJson('site/wire.json', wire);
  }
  const status = readJson('site/status.json', null);
  if (status?.quality) {
    status.quality.players = remaining.length;
    status.quality.withPosition = remaining.filter((player) => player.position).length;
    writeJson('site/status.json', status);
  }
  writeJson('misnamed-commit-repair.json', report);
}
console.log(JSON.stringify({ moved: removedIds.size, renamed: renamed.length, log, write }, null, 2));
if (!write) console.log('dry run: add --write to repair');
