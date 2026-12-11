/** The shared request vocabulary: record categories, and the access request that names them, as used by GNAP requests, the patient's rules and UCAN (Documentation/Blinded_Notary_Spec.md §3.2.1). */

/** The access type that carries this vocabulary. `…:v1` (gnap/grants.js) is unchanged. */
export const ACCESS_TYPE_V2 = 'urn:maia:access:record:v2';

/**
 * The record categories a patient's own export already separates. Today
 * these are the `### <Category>` sections of an Apple Health export, which
 * utils/lists-processor.js saves as `<userId>/Lists/<key with _>.md`.
 * `fhir` is the SMART on FHIR v2 equivalent, so a resource server on another
 * domain can evaluate the same request against its own data.
 */
export const RECORD_CATEGORIES = Object.freeze([
  { key: 'allergies', label: 'Allergies', fhir: ['AllergyIntolerance'] },
  { key: 'clinical-notes', label: 'Clinical Notes', fhir: ['DocumentReference?category=clinical-note'] },
  { key: 'clinical-vitals', label: 'Clinical Vitals', fhir: ['Observation?category=vital-signs'] },
  { key: 'conditions', label: 'Conditions', fhir: ['Condition'] },
  { key: 'immunizations', label: 'Immunizations', fhir: ['Immunization'] },
  { key: 'lab-results', label: 'Lab Results', fhir: ['Observation?category=laboratory'] },
  { key: 'medication-records', label: 'Medication Records', fhir: ['MedicationRequest'] },
  { key: 'procedures', label: 'Procedures', fhir: ['Procedure'] }
]);

/** The two documents the patient has verified. They are also rule scopes of the same name. */
export const VERIFIED_DOCUMENTS = Object.freeze([
  { key: 'patient-summary', label: 'Patient Summary', fhir: ['Composition'] },
  { key: 'meds-allergies', label: 'Current Medications and Allergies', fhir: ['MedicationStatement', 'AllergyIntolerance'] }
]);

export const CATEGORY_KEYS = Object.freeze(RECORD_CATEGORIES.map((c) => c.key));
/** Everything a v2 request can name in `datatypes`, in the order sentences list them. */
export const REQUEST_DATATYPES = Object.freeze([...CATEGORY_KEYS, ...VERIFIED_DOCUMENTS.map((d) => d.key)]);
/** read: return the records. ask: answer one question from them. */
export const REQUEST_ACTIONS = Object.freeze(['read', 'ask']);
/** A request always says what it is for; 'any' is a rule's word, not a request's. */
export const REQUEST_PURPOSES = Object.freeze(['clinical', 'research', 'public-health', 'peer-support', 'marketing']);
/** The form of an answer. A request states a preference; the patient's rules decide. */
export const ANSWER_FORMS = Object.freeze(['identified', 'pseudonymized']);

export const MAX_QUESTION = 500;

const LABELS = Object.freeze(Object.fromEntries(
  [...RECORD_CATEGORIES, ...VERIFIED_DOCUMENTS].map((d) => [d.key, d.label])
));
export const datatypeLabel = (key) => LABELS[key] || key;

/** 'Lab Results' (a category's name, as older rules store it) → 'lab-results'; null when it is not a category. */
export const categoryKeyOf = (name) => {
  const key = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return CATEGORY_KEYS.includes(key) ? key : null;
};

/** ['A', 'B', 'C'] → 'A, B and C'. */
export const listWords = (words) => (words.length <= 1
  ? (words[0] || '')
  : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** ' since 2024-01-01', ' up to 2024-12-31', ' from … to …', or nothing. */
export const periodWords = (period) => (!period ? ''
  : period.start && period.end ? ` from ${period.start} to ${period.end}`
    : period.start ? ` since ${period.start}` : ` up to ${period.end}`);

/** What a request asks for: 'Lab Results and Conditions since 2024-01-01', or 'an answer from Lab Results'. */
export const requestWords = ({ datatypes, period = null, ask = false }) =>
  `${ask ? 'an answer from ' : ''}${listWords((datatypes || []).map(datatypeLabel))}${periodWords(period)}`;

/** Datatypes in vocabulary order, without repeats; null when any is unknown or the list is empty. */
export const canonicalDatatypes = (list) => {
  if (!Array.isArray(list) || !list.length || list.some((d) => !REQUEST_DATATYPES.includes(d))) return null;
  return REQUEST_DATATYPES.filter((d) => list.includes(d));
};

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const ACCESS_MEMBERS = ['type', 'actions', 'datatypes', 'purpose', 'period', 'question', 'form'];

/**
 * Validate a v2 access object. Unknown values and unknown members are
 * refused, never coerced (the normalizeCard rule).
 * → { ok: true, access } | { ok: false, error }
 */
export function parseAccessV2(a) {
  const no = (error) => ({ ok: false, error });
  if (!a || typeof a !== 'object' || Array.isArray(a) || a.type !== ACCESS_TYPE_V2) return no(`access type must be ${ACCESS_TYPE_V2}`);
  const unknown = Object.keys(a).filter((k) => !ACCESS_MEMBERS.includes(k));
  if (unknown.length) return no(`unknown access member: ${unknown[0]}`);
  if (!Array.isArray(a.actions) || a.actions.length !== 1 || !REQUEST_ACTIONS.includes(a.actions[0])) {
    return no(`actions must be exactly one of: ${REQUEST_ACTIONS.join(', ')}`);
  }
  const action = a.actions[0];
  const datatypes = canonicalDatatypes(a.datatypes);
  if (!datatypes || datatypes.length !== a.datatypes.length) return no(`datatypes must be one or more of, without repeats: ${REQUEST_DATATYPES.join(', ')}`);
  if (!REQUEST_PURPOSES.includes(a.purpose)) return no(`purpose must be one of: ${REQUEST_PURPOSES.join(', ')}`);

  let period;
  if (a.period !== undefined) {
    const p = a.period;
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some((k) => k !== 'start' && k !== 'end')
      || (p.start === undefined && p.end === undefined)
      || (p.start !== undefined && !isDate(p.start)) || (p.end !== undefined && !isDate(p.end))
      || (p.start && p.end && p.start > p.end)) {
      return no('period needs a start, an end, or both, as YYYY-MM-DD dates in order');
    }
    period = { ...(p.start ? { start: p.start } : {}), ...(p.end ? { end: p.end } : {}) };
  }

  let question;
  if (action === 'ask') {
    question = typeof a.question === 'string' ? a.question.trim() : '';
    if (!question || question.length > MAX_QUESTION) return no(`ask needs a question of at most ${MAX_QUESTION} characters`);
  } else if (a.question !== undefined) {
    return no('a question goes with actions ["ask"]');
  }

  if (a.form !== undefined && !ANSWER_FORMS.includes(a.form)) return no(`form must be one of: ${ANSWER_FORMS.join(', ')}`);

  return {
    ok: true,
    access: {
      type: ACCESS_TYPE_V2, actions: [action], datatypes, purpose: a.purpose,
      ...(period ? { period } : {}), ...(question ? { question } : {}), ...(a.form ? { form: a.form } : {})
    }
  };
}
