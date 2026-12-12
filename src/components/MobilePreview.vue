<template>
  <div class="mp">
    <div class="mp__bar">
      <div class="col">
        <div class="text-subtitle2">Mobile Preview</div>
        <div class="text-caption text-grey-7">
          Each request is a short conversation between the physician, your MAIA twin and you. Each phone scrolls left and right on its own.
          Both entry boxes work: the physician's sends a real request to your MAIA, and yours replies in your own words.
        </div>
      </div>
      <q-input v-model="clinician" dense outlined class="mp__name" label="Physician's name" maxlength="60" :disable="!!known" @blur="saveClinician">
        <q-tooltip v-if="known">This browser verified an email on your request page before, so the preview asks under that name.</q-tooltip>
      </q-input>
    </div>

    <div ref="stage" class="mp__stage" :style="{ height: `${stageHeight}px` }">
      <div v-for="side in SIDES" :key="side" class="mp__col">
        <div class="mp__who">
          <template v-if="side === 'patient'"><strong>Patient</strong> · you</template>
          <template v-else><strong>Physician</strong><template v-if="shown(side)"> · {{ nameOf(shown(side)!) }}</template></template>
        </div>
        <div class="mp__fit" :style="fitStyle">
          <div class="mp__phone" :style="phoneStyle" role="group" :aria-label="side === 'patient' ? 'The patient\'s phone' : 'The physician\'s phone'">
            <div class="mp__screen">
              <div class="mp__island"></div>
              <div class="mp__status"><span>{{ clock }}</span><span class="mp__status-icons"><q-icon name="signal_cellular_alt" /><q-icon name="wifi" /><q-icon name="battery_full" /></span></div>
              <div class="mp__appbar">
                <div class="mp__head">
                  <div class="mp__apptitle">{{ titleOf(side) }}</div>
                  <div class="mp__appsub">{{ subtitleOf(side) }}</div>
                </div>
                <div v-if="rows.length > 1" class="mp__pager">
                  <button type="button" class="mp__nav" :disabled="at[side] <= 0" aria-label="Earlier request" @click="goTo(side, at[side] - 1)"><q-icon name="chevron_left" size="22px" /></button>
                  <span>{{ at[side] + 1 }} of {{ rows.length }}</span>
                  <button type="button" class="mp__nav" :disabled="at[side] >= rows.length - 1" aria-label="Later request" @click="goTo(side, at[side] + 1)"><q-icon name="chevron_right" size="22px" /></button>
                </div>
              </div>

              <div class="mp__viewport">
                <div v-if="!rows.length" class="mp__empty">
                  <q-icon :name="side === 'patient' ? 'forum' : 'chat_bubble_outline'" size="40px" color="grey-5" />
                  <div>{{ side === 'patient' ? 'No requests yet.' : 'Nothing asked yet.' }}</div>
                  <div class="mp__n">{{ side === 'patient' ? 'When a physician asks, the conversation appears here.' : 'Type a question below to ask this patient\'s MAIA twin.' }}</div>
                </div>
                <div :ref="trackRef[side]" class="mp__track" @scroll.passive="onScroll(side)" @pointerdown="onDown(side, $event)">
                  <section v-for="r in rows" :key="r.id" class="mp__page">
                    <!-- The request and the responses: who wrote each one, and whether a person or the model did -->
                    <div v-for="b in bubblesOf(r, side)" :key="b.key" class="mp__msg" :class="b.mine ? 'mp__msg--mine' : 'mp__msg--theirs'">
                      <div class="mp__label">
                        <q-icon :name="b.icon" size="15px" />
                        <span>{{ b.label }}</span><span v-if="b.tag" class="mp__tag">{{ b.tag }}</span><span v-if="b.at" class="mp__label-time">{{ timeOf(b.at) }}</span>
                      </div>
                      <div class="mp__bubble" :class="b.model ? 'mp__bubble--model' : 'mp__bubble--human'">
                        <template v-if="b.records">
                          <div v-for="p in b.records" :key="p.datatype" class="mp__rec">
                            <div class="mp__rec-title">{{ p.label }} <span>{{ p.count }} {{ p.count === 1 ? 'entry' : 'entries' }}</span></div>
                            <div v-if="p.text" class="mp__rec-text" v-html="answerToHtml(p.text)"></div>
                            <div v-else class="mp__rec-text">No entries in the period asked for.</div>
                          </div>
                        </template>
                        <div v-else-if="b.html" v-html="b.html"></div>
                        <template v-else>{{ b.text }}</template>
                      </div>
                      <div v-if="b.caption" class="mp__cap">{{ b.caption }}</div>
                    </div>

                    <!-- Status, alerts and prompts: small, and never drawn like a message -->
                    <div class="mp__notes">
                      <div v-for="(n, i) in notesOf(r, side)" :key="i" class="mp__n" :class="`mp__n--${n.tone}`">
                        <q-spinner-dots v-if="n.spin" size="16px" class="mp__n-icon" />
                        <q-icon v-else-if="n.icon" :name="n.icon" size="15px" class="mp__n-icon" />
                        <span>{{ n.text }}<template v-if="n.since"> · {{ elapsed(n.since) }}</template></span>
                      </div>
                    </div>

                    <!-- The patient's choices -->
                    <template v-if="side === 'patient' && r.status === 'pending' && r.route && !r.document">
                      <div class="mp__actions">
                        <button type="button" class="mp__btn mp__btn--primary" :disabled="busyId === r.id" @click="decide(r, 'accept')">{{ onceLabel(r) }}</button>
                        <button v-for="(o, i) in optionsOf(r, 'less')" :key="`less${i}`" type="button" class="mp__btn mp__btn--outline" :disabled="busyId === r.id" @click="decide(r, 'accept', o.scopes)">{{ o.label }}</button>
                        <div class="mp__pair">
                          <button type="button" class="mp__btn mp__btn--plain" :disabled="busyId === r.id" @click="decide(r, 'decline')">Decline</button>
                          <button type="button" class="mp__btn mp__btn--plain mp__btn--danger" :disabled="busyId === r.id" @click="decide(r, 'block')">Ignore</button>
                        </div>
                      </div>
                      <!-- A rule MAIA suggests: boxed and square, apart from the conversation -->
                      <div v-for="(o, i) in optionsOf(r, 'rule')" :key="`rule${i}`" class="mp__policy">
                        <div class="mp__policy-head"><q-icon name="policy" size="16px" /> Suggested rule</div>
                        <div class="mp__policy-rule">“{{ o.sentence }}”</div>
                        <div v-if="o.broad" class="mp__policy-warn">No identity check: it covers anyone who has your request link.</div>
                        <template v-if="confirming === `${r.id}:${i}`">
                          <div class="mp__policy-warn">Add it? Later requests like this one are then answered without asking you.<template v-if="sharingOff"> Sharing is turned off now, so that starts when you turn sharing on.</template></div>
                          <div v-if="ruleError" class="mp__n mp__n--error">{{ ruleError }}</div>
                          <div class="mp__pair">
                            <button type="button" class="mp__btn mp__btn--primary" :disabled="ruleSaving" @click="saveRule(r, o)">Add rule and {{ r.action === 'ask' ? 'answer' : 'share' }}</button>
                            <button type="button" class="mp__btn mp__btn--plain" :disabled="ruleSaving" @click="confirming = ''">Cancel</button>
                          </div>
                        </template>
                        <button v-else type="button" class="mp__btn mp__btn--outline" :disabled="busyId === r.id" @click="openRule(`${r.id}:${i}`)">{{ o.label }}</button>
                      </div>
                      <div class="mp__n mp__n--plain">{{ r.formIfShared === 'identified' ? 'They see real names, because you invited them.' : 'Names are replaced before anything from your records leaves.' }}</div>
                    </template>
                    <div v-if="side === 'patient' && r.status === 'pending' && (r.document || !r.route)" class="mp__n mp__n--plain mp__n--hint">Decide this one in the Requests tab.</div>
                    <div v-if="side === 'patient' && error && errorRow === r.id" class="mp__n mp__n--error">{{ error }}</div>

                    <!-- The physician's own waiting request can be taken back -->
                    <div v-if="side === 'physician' && mineByRow.get(r.id)?.status === 'waiting' && seen(r) === 'waiting'" class="mp__actions">
                      <button type="button" class="mp__btn mp__btn--plain" @click="withdrawMine(r)">Withdraw this request</button>
                    </div>
                  </section>
                </div>
                <button v-if="fresh[side] && at[side] < rows.length - 1" type="button" class="mp__fresh" @click="goTo(side, rows.length - 1)">
                  {{ fresh[side] === 1 ? 'New request' : `${fresh[side]} new requests` }} <q-icon name="chevron_right" size="16px" />
                </button>
              </div>

              <!-- The entry area: a question from the physician, a reply from the patient -->
              <div class="mp__composer">
                <template v-if="side === 'physician'">
                  <div v-if="ask.stage === 'review' && ask.draft" class="mp__n mp__n--prompt">
                    <span>MAIA will ask for <strong>{{ draftWords(ask.draft) }}</strong>. {{ ask.draft.action === 'ask' ? 'It reworded your question: check it, then send.' : 'Your words go along as a message. Send when ready.' }}</span>
                    <button type="button" class="mp__link" :disabled="ask.busy" @click="cancelReview">Start over</button>
                  </div>
                  <div v-if="ask.note" class="mp__n mp__n--warn">{{ ask.note }}</div>
                  <div v-if="ask.error" class="mp__n mp__n--error">{{ ask.error }}</div>
                  <div class="mp__entry">
                    <textarea v-model="ask.text" class="mp__input" :rows="rowsFor(ask.text)" maxlength="1000" :disabled="!asId" :readonly="ask.busy"
                              :placeholder="asId ? `Ask as ${askingAs}` : 'Asking needs your request link (Requests tab)'" aria-label="Ask this patient's MAIA twin"
                              @keydown.enter.exact="onEnter($event, sendAsk)"></textarea>
                    <button type="button" class="mp__send" :disabled="!ask.text.trim() || ask.busy || !asId" :aria-label="ask.stage === 'review' ? 'Send the request' : 'Draft the request'" @click="sendAsk">
                      <q-spinner v-if="ask.busy" size="18px" color="white" />
                      <q-icon v-else :name="ask.stage === 'review' ? 'arrow_upward' : 'arrow_forward'" size="20px" />
                    </button>
                  </div>
                </template>
                <template v-else>
                  <div v-if="canReply(shown('patient')) && shown('patient')!.status === 'pending' && reply.text.trim()" class="mp__n mp__n--prompt">
                    <span>Sending this answers the request with your words only. Nothing from your records is sent.</span>
                  </div>
                  <div v-if="reply.error" class="mp__n mp__n--error">{{ reply.error }}</div>
                  <div class="mp__entry">
                    <textarea v-model="reply.text" class="mp__input" :rows="rowsFor(reply.text)" maxlength="1000" :disabled="!canReply(shown('patient'))" :readonly="reply.busy"
                              :placeholder="replyPlaceholder" aria-label="Reply in your own words"
                              @keydown.enter.exact="onEnter($event, sendReply)"></textarea>
                    <button type="button" class="mp__send" :disabled="!reply.text.trim() || reply.busy || !canReply(shown('patient'))" aria-label="Send your reply" @click="sendReply">
                      <q-spinner v-if="reply.busy" size="18px" color="white" />
                      <q-icon v-else name="arrow_upward" size="20px" />
                    </button>
                  </div>
                </template>
              </div>
              <div class="mp__home"></div>
            </div>
          </div>
        </div>
        <div class="mp__note">{{ noteOf(side) }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Mobile Preview (a Workbook tab the patient turns on in More features): two phone screens, the patient's and the physician's, showing each request to this MAIA live as a short conversation between the physician, the MAIA twin and the patient.
 *
 * One request is one page: the request, what the twin answered, anything the
 * patient wrote back, then status lines and buttons. Each phone scrolls its
 * pages left and right on its own. Both entry areas are real. The
 * physician's drafts a request from typed words and sends it to this
 * patient's request endpoint with the browser GNAP client (src/gnap), as an
 * unverified requester; the patient's sends a reply in their own words
 * (POST …/requests/:id/reply). What the physician's phone shows is what the
 * server would tell the requester (GET …/requests/:id/requester-view): a
 * request the patient ignored still looks like waiting there.
 *
 * A bubble is white when a person wrote it and light gray when the twin
 * did; status, alerts and prompts are small and never drawn as bubbles; a
 * rule MAIA suggests is in a square box.
 */
import { ref, computed, reactive, onMounted, onUnmounted, watch, nextTick, type ComponentPublicInstance } from 'vue';
import { SCOPE_OPTIONS, PURPOSE_OPTIONS, type PolicyCard } from '../utils/policyCards';
import { answerToHtml, draftWords } from '../gnap/requestForm';
import {
  draftRequest, startRequest, loadRequests, loadInstance, saveRequest, poll, withdraw, readAnswer,
  type SavedRequest, type SavedInstance, type Draft, type Answer
} from '../gnap/client';
import { syncRequestLog } from '../utils/requestLog';
import { useFolderPdfs } from '../composables/useFolderPdfs';

const props = defineProps<{ userId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { saveSharingPoliciesPdf } = useFolderPdfs();

type Side = 'patient' | 'physician';
const SIDES: Side[] = ['patient', 'physician'];

interface ExplainOption { kind: 'once' | 'rule' | 'less' | 'edit-rule' | 'not-now'; label: string; sentence?: string; broad?: boolean; scopes?: string[]; card?: PolicyCard }
interface Reply { at: string; text: string }
interface Row {
  id: string;
  fromAlias?: string | null;
  groupName?: string | null;
  requester?: { name?: string | null; email?: string | null; emailVerified?: boolean } | null;
  resource: string;
  action?: string;
  what?: string;
  question?: string | null;
  formIfShared?: 'identified' | 'pseudonymized';
  sharedWhat?: string;
  explain?: { reasons: Array<{ code: string; sentence: string }>; options: ExplainOption[] };
  purpose: string;
  payload?: unknown;
  receivedAt: string;
  decidedAt?: string | null;
  status: string;
  route?: string | null;
  autonomous?: boolean;
  decidedBySentence?: string | null;
  document?: { title: string } | null;
  /** What the patient wrote back; `replyOnly` when that was the whole answer. */
  replies?: Reply[];
  replyOnly?: boolean;
}
interface RecordPart { datatype: string; label: string; count: number; text: string }
interface RequesterView {
  state: 'waiting' | 'ready' | 'declined' | 'stopped' | 'withdrawn' | 'expired';
  silent: boolean;
  response: null | {
    type: 'answer' | 'records' | 'document' | 'notice' | 'nothing' | 'document-added' | 'reply';
    answer?: string; text?: string; collected?: boolean; kept?: boolean; preparing?: boolean;
    form?: 'identified' | 'pseudonymized';
    basedOn?: Array<{ label: string; count: number }>;
    records?: RecordPart[];
    replies?: Reply[];
    attribution?: string;
  };
}
/** One message on a phone: who wrote it, and whether a person or the twin did. */
interface Bubble {
  key: string; mine: boolean; model: boolean; icon: string; label: string; tag?: string; at?: string | null;
  text?: string; html?: string; records?: RecordPart[]; caption?: string;
}
/** A status line, alert or prompt: small, below the messages. `since` adds a running time. */
interface Note { text: string; tone: 'plain' | 'wait' | 'ok' | 'warn' | 'off'; icon?: string; spin?: boolean; since?: string | null }

/** The most requests kept side by side: the newest ones. */
const MAX_ROWS = 40;
const LIVE_MS = 4000;
const MAX_REPLIES = 10;
/** A token is good for an hour: after that the requester can read nothing more of a request. */
const READ_MS = 60 * 60 * 1000;
/** The preview's own requests are kept apart from the request page's (`/r/<asId>`). */
const STORE = 'preview';

const rows = ref<Row[]>([]);
const views = reactive<Record<string, RequesterView | undefined>>({});
const viewFor = new Map<string, string>(); // request id → what its view was loaded for
const busyId = ref('');
const error = ref('');
const errorRow = ref('');
const now = ref(Date.now());

const q = () => `userId=${encodeURIComponent(props.userId)}`;
const post = (url: string, body: Record<string, unknown> = {}) => fetch(url, {
  method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: props.userId, ...body })
});

