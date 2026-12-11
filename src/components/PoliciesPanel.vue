<template>
  <div class="q-pa-md" style="max-width: 860px">
    <div class="text-h6 q-mb-xs">Sharing Policies</div>

    <!-- A new member's landing: the wizard sends users with a captured
         invite/join link HERE, so joining and reviewing the group's
         suggested policies are one screen. Joining imports the group's
         suggestions as the user's own cards — reload to show them. -->
    <PendingJoinCard
      class="q-mb-md"
      :user-id="props.userId"
      :memberships="memberships"
      @joined="handleJoined"
      @requested="loadAll"
      @policies-changed="loadAll"
      @pending-info="pendingGroup = $event"
    />

    <!-- Personal AS edition (§6.2): sharing stays off until every rule is
         confirmed and the patient turns it on; pausing is one click. -->
    <div v-if="isPersonalAs" class="pp-sharing q-mb-md" :class="`pp-sharing--${asState}`">
      <div class="row items-center no-wrap q-gutter-sm">
        <q-icon :name="asState === 'active' ? 'toggle_on' : 'toggle_off'" size="30px" :color="asState === 'active' ? 'green-7' : 'grey-7'" />
        <div class="col" style="min-width: 0">
          <div class="text-body2 text-weight-medium">{{ sharingTitle }}</div>
          <div class="text-caption text-grey-8">{{ sharingNote }}</div>
          <div v-if="policiesPdfSaved" class="text-caption text-grey-7">
            <q-icon name="folder" size="14px" /> A copy is in your MAIA folder: {{ MAIA_FOLDER_PDFS.policies }}
          </div>
        </div>
        <q-btn
          v-if="asState !== 'active'"
          unelevated no-caps color="primary" :label="asState === 'paused' ? 'Turn sharing back on' : 'Turn on sharing'"
          :disable="unconfirmedCount > 0" :loading="asStateSaving" @click="setAsState('active')"
        />
        <q-btn v-else outline no-caps color="primary" label="Pause sharing" :loading="asStateSaving" @click="setAsState('paused')" />
      </div>
    </div>

    <!-- Personal AS edition (§6.3): what the rules would do with typical
         requests, before anything is shared. -->
    <div v-if="isPersonalAs && testRows.length" class="q-mb-md">
      <div class="row items-center q-gutter-xs q-mb-xs">
        <div class="text-subtitle2">Test your rules</div>
        <q-icon name="info_outline" size="18px" color="grey-7" tabindex="0" aria-label="About testing your rules" style="cursor: help">
          <q-tooltip max-width="300px">What your MAIA would do with these requests once sharing is on. A rule you haven't confirmed yet decides nothing until you confirm it.</q-tooltip>
        </q-icon>
      </div>
      <q-markup-table flat bordered dense wrap-cells>
        <thead>
          <tr><th class="text-left">Request</th><th class="text-left">Your MAIA would</th><th class="text-left">Because of</th></tr>
        </thead>
        <tbody>
          <tr v-for="t in testRows" :key="t.label">
            <td class="text-body2">{{ t.label }}</td>
            <td><q-badge :color="t.color" :label="t.action" /></td>
            <td class="text-caption text-grey-8">{{ t.because }}</td>
          </tr>
        </tbody>
      </q-markup-table>
    </div>

    <!-- The default mental model, stated up front -->
    <q-banner v-else-if="!isPersonalAs" dense rounded class="bg-blue-1 text-blue-10 q-mb-md">
      <template #avatar><q-icon name="shield" color="blue-8" /></template>
      MAIA asks you about everything unless you've told it otherwise.
      Policies are answers MAIA remembers: an <strong>allow</strong> card lets a
      matching request through automatically, a <strong>deny</strong> card drops it
      silently, and anything with no matching card comes to you as a question.
    </q-banner>

    <!-- Try it: examples teach, rules don't. Same table design as the
         Welcome page and the New Policy editor — pick one cell per column.
         The requesting party is DERIVED from Signature Strength (group-member
         or verified-by-me ⇒ a member of your group), so no separate dropdown. -->
    <q-expansion-item icon="science" label="Try it — test a hypothetical request" class="q-mb-md" header-class="text-primary">
      <div class="q-pa-sm" style="border: 1px solid #e0e0e0; border-radius: 8px">
        <!-- The ONE policy table (PolicyMatrix), simulate context: the
             action column shows but is disabled — the outcome comes out of
             the evaluation below, not a pick. -->
        <PolicyMatrix context="simulate" :model-value="simSel" @pick="pickSim" />
        <div v-if="memberships.length" class="text-caption text-grey-7 q-mt-xs">
          Group membership follows from Signature Strength — “Group member” or
          stronger tests as a member of {{ memberships[0].groupName }}.
        </div>
        <div class="q-mt-sm row items-center q-gutter-sm">
          <q-badge :color="simResult.outcome === 'allow' ? 'green' : simResult.outcome === 'deny' ? 'negative' : 'orange'"
                   :label="simResult.outcome === 'ask' ? 'ASK ME' : simResult.outcome.toUpperCase()" />
          <span class="text-caption text-grey-8">
            <template v-if="simResult.decidedBy">decided by: “{{ sentenceFor(simResult.decidedBy) }}”</template>
            <template v-else>no card matches — MAIA would ask you</template>
          </span>
        </div>
        <!-- ALLOW → show exactly what would leave your MAIA -->
        <div v-if="simResult.outcome === 'allow'" class="q-mt-sm">
          <div class="text-caption text-weight-medium text-grey-8 q-mb-xs">What would be shared</div>
          <div class="pp-share-preview">
            <div v-if="sharePreviewLoading" class="text-center q-pa-md"><q-spinner size="1.2em" color="primary" /></div>
            <template v-else>
              <div v-if="sharePreviewNote" class="text-caption text-orange-9 q-mb-xs">{{ sharePreviewNote }}</div>
              <!-- Rendered like the Patient Summary tab: markdown + clickable
                   [File N p.X] citations (forwarded to the PDF viewer). -->
              <div
                v-if="sharePreviewHtml"
                class="pp-share-md text-body2"
                v-html="sharePreviewHtml"
                @click="onPreviewCitationClick"
              ></div>
              <div v-else-if="sharePreviewText" style="white-space: pre-wrap; word-break: break-word;">{{ sharePreviewText }}</div>
            </template>
          </div>
        </div>
      </div>
    </q-expansion-item>

    <div class="row items-center q-mb-sm">
      <div class="text-subtitle2">Your policy cards</div>
      <q-space />
      <q-btn
        dense outline color="primary" icon="psychology" label="Policy advisor" class="q-mr-sm"
        @click="emit('open-policy-advisor')"
      >
        <q-tooltip>
          Ask your private AI to review these policies against your record
          and request history. It can propose new cards — you confirm every
          change; nothing is ever changed for you.
        </q-tooltip>
      </q-btn>
      <q-btn dense unelevated color="primary" icon="add" label="New policy" @click="openEditor(null)" />
    </div>

    <div v-if="loading" class="text-center q-pa-md"><q-spinner size="1.5em" /></div>
    <div v-else-if="!policies.length" class="text-caption text-grey-7 q-mb-md">
      No policies yet — every request comes to you as a question, which is a
      perfectly good way to run. Cards get useful when the questions repeat:
      you can also create one directly from a request in your Groups inbox.
    </div>

    <template v-for="section in sections" :key="section.key">
      <div v-if="section.cards.length" class="q-mb-md">
        <div class="text-caption text-grey-7 q-mb-xs">
          {{ section.label }}
        </div>
        <div v-for="card in section.cards" :key="card.id" class="policy-card" :class="card.outcome === 'deny' ? 'policy-card--deny' : card.outcome === 'ask' ? 'policy-card--ask' : 'policy-card--allow'">
          <div class="row items-start no-wrap q-gutter-sm">
            <q-badge :color="card.outcome === 'deny' ? 'negative' : card.outcome === 'ask' ? 'orange' : 'green'" :label="card.outcome === 'ask' ? 'ask me' : card.outcome" class="q-mt-xs" />
            <div class="col text-body2" :class="{ 'text-grey-5': card.enabled === false }" style="min-width: 0">
              {{ sentenceFor(card) }}
              <span v-if="card.createdFrom === 'request'" class="text-caption text-grey-6">(from a request you answered)</span>
              <q-badge v-if="needsConfirm(card)" outline color="orange-9" label="not confirmed" class="q-ml-xs">
                <q-tooltip>This rule decides nothing until you confirm it (or edit and save it).</q-tooltip>
              </q-badge>
            </div>
            <div class="row no-wrap items-center" style="flex: 0 0 auto">
              <q-btn v-if="needsConfirm(card)" dense unelevated no-caps size="sm" color="primary" label="Confirm" class="q-mr-xs" :loading="confirmingId === card.id" @click="confirmCard(card)" />
              <q-toggle :model-value="card.enabled !== false" dense size="sm" @update:model-value="(v: boolean) => toggleCard(card, v)">
                <q-tooltip>{{ card.enabled !== false ? 'On — participates in decisions' : 'Off — kept but ignored' }}</q-tooltip>
              </q-toggle>
              <q-btn flat dense round size="sm" icon="edit" @click="openEditor(card)" />
              <q-btn flat dense round size="sm" icon="delete" color="negative" @click="confirmDelete(card)" />
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Request log: every request the AS received and what happened —
         the accountability view for "your AI acts on your behalf". -->
    <q-separator class="q-my-md" />
    <div class="text-subtitle2 q-mb-xs">Request log</div>
    <div class="text-caption text-grey-7 q-mb-sm">
      Every request your MAIA received, newest first — who asked, for what,
      and how it was decided. "Auto" outcomes were answered by your policy
      cards above; pending ones await you in Workbook → Groups.
    </div>
    <div v-if="!requestLog.length" class="text-caption text-grey-6 q-mb-md">
      No requests yet.
    </div>
    <div v-for="r in visibleRequestLog" :key="r.id" class="reqlog-row">
      <div class="row items-start no-wrap q-gutter-sm">
        <q-badge :color="reqOutcome(r).color" :label="reqOutcome(r).label" class="q-mt-xs" style="flex: 0 0 auto" />
        <div class="col" style="min-width: 0">
          <div class="text-body2">
            <strong>{{ reqWho(r) }}</strong>
            <span v-if="r.what" class="text-grey-8"> asked {{ r.action === 'ask' ? 'a question about' : 'for' }} your {{ r.what }}</span>
            <span v-else class="text-grey-8"> asked for {{ reqScopeLabel(r.resource) }}</span>
            <span v-if="r.purpose && r.purpose !== 'any'" class="text-grey-8"> for {{ r.purpose }} use</span>
            <span class="text-caption text-grey-6"> · {{ r.groupName }}</span>
          </div>
          <div v-if="r.decidedBySentence" class="text-caption text-grey-7">
            Decided by your card: “{{ r.decidedBySentence }}”
          </div>
          <div class="text-caption text-grey-6">
            {{ reqWhen(r.receivedAt) }}<template v-if="r.decidedAt"> · decided {{ reqWhen(r.decidedAt) }}</template>
          </div>
        </div>
      </div>
    </div>
    <q-btn
      v-if="requestLog.length > requestLogLimit"
      flat dense size="sm" color="primary" class="q-mb-md"
      :label="showAllRequests ? 'Show fewer' : `Show all ${requestLog.length}`"
      @click="showAllRequests = !showAllRequests"
    />

    <template v-if="has('vouch')">
    <!-- People I vouch for: verified-by-me registration codes. The patient
         matches the person OUT-OF-BAND (voice or video — biometrics never
         enter MAIA) and reads them a one-time code; redeeming it binds a
         passkey on the requester's device. Cards at signature level
         "verified by me" then answer that person — and only that person. -->
    <q-separator class="q-my-md" />
    <div class="text-subtitle2 q-mb-xs">People I vouch for</div>
    <div class="text-caption text-grey-7 q-mb-sm">
      Vouch for someone you have personally recognized by voice or video call.
      You'll get a one-time code to read to them (expires in 24 hours); once
      they redeem it, requests from them reach your MAIA as
      <b>“verified by me”</b> — the strongest identity your cards can require.
      Revoking removes that standing instantly.
    </div>
    <div class="row items-center q-col-gutter-sm q-mb-sm" style="flex-wrap: wrap;">
      <div class="col-auto" style="min-width: 180px;">
        <q-select
          v-model="vouchGroup" dense outlined emit-value map-options
          :options="memberships.map((m) => ({ label: m.groupName, value: m.groupId }))"
          label="Through group" :disable="vouchMinting || !memberships.length"
        />
      </div>
      <div class="col" style="min-width: 200px;">
        <q-input
          v-model="vouchLabel" dense outlined maxlength="80"
          label="Who is this for? (e.g. Dr. Chen — my cardiologist)"
          :disable="vouchMinting"
        />
      </div>
      <div class="col-auto">
        <q-btn
          unelevated dense color="primary" label="Create code" :loading="vouchMinting"
          :disable="!vouchGroup || !vouchLabel.trim()" @click="mintVouchCode"
        />
      </div>
    </div>
    <div v-if="!vouches.length" class="text-caption text-grey-6 q-mb-md">
      You haven't vouched for anyone yet.
    </div>
    <div v-for="v in vouches" :key="v.vouchId" class="reqlog-row">
      <div class="row items-center no-wrap q-gutter-sm">
        <q-badge :color="vouchBadge(v).color" :label="vouchBadge(v).label" style="flex: 0 0 auto" />
        <div class="col" style="min-width: 0">
          <div class="text-body2"><strong>{{ v.label }}</strong>
            <span class="text-caption text-grey-6"> · {{ v.groupName }}</span>
          </div>
          <div class="text-caption text-grey-6">
            Created {{ reqWhen(v.createdAt) }}<template v-if="v.redeemedAt"> · redeemed {{ reqWhen(v.redeemedAt) }}</template>
          </div>
        </div>
        <q-btn
          v-if="v.status !== 'revoked'"
          flat round dense size="sm" icon="delete_outline" color="negative"
          :loading="vouchRevoking === v.vouchId" @click="revokeVouch(v)"
        >
          <q-tooltip>Revoke — requests from this person immediately lose “verified by me”.</q-tooltip>
        </q-btn>
      </div>
    </div>

    </template>

    <!-- Display name: member-signed rename, no leave-and-rejoin -->
    <q-separator class="q-my-md" />
    <div class="text-subtitle2 q-mb-xs">Your display name</div>
    <div v-for="m in memberships" :key="`alias:${m.groupId}`" class="row items-center q-col-gutter-sm q-mb-xs">
      <div class="col-3 text-body2 ellipsis">{{ m.groupName }}</div>
      <div class="col">
        <q-input
          v-model="m.alias"
          dense outlined
          label="Your display name in this group"
          maxlength="40"
          :disable="aliasSaving === m.groupId"
          @blur="saveAlias(m)"
          @keydown.enter.prevent="saveAlias(m)"
        />
      </div>
    </div>
    <div v-if="memberships.length" class="text-caption text-grey-7 q-mb-md">
      Members see the new name on your future messages and in the mentor
      list; messages they already received may keep the old name.
    </div>

    <template v-if="has('peer-messaging')">
    <!-- Group messages: the "Everyone" switch (delivery-level muting;
         may become a policy card with finer muting later) -->
    <q-separator class="q-my-md" />
    <div class="text-subtitle2 q-mb-xs">Group messages</div>
    <div v-for="m in memberships" :key="`bcast:${m.groupId}`" class="q-mb-xs">
      <q-toggle
        :model-value="m.broadcastMessages"
        :label="`Everyone in the group messages — ${m.groupName}`"
        :disable="prefSaving === m.groupId"
        @update:model-value="(v: boolean) => saveMessagePrefs(m, v)"
      />
    </div>
    <div v-if="pendingGroupNotMember" class="q-mb-xs">
      <q-toggle
        :model-value="true"
        disable
        :label="`Everyone in the group messages — ${pendingGroupNotMember.groupName}`"
      />
      <span class="text-caption text-grey-6 q-ml-sm">on by default — available after you join</span>
    </div>
    <div class="text-caption text-grey-7 q-mb-md">
      On (the default), group-wide "Everyone" messages reach you like any
      other message. Off, they are never even delivered to you.
    </div>

    <!-- Mentors: member self-opt-in to the public directory -->
    <q-separator class="q-my-md" />
    <div class="text-subtitle2 q-mb-xs">Mentors</div>
    <div class="text-caption text-grey-7 q-mb-sm">
      Mentors are listed publicly and accept peer messages without prior
      approval.
    </div>
    <div v-if="!memberships.length" class="text-caption text-grey-6 q-mb-md">
      Join a group to offer yourself as a mentor.
    </div>
    <div v-if="pendingGroupNotMember" class="row items-center q-col-gutter-sm q-mb-xs">
      <div class="col-3 text-body2 ellipsis">{{ pendingGroupNotMember.groupName }}</div>
      <div class="col-auto">
        <q-toggle :model-value="false" disable label="Mentor" />
      </div>
      <div class="col">
        <q-input model-value="" dense outlined disable label="Tag the name with:" placeholder="available after you join" />
      </div>
    </div>
    <div v-for="m in memberships" :key="`mentor:${m.groupId}`" class="row items-center q-col-gutter-sm q-mb-xs">
      <div class="col-3 text-body2 ellipsis">{{ m.groupName }}</div>
      <div class="col-auto">
        <q-toggle
          :model-value="m.mentor"
          label="Mentor"
          :disable="mentorSaving === m.groupId"
          @update:model-value="(v: boolean) => saveMentor(m, v, m.mentorTag)"
        />
      </div>
      <div class="col">
        <q-input
          v-model="m.mentorTag"
          dense outlined
          label="Tag the name with:"
          placeholder="e.g. IBD parent · 10 years"
          :disable="!m.mentor || mentorSaving === m.groupId"
          maxlength="60"
          @blur="saveMentor(m, m.mentor, m.mentorTag)"
          @keydown.enter.prevent="saveMentor(m, m.mentor, m.mentorTag)"
        />
      </div>
    </div>

    </template>

    <!-- Editor: the sentence IS the policy; chips fill the slots -->
    <q-dialog v-model="showEditor">
      <q-card style="min-width: 720px; max-width: 940px">
        <q-card-section class="row items-center q-pb-none">
          <div class="text-h6">{{ editingId ? 'Edit policy' : 'New policy' }}</div>
          <q-space />
          <q-btn flat round dense icon="close" v-close-popup :disable="saving" />
        </q-card-section>
        <q-card-section>
          <div class="text-caption text-grey-7 q-mb-md">
            Pick one cell in each column. MAIA writes the rule below — then try it against a pretend request before you save.
          </div>
          <PolicyCardBuilder
            :key="editorKey"
            mode="edit"
            :existing="editingCard"
            :saving="saving"
            @save="onBuilderSave"
          />
        </q-card-section>
      </q-card>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue';
