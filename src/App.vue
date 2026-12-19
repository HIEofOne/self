<template>
  <q-layout view="hHh lpR fFf">
    <!-- Redeploy detector: this tab is running an older build than the
         server. One click reloads; "Later" snoozes THAT version for every
         tab of this origin (localStorage). ONE fixed banner at layout
         level — it spans the welcome, chat, and admin views, so it never
         renders twice; a mid-deploy stale reload gets one silent retry
         before the banner may return (see checkAppVersion). -->
    <q-banner
      v-if="updateAvailable"
      dense
      class="bg-amber-2 text-grey-9"
      style="position: fixed; top: 0; left: 0; right: 0; z-index: 9999"
    >
      A new version of MAIA is available (v{{ serverVersion }} — you're on v{{ appVersion }}).
      <template #action>
        <q-btn flat dense color="primary" label="Reload now" @click="reloadForUpdate" />
        <q-btn flat dense color="grey-8" label="Later" @click="snoozeUpdate" />
      </template>
    </q-banner>
    <q-page-container class="full-width">
      <q-page>
        <!-- Personal AS edition: hard Chrome gate (group_requests.md §5 row 0).
             A patient's MAIA keeps their records in a folder, which needs
             Chrome (or another Chromium browser) on a computer. Checked by
             capability, not user agent. No "continue anyway". -->
        <!-- Not authenticated - show auth dialog -->
        <div v-if="!authenticated" class="flex flex-center" style="height: 100vh">
          <template v-if="deepLinkShareId">
            <q-card style="min-width: 420px; max-width: 520px">
              <q-card-section>
                <div class="text-h6 text-center q-mb-md">Join a Shared MAIA Chat</div>
                <div class="text-body2 text-center q-mb-lg">
                  Enter your name and email to view the shared conversation. We’ll remember you for the next month on this device.
                </div>

                <div v-if="deepLinkLoading" class="text-center q-pa-md">
                  <q-spinner size="2em" />
                  <div class="q-mt-sm">Preparing your invitation...</div>
                </div>

                <div v-else>
                  <div v-if="deepLinkError" class="text-negative text-center q-mb-md">
                    {{ deepLinkError }}
                  </div>

                  <DeepLinkAccess
                    v-if="showDeepLinkAccess && deepLinkShareId"
                    :share-id="deepLinkShareId"
                    @authenticated="handleDeepLinkAuthenticated"
                  />

                  <div v-else class="text-center text-caption text-grey">
                    Awaiting invitation details...
                  </div>
                </div>
              </q-card-section>
            </q-card>
          </template>
          <!-- The new setup (Phone_First_Setup.md, phase A), at /start: one email
               field, one button. The landing page's Get Started opens it. -->
          <PhoneWelcome v-else-if="phoneWelcome" :folder-setup-here="isChromeCapable" @authenticated="onStartSignedIn" />

          <template v-else>
            <q-card style="width: 95vw; max-width: 95vw; height: 95vh; max-height: 95vh; display: flex; flex-direction: column; overflow: hidden;">
              <!-- The welcome content scrolls in THIS nested container (not the
                   document), so arrow keys / space / PageUp-Down / Home-End only
                   scroll it when it's focused. tabindex + autofocus (below) make
                   keyboard scrolling work; role/aria-label name the region. -->
              <q-card-section
                ref="welcomeScrollRef"
                class="welcome-scroll"
                tabindex="0"
                role="region"
                aria-label="Welcome to MAIA"
                style="flex: 1; overflow-y: auto; display: flex; flex-direction: column;"
              >
                <!-- A group-only host (MAIA_HOST_ROLE=group-only): its groups, no sign-up.
                     Its only sign-in is the group admin's, at /admin. -->
                <GroupHostWelcome v-if="isGroupOnlyHost && !showAuth" :member-hosts="[...editionState.memberHosts]" :version="appVersion" />
                <div v-else-if="isGroupOnlyHost" class="text-h6 text-center q-mb-md">Group admin sign-in</div>
                <template v-else>
                <template v-if="isPersonalAs">
                  <div class="text-h6 text-center q-mb-xs">{{ hostGroup?.name || 'MAIA' }}</div>
                  <!-- Decision D5 (Phone_First_Setup.md §8): this page stays the landing,
                       on computers and phones; Get Started opens the new setup (/start). -->
                  <div v-if="showGetStarted" class="text-center q-my-md">
                    <q-btn unelevated no-caps color="dark" size="lg" class="welcome-get-started" label="Get Started" @click="openStart" />
                  </div>
                  <p class="welcome-lede">
                    MAIA serves <strong>patient communities</strong> creating private peer support networks powered by personalized, confidential AI; <strong>specialty clinics</strong> offering trusted support circles alongside clinician-recommended AI tools; and <strong>primary care practices</strong> that collaborate with patients who manage their most sensitive records with a personal AI assistant.
                  </p>
                  <p class="welcome-lede">
                    Anyone, anywhere in the world can start a patient group, as defined by its suggested records access policies. The open source MAIA software is free and groups don’t have to host patient records, use AI, or see patient data. Any group can sell Credits to fund records hosting and personal AI. A patient needs one MAIA host but can be a member of many groups.
                  </p>
                  <p class="welcome-lede">
                    MAIA is published in The New England Journal of Medicine AI Journal as <strong>The Medical AI Assistant as Publication, Not Device: Why Peer-Reviewed, Open-Source AI Belongs in the Standard of Care</strong>; June 2026 <a href="https://ai.nejm.org/stoken/default+domain/MJAMGE2HGAZPX58JA8VB/full?redirectUri=doi/full/10.1056/AIp2600289" target="_blank" rel="noopener">Free access</a>.
                  </p>
                </template>
                <div v-else-if="editionReady" class="text-h6 text-center q-mb-sm">
                  Welcome to MAIA
                </div>

                <!-- Pending group invitation banner (Groups & AS feature).
                     Shown pre-auth so an invitee landing from the email
                     knows exactly what to do next. Plain flex div with
                     min-width:0 so long content wraps instead of
                     overflowing the box. -->
                <div
                  v-if="pendingGroupInvite && !inviteLandingActive"
                  class="q-mb-md"
                  style="display: flex; gap: 12px; align-items: flex-start; padding: 12px 16px; border-radius: 8px; background: #e3f2fd;"
                >
                  <q-icon name="mail" color="primary" size="24px" style="flex: 0 0 auto; margin-top: 2px;" />
                  <div style="flex: 1 1 auto; min-width: 0; word-break: break-word;">
                    <div class="text-body2">
                      You've been invited to join the patient group
                      <strong>{{ pendingInviteGroupName || pendingGroupInvite.groupId }}</strong>.
                    </div>
                    <div v-if="isChromeCapable" class="text-body2 q-mt-xs">
                      <strong>Sign in below</strong> (or create your MAIA) to accept.
                      After signing in, open <strong>Workbook → Groups</strong> to join.
                    </div>
                    <div v-if="isChromeCapable" class="text-caption text-grey-8 q-mt-xs">
                      Already have a MAIA somewhere else? You don't need a new
                      one — in your own MAIA, open <strong>Workbook → Groups</strong>,
                      click the <q-icon name="add_link" size="14px" /> link button,
                      and paste this page's address there.
                    </div>
                    <template v-else>
                      <div class="text-body2 text-orange-9 q-mt-xs">
                        MAIA needs <strong>Google Chrome</strong> to store your records.
                        Copy this invite link and open it in Chrome to continue:
                      </div>
                      <div class="row items-center q-mt-xs q-gutter-sm">
                        <div class="text-caption" style="flex: 1 1 auto; min-width: 0; word-break: break-all;">{{ pendingInviteLink() }}</div>
                        <q-btn flat dense size="sm" icon="content_copy" label="Copy" style="flex: 0 0 auto;" @click="copyPendingInviteLink" />
                      </div>
                    </template>
                  </div>
                </div>

                <!-- Dead invite token: persistent explanation (never a
                     silent sub-second flash). Dismissible. -->
                <div
                  v-if="invalidInviteMessage"
                  class="q-mb-md"
                  style="display: flex; gap: 12px; align-items: flex-start; padding: 12px 16px; border-radius: 8px; background: #ffebee;"
                >
                  <q-icon name="link_off" color="negative" size="24px" style="flex: 0 0 auto; margin-top: 2px;" />
                  <div class="text-body2" style="flex: 1 1 auto; min-width: 0; word-break: break-word;">
                    {{ invalidInviteMessage }}
                  </div>
                  <q-btn flat dense color="negative" label="Dismiss" style="flex: 0 0 auto;" @click="invalidInviteMessage = ''" />
                </div>

                <!-- The tour video, for a new patient and for one who already has a MAIA -->
                <div class="welcome-tour q-mb-md">
                  <p class="q-ma-none q-mb-sm text-body2" style="color: #1a1a1a">
                    How to get your health records and then set up MAIA, with a brief tour of key features.
                  </p>
                  <button
                    type="button" class="welcome-tour__thumb"
                    aria-label="Play the MAIA Quick Start video (6½ minutes, no sound)"
                    @click="showTourVideo = true"
                  >
                    <span class="welcome-tour__play"><q-icon name="play_arrow" size="20px" /></span>
                    <img src="/welcome-video-poster.jpg" alt="MAIA Quick Start" width="240" height="52" />
                  </button>
                  <div class="text-caption text-grey-7">6½ minutes, no sound</div>
                </div>

                <!-- Account status cards derived from IndexedDB + .webloc -->
                <!-- MAIAs found in this browser's folders (not on a phone or in Safari: no folder) -->
                <div v-if="discoveredUsers.length > 0 && !companionWelcome" class="q-mb-md">
                  <div
                    v-for="du in discoveredUsers"
                    :key="du.userId"
                    class="q-mb-xs q-pa-sm rounded-borders"
                    :style="{
                      border: '1px solid ' + (welcomeUserCloudStatus[du.userId] === 'ready' ? '#c8e6c9' : welcomeUserCloudStatus[du.userId] === 'loading' ? '#e0e0e0' : '#ffe0b2'),
                      background: welcomeUserCloudStatus[du.userId] === 'ready' ? '#f1f8e9' : welcomeUserCloudStatus[du.userId] === 'loading' ? '#fafafa' : '#fff8e1'
                    }"
                  >
                    <!-- Deletion in progress (async): shown until the background delete resolves -->
                    <div v-if="deletingUsers[du.userId]" class="row items-center no-wrap">
                      <q-spinner color="negative" size="sm" class="q-mr-sm" />
                      <div class="col text-body2">
                        <strong>{{ du.displayName }}</strong>
                        <span v-if="du.displayName.toLowerCase() !== du.userId.toLowerCase()" class="text-grey-7"> ({{ du.userId }})</span>
                        <div class="text-caption text-negative">
                          Deletion in progress… ({{ deletingElapsedText(du.userId) }})
                        </div>
                      </div>
                    </div>
                    <div v-else class="row items-center no-wrap">
                      <q-icon
                        :name="welcomeUserCloudStatus[du.userId] === 'ready' ? 'check_circle' : welcomeUserCloudStatus[du.userId] === 'loading' ? 'hourglass_empty' : 'warning'"
                        :color="welcomeUserCloudStatus[du.userId] === 'ready' ? 'green' : welcomeUserCloudStatus[du.userId] === 'loading' ? 'grey' : 'orange'"
                        size="sm"
                        class="q-mr-sm"
                      />
                      <div class="col text-body2">
                        <strong>{{ du.displayName }}</strong>
                        <span v-if="du.displayName.toLowerCase() !== du.userId.toLowerCase()" class="text-grey-7"> ({{ du.userId }})</span>
                        <span v-if="du.folderName" class="text-grey-6"> &mdash; {{ du.folderName }}</span>
                        <div v-if="welcomeUserCloudStatus[du.userId] === 'ready' && welcomeUserActivity[du.userId]?.total" class="text-caption text-orange-10 row items-center no-wrap">
                          <q-badge rounded color="orange-8" :label="welcomeUserActivity[du.userId].total" class="q-mr-xs" />
                          <span>New: {{ welcomeUserActivity[du.userId].text }}</span>
                        </div>
                        <div v-else-if="welcomeUserCloudStatus[du.userId] === 'ready'" class="text-caption text-green-8">
                          Cloud account ready
                        </div>
                        <div v-else-if="welcomeUserCloudStatus[du.userId] === 'loading'" class="text-caption text-grey-6">
                          Checking account...
                        </div>
                        <div v-else class="text-caption text-orange-9">
                          Cloud account needs restoring
                        </div>
                      </div>
                      <div class="row no-wrap q-gutter-xs">
                        <q-btn
                          v-if="welcomeUserCloudStatus[du.userId] === 'ready'"
                          :flat="!isPersonalAs" :unelevated="isPersonalAs" dense
                          :size="isPersonalAs ? 'md' : 'xs'" color="green-8"
                          :label="isPersonalAs ? 'CONTINUE' : 'GET STARTED'"
                          @click="handleGetStartedForUser(du)"
                        >
                          <q-tooltip>Sign in and continue where you left off</q-tooltip>
                        </q-btn>
                        <q-btn
                          v-else-if="welcomeUserCloudStatus[du.userId] === 'restore'"
                          flat dense size="xs" color="orange-9" label="RESTORE"
                          @click="handleUserCardRestore(du)"
                        >
                          <q-tooltip>Restore cloud account from local backup</q-tooltip>
                        </q-btn>
                        <q-btn
                          flat dense round size="xs" icon="close" color="grey-5"
                          @click="handleDeleteUser(du.userId)"
                        >
                          <q-tooltip>Delete account completely</q-tooltip>
                        </q-btn>
                      </div>
                    </div>
                  </div>
                  <div class="text-center q-mt-xs">
                    <q-btn flat dense size="sm" color="grey-6" icon="person_add" :label="isPersonalAs ? 'Start another MAIA on this computer' : 'Add family member'" @click="handleAddFamilyMember" />
                    <!-- A MAIA set up elsewhere (a phone) isn't among the cards -->
                    <q-btn v-if="isPersonalAs" flat dense size="sm" color="grey-6" icon="key" label="Sign in to another MAIA" class="q-ml-sm" @click="handlePasskeySignInLink" />
                  </div>
                </div>
                <!-- No discovered users: passkey link (a phone or Safari has its own card below) -->
                <div v-else-if="!companionWelcome" class="text-center q-mb-md">
                  <p class="q-ma-none text-body2" style="color: #1a1a1a">
                    {{ isPersonalAs ? 'Already have a MAIA?' : 'Start a new account or' }}
                    <a
                      href="#"
                      style="color: #1976d2; text-decoration: underline; cursor: pointer"
                      @click.prevent="handlePasskeySignInLink"
                    >{{ isPersonalAs ? 'Sign in with a passkey' : 'sign-in with a passkey' }}</a>.
                  </p>
                </div>

                <!-- Focused invite landing: one decision, no noise -->
                <div v-if="!showAuth && inviteLandingActive" class="q-mx-auto" style="max-width: 560px;">
                  <div class="text-h5 text-center q-mb-md" style="font-weight: 600;">
                    You are about to join the {{ landingGroupName }} group
                  </div>
                  <div class="text-body2 text-grey-8 q-mb-sm">
                    If you don't already have one, you will be given a MAIA account
                    hosted at <strong>{{ hostName }}</strong>.
                    The MAIA host's privacy policies are
                    <a href="/page.html?doc=Privacy" target="_blank" class="welcome-footer-link">here</a>.
                  </div>
                  <div class="text-body2 text-grey-8 q-mb-xs">The {{ landingGroupName }} group policies are:</div>
                  <div class="q-mb-sm" style="max-height: 240px; overflow-y: auto; border: 1px solid #e0e0e0; border-radius: 10px; padding: 8px 12px;">
                    <div v-if="landingPostingPolicy" class="q-pa-sm q-mb-xs" style="border-left: 3px solid #90caf9; background: #fafafa;">
                      <div class="text-caption" style="white-space: pre-wrap;">{{ landingPostingPolicy }}</div>
                    </div>
                    <div
                      v-for="(c, i) in landingPolicies" :key="i"
                      class="q-pa-sm q-mb-xs"
                      :style="`border-left: 3px solid ${c.outcome === 'deny' ? '#ef5350' : '#4caf50'}; background: #fafafa;`"
                    >
                      <div class="text-caption">{{ c.sentence }}</div>
                    </div>
                    <div v-if="!landingPostingPolicy && !landingPolicies.length" class="text-caption text-grey-6">
                      This group hasn't published policies yet.
                    </div>
                  </div>
                  <div class="text-caption text-grey-7 q-mb-md">
                    You can edit the {{ landingGroupName }} group policies to adjust privacy
                    and notification preferences at any time.
                  </div>
                  <!-- No JOIN here: joining always goes through the Welcome
                       page's GET STARTED checklist (private computer,
                       verified email, group membership) — a direct join
                       would bypass those required steps. -->
                  <div class="text-body2 text-grey-8 q-mb-sm">
                    To join, continue to the Welcome page and complete the
                    GET STARTED checklist — {{ landingGroupName }} membership is part
                    of it. Already have a MAIA account? Sign in with your passkey
                    above, then use "Use my invitation or link".
                  </div>
                  <q-btn
                    unelevated color="primary" class="full-width" size="lg"
                    label="CONTINUE TO THE MAIA WELCOME PAGE"
                    @click="landingDismissed = true"
                  />
                </div>

                <div v-if="!showAuth && !inviteLandingActive && editionReady">
                  <!-- Content-driven welcome (redesign): all prose + the FAQ
                       come from src/content/welcome_A.md so the copy is
                       editable without touching Vue. The three live pieces —
                       Get Started checkboxes, the policy editor, and the
                       footer — slot into their marked positions. -->
                  <!-- Personal AS edition: only what this configuration needs,
                       each with an (i) explanation. The setup checklist (P2)
                       adds the passkey and the folder after GET STARTED. -->
                  <!-- A phone, an iPad, or Safari: no MAIA folder here. A new MAIA starts
                       with Get Started above (Phone_First_Setup.md); an existing one opens
                       with its passkey (companion mode). Every browser on an iPhone or
                       iPad, Chrome included, is WebKit. -->
                  <div v-if="companionWelcome" class="edition-start">
                    <div class="text-subtitle1 text-weight-medium q-mb-xs">Open your MAIA</div>
                    <div class="text-body2 q-mb-md">
                      Already have a MAIA? Open it with your passkey to read your messages, answer
                      requests, chat with your private AI and review your Patient Summary.
                    </div>
                    <PasskeyAuth sign-in-only @authenticated="handleAuthenticated" />
                    <div class="text-caption text-grey-7 q-mt-md">
                      To start a new MAIA on this phone, tap Get Started above.
                    </div>
                  </div>
                  <div v-else-if="isPersonalAs" class="edition-start">
                    <template v-if="!discoveredUsers.length || addingFamilyMember">
                    <div v-if="!folderSetupOpen && !addingFamilyMember" class="text-center">
                      <a href="#" class="welcome-footer-link" @click.prevent="folderSetupOpen = true">Or set up with a folder on this computer</a>
                    </div>
                    <template v-else>
                    <div v-if="addingFamilyMember" class="text-body2 text-weight-medium q-mb-sm">A new MAIA</div>
                    <div class="edition-start__row">
                      <q-checkbox v-model="wf.privateComputer" dense label="This is my own computer" />
                      <q-icon name="info_outline" size="18px" color="grey-7" class="edition-start__info" tabindex="0" aria-label="Why your own computer">
                        <q-tooltip max-width="300px">MAIA keeps your passkey and your folder on this computer, so it should be one that only you use.</q-tooltip>
                      </q-icon>
                    </div>
                    <div class="edition-start__row q-mt-md">
                      <span class="text-body2">Your email address</span>
                      <q-icon name="info_outline" size="18px" color="grey-7" class="edition-start__info" tabindex="0" aria-label="Why your email">
                        <q-tooltip max-width="300px">MAIA emails you when a request needs your decision or when something was shared, plus a weekly summary. It never emails your health information.</q-tooltip>
                      </q-icon>
                    </div>
                    <EmailVerifyBox label="Email address" />
                    <div v-if="trusteeGroup" class="edition-start__row q-mt-md">
                      <span class="text-body2">You'll join {{ trusteeGroup.name }} as <strong>{{ wfSuggestedId || '…' }}</strong></span>
                      <q-icon name="info_outline" size="18px" color="grey-7" class="edition-start__info" tabindex="0" aria-label="About the group">
                        <q-tooltip max-width="300px">{{ trusteeGroup.name }} suggests starting rules for who may see your information. You review every rule before anything is shared.</q-tooltip>
                      </q-icon>
                    </div>
                    <q-btn
                      unelevated color="primary" class="full-width q-mt-lg" size="lg" label="SET UP WITH A FOLDER"
                      :disable="!wf.privateComputer || !verifiedEmail.verified" :loading="tempStartLoading" @click="welcomeFormStart"
                    />
                    <div v-if="tempStartError" class="text-negative q-mt-sm">{{ tempStartError }}</div>
                    <div v-if="addingFamilyMember" class="text-center q-mt-sm">
                      <a href="#" class="welcome-footer-link text-caption" @click.prevent="addingFamilyMember = false">Back to my MAIA</a>
                    </div>
                    </template>
                    </template>
                  </div>
                  <WelcomeContent v-else @sign-in="handlePasskeySignInLink">
                    <!-- Get Started setup form (New_User_Flows.md §5 step 4):
                         every decision the arrival dialogs used to ask is a
                         checkbox HERE, so setup runs with zero dialogs. -->
                    <template #checkboxes>
                  <div class="welcome-door wf-form q-mb-md" style="max-width: 680px; margin: 0 auto; height: auto;">
                    <div class="text-subtitle1 text-weight-medium q-mb-sm">Start as:</div>

                    <div><q-checkbox v-model="wf.privateComputer" dense label="New User on a private computer (required)" /></div>
                    <div class="text-caption text-grey-7 q-mb-sm" style="margin-left: 28px;">
                      New MAIA accounts need a computer. Mobile access is possible later, after passkey creation.
                    </div>

                    <div class="row items-center">
                      <q-icon name="mark_email_read" size="20px" :color="verifiedEmail.verified ? 'green-7' : 'grey-6'" class="q-mr-xs" />
                      <span class="text-body2">Verified email address&nbsp;<span class="text-grey-7">(required)</span></span>
                    </div>
                    <div class="text-caption text-grey-7 q-mb-sm" style="margin-left: 28px; max-width: 460px;">
                      MAIA uses this to notify you of new messages and to record account activity in your log — so it never has to poll. Verify it below to continue.
                    </div>
                    <div class="q-mb-sm" style="margin-left: 28px; max-width: 460px;">
                      <EmailVerifyBox label="Email address" />
                    </div>

                    <template v-if="trusteeGroup">
                      <div><q-checkbox v-model="wf.joinTrustee" dense :label="`Join the ${trusteeGroup.name} user group (required)`" /></div>
                      <div v-if="wf.joinTrustee" class="text-caption q-mb-sm" style="margin-left: 28px;">
                        MAIA ID&nbsp;<strong>{{ wfSuggestedId || '…' }}</strong>
                        <span class="text-grey-7">&nbsp;You can add a display name later.</span>
                      </div>
                    </template>

                    <div><q-checkbox v-model="wf.haveFile" dense label="Have an Apple Health or other PDF health record file to start with (optional)" /></div>
                    <div v-if="wf.haveFile" class="q-mb-sm row items-center q-gutter-sm" style="margin-left: 28px;">
                      <q-btn outline dense color="primary" label="SELECT" @click="wfFileInput?.click()" />
                      <span v-if="wfFile" class="text-caption">{{ wfFile.name }} ({{ (wfFile.size / 1e6).toFixed(1) }} MB)</span>
                      <input ref="wfFileInput" type="file" accept="application/pdf,.pdf" style="display: none" @change="wfOnFilePicked" />
                    </div>

                    <div><q-checkbox v-model="wf.haveFolder" dense :disable="!isChromeCapable" label="Have a folder with copies of my health records for my MAIA (can be added later)" /></div>
                    <div v-if="!isChromeCapable" class="text-caption text-grey-7 q-mb-sm" style="margin-left: 28px;">
                      Available only with Chrome browsers.
                    </div>
                    <div v-else-if="wf.haveFolder" class="q-mb-sm row items-center q-gutter-sm" style="margin-left: 28px;">
                      <q-btn outline dense color="primary" label="SELECT" @click="wfPickFolder" />
                      <span v-if="wfFolderName" class="text-caption">
                        {{ wfFolderName }} — {{ wfFolderPdfCount }} PDF file(s), {{ (wfFolderPdfBytes / 1e6).toFixed(1) }} MB
                        <span v-if="wfFolderPdfCount === 0" class="text-negative">— no PDF files to index in this folder</span>
                      </span>
                    </div>

                    <div class="q-mt-sm text-body2">Estimated setup time: <strong>{{ wfEstimate }}</strong></div>

                    <div class="q-mt-md">
                      <q-btn
                        unelevated color="primary" class="full-width" size="lg" label="GET STARTED"
                        :disable="!wf.privateComputer || !verifiedEmail.verified || (!!trusteeGroup && !wf.joinTrustee) || (wf.haveFile && !wfFile) || (wf.haveFolder && !wfFolderHandle)" :loading="tempStartLoading" @click="welcomeFormStart"
                      />
                    </div>
                    <div class="text-caption text-grey-7 q-mt-sm">
                      Have an invitation? <a href="#" class="welcome-footer-link" @click.prevent="showWelcomePasteDialog = true">Use my invitation or link</a>.
                    </div>
                    <div v-if="tempStartError" class="text-negative q-mt-sm">{{ tempStartError }}</div>
                  </div>

                    </template>

                    <!-- Policy editor (embedded in the "How is MAIA different" FAQ) -->
                    <template #policies>
                      <div style="max-width: 940px; margin: 0 auto;">
                        <PolicyCardBuilder mode="demo" :show-try-it="false" />
                      </div>
                    </template>

                    <!-- Request editor (embedded in the "Trustee Group Example" FAQ) -->
                    <template #request>
                      <!-- pass the Trustee group so the builder can really submit -->
                      <div style="max-width: 940px; margin: 0 auto;">
                        <RequestBuilder :group="requestGroup" />
                      </div>
                    </template>

                    <!-- Footer: doc links, explore links, version -->
                    <template #footer>
                      <div class="text-center q-mb-md">
                        <a href="/page.html?doc=Privacy" target="_blank" class="welcome-footer-link">Privacy</a>
                        <span class="text-grey-5 q-mx-sm">|</span>
                        <a href="/page.html?doc=user-guide" target="_blank" class="welcome-footer-link">User Guide</a>
                        <span class="text-grey-5 q-mx-sm">|</span>
                        <a href="/page.html?doc=faq" target="_blank" class="welcome-footer-link">FAQ</a>
                        <span class="text-grey-5 q-mx-sm">|</span>
                        <a href="/page.html?doc=about" target="_blank" class="welcome-footer-link">About</a>
                        <span class="text-grey-5 q-mx-sm">|</span>
                        <a href="/ask" target="_blank" class="welcome-footer-link">Ask Claude about MAIA</a>
                        <div class="text-caption text-grey-6 q-mt-sm">
                          Join the <a href="https://forum.agropper.xyz" target="_blank" class="welcome-footer-link">community forum</a>
                          · See the <a href="/MAIA-overview.pdf" target="_blank" class="welcome-footer-link">slide show</a>
                          · <a href="/MAIA_Request_Security_Privacy_Design.pdf" target="_blank" class="welcome-footer-link">security &amp; privacy design</a>
                          · <a href="https://trustee.substack.com" target="_blank" class="welcome-footer-link">Substack</a>
                          · <a href="https://github.com/HIEofOne/self#readme" target="_blank" class="welcome-footer-link">GitHub</a>
                        </div>
                        <div class="text-caption text-grey-6 q-mt-sm">CC-BY MAIA v{{ appVersion }} by Adrian Gropper, MD</div>
                      </div>
                    </template>
                  </WelcomeContent>
                  <!-- The MAIA Request Map, the Group Network (public/*.html) and Ask
                       Claude about MAIA (/ask): open to anyone, before any account
                       exists, on a computer and on a phone or iPad alike. -->
                  <template v-if="isPersonalAs">
                    <WelcomeMaps class="q-mt-lg" />
                    <div class="text-center text-caption text-grey-6 q-mt-lg">
                      <a href="/page.html?doc=Privacy" target="_blank" class="welcome-footer-link">Privacy</a>
                      · <a href="https://forum.agropper.xyz" target="_blank" rel="noopener" class="welcome-footer-link">Community forum</a>
                      · MAIA v{{ appVersion }}
                    </div>
                  </template>

                  <!-- Paste an invite / join link (pre-auth capture) -->
                  <q-dialog v-model="showWelcomePasteDialog">
                    <q-card style="min-width: 420px; max-width: 560px">
                      <q-card-section>
                        <div class="text-h6">Use an invitation or join link</div>
                        <div class="text-caption text-grey-7">Paste the link you received by email, text, or QR code.</div>
                      </q-card-section>
                      <q-card-section class="q-pt-none">
                        <q-input v-model="welcomePasteInput" dense outlined autofocus label="Invite or join link" @keydown.enter.prevent="applyWelcomePastedLink" />
                      </q-card-section>
                      <q-card-actions align="right">
                        <q-btn flat label="Cancel" v-close-popup />
                        <q-btn unelevated color="primary" label="Continue" :disable="!welcomePasteInput.trim()" @click="applyWelcomePastedLink" />
                      </q-card-actions>
                    </q-card>
                  </q-dialog>
                </div>

                <p v-if="showAuth && welcomeBackPasskeyUserId" class="text-body2 text-center text-primary q-mb-md">
                  Welcome back. Sign in with your passkey for <strong>{{ welcomeBackPasskeyUserId }}</strong>.
                </p>
                </template>
                <PasskeyAuth
                  v-if="showAuth"
                  :prefill-user-id="passkeyPrefillUserId"
                  :prefill-action="passkeyPrefillAction"
                  @authenticated="handleAuthenticated"
                  @cancelled="onPasskeyAuthCancelled"
                />
              </q-card-section>
            </q-card>
          </template>
        </div>

        <!-- Authenticated - show main interface or admin page -->
        <div v-else class="full-width full-height">
          <!-- Admin opened a group-invite link. Because a single browser
               session (notably Chrome incognito, shared across all its
               tabs/windows) can only be one account, the invite is
               captured but the app lands here on the admin page instead
               of the join flow. Explain rather than silently swallow it. -->
          <q-banner
            v-if="showAdminPage && pendingGroupInvite && !adminInviteNoticeDismissed"
            dense
            class="bg-blue-1 text-blue-10"
          >
            <template #avatar>
              <q-icon name="mail" color="blue-8" />
            </template>
            A group invitation to
            <strong>{{ pendingInviteGroupName || pendingGroupInvite.groupId }}</strong>
            was detected, but you're signed in as <strong>admin</strong>.
            Group invitations are for patient MAIAs — open the invite link in a
            separate, non-admin browser session (a regular window or a different
            Chrome profile) to join.
            <template #action>
              <q-btn flat dense color="blue-10" label="Dismiss" @click="adminInviteNoticeDismissed = true" />
            </template>
          </q-banner>
          <AdminUsers v-if="showAdminPage" />
          <!-- A phone (or /m): the patient's side of the encounter at full screen (step 4). -->
          <PatientPhone v-else-if="phoneScreen && user" :user-id="user.userId" @full-app="openFullApp" @sign-out="handleSignOut()" />
          <ChatInterface
            v-else
            ref="chatInterfaceRef"
            :user="user"
            :is-deep-link-user="isDeepLinkUser"
            :deep-link-info="deepLinkInfo"
            :restore-chat-state="restoredChatState"
            :rehydration-files="rehydrationFiles"
            :rehydration-active="rehydrationActive"
            :restore-active="showRestoreWizard"
            :suppress-wizard="suppressWizard || isPersonalAs"
            :folder-access-tier="folderAccessTier"
            :passkey-without-folder="passkeyWithoutFolder"
            :welcome-setup-files="welcomeSetupFiles"
            @sign-out="handleSignOut"
            @add-passkey="startPasskeyRegistration"
            @restore-applied="restoredChatState = null"
            @rehydration-complete="handleRehydrationComplete"
            @rehydration-file-removed="handleRehydrationFileRemoved"
            @update:deep-link-info="handleDeepLinkInfoUpdate"
            @local-folder-connected="handleLocalFolderConnected"
            @return-to-setup="returnToSetup"
            @session-dirty="sessionDirty = true"
            @wizard-complete="handleWizardComplete"
            @test-setup-complete="handleTestSetupComplete"
          />
        </div>
      </q-page>
    </q-page-container>
    
    <!-- More Choices: one set of actions; visibility/disabled by welcomeUserType -->
    <q-dialog v-model="showOtherAccountOptionsDialog" persistent>
      <q-card class="more-choices-card" style="min-width: 420px; max-width: 520px">
        <q-card-section>
          <div class="text-h6">More Choices</div>
          <p v-if="welcomeUserType === 'cloud'" class="text-body2 text-grey-8 q-mt-sm q-mb-none">
            {{ welcomeDisplayUserId }} is a cloud user with a passkey.
          </p>
          <p v-else-if="welcomeUserType === 'local'" class="text-body2 text-grey-8 q-mt-sm q-mb-none">
            {{ welcomeDisplayUserId }} is a local-only user (no passkey).
          </p>
          <p v-else class="text-body2 text-grey-8 q-mt-sm q-mb-none">
            No account on this device. Sign in with a passkey or manage an existing account.
          </p>
        </q-card-section>
        <q-card-section class="q-pt-none">
          <div class="more-choices-actions column q-gutter-md">
            <q-btn
              unelevated
              color="primary"
              label="Sign-in as a different user"
              class="full-width"
              @click="openPasskeyFromOtherOptions"
            />
            <q-btn
              unelevated
              :color="welcomeDisplayUserId ? 'grey-8' : undefined"
              :flat="!welcomeDisplayUserId"
              label="Delete Cloud Account"
              class="full-width"
              @click="onMoreChoicesDeleteCloud"
            >
              <q-tooltip>Permanently deletes your cloud account and all cloud data. You can restore from your local backup afterward.</q-tooltip>
            </q-btn>
            <q-btn
              unelevated
              :color="welcomeDisplayUserId ? 'negative' : undefined"
              :flat="!welcomeDisplayUserId"
              :disable="!welcomeDisplayUserId"
              :label="welcomeDisplayUserId ? `Delete Local Storage for ${welcomeDisplayUserId}` : 'Delete Local Storage (none on this device)'"
              class="full-width"
              @click="onMoreChoicesDeleteLocal"
            />
            <q-btn flat label="Cancel" color="primary" class="full-width q-mt-sm" @click="closeOtherAccountOptions" />
          </div>
        </q-card-section>
      </q-card>
    </q-dialog>

    <!-- More Choices: confirmation before delete -->
    <q-dialog v-model="showMoreChoicesConfirmDialog" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ moreChoicesConfirmTitle }}</div>
          <p class="text-body2 q-mt-sm q-mb-none">{{ moreChoicesConfirmMessage }}</p>
        </q-card-section>
        <q-card-actions vertical align="stretch" class="q-gutter-sm">
          <template v-if="moreChoicesConfirmKind === 'delete-cloud' && (welcomeUserType === 'cloud' || user?.userId)">
            <q-btn
              unelevated
              color="primary"
              label="Keep local backup and delete cloud account"
              class="full-width"
              @click="confirmDeleteCloudKeepLocal"
            />
            <q-btn
              unelevated
              color="negative"
              label="Delete cloud account and local backup"
              class="full-width"
              @click="confirmDeleteCloudAndLocal"
            />
          </template>
          <template v-else-if="moreChoicesConfirmKind === 'delete-cloud'">
            <q-btn
              unelevated
              color="negative"
              label="DELETE"
              class="full-width"
              @click="confirmDeleteCloudOnly"
            />
          </template>
          <template v-else-if="moreChoicesConfirmKind === 'delete-local'">
            <q-btn
              unelevated
              color="negative"
              label="DELETE"
              class="full-width"
              @click="confirmDeleteLocalStorage"
            />
          </template>
          <q-btn flat label="CANCEL" color="primary" class="full-width" @click="closeMoreChoicesConfirm" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Device privacy choice -->
    <q-dialog v-model="showDevicePrivacyDialog" persistent>
      <q-card style="min-width: 420px; max-width: 520px">
        <q-card-section>
          <div class="text-h6">Is this computer private to you?</div>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            label="SHARED"
            color="negative"
            @click="handleSharedDevice"
          />
          <q-btn
            flat
            label="PRIVATE"
            color="primary"
            @click="handlePrivateDevice"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Get Started choice dialog — shown when restorable users exist -->
    <q-dialog v-model="showGetStartedChoiceDialog" persistent>
      <q-card style="min-width: 460px; max-width: 600px">
        <q-card-section>
          <div class="text-h6">What would you like to do?</div>
          <div class="text-body2 text-grey-7 q-mt-xs">
            You have saved accounts on this device.
          </div>
        </q-card-section>
        <q-card-section class="q-pt-none q-gutter-sm" style="display: flex; flex-direction: column;">
          <q-btn
            v-for="ku in restorableUsers"
            :key="ku.userId"
            unelevated
            color="primary"
            class="full-width"
            :label="'Restore ' + ku.displayName"
            :loading="tempStartLoading && selectedWelcomeUserId === ku.userId"
            @click="showGetStartedChoiceDialog = false; handleUserCardRestore(ku)"
          />
          <q-btn
            outline
            color="primary"
            class="full-width"
            label="Add a new family member"
            @click="showGetStartedChoiceDialog = false; handleAddFamilyMember()"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat label="Cancel" color="grey-7" @click="showGetStartedChoiceDialog = false" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Add family member: informational only — setup always goes through
         the GET STARTED checklist (the old flow bypassed it). -->
    <q-dialog v-model="showAddFamilyDialog">
      <q-card style="min-width: 380px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">Add a family member</div>
        </q-card-section>
        <q-card-section class="q-pt-none text-body2">
          You can add another family member on the same browser and computer.
          Make sure records are in a separate folder for every family member.
        </q-card-section>
        <q-card-actions align="right">
          <q-btn unelevated color="primary" label="OK" @click="confirmAddFamilyMember" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Shared device warning -->
    <q-dialog v-model="showSharedDeviceWarning" persistent>
      <q-card style="min-width: 460px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Shared Computer Notice</div>
        </q-card-section>
        <q-card-section class="text-body2">
          MAIA normally keeps a backup of your private information on the local computer and browser.
          If you are using a shared computer you must set a Passkey to protect your information and
          MAIA will not keep a local backup.
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            label="OK"
            color="primary"
            @click="handleSharedWarningOk"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Non-Chrome browser warning -->
    <q-dialog v-model="showNotChromeDialog" persistent>
      <q-card style="min-width: 460px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Chrome Recommended</div>
        </q-card-section>
        <q-card-section class="text-body2">
          MAIA works best in Chrome because it can access an entire local folder
          for your health records, rather than requiring you to select individual
          files one at a time. Other browsers have limited support for folder-level
          access.
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            label="CONTINUE IN THIS BROWSER"
            color="primary"
            @click="handleContinueNonChrome"
          />
          <q-btn
            unelevated
            label="LET ME START OVER IN CHROME"
            color="primary"
            @click="showNotChromeDialog = false"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Non-Chrome: create a MAIA folder first -->
    <q-dialog v-model="showCreateFolderDialog" persistent>
      <q-card style="min-width: 460px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Create Your MAIA Folder</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            Before continuing, please pause here and go create a folder on this
            computer — for example <strong>AG MAIA files</strong> — and put whatever
            health record files you want indexed into that folder. Use a name that
            identifies the patient so you don't accidentally mix records.
          </p>
          <p class="text-negative text-weight-medium q-mb-none">
            Important: Be sure not to mix records from different patients into the
            same folder.
          </p>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            unelevated
            label="I HAVE MY HEALTH RECORDS FOLDER"
            color="primary"
            @click="handleFolderReady"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>


    <!-- Personal AS setup checklist (group_requests.md §5) -->
    <SetupChecklist
      v-if="showSetupChecklist"
      :user-id="user?.userId || ''"
      :group="trusteeGroup ? { groupId: trusteeGroup.groupId, name: trusteeGroup.name, joinLink: trusteeGroup.joinLink } : null"
      :folder-busy="checklistFolderBusy"
      :folder-progress="checklistFolderProgress"
      :folder-error="checklistFolderError"
      @add-passkey="startPasskeyRegistration"
      @choose-folder="checklistChooseFolder"
      @open-summary="checklistOpenSummary"
      @open-policies="checklistOpenPolicies"
      @open-groups="checklistOpenGroups"
      @sign-out="handleSignOut"
    />

    <!-- The microphone stays on for a visit while the patient looks at something else here: this says so -->
    <ListeningPill v-if="isPersonalAs && authenticated && user?.userId" :user-id="user.userId" />

    <!-- Passkey dialog for authenticated users -->
    <q-dialog v-model="showPasskeyDialog" persistent>
      <q-card style="min-width: 420px; max-width: 520px">
        <q-card-section>
          <div class="text-h6 text-center q-mb-md">Add a Passkey</div>
        </q-card-section>
        <q-card-section>
          <PasskeyAuth
            :prefill-user-id="passkeyPrefillUserId"
            :prefill-action="passkeyPrefillAction"
            @authenticated="handlePasskeyAuthenticated"
            @cancelled="showPasskeyDialog = false"
          />
        </q-card-section>
      </q-card>
    </q-dialog>

    <!-- The welcome page's tour video: loaded only when played -->
    <q-dialog v-model="showTourVideo">
      <!-- Inline width: a dialog's card is otherwise capped at 560px -->
      <q-card class="welcome-tour__player" style="width: 960px; max-width: 95vw;">
        <q-bar class="bg-black text-white">
          <div class="text-caption">MAIA Quick Start</div>
          <q-space />
          <q-btn v-close-popup dense flat round icon="close" aria-label="Close" />
        </q-bar>
        <video
          class="welcome-tour__video" src="/welcome-video.mp4" poster="/welcome-video-poster.jpg"
          controls autoplay muted playsinline preload="metadata"
        />
      </q-card>
    </q-dialog>

    <!-- Temporary account sign-out confirmation -->
    <q-dialog v-model="showTempSignOutDialog" persistent>
      <q-card style="min-width: 520px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Sign Out</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            Signing out ends this session and keeps your account for later. You can restore it on this device.
          </p>
          <p class="q-mt-md">
            Use <strong>DELETE CLOUD ACCOUNT</strong> only if you want to permanently delete your cloud data.
          </p>
          <div class="q-mt-md q-pa-md" style="border: 1px solid #e0e0e0; border-radius: 4px;">
            <strong>Note:</strong> You can add a passkey to your account instead of destroying it. You will then be able to sign-out the usual way and sign-in from other computers.
            <div class="q-mt-sm">
              <q-btn
                flat
                dense
                color="primary"
                label="CREATE A PASSKEY"
                @click="startPasskeyRegistration"
              />
            </div>
          </div>
        </q-card-section>
        <q-card-actions align="between" class="full-width">
          <q-btn flat label="DELETE CLOUD ACCOUNT" color="negative" @click="openDestroyDialog">
            <q-tooltip>Permanently deletes your cloud account and all cloud data. You can restore from your local backup afterward.</q-tooltip>
          </q-btn>
          <div class="row items-center">
            <q-btn flat label="CANCEL" color="primary" @click="showTempSignOutDialog = false" />
            <q-btn flat label="SIGN OUT" color="primary" @click="handleTemporarySignOut" />
          </div>
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Dormant account choice for standard users -->
    <q-dialog v-model="showDormantDialog" persistent>
      <q-card style="min-width: 520px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Sign Out Options</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            You have {{ dormantDeepLinkCount }} active deep link{{ dormantDeepLinkCount === 1 ? '' : 's' }}.
            If you go dormant, those links will stop working until you reactivate your account.
          </p>
          <p class="q-mt-md">
            Choose <strong>KEEP SERVER LIVE</strong> to keep your deep links active.
            Choose <strong>GO DORMANT</strong> to save a local backup and delete your knowledge base.
          </p>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            label="KEEP SERVER LIVE"
            color="primary"
            :disable="dormantLoading"
            @click="handleLiveSignOut"
          />
          <q-btn
            flat
            label="GO DORMANT"
            color="negative"
            :disable="dormantLoading"
            @click="handleDormantSignOut"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Delete local user confirmation dialog (from welcome page) -->
    <q-dialog v-model="showDeleteLocalUserDialog" persistent>
      <q-card style="min-width: 420px; max-width: 540px">
        <q-card-section>
          <div class="text-h6">Delete {{ welcomeDisplayUserId }}?</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            This will permanently delete all data for <strong>{{ welcomeDisplayUserId }}</strong>:
            cloud account (files, knowledge base, agent) and local MAIA files.
            Your health record PDFs in the local folder will not be deleted.
          </p>
          <p class="q-mt-md">
            This cannot be undone. Click GET STARTED to create a new account.
          </p>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat
            label="CANCEL"
            color="primary"
            :disable="deleteLocalUserLoading"
            @click="showDeleteLocalUserDialog = false"
          />
          <q-btn
            flat
            :label="`DELETE ${welcomeDisplayUserId}`"
            color="negative"
            :loading="deleteLocalUserLoading"
            @click="confirmDeleteLocalUser"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>


    <!-- Phase 4: Confirm new account creation when known users exist -->
    <q-dialog v-model="showNewAccountConfirmDialog" persistent>
      <q-card style="min-width: 400px; max-width: 520px">
        <q-card-section>
          <div class="text-h6">Create New Account?</div>
        </q-card-section>
        <q-card-section class="text-body2">
          {{ newAccountConfirmMessage }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn
            flat label="Cancel" color="grey-7"
            @click="showNewAccountConfirmDialog = false; pendingNewAccountCallback = null"
          />
          <q-btn
            flat label="Yes, Create New Account" color="primary"
            @click="() => { showNewAccountConfirmDialog = false; if (pendingNewAccountCallback) { pendingNewAccountCallback(); pendingNewAccountCallback = null; } }"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Cloud health dialog — shown on sign-in when cloud resources are missing -->
    <q-dialog v-model="showCloudHealthDialog" persistent>
      <q-card style="min-width: 520px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Cloud Resources Unavailable</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            Some cloud resources for your account are no longer available:
          </p>
          <ul class="q-mt-sm q-mb-md" style="padding-left: 1.2rem;">
            <li v-if="cloudHealthDetails?.database && !cloudHealthDetails.database.ok">
              <strong>Database</strong> — {{ cloudHealthDetails.database.error || 'not found' }}
            </li>
            <li v-if="cloudHealthDetails?.agent && !cloudHealthDetails.agent.ok">
              <strong>AI Agent</strong> — {{ cloudHealthDetails.agent.error || 'not found' }}
            </li>
            <li v-if="cloudHealthDetails?.knowledgeBase && !cloudHealthDetails.knowledgeBase.ok">
              <strong>Knowledge Base</strong> — {{ cloudHealthDetails.knowledgeBase.error || 'not found' }}
            </li>
            <li v-if="cloudHealthDetails?.spacesFiles && !cloudHealthDetails.spacesFiles.ok">
              <strong>Stored Files</strong> — {{ cloudHealthDetails.spacesFiles.error || 'not found' }}
            </li>
          </ul>
          <p>
            Would you like to restore from your local MAIA folder, or start fresh with a new account?
          </p>
        </q-card-section>
        <q-card-actions align="right" class="q-gutter-sm">
          <q-btn
            flat
            label="Start fresh"
            color="grey-8"
            :loading="cloudHealthLoading"
            @click="handleCloudStartFresh"
          />
          <q-btn
            unelevated
            label="Restore from local folder"
            color="primary"
            :loading="cloudHealthLoading"
            @click="handleCloudRestore"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Connect local MAIA folder dialog (shown after passkey sign-in without folder) -->
    <q-dialog v-model="showConnectFolderDialog">
      <q-card style="min-width: 420px; max-width: 560px">
        <q-card-section>
          <div class="text-h6">Connect Your MAIA Folder</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            You signed in with a passkey. To keep your local backup updated,
            connect the MAIA folder on this computer.
          </p>
          <p class="text-caption text-grey-7 q-mt-sm">
            Without a connected folder, changes made during this session
            will only be saved in the cloud. Your local backup will not be updated.
          </p>
        </q-card-section>
        <q-card-actions align="right" class="q-gutter-sm">
          <q-btn
            flat
            label="Skip for now"
            color="grey-8"
            @click="showConnectFolderDialog = false"
          />
          <q-btn
            unelevated
            label="Connect folder"
            color="primary"
            @click="handleConnectFolderFromDialog"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Phase 7: Restore Wizard -->
    <RestoreWizard
      v-model="showRestoreWizard"
      :user-id="user?.userId || ''"
      :cloud-health="cloudHealthDetails"
      :local-state="restoreWizardLocalState"
      :local-folder-handle="localFolderHandle"
      :kb-name="restoreWizardKbName"
      :test-mode="testModeActive"
      @restore-complete="handleRestoreWizardComplete"
    />

    <!-- Destroyed account restore dialog -->
    <q-dialog v-model="showDestroyedRestoreDialog" persistent>
      <q-card style="min-width: 520px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Account Previously Deleted</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            The account <strong>{{ destroyedUserId }}</strong> was previously deleted from the cloud,
            but your local MAIA folder still has a backup of your files and settings.
          </p>
          <p class="q-mt-md">
            Would you like to <strong>restore</strong> your account from the local backup,
            or <strong>start fresh</strong> with a new account?
          </p>
        </q-card-section>
        <q-card-actions align="right" class="q-gutter-sm">
          <q-btn
            flat
            label="Start fresh"
            color="grey-8"
            :loading="cloudHealthLoading"
            @click="handleDestroyedStartFresh"
          />
          <q-btn
            unelevated
            label="Restore from local backup"
            color="primary"
            :loading="cloudHealthLoading"
            @click="handleDestroyedRestore"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Confirm destroy dialog -->
    <q-dialog v-model="showDestroyDialog" persistent>
      <q-card style="min-width: 520px; max-width: 640px">
        <q-card-section>
          <div class="text-h6">Delete Cloud Account</div>
        </q-card-section>
        <q-card-section class="text-body2">
          <p>
            This frees up cloud resources for <strong>{{ user?.userId }}</strong>
            (agent, knowledge base, files). Deep links and passkey access will not work until you restore.
          </p>
          <p class="q-mt-sm">
            Deletion runs in the background and takes a few minutes — you'll be signed
            out to the Welcome page, where <strong>{{ user?.userId }}</strong> shows
            <em>“Deletion in progress”</em> until it finishes.
          </p>
          <p class="q-mt-sm">
            Your local folder and data are kept. When deletion completes we'll email you
            a recovery link — open it in <strong>this same browser</strong> (that's where
            your local backup lives) to RESTORE.
          </p>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat label="CANCEL" color="primary" v-close-popup />
          <q-btn
            label="DELETE"
            color="negative"
            :loading="destroyLoading"
            :disable="destroyLoading"
            @click="destroyTemporaryAccount"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-layout>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, watchEffect, nextTick } from 'vue';

// Store route check interval and event listener for cleanup (must be at top level)
const routeCheckInterval = ref<ReturnType<typeof setInterval> | null>(null);
const checkRouteRef = ref<(() => void) | null>(null);

// Register cleanup hook at top level (before any async operations)
onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibleCheckVersion);
  window.removeEventListener('focus', onVisibleCheckVersion);
  window.removeEventListener('storage', onSnoozeStorage);
  if (routeCheckInterval.value) {
    clearInterval(routeCheckInterval.value);
    routeCheckInterval.value = null;
  }
  if (checkRouteRef.value) {
    window.removeEventListener('popstate', checkRouteRef.value);
    checkRouteRef.value = null;
  }
  window.removeEventListener('beforeunload', beforeUnloadHandler);
});
import PasskeyAuth from './components/PasskeyAuth.vue';
import RestoreWizard from './components/RestoreWizard.vue';
import ChatInterface from './components/ChatInterface.vue';
import PolicyCardBuilder from './components/PolicyCardBuilder.vue';
import RequestBuilder from './components/RequestBuilder.vue';
import WelcomeMaps from './components/WelcomeMaps.vue';
import GroupHostWelcome from './components/GroupHostWelcome.vue';
import WelcomeContent from './components/WelcomeContent.vue';
import { useEdition } from './composables/useEdition';
import { usePhoneScreen } from './composables/usePhoneScreen';
import SetupChecklist from './components/SetupChecklist.vue';
import { useSetupChecklist } from './composables/useSetupChecklist';
import EmailVerifyBox from './components/EmailVerifyBox.vue';
import { useVerifiedEmail } from './composables/verifiedEmail';
import DeepLinkAccess from './components/DeepLinkAccess.vue';
import AdminUsers from './components/AdminUsers.vue';
import PatientPhone from './components/PatientPhone.vue';
import ListeningPill from './components/ListeningPill.vue';
import { stopListening } from './speech/visitListening';
import PhoneWelcome from './components/setup/PhoneWelcome.vue';
import { useQuasar } from 'quasar';
import { startAuthentication } from '@simplewebauthn/browser';
import { saveUserSnapshot, getUserSnapshot, clearUserSnapshot } from './utils/localDb';
import {
  writeStateFile, clearDirectoryHandle, scanWeblocOwner,
  getActiveUserId, setActiveUserId, discoverUsers,
  readStateFileByUserId, storeDirectoryHandle,
  setRestoreActive, clearRestoreActive, getRestoreActive,
  bufferLogEvent, pickLocalFolder, readStateFile, writeWeblocFile, MAIA_FOLDER_PDFS,
  type MaiaState, type DiscoveredUser
} from './utils/localFolder';
import { ensureFolderKey, forgetFolderKey, FOLDER_KEY_FILE } from './utils/folderKey';
import { uploadFolderRecords, recordsIndexProgress } from './utils/recordsSearch';
import { hasPrfSecret, syncFolderKeyWithPasskey } from './utils/passkeyFolderKey';
import { rememberUserId } from './utils/phoneSetup';
import { rememberActivityToken, forgetActivityToken, fetchActivity, activitySummary, readSeenMessages } from './utils/welcomeActivity';
import { LOG_DIR } from './utils/requestLog';
import packageJson from '../package.json';

const appVersion = packageJson.version;

// ── Redeploy detection ───────────────────────────────────────────────
// The bundle knows its build-time version; /health reports the server's.
// A mismatch means this tab predates the last deploy — offer a reload.
// Checked at load and whenever the tab regains focus (min 60s apart).
const updateAvailable = ref(false);
const serverVersion = ref('');
let lastVersionCheck = 0;
// "Later" snoozes THAT server version — in localStorage, so ONE click
// covers every open tab of this origin (sessionStorage was per-tab, which
// still read as repeated nags across a three-tab session). A NEWER deploy
// (different version) still breaks through, and a reload clears the
// mismatch anyway. Tabs running builds older than this feature keep
// nagging until their one final reload — unavoidable from here.
const UPDATE_SNOOZE_KEY = 'maiaUpdateSnoozedVersion';
// "Reload now" was clicked for THIS server version (sessionStorage — the
// marker only matters to the tab that reloaded). During a DigitalOcean
// rolling deploy, /health can answer from the NEW container while the SPA
// document still comes from the OLD one — so the reload the user just
// asked for lands on a stale bundle and the banner used to pop right back
// up ("the badge shows twice"). With the marker set, we retry the reload
// ONCE, silently, after the roll has had time to finish; the banner only
// returns if we are still stale after that.
const UPDATE_PENDING_KEY = 'maiaUpdatePendingVersion';
const UPDATE_RETRIED_KEY = 'maiaUpdateRetriedVersion';
let pendingRetryTimer: ReturnType<typeof setTimeout> | null = null;
/** True when semver-ish `a` is strictly newer than `b`. Unparsable input
 *  falls back to plain inequality (never offer a same-version "update"). */
const isNewerVersion = (a: string, b: string): boolean => {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  if (pa.length !== 3 || pb.length !== 3 || pa.some(Number.isNaN) || pb.some(Number.isNaN)) {
    return a !== b;
  }
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! > pb[i]!;
  }
  return false;
};
const checkAppVersion = async () => {
  const now = Date.now();
  if (now - lastVersionCheck < 60_000) return;
  lastVersionCheck = now;
  try {
    const r = await fetch('/health', { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    // Only a strictly NEWER server version raises the banner. During a
    // rolling deploy the containers answer inconsistently in BOTH
    // directions — a fresh bundle can receive a stale /health (old
    // container) — and offering that as an "update" would be a downgrade
    // prompt, the mirror image of the stale-bundle race below.
    if (j?.version && isNewerVersion(j.version, appVersion)) {
      let snoozed = '';
      try { snoozed = localStorage.getItem(UPDATE_SNOOZE_KEY) || ''; } catch { /* ignore */ }
      if (snoozed === j.version) {
        // Snoozed in SOME tab (maybe another one) — also lower the banner
        // here rather than leaving it up until reload.
        updateAvailable.value = false;
        return;
      }
      let pending = '';
      try { pending = sessionStorage.getItem(UPDATE_PENDING_KEY) || ''; } catch { /* ignore */ }
      if (pending === j.version) {
        let retried = '';
        try { retried = sessionStorage.getItem(UPDATE_RETRIED_KEY) || ''; } catch { /* ignore */ }
        if (retried !== j.version) {
          // The user JUST chose to reload for this exact version and still
          // got the old bundle (mid-deploy race). Honor their intent with
          // one quiet delayed retry instead of re-raising the banner —
          // but ONLY if the retried marker persists: without it the
          // retry-once invariant is gone, and an invisible reload loop is
          // worse than a visible banner.
          let marked = false;
          try {
            sessionStorage.setItem(UPDATE_RETRIED_KEY, j.version);
            marked = true;
          } catch { /* fall through to the banner */ }
          if (marked) {
            if (pendingRetryTimer) clearTimeout(pendingRetryTimer);
            pendingRetryTimer = setTimeout(() => window.location.reload(), 20_000);
            return;
          }
        }
        // Retry spent (or unmarkable) and still stale — show the banner,
        // and disarm any straggling silent retry so "Later" is honored.
        if (pendingRetryTimer) { clearTimeout(pendingRetryTimer); pendingRetryTimer = null; }
      }
      serverVersion.value = j.version;
      updateAvailable.value = true;
    } else {
      if (updateAvailable.value) updateAvailable.value = false; // caught up
      if (pendingRetryTimer) { clearTimeout(pendingRetryTimer); pendingRetryTimer = null; }
      try {
        // Clear the reload-intent markers only once they're truly moot. If
        // the user asked to reload onto a version we STILL don't run (this
        // page and this /health answer are both from old containers), keep
        // the marker so the next check can complete the silent retry
        // instead of re-raising the banner.
        const pending = sessionStorage.getItem(UPDATE_PENDING_KEY) || '';
        if (!pending || !isNewerVersion(pending, appVersion)) {
          sessionStorage.removeItem(UPDATE_PENDING_KEY);
          sessionStorage.removeItem(UPDATE_RETRIED_KEY);
        }
      } catch { /* ignore */ }
    }
  } catch { /* offline or transient — try again on next focus */ }
};
const snoozeUpdate = () => {
  updateAvailable.value = false;
  // "Later" must also win against a still-armed silent retry.
  if (pendingRetryTimer) { clearTimeout(pendingRetryTimer); pendingRetryTimer = null; }
  try { localStorage.setItem(UPDATE_SNOOZE_KEY, serverVersion.value); } catch { /* ignore */ }
};
const reloadForUpdate = () => {
  try { sessionStorage.setItem(UPDATE_PENDING_KEY, serverVersion.value); } catch { /* ignore */ }
  window.location.reload();
};
const onVisibleCheckVersion = () => { if (!document.hidden) void checkAppVersion(); };
// Cross-tab: when another tab snoozes this version, lower our banner
// immediately (the storage event fires in every OTHER tab of the origin).
const onSnoozeStorage = (e: StorageEvent) => {
  if (e.key === UPDATE_SNOOZE_KEY && e.newValue && e.newValue === serverVersion.value) {
    updateAvailable.value = false;
  }
};

interface User {
  userId: string;
  displayName: string;
  isDeepLink?: boolean;
  isTemporary?: boolean;
  isAdmin?: boolean;
  hasPasskey?: boolean;
  credentialID?: string;
  deepLinkInfo?: DeepLinkInfo | null;
}

interface DeepLinkInfo {
  shareId: string | null;
  chatId?: string | null;
}

interface SignOutSnapshot {
  currentChat?: {
    messages: any[];
    uploadedFiles: any[];
    inputMessage: string;
    providerKey: string;
    providerLabel: string;
    savedChatId?: string | null;
    savedChatShareId?: string | null;
  };
}

const DEFAULT_TITLE = 'MAIA User App';

const authenticated = ref(false);

// Welcome-page keyboard scrolling: its content scrolls inside a nested
// overflow container (see the `welcome-scroll` q-card-section), so arrow keys /
// space / PageUp-Down / Home-End only scroll it when it holds focus. Focus it
// whenever the welcome view is showing so those keys work without a click first.
const welcomeScrollRef = ref<any>(null);
const focusWelcomeScroll = () => {
  nextTick(() => {
    const inst = welcomeScrollRef.value;
    const el = (inst && (inst.$el || inst)) as HTMLElement | undefined;
    el?.focus?.({ preventScroll: true });
  });
};
watch(authenticated, (isAuth) => { if (!isAuth) focusWelcomeScroll(); }, { immediate: true });
const showAuth = ref(false);
const user = ref<User | null>(null);

// ── Pending group invite (Groups & AS feature) ─────────────────────
// Populated from localStorage 'maiaGroupInvite' (set by the URL-param
// capture below). Drives the welcome-page banner so an invitee landing
// here knows what to do — including "continue in Chrome" guidance.
const pendingGroupInvite = ref<{ token: string; groupId: string; registry: string } | null>(null);
/** Shareable join-request link (PR-9), captured from ?groupJoin=. */
const pendingGroupJoinLink = ref<{ token: string; groupId: string; registry: string } | null>(null);
const pendingJoinLinkGroupName = ref('');
// ── Focused invite landing (calm door for invitees) ────────────────
// When someone arrives with an invite/join link, the busy welcome page
// is replaced by one decision: read the group's policies → JOIN. The
// full welcome page stays one click away.
const landingDismissed = ref(false);
const landingPostingPolicy = ref('');
const landingPolicies = ref<Array<{ sentence?: string; outcome?: string }>>([]);
const inviteLandingActive = computed(() =>
  !landingDismissed.value && !!(pendingGroupInvite.value || pendingGroupJoinLink.value)
);
const hostName = window.location.host;
const landingGroupName = computed(() =>
  pendingInviteGroupName.value || pendingJoinLinkGroupName.value || 'the group'
);
const loadPendingGroupJoinLink = async () => {
  try {
    const raw = localStorage.getItem('maiaGroupJoin');
    if (!raw) return;
    const link = JSON.parse(raw);
    if (!link?.token || !link?.groupId) {
      localStorage.removeItem('maiaGroupJoin');
      return;
    }
    pendingGroupJoinLink.value = link;
    try {
      const base = String(link.registry || window.location.origin).replace(/\/$/, '');
      const res = await fetch(
        `${base}/api/groups/${encodeURIComponent(link.groupId)}/join-info?token=${encodeURIComponent(link.token)}`
      );
      const data = await res.json();
      if (res.ok && data.success) {
        if (!data.valid) {
          // Rotated/disabled link — drop it silently (there is no invite
          // to preserve; the person can ask for a fresh link/QR).
          localStorage.removeItem('maiaGroupJoin');
          pendingGroupJoinLink.value = null;
          return;
        }
        pendingJoinLinkGroupName.value = data.group?.name || '';
        landingPostingPolicy.value = data.group?.postingPolicy || '';
        landingPolicies.value = data.group?.suggestedPolicies || [];
      }
    } catch { /* name stays generic */ }
  } catch {
    localStorage.removeItem('maiaGroupJoin');
  }
};
const pendingInviteGroupName = ref('');
/** Set when the invite token turns out to be dead (used, replaced by a
 *  newer invite, or expired). Drives a PERSISTENT explanatory banner —
 *  silently clearing produced an unreadable sub-second flash. */
const invalidInviteMessage = ref('');
/** Dismisses the admin-page invite notice (below). Shown when a group
 *  invite link is opened in an admin session — common in incognito,
 *  where a single shared session means the invite is captured but the
 *  app redirects to /admin instead of the welcome/join flow. */
const adminInviteNoticeDismissed = ref(false);
// File System Access API is MAIA's storage requirement (Chrome 122+).
const isChromeCapable = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';


const loadPendingGroupInvite = async () => {
  try {
    const raw = localStorage.getItem('maiaGroupInvite');
    if (!raw) return;
    const invite = JSON.parse(raw);
    if (!invite?.token || !invite?.groupId) {
      localStorage.removeItem('maiaGroupInvite');
      return;
    }
    pendingGroupInvite.value = invite;
    // Fetch group name for the banner; this also marks the invite as
    // "opened" at the registry so the admin sees link-click progress.
    try {
      const base = String(invite.registry || window.location.origin).replace(/\/$/, '');
      const res = await fetch(
        `${base}/api/groups/${encodeURIComponent(invite.groupId)}/invite-info?token=${encodeURIComponent(invite.token)}`
      );
      const data = await res.json();
      if (res.ok && data.success) {
        pendingInviteGroupName.value = data.group?.name || '';
        landingPostingPolicy.value = data.group?.postingPolicy || '';
        landingPolicies.value = data.group?.suggestedPolicies || [];
        if (data.invite && data.invite.valid === false) {
          // Dead token — replace the invite banner with a persistent
          // explanation instead of silently vanishing.
          localStorage.removeItem('maiaGroupInvite');
          pendingGroupInvite.value = null;
          const groupLabel = data.group?.name ? `"${data.group.name}"` : 'a patient group';
          invalidInviteMessage.value = data.invite.expired
            ? `Your invitation to join ${groupLabel} has expired. Ask your group administrator to send a new one.`
            : `This invitation link to join ${groupLabel} is no longer valid — it may have already been used, or a newer invitation was sent to you (only the most recent invitation link works). Check your email for a newer invitation, or ask your group administrator to send one.`;
        }
      }
    } catch { /* banner shows generic text */ }
  } catch {
    localStorage.removeItem('maiaGroupInvite');
  }
};

const pendingInviteLink = () => {
  const i = pendingGroupInvite.value;
  if (!i) return '';
  const base = String(i.registry || window.location.origin).replace(/\/$/, '');
  return `${base}/?groupInvite=${i.token}&groupId=${encodeURIComponent(i.groupId)}&registry=${encodeURIComponent(base)}`;
};

const copyPendingInviteLink = async () => {
  try {
    await navigator.clipboard.writeText(pendingInviteLink());
  } catch { /* manual copy fallback — link visible in banner */ }
};
const chatInterfaceRef = ref<InstanceType<typeof ChatInterface> | null>(null);
const isDeepLinkUser = ref(false);
const deepLinkInfo = ref<DeepLinkInfo | null>(null);
const deepLinkShareId = ref<string | null>(null);
const showDeepLinkAccess = ref(false);
const deepLinkLoading = ref(false);
const deepLinkError = ref('');
const showAdminPage = ref(false);

// Edition (server/edition.js). Loaded once at startup and again whenever
// the signed-in user changes, so per-user unlocks are current.
const { load: loadEdition, isPersonalAs, isGroupOnlyHost, state: editionState } = useEdition();
void loadEdition();
// Until the edition is known, the welcome body waits, so neither edition
// flashes the other's page. If the request fails, the full welcome shows.
const editionReady = computed(() => editionState.loaded || !!editionState.error);
watch(() => user.value?.userId, () => { void loadEdition(true); });
// A browser without folder access (a phone, or Safari) opens an existing
// MAIA with its passkey, in companion mode: everything the server keeps
// works; what lives in the folder waits for the computer. A new MAIA still
// starts in Chrome on a computer, where its records folder is.
// The patient's phone screen (PatientPhone.vue, spec §3.2.3, step 4): on a
// phone, or at /m, a MAIA with a Patient Summary opens to the patient's side
// of the encounter, and one without opens to the records setup (phase B of
// Phone_First_Setup.md); its Full MAIA button opens everything else, for this tab,
// until the Workbook's Phone screen button or the next sign-in (usePhoneScreen).
const { state: phoneScreenState, chooseFullApp, backToPhone } = usePhoneScreen();
const atPhonePath = ref(window.location.pathname === '/m');
const phoneScreenFits = computed(() => !!user.value?.userId && isPersonalAs.value && !isGroupOnlyHost.value
  && !isDeepLinkUser.value && !showAdminPage.value);
const phoneScreen = computed(() => phoneScreenFits.value && (atPhonePath.value || (!isChromeCapable && !phoneScreenState.fullAppChosen)));
watchEffect(() => { phoneScreenState.canReturn = phoneScreenFits.value && !isChromeCapable && phoneScreenState.fullAppChosen; });
const openFullApp = () => {
  chooseFullApp();
  if (atPhonePath.value) { atPhonePath.value = false; window.history.replaceState(null, '', '/'); }
};
const companionWelcome = computed(() =>
  isPersonalAs.value && !isGroupOnlyHost.value && !isChromeCapable && !deepLinkShareId.value && !isDeepLinkUser.value
  && !showAdminPage.value && window.location.pathname !== '/admin');
// Phone-first setup (Documentation/Phone_First_Setup.md, phase A). Decision
// D5: the landing page stays, on computers and phones, and its Get Started
// opens the new setup at /start; folder-first setup on a computer is one tap
// below it ("Or set up with a folder", or /?setup=folder from the new ☰).
const startOpen = ref(window.location.pathname === '/start');
const folderSetupOpen = ref(new URLSearchParams(window.location.search).get('setup') === 'folder');
const phoneWelcome = computed(() => editionReady.value && startOpen.value && isPersonalAs.value && !isGroupOnlyHost.value
  && !inviteLandingActive.value && !showAuth.value && !deepLinkShareId.value && !isDeepLinkUser.value && !showAdminPage.value);
// Shown also on a computer that knows a MAIA (its cards follow below): its
// email opens another MAIA's sign-in, or a new one (decision D5).
const showGetStarted = computed(() => editionReady.value && !isGroupOnlyHost.value && !showAuth.value && !inviteLandingActive.value
  && !deepLinkShareId.value);
const openStart = () => {
  window.history.pushState(null, '', '/start');
  startOpen.value = true;
};
window.addEventListener('popstate', () => { startOpen.value = window.location.pathname === '/start'; });
const onStartSignedIn = (userData: any) => {
  if (window.location.pathname === '/start') window.history.replaceState(null, '', '/');
  startOpen.value = false;
  void handleAuthenticated(userData);
};

// ── Organizer-first welcome (Refinement 8) ─────────────────────────
/** Publicly-listed groups on this deployment (admin opt-in per group). */
const publicGroups = ref<Array<{ groupId: string; name: string; description: string; postingPolicy: string; activeMemberCount: number; mentors?: Array<{ alias: string; tag: string }>; joinLink: string | null; joinMode?: string; origin?: string | null; originHost?: string | null }>>([]);

// ── Modal-free welcome setup form (New_User_Flows.md §5 step 4) ────────
// The form front-loads every decision the arrival dialogs used to ask.
const wf = ref({ privateComputer: false, emailOptIn: true, email: '', joinTrustee: false, haveFile: false, haveFolder: false });
const wfSuggestedId = ref<string | null>(null);
const wfFile = ref<File | null>(null);
const wfFileInput = ref<HTMLInputElement | null>(null);
const wfFolderHandle = ref<FileSystemDirectoryHandle | null>(null);
const wfFolderName = ref<string | null>(null);
const wfFolderPdfCount = ref(0);
const wfFolderPdfBytes = ref(0);
const wfFolderFiles: File[] = []; // File objects don't need reactivity
/** Files handed to ChatInterface for upload after provisioning. */
const welcomeSetupFiles = ref<File[]>([]);

// Verified-email cross-fill: the setup form and the policy table's "Verified
// email" cell share ONE address (composable state). Mirror it into wf.email so
// GET STARTED sends it; if it gets verified anywhere, surface it in the setup
// block (auto-open the notification-email row).
const { state: verifiedEmail, hydrate: hydrateVerifiedEmail, beginEdit: beginEditVerifiedEmail, setEmail: setVerifiedEmail, sendCode: sendVerifiedEmailCode } = useVerifiedEmail();
// Test apps only (MAIA_EMAIL_VERIFY_BYPASS): the sign-up email is filled in
// and verified without asking — nothing to type.
// One try per address (no retry loop if it fails); a reset re-arms it.
let testEmailTried: string | null = null;
watch(
  () => [editionState.testEmail, verifiedEmail.verified] as const,
  ([testEmail, verified]) => {
    if (verified) { testEmailTried = null; return; }
    if (!testEmail || testEmailTried === testEmail) return;
    testEmailTried = testEmail;
    setVerifiedEmail(testEmail);
    void sendVerifiedEmailCode();
  },
  { immediate: true }
);
watch(() => verifiedEmail.email, (v) => { wf.value.email = v; });
watch(() => verifiedEmail.verified, (ok) => { if (ok) wf.value.emailOptIn = true; });

const trusteeGroup = computed(() =>
  (publicGroups.value || []).find((g) => /trustee/i.test(g.name || '') && g.joinLink) || null);
// Personal AS edition: the host's group names the welcome page even when it
// joins by invitation only (joining itself still needs a link).
const hostGroup = computed(() => {
  const gs = publicGroups.value || [];
  return gs.find((g) => /trustee/i.test(g.name || '')) || gs[0] || null;
});

// The RequestBuilder's real-submit target: the Trustee group + its registry
// origin (derived from the join link, falling back to this host).
const requestGroup = computed(() => {
  const g = trusteeGroup.value;
  if (!g?.groupId) return null;
  let origin = window.location.origin;
  try {
    if (g.joinLink) {
      const u = new URL(g.joinLink, window.location.origin);
      origin = u.searchParams.get('registry') || origin;
    }
  } catch { /* keep default origin */ }
  return { groupId: g.groupId, name: g.name, origin };
});

// Fetch the MAIA ID the account WILL get, so the form can show it.
watch(() => wf.value.joinTrustee, async (on) => {
  if (!on || wfSuggestedId.value) return;
  try {
    const r = await fetch('/api/temporary/suggested-id');
    const j = await r.json().catch(() => null);
    if (j?.userId) wfSuggestedId.value = j.userId;
  } catch { /* shown as … until it loads */ }
});

// Personal AS edition: this page IS the group's page, so joining it is
// part of getting started, not a separate choice.
watch([isPersonalAs, trusteeGroup], ([pa, g]) => { if (pa && g) wf.value.joinTrustee = true; }, { immediate: true });

// File and folder are mutually exclusive: a folder already contains
// records, so checking it clears any single-file pick (and vice versa).
// The estimate and the upload set follow the checkboxes exactly.
watch(() => wf.value.haveFolder, (on) => { if (on) wf.value.haveFile = false; });
watch(() => wf.value.haveFile, (on) => { if (on) wf.value.haveFolder = false; });

const wfOnFilePicked = (e: Event) => {
  wfFile.value = (e.target as HTMLInputElement).files?.[0] || null;
};

const wfPickFolder = async () => {
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    wfFolderHandle.value = handle;
    wfFolderName.value = handle.name;
    wfFolderFiles.length = 0;
    let bytes = 0;
    for await (const entry of handle.values()) {
      if (entry.kind === 'file' && /\.pdf$/i.test(entry.name)) {
        const f = await (entry as FileSystemFileHandle).getFile();
        wfFolderFiles.push(f);
        bytes += f.size;
      }
    }
    wfFolderPdfCount.value = wfFolderFiles.length;
    wfFolderPdfBytes.value = bytes;
  } catch { /* picker cancelled */ }
};

// Calibrated against real runs (0.5 MB → ~2 min; 12.8 MB → ~10 min on
// test.agropper.xyz): ~1 minute per MB of PDFs plus a minute of fixed
// overhead (agent deploy + KB creation), rounded up. 30s floor with no
// files. The original 10 min/MB guess over-estimated 10x.
const wfEstimate = computed(() => {
  // Only count what is CURRENTLY CHECKED — unchecking a box (or picking
  // then unchecking) must lower the estimate to match the actual plan.
  const bytes = (wf.value.haveFile ? (wfFile.value?.size || 0) : 0)
    + (wf.value.haveFolder ? wfFolderPdfBytes.value : 0);
  if (!bytes) return 'about 30 seconds';
  const minutes = Math.max(2, Math.ceil(1 + bytes / 1e6));
  return `about ${minutes} minutes`;
});

/** GET STARTED: the entire setup with zero dialogs. Checkbox 1 IS the
 *  device-privacy answer; the account is created with the shown MAIA ID
 *  and email; join/upload/indexing run after arrival (ChatInterface
 *  reads maiaWelcomeSetup + welcomeSetupFiles); the user lands in the
 *  chat with the Workbook sidebar open. */
const welcomeFormStart = async () => {
  if (!wf.value.privateComputer || tempStartLoading.value) return;
  // Trustee membership is required by policy (when the group is listed).
  if (trusteeGroup.value && !wf.value.joinTrustee) return;
  sharedComputerMode.value = false;
  deviceChoiceResolved.value = true;
  tempStartLoading.value = true;
  tempStartError.value = '';
  try {
    let join: { groupId: string; token: string; registryUrl: string } | null = null;
    if (wf.value.joinTrustee && trusteeGroup.value?.joinLink) {
      try {
        const u = new URL(trusteeGroup.value.joinLink, window.location.origin);
        const token = u.searchParams.get('groupJoin');
        const groupId = u.searchParams.get('groupId') || trusteeGroup.value.groupId;
        const registryUrl = u.searchParams.get('registry') || window.location.origin;
        if (token) join = { groupId, token, registryUrl };
      } catch { /* no join */ }
    }
    // Payload + files must exist BEFORE the account does: Vue mounts
    // ChatInterface in the reactive flush triggered inside
    // createTemporarySession (setAuthenticatedUser), which runs before
    // this function's continuation — writing the flag afterwards is
    // exactly too late (the runner's mount-time check would miss it).
    const files: File[] = [];
    if (wf.value.haveFile && wfFile.value) files.push(wfFile.value);
    if (wf.value.haveFolder) files.push(...wfFolderFiles);
    welcomeSetupFiles.value = files;
    // Personal AS edition: the setup checklist joins the group and there is
    // nothing to upload, so the full edition's welcome runner doesn't run.
    if (!isPersonalAs.value) {
      try {
        sessionStorage.setItem('maiaWelcomeSetup', JSON.stringify({
          join, // alias defaults to the final userId in the runner
          fileCount: files.length,
          // Tells the runner to schedule the welcome email (server has the
          // actual address). Only when the box was checked AND filled.
          hasEmail: !!(wf.value.emailOptIn && wf.value.email.trim())
        }));
      } catch { /* best-effort */ }
    }
    const user = await createTemporarySession({
      forceNew: isPersonalAs.value && addingFamilyMember.value,
      desiredUserId: wf.value.joinTrustee ? (wfSuggestedId.value || undefined) : undefined,
      email: wf.value.emailOptIn ? (wf.value.email.trim() || undefined) : undefined,
      emailVerifyToken: (wf.value.emailOptIn && verifiedEmail.verified) ? (verifiedEmail.token || undefined) : undefined
    });
    if (!user) {
      try { sessionStorage.removeItem('maiaWelcomeSetup'); } catch { /* cleanup */ }
      welcomeSetupFiles.value = [];
      return;
    }
    if (wfFolderHandle.value) {
      // The picked folder becomes the account's auto-backup home — the
      // SAME treatment every other folder-connect path gives it: store
      // the handle, make it the live folder, and write the .webloc
      // shortcut so the folder points back to this MAIA.
      try { await storeDirectoryHandle(user.userId, wfFolderHandle.value); } catch { /* optional */ }
      try {
        localFolderHandle.value = wfFolderHandle.value;
        localFolderName.value = wfFolderHandle.value.name;
        const { writeWeblocFile } = await import('./utils/localFolder');
        await writeWeblocFile(wfFolderHandle.value, window.location.origin, { userId: user.userId });
      } catch { /* shortcut is best-effort */ }
    }
  } catch (error) {
    try { sessionStorage.removeItem('maiaWelcomeSetup'); } catch { /* cleanup */ }
    tempStartError.value = error instanceof Error ? error.message : 'Unable to start';
    // The server no longer holds this verification (it expired, or the
    // server restarted). Drop the stale badge so a new code can be sent.
    if ((error as { code?: string })?.code === 'EMAIL_VERIFICATION_REQUIRED' && verifiedEmail.verified) {
      beginEditVerifiedEmail();
      tempStartError.value = 'Your email verification expired. Send a new code to verify it again.';
    }
  } finally {
    tempStartLoading.value = false;
  }
};
// publicGroups is populated for the Trustee join checkbox (trusteeGroup).
const loadPublicGroups = async () => {
  try {
    const res = await fetch('/api/groups/public');
    const data = await res.json();
    if (res.ok && data.success) publicGroups.value = data.groups || [];
  } catch { /* trusteeGroup falls back to null */ }
};

/** Pre-auth paste capture: same localStorage hand-off a clicked link uses,
 *  so the GET STARTED button immediately becomes JOIN / REQUEST TO JOIN. */
const showWelcomePasteDialog = ref(false);
const welcomePasteInput = ref('');
const applyWelcomePastedLink = async () => {
  let url: URL;
  try { url = new URL(welcomePasteInput.value.trim()); } catch {
    $q.notify({ type: 'negative', message: 'That does not look like a link — paste the full URL.' });
    return;
  }
  const params = url.searchParams;
  const registry = params.get('registry') || url.origin;
  const groupId = params.get('groupId');
  const inviteToken = params.get('groupInvite');
  const joinToken = params.get('groupJoin');
  if (!groupId || (!inviteToken && !joinToken)) {
    $q.notify({ type: 'negative', message: 'No invitation found in that link.' });
    return;
  }
  try {
    if (inviteToken) {
      localStorage.setItem('maiaGroupInvite', JSON.stringify({ token: inviteToken, groupId, registry, capturedAt: new Date().toISOString() }));
    } else {
      localStorage.setItem('maiaGroupJoin', JSON.stringify({ token: joinToken, groupId, registry, capturedAt: new Date().toISOString() }));
    }
  } catch { /* storage unavailable */ }
  showWelcomePasteDialog.value = false;
  welcomePasteInput.value = '';
  if (inviteToken) await loadPendingGroupInvite();
  else await loadPendingGroupJoinLink();
};
const tempStartLoading = ref(false);
const tempStartError = ref('');
const showTempSignOutDialog = ref(false);
const showTourVideo = ref(false);
const showDestroyDialog = ref(false);
const destroyLoading = ref(false);
// Async delete: clicking DELETE kicks off the (multi-minute) server delete, then
// signs the user out to the Welcome page immediately — no blocking spinner. The
// discovered-user badge shows "Deletion in progress" + a timer until the server
// finishes (then it flips to RESTORE). A recovery email is sent on completion.
const deletingUsers = ref<Record<string, number>>({}); // userId -> start ms
const deleteBadgeNow = ref(0);
let deleteBadgeTimer: ReturnType<typeof setInterval> | null = null;
const startDeleteBadgeTicker = () => {
  deleteBadgeNow.value = Date.now();
  if (deleteBadgeTimer) return;
  deleteBadgeTimer = setInterval(() => {
    deleteBadgeNow.value = Date.now();
    if (Object.keys(deletingUsers.value).length === 0 && deleteBadgeTimer) {
      clearInterval(deleteBadgeTimer);
      deleteBadgeTimer = null;
    }
  }, 1000);
};
const deletingElapsedText = (userId: string) => {
  const start = deletingUsers.value[userId];
  if (!start) return '';
  const s = Math.max(0, Math.floor((deleteBadgeNow.value - start) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};
const passkeyPrefillUserId = ref<string | null>(null);
const passkeyPrefillAction = ref<'signin' | 'register' | null>(null);
/** When set, we showed PasskeyAuth for a returning passkey user (from Get Started + local snapshot). */
const welcomeBackPasskeyUserId = ref<string | null>(null);
const showPasskeyDialog = ref(false);
const showDormantDialog = ref(false);
const dormantDeepLinkCount = ref(0);
const dormantLoading = ref(false);
const signOutSnapshot = ref<SignOutSnapshot | null>(null);
const restoredChatState = ref<any | null>(null);
const rehydrationFiles = ref<any[]>([]);
const rehydrationActive = ref(false);
const suppressWizard = ref(false);
const showCloudHealthDialog = ref(false);
const cloudHealthDetails = ref<any>(null);
const cloudHealthLoading = ref(false);
/** [Phase 7] Restore Wizard state */
const showRestoreWizard = ref(false);
const restoreWizardLocalState = ref<MaiaState | null>(null);
const restoreWizardKbName = ref<string | null>(null);

// Whenever the Restore Wizard closes (completion via emit, cancel,
// outside-click, ESC, navigate-away), clear the resume sentinel so a
// subsequent page reload doesn't try to relaunch Restore. handleRestoreWizard-
// Complete already calls clearRestoreActive() but this is the catch-all.
watch(showRestoreWizard, (open) => {
  if (!open) clearRestoreActive();
});
const showDestroyedRestoreDialog = ref(false);
const destroyedUserId = ref<string | null>(null);
const showDevicePrivacyDialog = ref(false);
const showGetStartedChoiceDialog = ref(false);
const showSharedDeviceWarning = ref(false);
const deviceChoiceResolved = ref(false);
const sharedComputerMode = ref(false);
const showNotChromeDialog = ref(false);
const showCreateFolderDialog = ref(false);

/** Browser folder-access capability tier:
 *  'chrome'  – Full File System Access API (persistent read/write)
 *  'safari'  – webkitdirectory one-time folder read; sync on sign-out only
 *  'basic'   – No folder access; single-file-at-a-time fallback */
type FolderTier = 'chrome' | 'safari' | 'basic';
const folderAccessTier = ref<FolderTier>('basic');

const detectFolderAccessTier = (): FolderTier => {
  if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') return 'chrome';
  // Safari and Firefox support <input webkitdirectory> for one-time folder reads
  if (typeof document !== 'undefined') {
    const input = document.createElement('input');
    if ('webkitdirectory' in input) return 'safari';
  }
  return 'basic';
};
folderAccessTier.value = detectFolderAccessTier();

// ── Local folder (File System Access API) state ───────────────
const localFolderHandle = ref<FileSystemDirectoryHandle | null>(null);
const localFolderName = ref<string | null>(null);
/** [Phase 5] True when user signed in via passkey but has no local folder on this device. */
const passkeyWithoutFolder = ref(false);
const showConnectFolderDialog = ref(false);
/** [Phase 6] Dirty flag — true when session state changed since last save. */
const sessionDirty = ref(false);
const showOtherAccountOptionsDialog = ref(false);
const showDeleteLocalUserDialog = ref(false);
const deleteLocalUserLoading = ref(false);
const pendingAccountAction = ref<'backup-and-delete' | 'delete-only' | 'confirm-delete-cloud' | null>(null);
const showMoreChoicesConfirmDialog = ref(false);
const moreChoicesConfirmKind = ref<'delete-cloud' | 'delete-local' | null>(null);
/** [AUTH] Welcome status: from /api/welcome-status and localStorage (for status line and flow branching). */
const welcomeStatus = ref<{
  authenticated?: boolean;
  userId?: string;
  isTemporary?: boolean;
  tempCookieUserId?: string;
  tempCookieHasPasskey?: boolean;
  cloudFileCount?: number;
  cloudIndexedCount?: number;
}>({});
const welcomeLocalUserId = ref<string | null>(null);
/** When we have only local storage (no cookie), true if that userId has a passkey (Cloud User). */
const welcomeLocalHasPasskey = ref<boolean | null>(null);
/** [AUTH] Local snapshot details (files indexed, medications/summary verified); loaded when welcomeLocalUserId is set. */
const welcomeLocalSnapshot = ref<{
  fileCount: number;
  indexedCount: number;
  medicationsVerified: boolean;
  summaryVerified: boolean;
} | null>(null);
/** [AUTH] Whether the DO GenAI agent exists for the local userId (null = not yet checked). */
const welcomeAgentExists = ref<boolean | null>(null);
/** [AUTH] Cloud file count for the local userId from CouchDB (null = not yet checked). */
const welcomeCloudFileCount = ref<number | null>(null);
/** [AUTH] Saved file count (excluding References) for the local userId (null = not yet checked). */
const welcomeSavedFileCount = ref<number | null>(null);
/** [AUTH] Whether KB exists for the local userId. */
const welcomeKbExists = ref<boolean | null>(null);
/** [AUTH] Whether agent is linked to KB. */
const welcomeAgentLinkedToKb = ref<boolean | null>(null);
/** [AUTH] Whether wizard is complete (verified patient summary). */
const welcomeWizardComplete = ref<boolean | null>(null);

/** Discovered users whose cloud status is 'restore' (account needs restoring). */
const restorableUsers = computed(() =>
  discoveredUsers.value.filter(du => welcomeUserCloudStatus.value[du.userId] === 'restore')
);

/** [AUTH] Classify welcome into New / Local / Cloud for status line and copy (USER_AUTH.md §1–2). */
const welcomeUserType = computed(() => {
  const localId = welcomeLocalUserId.value;
  const ws = welcomeStatus.value;
  const cookieUserId = ws.tempCookieUserId;
  const cookieHasPasskey = ws.tempCookieHasPasskey;
  const localHasPasskey = welcomeLocalHasPasskey.value;
  if (!localId && !cookieUserId) return 'new' as const;
  if (cookieUserId && cookieHasPasskey) return 'cloud' as const;
  if (cookieUserId && !cookieHasPasskey) return 'local' as const;
  if (localId && localHasPasskey === true) return 'cloud' as const;
  if (localId) return 'local' as const;
  return 'new' as const;
});

/** Per-user cloud status for Welcome page cards: 'loading' | 'ready' | 'restore' */
const welcomeUserCloudStatus = ref<Record<string, 'loading' | 'ready' | 'restore'>>({});

/** Check cloud status for all discovered users (called from loadWelcomeStatus). */
const checkAllUserCloudStatus = async () => {
  const users = discoveredUsers.value;
  if (users.length === 0) return;
  await loadEdition(); // readiness depends on the edition (below)
  // Set all to loading initially
  const statusMap: Record<string, 'loading' | 'ready' | 'restore'> = {};
  for (const u of users) statusMap[u.userId] = 'loading';
  welcomeUserCloudStatus.value = { ...statusMap };
  // Check each user in parallel
  await Promise.all(users.map(async (u) => {
    try {
      const resp = await fetch(`/api/agent-exists?userId=${encodeURIComponent(u.userId)}`);
      if (resp.ok) {
        const data = await resp.json();
        // Full edition: ready once the agent + endpoint exist (anything else
        // is wizard continuation). Personal AS edition: ready whenever the
        // cloud account exists — the setup checklist covers what's missing,
        // including an agent that isn't ready yet.
        const ready = isPersonalAs.value && typeof data.accountExists === 'boolean'
          ? data.accountExists
          : data.wizardComplete;
        statusMap[u.userId] = ready ? 'ready' : 'restore';
      } else {
        statusMap[u.userId] = 'restore';
      }
    } catch {
      statusMap[u.userId] = 'restore';
    }
    welcomeUserCloudStatus.value = { ...statusMap };
  }));
  void loadWelcomeActivity();
};

/** New activity per account, on its badge (counts only; utils/welcomeActivity.ts). */
const welcomeUserActivity = ref<Record<string, { total: number; text: string }>>({});
const loadWelcomeActivity = async () => {
  const next: Record<string, { total: number; text: string }> = {};
  await Promise.all(discoveredUsers.value.map(async (u) => {
    next[u.userId] = activitySummary(await fetchActivity(u.userId), readSeenMessages(u.userId));
  }));
  welcomeUserActivity.value = next;
};
// Signed in: this device keeps the account's activity token for the badge.
watch([authenticated, () => user.value?.userId], ([signedIn, uid]) => {
  if (signedIn && uid && !user.value?.isDeepLink) void rememberActivityToken(uid);
}, { immediate: true });
// On the welcome page, refresh the badges every two minutes.
let welcomeActivityTimer: ReturnType<typeof setInterval> | null = null;
watch(authenticated, (signedIn) => {
  if (welcomeActivityTimer) { clearInterval(welcomeActivityTimer); welcomeActivityTimer = null; }
  if (!signedIn) welcomeActivityTimer = setInterval(() => { void loadWelcomeActivity(); }, 2 * 60 * 1000);
}, { immediate: true });

/** Handle RESTORE on a discovered user card — uses /api/account/recreate to preserve original userId */
const handleUserCardRestore = async (du: DiscoveredUser) => {
  selectedWelcomeUserId.value = du.userId;
  setActiveUserId(du.userId);
  welcomeLocalUserId.value = du.userId;
  tempStartLoading.value = true;
  tempStartError.value = '';
  // Clear stale wizard flags from previous session to prevent My Lists auto-reload loop
  // and stale agent timer from persisting across restore attempts
  try {
    sessionStorage.removeItem('autoProcessInitialFile');
    sessionStorage.removeItem('wizardMyListsAuto');
    sessionStorage.removeItem(`wizard_agent_setup_started_${du.userId}`);
  } catch { /* ignore */ }
  try {
    // Step 1: Read local state FIRST — must happen while we're still in the user
    // gesture context (clicking RESTORE). Chrome's File System Access API only
    // allows requestPermission() during a user gesture, and awaiting a network
    // fetch exhausts that gesture window.
    let localState: MaiaState | null = null;
    if (localFolderHandle.value) {
      const { readStateFile } = await import('./utils/localFolder');
      localState = await readStateFile(localFolderHandle.value);
    }
    if (!localState && du.userId) {
      try {
        // requestWrite: true — we're inside the user gesture (RESTORE click)
        const result = await readStateFileByUserId(du.userId, { requestWrite: true });
        if (result) {
          localState = result.state;
          localFolderHandle.value = result.handle;
        } else {
        }
      } catch (e) {
      }
    }
    // If still no state, try prompting the user to pick their folder
    if (!localState && !localFolderHandle.value) {
      try {
        const { pickLocalFolder, readStateFile: readState } = await import('./utils/localFolder');
        const picked = await pickLocalFolder(du.userId);
        if (picked?.conflict?.severity === 'block') {
          // Selected a folder that is another account's MAIA home — refuse.
          // (A 'warn' is expected when restoring into an existing folder, so
          // only 'block' — a different account's state file — stops us here.)
          $q.notify({ type: 'negative', message: picked.conflict.message, timeout: 9000 });
        } else if (picked) {
          localFolderHandle.value = picked.handle;
          localFolderName.value = picked.folderName;
          localState = await readState(picked.handle);
        }
      } catch (e) {
      }
    }

    // Validate folder ownership via .webloc matches the userId being restored
    if (localState && localFolderHandle.value) {
      try {
        const weblocOwner = await scanWeblocOwner(localFolderHandle.value);
        if (weblocOwner && weblocOwner.userId && weblocOwner.userId !== du.userId) {
          console.warn(`[RESTORE] Folder owner mismatch: folder=${weblocOwner.userId} restore=${du.userId}`);
          if ($q && typeof $q.notify === 'function') {
            $q.notify({
              type: 'warning',
              message: `This folder belongs to ${weblocOwner.displayName || weblocOwner.userId}, not ${du.userId}. Cannot restore from a mismatched folder.`,
              timeout: 7000
            });
          }
          localState = null;
        }
      } catch { /* .webloc unreadable — proceed with caution */ }
    }

    if (!localState) {
      const snapshot = await getUserSnapshot(du.userId);
      if (snapshot) {
        localState = {
          version: 1,
          userId: du.userId,
          displayName: du.displayName,
          updatedAt: snapshot.updatedAt || new Date().toISOString(),
          files: Array.isArray(snapshot.fileStatusSummary) ? snapshot.fileStatusSummary.map((f: any) => ({
            fileName: f.fileName, bucketKey: f.bucketKey, cloudStatus: f.chipStatus
          })) : undefined,
          currentMedications: snapshot.currentMedications || null,
          patientSummary: snapshot.patientSummary || null,
          savedChats: snapshot.savedChats || undefined,
          currentChat: snapshot.currentChat || undefined
        };
      } else {
      }
    }

    // Bail out early if there's nothing to restore
    if (!localState) {
      console.warn(`[RESTORE] No local state found — cannot proceed with restore`);
      if ($q && typeof $q.notify === 'function') {
        $q.notify({ type: 'warning', message: 'No local backup found. Please use GET STARTED to set up your account.', timeout: 5000 });
      }
      tempStartLoading.value = false;
      return;
    }

    // Step 2: Recreate the user doc (now we know we have local state to restore)
    const recreateResp = await fetch('/api/account/recreate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: du.userId, displayName: du.displayName })
    });
    const recreateData = await recreateResp.json();
    if (!recreateResp.ok || !recreateData.authenticated) {
      throw new Error(recreateData.message || recreateData.error || 'Failed to recreate account');
    }
    suppressWizard.value = true; // Prevent ChatInterface from polling agent-setup-status during restore
    restoreWizardKbName.value = recreateData.kbName || null;
    setAuthenticatedUser(recreateData.user, null);

    // Cloud health check
    try {
      const healthResp = await fetch(`/api/cloud-health?userId=${encodeURIComponent(du.userId)}`, { credentials: 'include' });
      if (healthResp.ok) {
        const health = await healthResp.json();
        cloudHealthDetails.value = health.details || null;
      }
    } catch {
      cloudHealthDetails.value = {
        database: { ok: true },
        agent: { ok: false, error: 'Not deployed' },
        knowledgeBase: { ok: false, error: 'Not created' },
        spacesFiles: { ok: false, error: 'No files' }
      };
    }

    // Launch RestoreWizard (localState is guaranteed non-null at this point)
    restoreWizardLocalState.value = localState;
    if (du.userId) setRestoreActive(du.userId, 'welcome');
    showRestoreWizard.value = true;
  } catch (error) {
    tempStartError.value = error instanceof Error ? error.message : 'Restore failed';
  } finally {
    tempStartLoading.value = false;
  }
};

/** [AUTH] New client = no local backup and no temp cookie. */
const isNewClient = computed(() => !welcomeLocalUserId.value && !welcomeStatus.value.tempCookieUserId);

/** [MULTI-USER] Users discovered from IndexedDB folder handles + .webloc scan. */
const discoveredUsers = ref<DiscoveredUser[]>([]);
/** [MULTI-USER] Currently selected userId in the Welcome page selector. */
const selectedWelcomeUserId = ref<string | null>(null);

/** Refresh discoveredUsers from IndexedDB + .webloc scan. */
const refreshDiscoveredUsers = async () => {
  discoveredUsers.value = await discoverUsers();
  // Auto-select: active user, or first discovered user
  if (!selectedWelcomeUserId.value || !discoveredUsers.value.some(u => u.userId === selectedWelcomeUserId.value)) {
    selectedWelcomeUserId.value = getActiveUserId() || discoveredUsers.value[0]?.userId || null;
  }
};

/** When user switches in the multi-user toggle, reload welcome status for that user. */
/** Add family member: explain the ground rules (separate records folder per
 *  person), then send them through the SAME GET STARTED checklist as any new
 *  user — the old flow jumped straight to account creation, bypassing the
 *  required checks (private computer, verified email, Trustee). */
const addingFamilyMember = ref(false);
const showAddFamilyDialog = ref(false);
const handleAddFamilyMember = () => {
  showAddFamilyDialog.value = true;
};
const confirmAddFamilyMember = () => {
  showAddFamilyDialog.value = false;
  // Clear the resumed-user context so GET STARTED creates a NEW account
  // instead of resuming the existing one on this device.
  addingFamilyMember.value = true;
  welcomeLocalUserId.value = null;
  selectedWelcomeUserId.value = null;
  welcomeStatus.value = {};
  void nextTick(() => {
    document.querySelector('.wf-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
};

/** [PHASE 4] Confirmation dialog for new account creation */
const showNewAccountConfirmDialog = ref(false);
const newAccountConfirmMessage = ref('');
const pendingNewAccountCallback = ref<(() => void) | null>(null);

/** [AUTH] userId to show in More Choices heading (cookie or local). */
const welcomeDisplayUserId = computed(() => welcomeStatus.value.tempCookieUserId || welcomeLocalUserId.value || '');

/** Confirmation dialog title for More Choices delete actions. */
const moreChoicesConfirmTitle = computed(() => {
  const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
  if (moreChoicesConfirmKind.value === 'delete-cloud') return uid ? `Delete Cloud Account for ${uid}` : 'Delete Cloud Account';
  if (moreChoicesConfirmKind.value === 'delete-local') return uid ? `Delete Local Storage for ${uid}` : 'Delete Local Storage';
  return 'Confirm';
});
/** Confirmation dialog message for More Choices delete actions. */
const moreChoicesConfirmMessage = computed(() => {
  const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
  if (moreChoicesConfirmKind.value === 'delete-cloud') {
    const isCloudOrAuthenticated = welcomeUserType.value === 'cloud' || !!user.value?.userId;
    if (isCloudOrAuthenticated) {
      return 'You can keep a local backup on this device (account can be recovered later) or delete the cloud account and local backup.';
    }
    return uid
      ? `This will permanently delete the cloud account for ${uid}. This device's local backup will remain until you delete it.`
      : 'This will permanently delete your cloud account.';
  }
  if (moreChoicesConfirmKind.value === 'delete-local') {
    return uid
      ? `This will remove the local backup for ${uid} from this device. The cloud account (if any) is not affected.`
      : 'This will remove the local backup from this device.';
  }
  return '';
});
const moreChoicesConfirmUserId = ref<string | null>(null);

/** [AUTH] Load welcome-status and localStorage for status line and branching. */
const loadWelcomeStatus = async () => {
  await refreshDiscoveredUsers();
  // Check cloud status for all discovered users (parallel, non-blocking)
  void checkAllUserCloudStatus();
  // Use selected user from multi-user selector, fall back to active user
  welcomeLocalUserId.value = selectedWelcomeUserId.value || getActiveUserId();
  welcomeLocalSnapshot.value = null;
  welcomeLocalHasPasskey.value = null;
  welcomeAgentExists.value = null;
  welcomeCloudFileCount.value = null;
  welcomeSavedFileCount.value = null;
  welcomeKbExists.value = null;
  welcomeAgentLinkedToKb.value = null;
  welcomeWizardComplete.value = null;
  const localId = welcomeLocalUserId.value;
  if (localId) {
    try {
      const [snapshot, passkeyRes, agentRes] = await Promise.all([
        getUserSnapshot(localId),
        fetch(`/api/passkey/check-user?userId=${encodeURIComponent(localId)}`, { credentials: 'include' }),
        fetch(`/api/agent-exists?userId=${encodeURIComponent(localId)}`)
      ]);
      if (passkeyRes.ok) {
        const passkeyData = await passkeyRes.json();
        welcomeLocalHasPasskey.value = !!passkeyData.hasPasskey;
      }
      if (agentRes.ok) {
        const agentData = await agentRes.json();
        welcomeAgentExists.value = !!agentData?.exists;
        welcomeCloudFileCount.value = agentData?.cloudFileCount ?? null;
        welcomeSavedFileCount.value = agentData?.savedFileCount ?? null;
        welcomeKbExists.value = agentData?.kbExists ?? null;
        welcomeAgentLinkedToKb.value = agentData?.agentLinkedToKb ?? null;
        welcomeWizardComplete.value = agentData?.wizardComplete ?? null;
      } else {
        console.warn(`[WELCOME] agent-exists call failed: ${agentRes.status}`);
        welcomeAgentExists.value = false;
      }
      // Prefer local folder maia-state.json (most accurate after sign-out), fall back to IndexedDB
      let localFileCount = 0;
      let localIndexedCount = 0;
      let localMedsVerified = false;
      let localSummaryVerified = false;
      let localWizardComplete = false;
      let foundLocalState = false;
      // Try active folder handle first, then try reconnecting stored handle (queryPermission only, no gesture)
      let folderHandle = localFolderHandle.value;
      if (!folderHandle && localId) {
        try {
          const result = await readStateFileByUserId(localId);
          if (result) {
            folderHandle = result.handle;
            // Also populate localFolderHandle so subsequent operations can use it
            localFolderHandle.value = result.handle;
          }
        } catch {
          // Not available without gesture, will fall back to IndexedDB
        }
      }
      if (folderHandle) {
        try {
          const { readStateFile } = await import('./utils/localFolder');
          const folderState = await readStateFile(folderHandle);
          if (folderState) {
            foundLocalState = true;
            localFileCount = Array.isArray(folderState.files) ? folderState.files.length : 0;
            localIndexedCount = Array.isArray(folderState.files) ? folderState.files.filter(f => f.cloudStatus === 'indexed').length : 0;
            localMedsVerified = !!(folderState.currentMedications != null && String(folderState.currentMedications).trim() !== '');
            localSummaryVerified = !!(folderState.patientSummary != null && String(folderState.patientSummary).trim() !== '');
            localWizardComplete = localMedsVerified && localSummaryVerified;
          }
        } catch (e) {
          console.warn('[WELCOME] Failed to read local folder state:', e);
        }
      }
      if (!foundLocalState && snapshot) {
        const fileStatusSummary = snapshot.fileStatusSummary || snapshot.files || [];
        localFileCount = Array.isArray(fileStatusSummary) ? fileStatusSummary.length : 0;
        localIndexedCount = Array.isArray(snapshot.fileStatusSummary)
          ? snapshot.fileStatusSummary.filter((f: any) => f?.chipStatus === 'indexed').length
          : 0;
        localMedsVerified = !!(snapshot.currentMedications != null && String(snapshot.currentMedications).trim() !== '');
        localSummaryVerified = !!(snapshot.patientSummary != null && String(snapshot.patientSummary).trim() !== '');
        foundLocalState = true;
      }
      // If folder/IndexedDB reads failed, check if a stored folder handle exists
      // (doesn't need permission) — the user can re-grant via RESTORE click
      if (!foundLocalState && localId) {
        try {
          const { hasStoredHandle } = await import('./utils/localFolder');
          if (await hasStoredHandle(localId)) {
            foundLocalState = true;
          }
        } catch { /* ignore */ }
      }
      if (foundLocalState) {
        welcomeLocalSnapshot.value = {
          fileCount: localFileCount,
          indexedCount: localIndexedCount,
          medicationsVerified: localMedsVerified,
          summaryVerified: localSummaryVerified
        };
        // If cloud says wizard incomplete but local folder says it was complete, trust local
        if (localWizardComplete && welcomeWizardComplete.value === false) {
          welcomeWizardComplete.value = true;
        }
      } else {
      }
    } catch (err) {
      console.warn('[WELCOME] loadWelcomeStatus error:', err);
      welcomeLocalSnapshot.value = null;
    }
  }
  try {
    const res = await fetch('/api/welcome-status', { credentials: 'include' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.authenticated && data.userId) return;
    welcomeStatus.value = {
      tempCookieUserId: data.tempCookieUserId || undefined,
      tempCookieHasPasskey: data.tempCookieHasPasskey,
      cloudFileCount: data.cloudFileCount,
      cloudIndexedCount: data.cloudIndexedCount
    };
    // Personal AS edition: this browser's own account (its signed cookie)
    // is always offered as the way back, even when no local snapshot or
    // folder remembers it.
    await loadEdition();
    const cookieId = data.tempCookieUserId;
    if (isPersonalAs.value && cookieId && !discoveredUsers.value.some((u) => u.userId === cookieId)) {
      discoveredUsers.value = [...discoveredUsers.value, { userId: cookieId, displayName: cookieId, folderName: '', hasPermission: false }];
      void checkAllUserCloudStatus();
    }
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[AUTH] welcome-status failed:', e);
    }
  }
};

const $q = useQuasar();

const setAuthenticatedUser = (userData: any, deepLink: DeepLinkInfo | null = null) => {
  if (!userData) return;
  const normalizedUser: User = {
    userId: userData.userId,
    displayName: userData.displayName || userData.userId,
    isDeepLink: !!userData.isDeepLink,
    isTemporary: !!userData.isTemporary,
    isAdmin: !!userData.isAdmin,
    deepLinkInfo: userData.deepLinkInfo || null
  };

  user.value = normalizedUser;
  authenticated.value = true;
  showAuth.value = false;
  isDeepLinkUser.value = !!normalizedUser.isDeepLink;

  // Update window title to include user ID
  if (typeof document !== 'undefined') {
    document.title = `MAIA for ${normalizedUser.userId}`;
  }

  // Check if user is on /admin but is not an admin - redirect to root
  if (typeof window !== 'undefined') {
    const isAdminPage = window.location.pathname === '/admin';
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    
    // In production (non-localhost), redirect away from /admin after authentication
    // This prevents new users from seeing the admin page after registration
    // The backend will enforce admin access if they try to access admin routes
    if (normalizedUser.isAdmin) {
      showAdminPage.value = true;
      if (!isAdminPage) {
        window.history.replaceState({}, '', '/admin');
      }
    } else if (isAdminPage && !isLocalhost && !normalizedUser.isAdmin) {
      // Redirect to root - backend will enforce admin access if needed
      window.history.replaceState({}, '', '/');
      showAdminPage.value = false;
    }
  }

  if (isDeepLinkUser.value) {
    const sessionInfo = userData.deepLinkInfo || {};
    const resolvedShareId = (deepLink && deepLink.shareId) || sessionInfo.activeShareId || deepLinkShareId.value || (Array.isArray(sessionInfo.shareIds) ? sessionInfo.shareIds[0] : null) || null;
    const resolvedChatId = (deepLink && deepLink.chatId) || sessionInfo.chatId || null;
    if (resolvedShareId) {
      deepLinkShareId.value = resolvedShareId;
    }
    deepLinkInfo.value = {
      shareId: resolvedShareId,
      chatId: resolvedChatId
    };
    showDeepLinkAccess.value = false;
  } else {
    deepLinkInfo.value = deepLink;
  }

  // Track active user (skip deep-link users)
  if (!normalizedUser.isDeepLink) {
    setActiveUserId(normalizedUser.userId);
  }
};

const onPasskeyAuthCancelled = () => {
  showAuth.value = false;
  welcomeBackPasskeyUserId.value = null;
  pendingAccountAction.value = null;
};

const closeOtherAccountOptions = () => {
  showOtherAccountOptionsDialog.value = false;
};

const openPasskeyFromOtherOptions = () => {
  showOtherAccountOptionsDialog.value = false;
  passkeyPrefillUserId.value = null;
  passkeyPrefillAction.value = null;
  showAuth.value = true;
};

/** Open confirmation for Delete Cloud Account; if no userId, require passkey first. */
const onMoreChoicesDeleteCloud = () => {
  const uid = welcomeDisplayUserId.value;
  if (!uid) {
    pendingAccountAction.value = 'confirm-delete-cloud';
    showOtherAccountOptionsDialog.value = false;
    passkeyPrefillUserId.value = null;
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
    return;
  }
  if (welcomeUserType.value === 'cloud') {
    moreChoicesConfirmUserId.value = uid;
    moreChoicesConfirmKind.value = 'delete-cloud';
    showMoreChoicesConfirmDialog.value = true;
    showOtherAccountOptionsDialog.value = false;
    return;
  }
  if (welcomeUserType.value === 'local') {
    moreChoicesConfirmUserId.value = uid;
    moreChoicesConfirmKind.value = 'delete-cloud';
    showMoreChoicesConfirmDialog.value = true;
    showOtherAccountOptionsDialog.value = false;
    return;
  }
  showOtherAccountOptionsDialog.value = false;
  passkeyPrefillUserId.value = uid || null;
  pendingAccountAction.value = 'confirm-delete-cloud';
  passkeyPrefillAction.value = 'signin';
  showAuth.value = true;
};

/** Open confirmation for Delete Local Storage. */
const onMoreChoicesDeleteLocal = () => {
  const uid = welcomeDisplayUserId.value;
  if (!uid) return;
  moreChoicesConfirmUserId.value = uid;
  moreChoicesConfirmKind.value = 'delete-local';
  showMoreChoicesConfirmDialog.value = true;
  showOtherAccountOptionsDialog.value = false;
};

const closeMoreChoicesConfirm = () => {
  showMoreChoicesConfirmDialog.value = false;
  moreChoicesConfirmKind.value = null;
  moreChoicesConfirmUserId.value = null;
};

const confirmDeleteCloudKeepLocal = () => {
  closeMoreChoicesConfirm();
  pendingAccountAction.value = 'backup-and-delete';
  if (user.value?.userId) {
    void runPendingAccountClosure();
  } else {
    const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
    passkeyPrefillUserId.value = uid || null;
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
  }
};
const confirmDeleteCloudAndLocal = () => {
  closeMoreChoicesConfirm();
  pendingAccountAction.value = 'delete-only';
  if (user.value?.userId) {
    void runPendingAccountClosure();
  } else {
    const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
    passkeyPrefillUserId.value = uid || null;
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
  }
};
const confirmDeleteCloudOnly = async () => {
  const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
  closeMoreChoicesConfirm();
  if (welcomeUserType.value === 'local' && uid) {
    showOtherAccountOptionsDialog.value = false;
    tempStartLoading.value = true;
    tempStartError.value = '';
    try {
      const res = await fetch('/api/temporary/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ userId: uid })
      });
      const data = await res.json();
      if (!res.ok || !data.authenticated || !data.user) throw new Error(data.message || data.error || 'Could not restore session');
      setAuthenticatedUser(data.user, null);
      // Save local snapshot before deleting cloud resources
      await saveLocalSnapshot(null);
      const response = await fetch('/api/self/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ userId: uid })
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete account');
      }
      await clearUserSnapshot(uid);
      await performSignOut();
      void loadWelcomeStatus();
    } catch (e) {
      tempStartError.value = e instanceof Error ? e.message : 'Failed';
      if (typeof console !== 'undefined' && console.warn) console.warn('[AUTH] Delete cloud failed:', e);
    } finally {
      tempStartLoading.value = false;
    }
    return;
  }
  passkeyPrefillUserId.value = uid || null;
  pendingAccountAction.value = 'delete-only';
  passkeyPrefillAction.value = 'signin';
  showAuth.value = true;
};

const confirmDeleteLocalStorage = async () => {
  const uid = moreChoicesConfirmUserId.value || welcomeDisplayUserId.value;
  closeMoreChoicesConfirm();
  if (!uid) return;
  try {
    await clearUserSnapshot(uid);
    // Clear the httpOnly temp-user cookie via server so the welcome screen resets
    await fetch('/api/auth/clear-temp-cookie', { method: 'POST', credentials: 'include' }).catch(() => {});
    void loadWelcomeStatus();
  } catch (e) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[AUTH] Clear local snapshot failed:', e);
    if (typeof $q?.notify === 'function') {
      $q.notify({ type: 'negative', message: 'Failed to clear local storage', timeout: 3000 });
    }
  }
};

const runPendingAccountClosure = async () => {
  const action = pendingAccountAction.value;
  pendingAccountAction.value = null;
  showAuth.value = false;
  if (!user.value?.userId) return;
  try {
    if (action === 'backup-and-delete') {
      await saveLocalSnapshot(null);
      await fetch('/api/account/dormant', { method: 'POST', credentials: 'include' });
      await performSignOut();
    } else if (action === 'delete-only') {
      // Save local snapshot before destroying cloud resources
      await saveLocalSnapshot(null);
      const userIdToDelete = user.value.userId;
      bufferLogEvent({ event: 'account-delete-started', userId: userIdToDelete });
      const response = await fetch('/api/self/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ userId: userIdToDelete })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        bufferLogEvent({ event: 'account-delete-failed', userId: userIdToDelete, error: data.error || `HTTP ${response.status}` });
        throw new Error(data.error || 'Failed to delete account');
      }
      // The userDoc (and its provisioningLog) is now gone; buffer what was
      // deleted so maia-log can still show it (bufferLogEvent survives destroy).
      const d = data.details || {};
      bufferLogEvent({
        event: 'account-deleted',
        userId: userIdToDelete,
        spacesDeleted: !!d.spacesDeleted,
        filesDeleted: d.filesDeleted || 0,
        kbDeleted: !!d.kbDeleted,
        agentDeleted: !!d.agentDeleted,
        chatsDeleted: d.chatsDeleted || 0,
        deepLinkUsersDeleted: d.deepLinkUsersDeleted || 0,
        groupsLeft: d.groupsLeft || 0,
        errors: Array.isArray(d.errors) ? d.errors.length : 0
      });
      await clearUserSnapshot(userIdToDelete);
      await performSignOut();
    }
  } catch (error) {
    console.error('Account closure error:', error);
    if (typeof window !== 'undefined' && $q?.notify) {
      $q.notify({
        type: 'negative',
        message: error instanceof Error ? error.message : 'Account closure failed',
        timeout: 5000
      });
    }
  }
};

const handleAuthenticated = async (userData: any) => {
  // A sign-in on a phone opens the phone screen, whatever this tab chose before.
  backToPhone();
  const pending = pendingAccountAction.value;
  if (pending === 'confirm-delete-cloud') {
    setAuthenticatedUser(userData, null);
    showAuth.value = false;
    pendingAccountAction.value = null;
    moreChoicesConfirmUserId.value = userData?.userId || null;
    moreChoicesConfirmKind.value = 'delete-cloud';
    showMoreChoicesConfirmDialog.value = true;
    return;
  }
  if (pending) {
    setAuthenticatedUser(userData, null);
    void runPendingAccountClosure();
    return;
  }
  const pendingDeepLink =
    deepLinkShareId.value
      ? { shareId: deepLinkShareId.value, chatId: null }
      : null;
  setAuthenticatedUser(userData, pendingDeepLink);
  // This device remembers the MAIA that signed in, so its next sign-in names
  // the passkey (Phone_First_Setup.md §4, S1); and on a phone, the passkey's
  // secret from this sign-in opens or stores the folder key's copy (§6.2).
  if (userData?.userId && !userData?.isAdmin && !pendingDeepLink) {
    rememberUserId(String(userData.userId));
    if (!isChromeCapable && hasPrfSecret(String(userData.userId))) {
      void syncFolderKeyWithPasskey(String(userData.userId)).catch(() => null);
    }
  }

  // After authentication, if on /admin path (and not localhost), redirect to root
  // This fixes the issue where new users end up on /admin after registration
  if (typeof window !== 'undefined') {
    const isAdminPage = window.location.pathname === '/admin';
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    if (userData?.isAdmin) {
      showAdminPage.value = true;
      if (!isAdminPage) {
        window.history.replaceState({}, '', '/admin');
      }
      return; // skip health check for admins
    } else if (isAdminPage && !isLocalhost && !userData?.isAdmin) {
      // Redirect to root after a brief delay to ensure state is updated
      setTimeout(() => {
        window.location.href = '/';
      }, 100);
    }
  }

  // Cloud health check — verify all resources are still available
  if (userData?.userId && !userData?.isAdmin && !pendingDeepLink) {
    try {
      const healthResp = await fetch(
        `/api/cloud-health?userId=${encodeURIComponent(userData.userId)}`,
        { credentials: 'include' }
      );
      if (healthResp.ok) {
        const health = await healthResp.json();
        if (!health.healthy) {
          console.warn('[cloud-health] Resources missing:', health.details);
          cloudHealthDetails.value = health.details;
          showCloudHealthDialog.value = true;
        }
      }
    } catch (e) {
      console.warn('[cloud-health] Health check failed:', e);
      // Don't block sign-in if health check itself fails
    }
  }

  // Phase 5: Detect passkey-only session (no local folder on this device)
  if (userData?.hasPasskey || userData?.credentialID) {
    passkeyWithoutFolder.value = !localFolderHandle.value;
    // Prompt to connect a local folder if one isn't already connected
    // Check if this user has a stored folder handle in IndexedDB
    if (!localFolderHandle.value && typeof window !== 'undefined') {
      try {
        const result = await readStateFileByUserId(userData.userId);
        if (result) {
          localFolderHandle.value = result.handle;
          localFolderName.value = result.handle.name;
          passkeyWithoutFolder.value = false;
        } else {
          showConnectFolderDialog.value = true;
        }
      } catch {
        showConnectFolderDialog.value = true;
      }
    }
  }
};

const handleDeepLinkAuthenticated = (payload: { user: User; deepLinkInfo: DeepLinkInfo }) => {
  setAuthenticatedUser({ ...payload.user, isDeepLink: true, deepLinkInfo: payload.deepLinkInfo }, payload.deepLinkInfo);
  showDeepLinkAccess.value = false;
  deepLinkLoading.value = false;
  deepLinkError.value = '';
};

const handlePasskeyAuthenticated = (userData: any) => {
  showPasskeyDialog.value = false;
  handleAuthenticated(userData);
};

const resetAuthState = () => {
  authenticated.value = false;
  user.value = null;
  isDeepLinkUser.value = false;
  deepLinkInfo.value = null;
  showAuth.value = false;
  passkeyPrefillUserId.value = null;
  passkeyPrefillAction.value = null;
  welcomeBackPasskeyUserId.value = null;
  pendingAccountAction.value = null;
  showPasskeyDialog.value = false;
  showDeepLinkAccess.value = !!deepLinkShareId.value;
  showMoreChoicesConfirmDialog.value = false;
  moreChoicesConfirmKind.value = null;
  moreChoicesConfirmUserId.value = null;

  if (typeof document !== 'undefined') {
    document.title = DEFAULT_TITLE;
  }
  void loadWelcomeStatus();
};

const saveLocalSnapshot = async (snapshot?: SignOutSnapshot | null) => {
  if (!user.value?.userId || user.value.isDeepLink || sharedComputerMode.value) return;
  try {
    // Fetch all user data in parallel (v2: also fetch agent instructions)
    const uid = encodeURIComponent(user.value.userId);
    const [filesResponse, chatsResponse, statusResponse, summaryResponse, instrResponse, listsResponse] = await Promise.all([
      fetch(`/api/user-files?userId=${uid}`, { credentials: 'include' }),
      fetch(`/api/user-chats?userId=${uid}`, { credentials: 'include' }),
      fetch(`/api/user-status?userId=${uid}`, { credentials: 'include' }),
      fetch(`/api/patient-summary?userId=${uid}`, { credentials: 'include' }),
      fetch(`/api/agent-instructions?userId=${uid}`, { credentials: 'include' }).catch(() => null),
      fetch('/api/files/lists/markdown', { credentials: 'include' }).catch(() => null)
    ]);

    const files = filesResponse.ok ? await filesResponse.json() : null;
    const savedChats = chatsResponse.ok ? await chatsResponse.json() : null;
    const status = statusResponse.ok ? await statusResponse.json() : null;
    const summary = summaryResponse.ok ? await summaryResponse.json() : null;
    const instrData = instrResponse && instrResponse.ok ? await instrResponse.json() : null;
    const listsData = listsResponse && listsResponse.ok ? await listsResponse.json() : null;
    const filesList = Array.isArray(files?.files) ? files.files : [];
    const indexedSet = new Set(Array.isArray(files?.indexedFiles) ? files.indexedFiles : []);
    const kbName = files?.kbName || null;
    const fileStatusSummary = filesList.map((file: any) => {
      const bucketKey = file.bucketKey || '';
      const kbFolderPrefix = kbName ? `${user.value?.userId}/${kbName}/` : null;
      const inKnowledgeBase = kbFolderPrefix
        ? (file.bucketKey || '').startsWith(kbFolderPrefix)
        : false;
      let chipStatus: 'indexed' | 'pending' | 'not_in_kb' = 'not_in_kb';
      if (inKnowledgeBase && indexedSet.has(bucketKey)) {
        chipStatus = 'indexed';
      } else if (inKnowledgeBase && !indexedSet.has(bucketKey)) {
        chipStatus = 'pending';
      }
      return {
        fileName: file.fileName,
        bucketKey,
        chipStatus
      };
    });

    await saveUserSnapshot({
      user: {
        userId: user.value.userId,
        displayName: user.value.displayName,
        isTemporary: user.value.isTemporary,
        isAdmin: user.value.isAdmin
      },
      files,
      savedChats,
      currentChat: snapshot?.currentChat || null,
      currentMedications: status?.currentMedications || null,
      initialFile: status?.initialFile || null,
      fileStatusSummary,
      patientSummary: summary?.summary || null
    });

    // Also save to local folder if connected (v2 state file).
    if (localFolderHandle.value && user.value?.userId) {
      try {
        const now = new Date().toISOString();
        const indexedCount = filesList.filter((f: any) => indexedSet.has(f.bucketKey || '')).length;
        // Read existing local state so we don't overwrite good data with empty cloud responses
        let existingState: MaiaState | null = null;
        try {
          const { readStateFile } = await import('./utils/localFolder');
          existingState = await readStateFile(localFolderHandle.value);
        } catch { /* first time, no existing state */ }

        // Phase 1 of the local-first redesign: fetch the full userDoc and
        // a folder inventory so the snapshot is a complete backup, not a
        // hand-picked mirror. See Documentation/NewRestore.md.
        // Falls through gracefully if the endpoint is unreachable (older
        // server, network glitch); the legacy v1 fields below still write.
        // INVARIANT: never downgrade the backup. If the fresh fetch fails
        // (typically a 401 because this runs during sign-out / cloud
        // destroy when the session is already torn down), reuse the
        // userDoc already in the existing maia-state.json. A transient
        // auth failure must never turn a good v2 backup into a v1 one —
        // that clobber was the root cause of "Restore lost everything".
        let fullUserDoc: Record<string, any> | null = null;
        let fetchOk = false;
        try {
          const docRes = await fetch('/api/user-doc/full', { credentials: 'include' });
          if (docRes.ok) {
            const docPayload = await docRes.json();
            fullUserDoc = docPayload?.userDoc || null;
            fetchOk = !!fullUserDoc;
          }
        } catch { /* fall back to existing below */ }
        if (!fullUserDoc && existingState?.userDoc) {
          fullUserDoc = existingState.userDoc;
          console.warn('[saveLocalSnapshot] userDoc fetch failed — preserving existing v2 backup (no downgrade)');
        }
        void fetchOk;
        // Folder inventory (what files are physically in the folder right
        // now). Used by Restore to diff against userDoc.files and detect
        // files the user added or removed in Finder while signed out.
        let folderInventory: Array<{ name: string; size?: number; mtime?: number }> = [];
        try {
          const { listFolderFiles, isMaiaGeneratedFile } = await import('./utils/localFolder');
          const folderEntries = await listFolderFiles(localFolderHandle.value);
          folderInventory = folderEntries
            .filter(f => !isMaiaGeneratedFile(f.name))
            .map(f => ({ name: f.name, size: f.size, mtime: f.lastModified }));
        } catch (e) {
          console.warn('[saveLocalSnapshot] folder scan failed:', e);
        }

        const state: MaiaState = {
          // ── v2 fields (the actual backup) ─────────────────────────
          schemaVersion: fullUserDoc ? 2 : 1,
          userDoc: fullUserDoc || undefined,
          folder: { files: folderInventory },
          // ── v1 legacy fields (kept for one release for back-compat) ─
          version: 2,
          userId: user.value.userId,
          displayName: user.value.displayName,
          updatedAt: now,
          exportedAt: now,
          files: filesList.length > 0 ? filesList.map((f: any) => {
            const bk = f.bucketKey || '';
            const kbPrefix = kbName ? `${user.value?.userId}/${kbName}/` : null;
            const inKB = kbPrefix ? bk.startsWith(kbPrefix) : false;
            let cs: 'indexed' | 'pending' | 'not_in_kb' | 'uploaded' = 'not_in_kb';
            if (inKB && indexedSet.has(bk)) cs = 'indexed';
            else if (inKB) cs = 'pending';
            return {
              fileName: f.fileName,
              size: f.fileSize,
              cloudStatus: cs,
              bucketKey: bk,
              // Preserve Apple Health designation across the round-trip.
              // Detection is content-based (PDF first-page footer) and
              // happens during Setup — this is just persisting the result.
              ...(f.isAppleHealth ? { isAppleHealth: true } : {})
            };
          }) : existingState?.files || [],
          currentMedications: (status?.currentMedications && status.currentMedications.trim()) ? status.currentMedications : (existingState?.currentMedications || null),
          patientSummary: (summary?.summary && summary.summary.trim()) ? summary.summary : (existingState?.patientSummary || null),
          savedChats: (savedChats?.chats?.length || savedChats?.length) ? savedChats : (existingState?.savedChats || undefined),
          currentChat: snapshot?.currentChat || existingState?.currentChat || undefined,
          agentInstructions: (instrData?.instructions && instrData.instructions.trim()) ? instrData.instructions : (existingState?.agentInstructions || null),
          listsMarkdown: (listsData?.hasMarkdown && listsData?.markdown) ? listsData.markdown : (existingState?.listsMarkdown || null),
          kbStats: indexedCount > 0
            ? { fileCount: indexedCount, tokenCount: files?.tokenCount || 0 }
            : existingState?.kbStats || { fileCount: 0, tokenCount: 0 },
          // Derive wizard completion from data presence: has meds + summary + files = complete
          wizardComplete: !!(
            ((status?.currentMedications && status.currentMedications.trim()) || existingState?.currentMedications) &&
            ((summary?.summary && summary.summary.trim()) || existingState?.patientSummary)
          ),
          // Preserve provisioningLog from existing state (managed by ChatInterface.saveStateToLocalFolder)
          provisioningLog: existingState?.provisioningLog || undefined,
        };
        await writeStateFile(localFolderHandle.value, state);

        // Extract patient name for webloc shortcut
        let extractedPatientName: string | null = null;
        try {
          const folderUtils = await import('./utils/localFolder');
          extractedPatientName = typeof folderUtils.extractPatientName === 'function'
            ? folderUtils.extractPatientName(state.patientSummary)
            : null;
        } catch { /* extraction not critical */ }

        // Always update webloc shortcut at sign-out (this is the ownership marker)
        if (user.value?.userId) {
          try {
            const folderUtils = await import('./utils/localFolder');
            await folderUtils.writeWeblocFile(localFolderHandle.value, window.location.origin, {
              patientName: extractedPatientName || undefined,
              userId: user.value.userId
            });
          } catch (e: any) {
          }
        }
      } catch (e: any) {
      }
    } else {
    }
  } catch (error) {
    console.warn('Failed to save local snapshot:', error);
  }
};

/** Handle "Connect folder" button from the passkey-without-folder dialog. */
const handleConnectFolderFromDialog = async () => {
  showConnectFolderDialog.value = false;
  if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
    try {
      const handle = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
      const folderName = handle.name;
      localFolderHandle.value = handle;
      localFolderName.value = folderName;
      passkeyWithoutFolder.value = false;
      // Store the handle for future reconnection
      const { storeDirectoryHandle } = await import('./utils/localFolder');
      if (user.value?.userId) {
        await storeDirectoryHandle(user.value.userId, handle);
      }
      // Safety check: reject if folder .webloc belongs to a different user
      const weblocOwner = await scanWeblocOwner(handle);
      if (weblocOwner && weblocOwner.userId && user.value?.userId && weblocOwner.userId !== user.value.userId) {
        if ($q && typeof $q.notify === 'function') {
          $q.notify({
            type: 'warning',
            message: `This folder belongs to ${weblocOwner.displayName || weblocOwner.userId}. Please choose a different folder.`,
            timeout: 7000
          });
        }
        localFolderHandle.value = null;
        localFolderName.value = '';
        return;
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        console.warn('[AUTH] Folder picker failed:', e);
      }
    }
  }
};

/** Handle local-folder-connected event from ChatInterface. */
const handleLocalFolderConnected = async (payload: { handle: FileSystemDirectoryHandle; folderName: string }) => {
  localFolderHandle.value = payload.handle;
  localFolderName.value = payload.folderName;

  // Safety check: reject if folder .webloc belongs to a different user
  try {
    const weblocOwner = await scanWeblocOwner(payload.handle);
    if (weblocOwner && weblocOwner.userId && user.value?.userId && weblocOwner.userId !== user.value.userId) {
      console.warn(`[FOLDER] Folder "${payload.folderName}" belongs to ${weblocOwner.userId}, rejecting for ${user.value.userId}`);
      if ($q && typeof $q.notify === 'function') {
        $q.notify({
          type: 'warning',
          message: `This folder belongs to ${weblocOwner.displayName || weblocOwner.userId}. Please choose a different folder.`,
          timeout: 7000
        });
      }
      localFolderHandle.value = null;
      localFolderName.value = '';
      return;
    }
  } catch (e) {
    console.warn('[localFolder] Folder ownership check failed:', e);
  }

  // Track active user
  if (user.value?.userId) {
    setActiveUserId(user.value.userId);
  }
};

// ── Personal AS setup checklist (group_requests.md §5) ───────────────
// Replaces the full edition's setup wizard for patients in this edition.
// Every row is derived on the server (GET /api/setup-status), so a reload
// at any step resumes where the patient is.
const setupChecklist = useSetupChecklist();
const showSetupChecklist = computed(() =>
  isPersonalAs.value && authenticated.value && !!user.value?.userId
  && !user.value?.isDeepLink && !user.value?.isAdmin && !showAdminPage.value
  // Not over the patient's phone screen: setup belongs to the full app (its Full MAIA button).
  && !phoneScreen.value);

// Open the checklist after sign-in while a required step is missing, or
// while the records are being indexed (it shows the indexing's time).
watch([showSetupChecklist, () => user.value?.userId], async ([show, uid]) => {
  if (!show) { setupChecklist.reset(); return; }
  const status = await setupChecklist.refresh();
  if (status && !status.requiredDone) { setupChecklist.show(); return; }
  if (uid && (await recordsIndexProgress(uid).catch(() => null))?.state === 'running') setupChecklist.show();
}, { immediate: true });

// Back from the Workbook's records offer: "Maybe Later", indexing done, or
// Saved Files left while it runs.
const returnToSetup = () => {
  if (!showSetupChecklist.value) return;
  void setupChecklist.refresh();
  // After the click that got here (a Workbook tab) has finished, or the
  // checklist would take it as a click outside and close again.
  setTimeout(() => setupChecklist.show(), 0);
};

// A passkey was just added (or the dialog was closed): re-derive.
watch(showPasskeyDialog, (open) => { if (!open && showSetupChecklist.value) void setupChecklist.refresh(); });

// The private AI finished deploying: let the chat composer offer it.
watch(() => setupChecklist.state.status?.agent, (agent, prev) => {
  if (agent === 'ready' && prev && prev !== 'ready') void chatInterfaceRef.value?.loadProviders?.();
});

const checklistFolderBusy = ref(false);
const checklistFolderProgress = ref('');
const checklistFolderError = ref('');
/** Row 3: choose the MAIA folder. Done once maia-state.json is written. */
const checklistChooseFolder = async () => {
  const uid = user.value?.userId;
  if (!uid || checklistFolderBusy.value) return;
  checklistFolderError.value = '';
  checklistFolderBusy.value = true;
  try {
    const picked = await pickLocalFolder(uid);
    if (!picked) return; // picker cancelled
    if (picked.conflict?.severity === 'block') {
      checklistFolderError.value = picked.conflict.message;
      return;
    }
    await handleLocalFolderConnected({ handle: picked.handle, folderName: picked.folderName });
    if (localFolderHandle.value !== picked.handle) {
      checklistFolderError.value = 'That folder belongs to another MAIA account. Choose a different folder.';
      return;
    }
    try { await writeWeblocFile(picked.handle, window.location.origin, { userId: uid }); } catch { /* shortcut is optional */ }
    await saveLocalSnapshot(null);
    if (!(await readStateFile(picked.handle))) {
      checklistFolderError.value = "MAIA couldn't write to that folder. Choose another one.";
      return;
    }
    await fetch('/api/setup/folder-connected', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: uid })
    });
    // The folder key (§7): documents others add are sealed to it. A key made
    // on a phone first comes here from its passkey copy, when this sign-in
    // gave the passkey's secret, so the folder keeps that key.
    await syncFolderKeyWithPasskey(uid).catch(() => null);
    await ensureFolderKey(uid).catch(() => null);
    void syncFolderKeyWithPasskey(uid);
    // The folder's records go to MAIA now (its Apple Health export marked
    // as such, for the Patient Summary). Saved Files then shows them, and
    // offers to index them now or later.
    const records = await uploadFolderRecords(uid, (done, total) => {
      checklistFolderProgress.value = total && done < total ? `Adding the records in your folder: ${done + 1} of ${total}…` : '';
    }, { markAppleHealth: true });
    checklistFolderProgress.value = '';
    if (picked.conflict?.severity === 'warn') {
      $q.notify({ type: 'warning', message: picked.conflict.message, timeout: 8000 });
    }
    if (typeof records === 'object') {
      if (records.failed || records.tooLarge) {
        const parts = [records.failed ? `${records.failed} couldn’t be added` : '', records.tooLarge ? `${records.tooLarge} over 50 MB left out` : ''].filter(Boolean);
        $q.notify({ type: 'warning', message: `Some records in your folder weren’t added: ${parts.join('; ')}.`, timeout: 8000 });
      }
      if (records.uploaded + records.alreadyInMaia > 0) {
        setupChecklist.hide();
        void setupChecklist.refresh();
        await chatInterfaceRef.value?.offerRecordsIndexing?.();
        return;
      }
    }
    await setupChecklist.refresh();
  } catch (e) {
    console.warn('[setup] folder step failed:', e);
    checklistFolderError.value = 'Could not use that folder. Try again.';
  } finally {
    checklistFolderBusy.value = false;
    checklistFolderProgress.value = '';
  }
};