// ── Each phone is on its own page ───────────────────────────────────────
const at = reactive<Record<Side, number>>({ patient: 0, physician: 0 });
/** Requests that arrived while this phone was on an earlier page. */
const fresh = reactive<Record<Side, number>>({ patient: 0, physician: 0 });
const tracks: Record<Side, HTMLElement | null> = { patient: null, physician: null };
const trackRef: Record<Side, (el: Element | ComponentPublicInstance | null) => void> = {
  patient: (el) => { tracks.patient = el as HTMLElement | null; },
  physician: (el) => { tracks.physician = el as HTMLElement | null; }
};
const shown = (side: Side): Row | null => rows.value[at[side]] || null;
const place = (side: Side, i: number, smooth = true) => {
  const n = Math.min(Math.max(0, i), Math.max(0, rows.value.length - 1));
  at[side] = n;
  if (n >= rows.value.length - 1) fresh[side] = 0;
  const el = tracks[side];
  if (el) el.scrollTo({ left: n * el.clientWidth, behavior: smooth && !reducedMotion ? 'smooth' : 'auto' });
};
const goTo = (side: Side, i: number) => place(side, i);
const onScroll = (side: Side) => {
  const el = tracks[side];
  if (!el || !el.clientWidth) return;
  const n = Math.round(el.scrollLeft / el.clientWidth);
  if (n === at[side] || n < 0 || n >= rows.value.length) return;
  at[side] = n;
  if (n >= rows.value.length - 1) fresh[side] = 0;
};
const reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// A mouse has no swipe: dragging the page's background scrolls it (text in a bubble stays selectable).
let drag: { side: Side; x: number; left: number; moved: boolean } | null = null;
const onDown = (side: Side, e: PointerEvent) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !tracks[side]) return;
  if ((e.target as HTMLElement).closest('button, a, textarea, input, .mp__bubble')) return;
  drag = { side, x: e.clientX, left: tracks[side]!.scrollLeft, moved: false };
};
const onMove = (e: PointerEvent) => {
  const el = drag && tracks[drag.side];
  if (!drag || !el) return;
  const dx = (e.clientX - drag.x) / scale.value;
  if (!drag.moved && Math.abs(dx) < 8) return;
  drag.moved = true;
  el.classList.add('mp__track--drag');
  el.scrollLeft = drag.left - dx;
};
const onUp = () => {
  const d = drag;
  drag = null;
  const el = d && tracks[d.side];
  if (!d || !el || !d.moved) return;
  const pages = (el.scrollLeft - d.left) / el.clientWidth;
  // A fifth of the way is enough to turn the page.
  const start = Math.round(d.left / el.clientWidth);
  const n = Math.abs(pages) > 0.2 ? start + Math.sign(pages) * Math.max(1, Math.round(Math.abs(pages))) : start;
  el.classList.remove('mp__track--drag');
  place(d.side, n);
};

