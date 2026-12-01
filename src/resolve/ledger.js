import { findSchools } from './schools.js';
import { decodeEntities, sha1 } from '../lib/store.js';
import { repairName } from './names.js';
import { resolve as resolvePlayer, mergeInto, nameKey, fuzzyKey, parseBio } from './players.js';

export function schoolOnlyFromPlayerName(rec, post) {
  const name = String(rec.player_name || '');
  if (!name || !findSchools(name).some((s) => s.id === rec.school_id)) return false;
  const text = decodeEntities([post.text, post.extra].filter(Boolean).join(' '));
  const words = name.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length < 2) return false;
  const stripped = text.replace(new RegExp(`\\b${words.join('\\s+')}\\b`, 'gi'), ' ');
  return !findSchools(stripped).some((s) => s.id === rec.school_id);
}

const STRAY_WORD = /^(?:it['’]?s|its|he|she|this|id|qb|rb|wr|te|ot|og|ol|iol|dl|de|dt|edge|lb|ilb|olb|cb|db|saf|ath|ls)$/i;

export function tidyPlayerName(name) {
  const words = String(name || '').split(/\s+/).filter(Boolean);
  while (words.length > 2 && STRAY_WORD.test(words[words.length - 1].replace(/\.+$/, ''))) words.pop();
  const last = words.length - 1;
  if (last >= 0 && words[last].replace(/\./g, '').length > 2 && !/^(?:jr|sr|iii)\.$/i.test(words[last])) words[last] = words[last].replace(/\.+$/, '');
  return words.join(' ');
}

export function ensurePlayer(db, rec, post, observedAt, { create = true } = {}) {
  const own = !!(post.authorBio && rec.player_handle && post.author === String(rec.player_handle).toLowerCase());
  const incoming = {
    name: rec.player_name && repairName(tidyPlayerName(rec.player_name)),
    bio: rec.author_bio || (own ? post.authorBio : null),
    handle: rec.player_handle ? String(rec.player_handle).toLowerCase().replace(/^@/, '') : null,
    classYear: rec.class_year ?? null,
    position: rec.position ?? null,
    highSchool: rec.high_school ?? null,
    state: rec.state ?? null,
  };
  for (const f of ['height', 'weight']) if (rec[f] != null) incoming[f] = rec[f];
  if (!incoming.name || incoming.classYear == null) return null;
  if (incoming.name && !nameKey(incoming.name)) return null;

  if (incoming.bio) {
    const b = parseBio(incoming.bio);
    for (const f of ['classYear', 'position', 'highSchool', 'state', 'height', 'weight']) {
      if (incoming[f] == null && b[f] != null) incoming[f] = b[f];
    }
    for (const f of ['stars', 'gpa', 'forty']) if (b[f] != null) incoming[f] = b[f];
  }

  const externalRecord = rec.attribution?.schoolEvidenceType === 'published_recruiting_record';
  let player = null;
  if (incoming.handle) player = db.players.find((p) => p.handle === incoming.handle) || null;
  if (!player && incoming.name) {
    const r = resolvePlayer(db._index, incoming, { exactName: externalRecord });
    player = r.player;
    if (r.ambiguous) {
      if (externalRecord && rec.published_handle) {
        const matches = db.players.filter((p) => p.handle === rec.published_handle &&
          p.classYear === incoming.classYear && nameKey(p.name) === nameKey(incoming.name));
        if (matches.length === 1) player = matches[0];
      }
      if (!player) {
        db.review.push({ at: observedAt, type: 'ambiguous_player', name: incoming.name, candidates: r.candidates, post: post.id });
        if (externalRecord) return null;
      }
    }
  }
  if (!player) {
    const identity = incoming.name || '@' + incoming.handle;
    const id = 'p_' + sha1(identity + '|' + (incoming.classYear ?? '') + '|' + (incoming.handle ?? ''));
    if (externalRecord && db.players.some((p) => p.id === id)) {
      db.review.push({ at: observedAt, type: 'conflicting_player_identity', name: incoming.name, candidates: [id], post: post.id });
      return null;
    }
    const existing = db.players.find((p) => p.id === id);
    if (existing) {
      mergeInto(existing, incoming);
      return existing;
    }
    if (!create) return null;
    player = {
      id,
      ...incoming,
      aliases: incoming.name ? [incoming.name] : [],
      firstSeen: observedAt,
    };
    db.players.push(player);
    if (incoming.name) db._new.push(player);
    const fk = fuzzyKey(player.name);
    if (fk) {
      if (!db._index.has(fk)) db._index.set(fk, []);
      db._index.get(fk).push(player);
    }
  } else {
    if (rec.class_source === 'bio' && player.handle && player.handle === incoming.handle && player.classYear !== rec.class_year) {
      player.classYear = rec.class_year;
      player.classBy = 'bio';
    }
    mergeInto(player, incoming);
  }
  return player;
}
