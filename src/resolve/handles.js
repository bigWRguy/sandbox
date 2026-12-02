import { cleanPersonName, nameKey } from './players.js';

const RESERVED = new Set([
  'i', 'intent', 'share', 'home', 'search', 'explore', 'settings', 'login', 'signup', 'hashtag',
  'messages', 'notifications', 'compose', 'account', 'about', 'help', 'tos', 'privacy', 'download',
  'jobs', 'developers', 'business', 'ads', 'embedded', 'widgets', 'rules', 'following', 'followers',
]);

const HANDLE = /^[a-z0-9_]{1,15}$/;
const URLISH = /(?<![a-z0-9.-])(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\//i;
const ORG_WORDS = /^(?:recruit(?:ing)?|football|offers?|class|athlete|sports?|media|network|academy|school|team|official|hudl|film)$/i;

/**
 * On3/Rivals and recruiting directories have produced values such as
 * "https://x.com/https://twitter.com/spiveybeck1", "@Name", "Name/", and
 * "https://twitter.com/Name/status/123". Reduce every value to the X screen
 * name it identifies, or null when it does not identify one.
 */
export function normalizeHandle(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return { handle: null, reason: 'empty' };
  value = value.replace(/&amp;/g, '&').replace(/^["'`]+|["'`]+$/g, '').trim();

  let fromStatus = false;
  let fromUrl = false;
  if (URLISH.test(value)) {
    // Take the last social profile segment. This also repairs nested values such as
    // https://x.com/https://twitter.com/spiveybeck1 -> spiveybeck1.
    const matches = [...value.matchAll(/(?<![a-z0-9.-])(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\b/gi)];
    if (!matches.length) return { handle: null, reason: 'not_a_profile_url' };
    value = matches[matches.length - 1][1];
    fromUrl = true;
    fromStatus = /\/status(?:es)?\//i.test(String(raw));
  }

  value = value.split(/[?#]/)[0].trim();
  value = value.replace(/^@+/, '').replace(/[/.,;:!?)\]]+$/, '').trim();
  value = value.replace(/^@+/, '').toLowerCase();
  if (!value || !HANDLE.test(value)) return { handle: null, reason: 'malformed' };
  if (RESERVED.has(value)) return { handle: null, reason: 'reserved_path' };
  const normalizedFrom = String(raw ?? '').trim() !== value ? String(raw ?? '').trim() : null;
  return { handle: value, reason: null, fromUrl, fromStatus, normalizedFrom };
}

export const isHandle = (value) => HANDLE.test(String(value || '').toLowerCase());
export const xProfileUrl = (handle) => `https://x.com/${String(handle || '').toLowerCase()}`;
export const xStatusUrl = (handle, id) => `https://x.com/${String(handle || '').toLowerCase()}/status/${id}`;

export function sourceFamily(source) {
  const value = String(source || '').toLowerCase();
  if (value.startsWith('profile-recruiting') || value === '247' || value === '247sports') return 'profile-recruiting';
  if (value.startsWith('on3') || value.startsWith('rivals')) return 'on3-rivals';
  if (value === 'x' || value.startsWith('x-')) return 'x';
  if (value.startsWith('corpus')) return 'corpus';
  return value || 'unknown';
}

export function independentSources(sources = []) {
  return [...new Set(sources.filter((s) => s && s !== 'x').map(sourceFamily))];
}

const NCAA = [
  /\bNCAA\s*(?:ID|#|number|no\.?)\s*[:#-]?\s*(\d{7,12})\b/i,
  /\bNCAA\s*[:#-]\s*(\d{7,12})\b/i,
];

export function ncaaIdFromBio(bio) {
  const text = String(bio || '');
  for (const pattern of NCAA) {
    const found = text.match(pattern);
    if (found) return found[1];
  }
  return null;
}

export function displayName(value) {
  return cleanPersonName(
    String(value || '')
      .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F\u2B50]/gu, ' ')
      .replace(/["“”„«»]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/**
 * Compare an X display name to a player name without treating a namesake as a
 * match. exact/alias is strong; same last name plus a shared first name or
 * initial is weak and must be corroborated by the bio or another source.
 */
const NAME_SUFFIX = /^(?:jr|sr|ii|iii|iv|v|lv)$/;
function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
}
function nameTokens(value) {
  let text = String(value || '').normalize('NFKD')
    .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F\u2B50]/gu, ' ')
    .replace(/["“”„«»]/g, ' ')
    .replace(/[,]/g, ' ')
    .replace(/\b([A-Za-z])\s+(?=[A-Za-z]\b)/g, '$1')
    .replace(/[^A-Za-z ]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return text.split(' ').filter((word) => word.length > 1 && !NAME_SUFFIX.test(word));
}
const lettersOf = (tokens) => tokens.join('');

export function nameMatch(player, profileName) {
  const cleaned = displayName(profileName);
  const profileTokens = nameTokens(profileName || cleaned || '');
  if (!profileTokens.length) return { level: 'none', profileName: cleaned || null };
  const profileSet = new Set(profileTokens);
  const profileLetters = lettersOf(profileTokens);
  const aliases = [...new Set([player?.name, ...(player?.aliases || [])].filter(Boolean))];
  for (const alias of aliases) {
    const tokens = nameTokens(alias);
    if (!tokens.length) continue;
    const set = new Set(tokens);
    if ([...set].every((token) => profileSet.has(token))) {
      const extra = profileTokens.filter((token) => !set.has(token));
      if (profileTokens.length > tokens.length && extra.some((token) => ORG_WORDS.test(token))) {
        return { level: 'fuzzy', profileName: cleaned || profileName, alias };
      }
      return { level: 'exact', profileName: cleaned || profileName, alias };
    }
    const aliasLetters = lettersOf(tokens);
    if (aliasLetters.length >= 8 && profileLetters.length >= 8
      && (profileLetters.includes(aliasLetters) || aliasLetters.includes(profileLetters))) {
      return { level: 'exact', profileName: cleaned || profileName, alias };
    }
    if (aliasLetters.length >= 8 && profileLetters.length >= 8 && oneEdit(aliasLetters, profileLetters)) {
      return { level: 'fuzzy', profileName: cleaned || profileName, alias };
    }
    const first = tokens[0];
    if (profileTokens.length === 1) {
      const shown = profileTokens[0];
      if (shown === first || (shown.length >= 3 && first.startsWith(shown)) || (first.length >= 3 && shown.startsWith(first))) {
        return { level: 'first', profileName: cleaned || profileName, alias };
      }
    }
    if (profileSet.has(first) && tokens.length >= 2 && profileTokens.length >= 2
      && profileSet.has(tokens[tokens.length - 1])) {
      return { level: 'exact', profileName: cleaned || profileName, alias };
    }
  }
  return { level: 'none', profileName: cleaned || profileName };
}

export function handleEvidenceSource({ source, url, method, value, confidence, checkedAt, detail = {} }) {
  return {
    source,
    url: url || null,
    method,
    value: value ?? null,
    confidence: typeof confidence === 'number' ? confidence : null,
    status: 'supporting',
    checkedAt: checkedAt || new Date().toISOString(),
    detail,
  };
}
