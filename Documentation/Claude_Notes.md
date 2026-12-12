# Working notes for developing MAIA

These are the notes Claude (Anthropic's coding assistant) keeps while working on MAIA with the maintainer, Adrian Gropper. They're published because everything in this repository is public on purpose. They're for anyone, person or AI, who works on the code.

They leave out secrets and anything that would help an attacker: app and droplet identifiers, test addresses, and the details of fixed vulnerabilities. For the repository's instructions, see [CLAUDE.md](../CLAUDE.md). For the Personal AS edition's design and what each phase built, see [group_requests.md](group_requests.md) §14.

## How we work

- **Two repositories.** HIEofOne/self is where development lands: every PR goes there, into `main`. agropper/self mirrors production and is promoted by fast-forward (`git push upstream origin/main:main`) only when the maintainer says so. It is frozen as the demo while the Personal AS edition is built.
- **One short-lived branch per task**, cut fresh from `origin/main` and named `claude/<short-description>`.
  - Never stack a PR on another PR's branch: GitHub doesn't retarget it when the base merges.
  - Never push to a branch whose PR is open: PRs are squash-merged quickly, and late commits are orphaned.
  - Before deleting a branch, check that its tip is an ancestor of `origin/main`.
- **Bump the version with every code change.** The maintainer checks the version shown in the app to confirm new code is live. The pre-commit hook bumps the patch version when `server/` or `src/` files are staged; for parallel PRs, set distinct versions by hand.
- **Check before a PR.** Run `npm run build` (`vue-tsc` fails on things Vite tolerates) and the tests.
- **Stage files by name.** `.claude/settings.local.json` is tracked, but it holds the maintainer's local permission rules: never stage, revert or stash it.
- **Security fixes get minimal PR and commit text.** The repository is public.
- **Some actions stay with the maintainer:** deleting user data, sending email to users, changing production settings, and promoting to agropper/self.

## Hosting

- **DigitalOcean apps:**
  - the test app (test.agropper.xyz, built from HIEofOne/self);
  - production (maia.agropper.xyz, built from agropper/self), on the Personal AS edition since v2.0.0;
  - trustee.ai, a group-only host ([Trustee_Host.md](Trustee_Host.md)).

  All three set `MAIA_EDITION=personal-as`; no public host runs the full edition.
- **Shared infrastructure.** The apps share one CouchDB droplet, one OpenSearch cluster (the code allows one per account) and one Spaces subscription.
  - Each app but production sets `COUCHDB_DB_PREFIX` and `SPACES_BUCKET` (`test_`/`maia-test`, `trustee_`/`maia-trustee`), so their data stays apart. Production sets neither.
  - Never parse the bucket name as a URL.
- **Passkeys.** Hosts under agropper.xyz share one WebAuthn rpID, so user handles are host-qualified (`admin@maia.agropper.xyz`). Never register a bare handle: one host's passkey would evict another's.
- **Redeploy banner.** It appears only for a strictly newer server version. During a rolling deploy an old container can answer `/health`, and that must not look like a downgrade.
- **Cost.** DigitalOcean agents cost nothing while idle and only tokens are billed; OpenSearch is the largest line. Agents are limited by an account quota, though, which caps how many members a host can have. See [group_requests.md](group_requests.md) §12.
- **Email-verification bypass.** `MAIA_EMAIL_VERIFY_BYPASS` exists for testing on the test app only, and should be unset when testing ends. Never set it on production.

## Invariants not to regress

**Accounts and the API**

- The session decides whose account a request acts on (`server/utils/api-guard.js`, which runs before every `/api` route). A route belongs in `PRE_AUTH_ROUTES` only if it carries its own proof. Nothing there may create a session or change data without one.
- Never create a session without proof. The temporary-account cookie is signed.
- Local-development shortcuts use `isLocalDevRequest(req)`, which checks for a non-https `PUBLIC_APP_URL` and a loopback socket, never the Host header.
- Every route is listed in `ROUTE_FEATURES` (`server/edition-routes.js`). A test fails on a missing one.
- In the Personal AS edition the admin session acts for another account only on `/api/admin/` and `/api/billing/` routes (`ADMIN_ACCOUNT_ROUTES`, `restrictAdmin`): the admin manages accounts and Credits but can't open a patient's data through the app. The full edition is unchanged.

**Sharing**

- Rules are evaluated in this order: deny, explicit ask, allow, then ask by default. The two evaluators, `server/routes/policies.js` and `src/utils/policyCards.ts`, must agree; a parity test checks them.
- A requester is never told which rule decided. Only privacy-filtered copies leave. With no filtered copy yet, the answer is ask, never an empty share.
- Vocabulary v4 (`server/request-vocabulary.js`, [Blinded_Notary_Spec.md](Blinded_Notary_Spec.md) §3.2.1): a rule that shares covers a record category only when it names it (`categories`, or `ah-category` for that category); a rule that refuses or asks first with `everything` or `not-sensitive` covers every category. A rule about reading covers a question (`ask`); never the reverse. A category is never answered with the Patient Summary in its place (`artifactFor` returns nothing for it). The direct request endpoint accepts `urn:maia:access:record:v2` since v2.0.13; a group's endpoint and a group copy refuse it.
- What the patient is told when a request isn't shared automatically (`server/policy-explain.js`, spec §4.3) is built from the request and the rules by fixed templates, and every "always" option goes through `normalizeCard`. No language model writes or picks an option. Someone the patient invited (`verified-by-me`) is offered rules with identified answers and no deposit; everyone else gets the privacy-filtered form.
- The reasons and options reach the patient as `explain` on each waiting row of `GET /api/user-groups/requests` (`explainRequest` in `routes/gnap.js`, from the rules as they are now). They never go to the requester (I-4). The patient is offered one kind of rule: a question gets a rule about sharing (read), never an `ask` card, because an answer can draw out a category and two kinds of rule confused people. The `ask` action stays in the vocabulary for cards written another way. "Share only …" (`only` on the decision) narrows the grant itself before a token is issued. No rule is offered for a category with nothing on file.
- Record categories at the resource server (`server/gnap/records.js`, spec Step 7): a category is read from `<userId>/Lists/<category>.md` as `utils/lists-processor.js` writes it (a test runs the writer and reads its output, so change the two together). The grant fixes the categories, the period, the question and the form. A period keeps undated entries (an allergy list). A category with no list makes the request ask the patient; it is never answered in part by rule.
- Real names or made-up ones (`answerForm` in `server/gnap/grants.js`): made-up for every request path that exists today. Real names need a `…:v2` request, a requester the patient invited (`verified-by-me`), and unfiltered rules for every part or the patient's own Share. Made-up names are the patient's Privacy Filter list plus stand-ins for people the text names (`releaseMapping`); dates, places and values are not changed.
- Answers (`server/gnap/answers.js`, prompts `request.answer.*` in `clinical-prompts.md`): the model gets only what a read by the same grant would return, in the same form, with no tools. It is DigitalOcean-hosted (the patient's own model, then the default, then the low-cost one). An answer is kept in memory for the token's hour and never stored; at most three model calls per question; a slow one returns 202 and is collected later. The question's text goes to the patient's request list and the private AI's context (quoted as the requester's text), never into an email.
- A request from the requester's own words (`server/gnap/draft.js`, `POST /gnap/as/:asId/draft`, spec §3.2.2): the drafter gets the words, the vocabulary and today's date, never anything about the patient, so a draft is the same at every patient's address. Its reply is checked against the vocabulary (`checkDraft`) and must pass `parseAccessV2`; nothing is recorded for the patient and the words are not logged. The requester's page (`RequestPage.vue`) shows the draft and sends only on the requester's tap. The default model drafts first with JSON output (`response_format`): it takes about a second, where the low-cost model reasons for 4 to 10. Without a model, a keyword table drafts.
- How soon a waiting requester asks again (`nextWait` in `server/gnap/grants.js`): every 5 seconds for two minutes, every 15 for three more, then a minute doubling to an hour. A silent decline gets the same schedule (I-29), so keep one function for both.
- Mobile Preview (`src/components/MobilePreview.vue`, feature `mobile-preview`, Personal AS only): the patient phone's buttons act for real, through the same endpoints as the Requests tab. The physician phone is drawn from `requesterView` in `routes/gnap.js`, which reports only what the requester's own device would be told (a silent decline or an ignored request shows as waiting) and reads without an audit entry or a model call. An answer shows there only while the server still holds it for the requester (memory, one hour, lost on restart). Each page is a conversation: the requests one `maia_thread` names (spec §3.2.3; a request without one is its own), plus what the patient sent into it. Every Send opens an in-phone sheet: physician → a request drafted from the words, or a message (`notify` with `maia_message`, which the twin never answers); patient → their words (`/reply`) or a question to the twin (`/ask`). The patient's entry goes to an open request of that physician in the conversation (`channelFor` in the component), carrying the conversation's `thread`. Since v2.0.17 the twin's question is private: `patientAsk` sends it to the patient's own private AI through `server/private-ask.js` (the chat's agent, identity line and edition context, plus a line saying it is a visit and what the physician wrote, and the conversation's earlier twin turns), no rule is consulted, and the Q&A is kept on the patient's own row (`twinAsks`). Only `…/ask/share` with `share: true` puts it on the grant (`patientShare`: stored, pseudonymized unless `verified-by-me`); `share: false` marks it kept. A rule with party `requester` (the signing key's RFC 7638 thumbprint, carried in every direct grant's `policyRequest.party.thumbprint`) and `action: 'ask', scope: 'everything'` lets that one requester ask anything: `asksAnything` in `gnap/grants.js` switches the RS answer to `privateAsk` with audience `requester` (summary only, no rules/requests), basedOn "The whole record". The private AI is unavailable locally with an invalid DO token; tests fake `privateAsk`. Cited pages, "(p. 12)", open the PDF from `/api/user-status` `initialFile`, as the Lists page does.
- The Requests tab says which rule answered (`decidedBySentence` on the request row, written when a rule decides). The requester's side never gets it.
- A rule never silently changes meaning. Bumping the policy vocabulary needs a [Policy_Vocab_Changelog.md](Policy_Vocab_Changelog.md) entry. Never remove a value from a rank map while stored rules may use it: an unknown rank fails open.
- In the Personal AS edition:
  - no rule acts until the patient confirms it, and nothing is shared until sharing is on;
  - every request enters through GNAP, and data leaves only from the resource server, to a key-bound token;
  - a MAIA never sends a request just because it received one;
  - the private half of the folder key never reaches the server in the clear. Since v2.0.4 the server may keep one copy encrypted in the browser with a key derived from the passkey's PRF secret (`src/utils/passkeyFolderKey.ts`, `/api/folder-key/wrapped`), bound to that passkey's id and to the current folder key; the server can't open it, and the PRF secret never leaves the page.
- Messages between group members are sealed in the browser (`src/utils/memberMessages.ts`, label `maia-member-message-v1`) to each recipient's message key, which is the public half of their folder key, registered with the group (`POST /api/groups/:groupId/message-key`, signed by the member). Hosts store the inbox and the sender's copy sealed. Host keys seal only for members who haven't registered a message key yet (`hostSeal`, reported as `hostReadable`), and for machine traffic (AS requests, GNAP group copies), so rules answer while the patient is offline. Never add a path where a host opens or stores a sealed member message's text.
- The AI advises and drafts. The deterministic evaluator and the patient's own clicks are the only deciders.
- Public AIs are listed in the chat's menu but stay locked until the patient turns on Public AIs, and a clinician's guest session sees them only when the patient did. A public AI never gets the private AI's context (summary, rules), only the chat. An image attached in chat stays in the browser, is never saved, and goes only to a model that reads images.
- Credits are prepaid service fees: not refundable, not transferable, not cash.

**Records and the Patient Summary**

- The Patient Summary draft reads the records' full text when it fits (`server/utils/records-text.js`, prompt `patient-summary.records-in-context`); the deterministic blocks are anchors only where they are facts. Over the budget it falls back to the extracts and the knowledge base. Keep File N numbering on `recordFilesForLegend` so citations link.
- `GET /api/records/overview` (feature `summary`) is the setup index offer's context: files, bytes, pages, the Apple Health file, whether all of it fits the summary's budget, and the index estimate (`indexEstimateMinutes`, given even when records-index is off; the pipeline's estimate is not). The Workbook's Patient Summary waits for a running index (`waitForIndexing`, skippable) and for the private AI, showing elapsed time from `startedAt` / setup-status `agentSince` (profile `createdAt`, else `emailVerifiedAt`, else `createdAt`).
- Adding a passkey never waits for the private AI in the Personal AS edition, and a failed start never fails it (the passkey is already saved). `ensureUserAgent` releases its per-user lock in a `finally`: a lock left behind made every later call for the account wait forever.
- Indexing errors carry their reason: `kbIndexingStatus.error` → the pipeline's `indexed.error` → `IndexProgress.error` → `indexErrorWords` (setup checklist, with Try again; More features; Saved Files). A failed DO indexing job and the hour-long polling timeout now record `phase: 'error'` too (they used to leave the stage "running" until it went stale).
- The setup checklist's rows scroll and its Sign out / Done row stays in view: on a short window the footer used to fall below the fold, leaving no visible way to sign out.
- Notable Lab Trends is a nested list (prompt `patient-summary.records-in-context`): a line per test, then its results newest first, 8 at most. Newest first matters: told to keep "the 8 most recent" while listing oldest first, Qwen kept the oldest.
- Private AI labels come from the model, not "GPT": `/api/chat/providers` returns `primaryLabel` (the profile's `modelDisplayName` or the default model before the agent exists).
- Nothing generates or overwrites the Patient Summary without the patient's consent. Verification is a stamp (`patientSummaryVerifiedAt`) that only the patient's own acts set, and any unverified save clears it.
- In the Personal AS edition, current medications are a section of the summary and are verified with it.
- Companion mode (a phone, or Safari: no File System Access API): an existing MAIA opens with its passkey, including passkey-only sign-in (`/api/passkey/discover`, the account named by the `<userId>@<host>` user handle; another host's passkey is refused). A new MAIA still starts in Chrome on a computer. Folder writes there return no-folder quietly; the summary and rules PDFs are noted (`/api/setup/folder-catch-up`) and rewritten at the computer's next sign-in (`src/utils/folderCatchUp.ts`); `Received/` and the request log already catch up. Messages open once the folder key is unlocked with the passkey (`PhoneAccess.vue`, the thread's Unlock).
- In the Personal AS edition, setup's folder step uploads the folder's record PDFs at once (`uploadFolderRecords` with `markAppleHealth`, so the Apple Health route finds its export) and offers indexing in Saved Files. Indexing started there returns to the checklist when it ends or when the patient leaves Saved Files, and a reload during indexing opens the checklist, which shows its time. The estimate is `indexEstimateMinutes` in `server/records-pipeline.js`.
- The MAIA folder is where records live. Never ask the patient to pick a record that is already there. `isMaiaGeneratedFile()` is the one list of files MAIA writes there.
- The secondary private AI is chosen by the user and never created automatically. It never falls back to the primary.

**Storage and logs**

- `saveDocument` upserts and borrows the latest `_rev` when a document has none. Keep the `_rev` you read, or you overwrite someone else's change.
- Never log request bodies: some carry keys.

## Local testing

- **Backend.** Run it against a local CouchDB (Docker, `admin`/`adminpass`, `CLOUDANT_URL=http://localhost:5984` with no credentials in the URL; five failed logins lock the admin out for minutes). Set `DIGITALOCEAN_TOKEN` to an invalid value and leave `RESEND_API_KEY` empty, so no real agents or email are created. Set `MAIA_EDITION=personal-as` for the new edition.
- **Folders in an automated browser.** An origin-private file system handle (`navigator.storage.getDirectory()`), stored as the user's folder handle, stands in for a picked folder.
- **After a backend restart**, `POST /api/temporary/restore {userId}` re-signs a temporary account in the same browser.
- **AI answers without DigitalOcean.** A small OpenAI-compatible mock server, set as a test user's agent endpoint, lets drafts complete locally.
- **supertest:** pass `await serve(app)` (`tests/helpers/serve.js`), not the bare app.
- **Record categories and questions from the command line.** `node scripts/gnap-client.mjs --as <request link> --categories lab-results,conditions --from 2025-01-01`, or add `--ask "…"` for a question. The patient needs an Apple Health file (its Lists) and a rule that names the categories; with no rule the request waits in their Requests tab, where "Always handle requests like this…" makes the rule. Add `--log <file.md>` to append the request, each step with its time, and the response to a file. The response is the patient's data: keep that file with the patient's own files, never in the repository.
- **A request from typed words.** `node scripts/gnap-client.mjs --as <request link> --say "what was her last TSH?"` drafts, prints the draft and sends it; `--draft-only` stops before sending. In a local run give the client the public address (`http://localhost:5173/gnap/as/<asId>`), not the backend's port: the server rebuilds the signed address from `PUBLIC_APP_URL`, and `:3001` fails with "bad signature". Drafting and answers need `DO_INFERENCE_KEY` in `.env` when the run has no working DigitalOcean token.
- **Mobile Preview in a local run.** Turn it on in Workbook → More features (or set `features['mobile-preview'].enabledAt` on the user doc). Its physician phone sends real requests from the same browser (IndexedDB list `requests:preview:<asId>`, kept apart from the request page's), as an unverified requester with no email check; its patient phone replies through `POST /api/user-groups/requests/:id/reply`. Start the isolated backend **before** `npx vite`: the Vite config starts its own backend on :3001 when nothing is listening there, and that one has no `COUCHDB_DB_PREFIX`.
- **Headless Chrome screenshots:** delete the old PNG first, or a failed run leaves the stale file.
- **DigitalOcean model quirk:** Kimi K2.5 needs `temperature=1` and `top_p=0.95`.

## Documents

- [group_requests.md](group_requests.md): the Personal AS edition, its design and a log of each phase.
- [MAIA_Request_Security_Privacy_Design.md](MAIA_Request_Security_Privacy_Design.md): the security baseline and invariants. The PDF in `public/` is an older snapshot, regenerated only when the maintainer asks.
- [Blinded_Notary_Spec.md](Blinded_Notary_Spec.md): the specification the digital-twin work follows (invitations, the request vocabulary, UCAN, the Notary). It is revised as each part is built; its §10 says what MAIA implements, and a test checks its vocabulary tables against the code.
- [Groups.md](Groups.md): how groups were built. [Groups_Design.md](Groups_Design.md) is the design conversation that started them, including adoption strategy, digital twins and payments.
- [Ask_MAIA_Brief.md](Ask_MAIA_Brief.md): the current overview at the head of "Ask about MAIA"'s knowledge pack (the welcome page's box and `/ask`). Update it when something a visitor would ask about changes. The pack also holds a code map built from each file's first comment, so a new file should start with a one-sentence comment saying what it's for, and the PR history, so a PR's first paragraph should say what it changed. The tools read only the allow-listed text files in `server/ask-maia.js`; a new top-level folder needs adding there.
- The diagrams, `public/MAIA_Request_Map.html` and `public/MAIA_Group_Network.html`: update them when a request path changes.
- **The overview slide deck,** `public/MAIA-overview.pdf`, is exported from the maintainer's Keynote master. When generating slides with pptxgenjs, never emit connector lines with a negative width or height; use flipH/flipV instead.
