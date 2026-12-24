<template>
  <div class="q-gutter-md">
    <!-- Step 1: Choose action -->
    <div v-if="currentStep === 'choose'">
      <q-btn
        :label="namedUserId ? `Sign in as ${namedUserId}` : 'Sign in with Passkey'"
        color="primary"
        icon="login"
        class="full-width q-mb-xs"
        :no-caps="!!namedUserId"
        :loading="loading"
        @click="discoverSignIn"
      />
      <div class="text-center q-mb-md">
        <q-btn flat dense no-caps size="sm" color="primary" label="Use my MAIA ID instead" @click="startSignInFlow" />
      </div>
      <q-btn
        v-if="!props.signInOnly"
        label="Create New Passkey"
        color="secondary"
        icon="person_add"
        class="full-width"
        @click="startRegistrationFlow"
      />
      <p class="text-caption text-grey-7 q-mt-sm q-mb-none">
        {{ props.signInOnly ? 'Your passkey is on the devices it syncs to (iCloud Keychain, Google Password Manager). On another phone or computer, choose “use a passkey from another device” when prompted.' : 'No Touch ID? You can create or sign in with a passkey on your smartphone when prompted.' }}
      </p>
      <!-- A way out of the (persistent) "Add a Passkey" dialog from here too -->
      <q-btn v-if="!props.signInOnly" flat dense no-caps color="grey-8" label="Cancel" class="q-mt-sm" @click="cancelFlow" />
    </div>

    <!-- Step 2: User ID Input -->
    <div v-if="currentStep === 'userId'">
      <q-input
        ref="userIdInputRef"
        v-model="userId"
        :label="props.idFirst ? 'MAIA ID' : 'User ID'"
        outlined
        :readonly="!!props.prefillUserId"
        :disable="!!props.prefillUserId"
        :rules="[
          (val) => !!val || 'User ID is required',
          (val) => val.length >= 3 || 'User ID must be at least 3 characters',
          (val) => val.length <= 20 || 'User ID must be 20 characters or less',
          (val) => /^[a-z0-9-]+$/.test(val) || 'User ID must contain only lowercase letters, numbers, and hyphens',
          (val) => !val.startsWith('-') && !val.endsWith('-') || 'User ID cannot start or end with a hyphen',
        ]"
        hint="3-20 characters: lowercase letters, numbers, hyphens only"
        @keyup.enter="handleEnterKey"
        class="q-mb-md"
      />
      <q-input
        v-if="adminSecretRequired"
        v-model="adminSecret"
        label="Admin Secret"
        outlined
        type="password"
        :rules="[(val) => !!val || 'Admin secret is required']"
        hint="Required to update the admin passkey"
        class="q-mb-md"
        @keyup.enter="handleEnterKey"
      />
      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          label="Continue"
          color="primary"
          :loading="loading"
          :disable="!userId || userId.length < 3 || (adminSecretRequired && !adminSecret)"
          @click="continueAction"
        />
        <q-btn
          label="Back"
          flat
          @click="resetFlow"
        />
      </div>
      <!-- Escape hatch when the passkey can't be produced (lost device,
           different browser profile): switch to registration. For the
           admin user this reveals the Admin Secret prompt, which is the
           designed recovery path. -->
      <q-btn
        v-if="action === 'signin' && !loading && !props.signInOnly"
        flat
        dense
        color="primary"
        class="q-mt-sm"
        label="Passkey not working? Create or replace it"
        @click="switchToRegister"
      />
    </div>

    <!-- Step 3: Registration/Authentication -->
    <div v-if="currentStep === 'registering' || currentStep === 'authenticating'">
      <div class="text-center q-mb-md">
        <q-spinner color="primary" size="3em" />
        <p class="q-mt-md">
          {{ currentStep === 'registering' ? 'Please complete passkey registration...' : 'Please complete passkey authentication...' }}
        </p>
      </div>
      <q-btn label="Cancel" flat @click="cancelFlow" />
    </div>


    <!-- Error message -->
    <q-banner
      v-if="error"
      dense
      rounded
      class="bg-red-1 text-red-8 q-mt-md"
    >
      {{ error }}
    </q-banner>
  </div>

  <!-- File Import Dialog - Step 1: Choose file -->
  <q-dialog v-model="showFileImportDialog" persistent>
    <q-card style="min-width: 400px; max-width: 500px">
      <q-card-section>
        <div class="text-h6">Import Initial Health Record</div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <p class="text-body2">
          If you have an Apple Health Export PDF file or another initial health record file, import it for your initial knowledge base. You will be able to add other health records files later, at any time.
        </p>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <input
          ref="fileInputRef"
          type="file"
          accept=".pdf,.txt,.md"
          style="display: none"
          @change="handleFileSelected"
        />
        <q-btn
          label="CHOOSE FILE"
          color="primary"
          class="full-width"
          @click="triggerFileInput"
          :loading="uploadingFile"
        />
      </q-card-section>

      <q-card-actions align="right">
        <q-btn flat label="Cancel" @click="handleFileImportCancel" />
      </q-card-actions>
    </q-card>
  </q-dialog>

  <!-- File Import Dialog - Step 2: Confirm without file -->
  <q-dialog v-model="showConfirmWithoutFileDialog" persistent>
    <q-card style="min-width: 400px; max-width: 500px">
      <q-card-section>
        <div class="text-h6">Continue Without File</div>
      </q-card-section>

      <q-card-section class="q-pt-none">
        <p class="text-body2">
          You can request a private AI without including a file. You will be able to add health records using Import (the paper clip) and the Saved Files tab in MyStuff at a later time.
        </p>
      </q-card-section>

      <q-card-actions align="right">
        <q-btn flat label="I WANT TO ADD A FILE" @click="goBackToFileChooser" />
        <q-btn label="SEND SUPPORT REQUEST ANYWAY" color="primary" @click="sendRequestWithoutFile" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { ref, nextTick, watch, onMounted, onBeforeUnmount } from 'vue';