/** Row 5: open the Patient Summary in the Workbook. */
const checklistOpenSummary = () => {
  setupChecklist.hide();
  chatInterfaceRef.value?.openMyStuffTab?.('summary');
};

/** Row 4, invite-only group: the Groups tab takes an invitation link. */
const checklistOpenGroups = () => {
  setupChecklist.hide();
  chatInterfaceRef.value?.openMyStuffTab?.('groups');
};

/** Row 6: confirm the rules and turn on sharing, in Sharing Policies. */
const checklistOpenPolicies = () => {
  setupChecklist.hide();
  chatInterfaceRef.value?.openMyStuffTab?.('policies');
};

/** [WIZARD] Save state to local folder when wizard completes (so maia-state.json is current). */
const handleWizardComplete = async () => {
  try {
    await saveLocalSnapshot(null);
    // Also update the webloc NOW (don't wait for sign-out) since the patient summary is fresh
    if (localFolderHandle.value && user.value?.userId) {
      try {
        const { readStateFile, writeWeblocFile } = await import('./utils/localFolder');
        const currentState = await readStateFile(localFolderHandle.value);
        const { extractPatientName } = await import('./utils/localFolder');
        const patientName = extractPatientName(currentState?.patientSummary);
        await writeWeblocFile(localFolderHandle.value, window.location.origin, {
          patientName: patientName || undefined,
          userId: user.value.userId
        });
      } catch (e) {
        console.warn('[WIZARD-COMPLETE] Webloc update failed:', e);
      }
    }
  } catch (e) {
    console.warn('[WIZARD-COMPLETE] Failed to save local state:', e);
  }
};

