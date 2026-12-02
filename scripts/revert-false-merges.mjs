import { readJson, writeJson, sha1 } from '../src/lib/store.js';
import { offerKey, isVerified } from '../src/ledger.js';
import { settleOffer } from '../src/dates.js';

const args = process.argv.slice(2);
const write = args.includes('--write');
const observedAt = new Date().toISOString();
const PAIRS = [
  { canonical: 'Jai Jones', removed: 'Grant Jones' },
  { canonical: 'Jayvyn Williams', removed: 'Khamauri Williams' },
  { canonical: 'Maleek Miller', removed: 'Wyatt Miller' },
];

const players = readJson('players.json', []);
const offers = readJson('offers.json', []);
const commits = readJson('commits.json', []);
const removed = readJson('removed.json', { blocked: [], offers: [], players: [], commits: [] });
const log = [];
const revertedIds = new Set();

for (const pair of PAIRS) {
  const canonical = players.find((player) => player.name === pair.canonical);
  const tombstone = (removed.players || []).find((player) => player.name === pair.removed && player.mergedInto === canonical?.id);
  if (!canonical || !tombstone) { log.push({ ...pair, status: 'not_found' }); continue; }
  const restored = {
    ...tombstone,
    id: tombstone.id,
    name: tombstone.name,
    handle: null,
    xId: null,
    handleEvidence: null,
    aliases: [tombstone.name],
    identity: {
      status: 'review', reason: 'reverted false merge; identity unresolved', hold: 'false_merge',
      holdReason: `reverted false merge with ${pair.canonical}; needs manual identity review`, checkedAt: observedAt,
    },
  };
  delete restored.mergedInto;
  delete restored.reason;
  delete restored.mergedIds;
  canonical.aliases = (canonical.aliases || []).filter((alias) => alias !== pair.removed);
  canonical.mergedIds = (canonical.mergedIds || []).filter((id) => id !== tombstone.id);
  players.push(restored);
  revertedIds.add(tombstone.id);

  const canonicalOffers = offers.filter((offer) => offer.playerId === canonical.id);
  for (const offer of [...canonicalOffers]) {
    const matching = (offer.evidence || []).filter((item) => String(item.text || '').includes(pair.removed));
    if (!matching.length) continue;
    const rest = (offer.evidence || []).filter((item) => !matching.includes(item));
    if (!rest.length) {
      offer.playerId = restored.id;
      offer.playerName = restored.name;
      offer.id = 'o_' + sha1(offerKey(restored.id, offer.schoolId));
      settleOffer(offer);
      offer.verified = isVerified(offer);
      log.push({ ...pair, status: 'offer_moved', school: offer.schoolName });
      continue;
    }
    const key = offerKey(restored.id, offer.schoolId);
    const split = {
      ...offer,
      id: 'o_' + sha1(key),
      playerId: restored.id,
      playerName: restored.name,
      evidence: matching,
      confidence: 0.4,
      corroborations: new Set(matching.map((item) => item.author)).size,
      status: 'new',
    };
    offer.evidence = rest;
    offer.corroborations = new Set(rest.map((item) => item.author)).size;
    settleOffer(offer);
    offer.verified = isVerified(offer);
    settleOffer(split);
    split.verified = isVerified(split);
    offers.push(split);
    log.push({ ...pair, status: 'offer_split', school: offer.schoolName });
  }
}

removed.players = (removed.players || []).filter((player) => !revertedIds.has(player.id));
const report = { at: observedAt, reverted: [...revertedIds], log };
if (write) {
  writeJson('players.json', players);
  writeJson('offers.json', offers);
  writeJson('commits.json', commits);
  writeJson('removed.json', removed);
  writeJson('identity-reverts.json', report);
}
console.log(JSON.stringify({ reverted: revertedIds.size, log, write }, null, 2));
if (!write) console.log('dry run: add --write to revert');
