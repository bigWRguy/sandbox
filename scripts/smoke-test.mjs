import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
for (const dir of ['src', 'config']) fs.cpSync(path.join(root, dir), path.join(sandbox, dir), { recursive: true });
fs.mkdirSync(path.join(sandbox, 'site'));
fs.copyFileSync(path.join(root, 'site', 'logic.js'), path.join(sandbox, 'site', 'logic.js'));
fs.writeFileSync(path.join(sandbox, 'package.json'), '{"type":"module"}');
fs.mkdirSync(path.join(sandbox, 'data'));
const write = (name, value) => fs.writeFileSync(path.join(sandbox, 'data', name), JSON.stringify(value));
const read = (name) => JSON.parse(fs.readFileSync(path.join(sandbox, 'data', name), 'utf8'));
const ago = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();

write('players.json', [{ id: 'p_marcus', name: 'Marcus Reed', handle: 'marcusreed', classYear: 2028, position: 'WR', aliases: [], firstSeen: ago(9000) }]);
write('offers.json', [{ id: 'o_marcus', playerId: 'p_marcus', playerName: 'Marcus Reed', schoolId: 'toledo', schoolName: 'Toledo', offeredAt: ago(9000), firstSeenAt: ago(9000),
  confidence: 0.6, corroborations: 1, status: 'new', evidence: [{ postId: '1', author: 'marcusreed', postedAt: ago(9000), text: 'offer' }] }]);

const profile = { screen_name: 'jordanexample', name: 'Jordan Example', description: "Class of 2028 | QB | 6'2 190" };
const searched = [{ id: '2111111111111111111', created_at: ago(40), text: 'THE OHIO STATE OFFERED', author: { username: 'JordanExample', name: 'Jordan Example' } }];
const calls = { search: 0, timeline: 0, profile: 0 };
globalThis.fetch = async (url) => {
  const address = String(url);
  if (address.endsWith('/users/me/limits')) return Response.json({ data: { current: { monthlyUsageUsd: 0.1 }, monthlyUsageCycle: { endAt: ago(-20000) }, limits: { maxMonthlyUsageUsd: 5 } } });
  if (address.includes('/runs?')) return Response.json({ data: { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' } });
  if (address.includes('/datasets/')) return Response.json(calls.search++ ? [] : searched);
  if (address.includes('/statuses')) {
    calls.timeline++;
    return Response.json({ results: [{ id: '2222222222222222222', created_timestamp: Date.now() / 1000 - 600, text: 'Blessed to receive an offer from @AuburnFootball',
      author: { screen_name: 'marcusreed', name: 'Marcus Reed', description: 'Class of 2028 | WR' } }] });
  }
  if (address.includes('fxtwitter.com') || address.includes('vxtwitter.com')) {
    calls.profile++;
    return /jordanexample$/i.test(address) ? Response.json({ user: profile }) : Response.json({ message: 'none' }, { status: 404 });
  }
  return new Response('', { status: 503 });
};
process.env.APIFY_TOKEN = 'fixture';
delete process.env.OFFERWIRE_X;

const { main } = await import(pathToFileURL(path.join(sandbox, 'src', 'pipeline.js')).href);
const quiet = console.log;
console.log = () => {};
try { await main([]); } finally { console.log = quiet; }

const offers = read('offers.json');
const schools = offers.map((o) => `${o.playerName}:${o.schoolId}`).sort();
assert.deepEqual(schools, ['Jordan Example:ohio-state', 'Marcus Reed:auburn', 'Marcus Reed:toledo']);
const status = read('site/status.json');
assert.equal(status.sources.apify.ok, true);
assert.equal(status.sources.timelines.ok, true);
assert.equal(status.searchConfigured, true);
assert.equal(status.quality.incompleteOffers, 0);
assert.deepEqual(read('site/wire.json').offers.map((o) => o.schoolId).sort(), ['auburn', 'ohio-state']);
assert.ok(read('offers.json').filter((o) => o.schoolId !== 'toledo').every((o) => o.verified));
assert.ok(read('state.json').apify.tiers.offers.through);
assert.ok(calls.timeline > 0 && calls.profile >= 0);
fs.rmSync(sandbox, { recursive: true, force: true });
console.log('end-to-end run passed');
process.exit(0);
