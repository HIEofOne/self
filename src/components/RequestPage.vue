<template>
  <div class="rq">
    <div class="rq__card">
      <div class="rq__brand">MAIA</div>
      <h1 class="rq__title">{{ title }}</h1>
      <p v-if="phase === 'who'" class="rq__lead">
        This address reaches one person's MAIA: their own AI agent, which keeps
        their health records and answers requests under the rules they set.
        <template v-if="addingDocument">It may accept a document you send, ask them first, or decline it.</template>
        <template v-else>They may answer at once, ask to decide themselves, or decline.</template>
      </p>

      <div v-if="phase === 'loading'" class="rq__center"><q-spinner size="28px" color="primary" /></div>

      <div v-else-if="phase === 'gone'">
        <p>This request link doesn't work anymore. Ask the person for their current link.</p>
      </div>

      <div v-else-if="phase === 'unsupported'">
        <p>{{ error }}</p>
      </div>

      <!-- The patient's own browser: their MAIA, not a request (Phone_First_Setup.md §6.10) -->
      <div v-else-if="phase === 'home'">
        <p>This is your MAIA's request address, the one on your Wallet card. Others scan it to ask your MAIA.</p>
        <div class="rq__actions">
          <q-btn color="primary" unelevated no-caps :label="`Sign in as ${remembered}`" href="/" />
          <q-btn flat no-caps color="grey-8" label="I'm someone else: ask" @click="phase = 'who'" />
        </div>
      </div>

      <!-- V1: who's asking -->
      <form v-else-if="phase === 'who'" class="rq__form" @submit.prevent="afterWho">
        <q-input v-model="form.name" outlined dense label="Your name" maxlength="60" autocomplete="name" />
        <q-input v-model="form.organization" outlined dense label="Organization (optional)" maxlength="60" class="q-mt-sm" />
        <div class="rq__actions">
          <q-btn type="submit" color="primary" unelevated no-caps label="Continue" :disable="!form.name.trim()" />
        </div>
      </form>

      <!-- V2: in the room, or not -->
      <div v-else-if="phase === 'where'">
        <div class="rq__choices">
          <q-btn color="primary" unelevated no-caps label="Yes, I'm with them" @click="choosePlace(true)" />
          <q-btn color="primary" outline no-caps label="No" @click="choosePlace(false)" />
        </div>
        <p class="rq__note">
          With them: {{ emailInPerson ? 'they ask for your email too, and' : 'no email;' }} your request waits until they let you in on their phone.
          Not with them: you verify an email first, so they know who is asking.
        </p>
      </div>

      <!-- V3: the email, before anything is sent -->
      <form v-else-if="phase === 'email'" class="rq__form" @submit.prevent="idf.sent ? checkIdentify() : sendIdentify()">
        <p class="rq__note">
          {{ withPatient ? 'This person asks everyone for an email, even in person.' : 'The person sees this email.' }}
          Hide My Email works: they then see the relay address.
        </p>
        <q-input v-if="!idf.sent" v-model="idf.email" outlined dense type="email" label="Your email" autocomplete="email" maxlength="200" />
        <template v-else>
          <p>We sent a code to <strong>{{ idf.email }}</strong>. It expires in 10 minutes.</p>
          <q-input v-model="idf.code" outlined dense inputmode="numeric" autocomplete="one-time-code" label="The code" maxlength="6" />
          <p v-if="idf.devCode" class="rq__muted">Email delivery is off here. The code is {{ idf.devCode }}.</p>
        </template>
        <p v-if="error" class="rq__err">{{ error }}</p>
        <div class="rq__actions">
          <q-btn type="submit" color="primary" unelevated no-caps :label="idf.sent ? 'Verify' : 'Send the code'" :loading="busy"
                 :disable="idf.sent ? idf.code.trim().length < 6 : !idf.email.trim()" />
          <q-btn v-if="idf.sent" flat no-caps color="grey-8" label="Use another email" @click="idf.sent = false; idf.code = ''; error = ''" />
        </div>
      </form>

      <!-- V4: the request -->
      <form v-else-if="phase === 'form'" class="rq__form" @submit.prevent="addingDocument ? sendDocument() : send()">
        <q-btn-toggle v-model="mode" spread no-caps unelevated toggle-color="primary" color="grey-2" text-color="grey-9" class="rq__mode"
                      :options="[{ label: 'Ask for information', value: 'ask' }, { label: 'Add a document', value: 'document' }]" />
        <div v-if="known" class="rq__known">
          You're {{ addingDocument ? 'sending' : 'asking' }} as <strong>{{ known.displayName || 'your earlier self' }}</strong>, with the email you verified.
          <a href="#" @click.prevent="notMe">Not you?</a>
        </div>
        <div v-else-if="withPatient" class="rq__known">
          You're asking as <strong>{{ displayName }}</strong>, with the person. They let you in on their phone.
        </div>
        <template v-if="addingDocument">
          <q-file v-model="docFile" outlined dense class="q-mt-md" :accept="DOCUMENT_ACCEPT" :max-file-size="MAX_DOCUMENT_BYTES" label="The document (PDF, JPEG, PNG or text, up to 20 MB)"
                  @rejected="docError = 'Choose a PDF, JPEG, PNG or text file of 20 MB or less.'">
            <template #prepend><q-icon name="attach_file" /></template>
          </q-file>
          <q-select v-model="docForm.kind" outlined dense emit-value map-options :options="DOCUMENT_KINDS" label="What is it?" class="q-mt-md" />
          <q-input v-model="docForm.title" outlined dense maxlength="120" label="Title, as the person will see it (optional)" class="q-mt-md" />
        </template>
        <template v-else>
          <q-select v-model="form.datatype" outlined dense emit-value map-options :options="WHAT_HERE" label="What are you asking for?" :disable="!!review" />
          <!-- Their own words: the person's MAIA drafts the request, and they read it before it is sent -->
          <q-input v-if="form.datatype === 'question'" v-model="words" outlined dense autogrow type="textarea" maxlength="1000" class="q-mt-md"
                   label="What do you want to know?" hint="For example: What was the last cholesterol result?" :readonly="!!review"
                   :rules="[(v) => !!String(v || '').trim() || 'Say what you want to know']" />
          <div v-if="review" class="rq__draft">
            <div class="rq__draft-title">
              <template v-if="review.datatypes.length">This will ask for <strong>{{ draftWords(review) }}</strong>.</template>
              <template v-else>Choose which records this is about.</template>
            </div>
            <div v-if="draftNote" class="rq__muted">{{ draftNote }}</div>
            <q-input v-if="review.action === 'ask'" v-model="review.question" outlined dense autogrow type="textarea" maxlength="500" label="The question, as it will be sent" class="q-mt-sm" />
            <div class="rq__chips">
              <q-chip v-for="d in DATATYPES" :key="d.value" clickable dense :outline="!review.datatypes.includes(d.value)"
                      :color="review.datatypes.includes(d.value) ? 'primary' : 'grey-7'" :text-color="review.datatypes.includes(d.value) ? 'white' : 'grey-8'"
                      :aria-pressed="review.datatypes.includes(d.value)" @click="toggleDatatype(d.value)">{{ d.label }}</q-chip>
            </div>
            <div class="rq__dates">
              <q-input v-model="reviewStart" outlined dense type="date" label="From (optional)" stack-label />
              <q-input v-model="reviewEnd" outlined dense type="date" label="To (optional)" stack-label />
            </div>
            <q-btn-toggle v-model="review.action" spread no-caps unelevated dense toggle-color="primary" color="grey-2" text-color="grey-9" class="q-mt-sm"
                          :options="[{ label: 'Answer my question', value: 'ask' }, { label: 'Send the records', value: 'read' }]" />
          </div>
        </template>
        <q-select v-model="form.purpose" outlined dense emit-value map-options :options="WHY" label="What is it for?" class="q-mt-md" />
        <q-input v-model="form.message" outlined dense autogrow type="textarea" maxlength="1000" counter
                 label="Message to the person (optional)" class="q-mt-md" />
        <q-checkbox v-if="known && !addingDocument" v-model="withCredits" dense class="q-mt-md" label="Offer credits with this request (you'll choose on the next page)" />
        <button v-if="withPatient && !known && !addingDocument" type="button" class="rq__textlink" :disabled="busy" @click="sendHere">No question yet: let them know I'm here</button>
        <p v-if="addingDocument" class="rq__note">
          <template v-if="!known">Next you'll verify your email: a document is accepted only from someone who has. </template>
          Your file is sent only if the person's MAIA agrees, locked so that only they can open it.
          Once it is sent, you're done: MAIA emails you when they decide.
        </p>
        <p v-else-if="withPatient && !known" class="rq__note">
          The person sees your request on their phone. When they let you in, this page opens your conversation with their MAIA.
          Your browser makes a private key for it: come back in this same browser.
        </p>
        <p v-else-if="!known" class="rq__note">
          Next you'll verify your email, so the person knows who is asking and
          MAIA can tell you when there's an answer. You can also offer credits
          there. Your browser makes a private key for this request: see the
          answer in this same browser.
        </p>
        <p v-else class="rq__note">MAIA emails you when there's an answer. See it in this same browser.</p>
        <p v-if="error || docError" class="rq__err">{{ error || docError }}</p>
        <div class="rq__actions">
          <q-btn type="submit" color="primary" unelevated no-caps :label="review ? 'Send request' : 'Continue'" :loading="busy"
                 :disable="(addingDocument && !docFile) || (!!review && !reviewReady)" />
          <q-btn v-if="review" flat no-caps color="grey-8" label="Change my words" :disable="busy" @click="review = null" />
        </div>
      </form>

      <!-- Came back without finishing the email check -->
      <div v-else-if="phase === 'verify' && current">
        <p v-if="current.document">Verify your email to send your document. The person's MAIA accepts documents only from a verified email.</p>
        <p v-else>Your request was sent. Verify your email so the person knows who is asking, and so MAIA can tell you when there's an answer.</p>
        <div class="rq__actions">
          <q-btn color="primary" unelevated no-caps label="Verify my email" @click="goVerify" />
          <q-btn v-if="!current.document" flat no-caps color="grey-8" label="Wait without an email" @click="skipVerify" />
        </div>
      </div>

      <!-- Adding a document: sending, sent, waiting for the person -->
      <div v-else-if="phase === 'upload' && current">
        <div class="rq__status"><q-spinner size="18px" color="primary" /> Sending your document…</div>
        <div class="rq__actions">
          <q-btn color="primary" outline no-caps label="Try again" :loading="busy" @click="upload(current)" />
        </div>
      </div>

      <div v-else-if="phase === 'delivered' && current">
        <div class="rq__status"><q-icon name="check_circle" size="20px" color="green-7" /> Your document was accepted</div>
        <p>The person's MAIA accepted it under their rules. It is saved in their own MAIA folder the next time they open MAIA. You're done.</p>
        <div class="rq__actions">
          <q-btn flat no-caps color="primary" label="Send another document" @click="newRequest" />
        </div>
      </div>

      <div v-else-if="phase === 'held' && current">
        <div class="rq__status"><q-icon name="mark_email_read" size="20px" color="primary" /> Your document was sent</div>
        <p>
          It is waiting for the person to look at it, locked so that only they can open it.
          You're done: MAIA emails you when they accept or decline it.
        </p>
        <div class="rq__actions">
          <q-btn flat no-caps color="primary" label="Send another document" @click="newRequest" />
        </div>
      </div>

      <div v-else-if="phase === 'waiting' && current && current.document">
        <div class="rq__status"><q-icon name="hourglass_top" size="20px" color="amber-8" /> Waiting for the person's MAIA</div>
        <p>Your document hasn't been sent yet: the person's MAIA hasn't said whether it will take it. You can close this page and come back to this link, in this browser.</p>
        <p v-if="note" class="rq__muted">{{ note }}</p>
        <div class="rq__actions">
          <q-btn color="primary" outline no-caps label="Check now" :loading="busy" @click="checkNow" />
          <q-btn flat no-caps color="grey-8" label="Don't send it" :loading="busy" @click="doWithdraw" />
        </div>
      </div>

      <div v-else-if="phase === 'waiting' && current">
        <div class="rq__status"><q-icon name="hourglass_top" size="20px" color="amber-8" /> Sent {{ sinceSent }} ago</div>
        <p v-if="current.withPatient">
          <template v-if="current.what === 'notification-only'">They know you're here: it's on their phone.</template>
          <template v-else>Your request for <strong>{{ whatLabel(current.what) }}</strong> is on their phone.</template>
          When they let you in, this page opens your conversation with their MAIA.
        </p>
        <p v-else>
          Your request for <strong>{{ whatLabel(current.what) }}</strong> is with the person's MAIA.
          If you verified your email, we'll email you when there's an answer.
          You can close this page: come back to this link, in this browser, to see it.
        </p>
        <p v-if="current.draft?.question" class="rq__question">“{{ current.draft.question }}”</p>
        <p class="rq__muted">This page follows it while it is open.</p>
        <p v-if="note" class="rq__muted">{{ note }}</p>
        <div class="rq__actions">
          <q-btn color="primary" unelevated no-caps label="Ask something else" @click="newRequest" />
          <q-btn color="primary" outline no-caps label="Check now" :loading="busy" @click="checkNow" />
          <q-btn flat no-caps color="grey-8" label="Withdraw" :loading="busy" @click="doWithdraw" />
        </div>
      </div>

      <div v-else-if="phase === 'ready' && current">
        <div v-if="!answerError" class="rq__status"><q-icon name="check_circle" size="20px" color="green-7" /> {{ answer?.datatype === 'reply' ? 'The person replied' : 'The person shared this with you' }}</div>
        <div v-else class="rq__status"><q-icon name="info" size="20px" color="grey-7" /> {{ answerError }}</div>
        <template v-if="!answerError && answer">
          <p v-if="current.what === 'notification-only'">Their MAIA let them know you'd like to be in touch.</p>
          <template v-else-if="answer.records">
            <div v-for="p in answer.records" :key="p.datatype" class="rq__answer">
              <strong>{{ p.label }}</strong> <span class="rq__muted">{{ p.count }} {{ p.count === 1 ? 'entry' : 'entries' }}</span>
              <div v-if="p.text" v-html="answerToHtml(p.text)"></div>
              <div v-else>No entries in the period asked for.</div>
            </div>
          </template>
          <template v-else-if="answer.datatype !== 'reply'">
            <p v-if="answer.question" class="rq__question">“{{ answer.question }}”</p>
            <div class="rq__answer" v-html="answerHtml"></div>
            <p v-if="answer.basedOn?.length" class="rq__muted">From: {{ answer.basedOn.map((b) => (typeof b.count === 'number' ? `${b.label} (${b.count})` : b.label)).join(', ') }}.</p>
          </template>
          <!-- What the person sent themselves: their own words, or what their MAIA twin answered them, shared by choice -->
          <div v-for="(p, i) in answer.replies || []" :key="`reply${i}`" class="rq__answer" :class="p.kind === 'twin' ? '' : 'rq__reply'">
            <template v-if="p.kind === 'twin'">
              <strong>{{ p.records ? 'The person shared records from their file' : 'The person shared what their MAIA twin answered them' }}</strong> <span class="rq__muted">{{ new Date(p.at).toLocaleString() }}</span>
              <p class="rq__question">“{{ p.question }}”</p>
              <template v-if="p.records">
                <div v-for="r in p.records" :key="r.datatype"><strong>{{ r.label }}</strong> ({{ r.count }})<div v-html="answerToHtml(r.text)"></div></div>
                <p class="rq__muted">Copied from their records, not written by AI.</p>
              </template>
              <template v-else>
                <div v-if="p.answer" v-html="answerToHtml(p.answer)"></div>
                <div v-else class="rq__muted">Its answer was shown when it was written. Their MAIA keeps no copy.</div>
                <p v-if="p.answer" class="rq__muted">Written by AI from their whole record. Check it against the records before relying on it.</p>
              </template>
            </template>
            <template v-else>
              <strong>The person wrote</strong> <span class="rq__muted">{{ new Date(p.at).toLocaleString() }}</span>
              <div>{{ p.text }}</div>
            </template>
          </div>
          <p class="rq__muted">{{ answer.attribution }} Retrieved {{ new Date(answer.retrievedAt).toLocaleString() }}.</p>
          <div class="rq__actions rq__noprint">
            <q-btn v-if="current.what !== 'notification-only'" color="primary" outline no-caps icon="print" label="Print or save as PDF" @click="printAnswer" />
          </div>
        </template>
        <div v-else-if="!answerError" class="rq__center">
          <q-spinner size="24px" color="primary" />
          <span v-if="current?.draft?.action === 'ask'" class="rq__muted">Writing the answer…</span>
        </div>
        <div class="rq__actions rq__noprint">
          <q-btn flat no-caps color="primary" label="Make a new request" @click="newRequest" />
        </div>
      </div>

      <div v-else-if="current && ['declined', 'withdrawn', 'expired'].includes(phase)">
        <div class="rq__status">
          <q-icon :name="phase === 'declined' ? 'block' : 'info'" size="20px" color="grey-7" />
          <template v-if="current.document">{{ phase === 'declined' ? 'The person\'s MAIA didn\'t accept this document.' : phase === 'withdrawn' ? 'You didn\'t send this document.' : 'This offer is no longer open.' }}</template>
          <template v-else>{{ phase === 'declined' ? 'The person declined this request.' : phase === 'withdrawn' ? 'You withdrew this request.' : 'This request is no longer open.' }}</template>
        </div>
        <div class="rq__actions">
          <q-btn flat no-caps color="primary" label="Make a new request" @click="newRequest" />
        </div>
      </div>

      <p v-if="!['form', 'email'].includes(phase) && error" class="rq__err">{{ error }}</p>
      <!-- Not the patient's welcome page as the visitor's way on: two small links that say what they are -->
      <div v-if="!['loading', 'home'].includes(phase)" class="rq__foot rq__noprint">
        <a href="/">I'm the patient: sign in</a>
        <span aria-hidden="true">·</span>
        <a href="/" target="_blank" rel="noopener">What is MAIA?</a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * A patient's personal request page, /r/:asId (group_requests.md §10.10), the address in their QR code and Wallet card: one small GNAP client that first works out who opened it, then asks who they are, whether they're with the patient, and (unless they are) their email, before anything is sent (Phone_First_Setup.md §6.10).
 *
 * It signs every call with a key made in this browser, waits for the
 * patient, and reads the answer from the patient's MAIA. The patient signed
 * in here goes to their phone screen, and one of their guests to their
 * conversation. Nothing is emailed with record data; the answer is shown
 * here only.
 */
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import {
  startRequest, startDocument, uploadDocument, finishInteraction, poll, withdraw, readAnswer, loadRequests, saveRequest, getClientKey,
  loadInstance, forgetInstance, draftRequest, claimLetInDevice, startIdentify, finishIdentify, UnsupportedBrowserError,
  type SavedRequest, type Answer, type SavedInstance, type Draft
} from '../gnap/client';
import { rememberedUserId } from '../utils/phoneSetup';
import {
  WHAT, WHY, whatLabel, answerToHtml, DATATYPES, draftWords, DOCUMENT_KINDS, DOCUMENT_TYPES, DOCUMENT_ACCEPT, MAX_DOCUMENT_BYTES
} from '../gnap/requestForm';