import PendingJoinCard from './PendingJoinCard.vue';
import PolicyCardBuilder from './PolicyCardBuilder.vue';
import PolicyMatrix from './PolicyMatrix.vue';
import { useQuasar } from 'quasar';
import MarkdownIt from 'markdown-it';
import { processFileNCitations } from '../utils/fileNCitations';
import { applyPseudonymsClient } from '../utils/pseudonyms';
import { useEdition } from '../composables/useEdition';
import { useSetupChecklist } from '../composables/useSetupChecklist';
import { useFolderPdfs } from '../composables/useFolderPdfs';
import { MAIA_FOLDER_PDFS } from '../utils/localFolder';

// Same renderer setup as the Patient Summary tab (MyStuffDialog.psMarkdown):
// html:true so the <a class="page-link"> citation anchors survive; ordinary
// links open in a new tab.
const previewMarkdown = new MarkdownIt({ html: true, linkify: true, breaks: false });
{
  const defaultLinkOpen = previewMarkdown.renderer.rules.link_open
    || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  previewMarkdown.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'noopener');
    return defaultLinkOpen(tokens, idx, options, env, self);
  };
}
import {
  sentenceFor, evaluate, SCOPE_OPTIONS,
  type PolicyCard, type PolicyRequest, type Purpose, type Scope, type Signature, type Payment, type AsState
} from '../utils/policyCards';

