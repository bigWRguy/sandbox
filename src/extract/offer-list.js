import { decodeEntities } from '../lib/store.js';
import { SCHOOLS, HANDLES, norm, joinWrappedNames } from '../resolve/schools.js';
import { EXTRA_FORMS } from '../resolve/confirm.js';

const AMBIGUOUS = new Set(['usc', 'osu', 'msu', 'uw', 'um', 'uc', 'ua', 'nu', 'ub', 'cu', 'tu', 'ul', 'ut', 'ou', 'usa', 'ku', 'au', 'su', 'u']);

const FORMS = (() => {
  const out = new Map();
  const add = (form, id) => {
    const key = norm(form);
    if (key.length < 2) return;
    if (!out.has(key)) out.set(key, new Set());
    out.get(key).add(id);
  };
  for (const s of SCHOOLS) {
    const nickname = norm(s.nickname);
    for (const name of [s.name, ...s.aliases, ...(EXTRA_FORMS[s.id] || [])]) {
      if (norm(name) === nickname) continue;
      for (const form of [name, `university of ${name}`, `${name} university`, `${name} ${s.nickname}`]) add(form, s.id);
    }
  }
  return out;
})();

const school = (item) => {
  const handles = [...item.matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((m) => HANDLES.get(m[1].toLowerCase())).filter(Boolean);
  const words = norm(item.replace(/@[A-Za-z0-9_]+/g, ' '))
    .replace(/^(?:\d{1,2} |and |the |thee )+/, '').replace(/(?: football| fb| offer(?:ed)?)+$/, '').trim();
  if (!words) return handles.length === 1 ? handles[0] : null;
  if (AMBIGUOUS.has(words)) return null;
  const hit = FORMS.get(words);
  if (!hit || hit.size !== 1) return null;
  const id = [...hit][0];
  return handles.length && !handles.includes(id) ? null : id;
};

const CUE = /(?:\boffers?(?:\s+list)?(?:\s+(?:so\s+far|thus\s+far|to\s+date|received|currently|as\s+of\s+(?:today|now|[\d\/.]{3,10}|[A-Za-z]{3,9}\.?\s*\d{0,4})))?\s*(?::|⬇️?|\u{1F447}\u{1F3FB}?|\u{1F447}[\u{1F3FC}-\u{1F3FF}]?|➡️?|\n|\s[-–—]\s)|\boffers?\s+(?:from|to\s+(?:play|continue)(?:\s+(?:my\s+)?(?:football|education|career|academic\s+and\s+athletic\s+career))*\s+(?:at|for|with))\b|\b(?:schools|programs|colleges|universities)\s+(?:that\s+)?(?:have\s+)?offered(?:\s+me)?\b\s*:?)/giu;
const STOP = /\b(?:interest(?:ed|s)?|visit(?:s|ed|ing)?|camps?|top\s*\d|final(?:ists?)?|(?:de)?commit(?:s|ted|ment|ting)?|invites?|talking|in\s+contact|contact|hudl|tags?|hashtags?|email)\b/i;
const NO_OFFER = /\bwalk[\s-]?on\b|\bPWO\b|\bhis\s+offers\b|\bcongrat\w*|\b(?:baseball|basketball|softball|soccer|volleyball|lacrosse|track)\s+offers?\b|\b(?:no|zero|waiting|hoping|praying)\b[^.!?\n]{0,30}\boffers?\b/i;
const SPLIT = /(?<=@\w{2,15})\s+(?=@)|\n|[,;|•·▪▫●]|\s[\/&+]\s|\s&amp;\s|\band\b|\s[-–—]\s|(?<![A-Za-z])\d{1,2}[.)]\s|[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}️]+|[.!?]+(?:\s|$)/u;

const SOMEONE_ELSE = /\b(?:he|his|him|she|her|hers|they|their|them)\b/i;
const THIRD_VERB = /(?<!\bgod\s)\b(?:has|holds|boasts|drawn|draws|reports)\b(?!\s+(?:blessed\s+me|been\s+good|allowed\s+me))[^.!?\n]{0,40}\boffers?\b/i;
const SELF = /\b(?:i|i'm|i\u2019m|im|i've|i\u2019ve|ive|my|me|blessed|grateful|thankful|honou?red|currently\s+hold(?:ing)?|holding)\b/i;

function aboutAuthor(text, author) {
  const last = String(author.name || '').split(/\s+/).filter((w) => !/^(?:jr|sr|ii|iii|iv)\.?$/i.test(w)).pop();
  const year = author.classYear ? new RegExp(`\\b(?:${author.classYear}|c\\/?o\\s*['\u2019]?${String(author.classYear).slice(2)}|class\\s+of\\s+['\u2019]?${String(author.classYear).slice(2)})\\b`, 'i') : null;
  return SELF.test(text) || /\b[5-7]\s*['\u2019]\s*\d{1,2}\b/.test(text) || (!!year && year.test(text)) || (!!last && last.length > 2 && text.toLowerCase().includes(last.toLowerCase()));
}

export function offerList(raw, author = {}, { bio = false } = {}) {
  const text = joinWrappedNames(decodeEntities(String(raw || '')).normalize('NFKC').replace(/https?:\/\/\S+/g, ' '));
  if (!/offer/i.test(text) || NO_OFFER.test(text) || SOMEONE_ELSE.test(text) || THIRD_VERB.test(text)) return [];
  const found = new Set();
  for (const cue of text.matchAll(CUE)) {
    const labelled = !/\b(?:from|at|for|with|offered(?:\s+me)?)\s*:?$/i.test(cue[0].trim());
    const lead = text.slice(Math.max(0, cue.index - 90), cue.index + cue[0].length);
    if (!bio && (labelled ? !aboutAuthor(text, author) : !SELF.test(lead))) continue;
    let tail = text.slice(cue.index + cue[0].length, cue.index + cue[0].length + 700);
    const stop = tail.search(STOP);
    if (stop >= 0) tail = tail.slice(0, stop);
    if (!labelled) {
      const end = tail.search(/[!?]+(?:\s|$)/);
      if (end >= 0) tail = tail.slice(0, end);
    }
    const items = tail.split(SPLIT).map((item) => String(item || '').trim()).filter(Boolean);
    const run = [];
    let misses = 0;
    for (const item of items) {
      const id = school(item);
      if (id) { run.push(id); misses = 0; continue; }
      if (item.split(/\s+/).length > 5 || /:$/.test(item) || ++misses > 2) break;
    }
    if (new Set(run).size >= 2) for (const id of run) found.add(id);
  }
  return [...found];
}

const RECAP = /\b(?:so\s+far|to\s+date|currently|current|hold(?:ing|s)?|over\s+the\s+(?:past|last)|throughout|all\s+(?:of\s+)?(?:the|my)|offer\s*list|list\s+of)\b/i;

export const recapList = (text, count) => count >= 3 || RECAP.test(String(text || ''));