/** Clean up cloud resources after TEST completes (pass or fail).
 *  The local maia-log.pdf already has all diagnostic information.
 *  Deletes agent, KB, Spaces files, user doc, sessions, and chats.
 *  Uses /api/local/delete (unauthenticated) because /api/self/delete
 *  requires a valid session which may have been destroyed during the
 *  mid-test delete→recreate cycle. */
const cleanupTestAccount = async (log: (text: string, ok?: boolean) => void) => {
  const userId = user.value?.userId;
  if (!userId) return;
  try {
    log('Cleaning up cloud resources...');
    console.log('[TEST] Cleaning up cloud resources for', userId);
    const resp = await fetch('/api/local/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId })
    });
    if (resp.ok) {
      const details = await resp.json().catch(() => ({}));
      console.log('[TEST] Cleanup complete:', details);
      log('Cloud resources cleaned up');
    } else {
      const err = await resp.json().catch(() => ({}));
      console.error('[TEST] Cleanup failed:', resp.status, err);
      log(`Cleanup partial: ${err.error || resp.status}`, false);
    }
  } catch (e: any) {
    console.error('[TEST] Cleanup error:', e);
    log(`Cleanup failed: ${e.message}`, false);
  }
};

/** Handle TEST mode: setup is complete — orchestrate Delete → Restore → Verify cycle. */
const testModeActive = ref(false);
const testSetupVerification = ref<any>(null);