const $q = useQuasar();
const props = defineProps<{ userId: string }>();
const emit = defineEmits<{
  'group-joined': [];
  // A [File N p.X] citation in the share preview was clicked — the parent
  // (MyStuffDialog) opens the PDF viewer exactly like the Patient Summary tab.
  'view-citation': [payload: { bucketKey: string; fileName: string; page?: number }];
  // Open the chat-based Policy Advisor (ChatInterface owns the chat).
  'open-policy-advisor': [];
}>();

// The card being edited, handed to the builder to prefill its matrix.
const editingCard = ref<PolicyCard | null>(null);
// Bumped on each open so the builder remounts with fresh state.
const editorKey = ref(0);
const onBuilderSave = (card: PolicyCard) => { saveBuiltCard(card); };

/** The group a pending invite/join link points at (from PendingJoinCard).
 *  Its per-group switches render DISABLED before the join, so the user
 *  sees every election on one screen before committing. */
const pendingGroup = ref<{ groupId: string; groupName: string } | null>(null);
const pendingGroupNotMember = computed(() =>
  pendingGroup.value && !memberships.value.some((m) => m.groupId === pendingGroup.value?.groupId)
    ? pendingGroup.value
    : null
);

/** Joined from this tab: refresh the list (imported cards keep any
 *  pre-join edits) and tell the app — it suspends the setup wizard and
 *  shows the "Close the Workbook to chat" prompt. */