// home: the patient's own browser; who, where, email: the visitor's V1–V3; form: V4 (Phone_First_Setup.md §6.10).
type Phase = 'loading' | 'gone' | 'unsupported' | 'home' | 'who' | 'where' | 'email' | 'form' | SavedRequest['status'];

const asId = (window.location.pathname.match(/^\/r\/([0-9a-f]{32})\/?$/) || [])[1] || '';
const phase = ref<Phase>('loading');
const current = ref<SavedRequest | null>(null);
const busy = ref(false);
const error = ref('');
const note = ref('');
const answer = ref<Answer | null>(null);
const answerError = ref('');
const form = reactive({ name: '', organization: '', datatype: 'question', purpose: 'clinical', message: '' });

// ── Who is asking, and where (Phone_First_Setup.md §6.10) ──
/** They said they're with the patient: no email, and the patient's Let them in is the check (D11). */
const withPatient = ref(false);
/** The patient asks for an email in person too. */
const emailInPerson = ref(false);
/** The MAIA ID this browser remembers, when it is this patient's. */
const remembered = ref('');
const idf = reactive({ email: '', code: '', sent: false, devCode: '' });
const displayName = computed(() => [form.name.trim(), form.organization.trim()].filter(Boolean).join(', '));
const nowMs = ref(Date.now());
const clock = setInterval(() => { nowMs.value = Date.now(); }, 1000);
onUnmounted(() => clearInterval(clock));
const sinceSent = computed(() => {
  const s = Math.max(0, Math.floor((nowMs.value - Date.parse(current.value?.createdAt || '')) / 1000));
  if (!Number.isFinite(s)) return '';
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const h = Math.floor(s / 3600);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
});
const title = computed(() => {
  switch (phase.value) {
    case 'home': return 'Your MAIA';
    case 'who': return "Who's asking?";
    case 'where': return 'Are you with the person now?';
    case 'email': return 'Your email';
    case 'form': return addingDocument.value ? 'Send a document' : 'What do you want to know?';
    case 'waiting': return current.value?.document ? 'Send a document' : 'Waiting for the person';
    default: return addingDocument.value ? 'Send a document' : 'Ask for health information';
  }
});
/** Where a new request starts: the request itself for someone this browser already speaks for, else who they are. */
const startPhase = (): Phase => (known.value || form.name.trim() ? 'form' : 'who');
const afterWho = () => {
  if (!form.name.trim()) return;
  error.value = '';
  // A document needs a verified email (D15), so "with them" doesn't apply.
  phase.value = known.value ? 'form' : mode.value === 'document' ? 'email' : 'where';
};
const choosePlace = (here: boolean) => {
  withPatient.value = here;
  error.value = '';
  phase.value = here && !emailInPerson.value ? 'form' : 'email';
};
const idfError = (code: string, sending: boolean) => (
  code === 'INVALID_EMAIL' ? 'Enter a valid email.'
    : code === 'RATE_LIMITED' || code === 'too_many_attempts' ? 'Too many tries. Wait a few minutes, then try again.'
      : code === 'BAD_CODE' ? 'That code is not right.'
        : code === 'CODE_EXPIRED' || code === 'NO_PENDING' ? 'That code expired. Send a new one.'
          : code === 'TOO_MANY_ATTEMPTS' ? 'Too many wrong codes. Send a new one.'
            : sending ? "The code couldn't be sent. Try again." : "Your email couldn't be verified. Try again.");