// ── Words ───────────────────────────────────────────────────────────────
const scopeLabel = (v: string) => SCOPE_OPTIONS.find((o) => o.value === v)?.label || v;
const purposeLabel = (v: string) => {
  const label = (PURPOSE_OPTIONS.find((o) => o.value === v)?.label || v).toLowerCase();
  return /care|support|research|health|marketing/.test(label) ? label : `${label} use`;
};
const nameOf = (r: Row) => r.requester?.name || r.fromAlias || 'Someone';
const timeOf = (iso: string) => {
  try {
    const d = new Date(iso);
    const day = d.toDateString() === new Date(now.value).toDateString() ? '' : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
    return `${day}${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  } catch { return ''; }
};
/** How long something has been pending, counting up each second. */
const elapsed = (iso: string) => {
  const s = Math.max(0, Math.floor((now.value - Date.parse(iso)) / 1000));
  if (!Number.isFinite(s)) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${two(s % 60)}`;
  if (s < 86400) return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  const days = Math.floor(s / 86400);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
};
const optionsOf = (r: Row, kind: ExplainOption['kind']) => (r.explain?.options || []).filter((o) => o.kind === kind);
const onceLabel = (r: Row) => optionsOf(r, 'once')[0]?.label || (r.what && r.action === 'ask' ? 'Answer once' : 'Share once');
const listWords = (parts: string[]) => (parts.length <= 1 ? (parts[0] || '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const whatOf = (r: Row) => r.what || scopeLabel(r.resource);
const messageOf = (r: Row) => (typeof r.payload === 'string' ? r.payload.trim() : '');
/** The request as its bubble: the question, else the requester's own message, else what they asked for. */
const requestText = (r: Row) => {
  if (r.document) return `I'd like to add a document${r.document.title ? `: ${r.document.title}` : ''}.`;
  const message = messageOf(r);
  if (r.question) return message && message !== r.question ? `${r.question}\n\n${message}` : r.question;
  if (message) return message;
  return r.resource === 'notification-only' ? "I'd like to be in touch." : `Please share ${whatOf(r)}.`;
};
const requestCaption = (r: Row) => {
  if (r.document || r.resource === 'notification-only') return `For ${purposeLabel(r.purpose)}`;
  return `${r.action === 'ask' ? 'A question about' : 'Asks for'} ${whatOf(r)} · for ${purposeLabel(r.purpose)}`;
};
const namesNote = (form?: string) => (form === 'identified' ? 'real names' : 'names replaced with made-up ones');

// ── What the other phone shows ──────────────────────────────────────────
/** The state on the requester's screen. Before the server says, a decided request is read from its status. */
const seen = (r: Row): RequesterView['state'] => views[r.id]?.state
  || (r.status === 'accepted' ? 'ready' : r.status === 'declined' ? 'declined' : r.status === 'stopped' ? 'stopped'
    : r.status === 'withdrawn' ? 'withdrawn' : r.status === 'expired' ? 'expired' : 'waiting');
const viewKey = (r: Row) => `${r.status}:${r.replies?.length || 0}`;
const loadView = async (r: Row | null, again = false) => {
  if (!r || !r.route) return;
  const had = views[r.id]?.response;
  // Loaded already, and nothing more can arrive: an answer can, until their phone has it or MAIA no longer holds it.
  const answerDue = had?.type === 'answer' && !had.kept && (!had.collected || !!had.preparing);
  if (!again && viewFor.get(r.id) === viewKey(r) && !answerDue) return;
  try {
    const res = await fetch(`/api/user-groups/requests/${encodeURIComponent(r.id)}/requester-view?${q()}`, { credentials: 'include' });
    const d = await res.json();
    if (res.ok && d.success && d.view) { views[r.id] = d.view; viewFor.set(r.id, viewKey(r)); }
  } catch { /* the next refresh tries again */ }
};
/** The pages in view on either phone, and the ones a swipe away. */
const loadViews = () => {
  const want = new Set<number>();
  for (const side of SIDES) for (const i of [at[side] - 1, at[side], at[side] + 1]) want.add(i);
  for (const i of want) void loadView(rows.value[i] || null);
};
/** An answer this browser read for its own request: its phone has it even after MAIA lets go of it. Kept in memory only. */
const got = reactive<Record<string, Answer | undefined>>({});
const answerText = (r: Row) => views[r.id]?.response?.answer || got[r.id]?.text || '';

// ── A page: the messages, then the status lines ─────────────────────────
const bubblesOf = (r: Row, side: Side): Bubble[] => {
  const asker = side === 'physician';
  const out: Bubble[] = [{
    key: 'ask', mine: asker, model: false, icon: 'person', label: asker ? 'You' : nameOf(r), tag: 'physician',
    at: r.receivedAt, text: requestText(r), caption: requestCaption(r)
  }];
  const v = r.route ? views[r.id] : undefined;
  const resp = v?.state === 'ready' ? v.response : null;
  if (resp?.type === 'answer' && answerText(r)) {
    out.push({
      key: 'answer', mine: false, model: true, icon: 'smart_toy', label: 'MAIA twin', tag: 'written by AI', at: r.decidedAt,
      html: answerToHtml(answerText(r)),
      caption: `${resp.basedOn?.length ? `From ${listWords(resp.basedOn.map((b) => `${b.label} (${b.count})`))} · ` : ''}${namesNote(resp.form)}`
    });
  } else if (resp?.type === 'records') {
    out.push({
      key: 'records', mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: asker ? 'from the records' : 'from your records',
      at: r.decidedAt, records: resp.records || [], caption: `Copied from the records, not written by AI · ${namesNote(resp.form)}`
    });
  } else if (resp?.type === 'document') {
    out.push({
      key: 'document', mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: asker ? 'from the records' : 'from your records',
      at: r.decidedAt, html: answerToHtml(resp.text || ''), caption: namesNote('pseudonymized')
    });
  }
  // The patient's own words: on their phone as soon as they are sent, on the physician's once it can read them.
  const replies = asker ? (resp?.replies || []) : (r.replies || []);
  replies.forEach((p, i) => out.push({
    key: `reply${i}`, mine: !asker, model: false, icon: 'person', label: asker ? 'Patient' : 'You', tag: asker ? 'in their own words' : 'patient',
    at: p.at, text: p.text
  }));
  return out;
};

const notesOf = (r: Row, side: Side): Note[] => {
  const v = r.route ? views[r.id] : undefined;
  const resp = v?.state === 'ready' ? v.response : null;
  const writing: Note = { tone: 'wait', spin: true, text: side === 'patient' ? 'Your twin is writing the answer' : 'MAIA twin is writing the answer', since: r.decidedAt || r.receivedAt };
  if (!r.route) return [{ tone: 'off', icon: 'groups', text: 'Sent through a group. The preview follows direct requests only.' }];

  if (side === 'physician') {
    const state = seen(r);
    if (state === 'waiting') return [{ tone: 'wait', spin: true, text: 'Waiting for the patient', since: r.receivedAt }];
    if (state === 'declined') return [{ tone: 'off', icon: 'block', text: 'The patient declined this request.' }];
    if (state === 'stopped') return [{ tone: 'off', icon: 'info', text: 'No longer available: the patient stopped sharing it.' }];
    if (state === 'withdrawn') return [{ tone: 'off', icon: 'undo', text: 'You withdrew this request.' }];
    if (state === 'expired') return [{ tone: 'off', icon: 'info', text: 'This request is no longer open.' }];
    if (!resp) return [];
    if (resp.type === 'reply') return [{ tone: 'ok', icon: 'check_circle', text: 'The patient answered in their own words. Nothing from the records was sent.' }];
    if (resp.type === 'notice') return [{ tone: 'ok', icon: 'check_circle', text: "Their MAIA let them know you'd like to be in touch." }];
    if (resp.type === 'nothing') return [{ tone: 'off', icon: 'info', text: 'The patient has nothing of this kind to share yet.' }];
    if (resp.type === 'document-added') return [{ tone: 'ok', icon: 'check_circle', text: 'Your document was accepted.' }];
    if (resp.type === 'answer' && !answerText(r)) {
      if (resp.preparing) return [writing];
      return [resp.collected
        ? { tone: 'off', icon: 'info', text: 'The answer was shown here. MAIA keeps no copy of it.' }
        : { tone: 'plain', icon: 'schedule', text: 'The answer is written when this phone asks for it.' }];
    }
    return [];
  }

  const out: Note[] = [];
  if (r.status === 'pending') {
    out.push({ tone: 'wait', icon: 'schedule', text: 'Waiting for you', since: r.receivedAt });
    for (const reason of r.explain?.reasons || []) out.push({ tone: 'warn', icon: 'info', text: reason.sentence });
  } else if (r.status === 'accepted') {
    if (r.replyOnly) out.push({ tone: 'ok', icon: 'check_circle', text: 'You answered in your own words. Nothing from your records was sent.' });
    else if (r.autonomous) out.push({ tone: 'ok', icon: 'bolt', text: r.decidedBySentence ? `Your rule answered: “${r.decidedBySentence}”` : 'Your rules answered this without asking you.' });
    else out.push({ tone: 'ok', icon: 'check_circle', text: r.document ? 'You accepted this document.' : r.sharedWhat ? `You shared only ${r.sharedWhat}.` : r.action === 'ask' && r.what ? 'You let your twin answer this.' : 'You shared this.' });
    if (resp?.type === 'answer' && !answerText(r)) {
      if (resp.preparing) out.push(writing);
      else out.push(resp.collected
        ? { tone: 'off', icon: 'info', text: 'The answer was delivered. MAIA keeps no copy, so it can no longer be shown here.' }
        : { tone: 'plain', icon: 'schedule', text: 'Your twin writes the answer when their phone asks for it.' });
    } else if (resp?.type === 'nothing') out.push({ tone: 'off', icon: 'info', text: 'You have nothing of this kind to share yet.' });
    else if (resp?.type === 'notice') out.push({ tone: 'plain', icon: 'info', text: 'They were told you got their note. Nothing from your records was sent.' });
    else if (v?.state === 'stopped') out.push({ tone: 'off', icon: 'info', text: 'Your rules no longer allow this, so they can no longer read it.' });
  } else {
    const said: Record<string, string> = {
      declined: 'You declined this. They were told.',
      blocked: 'You ignored this. They are not told.',
      withdrawn: 'They withdrew this request.',
      stopped: 'You stopped sharing this.',
      expired: 'This request ran out before it was decided.'
    };
    out.push({ tone: 'off', icon: r.status === 'blocked' || r.status === 'declined' ? 'block' : 'info', text: said[r.status] || r.status });
  }
  return out;
};

const titleOf = (side: Side) => (side === 'physician' ? 'MAIA twin' : shown('patient') ? nameOf(shown('patient')!) : 'MAIA');
const subtitleOf = (side: Side) => {
  if (side === 'physician') return 'Answers for the patient, under their rules';
  const r = shown('patient');
  if (!r) return 'Your digital twin';
  if (r.route === 'gnap-group' && r.groupName) return `Through ${r.groupName}`;
  return r.requester?.emailVerified ? `Email verified · ${r.requester.email || ''}` : 'Email not verified';
};
/** Under each phone: what the other side is and isn't told. */
const noteOf = (side: Side) => {
  const r = shown(side);
  if (!r || !r.route) return '';
  if (side === 'patient') return r.status !== 'pending' && r.autonomous ? 'Your rules answered. Your phone only shows what happened.' : '';
  const v = views[r.id];
  if (v?.silent) return r.status === 'blocked' ? 'They are not told you ignored it. Their screen keeps waiting.' : 'Your rule declined this without telling them. Their screen keeps waiting.';
  return '';
};

// ── Loading, live ───────────────────────────────────────────────────────
let first = true;
/** A row this phone should turn to once it is listed (the physician's own new request). */
let turnTo = '';
const target = (list: Row[]) => {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].status === 'pending') return i;
  return Math.max(0, list.length - 1);
};
const load = async () => {
  if (!props.userId) return;
  try {
    const res = await fetch(`/api/user-groups/requests?${q()}`, { credentials: 'include' });
    const d = await res.json();
    if (!res.ok || !d.success) return;
    const list: Row[] = ((d.requests || []) as Row[])
      .sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)))
      .slice(-MAX_ROWS);
    const known = new Set(rows.value.map((r) => r.id));
    const arrived = list.filter((r) => !known.has(r.id)).length;
    const stay = { patient: shown('patient')?.id, physician: shown('physician')?.id };
    const onLast = { patient: at.patient >= rows.value.length - 1, physician: at.physician >= rows.value.length - 1 };
    const resized = list.length !== rows.value.length;
    rows.value = list;
    await nextTick();
    for (const side of SIDES) {
      const mineNow = side === 'physician' && turnTo ? list.findIndex((r) => r.id === turnTo) : -1;
      if (first) place(side, side === 'patient' ? target(list) : list.length - 1, false);
      else if (mineNow >= 0) place(side, mineNow);
      // A request that just arrived slides in, unless the patient is in the middle of writing.
      else if (arrived && onLast[side] && !(side === 'patient' && reply.text.trim())) place(side, list.length - 1);
      else {
        const i = list.findIndex((r) => r.id === stay[side]);
        if (i >= 0 && (i !== at[side] || resized)) place(side, i, false);
        if (arrived) fresh[side] += arrived;
      }
    }
    if (list.some((r) => r.id === turnTo)) turnTo = '';
    first = false;
    loadViews();
  } catch { /* the next refresh tries again */ }
};
watch(() => [at.patient, at.physician], loadViews);

