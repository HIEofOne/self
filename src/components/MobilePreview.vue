<template>
  <div class="mp">
    <div class="mp__bar">
      <div class="col">
        <div class="text-subtitle2">Mobile Preview</div>
        <div class="text-caption text-grey-7">
          Each request as it looks on two phones: yours, and the phone of the person asking.
          It updates as requests arrive, and the buttons on your phone work.
        </div>
      </div>
      <div class="mp__controls">
        <q-btn dense flat round icon="chevron_left" :disable="index <= 0" aria-label="Earlier request" @click="go(index - 1)" />
        <span class="mp__count">{{ rows.length ? `${index + 1} of ${rows.length}` : 'No requests' }}</span>
        <q-btn dense flat round icon="chevron_right" :disable="index >= rows.length - 1" aria-label="Later request" @click="go(index + 1)" />
        <q-btn dense flat round :icon="playing ? 'pause' : 'play_arrow'" :disable="rows.length < 2" :aria-label="playing ? 'Stop playing through the requests' : 'Play through the requests'" @click="togglePlay">
          <q-tooltip>{{ playing ? 'Stop' : 'Play through the requests, oldest to newest' }}</q-tooltip>
        </q-btn>
        <q-toggle v-model="follow" dense size="sm" label="Follow new requests" class="q-ml-sm" />
      </div>
    </div>

    <div ref="stage" class="mp__stage" :style="{ height: `${stageHeight}px` }">
      <!-- The patient's phone -->
      <div class="mp__col">
        <div class="mp__who"><strong>Patient</strong> · you</div>
        <div class="mp__fit" :style="fitStyle">
          <div class="mp__phone" :style="phoneStyle" role="group" aria-label="The patient's phone">
            <div class="mp__screen">
              <div class="mp__island"></div>
              <div class="mp__status"><span>{{ clock }}</span><span class="mp__status-icons"><q-icon name="signal_cellular_alt" /><q-icon name="wifi" /><q-icon name="battery_full" /></span></div>
              <div class="mp__appbar">
                <span class="mp__brand">MAIA</span>
                <span class="mp__apptitle">Requests</span>
                <span class="mp__badge" :class="{ 'mp__badge--none': !pendingCount }">{{ pendingCount }}</span>
              </div>
              <div class="mp__viewport">
                <div v-if="!rows.length" class="mp__empty">
                  <q-icon name="move_to_inbox" size="40px" color="grey-5" />
                  <div>No requests yet.</div>
                  <div class="mp__small">When someone uses your request link, their request appears here.</div>
                </div>
                <div class="mp__track" :style="trackStyle">
                  <section v-for="r in rows" :key="r.id" class="mp__page">
                    <div class="mp__card">
                      <div class="mp__row">
                        <span class="mp__chip" :class="`mp__chip--${chipOf(r).tone}`">{{ chipOf(r).label }}</span>
                        <span class="mp__time">{{ when(r.receivedAt) }}</span>
                      </div>
                      <div class="mp__from">{{ nameOf(r) }}</div>
                      <div class="mp__small">
                        <template v-if="r.requester?.email && r.requester?.emailVerified"><q-icon name="verified" color="green-7" size="14px" /> Email verified: {{ r.requester.email }}</template>
                        <template v-else><q-icon name="help_outline" color="grey-6" size="14px" /> Name and email not verified</template>
                      </div>
                      <div class="mp__asks">
                        <template v-if="r.document">wants to add a document<template v-if="r.document.title">: “{{ r.document.title }}”</template>.</template>
                        <template v-else-if="r.what && r.action === 'ask'">asks a question about your <strong>{{ r.what }}</strong>, for {{ purposeLabel(r.purpose) }}:</template>
                        <template v-else-if="r.what">asks for your <strong>{{ r.what }}</strong>, for {{ purposeLabel(r.purpose) }}.</template>
                        <template v-else>asks for <strong>{{ scopeLabel(r.resource) }}</strong>, for {{ purposeLabel(r.purpose) }}.</template>
                      </div>
                      <div v-if="r.question" class="mp__quote">“{{ r.question }}”</div>
                      <div v-if="typeof r.payload === 'string' && r.payload" class="mp__message">{{ r.payload }}</div>
                    </div>

                    <template v-if="r.status === 'pending'">
                      <div v-if="r.explain?.reasons?.length" class="mp__why">
                        <div v-for="x in r.explain.reasons" :key="x.code + x.sentence">{{ x.sentence }}</div>
                      </div>
                      <div v-if="r.document || !r.route" class="mp__hint">Decide this one in the Requests tab.</div>
                      <div v-else class="mp__actions">
                        <button type="button" class="mp__btn mp__btn--primary" :disabled="busyId === r.id" @click="decide(r, 'accept')">{{ onceLabel(r) }}</button>
                        <button v-for="(o, i) in optionsOf(r, 'rule')" :key="`rule${i}`" type="button" class="mp__btn mp__btn--outline" :disabled="busyId === r.id" @click="openRule(r, o)">{{ o.label }}</button>
                        <button v-for="(o, i) in optionsOf(r, 'less')" :key="`less${i}`" type="button" class="mp__btn mp__btn--outline" :disabled="busyId === r.id" @click="decide(r, 'accept', o.scopes)">{{ o.label }}</button>
                        <div class="mp__pair">
                          <button type="button" class="mp__btn mp__btn--plain" :disabled="busyId === r.id" @click="decide(r, 'decline')">Decline</button>
                          <button type="button" class="mp__btn mp__btn--plain mp__btn--danger" :disabled="busyId === r.id" @click="decide(r, 'block')">Ignore</button>
                        </div>
                        <div class="mp__small mp__center">{{ r.formIfShared === 'identified' ? 'They see real names, because you invited them.' : 'Names are replaced before anything leaves.' }}</div>
                      </div>
                    </template>
                    <div v-else class="mp__outcome">
                      <div v-if="r.autonomous && r.decidedBySentence">Decided by your rule, with no tap from you: “{{ r.decidedBySentence }}”</div>
                      <div v-else-if="r.autonomous">Decided by your rules, with no tap from you.</div>
                      <div v-else>{{ outcomeOf(r) }}</div>
                      <div v-if="r.status === 'accepted' && r.sharedWhat">Shared only: {{ r.sharedWhat }}</div>
                    </div>
                    <div v-if="error && busyRow === r.id" class="mp__error">{{ error }}</div>
                  </section>
                </div>
              </div>

              <!-- "Always share…": the rule as a sentence, before it is added -->
              <div v-if="sheet" class="mp__scrim" @click.self="sheet = null">
                <div class="mp__sheet" role="dialog" aria-label="Add this rule and share now?">
                  <div class="mp__sheet-title">Add this rule and share now?</div>
                  <div class="mp__sheet-rule">“{{ sheet.option.sentence }}”</div>
                  <div v-if="sheet.option.broad" class="mp__sheet-warn">This rule has no identity check. It covers anyone who has your request link.</div>
                  <div v-if="sharingOff" class="mp__sheet-warn">Sharing is turned off, so the rule won't answer later requests until you turn sharing on.</div>
                  <div v-if="sheetError" class="mp__error">{{ sheetError }}</div>
                  <button type="button" class="mp__btn mp__btn--primary" :disabled="sheetSaving" @click="saveRule">Add rule and share</button>
                  <button type="button" class="mp__btn mp__btn--plain" :disabled="sheetSaving" @click="sheet = null">Cancel</button>
                </div>
              </div>
              <div class="mp__home"></div>
            </div>
          </div>
        </div>
        <div class="mp__note">{{ patientNote }}</div>
      </div>

      <!-- The phone of the person asking -->
      <div class="mp__col">
        <div class="mp__who"><strong>Physician</strong><template v-if="current"> · {{ nameOf(current) }}</template></div>
        <div class="mp__fit" :style="fitStyle">
          <div class="mp__phone" :style="phoneStyle" role="group" aria-label="The phone of the person asking">
            <div class="mp__screen">
              <div class="mp__island"></div>
              <div class="mp__status"><span>{{ clock }}</span><span class="mp__status-icons"><q-icon name="signal_cellular_alt" /><q-icon name="wifi" /><q-icon name="battery_full" /></span></div>
              <div class="mp__appbar">
                <span class="mp__brand">MAIA</span>
                <span class="mp__apptitle">Ask for health information</span>
                <span class="mp__badge mp__badge--none"></span>
              </div>
              <div class="mp__viewport">
                <div v-if="!rows.length" class="mp__empty">
                  <q-icon name="chat_bubble_outline" size="40px" color="grey-5" />
                  <div>Nothing asked yet.</div>
                  <div class="mp__small">What the person asking sees appears here.</div>
                </div>
                <div class="mp__track" :style="trackStyle">
                  <section v-for="r in rows" :key="r.id" class="mp__page">
                    <div class="mp__bubble mp__bubble--out">
                      <template v-if="r.question">{{ r.question }}</template>
                      <template v-else-if="r.document">A document to add<template v-if="r.document.title">: {{ r.document.title }}</template></template>
                      <template v-else-if="r.what">Please share: {{ r.what }}</template>
                      <template v-else>Please share: {{ scopeLabel(r.resource) }}</template>
                    </div>
                    <div class="mp__meta">
                      <template v-if="r.question && r.what">From {{ r.what }} · </template>for {{ purposeLabel(r.purpose) }} · {{ when(r.receivedAt) }}
                    </div>

                    <!-- A request the preview can't follow: it came through a group -->
                    <div v-if="!r.route" class="mp__state"><q-icon name="groups" size="20px" color="grey-6" /><span>Sent through a group. The preview follows direct requests only.</span></div>
                    <template v-else>
                      <div v-if="seen(r) === 'waiting'" class="mp__state">
                        <q-spinner-dots size="22px" color="grey-7" />
                        <span>Waiting for an answer. The person's MAIA may answer at once, ask them, or decline.</span>
                      </div>
                      <div v-else-if="seen(r) === 'declined'" class="mp__state"><q-icon name="block" size="20px" color="grey-7" /><span>The person declined this request.</span></div>
                      <div v-else-if="seen(r) === 'stopped'" class="mp__state"><q-icon name="info" size="20px" color="grey-7" /><span>This answer is no longer available: the person stopped sharing it.</span></div>
                      <div v-else-if="seen(r) === 'withdrawn'" class="mp__state"><q-icon name="undo" size="20px" color="grey-7" /><span>You withdrew this request.</span></div>
                      <div v-else-if="seen(r) === 'expired'" class="mp__state"><q-icon name="info" size="20px" color="grey-7" /><span>This request is no longer open.</span></div>
                      <template v-else>
                        <div class="mp__state mp__state--ok"><q-icon name="check_circle" size="20px" color="green-7" /><span>{{ r.document ? 'Your document was accepted.' : 'The person shared this with you.' }}</span></div>
                        <template v-if="views[r.id]?.response">
                          <template v-if="views[r.id]!.response!.type === 'answer'">
                            <div v-if="views[r.id]!.response!.answer" class="mp__bubble mp__bubble--in" v-html="answerToHtml(views[r.id]!.response!.answer || '')"></div>
                            <div v-else-if="views[r.id]!.response!.preparing" class="mp__state"><q-spinner-dots size="22px" color="grey-7" /><span>Preparing the answer…</span></div>
                            <div v-else class="mp__ghost">{{ views[r.id]!.response!.collected ? 'The answer was shown here.' : 'The answer appears here when this phone asks for it.' }}</div>
                            <div v-if="views[r.id]!.response!.basedOn?.length" class="mp__meta mp__meta--in">Based on {{ basedOnWords(views[r.id]!.response!.basedOn || []) }}</div>
                          </template>
                          <template v-else-if="views[r.id]!.response!.type === 'records'">
                            <div v-for="p in views[r.id]!.response!.records || []" :key="p.datatype" class="mp__records">
                              <div class="mp__records-title">{{ p.label }} <span>{{ p.count }} {{ p.count === 1 ? 'entry' : 'entries' }}</span></div>
                              <div v-if="p.text" class="mp__records-text" v-html="answerToHtml(p.text)"></div>
                              <div v-else class="mp__records-text">No entries in the period asked for.</div>
                            </div>
                          </template>
                          <div v-else-if="views[r.id]!.response!.type === 'document'" class="mp__bubble mp__bubble--in" v-html="answerToHtml(views[r.id]!.response!.text || '')"></div>
                          <div v-else-if="views[r.id]!.response!.type === 'notice'" class="mp__ghost">Their MAIA let them know you'd like to be in touch.</div>
                          <div v-else-if="views[r.id]!.response!.type === 'nothing'" class="mp__ghost">The person has nothing to share of this kind yet.</div>
                          <div v-if="views[r.id]!.response!.attribution" class="mp__meta mp__meta--in">{{ views[r.id]!.response!.attribution }}</div>
                        </template>
                        <div v-else-if="!views[r.id]" class="mp__state"><q-spinner-dots size="22px" color="grey-7" /></div>
                      </template>
                    </template>
                  </section>
                </div>
              </div>
              <div class="mp__home"></div>
            </div>
          </div>
        </div>
        <div class="mp__note">{{ requesterNote }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Mobile Preview (a Workbook tab the patient turns on in More features): two phone screens that show each request to this MAIA live, as the patient and the person asking would see it with no desktop screen.
 *
 * The patient's phone is the Requests list one request at a time, and its
 * buttons decide for real. The other phone shows what the requester's own
 * page shows for the same request, from what the server would tell them
 * (GET …/requests/:id/requester-view): a request the patient ignored still
 * looks like waiting there. Requests sit side by side, oldest on the left,
 * and both phones slide together.
 */
import { ref, computed, reactive, onMounted, onUnmounted, watch } from 'vue';
import { SCOPE_OPTIONS, PURPOSE_OPTIONS, type PolicyCard } from '../utils/policyCards';
import { answerToHtml } from '../gnap/requestForm';
import { syncRequestLog } from '../utils/requestLog';
import { useFolderPdfs } from '../composables/useFolderPdfs';

const props = defineProps<{ userId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { saveSharingPoliciesPdf } = useFolderPdfs();

interface ExplainOption { kind: 'once' | 'rule' | 'less' | 'edit-rule' | 'not-now'; label: string; sentence?: string; broad?: boolean; scopes?: string[]; card?: PolicyCard }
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
  status: string;
  route?: string | null;
  autonomous?: boolean;
  decidedBySentence?: string | null;
  document?: { title: string } | null;
}
interface RecordPart { datatype: string; label: string; count: number; text: string }
interface RequesterView {
  state: 'waiting' | 'ready' | 'declined' | 'stopped' | 'withdrawn' | 'expired';
  silent: boolean;
  response: null | {
    type: 'answer' | 'records' | 'document' | 'notice' | 'nothing' | 'document-added';
    answer?: string; text?: string; collected?: boolean; kept?: boolean; preparing?: boolean;
    basedOn?: Array<{ label: string; count: number }>;
    records?: RecordPart[];
    attribution?: string;
  };
}

/** The most requests kept side by side: the newest ones. */
const MAX_ROWS = 40;
const LIVE_MS = 4000;
const PLAY_MS = 6000;

const rows = ref<Row[]>([]);
const views = reactive<Record<string, RequesterView | undefined>>({});
const viewFor = new Map<string, string>(); // request id → the status its view was loaded for
const index = ref(0);
const follow = ref(true);
const playing = ref(false);
const busyId = ref('');
const busyRow = ref('');
const error = ref('');

const q = () => `userId=${encodeURIComponent(props.userId)}`;
const post = (url: string, body: Record<string, unknown> = {}) => fetch(url, {
  method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: props.userId, ...body })
});