const sendIdentify = async () => {
  if (!idf.email.trim() || busy.value) return;
  error.value = '';
  busy.value = true;
  try {
    const r = await startIdentify(asId, displayName.value, idf.email.trim());
    if (r.autoVerified) { busy.value = false; await checkIdentify(); return; }
    idf.sent = true;
    idf.devCode = r.devCode || '';
  } catch (e) {
    if (e instanceof UnsupportedBrowserError) { error.value = e.message; phase.value = 'unsupported'; return; }
    error.value = idfError((e as { code?: string })?.code || '', true);
  } finally {
    busy.value = false;
  }
};
const checkIdentify = async () => {
  if (busy.value) return;
  error.value = '';
  busy.value = true;
  try {
    known.value = await finishIdentify(asId, idf.code.trim());
    idf.sent = false;
    idf.code = '';
    idf.devCode = '';
    phase.value = 'form';
  } catch (e) {
    error.value = idfError((e as { code?: string })?.code || '', false);
  } finally {
    busy.value = false;
  }
};

// A question in the requester's own words (Blinded_Notary_Spec.md §3.2.2):
// the person's MAIA drafts a request from it, the requester reads the draft
// and may change it, and only "Send request" sends anything.
const WHAT_HERE = [{ value: 'question', label: 'An answer to my question, or records I describe' }, ...WHAT];
const words = ref('');
const review = ref<Draft | null>(null);
const draftNote = ref('');
const reviewStart = computed({
  get: () => review.value?.period?.start || '',
  set: (v: string) => { if (review.value) review.value.period = { ...review.value.period, start: v || undefined }; }
});
const reviewEnd = computed({
  get: () => review.value?.period?.end || '',
  set: (v: string) => { if (review.value) review.value.period = { ...review.value.period, end: v || undefined }; }
});
const toggleDatatype = (d: string) => {
  const r = review.value;
  if (!r) return;
  const chosen = r.datatypes.includes(d) ? r.datatypes.filter((x) => x !== d) : [...r.datatypes, d];
  r.datatypes = DATATYPES.map((x) => x.value).filter((x) => chosen.includes(x));
};
const reviewReady = computed(() => {
  const r = review.value;
  if (!r || !r.datatypes.length) return false;
  if (r.action === 'ask' && !String(r.question || '').trim()) return false;
  const { start, end } = r.period || {};
  return !(start && end && start > end);
});
const makeDraft = async () => {
  const text = words.value.trim();
  if (!text) return;
  error.value = '';
  draftNote.value = '';
  busy.value = true;
  try {
    const d = await draftRequest(asId, text);
    if (d.draft) {
      review.value = { ...d.draft, question: d.draft.question || text.slice(0, 500) };
      draftNote.value = d.by === 'keywords' ? 'Drafted from the words alone. Check which records it names.' : 'Read it over, and change anything that is not what you meant.';
    } else {
      review.value = { action: 'ask', datatypes: [], question: text.slice(0, 500) };
      draftNote.value = 'MAIA could not tell which records your words are about.';
    }
  } catch (e) {
    // Drafting is a convenience: without it, the requester chooses the records by hand.
    review.value = { action: 'ask', datatypes: [], question: text.slice(0, 500) };
    draftNote.value = e instanceof Error ? e.message : 'The draft could not be made.';
  } finally {
    busy.value = false;
  }
};
/** Recognized from an earlier verified email at this link (§10.6). */
const known = ref<SavedInstance | null>(null);
const withCredits = ref(false);
const notMe = async () => { await forgetInstance(asId); known.value = null; form.name = ''; form.organization = ''; phase.value = 'who'; };

