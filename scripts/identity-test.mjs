import { normalizeHandle, nameMatch, ncaaIdFromBio, sourceFamily } from '../src/resolve/handles.js';
import { publishedFbs } from '../src/resolve/published.js';
import { settledDate } from '../src/dates.js';
import { canMerge } from '../src/resolve/players.js';

let pass = 0, fail = 0;
const t = (name, condition, detail = '') => {
  if (condition) pass++;
  else { fail++; console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ''}`); }
};

console.log('handle normalization');
t('malformed nested X URL', normalizeHandle('https://x.com/https://twitter.com/spiveybeck1').handle === 'spiveybeck1');
t('at-prefixed handle', normalizeHandle('@SpiveyBeck1').handle === 'spiveybeck1');
t('status URL extracts author', normalizeHandle('https://twitter.com/SpiveyBeck1/status/123').handle === 'spiveybeck1');
t('status URL is flagged', normalizeHandle('https://twitter.com/SpiveyBeck1/status/123').fromStatus === true);
t('reserved path rejected', normalizeHandle('https://x.com/i/status/123').handle === null);
t('invalid characters rejected', normalizeHandle('spivey beck').handle === null);

console.log('name matching');
t('reversed last, first', nameMatch({ name: 'Jacobi Pasley' }, 'Pasley, Jacobi').level === 'exact');
t('spaced-out first name', nameMatch({ name: 'Faruq Muhammad' }, 'F A R U Q! “zillah” MUHAMMAD').level === 'exact');
t('concatenated display name', nameMatch({ name: 'Preston Glasco' }, 'Prestonglasco').level === 'exact');
t('team text after name', nameMatch({ name: 'Brian Waller-Reitano' }, 'Brian Waller-Reitano | CCHS #79 | co27 OL/DL').level === 'exact');
t('first-name-only is weak', nameMatch({ name: 'Quentin Lewis' }, 'Quentin').level === 'first');
t('different first name is not a match', nameMatch({ name: 'Titus Grant' }, 'Terrance Grant').level === 'none');

console.log('stable ids and source families');
t('NCAA id from bio', ncaaIdFromBio('6’2 295 NCAA ID #2604878534') === '2604878534');
t('On3 and Rivals are one family', sourceFamily('on3-rivals') === sourceFamily('rivals') && sourceFamily('on3') === 'on3-rivals');
t('directory is its own family', sourceFamily('profile-recruiting') === 'profile-recruiting');
t('USC maps to USC', publishedFbs('USC')?.id === 'usc');
t('non-FBS school is excluded', publishedFbs('Samford') === null);

console.log('merge safety');
t('handle conflict blocks merge', canMerge({ name: 'Jayden Mullins', handle: 'a', classYear: 2027 }, { name: 'Jayden Mullins', handle: 'b', classYear: 2027 }).merge === false);

console.log('tracker dates');
t('profile-recruiting date is tracker', settledDate({ evidence: [{ postedAt: '2026-10-01T00:00:00Z', via: 'profile-recruiting' }] }).kind === 'tracker');
t('on3 date is tracker', settledDate({ evidence: [{ postedAt: '2026-10-01T00:00:00Z', via: 'on3-rivals' }] }).kind === 'tracker');
t('listed-only date is unknown', settledDate({ evidence: [{ postedAt: '2026-10-01T00:00:00Z', via: 'profile-recruiting', dateKind: 'listed' }] }).kind === 'unknown');
t('ordinary post date stays post', settledDate({ evidence: [{ postedAt: '2026-10-01T00:00:00Z', via: 'timeline' }] }).kind === 'post');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