const handleJoined = () => {
  void loadAll();
  emit('group-joined');
};

const policies = ref<PolicyCard[]>([]);
const loading = ref(false);

// ── Personal AS edition: confirmed rules and the sharing switch (§6.1–6.3)
const { isPersonalAs, has } = useEdition();
const setupChecklist = useSetupChecklist();
const asState = ref<AsState>('setup');
const asStateSaving = ref(false);
const confirmingId = ref<string | null>(null);
const needsConfirm = (card: PolicyCard) => isPersonalAs.value && card.enabled !== false && !card.confirmedAt;

// §7: the folder keeps "MAIA Sharing Policies.pdf" in step with every change
// to the rules or the sharing switch.
const folderPdfs = useFolderPdfs();
const policiesPdfSaved = ref(false);
const savePoliciesPdf = async () => {
  if (!isPersonalAs.value || !props.userId) return;
  const result = await folderPdfs.saveSharingPoliciesPdf(props.userId, { cards: policies.value, asState: asState.value });
  if (result === 'written') policiesPdfSaved.value = true;
};
const unconfirmedCount = computed(() => policies.value.filter(needsConfirm).length);
const sharingTitle = computed(() =>
  asState.value === 'active' ? 'Sharing is on' : asState.value === 'paused' ? 'Sharing is paused' : 'Sharing is off');
const sharingNote = computed(() => {
  if (asState.value === 'active') return "Your confirmed rules answer requests automatically. Anything they don't cover still comes to you.";
  const n = unconfirmedCount.value;
  return n
    ? `Confirm ${n === 1 ? 'the rule' : `the ${n} rules`} marked below, then turn on sharing. Until then, every request comes to you as a question.`
    : 'Every request comes to you as a question until you turn sharing on.';
});

const confirmCard = async (card: PolicyCard) => {
  confirmingId.value = card.id;
  try {
    const res = await fetch(`/api/user-policies/${encodeURIComponent(card.id)}/confirm`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: props.userId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || 'Could not confirm');
    policies.value = policies.value.map((c) => (c.id === card.id ? data.policy : c));
    void setupChecklist.refresh();
    void savePoliciesPdf();
  } catch (e) {
    $q.notify({ type: 'negative', message: e instanceof Error ? e.message : 'Could not confirm the rule' });
  } finally {
    confirmingId.value = null;
  }
};

