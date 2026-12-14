/** Whether something the patient said aloud reads as a question, so their phone offers to ask their twin (spec §4.4). */

// Fillers and a spoken "MAIA" before the question itself.
const LEAD = /^(?:(?:so|and|okay|ok|um|uh|hey|well|maia)[,.]?\s+)*/i;
// How a spoken question or request usually starts.
const STARTS = /^(?:what(?:'s|s)?|when|where|which|who|whose|why|how|is|are|am|was|were|do|does|did|can|could|should|would|will|have|has|had|tell me|show me|give me|remind me|list|find)\b/i;

export const isQuestion = (text: string): boolean => {
  const t = (text || '').trim();
  if (t.length < 3) return false;
  if (/\?["”’')\]]*$/.test(t)) return true;
  return STARTS.test(t.replace(/[’]/g, "'").replace(LEAD, ''));
};
