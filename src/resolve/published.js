import { findSchools, byId, norm, SCHOOLS } from './schools.js';

const EXTRA = {
  'Miami (FL)': 'miami', 'Miami (OH)': 'miami-oh', FIU: 'florida-international', UMass: 'massachusetts',
  Connecticut: 'uconn', 'North Carolina State': 'nc-state', 'App State': 'appalachian-state',
  'Ole Miss': 'ole-miss', Pitt: 'pittsburgh', UCF: 'ucf', SMU: 'smu', LSU: 'lsu', TCU: 'tcu', BYU: 'byu',
  UTEP: 'utep', UAB: 'uab', UNLV: 'unlv', 'NC State': 'nc-state', USC: 'usc', 'Texas A&M': 'texas-am',
  'Southern Miss': 'southern-miss', 'Middle Tennessee': 'middle-tennessee', 'Western Kentucky': 'western-kentucky',
  'Georgia Southern': 'georgia-southern', 'Georgia State': 'georgia-state', 'Coastal Carolina': 'coastal-carolina',
  'Old Dominion': 'old-dominion', 'James Madison': 'james-madison', 'South Alabama': 'south-alabama',
  'Texas State': 'texas-state', 'New Mexico State': 'new-mexico-state', 'Utah State': 'utah-state',
  'Colorado State': 'colorado-state', 'San Diego State': 'san-diego-state', 'Boise State': 'boise-state',
  'Fresno State': 'fresno-state', 'Washington State': 'washington-state', 'Oregon State': 'oregon-state',
  'Arizona State': 'arizona-state', 'Kansas State': 'kansas-state', 'Iowa State': 'iowa-state',
  'Oklahoma State': 'oklahoma-state', 'Michigan State': 'michigan-state', 'Ohio State': 'ohio-state',
  'Penn State': 'penn-state', 'Florida State': 'florida-state', 'Notre Dame': 'notre-dame',
  'Boston College': 'boston-college', 'Virginia Tech': 'virginia-tech', 'Georgia Tech': 'georgia-tech',
  'Sacramento State': 'sacramento-state', 'Sam Houston State': 'sam-houston', 'Kennesaw State': 'kennesaw-state',
  'Jacksonville State': 'jacksonville-state', 'Jackson State': 'jackson-state', 'Alabama State': 'alabama-state',
  'Alabama A&M': 'alabama-am', 'North Alabama': 'north-alabama', 'Austin Peay': 'austin-peay',
  'Eastern Michigan': 'eastern-michigan', 'Central Michigan': 'central-michigan', 'Western Michigan': 'western-michigan',
};

const NAMES = new Map();
for (const school of SCHOOLS) NAMES.set(norm(school.name), school.id);
for (const [name, id] of Object.entries(EXTRA)) NAMES.set(norm(name), id);

export function publishedSchoolId(name) {
  const key = norm(name);
  if (NAMES.has(key)) return NAMES.get(key);
  const found = findSchools(name);
  return found.find((school) => school.id)?.id || null;
}

export function publishedFbs(name) {
  const id = publishedSchoolId(name);
  return id && byId.has(id) ? { id, name: byId.get(id).name } : null;
}