const current = computed<Row | null>(() => rows.value[index.value] || null);
const pendingCount = computed(() => rows.value.filter((r) => r.status === 'pending').length);

// ── Words ───────────────────────────────────────────────────────────────
const scopeLabel = (v: string) => SCOPE_OPTIONS.find((o) => o.value === v)?.label || v;
const purposeLabel = (v: string) => {
  const label = (PURPOSE_OPTIONS.find((o) => o.value === v)?.label || v).toLowerCase();
  return /care|support|research|health|marketing/.test(label) ? label : `${label} use`;
};
const nameOf = (r: Row) => r.requester?.name || r.fromAlias || 'Someone';
const when = (iso: string) => { try { return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return iso; } };
const chipOf = (r: Row): { label: string; tone: string } => ({
  pending: { label: 'Needs your decision', tone: 'wait' },
  accepted: { label: r.document ? 'Accepted' : r.action === 'ask' ? 'Answered' : 'Shared', tone: 'ok' },
  declined: { label: 'Declined', tone: 'off' },
  blocked: { label: 'Ignored', tone: 'off' },
  withdrawn: { label: 'Withdrawn', tone: 'off' },
  stopped: { label: 'Sharing stopped', tone: 'off' },
  expired: { label: 'Expired', tone: 'off' }
}[r.status] || { label: r.status, tone: 'off' });
const outcomeOf = (r: Row) => ({
  accepted: r.document ? 'You accepted this document.' : r.action === 'ask' ? 'You answered this.' : 'You shared this.',
  declined: 'You declined this. They were told.',
  blocked: 'You ignored this. They are not told.',
  withdrawn: 'They withdrew this request.',
  stopped: 'You stopped sharing this.',
  expired: 'This request ran out before it was decided.'
}[r.status] || '');
const optionsOf = (r: Row, kind: ExplainOption['kind']) => (r.explain?.options || []).filter((o) => o.kind === kind);
const onceLabel = (r: Row) => optionsOf(r, 'once')[0]?.label || (r.what && r.action === 'ask' ? 'Answer once' : 'Share once');
const basedOnWords = (list: Array<{ label: string; count: number }>) => {
  const parts = list.map((b) => `${b.label} (${b.count})`);
  return parts.length <= 1 ? (parts[0] || '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
};

// ── What the other phone shows ──────────────────────────────────────────
/** The state on the requester's screen. Before the server says, a decided request is read from its status. */
const seen = (r: Row): RequesterView['state'] => views[r.id]?.state
  || (r.status === 'accepted' ? 'ready' : r.status === 'declined' ? 'declined' : r.status === 'stopped' ? 'stopped'
    : r.status === 'withdrawn' ? 'withdrawn' : r.status === 'expired' ? 'expired' : 'waiting');

const loadView = async (r: Row | null) => {
  if (!r || !r.route) return;
  const had = views[r.id];
  // Loaded already for this status, and nothing more can arrive: an answer can, until this server holds it.
  const settled = viewFor.get(r.id) === r.status && !(had?.response?.type === 'answer' && !had.response.kept);
  if (settled) return;
  try {
    const res = await fetch(`/api/user-groups/requests/${encodeURIComponent(r.id)}/requester-view?${q()}`, { credentials: 'include' });
    const d = await res.json();
    if (res.ok && d.success && d.view) { views[r.id] = d.view; viewFor.set(r.id, r.status); }
  } catch { /* the next refresh tries again */ }
};

const patientNote = computed(() => {
  const r = current.value;
  if (!r) return '';
  if (r.status === 'pending') return 'This is where you decide.';
  return r.autonomous ? 'Your rules answered. Your phone only shows what happened.' : '';
});
const requesterNote = computed(() => {
  const r = current.value;
  if (!r || !r.route) return '';
  const v = views[r.id];
  if (v?.silent) return r.status === 'blocked' ? 'They are not told you ignored it. Their screen keeps waiting.' : 'Your rule declined this without telling them. Their screen keeps waiting.';
  if (v?.state === 'ready' && v.response?.type === 'answer') {
    if (v.response.answer) return 'The answer as their phone shows it. MAIA holds it for an hour and keeps no copy.';
    if (v.response.preparing) return 'Their phone asked, and the answer is being written.';
    return v.response.collected ? 'MAIA keeps no copy of an answer, so this one can no longer be shown here.' : 'Their phone has not asked for the answer yet.';
  }
  if (v?.state === 'ready' && v.response?.type === 'records') return 'What their phone receives when it reads these records now.';
  return '';
});

// ── Loading, live ───────────────────────────────────────────────────────
let first = true;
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
    const arrived = list.filter((r) => !known.has(r.id));
    const stayOn = current.value?.id;
    rows.value = list;
    if (first) {
      index.value = target(list);
      first = false;
    } else if (arrived.length && follow.value) {
      // A request that just arrived slides in from the right.
      index.value = list.findIndex((r) => r.id === arrived[arrived.length - 1].id);
    } else {
      const i = list.findIndex((r) => r.id === stayOn);
      index.value = i >= 0 ? i : Math.min(index.value, Math.max(0, list.length - 1));
    }
    await loadView(current.value);
  } catch { /* the next refresh tries again */ }
};

