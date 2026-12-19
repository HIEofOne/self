# Claude Code Project Instructions

## Repository
- **Primary remote:** `origin` = `HIEofOne/self` (all PRs and pushes go here)
- **Upstream fork:** `upstream` = `agropper/self` (do NOT push or create PRs here without explicit permission)
- When creating PRs, always use `--repo HIEofOne/self`

## Branching
- Feature branches: `claude/<short-description>`
- PRs target `main`

## Version Bumping
- A pre-commit hook (`scripts/pre-commit-version-bump.sh`) auto-increments the patch version in `package.json` when `server/` or `src/` files are staged
- Do not manually bump versions unless doing a minor or major release

## Stack
- **Frontend:** Vue 3 (SFC, Composition API), Vite, TypeScript for utilities
- **Backend:** Express.js (ESM), CouchDB/Cloudant, DigitalOcean GenAI agents + Spaces (S3)
- **Auth:** Passkey/WebAuthn with temporary (no-passkey) user fallback
- **Local storage:** File System Access API (primary, Chrome 122+), PouchDB/IndexedDB (fallback)

## Key files
Line counts as of v1.6.4 (September 2026); whole repo ≈ 71,000 lines (`src/` 39,000 + `server/` 31,600 + `scripts/` 645), plus `tests/` 3,400.
- `server/index.js` — main backend (~15,200 lines)
- `src/components/ChatInterface.vue` — wizard, chat UI (~10,500 lines)
- `src/components/MyStuffDialog.vue` — Workbook: saved files, patient summary, lists, privacy filter (~8,300 lines)
- `src/App.vue` — main frontend entry, auth, welcome page (~4,300 lines)
- `src/components/Lists.vue` — deterministic lists, meds verification (~3,400 lines)
- `server/routes/groups.js` — group registry, membership, relay, outside requests (~4,700 lines). Member messages are sealed in the browser (`src/utils/memberMessages.ts`) to the recipient's folder key; hosts store them sealed
- `server/routes/files.js` — file upload, PDF parsing (~3,100 lines)
- `server/routes/auth.js` — passkey auth, agent provisioning (~1,700 lines)
- `server/routes/chat.js` — chat providers, deep link resolution (~1,000 lines)
- `server/credits.js` — credits ledger, Stripe webhook (~440 lines)
- `server/routes/policies.js` — sharing-policy cards, vocabulary, evaluator (~300 lines)
- `server/request-vocabulary.js` + `server/policy-explain.js` — the request vocabulary (record categories, the `ask` action, the `…:v2` access request; policy vocabulary v4) and what the patient is told when a request isn't shared automatically, with the computed "always" rules. The Requests tab shows them on each waiting request (`explain`, from `explainRequest` in `server/routes/gnap.js`). `Documentation/Blinded_Notary_Spec.md` (§3.2.1, §4.3) is the specification the digital-twin work follows; `tests/backend/request-vocabulary.test.js` checks its vocabulary tables against the code, so **change the spec and the code together**
- `server/gnap/records.js` + `server/gnap/answers.js` — what the resource server returns for a request that names record categories (`…:v2`): each category from the patient's Lists files, within the period, with made-up names unless `answerForm` (`server/gnap/grants.js`) says real ones; and one answer to a question, written by a DigitalOcean-hosted model that sees only those categories (prompts `request.answer.*` in `clinical-prompts.md`). The spec's Step 7 and Listing 6 describe the responses, and `tests/backend/gnap-categories.test.js` checks them against the code
- `server/gnap/draft.js` — a request drafted from the requester's own typed words (`POST /gnap/as/:asId/draft`, spec §3.2.2, prompts `request.draft.*`): the model sees only the words and the vocabulary, never the patient; the requester's page (`RequestPage.vue`) shows the draft and sends it on their tap. `nextWait` in `server/gnap/grants.js` sets how soon a waiting requester asks again
- `src/components/MobilePreview.vue` — Mobile Preview, an optional Workbook tab (feature `mobile-preview`, Personal AS only): two phone screens; each page a conversation (`maia_thread`, spec §3.2.3) between the physician, the MAIA twin and the patient; each phone pages on its own, and + starts a new one. Every Send asks: to the other person or to MAIA. The physician's entry box sends real requests with the browser GNAP client (`startRequest(…, { verify: false, store: 'preview', thread })`), or a message (`notify`); the patient's sends their own words (`POST /api/user-groups/requests/:id/reply`, through `addPatientEntry` in `server/gnap/store.js`) or asks the twin privately (`POST /api/user-groups/requests/:id/ask`, `patientAsk` in `server/routes/gnap.js`), then shares the answer or keeps it (`…/ask/share`, `patientShare`; spec §3.2.3, Listings 8 and 9). The patient is under their own policy (spec v0.17, §3.2.4): their words are drafted first (`server/gnap/draft.js`, `speaker: 'patient'`); a read returns the records themselves from `readDatatypes`, and only a question goes to their private AI (`server/private-ask.js`). A model's answer is marked `generated` and labelled "written by AI" everywhere, also once shared. A rule may let one requester, known by their key, ask anything (vocabulary v5, `isAskAnything` in `server/routes/policies.js`): answered from the whole record by the same private AI. Saved from vocabulary v7 on (`anythingReads`), it lets them read the records too; an older one keeps covering questions only. The physician's screen is drawn from `requesterView` in `server/routes/gnap.js` (`GET /api/user-groups/requests/:id/requester-view`). The patient's phone also invites a physician (the person icon). In the Workbook, the physician phone is one physician's at a time (Phone_First_Setup.md v0.17, §6.10): blank and grayed until one joins (`idle`), then that guest's as their phone shows it, their requests only and nothing sent from it (`guest`, `onPhysicianPhone`, `rowOnPhysicianPhone`, `mirrorOnly`), and waiting again when that guest signs out (`signedOutAt` on their invitations, `markClinicianSignedIn`), or the stand-in's under **Demo as Dr. Preview** (`demo`, `previewOwns`); Activate listening is offered there too. `/i/<token>` asks whether to sign out a patient signed in on that browser (`POST /api/sign-out` with `keepGuest` keeps a guest's own sign-in)
- `server/routes/invitations.js` + `server/gnap/invitations.js` + `src/components/InvitePage.vue` / `ClinicianPage.vue` — one-time invitations (spec Steps 1–3, Profile H): the patient makes a link (`POST /api/invitations`, a name, how long, and "may ask anything", ticked by default), lists and withdraws it; the clinician opens `/i/<token>`, creates or uses a passkey on this host (their own session, `clinicianId`), and redeems it once with a POST signed by the browser's request key (`bindInvitedDevice` in `src/gnap/client.ts`), which becomes a GNAP client instance marked `invited`. Requests from it carry `party.invitee` (a per-patient subject) and `signature: 'verified-by-me'`: identified answers, no email check; a rule may name that person (vocabulary v6). `/c` lists their patients and `/c/<asId>` is the Mobile Preview's physician phone at full screen (`clinicianAsId`), whose + also saves their record of the patient as a PDF to Files (`src/utils/recordPdf.ts`, Phone_First_Setup.md §6.7), fed by `GET /gnap/clinician/patients/:asId/conversations`; a page cited to them with real names opens as that one page (`…/page/:n`, cut with `pdf-lib`; spec v0.12). Withdrawing stops their devices, their next read and the rule redemption added; tests in `tests/backend/gnap-invitations.test.js`
- `server/gnap/events.js` + `src/components/PatientPhone.vue` — the encounter on two phones (spec v0.13, §3.2.3): every save of a request row, a grant or an invitation (`watchWrites` wraps `cloudant.saveDocument` in `index.js`), and each answer job's end, tells the phones following that patient over Server-Sent Events: the patient's `GET /api/user-groups/requests/events`, the invited clinician's `GET /gnap/clinician/patients/:asId/events` (only their own requests). An event says only which request changed; the phone re-reads it. Events are per process (open issue 39); phones still check every 15 s. A decided grant may be continued at once (`too_fast` only while pending). On a phone (no folder picker), or at `/m`, a MAIA with a Patient Summary opens to the patient's side at full screen (`MobilePreview` `patient-phone`), and its Full MAIA button opens the app for that tab (`sessionStorage maia_full_app`, `src/composables/usePhoneScreen.ts`) until the Workbook's Phone screen button or the next sign-in. The trash on the patient's phone deletes the conversation on screen from both phones (`DELETE /api/user-groups/requests/conversations/:id`, `server/gnap/conversations.js`), not while a request in it waits; tests in `tests/backend/gnap-events.test.js` and `tests/backend/gnap-encounters.test.js`
- `server/routes/encounters.js` + `server/gnap/encounters.js` + `server/speech.js` + `src/speech/listener.ts` — listening in an encounter (spec v0.14, §4.4, feature `encounter-listening`, off until the patient turns it on): one phone listens (the patient's, or the invited clinician's at `/c`), streaming its audio straight to AssemblyAI with a one-session token from `POST …/encounters/:thread/listen` (`ASSEMBLYAI_API_KEY`, optional; without it the microphone says listening isn't set up). Statements are kept per conversation (`gnap_encounter` docs in `maia_gnap`), the patient's phone listens (offered as **Activate listening** when a guest joins in person), each new voice is named by a tap on either phone per session and forgotten after, its words waiting until then, MAIA's name spelled MAIA (`spellMaia`), short spoken commands confirmed on the speaker's phone (`commandOf`, spec v0.22), what the clinician says is drafted (`server/gnap/draft.js`) into a request they send with a tap (`maia_spoken`), or at once when they say MAIA's name first (`afterWake`, `toMaia`; their phone claims the statement, `claimStatement`; spec v0.21), an open question going to the whole picture (`wholePictureDraft`); a question the patient says is asked of their twin privately with a tap (`said` on the ask, spec v0.16, `src/speech/question.ts`); the patient can delete what was said. Tests in `tests/backend/gnap-encounters.test.js` and `tests/speech-listener.test.ts`
- `server/records-pipeline.js` — derived view of a user's records journey (~180 lines)
- `server/ask-maia.js` + `server/routes/ask-maia.js` + `server/pr-history.js` + `src/components/AskMaia.vue` / `AskPage.vue` — "Ask Claude about MAIA" (`/ask`, a card on the welcome page, `WelcomeMaps.vue`): Claude (`MAIA_ASK_MODEL`) gets a cached knowledge pack (`Documentation/Ask_MAIA_Brief.md`, a code map from each file's header comment, a documentation map, the merged-PR history from GitHub) and reads what it needs with read-only tools (read_file, read_pr, search, grep_repo). **Keep the brief current, and start each file with a one-sentence header comment** (the code map shows it)
- `src/components/setup/PhoneWelcome.vue` + `src/utils/phoneSetup.ts` — phone-first setup (`Documentation/Phone_First_Setup.md`, phase A; Personal AS): the landing page's **Get Started** (computers and phones, decision D5) opens `/start`: an email field and **New account**, the 6-digit code, then **Set passkey**, which makes the folder key in the browser and its PRF copy at once. `POST /api/phone-setup/email` (in `server/routes/auth.js`) says what a verified email opens: its MAIA's passkey sign-in, its MAIA still waiting for a passkey, or a new MAIA. The device remembers the MAIA ID (`maia_last_user_id`) so *Sign in* names the passkey. On a computer the folder-first form is folded under "Or set up with a folder on this computer" (`/?setup=folder`). Phase B: on a phone a MAIA without a Patient Summary opens `src/components/setup/PhoneRecords.vue` (S4–S7, from `PatientPhone.vue`): one PDF uploaded, then `POST /api/phone-setup/records` (`server/routes/phone-records.js`) starts the server's chain in `server/phone-records.js` (Lists build, indexing where on, the draft once the private AI is ready), which the phone follows on `GET …/records` (S6: a running clock, the private AI and the summary as rows of their own with their steps; the chain and each read ask DigitalOcean whether the AI runs, `checkAgentSetup` in `server/routes/auth.js`, so a phone alone doesn't wait for a computer); **Verify** is the verified `POST /api/patient-summary`. A MAIA whose records came from a phone (`phoneRecordsAt`) doesn't need a folder to finish setup. Phase B2, *Me and my MAIA* (§6.9): the first page of the patient's phone is their own conversation with their twin (`server/gnap/my-maia.js`, `server/routes/my-maia.js`, `/api/user-groups/my-maia`), under their own policy with no request (spec §3.2.4, v0.18): one question at a time through `patientAsk`, topics, kept until deleted, never on a clinician's phone; tests in `tests/backend/my-maia.test.js`. Phase C (§6.6): after Verify, *Your MAIA is ready* (`src/components/setup/PhoneReady.vue`); the QR button on the patient's phone shows the request page's address with the patient's name (from the Patient Summary) and MAIA ID under it, and **Save image** (`src/utils/qrImage.ts`) saves it so labelled for Wallet to make a pass (MAIA signs no pass; phases D and E are set aside); a waiting request from a verified email offers **Let them in** (`POST /api/invitations/let-in`, `letInGrant` in `server/routes/gnap.js`), which makes the requester an invited doctor and answers the request, and their browser opens `/c/<asId>` by `POST /gnap/clinician/patients/:asId/claim`, signed by its request key, until they have a passkey; `OPTIONS /r/<asId>` answers GNAP discovery with a `Link` to the endpoint. Phase C2 (§6.10): one + on the patient's phone opens a sheet (new topic or conversation, *Your guests*: a badge for the current guest, the others behind **History**, each with last seen, in person or remote, passkey, and a trash that withdraws their invitations (`allGuests`, `guestSeen`/`markSeen`; v0.20), *Someone here now*, an invitation link, *Your MAIA card* with **Add to Photos and Wallet**); the in-person code is a ten-minute invitation (`inPerson`) used with a name only (`POST /gnap/invite/:token/join`), a passkey saved later; a link may ask for an email (`askEmail`, `…/email`); at `/r/<asId>` the page asks the host who opened it (`POST /gnap/as/:asId/visitor`), then who, whether with the patient (`maia_with_patient`, let in with no email unless `visitorEmailInPerson`), and an email before sending (`…/identify`, `…/identify/verify`); tests in `tests/backend/gnap-invitations.test.js`
- `src/utils/passkeyFolderKey.ts` + `src/components/PhoneAccess.vue` — companion mode (a phone or Safari, no folder): the folder key travels with the passkey (WebAuthn PRF; the server keeps only an encrypted copy, `/api/folder-key/wrapped`); passkey-only sign-in is `/api/passkey/discover`
- `server/utils/records-text.js` + `clinical-prompts.md` (`patient-summary.records-in-context`) — the Patient Summary drafted from the records' full text (page-marked, File N order); the default private AI is Qwen3.8-Max (`server/utils/primary-models.js`, `MAIA_PRIMARY_MODEL`)
- `server/forum.js` — the Community Forum (Discourse): Ask questions posted as topics, and the forum's webhook emailing the maintainer (`DISCOURSE_*`, `FORUM_NOTIFY_EMAIL`)
- `server/public-ais.js` — the public AIs in the chat's AI menu (Personal AS): one chat provider per DO catalog model, probed at startup; listed but locked until the patient turns on `public-ai` (the chat route refuses until then). Images attached in chat stay in the browser and go only to models that read images
- `server/edition.js` — edition switch (`MAIA_EDITION`) and feature registry (~190 lines)
- `server/edition-routes.js` — every route's feature, and the /api feature gate. **Adding a route? Add it to `ROUTE_FEATURES`**, or `tests/backend/edition-routes.test.js` fails
- `server/utils/api-guard.js` — /api account-access guard: the session decides the account; in the Personal AS edition the admin acts for others only on `/api/admin/` and `/api/billing/` (~140 lines)
- `server/routes/gnap.js` + `server/gnap/` — GNAP personal AS (direct route): RFC 9421 signatures, grants, RS; reference client `scripts/gnap-client.mjs`
- `server/advisor-context.js` — what the private AI is told: the full edition's Policy Advisor, and the Personal AS edition's context on every private-AI turn (summary, rules, requests, features to turn on, and help with MAIA itself: their MAIA's state, their recent maia-log, MAIA in brief, and user-facing documentation for a how-to question). Proposals come back as fenced `policy-card` / `maia-feature` blocks (`src/utils/advisorProposals.ts`); only the patient's click saves or turns anything on
- `server/routes/gnap-out.js` — this MAIA asking another MAIA for its user (P11): pairwise keys, the email hand-off (`/gnap/client/finish/:id`), server-side waiting, answers sealed to the folder key → `Received/`; drafts come from the private AI as fenced `maia-request` blocks, sent only on the user's click
- `server/gnap/documents.js` + `server/routes/received.js` — documents others add (P9): descriptor and type checks, holds sealed to the patient's folder key, limits; the folder key and the holds for the patient's browser (`src/utils/folderKey.ts`, `src/utils/received.ts` write them to `Received/`)
- `server/routes/gnap-group.js` + `server/gnap/group.js` — GNAP group routing: the group's endpoint, fan-out of signed copies with a group attestation, sealed answers (the member's side is `receiveGroupCopy` in `routes/gnap.js`)
- `src/gnap/` + `src/components/RequestPage.vue` / `GroupRequestPage.vue` — the browser GNAP client and the requester's pages at `/r/<asId>` and `/g/<groupId>/request` (mounted by `main.ts`); `RequestsPanel.vue` is the patient's side
- `Documentation/Claude_Notes.md` — Claude's working notes (conventions, invariants, local test recipes), public; no secrets or vulnerability details there
- `Documentation/group_requests.md` — design of the Personal AS edition (phases P0–P12); `public/MAIA_Request_Map.html` (who runs what, how requests travel) and `public/MAIA_Group_Network.html` (how hosts, groups and people connect), served at those paths and linked from the welcome page — update them when a request path changes

## Environment Variables

The goal is to minimize secrets. Several values are **derived from the DO token** at startup so they don't need separate env vars.

### Production (DO App Platform) — required env vars

| Variable | Purpose |
|---|---|
| `DIGITALOCEAN_TOKEN` | Master secret. Used for DO API calls, to derive CouchDB password, session secret, admin passphrase, create DO Inference Model Access Key, and auto-discover/create the OpenSearch cluster. |
| `SPACES_AWS_ACCESS_KEY_ID` | S3-compatible access key for DO Spaces (cannot be derived from DO token — Spaces uses the separate S3 API). |
| `SPACES_AWS_SECRET_ACCESS_KEY` | S3-compatible secret key for DO Spaces. |
| `PUBLIC_APP_URL` | The public URL of the app (e.g. `https://test.agropper.xyz`). Controls secure cookies, trust proxy, and passkey origin. |

Optional: `MAIA_EDITION` = `full` (default) or `personal-as`, read once at startup (see `Documentation/Environment.md`). `MAIA_HOST_ROLE=group-only` makes an app a group-only host (no patient accounts, no private AIs, no health records; welcome page = `GroupHostWelcome.vue`), as for trustee.ai (`Documentation/Trustee_Host.md`).

Chat provider keys (`ANTHROPIC_API_KEY`, `CHATGPT_API_KEY`, `DEEPSEEK_API_KEY`) are **not needed** in production. All three providers are routed through DO Serverless Inference automatically. `GEMINI_API_KEY` is optional (Gemini is not available on DO Inference).

### Derived from DO token (no env var needed)

| Value | Derivation |
|---|---|
| CouchDB password | `HMAC-SHA256(token, 'maia-couchdb-admin')` base64url, first 32 chars |
| Session secret | `HMAC-SHA256(token, 'maia-session-secret')` base64url, first 32 chars |
| Admin passphrase | DO token used directly (pasted once at first admin login, then passkey takes over) |
| Admin username | Hard-coded to `admin` |
| CouchDB username | Hard-coded to `admin` |
| DO Inference key | Created via DO API, cached in CouchDB `maia_config/do_inference_key` |
| OpenSearch database ID | Discovered via DO API (`GET /v2/databases?engine=opensearch`), or created if none exists. Cached in CouchDB `maia_config/opensearch_database_id`. One cluster per account enforced. |
| Port | Defaults to `3001`; DO App Platform sets `PORT` automatically |

### Local development — `.env` file

| Variable | Typical value | Purpose |
|---|---|---|
| `PUBLIC_APP_URL` | `http://localhost:5173` | Local Vite dev server |
| `CLOUDANT_URL` | `http://localhost:5984` | Local Docker CouchDB |
| `DIGITALOCEAN_TOKEN` | `dop_v1_...` | Required for DO API calls |
| `SPACES_AWS_ACCESS_KEY_ID` | `DO00...` | Same as production |
| `SPACES_AWS_SECRET_ACCESS_KEY` | `f1Ru...` | Same as production |
| `SPACES_BUCKET` | `maia-dev` | Separate bucket for local files. Unset, local runs use `maia`, the production bucket |

For detailed environment documentation, see `Documentation/Environment.md`.

### DO token rotation warning

If the DO token is rotated, the derived CouchDB password changes but the CouchDB droplet still has the old one. Update the CouchDB admin password via `PUT /_node/_local/_config/admins/admin` or SSH to the droplet. Delete `maia_config/do_inference_key` and `maia_config/opensearch_database_id` in CouchDB so they are re-created on next startup. Session secret rotation logs out all users (they re-authenticate with passkeys).

## Testing
- `npm test` runs every vitest suite; `npm run test:backend` runs `tests/backend/`. Most suites use in-memory fakes. `auth`, `cloudant` and `health` need a local CouchDB (Docker, `admin`/`adminpass` at `localhost:5984`).
- Edition work: new backend tests run under both editions (`describe.each(EDITIONS)` with `setEditionForTests`), and `full` must behave exactly as before.
- supertest: pass `await serve(app)` (`tests/helpers/serve.js`), not the bare app. `request(app)` listens on `[::]` but connects to `127.0.0.1`, and on macOS another program's `127.0.0.1` listener can answer instead (intermittent 404s).
- UI flows still need manual testing in the running app.
- Build check: `npm run build` — the DO deploy runs `vue-tsc && vite build`, and `vue-tsc` fails on things vite tolerates (e.g. TS6133 unused declarations). `npx vite build` alone is NOT sufficient.