const setAsState = async (state: 'active' | 'paused') => {
  asStateSaving.value = true;
  try {
    const res = await fetch('/api/as-state', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: props.userId, state })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.message || data.error || 'Could not change sharing');
    asState.value = data.asState;
    void setupChecklist.refresh();
    void savePoliciesPdf();
    $q.notify({ type: 'positive', message: state === 'active' ? 'Sharing is on.' : 'Sharing is paused. Every request will come to you.' });
  } catch (e) {
    $q.notify({ type: 'negative', message: e instanceof Error ? e.message : 'Could not change sharing' });
  } finally {
    asStateSaving.value = false;
  }
};

// Typical requests, run through the same evaluator the server uses — with
// unconfirmed rules included, so the patient sees what confirming them does.
const testRows = computed(() => {
  const base = { party: { type: 'anyone' as const }, payment: 'none' as Payment };
  const tests: Array<{ label: string; req: PolicyRequest }> = [
    { label: "Someone who hasn't verified an email asks for your Patient Summary, for research",
      req: { ...base, purpose: 'research', scope: 'patient-summary', signature: 'unverified' } },
    { label: 'A clinician with a verified email asks for your medications, for treatment',
      req: { ...base, purpose: 'clinical', scope: 'meds-allergies', signature: 'verified-email' } },
    { label: 'A company asks for everything, for marketing',
      req: { ...base, purpose: 'marketing', scope: 'everything', signature: 'unverified' } }
  ];
  const g = memberships.value[0];
  if (g) {
    const member = { party: { type: 'group' as const, groupId: g.groupId }, signature: 'group-member' as Signature, payment: 'none' as Payment };
    tests.push(
      { label: `A member of ${g.groupName} asks for your medications, for treatment`,
        req: { ...member, purpose: 'clinical', scope: 'meds-allergies' } },
      { label: `A member of ${g.groupName} asks for your Patient Summary, for peer support`,
        req: { ...member, purpose: 'peer-support', scope: 'patient-summary' } }
    );
  }
  return tests.map(({ label, req }) => {
    const d = evaluate(policies.value, req);
    const action = d.outcome === 'allow' ? 'Share (privacy-filtered)' : d.outcome === 'deny' ? 'Decline' : 'Ask you';
    const color = d.outcome === 'allow' ? 'green' : d.outcome === 'deny' ? 'negative' : 'orange';
    const because = d.decidedBy
      ? `“${sentenceFor(d.decidedBy)}”${needsConfirm(d.decidedBy) ? ' — once you confirm it' : ''}`
      : 'No rule covers it, so MAIA asks you';
    return { label, action, color, because };
  });
});
const memberships = ref<Array<{ groupId: string; groupName: string; alias: string; mentor: boolean; mentorTag: string; broadcastMessages: boolean }>>([]);

// ── Display-name change (member-signed; no leave-and-rejoin) ────────
const aliasSaving = ref<string | null>(null);
const aliasSaved = ref<Record<string, string>>({});
const saveAlias = async (m: { groupId: string; groupName: string; alias: string }) => {
  const clean = (m.alias || '').trim();
  if (!clean || aliasSaved.value[m.groupId] === clean) { m.alias = aliasSaved.value[m.groupId] || clean; return; }
  aliasSaving.value = m.groupId;
  try {
    const res = await fetch('/api/user-groups/alias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: props.userId, groupId: m.groupId, alias: clean })
    });
    // A platform error page (HTML during a redeploy) must read as a retry
    // hint, not a JSON parser stack trace.
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `The server didn't respond properly (HTTP ${res.status}) — try again in a moment.`);
    m.alias = data.alias;
    aliasSaved.value[m.groupId] = data.alias;
    $q.notify({ type: 'positive', message: `You're now "${data.alias}" in ${m.groupName}.` });
  } catch (err) {
    m.alias = aliasSaved.value[m.groupId] || m.alias;
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to change display name' });
  } finally {
    aliasSaving.value = null;
  }
};

// ── "Everyone in the group messages" switch (default ON) ────────────
const prefSaving = ref<string | null>(null);
const saveMessagePrefs = async (m: { groupId: string; groupName: string; broadcastMessages: boolean }, everyone: boolean) => {
  prefSaving.value = m.groupId;
  try {
    const res = await fetch('/api/user-groups/message-prefs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: props.userId, groupId: m.groupId, everyone })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `The server didn't respond properly (HTTP ${res.status}) — try again in a moment.`);
    m.broadcastMessages = data.everyone;
    $q.notify({
      type: 'positive',
      message: data.everyone
        ? `Everyone messages from ${m.groupName} are on.`
        : `Everyone messages from ${m.groupName} are muted — they won't be delivered to you.`
    });
  } catch (err) {
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to update message preferences' });
  } finally {
    prefSaving.value = null;
  }
};

// ── Mentor self-opt-in (listed publicly; accepts peer messages) ─────
const mentorSaving = ref<string | null>(null);
const mentorSaved = ref<Record<string, string>>({}); // groupId → last saved "<mentor>|<tag>"
const saveMentor = async (m: { groupId: string; groupName: string; mentor: boolean; mentorTag: string }, mentor: boolean, tag: string) => {
  const key = `${mentor}|${(tag || '').trim()}`;
  if (mentorSaved.value[m.groupId] === key) { m.mentor = mentor; return; }
  mentorSaving.value = m.groupId;
  try {
    const res = await fetch('/api/user-groups/mentor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: props.userId, groupId: m.groupId, mentor, tag })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `The server didn't respond properly (HTTP ${res.status}) — try again in a moment.`);
    m.mentor = data.mentor;
    m.mentorTag = data.tag;
    mentorSaved.value[m.groupId] = `${data.mentor}|${data.tag}`;
    $q.notify({
      type: 'positive',
      message: data.mentor
        ? `You're listed as a mentor in ${m.groupName}.`
        : `You're no longer listed as a mentor in ${m.groupName}.`
    });
  } catch (err) {
    m.mentor = !mentor; // revert the toggle
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to update mentor listing' });
  } finally {
    mentorSaving.value = null;
  }
};