// A message that just appeared on the page a phone is showing is brought into view.
const counts = new Map<string, number>();
watch(() => SIDES.map((side) => { const r = shown(side); return r ? `${side}|${r.id}|${bubblesOf(r, side).length}` : ''; }), async (sigs) => {
  await nextTick();
  sigs.forEach((sig, i) => {
    if (!sig) return;
    const [side, id, n] = sig.split('|');
    const key = `${side}|${id}`;
    const before = counts.get(key);
    counts.set(key, Number(n));
    const page = tracks[SIDES[i]]?.children[at[SIDES[i]]] as HTMLElement | undefined;
    const last = page ? [...page.querySelectorAll<HTMLElement>('.mp__msg')].pop() : undefined;
    if (before !== undefined && Number(n) > before && page && last) page.scrollTo({ top: Math.max(0, last.offsetTop - 12), behavior: reducedMotion ? 'auto' : 'smooth' });
  });
});

// ── The patient's buttons ───────────────────────────────────────────────
const decide = async (r: Row, decision: 'accept' | 'decline' | 'block', only?: string[]) => {
  busyId.value = r.id;
  error.value = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(r.id)}/decision`, { decision, ...(only ? { only } : {}) });
    if (!res.ok) throw new Error();
    nudge(r.id);
    await load();
    emit('changed');
    void syncRequestLog(props.userId).catch(() => null);
  } catch { error.value = "That decision couldn't be saved. Try again."; errorRow.value = r.id; } finally { busyId.value = ''; }
};

/** The suggested rule being confirmed: `<request id>:<option>`. */
const confirming = ref('');
const ruleSaving = ref(false);
const ruleError = ref('');
const sharingOff = ref(false);
const openRule = async (key: string) => {
  confirming.value = key;
  ruleError.value = '';
  try {
    const d = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (d.success) sharingOff.value = d.asState !== 'active';
  } catch { /* the note just stays as it was */ }
};
/** Add the rule, then share this request: the rule alone would only cover the next one. */
const saveRule = async (r: Row, o: ExplainOption) => {
  if (!o.card) return;
  ruleSaving.value = true;
  ruleError.value = '';
  try {
    const { id: _draft, ...policy } = o.card;
    void _draft;
    const res = await post('/api/user-policies', { policy });
    const d = await res.json();
    if (!res.ok || !d.success) throw new Error(d.error || 'save failed');
    confirming.value = '';
    await decide(r, 'accept');
    const list = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (list.success) void saveSharingPoliciesPdf(props.userId, { cards: list.policies, asState: list.asState });
  } catch (e) {
    ruleError.value = e instanceof Error && e.message.startsWith('Policy limit') ? e.message : 'The rule couldn’t be added. Try again.';
  } finally { ruleSaving.value = false; }
};

// ── The patient's entry area: a reply in their own words ────────────────
const reply = reactive({ text: '', busy: false, error: '' });
const canReply = (r: Row | null) => !!r && r.route === 'gnap-direct' && !r.document && (r.replies?.length || 0) < MAX_REPLIES
  && (r.status === 'pending' || (r.status === 'accepted' && now.value - Date.parse(r.decidedAt || r.receivedAt) < READ_MS));
const replyPlaceholder = computed(() => {
  const r = shown('patient');
  if (!r) return 'Your replies go here';
  return canReply(r) ? `Reply to ${nameOf(r)} in your own words` : 'This request is closed';
});
const sendReply = async () => {
  const r = shown('patient');
  const text = reply.text.trim();
  if (!r || !text || reply.busy || !canReply(r)) return;
  reply.busy = true;
  reply.error = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(r.id)}/reply`, { text });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error(String(d.error || ''));
    reply.text = '';
    nudge(r.id);
    viewFor.delete(r.id);
    await load();
    emit('changed');
    void syncRequestLog(props.userId).catch(() => null);
  } catch (e) {
    const code = e instanceof Error ? e.message : '';
    reply.error = code === 'TOO_LATE' ? 'Their hour to read this has passed, so a reply would not reach them.'
      : code === 'NOT_OPEN' ? 'This request is closed.'
        : code === 'TOO_MANY' ? 'This request has as many replies as it can take.'
          : "Your reply couldn't be sent. Try again.";
  } finally { reply.busy = false; }
};
// A reply belongs to the request it was written under.
watch(() => shown('patient')?.id, () => { reply.text = ''; reply.error = ''; });

