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
const FOOTBALL = '(football OR star OR recruit OR prospect OR 2027 OR 2028 OR 2029 OR 2030 OR QB OR WR OR DB OR OL OR DL OR LB)';
const PLAYER_VOICE = '(blessed OR grateful OR excited OR honored OR football OR coach OR AGTG OR recruiting OR 2027 OR 2028 OR 2029)';
const EVERYDAY = /^(?:navy|army|air force|washington|houston|rice|buffalo|temple|liberty|troy)$/i;

const single = (terms, tail = '') => ['(' + terms.join(' OR ') + ')', tail, FILTERS].filter(Boolean).join(' ');

export function tierQueries(sources = []) {
  const handles = SCHOOLS.flatMap((s) => [s.handle, ...s.altHandles]).map((h) => '@' + h);
  const names = [...new Set(SCHOOLS.flatMap(schoolNames))];
  const hashtags = [...HASHTAGS.keys()].map((tag) => '#' + tag);
  const quoted = names.map(quote);
  const reporters = sources.filter((h) => /^[a-z0-9_]{1,15}$/i.test(h)).slice(0, 45).map((h) => 'from:' + h);
  return {
    offers: [
      ...(reporters.length ? packQueries('(offer OR offered OR offers)', reporters) : []),
      ...packQueries('(offer OR offered)', handles),
      ...packQueries('("offer from" OR "offered by" OR "offer to play")', quoted, PLAYER_VOICE + ' ' + OTHER_SPORTS),
      ...packQueries('', names.filter((n) => !EVERYDAY.test(n)).map((n) => quote(n + ' offered'))),
      ...packQueries('', names.filter((n) => EVERYDAY.test(n)).map((n) => quote(n + ' offered')), PLAYER_VOICE + ' ' + OTHER_SPORTS),
      ...packQueries('(offer OR offered)', hashtags),
      single(['"has offered"', '"have offered"'], FOOTBALL + ' ' + OTHER_SPORTS),
      single(['"offers 2027"', '"offers 2028"', '"offers 2029"', '"offers 2030"'], OTHER_SPORTS),
      single(['"picked up an offer"', '"picks up an offer"', '"adds an offer"', '"lands offer"', '"earns offer"'], FOOTBALL + ' ' + OTHER_SPORTS),
    ],
    commits: [
      ...packQueries('(committed OR commitment OR commits OR decommit OR decommitted OR flipped)', handles, OTHER_SPORTS),
      ...packQueries('("committed to" OR "commitment to" OR "commitment from" OR "decommitted from" OR "flipped to")', quoted, FOOTBALL + ' ' + OTHER_SPORTS),
    ],
    extra: [
      single(['"D1 offer"', '"division 1 offer"', '"blessed to receive an offer"', '"blessed to receive a offer"'], '(football OR AGTG OR coach) ' + OTHER_SPORTS),
      ...packQueries('offers', handles, OTHER_SPORTS),
      ...packQueries('', names.map((n) => quote(n + ' offer')), PLAYER_VOICE + ' ' + OTHER_SPORTS),
    ],
  };
}

export function signingQueries() {
  const official = SCHOOLS.flatMap((s) => [s.handle, ...s.altHandles]).map((h) => 'from:' + h);
  const mentions = SCHOOLS.map((s) => '@' + s.handle);
  return [
    ...packQueries('(signed OR signing OR signee OR welcome OR NLI OR "letter of intent")', official),
    ...packQueries('(signed OR "letter of intent")', mentions, '-basketball -baseball -softball -volleyball -soccer'),
    single(['"officially signed"', '"signed my letter of intent"', '"signed my NLI"', '"i have signed"', '"signed to play football"', '"pen to paper"'], FOOTBALL + ' ' + OTHER_SPORTS),
  ];
}

export function wireQueries(handles) {
  const froms = handles.filter((h) => /^[a-z0-9_]{1,15}$/i.test(h)).map((h) => 'from:' + h);
  return froms.length ? packQueries('(commit OR committed OR commits OR commitment OR flipped OR flips OR decommit OR decommitted OR offer OR offered OR offers OR signed)', froms) : [];
}

export const withWindow = (query, from, to) => `${query} since_time:${Math.floor(from / 1000)} until_time:${Math.floor(to / 1000)}`;