import { startRegistration } from '@simplewebauthn/browser';
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { withPrf, takePrfSecret, rememberPrfSecret } from '../utils/passkeyFolderKey';
import { forgetUserId, rememberedUserId } from '../utils/phoneSetup';

const props = defineProps<{
  prefillUserId?: string | null;
  prefillAction?: 'signin' | 'register' | null;
  /** Only signing in to an existing MAIA (a phone, or Safari: no new MAIA there). */
  signInOnly?: boolean;
  /** Open at the MAIA ID field (the welcome page's "Sign in with your MAIA ID"). */
  idFirst?: boolean;
}>();

const emit = defineEmits(['authenticated', 'cancelled']);

const currentStep = ref('choose');
const userId = ref('');
const loading = ref(false);
const error = ref('');
const action = ref(''); // 'signin' or 'register'
const userIdInputRef = ref<HTMLInputElement | null>(null);
const adminSecret = ref('');
const adminSecretRequired = ref(false);
const showFileImportDialog = ref(false);
const showConfirmWithoutFileDialog = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);
const uploadingFile = ref(false);
const kbName = ref<string | null>(null);

// ── Sign in with a passkey, no MAIA ID: the browser offers the passkeys
// it has for this site, and the chosen one names the account. Its options
// are fetched before the click: Safari opens a passkey prompt only straight
// from a click. Every sign-in also asks the passkey for its PRF secret, which
// carries the folder key to a phone (utils/passkeyFolderKey.ts); it stays in
// this page and is never sent.
// A signed-out browser has no session to keep the challenge in, so the
// server hands back a token for it (X-Maia-Discover-Token).
// On a phone (signInOnly) that signed in before, the button names that MAIA's
// passkey instead, so every password manager answers (Google Password Manager
// on an iPhone does only then; Phone_First_Setup.md §6.1).
const namedUserId = ref<string | null>(props.signInOnly ? rememberedUserId() : null);
let discoverOptions: { options: PublicKeyCredentialRequestOptionsJSON; token: string | null; userId: string | null; at: number } | null = null;
let prefetching: Promise<void> | null = null;
const prefetchDiscover = () => (prefetching ||= fetchDiscover().finally(() => { prefetching = null; }));
const fetchDiscover = async () => {
  try {
    if (namedUserId.value) {
      const n = await fetch('/api/passkey/authenticate', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: namedUserId.value })
      });
      if (n.ok) { discoverOptions = { options: await n.json(), token: null, userId: namedUserId.value, at: Date.now() }; return; }
      if (n.status === 404) { forgetUserId(); namedUserId.value = null; }
    }
    const r = await fetch('/api/passkey/discover', { method: 'POST', credentials: 'include' });
    if (r.ok) discoverOptions = { options: await r.json(), token: r.headers.get('X-Maia-Discover-Token'), userId: null, at: Date.now() };
  } catch { /* fetched again on click */ }
};
// The tap must not wait on the network: Safari opens the passkey sheet only
// straight from a tap. A named MAIA's options stay good (the server keeps its
// challenge until a sign-in uses it), so the tap uses them however old. Options
// for any passkey last 5 minutes on the server, so they are fetched again in
// the background, every minute the page is shown and when the phone comes back
// to it, once they are 3 minutes old.
const FRESH_MS = 3 * 60 * 1000;
const isStale = (o: typeof discoverOptions, ms: number) => !o || (!o.userId && Date.now() - o.at > ms);
const refreshIfOld = () => {
  if (document.visibilityState !== 'visible' || loading.value || currentStep.value !== 'choose' || props.prefillUserId) return;
  if (isStale(discoverOptions, FRESH_MS)) void prefetchDiscover();
};
let freshTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  if (props.idFirst && !props.prefillUserId) void startSignInFlow();
  if (!props.prefillUserId) void prefetchDiscover();
  freshTimer = setInterval(refreshIfOld, 60_000);
  document.addEventListener('visibilitychange', refreshIfOld);
});
onBeforeUnmount(() => { clearInterval(freshTimer); document.removeEventListener('visibilitychange', refreshIfOld); });

