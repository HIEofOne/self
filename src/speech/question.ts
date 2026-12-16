/** Whether something the patient said aloud reads as a question, so their phone offers to ask their twin (spec §4.4). */

// Fillers and a spoken "MAIA" before the question itself.
const LEAD = /^(?:(?:so|and|okay|ok|um|uh|hey|well|maia)[,.]?\s+)*/i;
// How a spoken question or request usually starts.
const STARTS = /^(?:what(?:'s|s)?|when|where|which|who|whose|why|how|is|are|am|was|were|do|does|did|can|could|should|would|will|have|has|had|tell me|show me|give me|remind me|list|find)\b/i;

// MAIA's name at the start, as the server's wake word (server/gnap/draft.js WAKE_RE) and how the speech service spells it.
const WAKE = /^\s*(?:(?:hey|hi|ok|okay|so)[\s,]+)?(?:maia|maya|maiya|mya|myah|mayah)\b(?!['’])[\s,.!?:;—-]*/i;
const LEAD_NAME = /^(\s*(?:(?:hey|hi|ok|okay|so)[\s,]+)?)(?:maia|maya|maiya|mya|myah|mayah)\b(?!['’])/i;
const ASKED_NAME = /\b((?:ask|asking|asked|tell|thanks|thank you)[\s,]+)(?:maia|maya|maiya|mya|myah|mayah)\b(?!['’])/gi;

/** The words after MAIA's name at the start, or all of them when the name isn't there (or is all there is). */
export const withoutWake = (text: string): string => {
  const t = text || '';
  const m = WAKE.exec(t);
  return (m && t.slice(m[0].length).trim()) || t;
};

/** MAIA's name as MAIA writes it, where the words are put to it (server/gnap/draft.js spellMaia), for the words as they are heard. */
export const spellMaia = (text: string): string => (text || '').replace(LEAD_NAME, '$1MAIA').replace(ASKED_NAME, '$1MAIA');

export const isQuestion = (text: string): boolean => {
  const t = (text || '').trim();
  if (t.length < 3) return false;
  if (/\?["”’')\]]*$/.test(t)) return true;
  return STARTS.test(t.replace(/[’]/g, "'").replace(LEAD, ''));
};