const handleTestSetupComplete = async (payload: { verification: any; folderHandle: FileSystemDirectoryHandle }) => {
  const ci = chatInterfaceRef.value as any;
  if (!ci) return;
  const log = (text: string, ok = true) => ci.addTestLog(text, ok);

  testModeActive.value = true;
  testSetupVerification.value = payload.verification;

  try {
    // Step 1: Validate maia-state.json from local folder
    log('Reading maia-state.json from local folder...');
    let localState: MaiaState | null = null;
    try {
      const { readStateFile } = await import('./utils/localFolder');
      localState = await readStateFile(payload.folderHandle);
    } catch (e: any) {
      log(`Failed to read maia-state.json: ${e.message}`, false);
      testModeActive.value = false;
      return;
    }

    if (localState) {
      const { validateBackupState } = await import('./utils/setupRestoreTest');
      const validation = validateBackupState(localState);
      if (validation.valid) {
        log('maia-state.json validated ✓');
      } else {
        for (const err of validation.errors) {
          log(`Backup: ${err}`, false);
        }
        log('maia-state.json has issues — continuing anyway');
      }
    } else {
      log('maia-state.json not found or empty', false);
      testModeActive.value = false;
      return;
    }

    // Step 2: Delete cloud account
    log('Deleting cloud account...');
    const userId = user.value?.userId;
    if (!userId) {
      log('No userId — cannot delete', false);
      testModeActive.value = false;
      return;
    }

    // Log to provisioning log before delete
    try {
      await fetch('/api/provisioning-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ userId, event: 'account-deleted' })
      });
    } catch { /* non-fatal */ }

    const deleteResp = await fetch('/api/self/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId })
    });
    if (!deleteResp.ok) {
      const errData = await deleteResp.json().catch(() => ({}));
      log(`Delete failed: ${errData.error || deleteResp.status}`, false);
      testModeActive.value = false;
      return;
    }
    log('Cloud account deleted');

    // Step 3: Recreate account
    log('Recreating account...');
    const recreateResp = await fetch('/api/account/recreate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId })
    });
    const recreateData = await recreateResp.json();
    if (!recreateResp.ok || !recreateData.authenticated) {
      log(`Recreate failed: ${recreateData.message || recreateData.error || 'unknown'}`, false);
      testModeActive.value = false;
      return;
    }
    restoreWizardKbName.value = recreateData.kbName || null;
    setAuthenticatedUser(recreateData.user, null);
    log('Account recreated');

    // Step 4: Check cloud health
    const healthResp = await fetch(
      `/api/cloud-health?userId=${encodeURIComponent(userId)}`,
      { credentials: 'include' }
    );
    if (healthResp.ok) {
      cloudHealthDetails.value = (await healthResp.json()).details || null;
    }

    // Step 5: Launch RestoreWizard — it will call handleRestoreWizardComplete when done
    log('Launching Restore Wizard...');
    restoreWizardLocalState.value = localState;
    if (userId) setRestoreActive(userId, 'test-mode');
    showRestoreWizard.value = true;

    // The rest happens in handleRestoreWizardComplete which checks testModeActive

  } catch (err: any) {
    log(`Test error: ${err.message}`, false);
    testModeActive.value = false;
  }
};