// ── Sections: group-suggested first (badged), then the user's own ──
const sections = computed(() => {
  const groups = new Map<string, PolicyCard[]>();
  const own: PolicyCard[] = [];
  for (const c of policies.value) {
    if (c.provenance?.startsWith('group:')) {
      const k = c.provenance;
      groups.set(k, [...(groups.get(k) || []), c]);
    } else own.push(c);
  }
  const out: Array<{ key: string; label: string; cards: PolicyCard[] }> = [];
  for (const [k, cards] of groups) {
    const gid = k.slice(6);
    const name = memberships.value.find((m) => m.groupId === gid)?.groupName
      || cards.find((c) => c.elements?.party?.groupName)?.elements.party.groupName
      || gid;
    out.push({ key: k, label: `Suggested by ${name} — yours to keep, change, or turn off`, cards });
  }
  out.push({ key: 'user', label: 'Your policies', cards: own });
  return out;
});

// ── Simulator ───────────────────────────────────────────────────────
// Try-it uses the SAME table design as the Welcome page's request builder and
// the New Policy editor (one cell per column). The requesting party is derived
// from Signature Strength: group-member / verified-by-me test as a member of
// the user's (first) group; everything else tests as a stranger.
const simSel = reactive<{ scope: Scope; purpose: Purpose; signature: Signature; payment: Payment }>({
  scope: 'patient-summary', purpose: 'clinical', signature: 'unverified', payment: 'none'
});
const pickSim = (key: string, value: string) => {
  // The action column is disabled in simulate context — the outcome comes
  // out of the evaluation, never a pick.
  if (key in simSel) (simSel as Record<string, string>)[key] = value;
};
const toRequest = (partyKind: string, purpose: Purpose, scope: Scope, signature: Signature, payment: Payment): PolicyRequest => ({
  party: partyKind.startsWith('group:') ? { type: 'group', groupId: partyKind.slice(6) } : { type: 'anyone' },
  ...(scope === 'document' ? { action: 'add' as const } : {}),
  purpose, scope, signature, payment
});
const simPartyKind = computed(() =>
  (simSel.signature === 'group-member' || simSel.signature === 'verified-by-me') && memberships.value.length
    ? `group:${memberships.value[0].groupId}`
    : 'anyone');
const simResult = computed(() =>
  evaluate(policies.value, toRequest(simPartyKind.value, simSel.purpose, simSel.scope, simSel.signature, simSel.payment))
);

