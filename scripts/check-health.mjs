import { readJson } from '../src/lib/store.js';

const status = readJson('site/status.json', {});
const players = readJson('players.json', []);
const ids = new Set(players.map((p) => p.id));
const orphans = readJson('offers.json', []).filter((o) => !ids.has(o.playerId)).length;
const problems = [];
const warnings = [];
if (orphans) problems.push(`${orphans} offers point at a player that does not exist`);
if (ids.size !== players.length) problems.push(`${players.length - ids.size} player ids are repeated`);

if ((status.failedRuns || 0) >= 6) problems.push(`every source has failed for ${status.failedRuns} runs in a row`);
if ((status.searchFailedRuns || 0) >= 12) problems.push(`X search has failed for ${status.searchFailedRuns} runs in a row`);
if ((status.quality?.incompleteOffers || 0) > 0) problems.push(`${status.quality.incompleteOffers} offers are missing a name or class year`);
for (const [name, source] of Object.entries(status.sources || {})) {
  if (!source.ok && !source.idle) warnings.push(`${name}: ${source.error || 'failed'}`);
}
const budget = status.apify;
if (budget && budget.usedUsd >= budget.capUsd) warnings.push(`Apify cap of $${budget.capUsd} reached; search resumes ${budget.cycleEnd}`);

for (const line of warnings) console.log(`::warning::${line}`);
for (const line of problems) console.log(`::error::${line}`);
console.log(problems.length ? 'unhealthy' : `healthy${warnings.length ? ` with ${warnings.length} warning(s)` : ''}`);
process.exit(problems.length ? 1 : 0);