// ── The physician's entry area: this browser asks for real ──────────────
const asId = ref('');
const known = ref<SavedInstance | null>(null);
const NAME_KEY = 'maia.preview.clinician';
const clinician = ref('Dr. Preview');
try { clinician.value = localStorage.getItem(NAME_KEY) || 'Dr. Preview'; } catch { /* private mode */ }
const saveClinician = () => { try { localStorage.setItem(NAME_KEY, clinician.value.trim()); } catch { /* private mode */ } };
const askingAs = computed(() => known.value?.displayName || clinician.value.trim() || 'Dr. Preview');
/** This browser's own requests, with the patient's row for each where it can tell. */
const mine = ref<SavedRequest[]>([]);
const rowIdOf = (m: SavedRequest) => (m.continueUri ? `asreq_gnap_${m.continueUri.split('/').pop()}` : (m.row || ''));
const mineByRow = computed(() => {
  const map = new Map<string, SavedRequest>();
  for (const m of mine.value) { const id = rowIdOf(m); if (id) map.set(id, m); }
  return map;
});
const keep = (next: SavedRequest) => {
  const i = mine.value.findIndex((m) => m.id === next.id);
  if (i >= 0) mine.value[i] = next; else mine.value.push(next);
};
const setUpAsking = async () => {
  try {
    const d = await (await fetch(`/api/gnap/request-link?${q()}`, { credentials: 'include' })).json();
    if (!d.success || !d.asId) return;
    asId.value = d.asId;
    known.value = await loadInstance(d.asId).catch(() => null);
    mine.value = await loadRequests(d.asId, STORE).catch(() => []);
  } catch { /* asking stays off */ }
};