const discoverSignIn = async () => {
  error.value = '';
  loading.value = true;
  try {
    // A refresh already on its way: the server keeps only its challenge.
    if (prefetching) await prefetching;
    if (isStale(discoverOptions, 4 * 60 * 1000)) await prefetchDiscover();
    if (!discoverOptions) throw new Error('Could not start passkey sign-in. Check your connection and try again.');
    const { options, token, userId: named } = discoverOptions;
    discoverOptions = null;
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: withPrf(options) });
    } catch (waErr: any) {
      if (waErr?.name === 'NotAllowedError') {
        // Perhaps not this device's MAIA after all: the next tap asks for any passkey.
        if (named) namedUserId.value = null;
        throw new Error('The passkey prompt was closed, or this device has no passkey for MAIA. Try again, or use your MAIA ID.');
      }
      throw waErr;
    }
    const secret = takePrfSecret(assertion as unknown as { clientExtensionResults?: Record<string, unknown> });
    const r = await fetch(named ? '/api/passkey/authenticate-verify' : '/api/passkey/discover-verify', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(named ? { userId: named, response: assertion } : { response: assertion, token })
    });
    const result = await r.json().catch(() => ({}));
    if (!r.ok || !result.success) throw new Error(result.error || 'Sign-in failed');
    rememberPrfSecret(result.user.userId, assertion.id, secret);
    emit('authenticated', result.user);
  } catch (err: any) {
    error.value = err?.message || 'Sign-in failed';
    void prefetchDiscover();
  } finally {
    loading.value = false;
  }
};

const startSignInFlow = async () => {
  action.value = 'signin';
  currentStep.value = 'userId';
  await nextTick();
  userIdInputRef.value?.focus();
};

const startRegistrationFlow = async () => {
  action.value = 'register';
  currentStep.value = 'userId';
  await nextTick();
  userIdInputRef.value?.focus();
};

const resetFlow = () => {
  currentStep.value = 'choose';
  // Keep the prefilled id (e.g. 'admin' on /admin): clearing it while the
  // input stays readonly-by-prefill left "Create New Passkey" with an
  // empty, uneditable field — a dead end with no way to reach the admin
  // secret prompt.
  userId.value = props.prefillUserId || '';
  error.value = '';
  action.value = '';
  loading.value = false;
  adminSecret.value = '';
  adminSecretRequired.value = false;
  showFileImportDialog.value = false;
  showConfirmWithoutFileDialog.value = false;
  kbName.value = null;
};

const cancelFlow = () => {
  resetFlow();
  emit('cancelled');
};

const applyPrefill = async (prefill: string | null | undefined) => {
  if (!prefill) return;
  userId.value = prefill;
  action.value = props.prefillAction === 'register' ? 'register' : 'signin';
  if (props.prefillAction === 'register') {
    // Adding a passkey to the signed-in account: straight to the passkey
    // prompt (its id isn't editable, so a screen showing it only confused).
    // The ID screen appears only when something needs it: the admin secret,
    // or an error to show.
    currentStep.value = 'registering';
    // The immediate watch below runs during setup, before continueAction is
    // defined: wait a tick (calling it at once threw and left the spinner up).
    await nextTick();
    try {
      await continueAction();
    } catch (err: any) {
      error.value = err?.message || 'Could not add a passkey';
    }
    if (adminSecretRequired.value || error.value) currentStep.value = 'userId';
    return;
  }
  currentStep.value = 'userId';
  await nextTick();
  userIdInputRef.value?.focus();
  if (props.prefillAction === 'signin') {
    continueAction();
  }
};