/** Detect whether the browser is Chrome (not Edge, not Opera). */
const isChromeBrowser = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /Chrome\/\d+/.test(ua) && !/Edg\//.test(ua) && !/OPR\//.test(ua);
};

/** After device-privacy choice, check Chrome before proceeding. */
const proceedAfterDeviceChoice = () => {
  if (!isChromeBrowser()) {
    showNotChromeDialog.value = true;
    return;
  }
  startTemporarySession();
};

const handleContinueNonChrome = () => {
  showNotChromeDialog.value = false;
  showCreateFolderDialog.value = true;
};

const handleFolderReady = () => {
  showCreateFolderDialog.value = false;
  startTemporarySession();
};

const handlePrivateDevice = () => {
  sharedComputerMode.value = false;
  deviceChoiceResolved.value = true;
  showDevicePrivacyDialog.value = false;
  proceedAfterDeviceChoice();
};

const handleSharedDevice = () => {
  sharedComputerMode.value = true;
  deviceChoiceResolved.value = true;
  showDevicePrivacyDialog.value = false;
  showSharedDeviceWarning.value = true;
};

const handleSharedWarningOk = () => {
  showSharedDeviceWarning.value = false;
  proceedAfterDeviceChoice();
};

const handleGetStartedNoPassword = () => {
  // Invitee arrival: preselect the quick-start wizard tier so the new
  // account goes straight from "JOIN <group>" to a deploying private AI
  // with no fork and no folder pick. Consumed by ChatInterface when the
  // setup wizard opens. Session-scoped: never affects restores or
  // existing accounts.
  if (pendingGroupInvite.value || pendingGroupJoinLink.value) {
    try { sessionStorage.setItem('maiaQuickStartOnOpen', '1'); } catch { /* ignore */ }
  }
  // Cloud user (has passkey) → challenge passkey directly
  if (welcomeUserType.value === 'cloud') {
    const userId = welcomeDisplayUserId.value;
    passkeyPrefillUserId.value = userId || null;
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
    return;
  }
  // If there are known users needing restore, ask the user what they want to do
  // instead of silently creating a new account
  if (restorableUsers.value.length > 0) {
    showGetStartedChoiceDialog.value = true;
    return;
  }
  if (isNewClient.value) {
    if (!deviceChoiceResolved.value) {
      showDevicePrivacyDialog.value = true;
      return;
    }
    startTemporarySession();
    return;
  }
  startTemporarySession();
};

