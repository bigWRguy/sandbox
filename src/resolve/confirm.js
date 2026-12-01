import { SCHOOLS, HANDLES, HASHTAGS, byId } from './schools.js';
import { decodeEntities } from '../lib/store.js';

const DISTINCT_NICKNAMES = {
  alabama: ['crimson tide', 'bama'], arkansas: ['razorbacks', 'hogs'], florida: ['gators'], 'florida-state': ['seminoles', 'noles'],
  illinois: ['illini'], indiana: ['hoosiers'], iowa: ['hawkeyes', 'hawks'], kansas: ['jayhawks'], michigan: ['wolverines'], minnesota: ['gophers', 'golden gophers'],
  nebraska: ['huskers', 'cornhuskers'], 'ohio-state': ['buckeyes'], oklahoma: ['sooners'], 'ole-miss': ['rebels'], purdue: ['boilermakers'], tennessee: ['vols'],
  texas: ['longhorns'], 'texas-tech': ['red raiders'], tcu: ['horned frogs'], 'north-carolina': ['tar heels', 'tarheels'], 'virginia-tech': ['hokies'],
  'wake-forest': ['demon deacons', 'deacs'], wisconsin: ['badgers'], vanderbilt: ['commodores'], maryland: ['terps', 'terrapins'], 'notre-dame': ['fighting irish', 'irish'],
  georgia: ['uga'], miami: ['hurricanes'], missouri: ['mizzou'], 'michigan-state': ['sparty'], army: ['black knights'], navy: ['midshipmen'], auburn: ['aub'],
};

export const EXTRA_FORMS = {
  'air-force': ['air force academy', 'the air force academy', 'united states air force academy', 'usafa'], army: ['army west point', 'west point', 'united states military academy', 'united states military academy at west point', 'us military academy', 'us military academy at west point', 'army black knights'],
  navy: ['naval academy', 'united states naval academy', 'us naval academy'], california: ['cal', 'uc berkeley', 'university of california berkeley', 'cal berkeley', 'california berkeley'],
  pittsburgh: ['pitt'], 'appalachian-state': ['app state', 'app st'], 'arizona-state': ['asu'], 'arkansas-state': ['a state', 'astate'], 'boise-state': ['boise'],
  'boston-college': ['bc'], 'bowling-green': ['bgsu', 'bowling green state'], cincinnati: ['cincy', 'uc'], 'colorado-state': ['csu'], 'east-carolina': ['ecu', 'eastern carolina'], massachusetts: ['umass'],
  'florida-international': ['fiu'], 'florida-atlantic': ['fau'], 'georgia-tech': ['ga tech', 'gatech'], 'georgia-state': ['ga state', 'georgia st'], 'georgia-southern': ['ga southern'], hawaii: ['hawai i'], 'iowa-state': ['isu'], 'jacksonville-state': ['jax state', 'jsu', 'jacksonville st'],
  'james-madison': ['jmu'], 'kansas-state': ['k state', 'kstate', 'ksu'], 'kent-state': ['kent', 'kent st'], louisiana: ['ul', 'ul lafayette', 'louisiana lafayette', 'university of lafayette louisiana', 'lafayette louisiana'], 'louisiana-monroe': ['ulm', 'ul monroe'],
  'louisiana-tech': ['la tech'], 'miami-oh': ['miami ohio', 'miami oh', 'miami of ohio', 'miami of oh', 'miami university', 'miami university of ohio', 'miami university ohio'], miami: ['miami', 'miami fl', 'miami florida', 'university of miami', 'the u', 'canes', 'miami canes', 'miami hurricanes'],
  michigan: ['um'], 'michigan-state': ['msu', 'mich state', 'michigan st'], 'middle-tennessee': ['mtsu', 'middle tennessee state'], 'mississippi-state': ['miss state', 'msu', 'mississippi st', 'hail state'], missouri: ['mizzou'],
  'missouri-state': ['mo state', 'missouri st'], 'nc-state': ['nc state', 'north carolina state', 'ncsu'], 'new-mexico-state': ['nmsu', 'new mexico st'], 'north-carolina': ['unc', 'chapel hill'], 'north-dakota-state': ['ndsu'], 'north-texas': ['unt'], 'northern-illinois': ['niu'],
  northwestern: ['nu'], 'notre-dame': ['nd'], 'ohio-state': ['osu', 'ohio st'], 'oklahoma-state': ['osu', 'okstate', 'ok state', 'oklahoma st'], 'old-dominion': ['odu'], 'ole-miss': ['mississippi'], 'oregon-state': ['osu', 'oregon st'], 'penn-state': ['psu', 'penn st'],
  'sacramento-state': ['sac state', 'sacramento st', 'university of sacramento', 'sacramento state university'], 'sam-houston': ['sam houston state', 'shsu'], 'san-diego-state': ['sdsu', 'san diego st'], 'san-jose-state': ['sjsu', 'san jose st'], smu: ['southern methodist'], 'south-alabama': ['usa'], 'south-carolina': ['usc'], 'south-florida': ['usf'], 'southern-miss': ['southern mississippi'],
  tcu: ['texas christian'], 'texas-am': ['texas a and m', 'tamu', 'a and m'], 'texas-state': ['txst', 'texas st'], uab: ['alabama birmingham', 'alabama at birmingham'], ucf: ['central florida'], uconn: ['connecticut'], unlv: ['nevada las vegas'], usc: ['southern california', 'southern cal'], utah: ['u of u'], 'utah-state': ['usu', 'utah st'], utep: ['texas el paso', 'texas at el paso'], utsa: ['texas san antonio', 'texas at san antonio'],
  virginia: ['uva'], 'virginia-tech': ['va tech', 'vt', 'v tech', 'university of v tech'], washington: ['uw', 'u dub'], 'washington-state': ['wsu', 'wazzu', 'washington st'], 'west-virginia': ['wvu'], 'western-kentucky': ['wku'], 'western-michigan': ['wmu'], wyoming: ['wyo'], 'central-michigan': ['cmu'], 'eastern-michigan': ['emu'], temple: ['temple'], nevada: ['nevada reno', 'university of nevada reno'], tennessee: ['tennessee vols'], minnesota: ['minnesota gophers'], buffalo: ['ub', 'suny buffalo', 'university at buffalo', 'the university at buffalo'], 'coastal-carolina': ['coastal', 'ccu'], marshall: ['marshall'], memphis: ['memphis'], tulane: ['tulane'], tulsa: ['tulsa'], troy: ['troy'], akron: ['akron'], toledo: ['toledo'],
};

