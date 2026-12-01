import { SCHOOLS, HASHTAGS } from '../resolve/schools.js';

export const QUERY_LIMIT = 460;
const FILTERS = '-filter:retweets -filter:replies';
const ACRONYMS = new Set(['LSU', 'UCF', 'TCU', 'BYU', 'SMU', 'USC', 'UAB', 'UTSA', 'UTEP', 'USF', 'FAU', 'FIU', 'ECU', 'WKU', 'UNLV', 'UNC', 'WVU', 'ULM', 'ODU', 'NIU', 'BGSU', 'MTSU', 'UMass', 'JMU', 'CMU', 'EMU', 'WMU', 'SDSU', 'SJSU', 'NDSU', 'KSU', 'GT']);
const SKIP_ALIAS = /university|academy|institute|wildcats|^(?:the u|app|um|ua|nu|irish|rockets|cards|hogs|horns|cuse|kent|tech|wake|coastal|owls|bears)$/i;

export function schoolNames(school) {
  const aliases = school.aliases.filter((a) => (a.length >= 5 || ACRONYMS.has(a)) && !SKIP_ALIAS.test(a));
  return [...new Set([school.name.replace(/\s*\(([^)]+)\)/, ' $1'), ...aliases])];
}

const quote = (value) => `"${value.replace(/"/g, '')}"`;

export function packQueries(head, terms, tail = '', limit = QUERY_LIMIT) {
  const wrap = (list) => [head, `(${list.join(' OR ')})`, tail, FILTERS].filter(Boolean).join(' ');
  const out = [];
  let group = [];
  for (const term of terms) {
    if (group.length && (wrap([...group, term]).length > limit || group.length >= 28)) {
      out.push(wrap(group));
      group = [];
    }
    group.push(term);
  }
  if (group.length) out.push(wrap(group));
  return out;
}

const OTHER_SPORTS = '-basketball -baseball -softball -volleyball -soccer -portal';

export function tierQueries() {
  const handles = SCHOOLS.flatMap((s) => [s.handle, ...s.altHandles]).map((h) => `@${h}`);
  const names = [...new Set(SCHOOLS.flatMap(schoolNames))];
  const hashtags = [...HASHTAGS.keys()].map((tag) => `#${tag}`);
  const quoted = names.map(quote);
  return {
    offers: [
      ...packQueries('(offer OR offered)', handles),
      ...packQueries('("offer from" OR "offered by" OR "offer to")', quoted, OTHER_SPORTS),
      ...packQueries('', names.map((n) => quote(`${n} offered`))),
      ...packQueries('(offer OR offered)', hashtags),
    ],
    commits: [
      ...packQueries('(committed OR commitment OR commits OR decommit OR decommitted OR flipped)', handles, OTHER_SPORTS),
      ...packQueries('("committed to" OR "commitment to" OR "commitment from" OR "decommitted from" OR "flipped to") (football OR recruit OR 2027 OR 2028 OR QB OR WR OR OL OR DL OR LB OR DB)', quoted, OTHER_SPORTS),
    ],
    extra: [
      ...packQueries('', names.map((n) => quote(`${n} offer`))),
      ...packQueries('("official offer" OR "first offer" OR "D1 offer" OR "blessed to receive" OR "received an offer")', quoted, OTHER_SPORTS),
    ],
  };
}

export const withWindow = (query, from, to) => `${query} since_time:${Math.floor(from / 1000)} until_time:${Math.floor(to / 1000)}`;