/** GET STARTED on a specific discovered-user card (green badge) — set context and delegate to main handler */
const handleGetStartedForUser = (du: DiscoveredUser) => {
  selectedWelcomeUserId.value = du.userId;
  setActiveUserId(du.userId);
  welcomeLocalUserId.value = du.userId;
  handleGetStartedNoPassword();
};

/** "sign-in with a passkey" link on Welcome page for new users */
const handlePasskeySignInLink = () => {
  passkeyPrefillUserId.value = null;
  passkeyPrefillAction.value = 'signin';
  showAuth.value = true;
};

// Passkey flow — hidden in simplified welcome page, kept for future use
/* eslint-disable @typescript-eslint/no-unused-vars */
// @ts-expect-error Intentionally unused: Passkey button hidden in simplified welcome page
const handleGetStartedPasskey = () => {
  showOtherAccountOptionsDialog.value = false;
  if (welcomeUserType.value === 'cloud' && welcomeDisplayUserId.value) {
    passkeyPrefillUserId.value = welcomeDisplayUserId.value;
    passkeyPrefillAction.value = 'signin';
  } else {
    passkeyPrefillUserId.value = null;
    passkeyPrefillAction.value = null;
  }
  showAuth.value = true;
};
/* eslint-enable @typescript-eslint/no-unused-vars */

const performSignOut = async () => {
  // The microphone first: a signed-out browser doesn't go on listening, nor when they sign in again.
  await stopListening();
  const response = await fetch('/api/sign-out', {
    method: 'POST',
    credentials: 'include'
  });

  if (response.ok) {
    // Sign-out ends the arrival flow: clear any captured invite/join
    // link so the logged-out view is the WELCOME page, not a stale JOIN
    // landing resurrected from localStorage. (A real invitee still
    // holds the link — clicking it re-captures.)
    try {
      localStorage.removeItem('maiaGroupInvite');
      localStorage.removeItem('maiaGroupJoin');
    } catch { /* storage unavailable */ }
    resetAuthState();
    if (deepLinkShareId.value) {
      await checkDeepLinkSession(deepLinkShareId.value);
    }
  }
};