const flat = (value) => String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’'`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

const FORMS = new Map(SCHOOLS.map((school) => {
  const base = [school.name, ...school.aliases, ...(EXTRA_FORMS[school.id] || []), ...(DISTINCT_NICKNAMES[school.id] || [])];
  const forms = new Set();
  for (const name of base) {
    const key = flat(name);
    if (!key) continue;
    forms.add(key);
    forms.add(`university of ${key}`);
    forms.add(`${key} university`);
  }
  for (const name of [school.name, ...school.aliases, ...(EXTRA_FORMS[school.id] || [])]) {
    const key = flat(name);
    if (key) forms.add(`${key} ${flat(school.nickname)}`);
  }
  for (const word of [school.handle, ...school.altHandles]) forms.add(flat(word));
  return [school.id, [...forms].map((f) => f.split(' ')).sort((a, b) => b.length - a.length)];
}));

const EVERY_FORM = new Set([...FORMS.values()].flat().map((words) => words.join(' ')));

const words = (list) => new Set(list.split(/\s+/));
const TAIL = words('univ university universtiy univeristy unversity football fball fb athletics athletic program staff coaches team college');
const LEAD = words('sec the thee a an our da legendary great mighty prestigious amazing one and only historic');
const GENERIC = words('home hometown team my dream school university college program football coach staff the');
const AFTER = words(`tgfao tgbtg gtg amen day days week weeks earned earns a able absolutely after again agtg all am amazing an and another appreciate appreciated as at back be beyond big blessed bless blessing both but by cant can come
coach coaches continue could deeply definitely during especially even ever excited extremely feel feeling first for forever from fully further getting glad glory go god going good grateful great gratitude had has have having he her here hes his honored honoured huge humbled i id ill im in incredible incredibly is it its ive just keep know lets let look looking lord love loved made makes man may means me more most much must my never new next no not now of official officially oh omg on one only opportunity or our out over overly peace play please praise proud ready really recruiting religion roll second see she shout signing so special stay still such super take thank thankful thanks that the their them then there these they thing things this those through thrilled time to today tomorrow tonight too truly unbelievable until up us very via visit want war was way we welcome well went what when where while who will with without wow wouldnt yall yes yet you your yea yeah offer offered offers full ride scholarship preferred to play playing student athlete academic athletic career level division d1 fbs power conference sec acc head offensive defensive line backs receivers recruiter recruit
following last earlier yesterday week month season spring summer fall winter morning afternoon evening night recently finally earlier along alongside from to at in for with by of after before since thru through over per via rolltide gobucks gbo geaux hookem gigem boomer sooner wde weare scotex wreck em gunsup skol`);
const BEFORE = words(`recent that say says said announce announced of the thee a an and has have had just officially now today tonight also wow omg agtg breaking news update official new first big huge another adds add added picks pick picked up lands land landed earns earn earned receives receive received gets get got scholarship d1 fbs p4 power 4 offer offers offered to from with by at of in for his her my i after before then so yes yeah but again blessed glory god all thank you thanks coach football recruiting recruit alert wire s grateful excited proud class ncaa division one i am im we`);