const go = (i: number) => {
  playing.value = false;
  index.value = Math.min(Math.max(0, i), Math.max(0, rows.value.length - 1));
};
const togglePlay = () => {
  playing.value = !playing.value;
  if (playing.value && index.value >= rows.value.length - 1) index.value = 0;
};
watch(index, () => { void loadView(current.value); });

// ── The patient's buttons ───────────────────────────────────────────────
const decide = async (r: Row, decision: 'accept' | 'decline' | 'block', only?: string[]) => {
  busyId.value = r.id;
  busyRow.value = r.id;
  error.value = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(r.id)}/decision`, { decision, ...(only ? { only } : {}) });
    if (!res.ok) throw new Error();
    await load();
    emit('changed');
    void syncRequestLog(props.userId).catch(() => null);
  } catch { error.value = "That decision couldn't be saved. Try again."; } finally { busyId.value = ''; }
};

const sheet = ref<{ row: Row; option: ExplainOption } | null>(null);
const sheetSaving = ref(false);
const sheetError = ref('');
const sharingOff = ref(false);
const openRule = async (r: Row, o: ExplainOption) => {
  sheet.value = { row: r, option: o };
  sheetError.value = '';
  try {
    const d = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (d.success) sharingOff.value = d.asState !== 'active';
  } catch { /* the note just stays as it was */ }
};
/** Add the rule, then share this request: the rule alone would only cover the next one. */
const saveRule = async () => {
  const s = sheet.value;
  if (!s?.option.card) return;
  sheetSaving.value = true;
  sheetError.value = '';
  try {
    const { id: _draft, ...policy } = s.option.card;
    void _draft;
    const res = await post('/api/user-policies', { policy });
    const d = await res.json();
    if (!res.ok || !d.success) throw new Error(d.error || 'save failed');
    sheet.value = null;
    await decide(s.row, 'accept');
    const list = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (list.success) void saveSharingPoliciesPdf(props.userId, { cards: list.policies, asState: list.asState });
  } catch (e) {
    sheetError.value = e instanceof Error && e.message.startsWith('Policy limit') ? e.message : 'The rule couldn’t be added. Try again.';
  } finally { sheetSaving.value = false; }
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
const trackStyle = computed(() => ({ transform: `translateX(${-index.value * 100}%)` }));

const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const clock = ref(timeNow());

let live: ReturnType<typeof setInterval> | null = null;
let play: ReturnType<typeof setInterval> | null = null;
let sizes: ResizeObserver | null = null;
onMounted(() => {
  void load();
  live = setInterval(() => {
    clock.value = timeNow();
    if (document.visibilityState === 'visible' && !busyId.value && !sheet.value) void load();
  }, LIVE_MS);
  play = setInterval(() => {
    if (!playing.value || rows.value.length < 2 || sheet.value) return;
    index.value = index.value >= rows.value.length - 1 ? 0 : index.value + 1;
  }, PLAY_MS);
  fit();
  window.addEventListener('resize', fit);
  // The width changes without the window's when the Workbook opens or closes beside the chat.
  if (stage.value?.parentElement && typeof ResizeObserver !== 'undefined') {
    sizes = new ResizeObserver(fit);
    sizes.observe(stage.value.parentElement);
  }
});
onUnmounted(() => {
  if (live) clearInterval(live);
  if (play) clearInterval(play);
  window.removeEventListener('resize', fit);
  sizes?.disconnect();
});
watch(() => props.userId, () => { first = true; rows.value = []; void load(); });
</script>

<style scoped>
.mp { display: flex; flex-direction: column; padding: 16px 16px 0; }
.mp__bar { display: flex; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.mp__controls { display: flex; align-items: center; gap: 2px; flex: none; }
.mp__count { min-width: 76px; text-align: center; font-size: 13px; color: #555; }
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
  position: relative; width: 402px; height: 874px; border-radius: 57px; overflow: hidden; background: #f2f2f7;
  display: flex; flex-direction: column; color: #1c1c1e; font-size: 16px; line-height: 1.38;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
}
.mp__island { position: absolute; top: 11px; left: 50%; width: 124px; height: 36px; margin-left: -62px; border-radius: 20px; background: #000; z-index: 3; }
.mp__status { height: 54px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 6px 34px 0 46px; font-weight: 600; font-size: 16px; }
.mp__status-icons { display: flex; gap: 5px; font-size: 17px; }
.mp__appbar { flex: none; display: flex; align-items: center; gap: 10px; padding: 6px 18px 10px; border-bottom: 1px solid #dcdce0; background: #f9f9fb; }
.mp__brand { font-weight: 700; letter-spacing: 0.04em; color: #1565c0; font-size: 15px; }
.mp__apptitle { flex: 1; font-weight: 600; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__badge { min-width: 24px; height: 24px; border-radius: 12px; background: #ef6c00; color: #fff; font-size: 13px; font-weight: 600; display: flex; align-items: center; justify-content: center; padding: 0 7px; }
.mp__badge--none { visibility: hidden; }
.mp__viewport { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.mp__track { display: flex; height: 100%; transition: transform 0.5s cubic-bezier(0.3, 0.7, 0.2, 1); }
.mp__page { flex: 0 0 100%; min-width: 0; height: 100%; overflow-y: auto; padding: 14px 16px 26px; scrollbar-width: none; }
.mp__page::-webkit-scrollbar { display: none; }
.mp__home { position: absolute; bottom: 8px; left: 50%; width: 140px; height: 5px; margin-left: -70px; border-radius: 3px; background: #1c1c1e; opacity: 0.85; z-index: 3; }
.mp__empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; padding: 0 40px; color: #555; }

.mp__card { background: #fff; border-radius: 16px; padding: 14px 16px; }
.mp__row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mp__chip { font-size: 13px; font-weight: 600; padding: 3px 10px; border-radius: 12px; }
.mp__chip--wait { background: #fff3e0; color: #b45309; }
.mp__chip--ok { background: #e6f4ea; color: #1b7a34; }
.mp__chip--off { background: #ececf0; color: #55555c; }
.mp__time, .mp__small { font-size: 13px; color: #6b6b72; }
.mp__center { text-align: center; }
.mp__from { font-size: 20px; font-weight: 700; margin-top: 10px; overflow-wrap: anywhere; }
.mp__asks { margin-top: 10px; }
.mp__quote { margin-top: 8px; padding: 10px 12px; border-radius: 12px; background: #f2f2f7; font-size: 16px; overflow-wrap: anywhere; }
.mp__message { margin-top: 8px; font-size: 14px; color: #444; white-space: pre-wrap; overflow-wrap: anywhere; }
.mp__why { margin-top: 12px; padding: 10px 14px; border-radius: 14px; background: #fff8e1; border: 1px solid #f3dfa0; font-size: 15px; color: #5d4500; }
.mp__why > div + div { margin-top: 4px; }
.mp__hint { margin-top: 14px; text-align: center; font-size: 14px; color: #6b6b72; }
.mp__actions { margin-top: 14px; display: flex; flex-direction: column; gap: 10px; }
.mp__pair { display: flex; gap: 10px; }
.mp__pair .mp__btn { flex: 1; }
.mp__btn {
  min-height: 48px; border-radius: 14px; border: 0; font: inherit; font-size: 16px; font-weight: 600; padding: 10px 14px; cursor: pointer;
  line-height: 1.25; overflow-wrap: anywhere;
}
.mp__btn:disabled { opacity: 0.5; cursor: default; }
.mp__btn--primary { background: #1565c0; color: #fff; }
.mp__btn--outline { background: #fff; color: #1565c0; box-shadow: inset 0 0 0 1.5px #1565c0; }
.mp__btn--plain { background: #e7e7ec; color: #1c1c1e; }
.mp__btn--danger { color: #b3261e; }
.mp__btn:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }
.mp__outcome { margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: #fff; font-size: 15px; color: #3a3a40; }
.mp__outcome > div + div { margin-top: 6px; }
.mp__error { margin-top: 10px; color: #b3261e; font-size: 14px; text-align: center; }

.mp__scrim { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.36); z-index: 4; display: flex; align-items: flex-end; }
.mp__sheet { width: 100%; background: #fff; border-radius: 22px 22px 0 0; padding: 20px 18px 34px; display: flex; flex-direction: column; gap: 10px; }
.mp__sheet-title { font-size: 18px; font-weight: 700; }
.mp__sheet-rule { font-size: 16px; padding: 10px 12px; border-radius: 12px; background: #f2f2f7; }
.mp__sheet-warn { font-size: 14px; color: #8a4b00; }

.mp__bubble { max-width: 88%; padding: 10px 14px; border-radius: 20px; font-size: 16px; overflow-wrap: anywhere; white-space: pre-wrap; }
.mp__bubble--out { margin-left: auto; background: #1565c0; color: #fff; border-bottom-right-radius: 6px; }
.mp__bubble--in { margin-top: 10px; background: #fff; color: #1c1c1e; border-bottom-left-radius: 6px; max-width: 94%; }
.mp__meta { margin-top: 5px; font-size: 12px; color: #6b6b72; text-align: right; }
.mp__meta--in { text-align: left; margin-top: 8px; }
.mp__state { margin-top: 18px; display: flex; align-items: flex-start; gap: 10px; font-size: 15px; color: #3a3a40; }
.mp__state--ok { font-weight: 600; }
.mp__ghost { margin-top: 10px; padding: 12px 14px; border-radius: 16px; border: 1.5px dashed #c4c4cc; color: #6b6b72; font-size: 15px; }
.mp__records { margin-top: 12px; background: #fff; border-radius: 16px; padding: 12px 14px; }
.mp__records-title { font-weight: 700; font-size: 15px; display: flex; justify-content: space-between; gap: 8px; }
.mp__records-title span { font-weight: 400; color: #6b6b72; font-size: 13px; }
.mp__records-text { margin-top: 6px; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .mp__track { transition: none; } }
</style>