watch(
  () => props.prefillUserId,
  (prefill) => {
    if (prefill) {
      applyPrefill(prefill);
    }
  },
  { immediate: true }
);

watch(userId, (next, prev) => {
  if (next && prev && next !== prev) {
    adminSecret.value = '';
    adminSecretRequired.value = false;
  }
});

const handleEnterKey = () => {
  if (userId.value && userId.value.length >= 3 && !loading.value) {
    continueAction();
  }
};

/** Sign-in step → registration for the SAME user id. For the admin user,
 *  continueAction's check-user reveals the Admin Secret field (the
 *  designed passkey-recovery gate); for a normal user with a passkey it
 *  explains that signing in is the only path. */
const switchToRegister = async () => {
  action.value = 'register';
  error.value = '';
  await continueAction();
};

const continueAction = async () => {
  loading.value = true;
  error.value = '';

  try {
    if (action.value === 'register') {
      // Check if userId is available before proceeding
      const checkResponse = await fetch(`/api/passkey/check-user?userId=${userId.value}`, {
        credentials: 'include'
      });
      
      if (!checkResponse.ok) {
        const errorData = await checkResponse.json();
        throw new Error(errorData.error || 'Failed to check user ID');
      }

      const checkData = await checkResponse.json();
      
      if (checkData.exists && checkData.hasPasskey && !checkData.isAdminUser) {
        throw new Error('This user ID already has a passkey. Please sign in instead.');
      }
      if (checkData.isAdminUser) {
        adminSecretRequired.value = true;
        // If admin secret not entered yet, stay on step so user can fill it and click Continue again
        if (!adminSecret.value?.trim()) {
          loading.value = false;
          return;
        }
      }

      await handleRegistration();
    } else {
      await handleSignIn();
    }
  } catch (err: any) {
    error.value = err.message || 'An error occurred';
  } finally {
    loading.value = false;
  }
};

const handleRegistration = async () => {
  currentStep.value = 'registering';
  try {
    // Step 1: Get registration options
    const optionsResponse = await fetch('/api/passkey/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value,
        displayName: userId.value,
        email: null,
        adminSecret: adminSecretRequired.value ? adminSecret.value : undefined
      })
    });

    if (!optionsResponse.ok) {
      const errorData = await optionsResponse.json().catch(() => ({}));
      if (errorData.errorCode === 'ADMIN_SECRET_REQUIRED' || errorData.errorCode === 'ADMIN_SECRET_INVALID') {
        adminSecretRequired.value = true;
        currentStep.value = 'userId';
        throw new Error(errorData.error || 'Admin secret required to continue');
      }
      throw new Error(errorData.error || 'Failed to start registration');
    }

    const options = await optionsResponse.json();

    // Step 2: Create passkey
    // Hint: prefer OS keychain (iCloud Keychain / Windows Hello) over browser password manager
    if (options && typeof options === 'object') {
      options.hints = ['client-device'];
    }
    const credential = await startRegistration({ optionsJSON: options });

    // Step 3: Verify registration
    const verifyResponse = await fetch('/api/passkey/register-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value,
        response: credential,
        adminSecret: adminSecretRequired.value ? adminSecret.value : undefined
      })
    });

    if (!verifyResponse.ok) {
      const errorData = await verifyResponse.json().catch(() => ({}));
      if (errorData.errorCode === 'ADMIN_SECRET_REQUIRED' || errorData.errorCode === 'ADMIN_SECRET_INVALID') {
        adminSecretRequired.value = true;
        currentStep.value = 'userId';
        throw new Error(errorData.error || 'Admin secret required to continue');
      }
      throw new Error(errorData.error || 'Registration verification failed');
    }

    const result = await verifyResponse.json();

    if (result.success) {
      // If showFileImport flag is set, show file import dialog instead of immediately authenticating
      if (result.showFileImport && result.kbName) {
        kbName.value = result.kbName;
        showFileImportDialog.value = true;
        // Don't emit authenticated yet - wait for file upload or user to proceed
      } else {
        emit('authenticated', result.user);
      }
    } else {
      throw new Error(result.error || 'Registration verification failed');
    }
  } catch (err: any) {
    currentStep.value = 'userId';
    throw err;
  }
};

const triggerFileInput = () => {
  fileInputRef.value?.click();
};