const SEPARATOR = /[.!?,;:()\[\]{}|\n\r"“”‼•·–—~*=<>+\/\\]|\s-\s|\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

const tokenize = (segment) => segment.split(/\s+/).map((raw) => raw.trim()).filter(Boolean);
const untilTag = (tokens) => { const at = tokens.findIndex((t, i) => i > 0 && /^[@#]/.test(t)); return at < 0 ? tokens : tokens.slice(0, at); };

const LINK = /^(?:commit|commits|signee|pledge|has|have|just|officially|football|fb|university|now|also|scholarship|official|a|an|new|first|d1|the|re|extends|extended|extending|issues|issued|hands|handed|sends|sent|gives|gave)$/;
const tagName = (token) => flat(token.slice(1).replace(/([a-z])([A-Z])/g, '$1 $2'));

function nearly(a, b) {
  if (a === b) return true;
  if (b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i);
  const y = b.slice(i);
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
const isTag = (token) => /^[@#]/.test(token);

function matchStart(tokens, forms) {
  const plain = tokens.map((t) => flat(t)).join(' ').split(' ').filter(Boolean);
  let at = 0;
  while (at < plain.length && LEAD.has(plain[at])) at++;
  for (const form of forms) {
    if (form.every((word, i) => nearly(plain[at + i] || '', word))) return { rest: plain.slice(at + form.length), found: form.join(' ') };
  }
  return null;
}

function longerElsewhere(tokens, found, schoolId) {
  const length = found.split(' ').length;
  for (const [id, forms] of FORMS) {
    if (id === schoolId) continue;
    const other = matchStart(tokens, forms);
    if (other && other.found.split(' ').length > length && cleanTail(other.rest, byId.get(id))) return true;
  }
  return false;
}

function cleanTail(rest, school) {
  const own = new Set(flat(school.nickname).split(' '));
  let i = 0;
  while (i < rest.length && (TAIL.has(rest[i]) || [...own].some((word) => nearly(rest[i], word)))) i++;
  if (i >= rest.length) return true;
  return AFTER.has(rest[i]) || /^\d+$/.test(rest[i]);
}

const segmentBefore = (text) => {
  const parts = text.split(SEPARATOR);
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].trim()) return { part: parts[i], gap: i < parts.length - 1 };
  return { part: '', gap: false };
};

const JOIN = /^\s*(?:scholarship\s+|letter\s+)?(?:to\s+(?:play|continue|further|attend|join|pursue|kick|long\s+snap|snap|punt|extend|serve|compete)\b[^.!?\n]{0,90}?\b(?:from|by|at|with|for)\s+|to\s+(?:join|attend)\s+|(?:(?:today|tonight)\s+)?(?:from|by|at|with|to|for|form|frm|fron|fom|frim)(?:\s*:\s*|\s+))(?:the\s+opportunity\s+to\s+play\s+at\s+)?/i;

function listed(text, forms) {
  const join = text.match(JOIN);
  if (!join) return null;
  const items = text.slice(join[0].length).split(/[.!?\n]/)[0].split(/\s*(?:,|&|\band\b)\s*/i);
  for (let i = 0; i < items.length; i++) {
    const tokens = tokenize(items[i]);
    const found = tokens.length ? matchStart(tokens, forms) : null;
    if (found && i > 0 && !found.rest.some((word) => !TAIL.has(word) && !AFTER.has(word))) return items[i];
    const said = flat(items[i]).split(' ').filter((word) => word && !LEAD.has(word)).join(' ');
    if (!EVERY_FORM.has(said)) return null;
  }
  return null;
}

function phraseAfter(text) {
  const join = text.match(JOIN);
  if (!join) return null;
  const rest = text.slice(join[0].length).replace(/^[\s"'“”‘’(]+/, '');
  const segment = rest.split(SEPARATOR)[0];
  return tokenize(segment);
}

const TRIGGERS = {
  offer: /\bofff?er(?:s|ed|ing|d)?\b/gi,
  commit: /\b(?:de-?)?(?:commit(?:s|ted|ting|ment)?|pledged?|signed|signing|flipped|flips|flip)\b/gi,
};

function extendsName(phrase, schoolId) {
  const said = ` ${flat(phrase)} `;
  return FORMS.get(schoolId).some((form) => said.includes(` ${form.join(' ')} `));
}

export function verifySchool(raw, schoolId, kind = 'offer') {
  const first = confirmSchool(raw, schoolId, kind);
  if (first.verdict === 'confirmed') return { schoolId, check: 'confirmed' };
  const others = [];
  for (const school of SCHOOLS) {
    if (school.id === schoolId) continue;
    const result = confirmSchool(raw, school.id, kind);
    if (result.verdict === 'confirmed' && result.phrase && result.how !== 'hashtag') others.push(school.id);
  }
  if (others.length === 1 && kind === 'offer') return { schoolId: others[0], check: 'confirmed', corrected: schoolId };
  if (first.verdict === 'conflict' && (kind === 'offer' || extendsName(first.phrase, schoolId))) return null;
  return { schoolId, check: 'unconfirmed' };
}

function rivalCheer(text, school) {
  const cheers = [...text.matchAll(/#go([a-z]{4,})/gi)].map((m) => m[1].toLowerCase());
  if (!cheers.length) return false;
  const nick = (s) => flat(s.nickname).split(' ').pop();
  if (cheers.includes(nick(school))) return false;
  return SCHOOLS.some((other) => other.id !== school.id && ` ${flat(other.name)} `.includes(` ${flat(school.name)} `) && cheers.includes(nick(other)));
}

export function confirmSchool(raw, schoolId, kind = 'offer') {
  const result = readSchool(raw, schoolId, kind);
  return result.verdict === 'confirmed' && result.how === 'name' && rivalCheer(String(raw || ''), byId.get(schoolId)) ? { verdict: 'unclear' } : result;
}

function readSchool(raw, schoolId, kind) {
  const school = byId.get(schoolId);
  if (!school) return { verdict: 'unclear' };
  const forms = FORMS.get(schoolId);
  const text = decodeEntities(String(raw || '')).normalize('NFKC').replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:\u{1F17E}️?|⭕️?)\s*(?=ff(?:er|a))/giu, 'O')
    .replace(/\b(from|by|at|with|to|of|the|thee)[ \t]*(?:\r?\n[ \t]*)+/gi, '$1 ')
    .replace(/\b(university of)(?:\s+university of)+\b/gi, '$1')
    .replace(/(?<=[A-Za-z])#(?=[A-Za-z])/g, ' #')
    .replace(/\bAT&T\b/g, 'A&T')
    .replace(/\bA\s*&\s*M\b/gi, 'A and M')
    .replace(/\b(of|from)(?:\s+\1\b)+/gi, '$1')
    .replace(/\(\s*(?:FBS|FCS|D1|DI)\s*\)\s*/gi, '')
    .replace(/\(\s*offer\s*\)/gi, ' offer ')
    .replace(/\boffer\s+for\s+football\s+from\b/gi, 'offer from')
    .replace(/\bSEC\s+school\s+to\s+/gi, '')
    .replace(/\bAmerica[’']?s\s+team\s+at\s+/gi, '')
    .replace(/\bNevada\s*[,-]\s*Las\s+Vegas\b/gi, 'UNLV')
    .replace(/\(\s*UNC\s*\)\s*Charlotte/gi, 'UNC Charlotte')
    .replace(/\bCarolina\s*,\s*Charlotte\b/gi, 'Carolina at Charlotte')
    .replace(/\bMiami\s+University\s*\(\s*(?:OH|Ohio)\s*\)/gi, 'Miami of Ohio')
    .replace(/\bMiami\s*\(\s*(?:OH|Ohio)\s*\)/gi, 'Miami of Ohio')
    .replace(/\bMiami\s*\(\s*(?:FL|Fla\.?|Florida)\s*\)/gi, 'Miami Florida');
  const handles = [...text.matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((m) => m[1].toLowerCase());
  const tagged = handles.some((h) => HANDLES.get(h) === schoolId);
  const alien = [];
  const directAfter = (full, match) => {
    const ahead = full.slice(match.index + match[0].length);
    const dashed = ahead.match(/^\s*(?::|-|–|—|➡️?|→|>)\s*/);
    const noun = /^offer$/i.test(match[0]) && /\b(?:an?|my|first|1st|2nd|3rd|\d+th|new|d1|scholarship|official)\s+$/i.test(full.slice(0, match.index));
    const spaced = noun ? ahead.match(/^\s+(?:["“'‘]\s*)?/) : null;
    const cut = dashed || spaced;
    if (!cut) return null;
    const named = untilTag(tokenize(ahead.slice(cut[0].length).split(SEPARATOR)[0]));
    const found = named.length && !isTag(named[0]) ? matchStart(named, forms) : null;
    return found && cleanTail(found.rest, school) ? { verdict: 'confirmed', how: 'name', phrase: named.slice(0, 6).join(' ') } : null;
  };
  const before = (match) => {
    const head = text.slice(0, match.index);
    const { part, gap } = segmentBefore(head);
    if (gap && !/[‼!🚨]/u.test(head.slice(-4))) return null;
    const said = tokenize(part).map((t) => {
      if (t.startsWith('#')) return forms.some((f) => f.join(' ') === tagName(t)) ? tagName(t) : '';
      return t.startsWith('@') ? '' : flat(t);
    }).join(' ').split(' ').filter(Boolean);
    while (said.length && LINK.test(said[said.length - 1])) said.pop();
    const own = flat(school.nickname).split(' ');
    const ends = () => forms.some((f) => f.length <= said.length && f.every((word, i) => said[said.length - f.length + i] === word));
    while (said.length && own.includes(said[said.length - 1]) && !ends()) said.pop();
    for (const form of forms) {
      const start = said.length - form.length;
      if (start < 0 || !form.every((word, i) => said[start + i] === word)) continue;
      const prior = said[start - 1];
      if (!prior || BEFORE.has(prior) || /^20\d\d$/.test(prior)) return { verdict: 'confirmed', how: 'name', phrase: said.slice(Math.max(0, start - 1)).join(' ') };
      if (!EVERY_FORM.has(`${prior} ${form.join(' ')}`)) alien.push(`${prior} ${form.join(' ')}`);
    }
    return null;
  };
  const thanked = text.split(SEPARATOR).some((part) => {
    const said = tokenize(part).map((t) => (t.startsWith('@') ? '|' : flat(t.replace(/^#/, '').replace(/([a-z])([A-Z])/g, '$1 $2')))).join(' ').split(' ').filter(Boolean);
    return said.some((word, at) => word === 'for' && /^(?:offering|(?:(?:the|this|that|an|your|my) )?offer\b)/.test(said.slice(at + 1, at + 4).join(' ')) && forms.some((form) => {
      const start = at - form.length;
      if (start < 0 || !form.every((w, i) => said[start + i] === w)) return false;
      const prior = said[start - 1];
      return !prior || BEFORE.has(prior) || prior === '|';
    }));
  });
  for (const match of text.matchAll(TRIGGERS[kind])) {
    const recipient = /\bextend(?:s|ed|ing)?\s+(?:an?\s+)?(?:[\w-]+\s+){0,2}$/i.test(text.slice(0, match.index))
      && /^\s*(?:scholarship\s+)?to\b/i.test(text.slice(match.index + match[0].length));
    const item = recipient ? null : listed(text.slice(match.index + match[0].length), forms);
    if (item) return { verdict: 'confirmed', how: 'name', phrase: item };
    const tokens = recipient ? null : phraseAfter(text.slice(match.index + match[0].length));
    if (tokens?.length) {
      const first = tokens.find((t, i) => i > 3 || !LEAD.has(flat(t))) || tokens[0];
      if (first.startsWith('#') && FORMS.get(schoolId).some((f) => f.join(' ') === tagName(first))) return { verdict: 'confirmed', how: 'hashtag', phrase: first };
      if (first.startsWith('#') || /^coach$/i.test(flat(first))) {
        const lead = before(match);
        if (lead) return lead;
        continue;
      }
      if (first.startsWith('@')) {
        const handle = first.slice(1).replace(/\W+$/, '').toLowerCase();
        if (HANDLES.get(handle) === schoolId) return { verdict: 'confirmed', how: 'handle', phrase: first };
        if (!HANDLES.has(handle) && /(?:football|fball|ftbl|ftball|athletics|_?fb|_ath)\d*$/i.test(handle)) alien.push(first);
      } else {
        const named = untilTag(tokens);
        const joined = named.findIndex((t, i) => i >= 1 && i <= 3 && /^(?:and|&)$/i.test(t));
        const lead = matchStart(named, forms) || (joined > 0 && named.slice(0, joined).every((t) => /^[A-Z]/.test(t)) ? matchStart(named.slice(joined + 1), forms) : null);
        if (lead) {
          if (cleanTail(lead.rest, school) && !longerElsewhere(named, lead.found, schoolId)) return { verdict: 'confirmed', how: 'name', phrase: named.slice(0, 6).join(' ') };
          alien.push(named.slice(0, 6).join(' '));
        } else {
          const word = flat(first).split(' ')[0];
          const said = flat(named.filter((t) => !t.startsWith('@')).join(' ')).split(' ').filter(Boolean);
          const mascots = new Set(flat(school.nickname).split(' '));
          const own = new Set(forms.flat());
          const loose = said.every((w) => GENERIC.has(w) || LEAD.has(w) || AFTER.has(w))
            || (tagged && said.some((w) => mascots.has(w)) && said.every((w) => GENERIC.has(w) || LEAD.has(w) || AFTER.has(w) || mascots.has(w)))
            || (tagged && said.filter((w) => !AFTER.has(w) && !LEAD.has(w)).every((w) => own.has(w)));
          if (word && !AFTER.has(word) && !/^\d/.test(word) && !loose) alien.push(named.slice(0, 6).join(' '));
        }
      }
    }
    const direct = directAfter(text, match);
    if (direct) return direct;
    const lead = before(match);
    if (lead) return lead;
  }
  if (alien.length) return { verdict: 'conflict', phrase: alien[0] };
  if (thanked) return { verdict: 'confirmed', how: 'name' };
  if (tagged) return { verdict: 'confirmed', how: 'handle' };
  if ([...text.matchAll(/#([A-Za-z0-9_]{2,30})/g)].some((m) => HASHTAGS.get(m[1].toLowerCase()) === schoolId)) return { verdict: 'confirmed', how: 'hashtag' };
  return { verdict: 'unclear' };
}