const handleDormantSignOut = async () => {
  if (!user.value?.userId) return;

  // Try to reconnect the local folder handle if missing.
  // Pass requestWrite:true — the Sign Out button click is a user gesture,
  // so Chrome will show its "allow access" prompt if permission expired.
  if (!localFolderHandle.value && user.value.userId) {
    try {
      const result = await readStateFileByUserId(user.value.userId, { requestWrite: true });
      if (result) {
        localFolderHandle.value = result.handle;
      }
    } catch { /* not available */ }
  }

  // No folder handle? Proceed silently. saveLocalSnapshot still writes to
  // IndexedDB, and discoverUsers() surfaces the user as a Welcome card on
  // return. The legacy "Save Updated Files" modal (with its Chrome-specific
  // DOWNLOAD BACKUP wording) was removed.
  await completeDormantSignOut();
};

/** Finish the dormant sign-out after optional folder save. */
const completeDormantSignOut = async () => {
  if (!user.value?.userId) return;
  dormantLoading.value = true;
  try {
    await saveLocalSnapshot(signOutSnapshot.value);
    await fetch('/api/account/dormant', {
      method: 'POST',
      credentials: 'include'
    });
    await performSignOut();
  } catch (error) {
    console.error('Dormant sign out error:', error);
  } finally {
    dormantLoading.value = false;
    showDormantDialog.value = false;
    signOutSnapshot.value = null;
  }
};

const handleLiveSignOut = async () => {
  dormantLoading.value = true;
  try {
    await saveLocalSnapshot(signOutSnapshot.value);
    await performSignOut();
  } catch (error) {
    console.error('Sign out error:', error);
  } finally {
    dormantLoading.value = false;
    showDormantDialog.value = false;
    signOutSnapshot.value = null;
  }
};

const clearWizardPendingKey = (userId?: string | null) => {
  const key = userId ? `wizardKbPendingFileName-${userId}` : 'wizardKbPendingFileName';
  try {
    localStorage.removeItem(key);
  } catch (error) {
    // ignore
  }
};

/** [AUTH] Open delete confirmation dialog for a user from welcome page badge X. */
const handleDeleteUser = (userIdOrEvent?: string | Event) => {
  if (typeof userIdOrEvent === 'string') {
    welcomeLocalUserId.value = userIdOrEvent;
    selectedWelcomeUserId.value = userIdOrEvent;
  }
  showDeleteLocalUserDialog.value = true;
};

/** [AUTH] Confirmed full delete: cloud account + local MAIA files + IndexedDB handle. Nothing to restore. */
/** Delete an account with its passkey (no sign-in, so no private AI is
 *  started for an account that is about to go). */
const deleteWithPasskey = async (userId: string): Promise<'deleted' | 'cancelled' | 'failed'> => {
  try {
    const o = await fetch('/api/passkey/authenticate', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId })
    });
    if (!o.ok) return 'failed';
    const options = await o.json();
    let assertion;
    try {
      assertion = await startAuthentication({ optionsJSON: options });
    } catch {
      return 'cancelled';
    }
    const r = await fetch('/api/local/delete', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, passkeyResponse: assertion })
    });
    return r.ok ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
};

const confirmDeleteLocalUser = async () => {
  const localId = welcomeLocalUserId.value;
  if (!localId) return;
  deleteLocalUserLoading.value = true;
  try {
    // Server-side delete (the account, its private AI and files, and its
    // group memberships). The server needs proof this browser owns the
    // account: a session, or its signed temporary-account cookie. Without
    // it the cloud account would survive while only this computer forgot
    // it — so stop and say so, unless there is no cloud account left.
    try {
      const r = await fetch('/api/local/delete', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: localId })
      });
      if (r.status === 401 || r.status === 403) {
        const d = await r.json().catch(() => ({}));
        if (d.passkey) {
          // The account's passkey is the proof: ask for it, then delete.
          const outcome = await deleteWithPasskey(localId);
          if (outcome !== 'deleted') {
            showDeleteLocalUserDialog.value = false;
            $q.notify({
              type: 'warning', timeout: 10000,
              message: outcome === 'cancelled'
                ? 'Nothing was deleted.'
                : `Your passkey couldn't be checked, so ${localId} was not deleted. Try again.`
            });
            return;
          }
        } else {
          const ex = await fetch(`/api/agent-exists?userId=${encodeURIComponent(localId)}`, { credentials: 'include' })
            .then((x) => x.json()).catch(() => null);
          if (ex?.accountExists !== false) {
            showDeleteLocalUserDialog.value = false;
            $q.notify({
              type: 'warning', timeout: 12000,
              message: `MAIA couldn't confirm that ${localId} is yours on this computer, so it was not deleted.`
            });
            return;
          }
        }
      }
    } catch {
      // Unreachable server: nothing was deleted there; forget it locally.
    }
    await clearUserSnapshot(localId);
    await forgetFolderKey(localId);
    forgetActivityToken(localId);
    clearWizardPendingKey(localId);
    if (getActiveUserId() === localId) {
      setActiveUserId(null);
    }
    // Remove every file MAIA added to the local folder; the patient's own
    // records stay. The summary PDFs go too: they name pseudonyms and a
    // verification that died with the account. So do the folder key, which
    // opened documents waiting for this account, and the request log;
    // documents others added (Received/) are the patient's records and stay.
    const handleToClean = localFolderHandle.value;
    if (handleToClean) {
      try {
        await handleToClean.removeEntry('maia-state.json').catch(() => {});
        await handleToClean.removeEntry('maia-log.pdf').catch(() => {});
        await handleToClean.removeEntry('maia-setup-log.pdf').catch(() => {}); // legacy name
        for (const pdf of Object.values(MAIA_FOLDER_PDFS)) {
          await handleToClean.removeEntry(pdf).catch(() => {});
        }
        await handleToClean.removeEntry(FOLDER_KEY_FILE).catch(() => {});
        await handleToClean.removeEntry(LOG_DIR, { recursive: true }).catch(() => {});
        for await (const [name] of (handleToClean as any).entries()) {
          if (name.endsWith('.webloc') && name.startsWith('maia')) {
            await handleToClean.removeEntry(name).catch(() => {});
          }
        }
      } catch (cleanErr) {
        console.warn(`[WELCOME] Could not clean local folder files:`, cleanErr);
      }
      localFolderHandle.value = null;
      localFolderName.value = '';
    }
    try {
      await clearDirectoryHandle(localId);
    } catch { /* non-fatal */ }
    // Clear the httpOnly temp-user cookie so /api/welcome-status doesn't re-surface this user
    await fetch('/api/auth/clear-temp-cookie', { method: 'POST', credentials: 'include' }).catch(() => {});
    await refreshDiscoveredUsers();
    selectedWelcomeUserId.value = discoveredUsers.value[0]?.userId || null;
    // Reset welcome state so GET STARTED creates a new userId
    welcomeLocalUserId.value = null;
    welcomeLocalSnapshot.value = null;
    welcomeLocalHasPasskey.value = null;
    welcomeAgentExists.value = null;
    welcomeCloudFileCount.value = null;
    welcomeKbExists.value = null;
    welcomeAgentLinkedToKb.value = null;
    welcomeWizardComplete.value = null;
    welcomeSavedFileCount.value = null;
    welcomeStatus.value = {};
    showDeleteLocalUserDialog.value = false;
    // Reload welcome status to reflect the deletion
    void loadWelcomeStatus();
    if ($q && typeof $q.notify === 'function') {
      $q.notify({ type: 'positive', message: `${localId} deleted. Click GET STARTED to create a new account.`, timeout: 5000 });
    }
  } catch (error) {
    console.error('[AUTH] Local user delete failed:', error);
  } finally {
    deleteLocalUserLoading.value = false;
  }
};


const handleCloudRestore = async () => {
  if (!user.value?.userId) return;
  cloudHealthLoading.value = true;
  try {
    // Try to read local state from folder first, then fall back to IndexedDB
    let localState: MaiaState | null = null;
    if (localFolderHandle.value) {
      const { readStateFile } = await import('./utils/localFolder');
      localState = await readStateFile(localFolderHandle.value);
    }
    if (!localState) {
      // Fall back to IndexedDB snapshot, convert to MaiaState shape
      const snapshot = await getUserSnapshot(user.value.userId);
      if (snapshot) {
        localState = {
          version: 1,
          userId: user.value.userId,
          displayName: user.value.displayName,
          updatedAt: snapshot.updatedAt || new Date().toISOString(),
          files: Array.isArray(snapshot.fileStatusSummary) ? snapshot.fileStatusSummary.map((f: any) => ({
            fileName: f.fileName,
            bucketKey: f.bucketKey,
            cloudStatus: f.chipStatus
          })) : undefined,
          currentMedications: snapshot.currentMedications || null,
          patientSummary: snapshot.patientSummary || null,
          savedChats: snapshot.savedChats || undefined,
          currentChat: snapshot.currentChat || undefined
        };
      }
    }
    if (!localState) {
      showCloudHealthDialog.value = false;
      cloudHealthDetails.value = null;
      if ($q && typeof $q.notify === 'function') {
        $q.notify({ type: 'warning', message: 'No local backup found. You may need to re-upload your files.', timeout: 5000 });
      }
      return;
    }
    // Launch the Restore Wizard
    restoreWizardLocalState.value = localState;
    showCloudHealthDialog.value = false;
    if (user.value?.userId) setRestoreActive(user.value.userId, 'cloud-health');
    showRestoreWizard.value = true;
  } catch (e) {
    console.error('[cloud-health] Restore failed:', e);
    if ($q && typeof $q.notify === 'function') {
      $q.notify({ type: 'negative', message: 'Restore failed: ' + (e instanceof Error ? e.message : String(e)), timeout: 5000 });
    }
  } finally {
    cloudHealthLoading.value = false;
  }
};

const handleCloudStartFresh = async () => {
  if (!user.value?.userId) return;
  cloudHealthLoading.value = true;
  try {
    const uid = user.value.userId;
    await clearUserSnapshot(uid);
    await clearDirectoryHandle(uid);
    if (getActiveUserId() === uid) setActiveUserId(null);
    showCloudHealthDialog.value = false;
    cloudHealthDetails.value = null;
    if ($q && typeof $q.notify === 'function') {
      $q.notify({
        type: 'info',
        message: 'Local backup cleared. Starting fresh.',
        timeout: 3000
      });
    }
  } catch (e) {
    console.error('[cloud-health] Start fresh failed:', e);
  } finally {
    cloudHealthLoading.value = false;
  }
};

/** Phase 7: Handle log events from RestoreWizard (no-op, provisioning log handles this now). */
/** Phase 7: Restore Wizard completed — close dialog, clear health state, notify user. */
const handleRestoreWizardComplete = async () => {
  showRestoreWizard.value = false;
  restoreWizardLocalState.value = null;
  cloudHealthDetails.value = null;
  suppressWizard.value = true; // Don't re-enter the wizard flow
  // Mark wizard as complete on the server so it doesn't re-trigger
  if (user.value?.userId) {
    try {
      await fetch('/api/user-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ userId: user.value.userId, workflowStage: 'patient_summary' })
      });
    } catch { /* non-critical */ }
  }
  // Store handle and update webloc ownership for the restored user
  if (localFolderHandle.value && user.value?.userId) {
    try {
      const { storeDirectoryHandle } = await import('./utils/localFolder');
      await storeDirectoryHandle(user.value.userId, localFolderHandle.value);
    } catch (e) {
      console.warn('[RESTORE] Failed to store handle:', e);
    }
    // Write personalized webloc (same as handleWizardComplete)
    try {
      const { readStateFile, writeWeblocFile, extractPatientName } = await import('./utils/localFolder');
      const currentState = await readStateFile(localFolderHandle.value);
      const patientName = extractPatientName(currentState?.patientSummary);
      await writeWeblocFile(localFolderHandle.value, window.location.origin, {
        patientName: patientName || undefined,
        userId: user.value.userId
      });
    } catch (e) {
      console.warn('[RESTORE] Webloc update failed:', e);
    }
    // Save local state snapshot so maia-state.json reflects restored data
    try {
      await saveLocalSnapshot(null);
    } catch (e) {
      console.warn('[RESTORE] Local state snapshot failed:', e);
    }
  }
  // Re-sync agent status so the app recognizes the deployed agent
  if (user.value?.userId) {
    try {
      await fetch('/api/agent-setup-status', { credentials: 'include' });
    } catch { /* non-critical */ }
  }
  // Mark indexing as already completed so refreshWizardState doesn't
  // re-create indexingStatus and log a duplicate "Indexing Complete" entry
  if (chatInterfaceRef.value) {
    chatInterfaceRef.value.markIndexingAlreadyCompleted();
  }
  // Restore is done; clear the resume sentinel so a future reload doesn't
  // try to relaunch Restore.
  clearRestoreActive();
  // Synchronously seal the wizard state from server data BEFORE flipping
  // suppressWizard. This sets wizardPatientSummary/wizardCurrentMedications
  // from userDoc and opens a 60 s grace window during which the post-
  // suppressWizard refreshWizardState skips its re-poll branch and skips
  // its "resume guided flow → generate-summary" branch. Without this, the
  // post-restore polling overwrites the restored summary with a fresh AI
  // draft (~1m after Restore complete).
  if (chatInterfaceRef.value && typeof (chatInterfaceRef.value as any).markRestoreComplete === 'function') {
    try {
      await (chatInterfaceRef.value as any).markRestoreComplete();
    } catch (e) {
      console.warn('[RESTORE] markRestoreComplete failed:', e);
    }
  }
  suppressWizard.value = false; // Allow normal ChatInterface operation now
  // Regenerate maia-log.pdf with all restore entries
  try {
    if (chatInterfaceRef.value) {
      await chatInterfaceRef.value.generateSetupLogPdf();
    }
  } catch (e) {
    console.warn('[RESTORE] Log PDF generation failed:', e);
  }
  if ($q && typeof $q.notify === 'function') {
    $q.notify({ type: 'positive', message: 'Account restored successfully!', timeout: 3000 });
  }

  // If TEST mode is active, run post-restore verification and comparison
  if (testModeActive.value && chatInterfaceRef.value) {
    const ci = chatInterfaceRef.value as any;
    const log = (text: string, ok = true) => ci.addTestLog(text, ok);
    try {
      log('Restore complete — verifying all tabs...');
      // Small delay to let server settle
      await new Promise(r => setTimeout(r, 2000));

      const { verifyAllTabs, compareResults, formatVerification, formatComparison } =
        await import('./utils/setupRestoreTest');

      const restoreVerification = await verifyAllTabs(user.value!.userId);
      log(`Files: ${restoreVerification.files.count}`, restoreVerification.files.count > 0);
      log(`Agent: ${restoreVerification.agentReady ? 'ready' : 'not ready'}`, restoreVerification.agentReady);
      log(`KB: ${restoreVerification.kbIndexed ? `indexed (${restoreVerification.kbTokens} tokens)` : 'not indexed'}`, restoreVerification.kbIndexed);
      log(`Medications: ${restoreVerification.medications.lines} lines`, restoreVerification.medications.lines > 0);
      log(`Summary: ${restoreVerification.summary.lines} lines, ${restoreVerification.summary.chars} chars`, restoreVerification.summary.lines > 0);
      log(`Chats: ${restoreVerification.chats.count}`, true);

      // Compare setup vs restore
      const comparison = compareResults(testSetupVerification.value, restoreVerification);
      log('');
      log(comparison.passed ? '=== ALL CHECKS PASSED ===' : '=== SOME CHECKS FAILED ===', comparison.passed);
      for (const check of comparison.checks) {
        if (check.passed) {
          log(`  ${check.name}: match`);
        } else {
          const exp = check.expected.length > 50 ? check.expected.slice(0, 50) + '...' : check.expected;
          const act = check.actual.length > 50 ? check.actual.slice(0, 50) + '...' : check.actual;
          log(`  ${check.name}: "${exp}" != "${act}"`, false);
        }
      }

      // Collect warnings/errors that fired during this TEST run from the provisioning log
      const warningLines: string[] = [];
      try {
        const logRes = await fetch(`/api/provisioning-log?userId=${encodeURIComponent(user.value!.userId)}`, { credentials: 'include' });
        if (logRes.ok) {
          const logJson = await logRes.json();
          const events: any[] = Array.isArray(logJson?.log) ? logJson.log : (Array.isArray(logJson?.events) ? logJson.events : []);
          // Find the most recent test-started; collect events after it
          let startIdx = -1;
          for (let i = events.length - 1; i >= 0; i--) {
            if (events[i]?.event === 'test-started') { startIdx = i; break; }
          }
          const scope = startIdx >= 0 ? events.slice(startIdx) : events;
          const warnEvents = new Set([
            'current-medications-recovery-failed',
            'medications-dismissed',
            'agent-deploy-failed',
            'kb-index-failed',
            'summary-generation-failed',
            'restore-error',
            'setup-error'
          ]);
          for (const ev of scope) {
            const name = ev?.event;
            if (warnEvents.has(name)) {
              if (name === 'current-medications-recovery-failed') {
                const tried = Array.isArray(ev.pathsTried) ? ev.pathsTried.join(' -> ') : '';
                warningLines.push(`  \u26A0 Current Medications recovery failed${tried ? ` (tried: ${tried})` : ''}${ev.reason ? ` — ${ev.reason}` : ''}`);
              } else if (name === 'medications-dismissed') {
                warningLines.push(`  \u26A0 Medications dismissed without verification${ev.reason ? ` — ${ev.reason}` : ''}`);
              } else {
                warningLines.push(`  \u26A0 ${name}${ev.error ? `: ${ev.error}` : ''}`);
              }
            } else if (name === 'medications-offered' && ev.outcome && ev.outcome !== 'verified' && ev.outcome !== 'shown') {
              warningLines.push(`  \u26A0 Medications offered: ${ev.outcome}${ev.detail ? ` (${ev.detail})` : ''}`);
            }
          }
        }
      } catch { /* non-fatal */ }

      // Set the full output for the pre block
      const sections = [
        formatVerification('SETUP', testSetupVerification.value),
        '',
        formatVerification('RESTORE', restoreVerification),
        '',
        formatComparison(comparison)
      ];
      if (warningLines.length > 0) {
        sections.push('');
        sections.push(`Warnings during TEST (${warningLines.length}):`);
        sections.push(...warningLines);
      }
      ci.setTestFinalOutput(sections.join('\n'));

      // Close MyStuff dialog so the test results panel in ChatInterface is visible
      try { ci.closeMyStuff(); } catch { /* non-fatal */ }

      // Save updated local snapshot so the account shows as healthy (no orange badge)
      try {
        await saveLocalSnapshot(null);
      } catch { /* non-fatal */ }

      // Emit test-completed BEFORE regenerating the PDF so it shows in the log
      try {
        await fetch('/api/provisioning-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            userId: user.value!.userId,
            event: 'test-completed',
            passed: comparison.passed
          })
        });
      } catch { /* non-fatal */ }

      // Regenerate maia-log.pdf with all test entries
      try {
        await ci.generateSetupLogPdf();
      } catch { /* non-fatal */ }
      // Re-generate after delay to pick up server-side admin-notified event
      setTimeout(() => { try { ci.generateSetupLogPdf(); } catch {} }, 15000);

      // Clean up cloud resources — the local maia-log.pdf has all diagnostic info
      await cleanupTestAccount(log);

    } catch (err: any) {
      log(`Post-restore verification failed: ${err.message}`, false);
      try {
        await fetch('/api/provisioning-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            userId: user.value!.userId,
            event: 'test-completed',
            passed: false,
            error: err?.message
          })
        });
      } catch { /* non-fatal */ }
      // Regenerate PDF with failure event, then clean up
      try { await ci.generateSetupLogPdf(); } catch { /* non-fatal */ }
      // Re-generate after delay to pick up server-side admin-notified event
      setTimeout(() => { try { ci.generateSetupLogPdf(); } catch {} }, 15000);
      await cleanupTestAccount(log);
    } finally {
      testModeActive.value = false;
      testSetupVerification.value = null;
    }
  }
};

/** Handle "Restore" from destroyed account dialog — recreate user doc then launch RestoreWizard */
const handleDestroyedRestore = async () => {
  const uid = destroyedUserId.value;
  if (!uid) return;
  cloudHealthLoading.value = true;
  try {
    // Step 1: Recreate the user doc in CouchDB
    const recreateResp = await fetch('/api/account/recreate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ userId: uid })
    });
    const recreateData = await recreateResp.json();
    if (!recreateResp.ok || !recreateData.authenticated) {
      throw new Error(recreateData.message || recreateData.error || 'Failed to recreate account');
    }
    // Sign in with the recreated user
    restoreWizardKbName.value = recreateData.kbName || null;
    setAuthenticatedUser(recreateData.user, null);
    showDestroyedRestoreDialog.value = false;

    // Step 2: Read local state from folder or IndexedDB
    let localState: MaiaState | null = null;
    if (localFolderHandle.value) {
      const { readStateFile } = await import('./utils/localFolder');
      localState = await readStateFile(localFolderHandle.value);
    }
    if (!localState) {
      const snapshot = await getUserSnapshot(uid);
      if (snapshot) {
        localState = {
          version: 1,
          userId: uid,
          displayName: recreateData.user?.displayName || uid,
          updatedAt: snapshot.updatedAt || new Date().toISOString(),
          files: Array.isArray(snapshot.fileStatusSummary) ? snapshot.fileStatusSummary.map((f: any) => ({
            fileName: f.fileName,
            bucketKey: f.bucketKey,
            cloudStatus: f.chipStatus
          })) : undefined,
          currentMedications: snapshot.currentMedications || null,
          patientSummary: snapshot.patientSummary || null,
          savedChats: snapshot.savedChats || undefined,
          currentChat: snapshot.currentChat || undefined
        };
      }
    }

    // Step 3: Check cloud health (everything should be missing)
    const healthResp = await fetch(
      `/api/cloud-health?userId=${encodeURIComponent(uid)}`,
      { credentials: 'include' }
    );
    if (healthResp.ok) {
      const health = await healthResp.json();
      cloudHealthDetails.value = health.details || {
        database: { ok: true },
        agent: { ok: false, error: 'Not deployed' },
        knowledgeBase: { ok: false, error: 'Not created' },
        spacesFiles: { ok: false, error: 'No files' }
      };
    }

    // Step 4: Launch the Restore Wizard
    if (localState) {
      restoreWizardLocalState.value = localState;
      if (user.value?.userId) setRestoreActive(user.value.userId, 'destroyed-account');
      showRestoreWizard.value = true;
    } else {
      // No local state — just notify, they'll need to re-upload manually
      if ($q && typeof $q.notify === 'function') {
        $q.notify({
          type: 'warning',
          message: 'Account recreated but no local backup found. Please re-upload your files.',
          timeout: 5000
        });
      }
    }
  } catch (e) {
    console.error('[DESTROYED-RESTORE] Error:', e);
    if ($q && typeof $q.notify === 'function') {
      $q.notify({ type: 'negative', message: 'Restore failed: ' + (e instanceof Error ? e.message : String(e)), timeout: 5000 });
    }
  } finally {
    cloudHealthLoading.value = false;
  }
};

/** Handle "Start Fresh" from destroyed account dialog — clear cookie and create new account */
const handleDestroyedStartFresh = async () => {
  showDestroyedRestoreDialog.value = false;
  destroyedUserId.value = null;
  tempStartLoading.value = true;
  try {
    const response = await fetch('/api/temporary/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ forceNew: true })
    });
    const data = await response.json();
    if (data.authenticated && data.user) {
      setAuthenticatedUser(data.user, null);
    }
  } catch (e) {
    console.error('[DESTROYED-FRESH] Error:', e);
  } finally {
    tempStartLoading.value = false;
  }
};

const createTemporarySession = async (opts?: { desiredUserId?: string; email?: string; emailVerifyToken?: string; forceNew?: boolean }) => {
  // Clear stale wizard flags from any previous session (e.g. destroyed user)
  try {
    sessionStorage.removeItem('autoProcessInitialFile');
    sessionStorage.removeItem('wizardMyListsAuto');
  } catch { /* ignore */ }

  const response = await fetch('/api/temporary/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      ...(opts?.forceNew ? { forceNew: true } : {}),
      ...(opts?.desiredUserId ? { desiredUserId: opts.desiredUserId } : {}),
      ...(opts?.email ? { email: opts.email } : {}),
      ...(opts?.emailVerifyToken ? { emailVerifyToken: opts.emailVerifyToken } : {})
    })
  });
  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.message || data.error || 'Unable to create temporary account') as Error & { code?: string };
    err.code = data.error;
    throw err;
  }
  if (data.requiresPasskey && data.user) {
    tempStartError.value = `A passkey already exists for ${data.user.userId}. Please use Passkey instead.`;
    passkeyPrefillUserId.value = data.user.userId;
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
    return null;
  }
  // Account was destroyed but cookie still exists — offer restore from local folder
  if (data.destroyed && data.destroyedUserId) {
    destroyedUserId.value = data.destroyedUserId;
    showDestroyedRestoreDialog.value = true;
    tempStartLoading.value = false;
    return null;
  }
  if (!data.authenticated || !data.user) {
    throw new Error(data.error || 'Unable to create temporary account');
  }
  setAuthenticatedUser(data.user, null);
  return data.user;
};