const ask = reactive({ text: '', typed: '', stage: 'write' as 'write' | 'review', draft: null as Draft | null, busy: false, error: '', note: '' });
const cancelReview = () => { ask.stage = 'write'; ask.draft = null; ask.text = ask.typed; ask.error = ''; };
/** First tap: MAIA drafts a request from the words. Second tap: the physician sends what they read. */
const sendAsk = async () => {
  const text = ask.text.trim();
  if (!text || ask.busy || !asId.value) return;
  ask.busy = true;
  ask.error = '';
  ask.note = '';
  try {
    if (ask.stage === 'write') {
      const d = await draftRequest(asId.value, text);
      if (!d.draft) { ask.note = "MAIA didn't find a request in those words. Say what you'd like to know, or which records you need."; return; }
      ask.typed = text;
      ask.draft = d.draft;
      ask.stage = 'review';
      if (d.draft.action === 'ask') ask.text = String(d.draft.question || text);
      return;
    }
    const draft: Draft = JSON.parse(JSON.stringify(ask.draft));
    if (draft.action === 'ask') draft.question = text.slice(0, 500); else delete draft.question;
    if (!draft.period?.start && !draft.period?.end) delete draft.period;
    const before = new Set(rows.value.map((r) => r.id));
    const saved = await startRequest(asId.value, {
      name: askingAs.value, organization: '', datatype: '', purpose: 'clinical',
      message: draft.action === 'read' ? text : '', draft, what: draftWords(draft)
    }, window.location.href, { verify: false, store: STORE });
    keep(saved);
    ask.text = '';
    ask.typed = '';
    ask.draft = null;
    ask.stage = 'write';
    turnTo = rowIdOf(saved);
    await load();
    if (!turnTo) {
      // Answered at once by a rule: no continuation names the request, so it is the one that just arrived.
      const row = rows.value.filter((r) => !before.has(r.id)).pop();
      if (row) {
        const linked = { ...saved, row: row.id };
        keep(linked);
        await saveRequest(linked).catch(() => null);
        place('physician', rows.value.findIndex((r) => r.id === row.id));
      }
    }
    void step();
  } catch (e) {
    ask.error = e instanceof Error && e.message ? e.message : "That couldn't be sent. Try again.";
  } finally { ask.busy = false; }
};
const onEnter = (e: KeyboardEvent, send: () => void) => {
  if (e.isComposing) return;
  e.preventDefault();
  send();
};
const rowsFor = (text: string) => Math.min(4, Math.max(1, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 30)), 0)));

