// Repair bare players whose own offer evidence names a school instead of the
// recruit. Run `node scripts/build-site.mjs` after `--write` to refresh the
// deployable site/ files from data/site/.
import { readJson, writeJson, sha1 } from '../src/lib/store.js';
import { reportedPlayer } from '../src/extract/offers.js';
import { nameKey } from '../src/resolve/players.js';
import { looksLikePlace } from '../src/resolve/names.js';
import { offerKey } from '../src/ledger.js';

const args = process.argv.slice(2);
const write = args.includes('--write');
const observedAt = new Date().toISOString();
const PLACE_LEAD = /\b(?:out\s+of|from|at|in)\s+(?:the\s+)?$/i;
const AFTER_PLACE = /^\s*(?:\([A-Za-z]{2,4}\.?\)\s+[A-Z]|\b(?:High School|HS|High|Academy|Prep|Christian|Catholic|School)\b)/i;
const bare = (p) => !p.handle && !p.bio && !p.highSchool && !p.state;

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const commits = readJson('commits.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const wire = readJson('site/wire.json', null);
const status = readJson('site/status.json', null);
const commitIds = new Set(commits.map((event) => event.playerId));
const removedIds = new Set();
const removedOfferIds = new Set();
const movedOffers = new Map();
const renamed = [];
const log = [];

const escapeName = (name) => String(name || '').split(/\s+/).filter(Boolean)
  .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[.\\s]+');

function placeCue(text, name) {
  const pattern = escapeName(name);
  if (!pattern) return false;
  const match = String(text || '').match(new RegExp(pattern, 'i'));
  if (!match) return false;
  const before = String(text).slice(Math.max(0, match.index - 48), match.index).replace(/\s+/g, ' ');
  const after = String(text).slice(match.index + name.length);
  return PLACE_LEAD.test(before) || AFTER_PLACE.test(after);
}

for (const player of [...players]) {
  if (!bare(player) || commitIds.has(player.id)) continue;
  const rows = offers.filter((offer) => offer.playerId === player.id);
  if (!rows.length) continue;
  let cue = null;
  for (const row of rows) for (const item of row.evidence || []) {
    if (placeCue(item.text, player.name)) { cue = item.text; break; }
  }
  if (!cue) continue;
  const corrected = reportedPlayer(cue);
  if (corrected && nameKey(corrected) !== nameKey(player.name)) {
    if (!looksLikePlace(player.name)) {
      log.push({ name: player.name, corrected, status: 'kept', reason: 'not_a_known_place', offers: rows.length });
      continue;
    }
    const target = players.find((candidate) => candidate.id !== player.id
      && candidate.classYear === player.classYear && candidate.position === player.position
      && nameKey(candidate.name) === nameKey(corrected));
    if (target) {
      for (const row of rows) {
        const existing = offers.find((offer) => offer.playerId === target.id && offer.schoolId === row.schoolId);
        if (existing) {
          const seen = new Set(existing.evidence.map((item) => item.postId));
          existing.evidence.push(...row.evidence.filter((item) => !seen.has(item.postId)));
          existing.evidence.sort((a, b) => new Date(a.postedAt) - new Date(b.postedAt));
          existing.corroborations = new Set(existing.evidence.map((item) => item.author)).size;
          existing.confidence = Math.max(existing.confidence || 0, row.confidence || 0);
          removedOfferIds.add(row.id);
        } else {
          const oldId = row.id;
          row.playerId = target.id;
          row.playerName = target.name;
          row.id = 'o_' + sha1(offerKey(target.id, row.schoolId));
          movedOffers.set(oldId, { playerId: target.id, playerName: target.name, id: row.id });
        }
      }
      target.mergedIds = [...new Set([...(target.mergedIds || []), player.id])];
      removed.players = [...(removed.players || []), { ...player, reason: 'misnamed_offer_player', mergedInto: target.id }];
      removedIds.add(player.id);
      log.push({ name: player.name, corrected: target.name, status: 'moved', offers: rows.length, lead: 'place' });
      continue;
    }
    const oldName = player.name;
    player.name = corrected;
    player.aliases = [...new Set([...(player.aliases || []).filter((alias) => nameKey(alias) !== nameKey(oldName)), corrected])];
    for (const row of rows) row.playerName = corrected;
    renamed.push({ from: oldName, to: corrected, id: player.id });
    log.push({ name: oldName, corrected, status: 'renamed', offers: rows.length, lead: 'place' });
    continue;
  }
  if (corrected && nameKey(corrected) === nameKey(player.name)) {
    log.push({ name: player.name, status: 'kept', reason: 'valid_player_subject', offers: rows.length });
    continue;
  }
  if (!looksLikePlace(player.name)) {
    log.push({ name: player.name, status: 'kept', reason: 'not_a_known_place', offers: rows.length });
    continue;
  }
  for (const row of rows) {
    removedOfferIds.add(row.id);
    removed.offers = [...(removed.offers || []), { ...row, reason: 'misnamed_offer_player' }];
  }
  removed.players = [...(removed.players || []), { ...player, reason: 'misnamed_offer_player' }];
  removedIds.add(player.id);
  log.push({ name: player.name, status: 'removed', offers: rows.length, lead: 'place' });
}

const remaining = players.filter((player) => !removedIds.has(player.id));
const keptOffers = offers.filter((offer) => !removedOfferIds.has(offer.id));
const report = {
  at: observedAt,
  removed: [...new Set([...(readJson('misnamed-offer-repair.json', null)?.removed || []), ...removedIds])],
  renamed: [...(readJson('misnamed-offer-repair.json', null)?.renamed || []).filter((item) => !renamed.some((next) => next.id === item.id)), ...renamed],
  log: [...new Map([...(readJson('misnamed-offer-repair.json', null)?.log || []), ...log].map((item) => [`${item.name}|${item.corrected || ''}|${item.status}`, item])).values()],
};
if (write && (removedIds.size || renamed.length)) {
  writeJson('players.json', remaining);
  writeJson('offers.json', keptOffers);
  writeJson('removed.json', removed);
  if (wire) {
    if (wire.offers) wire.offers = wire.offers.filter((offer) => !removedOfferIds.has(offer.id))
      .map((offer) => {
        const rename = renamed.find((item) => item.id === offer.playerId);
        if (rename) return { ...offer, playerName: rename.to };
        const moved = movedOffers.get(offer.id);
        return moved ? { ...offer, ...moved } : offer;
      });
    if (wire.counts) {
      wire.counts.offers = Math.max(0, (wire.counts.offers ?? offers.length) - removedOfferIds.size);
      wire.counts.players = remaining.length;
    }
    writeJson('site/wire.json', wire);
  }
  if (status?.quality) {
    status.quality.players = remaining.length;
    status.quality.withPosition = remaining.filter((player) => player.position).length;
    if (wire?.offers) {
      status.quality.completeOffers = wire.offers.filter((offer) => offer.playerName && offer.classYear).length;
      status.quality.incompleteOffers = wire.offers.filter((offer) => !offer.playerName || !offer.classYear).length;
    }
    writeJson('site/status.json', status);
  }
  writeJson('misnamed-offer-repair.json', report);
}
console.log(JSON.stringify({ removed: removedIds.size, removedOffers: removedOfferIds.size, renamed: renamed.length, log, write }, null, 2));
if (!write) console.log('dry run: add --write to repair');