const handleRehydrationComplete = (_payload: { hasInitialFile: boolean }) => {
  rehydrationActive.value = false;
  suppressWizard.value = false;
};

const handleRehydrationFileRemoved = (payload: { bucketKey?: string; fileName?: string }) => {
  if (!payload) return;
  const name = payload.fileName || (payload.bucketKey ? payload.bucketKey.split('/').pop() : null);
  if (!name) return;
  const entry = rehydrationFiles.value.find(e => {
    const entryName = e.fileName || (e.bucketKey ? e.bucketKey.split('/').pop() : null);
    return entryName === name;
  });
  if (entry) {
    entry.restored = true;
    rehydrationFiles.value = [...rehydrationFiles.value];
  }
};

const checkDeepLinkSession = async (shareId: string) => {
  deepLinkLoading.value = true;
  deepLinkError.value = '';

  try {
    const response = await fetch(`/api/deep-link/session?shareId=${encodeURIComponent(shareId)}`, {
      credentials: 'include'
    });

    if (!response.ok) {
      throw new Error(response.statusText || 'Failed to verify deep link');
    }

    const result = await response.json();

    if (result.authenticated && result.user) {
      const info: DeepLinkInfo | null = result.deepLinkInfo || (result.deepLink
        ? { shareId, chatId: result.deepLinkInfo?.chatId || null }
        : { shareId, chatId: result.deepLinkInfo?.chatId || null });
      setAuthenticatedUser({ ...result.user, isDeepLink: !!result.deepLink }, info);
      showDeepLinkAccess.value = false;
    } else {
      showDeepLinkAccess.value = true;
    }
  } catch (error) {
    deepLinkError.value = error instanceof Error ? error.message : 'Unable to load invitation';
    showDeepLinkAccess.value = true;
  } finally {
    deepLinkLoading.value = false;
  }
};

const handleSignOut = async (snapshot?: SignOutSnapshot) => {
  signOutSnapshot.value = snapshot || null;
  if (user.value?.isTemporary) {
    showTempSignOutDialog.value = true;
    return;
  }
  try {
    const response = await fetch('/api/user-deep-links', {
      credentials: 'include'
    });
    const data = response.ok ? await response.json() : null;
    const deepLinkCount = data?.count || 0;
    dormantDeepLinkCount.value = deepLinkCount;
    if (deepLinkCount > 0) {
      showDormantDialog.value = true;
      return;
    }
  } catch (error) {
    console.warn('Unable to check deep links for sign-out:', error);
  }

  await handleDormantSignOut();
};

const handleTemporarySignOut = async () => {
  showTempSignOutDialog.value = false;
  await handleDormantSignOut();
};

const startTemporarySession = async () => {
  tempStartLoading.value = true;
  tempStartError.value = '';
  try {
    // When adding a family member, skip restore and go straight to new account creation
    const activeUserId = addingFamilyMember.value ? null : (selectedWelcomeUserId.value || getActiveUserId());
    if (addingFamilyMember.value) {
      addingFamilyMember.value = false;
      const newUser = await createTemporarySession();
      if (!newUser) return;
    } else if (activeUserId) {
      // If the stored user has a passkey, guide them to sign in instead of restoring as temporary
      try {
        const checkResponse = await fetch(`/api/passkey/check-user?userId=${encodeURIComponent(activeUserId)}`, {
          credentials: 'include'
        });
        if (checkResponse.ok) {
          const checkData = await checkResponse.json();
          if (checkData.exists && checkData.hasPasskey) {
            passkeyPrefillUserId.value = activeUserId;
            passkeyPrefillAction.value = 'signin';
            welcomeBackPasskeyUserId.value = activeUserId;
            showAuth.value = true;
            return;
          }
        }
      } catch (_) {
        // If check fails, continue with restore flow
      }

      // Try to restore temporary session for the known userId.
      // If restore fails (404 = user destroyed), fall through to create a new account.
      const restoreResponse = await fetch('/api/temporary/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({ userId: activeUserId })
      });
      if (restoreResponse.ok) {
        const restoreData = await restoreResponse.json();
        if (restoreData.authenticated && restoreData.user) {
          setAuthenticatedUser(restoreData.user, null);
        } else {
          throw new Error(restoreData.message || restoreData.error || 'Unable to restore temporary account');
        }
      } else if (restoreResponse.status === 401) {
        // The account exists but this browser can't prove it owns it (no
        // signed temporary-account cookie, no session) — sign in with the
        // passkey instead. Never treat this as a destroyed account.
        const denied = await restoreResponse.json().catch(() => ({} as any));
        tempStartLoading.value = false;
        $q.notify({ type: 'warning', message: denied.message || 'Sign in to open this account.', timeout: 8000 });
        return;
      } else {
        // User was destroyed or doesn't exist in cloud — delegate to restore wizard
        // which can re-request folder permission (user gesture) and recover local data
        const du = discoveredUsers.value.find(u => u.userId === activeUserId);
        if (du) {
          tempStartLoading.value = false;
          await handleUserCardRestore(du);
          return;
        }
        // No known user entry — fall through to create new account
        const newUser = await createTemporarySession();
        if (!newUser) return;
      }
    } else {
      // Phase 4: If known users exist, confirm before creating a new account
      if (discoveredUsers.value.length > 0) {
        const names = discoveredUsers.value.map(u => u.displayName).join(', ');
        newAccountConfirmMessage.value = `You already have account(s) on this device (${names}). Create a new account for a different family member?`;
        showNewAccountConfirmDialog.value = true;
        pendingNewAccountCallback.value = async () => {
          const newUser = await createTemporarySession();
          if (!newUser) return;
          tempStartLoading.value = false;
        };
        tempStartLoading.value = false;
        return;
      }
      const newUser = await createTemporarySession();
      if (!newUser) return;
    }

    // Legacy "Restore Local Backup?" modal removed. Users with a local
    // snapshot but no folder handle now appear as Welcome-page cards
    // (discoverUsers() enumerates _pouch_maia-user-* IndexedDB databases),
    // so they can RESTORE via the standard card flow or X to delete —
    // instead of a confusing modal with SKIP/RESTORE and Chrome-specific wording.

    if (sharedComputerMode.value && user.value?.userId) {
      await startPasskeyRegistration();
    }
  } catch (error) {
    tempStartError.value = error instanceof Error ? error.message : 'Unable to create temporary account';
  } finally {
    tempStartLoading.value = false;
  }
};

const openDestroyDialog = () => {
  showTempSignOutDialog.value = false;
  showDestroyDialog.value = true;
};

const startPasskeyRegistration = async () => {
  if (!user.value?.userId) return;
  passkeyPrefillUserId.value = user.value.userId;
  passkeyPrefillAction.value = 'register';
  try {
    const checkResponse = await fetch(`/api/passkey/check-user?userId=${encodeURIComponent(user.value.userId)}`, {
      credentials: 'include'
    });
    if (checkResponse.ok) {
      const checkData = await checkResponse.json();
      if (checkData.exists && checkData.hasPasskey && !checkData.isAdminUser) {
        passkeyPrefillAction.value = 'signin';
      }
    }
  } catch (error) {
    // If check fails, default to registration
  }
  showTempSignOutDialog.value = false;
  showPasskeyDialog.value = true;
};

const destroyTemporaryAccount = async () => {
  if (!user.value?.userId || destroyLoading.value) return;
  const userIdToDelete = user.value.userId;
  destroyLoading.value = true;
  // Durable deletion logging (localStorage; survives the destroyed account).
  bufferLogEvent({ event: 'account-delete-started', userId: userIdToDelete });

  // Snapshot + pre-delete log regen while the session is still valid, so RESTORE
  // has a backup and the log captures the pre-delete state.
  try { await saveLocalSnapshot(null); } catch (e) { console.warn('[DESTROY] Local state save failed (non-fatal):', e); }
  try { if (chatInterfaceRef.value) await chatInterfaceRef.value.generateSetupLogPdf(); } catch (e) { console.warn('[DESTROY] Setup log update failed (non-fatal):', e); }

  // Fire the delete WHILE the session is valid, but DON'T block the UI — the
  // server op takes minutes. resetAuthState is client-only, so the session
  // cookie survives and the request runs to completion server-side (which also
  // emails the recovery link and then destroys the session).
  const deletePromise = fetch('/api/self/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ userId: userIdToDelete })
  });

  // Sign out to the Welcome page immediately; the badge shows "Deletion in
  // progress" + a timer until the delete resolves.
  deletingUsers.value = { ...deletingUsers.value, [userIdToDelete]: Date.now() };
  startDeleteBadgeTicker();
  showDestroyDialog.value = false;
  destroyLoading.value = false;
  try { await clearUserSnapshot(userIdToDelete, { keepDirectoryHandle: true }); } catch { /* keep going */ }
  await refreshDiscoveredUsers();
  resetAuthState();

  // When the background delete resolves, log the outcome and flip the badge to RESTORE.
  deletePromise
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        bufferLogEvent({ event: 'account-delete-failed', userId: userIdToDelete, error: data.error || `HTTP ${response.status}` });
        return;
      }
      const d = data.details || {};
      bufferLogEvent({
        event: 'account-deleted', userId: userIdToDelete,
        spacesDeleted: !!d.spacesDeleted, filesDeleted: d.filesDeleted || 0,
        kbDeleted: !!d.kbDeleted, agentDeleted: !!d.agentDeleted,
        chatsDeleted: d.chatsDeleted || 0, deepLinkUsersDeleted: d.deepLinkUsersDeleted || 0,
        groupsLeft: d.groupsLeft || 0, errors: Array.isArray(d.errors) ? d.errors.length : 0
      });
      try { if (chatInterfaceRef.value) await chatInterfaceRef.value.generateSetupLogPdf(); } catch { /* best-effort */ }
    })
    .catch((err) => {
      bufferLogEvent({ event: 'account-delete-failed', userId: userIdToDelete, error: err instanceof Error ? err.message : String(err) });
    })
    .finally(() => {
      const next = { ...deletingUsers.value };
      delete next[userIdToDelete];
      deletingUsers.value = next;
      void checkAllUserCloudStatus(); // badge → RESTORE (resources are gone)
    });
};

const handleDeepLinkInfoUpdate = (info: DeepLinkInfo | null) => {
  if (info?.shareId) {
    deepLinkShareId.value = info.shareId;
  }
  deepLinkInfo.value = info;
};


const hydrateDeepLinkSession = async (share: string) => {
  try {
    const sessionResponse = await fetch(`/api/deep-link/session?shareId=${encodeURIComponent(share)}`, {
      credentials: 'include'
    });
    if (sessionResponse.ok) {
      const sessionResult = await sessionResponse.json();
      if (sessionResult.authenticated && sessionResult.user) {
        setAuthenticatedUser(
          { ...sessionResult.user, isDeepLink: !!sessionResult.deepLink, deepLinkInfo: sessionResult.deepLinkInfo || null },
          sessionResult.deepLinkInfo || { shareId: share, chatId: null }
        );
        return true;
      }
    }
  } catch (sessionError) {
    console.warn('Unable to hydrate deep-link session:', sessionError);
  }
  return false;
};

if (typeof document !== 'undefined') {
  document.title = DEFAULT_TITLE;
}

// Phase 6: beforeunload warning for non-Chrome browsers with unsaved changes
const beforeUnloadHandler = (e: BeforeUnloadEvent) => {
  if (authenticated.value && sessionDirty.value && folderAccessTier.value !== 'chrome') {
    e.preventDefault();
    e.returnValue = '';
  }
};

onMounted(async () => {
  // Discover users from IndexedDB folder handles + .webloc scan
  await refreshDiscoveredUsers();

  // Phase 6: Register beforeunload listener
  window.addEventListener('beforeunload', beforeUnloadHandler);

  // Load welcome introduction from welcome.md
  void loadPublicGroups();
  // Cross-fill any email already verified earlier in this session.
  void hydrateVerifiedEmail();
  // Redeploy detection: check now and whenever the tab regains focus.
  void checkAppVersion();
  document.addEventListener('visibilitychange', onVisibleCheckVersion);
  window.addEventListener('focus', onVisibleCheckVersion);
  window.addEventListener('storage', onSnoozeStorage);

  // Check for admin page route
  const isAdminPage = window.location.pathname === '/admin';
  const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  
  if (isAdminPage) {
    // If running locally, allow admin page without authentication
    if (isLocalhost) {
      showAdminPage.value = true;
      authenticated.value = true;
      return;
    }
    // Non-localhost: reuse an existing admin session before prompting for a
    // passkey. The session cookie lasts 24h (server: express-session
    // maxAge), so a tab reload — including in Chrome incognito, where the
    // cookie persists for the life of the incognito window — should NOT
    // re-prompt. Only fall back to the passkey prompt when there's no live
    // admin session.
    try {
      const meRes = await fetch('/api/current-user', { credentials: 'include' });
      if (meRes.ok) {
        const me = await meRes.json();
        if (me.authenticated && me.user?.isAdmin) {
          setAuthenticatedUser(me.user, null);
          showAdminPage.value = true;
          return;
        }
      }
    } catch { /* fall through to passkey prompt */ }
    // (showAdminPage will be set to true in handleAuthenticated after successful admin auth)
    try {
      const adminRes = await fetch('/api/admin-username');
      if (adminRes.ok) {
        const adminData = await adminRes.json();
        passkeyPrefillUserId.value = adminData.adminUsername || null;
      }
    } catch { /* ignore */ }
    passkeyPrefillAction.value = 'signin';
    showAuth.value = true;
    return;
  }
  
  const params = new URLSearchParams(window.location.search);
  
  // Check for Current Medications editor deep link
  const editMedicationsToken = params.get('editMedications');
  const editMedicationsUserId = params.get('userId');
  
  // Store for later use after authentication
  if (editMedicationsToken && editMedicationsUserId) {
    // Store in sessionStorage for later retrieval after authentication
    sessionStorage.setItem('pendingMedicationsEdit', JSON.stringify({
      token: editMedicationsToken,
      userId: editMedicationsUserId
    }));
    
    // Remove from URL to clean it up
    params.delete('editMedications');
    params.delete('userId');
    const newSearch = params.toString();
    const newUrl = newSearch
      ? `${window.location.pathname}?${newSearch}${window.location.hash}`
      : `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', newUrl);
  }

  // Group invite link (Groups & AS feature — Documentation/Groups.md §7.4).
  // Stored in localStorage (not sessionStorage) so it survives the setup
  // wizard for brand-new users, including a closed tab between clicking the
  // invite and finishing setup (join-group ≡ get-a-MAIA). The Groups tab in
  // the Workbook surfaces it as a pending-invite banner.
  const groupInviteToken = params.get('groupInvite');
  const groupInviteGroupId = params.get('groupId');
  if (groupInviteToken && groupInviteGroupId) {
    try {
      localStorage.setItem('maiaGroupInvite', JSON.stringify({
        token: groupInviteToken,
        groupId: groupInviteGroupId,
        registry: params.get('registry') || window.location.origin,
        capturedAt: new Date().toISOString()
      }));
    } catch { /* storage unavailable — invite link can be re-clicked */ }
    params.delete('groupInvite');
    params.delete('groupId');
    params.delete('registry');
    const cleanedSearch = params.toString();
    const cleanedUrl = cleanedSearch
      ? `${window.location.pathname}?${cleanedSearch}${window.location.hash}`
      : `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', cleanedUrl);
  }
  // Shareable join-request link (PR-9): ?groupJoin=<linkToken>. Same
  // localStorage capture pattern as invites; the Groups tab turns it into
  // a "request to join" card, and the admin approves each request.
  const groupJoinToken = params.get('groupJoin');
  const groupJoinGroupId = params.get('groupId');
  if (groupJoinToken && groupJoinGroupId) {
    try {
      localStorage.setItem('maiaGroupJoin', JSON.stringify({
        token: groupJoinToken,
        groupId: groupJoinGroupId,
        registry: params.get('registry') || window.location.origin,
        capturedAt: new Date().toISOString()
      }));
    } catch { /* storage unavailable — link can be re-clicked */ }
    params.delete('groupJoin');
    params.delete('groupId');
    params.delete('registry');
    const cleanedJoinSearch = params.toString();
    window.history.replaceState({}, '', cleanedJoinSearch
      ? `${window.location.pathname}?${cleanedJoinSearch}${window.location.hash}`
      : `${window.location.pathname}${window.location.hash}`);
  }
  // Surface any pending invite (just captured OR left over from an earlier
  // visit) on the welcome page, and mark it opened at the registry.
  void loadPendingGroupInvite();
  void loadPendingGroupJoinLink();

  let share: string | null = null;
  const queryShare = params.get('share');
  if (queryShare) {
    share = queryShare;
  } else {
    const pathMatch = window.location.pathname.match(/\/chat\/(.+)$/);
    if (pathMatch && pathMatch[1]) {
      share = pathMatch[1];
      const newUrl = `${window.location.origin}/?share=${encodeURIComponent(share)}${window.location.hash}`;
      window.history.replaceState({}, '', newUrl);
    }
  }

  // Check if user is already authenticated
  try {
    const response = await fetch('/api/current-user', {
      credentials: 'include'
    });
    const data = await response.json();
    
    if (data.authenticated) {
      const info: DeepLinkInfo | null = data.user?.deepLinkInfo
        ? {
            shareId: data.user.deepLinkInfo.activeShareId || share || (Array.isArray(data.user.deepLinkInfo.shareIds) ? data.user.deepLinkInfo.shareIds[0] : null) || null,
            chatId: data.user.deepLinkInfo.chatId || null
          }
        : (share ? { shareId: share, chatId: null } : null);
      setAuthenticatedUser(data.user, info);
      if (info?.shareId && window.location.search.indexOf(`share=${info.shareId}`) === -1) {
        const normalizedUrl = `${window.location.origin}/?share=${encodeURIComponent(info.shareId)}${window.location.hash}`;
        window.history.replaceState({}, '', normalizedUrl);
      }
      // Resume a Restore Wizard that was interrupted by a page reload.
      // Sentinel was set in localStorage when Restore launched; if it
      // matches the signed-in user, re-read maia-state.json from the
      // stored folder handle and re-launch the wizard. Without this, the
      // Setup wizard's auto-show watcher fires instead (because the user
      // looks like a pre-summary new user from server state alone).
      const restoreSentinel = getRestoreActive();
      if (restoreSentinel && data.user?.userId === restoreSentinel.userId) {
        try {
          const result = await readStateFileByUserId(restoreSentinel.userId);
          if (result?.state && result?.handle) {
            localFolderHandle.value = result.handle;
            restoreWizardLocalState.value = result.state;
            suppressWizard.value = true;
            showRestoreWizard.value = true;
            console.log('[Restore] Resumed from sentinel after page reload', {
              userId: restoreSentinel.userId,
              source: restoreSentinel.source,
              startedAt: restoreSentinel.startedAt
            });
          } else {
            // Couldn't re-read state — clear the sentinel so we don't keep
            // trying on subsequent reloads.
            console.warn('[Restore] Sentinel present but state could not be read; clearing.');
            clearRestoreActive();
          }
        } catch (e) {
          console.warn('[Restore] Resume attempt failed:', e);
          clearRestoreActive();
        }
      }
      // If user is already authenticated and we have a pending medications edit,
      // it will be handled in ChatInterface's onMounted
      return;
    }
  } catch (error) {
    console.error('Auth check error:', error);
  }

  if (!share) {
    await loadWelcomeStatus();
    // Welcome page always shows — user clicks CONTINUE/SIGN IN on their card
  }

  if (share) {
    deepLinkShareId.value = share;
    const sessionHydrated = await hydrateDeepLinkSession(share);
    if (sessionHydrated) {
      return;
    }
    showDeepLinkAccess.value = true;
    await checkDeepLinkSession(share);
  }
  
  // Watch for route changes
  const checkRoute = () => {
    const path = window.location.pathname;
    const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    
    // Only show admin page if:
    // 1. Path is /admin AND
    // 2. (Running locally OR user is authenticated and we'll let backend handle admin auth)
    if (path === '/admin') {
      if (isLocalhost) {
        showAdminPage.value = true;
      } else if (authenticated.value && user.value?.isAdmin) {
        showAdminPage.value = true;
      } else {
        showAdminPage.value = false;
      }
    } else {
      if (authenticated.value && user.value?.isAdmin) {
        showAdminPage.value = true;
        window.history.replaceState({}, '', '/admin');
      } else {
        showAdminPage.value = false;
      }
    }
  };
  
  // Store reference for cleanup before setting up listeners
  checkRouteRef.value = checkRoute;
  
  // Check route on mount and when it changes
  checkRoute();
  window.addEventListener('popstate', checkRoute);
  
  // Use a more reasonable interval for route checking (1 second instead of 100ms)
  // This reduces performance impact while still catching programmatic navigation
  routeCheckInterval.value = setInterval(checkRoute, 1000);
});
</script>

<style>
/* Welcome page scroll region: focusable so arrow keys / space / PageUp-Down /
   Home-End scroll it. Show a focus ring only for keyboard navigation (not for
   the programmatic autofocus or a mouse click). */
.welcome-scroll:focus { outline: none; }
.welcome-scroll:focus-visible { outline: 2px solid var(--q-primary); outline-offset: -2px; }

.q-layout {
  padding: 0 !important;
  /* Reserve room for the MyStuff rail on the left. The rail sets
     --my-stuff-rail-width on <body> when it mounts (0px / 60px /
     180px depending on user preference) and clears it on unmount.
     Defaults to 0 when the rail isn't mounted (no auth) so the
     welcome page and unauthenticated views aren't shifted. */
  padding-left: var(--my-stuff-rail-width, 0px) !important;
  transition: padding-left 220ms ease;
}

.q-page-container {
  padding: 0 !important;
}

.q-page {
  padding: 0 !important;
}

.welcome-intro {
  background-color: #f5f5f5;
  border-radius: 4px;
}

.welcome-row {
  align-items: stretch;
}

/* The welcome page's tour video: a thumbnail with a play arrow, played in a dialog */
.welcome-tour {
  text-align: center;
}
.welcome-tour__thumb {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 4px 4px;
  border: 1px solid #e0e0e0;
  border-radius: 8px;
  background: #000;
  cursor: pointer;
}
.welcome-tour__thumb:hover {
  border-color: #1976d2;
}
.welcome-tour__thumb:focus-visible {
  outline: 2px solid #1976d2;
  outline-offset: 2px;
}
.welcome-tour__thumb img {
  display: block;
  width: 200px;
  max-width: 60vw;
  height: auto;
}
.welcome-tour__play {
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: #1976d2;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
}
.welcome-tour__player {
  background: #000;
}
.welcome-tour__video {
  display: block;
  width: 100%;
  max-height: 80vh;
  background: #000;
}

.welcome-door {
  border: 1px solid #e0e0e0;
  border-radius: 12px;
  padding: 14px 16px;
  height: 100%;
  background: #fff;
}
/* The setup form reads 20% larger than the default door text —
   checkbox labels, notes, and the estimate line. */
.wf-form .q-checkbox__label { font-size: 16.8px; }
.wf-form .text-caption { font-size: 14.4px; }
.wf-form .text-body2 { font-size: 16.8px; }
.wf-form .text-subtitle1 { font-size: 19px; }
.welcome-door--accent {
  border: 2px solid #1976d2;
}
.welcome-compare-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;

  th, td {
    text-align: left;
    padding: 5px 10px;
    border-bottom: 1px solid #eee;
  }
  th { color: #666; font-weight: 600; border-bottom: 1px solid #ccc; }
  th.welcome-compare-title { color: #222; font-size: 14px; font-weight: 700; }
  td:first-child { color: #666; width: 28%; }
  td:nth-child(2) { background: #e8f2fc; font-weight: 500; }
  th:nth-child(2) { background: #e8f2fc; }
  td:nth-child(3) { color: #777; }
}

.welcome-get-started {
  min-width: 240px;
  border-radius: 14px;
  font-weight: 600;
  padding: 4px 28px;
}
.welcome-lede {
  max-width: 780px;
  margin: 4px auto 12px;
  text-align: left;
  line-height: 1.55;
  color: #37424d;
  font-size: 0.95rem;
}
.edition-start {
  max-width: 460px;
  margin: 8px auto 0;
}
.edition-start__row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.edition-start__info {
  cursor: help;
}

.welcome-footer-link {
  color: #1976d2;
  text-decoration: none;
  font-size: 0.9rem;
  cursor: pointer;
}

.welcome-footer-link:hover {
  text-decoration: underline;
}

.more-choices-card .more-choices-actions .q-btn {
  min-height: 44px;
}
</style>