// ── ALLOW → preview of what would actually leave this MAIA ──────────
// patient-summary (and broader scopes) → the privacy-filtered Patient
// Summary (the default sharing artifact, Phase 4); meds-allergies → the
// verified Current Medications run through the same privacy filter;
// notification-only → no record data at all.
const sharePreviewText = ref('');
const sharePreviewNote = ref('');
const sharePreviewLoading = ref(false);
// Rendered exactly like the Patient Summary tab: markdown → HTML with
// [File N p.X] citations as clickable page-links.
const sharePreviewHtml = ref('');
const previewFiles = ref<Array<{ fileName: string; bucketKey: string }>>([]);
const previewMapping = ref<Array<{ original: string; pseudonym: string }>>([]);
let previewFilesLoaded = false;
const ensurePreviewFiles = async () => {
  if (previewFilesLoaded) return;
  previewFilesLoaded = true;
  try {
    const r = await fetch(`/api/user-files?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
    if (r.ok) {
      const j = await r.json();
      previewFiles.value = (Array.isArray(j.files) ? j.files : [])
        .map((f: any) => ({ fileName: f.fileName, bucketKey: f.bucketKey }))
        .filter((f: any) => f.fileName && f.bucketKey);
    }
  } catch { /* citations render as plain text */ }
  try {
    const m = await fetch('/api/privacy-filter-mapping', { credentials: 'include' });
    if (m.ok) {
      const mj = await m.json();
      previewMapping.value = (Array.isArray(mj.mapping) ? mj.mapping : [])
        .filter((e: any) => e && e.original && e.pseudonym)
        .map((e: any) => ({ original: e.original, pseudonym: e.pseudonym }));
    }
  } catch { /* legend shows real names — matches an unconfigured filter */ }
};
// This preview shows WHAT WOULD LEAVE — so the File legend and citation
// tooltips (composed client-side from real file names) get the same
// pseudonym masking the shared text itself already carries.
const renderPreview = (text: string) =>
  previewMarkdown.render(processFileNCitations(
    String(text || ''),
    previewFiles.value as any,
    previewMapping.value.length ? (s: string) => applyPseudonymsClient(previewMapping.value, s) : undefined
  ));
const onPreviewCitationClick = (event: Event) => {
  const link = (event.target as HTMLElement).closest('.page-link') as HTMLElement | null;
  if (!link) return;
  event.preventDefault();
  const bucketKey = link.getAttribute('data-bucket-key');
  const fileName = link.getAttribute('data-filename');
  const pageStr = link.getAttribute('data-page');
  if (!bucketKey || !fileName) return;
  emit('view-citation', { bucketKey, fileName, page: pageStr ? parseInt(pageStr, 10) : undefined });
};
const loadSharePreview = async () => {
  if (simResult.value.outcome !== 'allow') return;
  sharePreviewLoading.value = true;
  sharePreviewText.value = '';
  sharePreviewHtml.value = '';
  sharePreviewNote.value = '';
  await ensurePreviewFiles();
  try {
    const scope = simSel.scope;
    if (scope === 'notification-only') {
      sharePreviewText.value = 'No record data is shared — the requester’s message is delivered to you, and you decide whether to reply.';
      return;
    }
    if (scope === 'document') {
      sharePreviewText.value = 'Nothing leaves your MAIA. The document is accepted and saved in your MAIA folder, in Received, the next time you open MAIA.';
      return;
    }
    if (scope === 'meds-allergies') {
      const r = await fetch(`/api/user-status?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
      const meds = r.ok ? String((await r.json()).currentMedications || '').trim() : '';
      if (!meds) {
        sharePreviewNote.value = 'No verified Current Medications yet — there is nothing to share for this scope.';
        return;
      }
      try {
        const f = await fetch('/api/user-groups/filter-text', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          body: JSON.stringify({ userId: props.userId, text: meds })
        });
        const fj = await f.json().catch(() => ({} as any));
        sharePreviewHtml.value = renderPreview((f.ok && fj.success) ? fj.filtered : meds);
      } catch { sharePreviewHtml.value = renderPreview(meds); }
      return;
    }
    // patient-summary / not-sensitive / everything / ah-category
    const r = await fetch(`/api/patient-summary?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
    const j = r.ok ? await r.json() : ({} as any);
    const pf = j.privacyFiltered;
    if (pf && pf.text) {
      if (scope !== 'patient-summary') {
        sharePreviewNote.value = 'Preview shows the privacy-filtered Patient Summary — the default sharing artifact. Broader scopes additionally grant records access per the card.';
      } else if (!pf.mappingCount) {
        sharePreviewNote.value = 'No privacy-filter names are configured, so this is identical to your Patient Summary.';
      }
      sharePreviewHtml.value = renderPreview(pf.text);
    } else {
      sharePreviewNote.value = 'No privacy-filtered summary yet — it is created automatically when you verify your Patient Summary (Workbook → Patient Summary).';
    }
  } finally {
    sharePreviewLoading.value = false;
  }
};
watch([() => simResult.value.outcome, () => simSel.scope], () => { void loadSharePreview(); });

// ── Editor ──────────────────────────────────────────────────────────
const showEditor = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);

const openEditor = (card: PolicyCard | null) => {
  editingId.value = card ? card.id : null;
  editingCard.value = card;       // prefill the builder matrix (null = fresh)
  editorKey.value += 1;           // remount the builder with clean state
  showEditor.value = true;
};

// ── CRUD ────────────────────────────────────────────────────────────
// ── Request log (accountability view) ────────────────────────────────
interface LoggedRequest {
  id: string;
  groupName: string;
  fromAlias: string | null;
  fromOutsider: boolean;
  requester: { name?: string; email?: string; organization?: string | null } | null;
  purpose: string;
  resource: string;
  // A request that names record categories: what it asked for, in words.
  what?: string;
  action?: string;
  status: string;
  autonomous: boolean;
  decidedBySentence: string | null;
  decidedAt: string | null;
  receivedAt: string;
}
const requestLog = ref<LoggedRequest[]>([]);
const requestLogLimit = 20;
const showAllRequests = ref(false);
const visibleRequestLog = computed(() =>
  showAllRequests.value ? requestLog.value : requestLog.value.slice(0, requestLogLimit));
const reqOutcome = (r: LoggedRequest): { label: string; color: string } => {
  if (r.status === 'accepted') return r.autonomous ? { label: 'auto-accepted', color: 'teal' } : { label: 'accepted by you', color: 'green' };
  if (r.status === 'declined') return r.autonomous ? { label: 'auto-declined', color: 'deep-orange' } : { label: 'declined by you', color: 'deep-orange' };
  if (r.status === 'blocked') return { label: 'blocked', color: 'grey-7' };
  return { label: 'awaiting you', color: 'orange' };
};
const reqWho = (r: LoggedRequest): string => {
  if (r.fromOutsider) {
    const name = r.requester?.name || 'An outside requester';
    const org = r.requester?.organization;
    return `${name}${org ? ` (${org})` : ''} — outside the group`;
  }
  return r.fromAlias || 'A group member';
};
const reqScopeLabel = (resource: string): string => {
  const opt = SCOPE_OPTIONS.find((o) => o.value === resource);
  return opt ? opt.label : (resource === 'inbox' ? 'a message' : resource);
};
const reqWhen = (iso: string): string => {
  try {
    const d = new Date(iso);
    return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  } catch { return iso; }
};
const loadRequestLog = async () => {
  try {
    const res = await fetch(`/api/user-groups/requests?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) requestLog.value = data.requests || [];
  } catch { /* section shows empty state */ }
};

// ── People I vouch for (verified-by-me) ──────────────────────────────
interface VouchEntry {
  vouchId: string; label: string; groupId: string; groupName: string;
  createdAt: string; codeExpiresAt: string; redeemedAt?: string;
  status: 'code-issued' | 'code-expired' | 'redeemed' | 'revoked';
}
const vouches = ref<VouchEntry[]>([]);
const vouchGroup = ref<string | null>(null);
const vouchLabel = ref('');
const vouchMinting = ref(false);
const vouchRevoking = ref<string | null>(null);

const vouchBadge = (v: VouchEntry): { color: string; label: string } =>
  v.status === 'redeemed' ? { color: 'positive', label: 'Active' }
  : v.status === 'revoked' ? { color: 'grey-6', label: 'Revoked' }
  : v.status === 'code-expired' ? { color: 'grey-6', label: 'Code expired' }
  : { color: 'orange-8', label: 'Code issued' };

