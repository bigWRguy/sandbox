import fs from 'node:fs';
import { readJson } from '../src/lib/store.js';
import { loadCredentials } from '../src/collect/search.js';
import { xLaneState } from '../src/collect/x-lane.js';

const lane = xLaneState(readJson('state.json', {}).xLane, loadCredentials());
console.log(lane.eligible ? 'direct search: will try' : `direct search: skipped (${lane.reason})`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `use=${lane.eligible ? '1' : '0'}\n`);