// Adding a document (§10.12): the page keeps the file until the patient's
// MAIA gives an upload token, then sends it once.
const mode = ref<'ask' | 'document'>(new URLSearchParams(window.location.search).get('add') === 'document' ? 'document' : 'ask');
const addingDocument = computed(() => (phase.value === 'form' ? mode.value === 'document' : !!current.value?.document));
const docForm = reactive({ kind: 'radiology-report', title: '' });
const docFile = ref<File | null>(null);
const docError = ref('');

let pollTimer: ReturnType<typeof setTimeout> | null = null;
const stopTimer = () => { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } };
onUnmounted(stopTimer);

const show = async (r: SavedRequest | null) => {
  stopTimer();
  current.value = r;
  if (r?.document) document.title = 'Send a document to a MAIA';
  phase.value = r ? r.status : startPhase();
  if (r?.status === 'waiting') schedule(r);
  if (r?.status === 'ready' && !answer.value) await loadAnswer(r);
  if (r?.status === 'upload') await upload(r);
};

const upload = async (r: SavedRequest) => {
  error.value = '';
  busy.value = true;
  try {
    const next = await uploadDocument(r);
    current.value = next;
    phase.value = next.status;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};

const sendDocument = async () => {
  if ((!known.value && !form.name.trim()) || !docFile.value) return;
  error.value = '';
  docError.value = '';
  const f = docFile.value;
  if (!DOCUMENT_TYPES[f.type] || f.size < 1 || f.size > MAX_DOCUMENT_BYTES) {
    docError.value = 'Choose a PDF, JPEG, PNG or text file of 20 MB or less.';
    return;
  }
  busy.value = true;
  try {
    const r = await startDocument(asId, { ...form, ...docForm }, f, `${window.location.origin}/r/${asId}`);
    known.value = await loadInstance(asId).catch(() => null);
    if (r.status === 'verify' && r.interact?.redirect) {
      window.location.href = r.interact.redirect;
      return;
    }
    await show(r);
  } catch (e) {
    if (e instanceof UnsupportedBrowserError) { error.value = e.message; phase.value = 'unsupported'; return; }
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};

/**
 * Let in by the patient (Phone_First_Setup.md §6.6): this page becomes their
 * conversation, at /c/<asId>. Tried with each check while a request waits,
 * and when the page opens on a device MAIA already knows.
 */
const openIfLetIn = async () => {
  if (!known.value) known.value = await loadInstance(asId).catch(() => null);
  if (!known.value) return false;
  const d = await claimLetInDevice(asId).catch(() => null);
  if (!d) return false;
  stopTimer();
  window.location.replace(`/c/${asId}`);
  return true;
};
/** With the patient and let in (§6.10): this device learns it's theirs only with the answer. */
const letInHere = async (r: SavedRequest) => !!r.withPatient && r.status === 'ready' && openIfLetIn();
/** While the page is open, ask again when the wait it was given is over. */
const schedule = (r: SavedRequest) => {
  const delay = Math.max(5000, (r.nextPollAt || 0) - Date.now());
  pollTimer = setTimeout(async () => {
    if (await openIfLetIn()) return;
    try {
      const next = await poll(r);
      if (await letInHere(next)) return;
      await show(next);
    } catch { schedule(r); }
  }, delay);
};

const loadAnswer = async (r: SavedRequest) => {
  answerError.value = '';
  if (!r.token || r.token.expiresAt < Date.now()) {
    answerError.value = 'This answer was available for an hour after you first opened it. Make a new request to see it again.';
    return;
  }
  try { answer.value = await readAnswer(r); } catch (e) { answerError.value = e instanceof Error ? e.message : String(e); }
};

const answerHtml = computed(() => answerToHtml(answer.value?.text || ''));

const send = async () => {
  if (!known.value && !form.name.trim()) return;
  const asking = form.datatype === 'question';
  if (asking && !review.value) { await makeDraft(); return; }
  if (asking && !reviewReady.value) return;
  error.value = '';
  busy.value = true;
  try {
    const d = asking && review.value ? JSON.parse(JSON.stringify(review.value)) as Draft : undefined;
    if (d) {
      if (d.action === 'read') delete d.question; else d.question = String(d.question || '').trim();
      if (!d.period?.start && !d.period?.end) delete d.period;
    }
    // With the patient and no email: no interaction, and the patient's tap lets them in (§6.10).
    const here = withPatient.value && !known.value;
    const r = await startRequest(asId, { ...form, ...(d ? { draft: d, what: draftWords(d) } : {}) }, `${window.location.origin}/r/${asId}`,
      { withCredits: withCredits.value, ...(here ? { withPatient: true, verify: false } : {}) });
    known.value = await loadInstance(asId).catch(() => null); // cleared if no longer recognized
    if (r.status === 'verify' && r.interact?.redirect) {
      window.location.href = r.interact.redirect;
      return;
    }
    await show(r);
  } catch (e) {
    if (e instanceof UnsupportedBrowserError) { error.value = e.message; phase.value = 'unsupported'; return; }
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};

/** "No question yet": a request that asks for nothing, so the person can let them in (V4). */
const sendHere = async () => {
  review.value = null;
  form.datatype = 'notification-only';
  if (!form.message.trim()) form.message = "I'm here with you.";
  await send();
  if (phase.value === 'form') form.datatype = 'question';
};

const goVerify = () => { if (current.value?.interact?.redirect) window.location.href = current.value.interact.redirect; };
const skipVerify = async () => {
  if (!current.value) return;
  const r: SavedRequest = { ...current.value, status: 'waiting', interact: undefined };
  await saveRequest(r);
  await show(r);
};

const checkNow = async () => {
  if (!current.value) return;
  busy.value = true;
  note.value = '';
  try {
    const before = current.value;
    const r = await poll(before);
    if (await letInHere(r)) return;
    if (r.status === 'waiting' && r.continueToken === before.continueToken) note.value = 'No answer yet. MAIA asks again on its own while this page is open.';
    await show(r);
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};

const doWithdraw = async () => {
  if (!current.value) return;
  busy.value = true;
  try { await show(await withdraw(current.value)); } finally { busy.value = false; }
};

const newRequest = async () => {
  known.value = await loadInstance(asId).catch(() => null);
  withCredits.value = false;
  docFile.value = null;
  docError.value = '';
  if (current.value?.document) mode.value = 'document';
  stopTimer();
  answer.value = null;
  answerError.value = '';
  error.value = '';
  current.value = null;
  review.value = null;
  words.value = '';
  form.datatype = 'question';
  phase.value = startPhase();
};

const printAnswer = () => window.print();

onMounted(async () => {
  document.title = mode.value === 'document' ? 'Send a document to a MAIA' : 'Ask a MAIA';
  if (!asId) { phase.value = 'gone'; return; }
  try {
    // The address answers discovery only while it is the person's current link.
    const d = await fetch(`/gnap/as/${asId}`, { method: 'OPTIONS', cache: 'no-store' });
    const info = d.status === 200 ? await d.json().catch(() => null) : null;
    if (!info?.grant_request_endpoint) { phase.value = 'gone'; return; }
    await getClientKey();
  } catch (e) {
    if (e instanceof UnsupportedBrowserError) { error.value = e.message; phase.value = 'unsupported'; return; }
  }

  // Who opened it (§6.10): the patient signed in here goes to their phone
  // screen, one of their guests to their conversation, and a browser that
  // remembers this patient's MAIA ID is offered its sign-in.
  remembered.value = rememberedUserId() || '';
  const visitor = await fetch(`/gnap/as/${asId}/visitor`, {
    method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ remembered: remembered.value })
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (visitor?.patient) { window.location.replace('/m'); return; }
  if (visitor?.guest && mode.value !== 'document') { window.location.replace(`/c/${asId}`); return; }
  emailInPerson.value = !!visitor?.emailInPerson;

  known.value = await loadInstance(asId).catch(() => null);
  // Let in by the patient: their conversation, not the form.
  if (known.value && mode.value !== 'document' && !new URLSearchParams(window.location.search).get('interact_ref') && await openIfLetIn()) return;
  const saved = (await loadRequests(asId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const latest = saved[saved.length - 1] || null;

  // Back from the email check: …/r/<asId>?hash=…&interact_ref=…
  const params = new URLSearchParams(window.location.search);
  const ref = params.get('interact_ref');
  const hash = params.get('hash');
  if (ref && hash) {
    window.history.replaceState({}, '', `/r/${asId}`);
    const pending = [...saved].reverse().find((r) => r.status === 'verify');
    if (pending) {
      try { await show(await finishInteraction(pending, ref, hash)); return; } catch (e) {
        error.value = e instanceof Error ? e.message : String(e);
      }
    }
  }
  // Opened again (often from the "answer ready" email): ask at once. The
  // patient's decision lifts the wait; if there's no answer yet the AS
  // just says "too fast" and the page waits as it was told.
  if (latest?.status === 'waiting') {
    await show(await poll(latest).catch(() => latest));
    return;
  }
  // A link made for sending a document (…/r/<asId>?add=document) opens the
  // document form, unless a document from this browser is still on its way.
  if (mode.value === 'document' && !(latest?.document && ['verify', 'upload', 'waiting'].includes(latest.status))) {
    await show(null);
    return;
  }
  // The patient's own browser, signed out: their MAIA first, not a request.
  if (visitor?.owner && !latest) { phase.value = 'home'; return; }
  await show(latest && !['withdrawn'].includes(latest.status) ? latest : null);
});
</script>

<style scoped>
.rq { min-height: 100vh; background: #f5f7fa; padding: 32px 16px; box-sizing: border-box; }
.rq__card { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 28px 28px 24px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
.rq__brand { font-weight: 700; letter-spacing: .08em; color: #1976d2; font-size: 13px; }
.rq__title { font-size: 22px; line-height: 1.3; margin: 6px 0 8px; font-weight: 600; }
.rq__lead { color: #555; line-height: 1.5; margin-bottom: 20px; }
.rq__form :deep(.q-field) { margin-bottom: 4px; }
.rq__mode { margin-bottom: 16px; border: 1px solid #dde3e9; border-radius: 8px; overflow: hidden; }
.rq__note { color: #666; font-size: 13px; line-height: 1.45; margin: 12px 0 16px; }
.rq__known { background: #f1f8e9; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; line-height: 1.45; }
.rq__muted { color: #777; font-size: 13px; line-height: 1.45; }
.rq__err { color: #b00020; margin-top: 8px; }
.rq__status { display: flex; align-items: center; gap: 8px; font-weight: 600; margin-bottom: 10px; }
.rq__actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.rq__draft { margin-top: 12px; padding: 12px 14px; border: 1px solid #cfe0f5; background: #f5f9ff; border-radius: 8px; }
.rq__draft-title { font-size: 15px; line-height: 1.4; }
.rq__chips { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 8px; }
.rq__dates { display: flex; gap: 8px; margin-top: 8px; }
.rq__dates > * { flex: 1; min-width: 0; }
.rq__question { font-style: italic; margin: 8px 0 0; }
.rq__reply { background: #fff; }
.rq__center { display: flex; justify-content: center; align-items: center; gap: 10px; padding: 24px 0; }
.rq__choices { display: flex; flex-direction: column; gap: 10px; margin: 4px 0 14px; }
.rq__textlink { background: none; border: 0; padding: 8px 0; color: #1976d2; font: inherit; font-size: 14px; cursor: pointer; text-align: left; }
.rq__foot { margin-top: 22px; padding-top: 12px; border-top: 1px solid #eee; font-size: 13px; color: #888; display: flex; gap: 8px; }
.rq__foot a { color: #555; }
.rq__answer { white-space: pre-wrap; word-break: break-word; line-height: 1.5; background: #fafafa; border: 1px solid #eee; border-radius: 8px; padding: 14px 16px; margin: 8px 0 12px; }
@media print {
  .rq { background: #fff; padding: 0; }
  .rq__card { box-shadow: none; padding: 0; }
  .rq__noprint, .rq__lead { display: none; }
}
</style>
