import { SCHOOLS, HANDLES, HASHTAGS, findSchools, foreignInstitution, explicitNonFbsOfferTarget, writtenNameConflict, joinWrappedNames, namePhrases, norm } from './schools.js';
import { decodeEntities } from '../lib/store.js';
import { tagsFor } from './staff.js';

const OTHER_SPORT = /\b(?:baseball|softball|basketball|soccer|volleyball|lacrosse|golf|tennis|wrestling|rowing|hockey)\b|\bflag\s+football\b|\b(?:women|womens|girls|ladies)(?:['’]s)?\s+(?:flag\s+)?(?:football|team|program)\b/i;

const OFFER_VERB = /\b(?:offers?|offered|offering)\b/i;
const OFFER_VERB_ALL = /\b(?:offers?|offered|offering)\b/gi;
const OFFER_VERB_FALLBACK = /\b(?:scholarships?)\b/i;
const OBJECT_JOIN = /^\s*(?:scholarship\s+)?(?:to\s+(?:play|continue|further|attend|join)\b[^.!?\n]{0,90}?\b)?(?:from|by|at|with)\s+|^\s*to\s+play\s+(?=@)|^\s*(?:scholarship\s+)?to\s+(?=(?:[Tt]he\s+|[Tt]hee\s+)?(?:@|#?[A-Z]))/;
const SENTENCE = /(?<=[.!?\n‼])/;
const PERSONAL = /^(?:coach|the\s+coach|head\s+coach|my|i|god|agtg|thank|thanks|blessed|wow|after|a|an)\b/i;
const TARGET_END = /\b(?:and\s+(?:is|was|will|has|have|plans|says|can't|cannot)|while|ahead\s+of|before|following|during|(?:is\s+|will\s+be\s+)?visit(?:ing|s|ed)?)\b/i;
const FOREIGN_HINT = /\b(?:college|university|prep(?:aratory)?|academy|institute|juco|christian|cc)\b|@\w*(?:prep|academy|acad|college|univ|juco)\w*/i;
const FILLER = /^(?:the|a|an|my|our|coach|coaches|and|for|to|thank|thanks|you|i|im|i'm|after|so|very|truly|blessed|grateful|excited|honored|god|agtg|this|that|opportunity|play|football|next|level)$/i;
const TEAM_HANDLE = /(?:football|fball|ftbl|ftball|athletics)_?\d*$/i;
const LIST_JOIN = /\s*(?:,|&|\band\b|\+|\/)\s*/i;

const handlesIn = (text) => [...String(text || '').matchAll(/@([A-Za-z0-9_]{2,15})/g)].map((x) => x[1].toLowerCase());
const solidSchools = (text) => [...new Set(findSchools(text).filter((x) => x.id && x.confidence >= 0.9).map((x) => x.id))];

export function offerSpans(text) {
  const spans = [];
  for (const sentence of decodeEntities(text || '').split(SENTENCE)) {
    for (const m of sentence.matchAll(OFFER_VERB_ALL)) {
      const after = sentence.slice(m.index + m[0].length);
      const found = after.match(OBJECT_JOIN) || after.match(new RegExp(OBJECT_JOIN.source, 'i'));
      const recipient = !!found && /^\s*(?:scholarship\s+)?to\s+/i.test(found[0])
        && (/\bextend(?:s|ed|ing)?\s+(?:an?\s+)?(?:\w+\s+)?$/i.test(sentence.slice(0, m.index))
          || /^[^.!?\n]{0,60}?\b(?:commit|QB|RB|WR|TE|OT|OL|DL|DE|EDGE|LB|CB|DB|ATH|prospect|recruit)\b/.test(after.slice(found[0].length)));
      const join = recipient ? null : found;
      if (join) spans.push({ text: after.slice(join[0].length).split(TARGET_END)[0], form: 'object' });
      else spans.push({ text: sentence.slice(0, m.index), form: 'subject' });
    }
  }
  return spans;
}

export function offerSpan(text) {
  const src = decodeEntities(text || '');
  const object = offerSpans(src).find((s) => s.form === 'object');
  if (object) return object;
  for (const sentence of src.split(SENTENCE)) {
    const m = sentence.match(OFFER_VERB) || sentence.match(OFFER_VERB_FALLBACK);
    if (m) return { text: sentence.slice(0, m.index), form: 'subject' };
  }
  return { text: src, form: 'whole' };
}

export function seedDisplayAffiliations(post, cache, observedAt = new Date().toISOString()) {
  cache.accounts ||= {};
  for (const m of post.mentioned || []) {
    const h = String(m.handle || '').toLowerCase(); if (!h || cache.accounts[h]) continue;
    const d = norm(m.name || '');
    const hits = SCHOOLS.filter((s) => d === norm(s.name) || d === norm(s.name + ' ' + s.nickname));
    if (hits.length === 1) cache.accounts[h] = { handle: h, displayName: m.name || null, affiliationType: 'program', fbsSchoolId: hits[0].id, source: 'tagged_display_name', confidence: 0.98, checkedAt: observedAt, expiresAt: new Date(new Date(observedAt).getTime() + 14 * 864e5).toISOString() };
  }
}

export function linkedSchools(handles, cache) {
  const now = new Date().toISOString();
  return [...new Set(handles.map((h) => cache.accounts?.[h])
    .filter((a) => a && a.fbsSchoolId && a.expiresAt > now && /coach|program/.test(a.affiliationType || ''))
    .map((a) => a.fbsSchoolId))];
}

function namesSomethingElse(clause, coaches) {
  const first = String(clause || '').replace(/^[\s!.,:;-]+/, '').split(/[\s,!.]+/).filter(Boolean)[0];
  if (!first || first.startsWith('#')) return false;
  if (first.startsWith('@')) return !coaches.includes(first.slice(1).replace(/\W+$/, '').toLowerCase());
  return /^[A-Za-z]/.test(first) && !FILLER.test(first.replace(/[^A-Za-z']/g, ''));
}

function offeringCoachSchool(post, text, span, cache) {
  const cued = tagsFor({ ...post, text });
  const tagged = [...new Set(handlesIn(text))].filter((h) => /coach/i.test(h) || cache.accounts?.[h]?.affiliationType === 'coach');
  const offerers = cued.length ? cued : tagged.length === 1 ? tagged : [];
  const trusted = offerers.filter((h) => cache.accounts?.[h]?.affiliationType === 'coach');
  const linked = linkedSchools(trusted, cache);
  if (linked.length !== 1) return null;
  if (span.form === 'object' && namesSomethingElse(span.text, trusted)) return null;
  if (FOREIGN_HINT.test(text) || handlesIn(text).some((h) => !HANDLES.has(h) && TEAM_HANDLE.test(h))) return null;
  const prose = text.replace(/[@#][A-Za-z0-9_]+/g, ' ');
  const written = solidSchools(prose);
  if (written.length && !written.includes(linked[0])) return null;
  if (foreignInstitution(prose)) return null;
  return linked[0];
}

export function resolveCommitTarget(post, signal, cache = { accounts: {} }) {
  const raw = joinWrappedNames(decodeEntities(signal.clause || ''));
  const clause = raw.replace(/\s+/g, ' ').trim();
  const evidence = { targetText: clause.slice(0, 180) };
  if (!clause) return { status: 'rejected', reason: 'no_target_clause', evidence };
  if (OTHER_SPORT.test(clause)) return { status: 'rejected', reason: 'other_sport_target', evidence };
  const scoped = signal.form === 'whole' ? decodeEntities(post.text || '') : clause;
  const handles = [...new Set(handlesIn(scoped))];
  const official = [...new Set(handles.map((h) => HANDLES.get(h)).filter(Boolean))];
  if (official.length === 1) return { status: 'accepted', schoolId: official[0], reason: 'official_school_tag', evidence: { ...evidence, schoolEvidenceType: 'official_school_tag', affiliationSource: 'fbs_handle' } };
  if (official.length > 1) return { status: 'rejected', reason: 'conflicting_official_targets', evidence };
  if (signal.form === 'whole') return { status: 'rejected', reason: 'commit_school_not_tagged', evidence };
  if (signal.form === 'object' && (explicitNonFbsOfferTarget('offer from ' + clause) || foreignInstitution(clause))) {
    return { status: 'rejected', reason: 'explicit_non_fbs_target', evidence };
  }
  const bare = clause.replace(/@[A-Za-z0-9_]+/g, ' ').replace(/#([A-Za-z0-9_]+)/g, ' $1 ');
  const hits = findSchools(bare).filter((x) => x.id && x.confidence >= 0.8);
  const solid = hits.filter((x) => x.confidence >= 0.9);
  if (solid.length === 1 && hits.length === 1) {
    const conflict = signal.form === 'object' ? writtenNameConflict(clause, solid[0].id) : null;
    if (conflict) return { status: 'rejected', reason: 'written_name_not_school', evidence: { targetText: conflict.slice(0, 180) } };
    return { status: 'accepted', schoolId: solid[0].id, reason: 'full_school_name', evidence: { ...evidence, schoolEvidenceType: 'full_school_name', affiliationSource: solid[0].method } };
  }
  if (hits.length === 1 && post.searchedSchoolId && hits[0].id === post.searchedSchoolId) {
    return { status: 'accepted', schoolId: hits[0].id, reason: 'search_school_match', evidence: { ...evidence, schoolEvidenceType: 'search_school_match', affiliationSource: hits[0].method } };
  }
  const ambiguous = findSchools(bare).filter((x) => !x.id && x.candidates);
  if (!hits.length && ambiguous.length === 1 && post.searchedSchoolId && ambiguous[0].candidates.includes(post.searchedSchoolId)) {
    return { status: 'accepted', schoolId: post.searchedSchoolId, reason: 'search_school_match', evidence: { ...evidence, schoolEvidenceType: 'search_school_match', affiliationSource: 'ambiguous_name' } };
  }
  const coaches = handles.filter((h) => cache.accounts?.[h]);
  const linked = linkedSchools(coaches, cache);
  if (linked.length === 1 && !FOREIGN_HINT.test(clause) && !namesSomethingElse(clause, coaches)) return { status: 'accepted', schoolId: linked[0], reason: 'coach_affiliation', evidence: { ...evidence, schoolEvidenceType: 'coach_affiliation', affiliationSource: 'profile_cache' } };
  if (hits.length > 1) return { status: 'rejected', reason: 'ambiguous_target', evidence };
  return { status: 'rejected', reason: 'unresolved_commit_target', evidence };
}

const accept = (schoolId, type, source, targetText) => ({ status: 'accepted', schoolId, reason: type,
  evidence: { targetText: String(targetText || '').slice(0, 180), schoolEvidenceType: type, affiliationSource: source } });

export function resolveOfferTarget(post, cache = { accounts: {} }) {
  const text = joinWrappedNames(decodeEntities(post.text || ''));
  const span = offerSpan(text);
  const clause = span.text;
  const evidence = { targetText: clause.slice(0, 180) };
  if (OTHER_SPORT.test(clause)) return { status: 'rejected', reason: 'other_sport_target', evidence: {} };
  if (explicitNonFbsOfferTarget(text) || (span.form !== 'whole' && foreignInstitution(clause))) {
    return { status: 'rejected', reason: 'explicit_non_fbs_target', evidence };
  }
  const objectHandle = span.form === 'object' && clause.match(/^\s*(?:the\s+)?@([A-Za-z0-9_]{2,15})/i);
  if (objectHandle && !HANDLES.has(objectHandle[1].toLowerCase()) && /(?:football|fball|athletics|_fb|fb)$/i.test(objectHandle[1])) {
    return { status: 'rejected', reason: 'non_fbs_handle_target', evidence };
  }

  const handles = handlesIn(text);
  const taggedFbs = (post.mentioned || []).some((m) => HANDLES.has(String(m.handle || '').toLowerCase()))
    || handles.some((h) => HANDLES.has(h));
  const hits = solidSchools(clause);
  const namedObject = span.form === 'object' && hits.length === 1 && !writtenNameConflict(clause, hits[0]);
  if (!taggedFbs && !namedObject) {
    const foreignTag = (post.mentioned || []).find((m) => {
      const name = String(m.name || '').replace(/\b(?:FB|Football|Athletics|Recruiting)\b/gi, ' ').trim();
      return name.split(/\s+/).length >= 2 && foreignInstitution(name);
    });
    if (foreignTag) return { status: 'rejected', reason: 'non_fbs_program_tagged', evidence: { targetText: String(foreignTag.name).slice(0, 180) } };
  }

  if (span.form === 'object' && hits.length === 1) {
    const tagged = handlesIn(clause).some((h) => HANDLES.get(h) === hits[0]);
    if (tagged) return accept(hits[0], 'official_school_tag', 'fbs_handle', clause);
    if (namedObject) return accept(hits[0], 'full_school_name', 'name', clause);
  }

  const official = [...new Set(handles.map((h) => HANDLES.get(h)).filter(Boolean))];
  if (official.length === 1) return accept(official[0], 'official_school_tag', 'fbs_handle', clause);
  if (official.length > 1) {
    const inClause = [...new Set(handlesIn(clause).map((h) => HANDLES.get(h)).filter(Boolean))];
    if (inClause.length === 1) return accept(inClause[0], 'official_school_tag', 'fbs_handle', clause);
    return { status: 'pending', reason: 'conflicting_official_targets', evidence };
  }
  if (hits.length === 1 && span.form !== 'whole') {
    const conflict = writtenNameConflict(clause, hits[0]);
    if (conflict) return { status: 'rejected', reason: 'written_name_not_school', evidence: { targetText: conflict.slice(0, 180) } };
  }
  if (hits.length === 1) return accept(hits[0], 'full_school_name', 'name', clause);
  if (hits.length > 1) return { status: 'pending', reason: 'ambiguous_target', evidence };

  const named = namePhrases(clause.replace(/[@#][A-Za-z0-9_]+/g, ' ')).some((p) => p.start <= 1 && !PERSONAL.test(p.text.trim()));
  if (span.form === 'object' && named) return { status: 'rejected', reason: 'explicit_non_fbs_target', evidence };

  const coached = offeringCoachSchool(post, text, span, cache);
  if (coached) return accept(coached, 'coach_affiliation', 'coach_profile', clause);
  const linked = linkedSchools(handles, cache);
  const tagged = [...new Set([...text.matchAll(/#([A-Za-z0-9_]{2,30})/g)].map((m) => HASHTAGS.get(m[1].toLowerCase())).filter(Boolean))];
  if (tagged.length === 1 && (!linked.length || linked.includes(tagged[0])) && !FOREIGN_HINT.test(text)
    && !(span.form === 'object' && namesSomethingElse(span.text, []))) return accept(tagged[0], 'school_hashtag', 'hashtag', clause);

  const prose = text.replace(/https?:\/\/\S+/g, ' ').replace(/[@#][A-Za-z0-9_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const whole = solidSchools(prose);
  if (!named && whole.length === 1 && prose.length <= 160 && !foreignInstitution(prose)) return accept(whole[0], 'full_school_name', 'name', prose);
  return { status: 'pending', reason: 'unresolved_offer_target', evidence };
}

export function listedTargets(post) {
  const out = [];
  for (const span of offerSpans(joinWrappedNames(decodeEntities(post.text || '')))) {
    if (span.form !== 'object') continue;
    const parts = span.text.split(/[.!?\n‼]/)[0].split(LIST_JOIN).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const found = [];
    for (const part of parts) {
      const ids = solidSchools(part);
      if (ids.length !== 1) break;
      found.push(ids[0]);
    }
    if (found.length >= 2) out.push(...found);
  }
  return [...new Set(out)];
}