// This browser keeps asking for its own requests, as the request page does, and reads each answer once.
const inFlight = new Set<string>();
const gaveUp = new Set<string>();
/** The patient just decided or replied: ask again now, not at the next scheduled time. */
const nudge = (rowId: string) => {
  const m = mineByRow.value.get(rowId);
  if (m && m.status === 'waiting') keep({ ...m, nextPollAt: 0 });
};
const collect = async (m: SavedRequest) => {
  const row = rows.value.find((r) => r.id === rowIdOf(m)) || null;
  try {
    const reading = readAnswer(m);
    // Asked for: the phones show "writing the answer" while it is.
    setTimeout(() => { void loadView(row, true); }, 700);
    const a = await reading;
    if (row) got[row.id] = a;
    const next = { ...m, collectedAt: Date.now() };
    keep(next);
    await saveRequest(next).catch(() => null);
  } catch { gaveUp.add(m.id); }
  void loadView(row, true);
};
const step = async () => {
  for (const m of mine.value) {
    if (inFlight.has(m.id)) continue;
    if (m.status === 'waiting' && m.continueToken && (m.nextPollAt || 0) <= Date.now()) {
      inFlight.add(m.id);
      void poll(m).then((next) => {
        // Too soon, or a passing error: wait a little, not a second.
        keep(next.status === 'waiting' && (next.nextPollAt || 0) <= Date.now() ? { ...next, nextPollAt: Date.now() + 5000 } : next);
        if (next.status !== 'waiting') void load();
      }).catch(() => keep({ ...m, nextPollAt: Date.now() + 5000 })).finally(() => inFlight.delete(m.id));
    } else if (m.status === 'ready' && !m.collectedAt && !gaveUp.has(m.id) && m.token?.location && m.token.expiresAt > Date.now()) {
      inFlight.add(m.id);
      void collect(m).finally(() => inFlight.delete(m.id));
    }
  }
};
const withdrawMine = async (r: Row) => {
  const m = mineByRow.value.get(r.id);
  if (!m) return;
  keep(await withdraw(m));
  viewFor.delete(r.id);
  await load();
  emit('changed');
};

// ── The phones: an iPhone 17 screen is 402 × 874 points ────────────────
const SCREEN_W = 402;
const SCREEN_H = 874;
const BEZEL = 11;
const PHONE_W = SCREEN_W + 2 * BEZEL;
const PHONE_H = SCREEN_H + 2 * BEZEL;
/** Room taken above and below each phone by its label and its note. */
const AROUND = 74;
const stage = ref<HTMLElement | null>(null);
const scale = ref(0.7);
const stageHeight = ref(600);
/** The phones take the room left below the heading, down to the bottom of the window (the Workbook panel is as tall as its content, so it can't say). */
const fit = () => {
  const el = stage.value;
  if (!el) return;
  const height = Math.max(380, window.innerHeight - el.getBoundingClientRect().top - 12);
  stageHeight.value = height;
  const s = Math.min((height - AROUND) / PHONE_H, (el.clientWidth - 56) / (2 * PHONE_W), 1);
  scale.value = Math.max(0.3, s);
};
const fitStyle = computed(() => ({ width: `${PHONE_W * scale.value}px`, height: `${PHONE_H * scale.value}px` }));
const phoneStyle = computed(() => ({ transform: `scale(${scale.value})` }));

const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const clock = ref(timeNow());

