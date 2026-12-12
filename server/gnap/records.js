/** What the co-located resource server returns for a request that names record categories: each category from the patient's Lists files, within the period asked for, with real names or made-up ones (Documentation/Blinded_Notary_Spec.md §3.2.1, §4 Step 7). */
import { CATEGORY_KEYS, datatypeLabel } from '../request-vocabulary.js';
import { applyPseudonymMapping, releaseMapping } from '../privacyFilter.js';
import { sectionBody } from '../utils/summary-sections.js';
import { artifactFor } from './grants.js';

/** Where utils/lists-processor.js saves a category: `<userId>/Lists/lab_results.md`. */
export const categoryFileKey = (userId, key) => `${userId}/Lists/${key.replace(/-/g, '_')}.md`;

const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
const DATE_WORDS = /^([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})/;

/** 'Aug 11, 2025' → '2025-08-11'; null when it is not a date. */
export const isoDate = (words) => {
  const m = DATE_WORDS.exec(String(words || '').trim());
  const month = m && MONTHS[m[1].toLowerCase()];
  return month ? `${m[3]}-${month}-${m[2].padStart(2, '0')}` : null;
};

/**
 * A category file as lists-processor.js writes it: a title, a count, then
 * observations separated by `---`, each with a `**Date:** … | **Page:** …`
 * line and one line of text that starts with the same date.
 * → [{ date: 'YYYY-MM-DD' | null, text, page? }], newest first, undated
 * last. `page` is the page of the patient's source file (their Apple
 * Health export) the entry came from, when the list says.
 */
export function parseCategoryFile(fileText) {
  const body = String(fileText || '').split('\n')
    .filter((line, i) => !(i === 0 && line.startsWith('# ')) && !/^\*\*Total Observations:\*\*/.test(line))
    .join('\n');
  const observations = [];
  for (const chunk of body.split(/\n---\n/)) {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    let date = null;
    let page = null;
    if (/^\*\*(Date|Page):\*\*/.test(lines[0])) {
      const meta = lines.shift();
      const m = /\*\*Date:\*\*\s*([^|]+)/.exec(meta);
      date = m ? isoDate(m[1]) : null;
      const p = /\*\*Page:\*\*\s*(\d{1,5})\b/.exec(meta);
      page = p ? Number(p[1]) : null;
    }
    let text = lines.join(' ');
    const lead = DATE_WORDS.exec(text);
    if (lead) {
      date = date || isoDate(lead[0]);
      text = text.slice(lead[0].length).trim();
    }
    // A date with nothing after it says nothing.
    if (text) observations.push({ date, text, ...(page ? { page } : {}) });
  }
  return observations
    .map((o, i) => ({ o, i }))
    .sort((a, b) => (a.o.date && b.o.date ? b.o.date.localeCompare(a.o.date) : a.o.date ? -1 : b.o.date ? 1 : 0) || a.i - b.i)
    .map(({ o }) => o);
}

const inPeriod = (date, period) => (!period.start || date >= period.start) && (!period.end || date <= period.end);

/** The patient's verified documents with real names: the summary as verified, or its two sections. */
const identifiedDocument = (userDoc, datatype) => {
  const summary = String(userDoc?.patientSummary || '').trim();
  if (!summary || !userDoc?.patientSummaryVerifiedAt) return '';
  if (datatype === 'patient-summary') return summary;
  const meds = sectionBody(summary, 'current medications');
  const allergies = sectionBody(summary, 'allergies');
  return meds || allergies
    ? `Current Medications\n${meds || 'Not documented.'}\n\nAllergies\n${allergies || 'Not documented.'}`
    : '';
};

/**
 * One datatype of a request, ready to leave, or null when the patient has
 * nothing there to share.
 *
 * `store.get(key)` reads a file from the patient's storage. `form` is
 * 'identified' or 'pseudonymized' (gnap/grants.js answerForm decides which).
 * A period applies to the dated entries of a category. An undated entry
 * (an allergy list, say) is a standing fact: it is always included, marked
 * "undated", and counted. A verified document is returned whole. Each
 * entry ends with the page of the source file it came from, "(p. 12)",
 * when the list gives one: the patient's own file, so the page number is
 * all that leaves.
 *
 * → { datatype, label, form, count, text, undated? }
 */
export async function readDatatype({ store, userDoc, datatype, period = null, form = 'pseudonymized' }) {
  const label = datatypeLabel(datatype);
  if (!CATEGORY_KEYS.includes(datatype)) {
    // The pseudonymized documents are the ones the patient verified (I-3).
    const text = form === 'identified' ? identifiedDocument(userDoc, datatype) : (artifactFor(userDoc, datatype)?.text || '');
    return text ? { datatype, label, form, count: 1, text } : null;
  }
  const file = await store.get(categoryFileKey(userDoc.userId || userDoc._id, datatype));
  const all = file ? parseCategoryFile(file) : [];
  if (!all.length) return null;
  const kept = period ? all.filter((o) => !o.date || inPeriod(o.date, period)) : all;
  const raw = kept.map((o) => `- ${o.date || 'undated'}: ${o.text}${o.page ? ` (p. ${o.page})` : ''}`).join('\n');
  const text = form === 'identified' ? raw : applyPseudonymMapping(releaseMapping(userDoc, raw), raw);
  return {
    datatype, label, form, count: kept.length, text,
    ...(period ? { undated: kept.filter((o) => !o.date).length } : {})
  };
}

/**
 * Every datatype of a request. → { parts, unavailable }: `unavailable`
 * lists the datatypes the patient has nothing to share for.
 */
export async function readDatatypes({ store, userDoc, datatypes, period = null, form = 'pseudonymized' }) {
  const parts = [];
  const unavailable = [];
  for (const datatype of datatypes) {
    const part = await readDatatype({ store, userDoc, datatype, period, form });
    if (part) parts.push(part); else unavailable.push(datatype);
  }
  return { parts, unavailable };
}

/** The datatypes the patient has something to share for (the decision's fail-closed check, I-3). */
export async function availableDatatypes({ store, userDoc, datatypes }) {
  const { parts } = await readDatatypes({ store, userDoc, datatypes });
  return new Set(parts.map((p) => p.datatype));
}