const loadVouches = async () => {
  try {
    const res = await fetch(`/api/user-groups/vouches?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) vouches.value = data.vouches || [];
  } catch { /* section shows empty state */ }
};

const mintVouchCode = async () => {
  if (!vouchGroup.value || !vouchLabel.value.trim() || vouchMinting.value) return;
  vouchMinting.value = true;
  try {
    const res = await fetch('/api/user-groups/vouch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ userId: props.userId, groupId: vouchGroup.value, label: vouchLabel.value.trim() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
    // The code is shown ONCE — it is never stored in plaintext anywhere.
    $q.dialog({
      title: `Registration code for ${vouchLabel.value.trim()}`,
      message: [
        `<div style="font-size: 28px; letter-spacing: .35em; font-weight: 700; text-align: center; margin: 10px 0;">${data.code}</div>`,
        '<div>Read this code to them <b>after</b> you have recognized them by voice or video.',
        'They enter it on this host’s welcome page under “Did a member personally vouch for you?”,',
        'which creates a passkey on their device.</div>',
        '<div class="q-mt-sm">Single use · expires in 24 hours · shown only this once.</div>'
      ].join(''),
      html: true,
      ok: { label: 'Done', color: 'primary' }
    });
    vouchLabel.value = '';
    await loadVouches();
  } catch (err) {
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to create code' });
  } finally {
    vouchMinting.value = false;
  }
};

const revokeVouch = (v: VouchEntry) => {
  $q.dialog({
    title: 'Revoke this vouch?',
    message: `Requests from “${v.label}” will immediately stop counting as “verified by me”.`,
    ok: { label: 'Revoke', color: 'negative' },
    cancel: { label: 'Keep', flat: true }
  }).onOk(async () => {
    vouchRevoking.value = v.vouchId;
    try {
      const res = await fetch('/api/user-groups/vouch-revoke', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ userId: props.userId, vouchId: v.vouchId })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      await loadVouches();
      $q.notify({ type: 'positive', message: 'Vouch revoked.' });
    } catch (err) {
      $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to revoke' });
    } finally {
      vouchRevoking.value = null;
    }
  });
};

const loadAll = async () => {
  loading.value = true;
  void loadRequestLog();
  if (has('vouch')) void loadVouches();
  try {
    const [pRes, gRes] = await Promise.all([
      fetch(`/api/user-policies?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' }),
      fetch(`/api/user-groups?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' })
    ]);
    const pData = await pRes.json();
    if (pRes.ok && pData.success) {
      policies.value = pData.policies || [];
      if (pData.asState) asState.value = pData.asState;
    }
    const gData = await gRes.json();
    if (gRes.ok && gData.success) {
      memberships.value = (gData.memberships || []).map(
        (m: { groupId: string; groupName: string; alias?: string; mentor?: boolean; mentorTag?: string; broadcastMessages?: boolean }) => ({
          groupId: m.groupId, groupName: m.groupName, alias: m.alias || '', mentor: !!m.mentor, mentorTag: m.mentorTag || '',
          broadcastMessages: m.broadcastMessages !== false
        })
      );
      mentorSaved.value = Object.fromEntries(
        memberships.value.map((m) => [m.groupId, `${m.mentor}|${m.mentorTag.trim()}`])
      );
      aliasSaved.value = Object.fromEntries(
        memberships.value.map((m) => [m.groupId, m.alias])
      );
      if (!vouchGroup.value && memberships.value.length) vouchGroup.value = memberships.value[0].groupId;
    }
  } catch { /* empty panel */ } finally {
    loading.value = false;
  }
};

// Save a card composed by PolicyCardBuilder (its @save payload).
const saveBuiltCard = async (card: PolicyCard) => {
  saving.value = true;
  try {
    const url = editingId.value ? `/api/user-policies/${encodeURIComponent(editingId.value)}` : '/api/user-policies';
    const res = await fetch(url, {
      method: editingId.value ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: props.userId, policy: card })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
    showEditor.value = false;
    await loadAll();
    void savePoliciesPdf();
    $q.notify({ type: 'positive', message: editingId.value ? 'Policy updated.' : 'Policy created.' });
  } catch (err) {
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to save policy' });
  } finally {
    saving.value = false;
  }
};

const toggleCard = async (card: PolicyCard, enabled: boolean) => {
  try {
    const res = await fetch(`/api/user-policies/${encodeURIComponent(card.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: props.userId, policy: { ...card, enabled } })
    });
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
    await loadAll();
    void savePoliciesPdf();
  } catch (err) {
    $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to update policy' });
  }
};

const confirmDelete = (card: PolicyCard) => {
  $q.dialog({
    title: 'Delete this policy?',
    message: `“${sentenceFor(card)}” — requests it covered will come back to you as questions.`,
    ok: { label: 'Delete', color: 'negative' },
    cancel: { label: 'Keep', flat: true }
  }).onOk(async () => {
    try {
      const res = await fetch(`/api/user-policies/${encodeURIComponent(card.id)}?userId=${encodeURIComponent(props.userId)}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      await loadAll();
      void savePoliciesPdf();
      $q.notify({ type: 'positive', message: 'Policy deleted.' });
    } catch (err) {
      $q.notify({ type: 'negative', message: err instanceof Error ? err.message : 'Failed to delete policy' });
    }
  });
};

onMounted(loadAll);
</script>

<style scoped lang="scss">
.policy-card {
  border: 1px solid #e0e0e0;
  border-left-width: 4px;
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;

  &--allow { border-left-color: #4caf50; }
  &--deny { border-left-color: #ef5350; }
  &--ask { border-left-color: #f59e0b; }
}
.reqlog-row {
  border-bottom: 1px solid #eee;
  padding: 8px 2px;
  &:last-of-type { border-bottom: none; }
}
</style>

<style scoped>
.pp-sharing {
  border: 1px solid #e0e0e0;
  border-radius: 10px;
  padding: 10px 12px;
  background: #fafafa;
}
.pp-sharing--active {
  border-color: #c8e6c9;
  background: #f1f8e9;
}
.pp-sharing--paused {
  border-color: #ffe0b2;
  background: #fff8e1;
}
</style>

<style scoped>
/* "What would be shared" — scrolls, roughly half the matrix height */
.pp-share-preview {
  max-height: 300px; overflow-y: auto;
  border: 1px solid #e0e0e0; border-radius: 8px; padding: 10px 12px;
  background: #fafbfc; font-size: 13px; line-height: 1.45;
}
/* Rendered-markdown spacing, matching the Patient Summary tab's look */
.pp-share-md :deep(p) { margin: 0 0 8px; }
.pp-share-md :deep(ul), .pp-share-md :deep(ol) { margin: 0 0 8px; padding-left: 20px; }
.pp-share-md :deep(li) { margin-bottom: 2px; }
.pp-share-md :deep(strong) { font-weight: 600; }
.pp-share-md :deep(h1), .pp-share-md :deep(h2), .pp-share-md :deep(h3) {
  font-size: 14px; font-weight: 700; margin: 10px 0 6px;
}
</style>