let live: ReturnType<typeof setInterval> | null = null;
let second: ReturnType<typeof setInterval> | null = null;
let sizes: ResizeObserver | null = null;
onMounted(() => {
  void load();
  void setUpAsking();
  live = setInterval(() => {
    if (document.visibilityState === 'visible' && !busyId.value && !ruleSaving.value && !reply.busy) void load();
  }, LIVE_MS);
  second = setInterval(() => {
    now.value = Date.now();
    clock.value = timeNow();
    void step();
  }, 1000);
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  // The width changes without the window's when the Workbook opens or closes beside the chat.
  if (stage.value?.parentElement && typeof ResizeObserver !== 'undefined') {
    sizes = new ResizeObserver(fit);
    sizes.observe(stage.value.parentElement);
  }
});
onUnmounted(() => {
  if (live) clearInterval(live);
  if (second) clearInterval(second);
  window.removeEventListener('resize', fit);
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  sizes?.disconnect();
});
watch(() => props.userId, () => { first = true; rows.value = []; asId.value = ''; mine.value = []; void load(); void setUpAsking(); });
</script>
<style scoped>
.mp { display: flex; flex-direction: column; padding: 16px 16px 0; }
.mp__bar { display: flex; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.mp__name { flex: none; width: 210px; }
.mp__stage { flex: none; display: flex; justify-content: center; align-items: flex-start; gap: 40px; padding-top: 8px; overflow: hidden; }
.mp__col { display: flex; flex-direction: column; align-items: center; min-width: 0; }
.mp__who { font-size: 13px; color: #444; height: 24px; max-width: 320px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__note { font-size: 12px; color: #666; min-height: 34px; max-width: 300px; text-align: center; margin-top: 6px; line-height: 1.35; }
.mp__fit { position: relative; flex: none; }

/* The phone is drawn at its real size in points and scaled to fit. */
.mp__phone {
  width: 424px; height: 896px; transform-origin: top left; position: absolute; top: 0; left: 0;
  background: #1c1c1e; border-radius: 68px; padding: 11px;
  box-shadow: 0 0 0 2px #3a3a3c, 0 18px 40px rgba(0, 0, 0, 0.28);
}
.mp__screen {
  position: relative; width: 402px; height: 874px; border-radius: 57px; overflow: hidden; background: #eef2f7;
  display: flex; flex-direction: column; color: #1c1c1e; font-size: 16px; line-height: 1.38;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
}
.mp__island { position: absolute; top: 11px; left: 50%; width: 124px; height: 36px; margin-left: -62px; border-radius: 20px; background: #000; z-index: 3; }
.mp__status { height: 54px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 6px 34px 0 46px; font-weight: 600; font-size: 16px; background: #f9f9fb; }
.mp__status-icons { display: flex; gap: 5px; font-size: 17px; }
.mp__appbar { flex: none; display: flex; align-items: center; gap: 8px; padding: 4px 10px 8px 20px; border-bottom: 1px solid #dcdce0; background: #f9f9fb; }
.mp__head { flex: 1; min-width: 0; }
.mp__apptitle { font-weight: 600; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__appsub { font-size: 12px; color: #6b6b72; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__pager { flex: none; display: flex; align-items: center; gap: 2px; font-size: 13px; color: #55555c; white-space: nowrap; }
.mp__nav { border: 0; background: none; padding: 4px; color: #1565c0; cursor: pointer; display: flex; border-radius: 50%; }
.mp__nav:disabled { color: #c2c2c9; cursor: default; }
.mp__nav:focus-visible, .mp__send:focus-visible, .mp__link:focus-visible, .mp__fresh:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }

/* One request is one page; each phone scrolls its own pages sideways. */
.mp__viewport { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.mp__track {
  display: flex; height: 100%; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain; scrollbar-width: none;
}
.mp__track::-webkit-scrollbar, .mp__page::-webkit-scrollbar { display: none; }
.mp__track--drag { scroll-snap-type: none; cursor: grabbing; user-select: none; }
.mp__page {
  flex: 0 0 100%; min-width: 0; height: 100%; overflow-y: auto; scroll-snap-align: start; scroll-snap-stop: always;
  display: flex; flex-direction: column; padding: 2px 14px 22px; scrollbar-width: none; position: relative;
}
.mp__page > * { flex: none; }
.mp__home { position: absolute; bottom: 8px; left: 50%; width: 140px; height: 5px; margin-left: -70px; border-radius: 3px; background: #1c1c1e; opacity: 0.85; z-index: 3; }
.mp__empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; padding: 0 40px; color: #555; }
.mp__fresh {
  position: absolute; right: 12px; bottom: 10px; z-index: 2; border: 0; cursor: pointer; display: flex; align-items: center; gap: 2px;
  background: #1565c0; color: #fff; font: inherit; font-size: 13px; font-weight: 600; border-radius: 16px; padding: 5px 8px 5px 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

/* Messages: white when a person wrote it, light gray when the twin did. */
.mp__msg { display: flex; flex-direction: column; margin-top: 14px; max-width: 90%; }
.mp__msg--mine { align-self: flex-end; align-items: flex-end; }
.mp__msg--theirs { align-self: flex-start; align-items: flex-start; }
.mp__label { display: flex; align-items: center; gap: 4px; margin: 0 6px 3px; font-size: 12px; font-weight: 600; color: #3a3a40; max-width: 100%; }
.mp__label > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__tag { font-weight: 400; color: #6b6b72; }
.mp__tag::before { content: '· '; }
.mp__label-time { flex: none; font-weight: 400; color: #8a8a92; margin-left: 4px; }
.mp__bubble { padding: 10px 14px; border-radius: 18px; border: 1px solid #cfd5de; font-size: 16px; overflow-wrap: anywhere; white-space: pre-wrap; max-width: 100%; }
.mp__bubble--human { background: #fff; }
.mp__bubble--model { background: #e3e4e9; border-color: #c9cbd3; }
.mp__msg--mine .mp__bubble { border-bottom-right-radius: 6px; }
.mp__msg--theirs .mp__bubble { border-bottom-left-radius: 6px; }
.mp__cap { margin: 3px 6px 0; font-size: 12px; line-height: 1.3; color: #6b6b72; }
.mp__msg--mine .mp__cap { text-align: right; }
.mp__rec + .mp__rec { margin-top: 10px; padding-top: 10px; border-top: 1px solid #c9cbd3; }
.mp__rec-title { font-weight: 700; font-size: 15px; display: flex; justify-content: space-between; gap: 8px; }
.mp__rec-title span { font-weight: 400; color: #6b6b72; font-size: 13px; }
.mp__rec-text { margin-top: 4px; font-size: 14px; }

/* Status, alerts and prompts: small, no outline, no fill. */
.mp__notes { margin-top: 12px; padding: 0 6px; display: flex; flex-direction: column; gap: 5px; }
.mp__notes:empty { display: none; }
.mp__n { display: flex; align-items: flex-start; gap: 6px; font-size: 13px; line-height: 1.35; color: #5a5a62; }
.mp__n-icon { flex: none; margin-top: 1px; }
.mp__n--wait, .mp__n--warn { color: #8a5300; }
.mp__n--ok { color: #1b6e30; }
.mp__n--off { color: #6b6b72; }
.mp__n--error { color: #b3261e; margin-top: 8px; padding: 0 6px; }
.mp__n--plain { color: #5a5a62; }
.mp__n--prompt { color: #1c4f8f; padding: 0 6px 6px; justify-content: space-between; }
.mp__actions + .mp__n--plain, .mp__policy + .mp__n--plain { margin-top: 10px; padding: 0 6px; }
.mp__n--hint { margin-top: 12px; padding: 0 6px; }
.mp__link { flex: none; border: 0; background: none; padding: 0; font: inherit; font-size: 13px; color: #1565c0; text-decoration: underline; cursor: pointer; }

.mp__actions { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.mp__pair { display: flex; gap: 8px; }
.mp__pair .mp__btn { flex: 1; }
.mp__btn {
  min-height: 44px; border-radius: 14px; border: 0; font: inherit; font-size: 16px; font-weight: 600; padding: 9px 14px; cursor: pointer;
  line-height: 1.25; overflow-wrap: anywhere;
}
.mp__btn:disabled { opacity: 0.5; cursor: default; }
.mp__btn--primary { background: #1565c0; color: #fff; }
.mp__btn--outline { background: #fff; color: #1565c0; box-shadow: inset 0 0 0 1.5px #1565c0; }
.mp__btn--plain { background: #dfe2e8; color: #1c1c1e; }
.mp__btn--danger { color: #b3261e; }
.mp__btn:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }

/* A rule MAIA suggests: a square box, unlike anything in the conversation. */
.mp__policy { margin-top: 14px; padding: 10px 12px 12px; border: 2px solid #1565c0; border-radius: 0; background: #fff; display: flex; flex-direction: column; gap: 8px; }
.mp__policy-head { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1565c0; }
.mp__policy-rule { font-size: 15px; line-height: 1.35; }
.mp__policy-warn { font-size: 12.5px; line-height: 1.35; color: #8a5300; }
.mp__policy .mp__btn { border-radius: 2px; min-height: 40px; font-size: 15px; }
.mp__policy .mp__n--error { margin-top: 0; padding: 0; }

/* The entry area, pinned to the bottom of the screen. */
.mp__composer { flex: none; padding: 8px 12px 24px; background: #f9f9fb; border-top: 1px solid #dcdce0; }
.mp__composer .mp__n { padding: 0 6px 6px; margin-top: 0; }
.mp__entry { display: flex; align-items: flex-end; gap: 8px; }
.mp__input {
  flex: 1; min-width: 0; resize: none; border: 1px solid #c4c8d0; border-radius: 20px; padding: 8px 14px; background: #fff; color: inherit;
  font: inherit; font-size: 16px; line-height: 1.3; outline: none;
}
.mp__input:focus { border-color: #1565c0; }
.mp__input:disabled { background: #eceef2; }
.mp__input::placeholder { color: #8a8a92; }
.mp__send { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 0; background: #1565c0; color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.mp__send:disabled { background: #b8c4d6; cursor: default; }
</style>