const handleFileSelected = async (event: Event) => {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  uploadingFile.value = true;
  try {
    
    const formData = new FormData();
    formData.append('file', file);
    formData.append('subfolder', kbName.value || ''); // Upload to KB subfolder
    formData.append('isInitialImport', 'true'); // Flag for initial import

    const uploadResponse = await fetch('/api/files/upload', {
      method: 'POST',
      credentials: 'include',
      body: formData
    });

    if (!uploadResponse.ok) {
      const errorData = await uploadResponse.json();
      throw new Error(errorData.error || 'Failed to upload file');
    }

    const uploadResult = await uploadResponse.json();

    // Notify backend that initial file upload is complete
    const completeResponse = await fetch('/api/passkey/registration-complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value,
        initialFile: {
          fileName: uploadResult.fileInfo.fileName,
          bucketKey: uploadResult.fileInfo.bucketKey,
          fileSize: uploadResult.fileInfo.size,
          uploadedAt: new Date().toISOString()
        }
      })
    });

    if (!completeResponse.ok) {
      throw new Error('Failed to complete registration');
    }

    const completeResult = await completeResponse.json();

    showFileImportDialog.value = false;
    emit('authenticated', completeResult.user);
  } catch (err: any) {
    error.value = err.message || 'Failed to upload file';
  } finally {
    uploadingFile.value = false;
    // Reset file input
    if (fileInputRef.value) {
      fileInputRef.value.value = '';
    }
  }
};

const handleFileImportCancel = () => {
  showFileImportDialog.value = false;
  showConfirmWithoutFileDialog.value = true;
};

const goBackToFileChooser = () => {
  showConfirmWithoutFileDialog.value = false;
  showFileImportDialog.value = true;
};

const sendRequestWithoutFile = async () => {
  loading.value = true;
  try {
    
    const response = await fetch('/api/passkey/registration-complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value,
        initialFile: null // No file uploaded
      })
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || 'Failed to complete registration');
    }

    const result = await response.json();

    showConfirmWithoutFileDialog.value = false;
    emit('authenticated', result.user);
  } catch (err: any) {
    error.value = err.message || 'Failed to complete registration';
  } finally {
    loading.value = false;
  }
};

const handleSignIn = async () => {
  currentStep.value = 'authenticating';
  try {
    // Step 1: Get authentication options
    const optionsResponse = await fetch('/api/passkey/authenticate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value
      })
    });

    if (!optionsResponse.ok) {
      const errorData = await optionsResponse.json();
      // If user not found (e.g., CouchDB wiped), switch to registration mode
      if (optionsResponse.status === 404) {
        action.value = 'register';
        currentStep.value = 'userId';
        error.value = 'No passkey found for this user. Please register a new passkey.';
        return;
      }
      throw new Error(errorData.error || 'Failed to start authentication');
    }

    const options = await optionsResponse.json();

    // Step 2: Authenticate with passkey
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: withPrf(options) });
    } catch (waErr: any) {
      // NotAllowedError = the browser found no credential matching the
      // server's allowCredentials (or the prompt was dismissed). The most
      // common real cause here: a passkey created on ANOTHER host of the
      // same domain replaced this one in the authenticator (one resident
      // credential per rpID+user handle — fixed for new registrations by
      // host-qualified handles, but pre-fix credentials can still be in
      // this state). Steer the user to the recovery path instead of
      // showing a raw DOMException.
      if (waErr?.name === 'NotAllowedError') {
        // Neutral wording: the same DOMException covers a deliberate
        // cancel and a genuinely missing credential, and the visible
        // "Create or replace" recovery button only works for the admin
        // account — so explain the likely cause without steering
        // non-admin users into that dead end.
        throw new Error(
          'No matching passkey was found on this device (or the prompt was dismissed). ' +
          'Try again — if it keeps failing, a passkey created on another MAIA host may have replaced this one.'
        );
      }
      throw waErr;
    }

    // The passkey's PRF secret stays in this page (folder key on a phone).
    const prfSecret = takePrfSecret(assertion as unknown as { clientExtensionResults?: Record<string, unknown> });

    // Step 3: Verify authentication
    const verifyResponse = await fetch('/api/passkey/authenticate-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        userId: userId.value,
        response: assertion
      })
    });

    if (!verifyResponse.ok) {
      const errorData = await verifyResponse.json().catch(() => ({}));
      throw new Error(errorData.error || 'Authentication verification failed');
    }

    const result = await verifyResponse.json();

    if (result.success) {
      rememberPrfSecret(result.user.userId, assertion.id, prfSecret);
      emit('authenticated', result.user);
    } else {
      throw new Error(result.error || 'Authentication verification failed');
    }
  } catch (err: any) {
    currentStep.value = 'userId';
    throw err;
  }
};
</script>

