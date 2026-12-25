# Patient-Controlled Capability Authorization with a Blinded Notary

**Technical specification, version 0.5 (working draft)**

Protocols: GNAP (RFC 9635) · UCAN 1.0 · SD-JWT VC (IETF draft, built on SD-JWT, RFC 9901) · WebAuthn / Passkeys · MCP

*Version 0.27 (2026-12-24). v0.4 is the baseline as received; v0.5 was the first revision made in this repository. Text added or changed since is marked "(v0.5)", "(v0.6)", "(v0.7)", "(v0.8)", "(v0.9)", "(v0.10)", "(v0.11)", "(v0.12)", "(v0.13)", "(v0.14)", "(v0.15)", "(v0.16)", "(v0.17)", "(v0.18)", "(v0.19)", "(v0.20)", "(v0.21)", "(v0.22)", "(v0.23)", "(v0.24)", "(v0.25)", "(v0.26)" or "(v0.27)". [Section 9](#9-changes-from-v04) lists every change, [Section 8.1](#81-open-issues-from-the-v05-review) lists the issues still open, and [Section 10](#10-maia-implementation-status) says which parts MAIA implements.*

> **Companion Reading, Governance Alignment & Version Changes**
>
> **Companion Substack Essay:** One Passkey for 2,000 Patients — <https://trustee.substack.com/p/one-passkey-for-2000-patients>
>
> **Foundational Perspective:** A Fork in the Road for Agentic AI — <https://trustee.substack.com/p/a-fork-in-the-road-for-agentic-ai>
>
> **Governance Framework:** Aligned as a candidate healthcare protocol for self-regulating Notary accreditation and dispute resolution modeled on the Digital Fiduciary Initiative (<https://digitalfiduciary.org>).
>
> **New in v0.4:** Adds DoS mitigation and processing-cost protection for non-commercial, self-hosted Patient Agents via a Notary-escrowed Processing Deposit (Section 4.2, Step 4–6 updates, Listing 4, and Section 8).
>
> **New in v0.5:** Distinguishes invited users from other requesters and sets their defaults (Section 1.1); adds deployment profiles, including a first demonstration without a Notary (Section 1.2); defines one request vocabulary for GNAP, the patient's rules and UCAN (Section 3.2.1); makes the invitation single-use and says what redeeming it binds (Steps 1–3); specifies what happens when a request is not fulfilled automatically (Section 4.3) and outlines requests drafted from speech (Section 4.4); corrects the SD-JWT VC citation and the UCAN bearer mode; and records open issues (Section 8.1).
>
> **New in v0.6:** Says what a co-located Resource Server returns for record categories and for a question, and how an answer is written (Step 7, Listing 6); says exactly what "pseudonymized" covers and when an answer is identified (Section 1.1); states the limit of a rule that allows only questions (Section 3.2.1); and adds open issues 12–17 (Section 8.1).
>
> **New in v0.7:** The patient is offered one kind of rule. A question is offered a rule about sharing, not a rule for questions alone (Sections 3.2.1 and 4.3). "Share less" narrows the grant itself, and the patient is told when there is nothing on file for part of a request (Section 4.3). A requester's own words are turned into a request (Section 3.2.2, Listing 7), and a waiting requester hears back within seconds (Section 4.3).
>
> **New in v0.8:** The patient may answer a request in their own words. On a waiting request the reply is the whole answer and nothing from the records is released; on a request already shared it travels with what is read (Section 4.3, Step 7, Listing 8). Adds open issues 21 and 22 (Section 8.1).
>
> **New in v0.9:** An encounter is a conversation among the requester, the patient and the patient's twin. A requester's client names the conversation, and either person may write to the other without the twin answering: the requester by a message, the patient by a reply (Section 3.2.3). The patient may also ask their twin in front of the requester, who sees the question and the answer (Section 4.3, option 7, Listing 9). Entries and answers cite the page of the patient's export they come from (Step 7, Listing 6). Adds open issues 23 to 28 (Section 8.1).
>
> **New in v0.10:** The patient is not a requester. When the patient asks their twin, the question goes to their own private AI with their whole record, as in their private chat with MAIA, and only the patient sees the answer; they then share it with the requester or keep it (Sections 3.2.3 and 4.3, Listing 9). A rule may name one requester by the key their client signs with, and may let that requester ask anything, answered from the whole record (Sections 3.2.1 and 4.3, option 8). Resolves open issues 23 and 24; adds open issues 29 to 32 (Section 8.1).
>
> **New in v0.11:** The invitation of Steps 1–3 is built under Profile H. The patient makes a one-time link, says how long it stays open, and ticks whether the person may ask anything (ticked by default). The clinician opens it, continues with a passkey on the host, and redeems it once; their requests are then from an invited user, with identified answers and no deposit, on any device they add. A rule may name that person instead of a key (Section 3.2.1, vocabulary v6). The clinician follows their own conversations on their phone. Withdrawing stops their devices, their next read and the rule it added. Resolves open issue 29 for invited users; adds open issues 33–38 (Section 8.1).
>
> **New in v0.12:** A page cited to an invited user opens for them: the Patient's Agent returns that one page of the patient's file, and only when it was cited to them with real names (open issue 28).
>
> **New in v0.13:** The encounter runs on two phones. Each phone is told at once when something it shows changes, so a message, a decision or an answer appears on the other phone within about a second, and a client whose request the patient has decided may continue at once (Sections 3.2.3 and 4.3). On a phone, the patient's host opens to the patient's side of the encounter once their twin has a Patient Summary.
>
> **New in v0.14:** A phone in the encounter can listen. What is said is written out by a speech service the patient turned on, each statement is kept with the conversation with who said it, and a request is drafted from what the clinician says. The clinician sends it with one tap; nothing is sent from speech alone (Section 4.4, Listing 10).
>
> **New in v0.15:** The patient may write to someone they invited for as long as the invitation stands, not only within the hour a token lasts, since an invited requester reads with their own sign-in (Step 7). A listening phone opens its microphone from the tap itself, before it asks for a session (Section 4.4).

> **New in v0.16:** A question the patient says aloud may be asked of their twin with one tap on their own phone. It is the patient's private question to the twin (Section 3.2.3), not a request, and it names the statement it came from (Section 4.4).
>
> **New in v0.17:** Information leaves by deterministic policy, and that now includes what the patient asks for. The patient is under a policy too, their own, which lets them read and ask about everything. Their words become a request first, as a requester's do: asked for records, they get the records themselves, copied, and no model rewrites them; only a question goes to a model. Whatever a model writes is labelled as such wherever it is shown, also after the patient shares it, and a rule that lets one requester ask anything now lets them read the records too (Section 3.2.4, Listing 9, policy vocabulary v7). Spoken commands are not requests (Section 3.2.4). Reverses the v0.10 "no rule applies to the patient"; adds open issues 48 to 51 (Section 8.1).
>
> **New in v0.18:** The patient has a conversation of their own with their twin, the first page of their phone (Section 3.2.4). It is the owner acting on their own record: no requester, no grant, no request. Asked for records, the twin returns the records; asked a question, their private AI answers, labelled as written by AI. Nothing in it reaches anyone else.
>
> **New in v0.20:** Whether a visitor is in the room now decides what they are asked. A one-time invitation may be shown in person, for ten minutes, and used with a name only; the passkey comes later. An invitation link asks for no email unless the patient ticks it. A visitor at the request address who says they are with the patient sends no email, and only the patient's *Let them in* admits them; anyone else verifies an email before their request is sent (Steps 3 and 4).
>
> **New in v0.21:** A clinician speaking in an encounter can put a question to the twin by saying its name first ("MAIA, what else should I be asking about?"): that is their tap, and their phone sends the drafted request at once (Section 4.4). Any question they said, or typed with Ask MAIA, that names no category is asked of the whole picture rather than dropped. An invited clinician's rule that shares real names now decides over an older rule that shares the privacy-filtered form. And the clinician can save their own record of the patient, as a PDF made on their phone.
>
> **New in v0.23:** A visit is a record on the Patient's Agent, not something each phone remembers. It opens the moment a guest joins in the room, and every phone and window is drawn from it, so one that slept, reloaded or was looking elsewhere goes back to the visit. Listening belongs to the visit: an interruption doesn't end it, only a person does, and it never lands in another clinician's conversation (Section 4.4 items 7 and 11).
>
> **New in v0.24:** A withdrawn invitation can be put back, but only by the patient, and only when the clinician asks. A clinician the patient stopped, or whose visit or conversation the patient ended, may ask to restart; the patient's *Let them in* restores the same invitation, with its devices, its rule and its conversations (Section 1.2).
>
> **New in v0.25:** The patient may hold a visit with no guest (*Just me*), for a conversation with someone who isn't on the Patient's Agent: in the room, on a phone call or a video call. Only the patient's phone shows it; it may listen there, nothing said is drafted, and what the patient asks their twin there stays on that page. Someone else who spoke may be given a name, which goes on everything that voice said in the session (Section 4.4 items 1 and 11).

> **New in v0.26:** Past the last conversation on the patient's phone, their own private AI suggests the three most important questions to ask in it, from the summary, their records and that conversation. It is asked as the patient's own question, under their own policy; nothing is kept, and the conversation is untouched. A clinician whom a rule lets ask anything may ask the same on their own phone, as one of their whole-record questions; that answer is shown to the patient, and enters the clinician's record once their device has shown it (Section 3.2.4).
>
> **New in v0.27:** When a visit begins, the patient's phones ask whether to listen until the patient answers, and a "not now" is kept with the visit for every phone (Section 4.4, item 7).

> **New in v0.22:** Who spoke is settled before anything said is used. The patient's phone listens, offered the moment a guest joins in the room; the first time a voice is heard, both phones show what it said with the two people's names, and a tap on either phone names it. Until then what that voice says waits, unshown and undrafted (Section 4.4). The twin's name is written as MAIA, the patient's own question put to the twin by name is asked of it at once, privately, and a short command such as "sign out" is offered on the speaker's phone and done only with a tap.

## 1. Purpose & Design Principles

This specification defines a minimal-trust authorization architecture that enables a Patient (Resource Owner) to grant scoped, verifiable capabilities to an Accountable Requesting Party (User) and their autonomous agent, fulfilled on a best-effort basis by a Resource Server (including FHIR APIs or Model Context Protocol servers). It is designed to preserve human agency in agentic workflows without imposing unworkable authentication overhead on clinicians.

- **One Passkey per Clinician:** A Notary acts as a Passkey Identity Provider (IdP) so a physician with 2,000 patients manages a single synced Passkey rather than 2,000 separate Relying Party credentials across individual Patient Agents.

- **Autonomous Execution:** Everything after initial Passkey authentication—including authorization requests, blinded logging, offline sub-delegation, and Resource Server invocations—can execute autonomously via the User's Agent.

- **Lightweight, Non-Commercial Patient's Agent:** The Patient's Agent is conceived as potentially non-commercial, compiled from open source, self-hosted, and unregulated. It verifies credentials and log receipts statelessly without operating a WebAuthn Relying Party, storing full identity directories, or maintaining commercial billing infrastructure.

- **Economic DoS Protection:** Because commercial Notaries and Resource Servers can charge for their services while a personal Patient's Agent cannot easily absorb compute or spam floods, incoming requests carry a lightweight Processing Deposit escrowed at the Notary.

- **Zero-PII Notary Logging:** The Notary anchors accountability and deposit escrow using salted hash commitments and never learns patient identifiers, Resource Server endpoints, or clinical scopes.

- **Decoupled Trust & No Lock-In:** Identity verification (Notary), consent policy (Patient's Agent), and data hosting (Resource Server) are strictly decoupled via open protocols and DIDs.

### 1.1 Invited Users and Other Requesters (v0.5)

A Patient's Agent meets two kinds of requester and treats them differently by default:

| | **Invited user** | **Other requester** |
|---|---|---|
| **Who** | Has redeemed an invitation from this patient (Steps 1–3). | Anyone else who reaches the patient's request endpoint (Step 4). |
| **Answers** | Identified by default: the patient's name and other identifiers are left in place. | Pseudonymized by default: identifiers are replaced before anything leaves. |
| **Processing Deposit** | None. The patient's invitation is the protection against abuse. | As the patient's policy requires (Section 4.2). |
| **Standing** | The patient's own act, recorded at the Patient's Agent and revocable there. | Whatever the request proves: a Notary credential, a verified email address, or nothing. |

Both columns are defaults. The patient's rules can narrow either one, for example by pseudonymizing answers to an invited user or by asking the patient first. An invitation establishes that the patient chose this requester. It does not by itself establish that the requester is a licensed clinician; that claim comes from a Notary credential (Step 3).

**When an answer is identified (v0.6).** An answer leaves with real names only when all of these hold: the requester is an invited user; the request did not ask for the pseudonymized form; and either the patient approved the request themselves, or rules that share unfiltered cover every category in it. In every other case the answer is pseudonymized. A rule cannot widen an other requester to identified answers: that takes an invitation. (v0.21) When several rules allow the same request, a rule that shares unfiltered decides over one that shares the privacy-filtered form, whichever was saved first: an invited clinician's own rule is not undone by an older rule for anyone. A rule that refuses still decides first.

**What pseudonymized means (v0.6).** The names of people are replaced with made-up ones: every name in the patient's own list of names to replace, and any other person the records name with a credential, a title or as an author. A made-up name is the same each time, so answers stay consistent with each other. Dates, places, organizations and values are left as they are. Pseudonymized is therefore not de-identified in the sense of HIPAA Safe Harbor (open issue 15).

### 1.2 Deployment Profiles (v0.5)

The same protocol runs in three arrangements. They differ in who verifies what, not in the vocabulary or in the patient's rules.

| **Profile** | **Arrangement** | **What the Resource Server accepts** | **Revocation** |
|---|---|---|---|
| **A. Co-located** | The Patient's Agent is both the authorization server and the Resource Server. | A key-bound GNAP access token. The Patient's Agent re-evaluates the patient's rules on every read. | Immediate: a changed rule or a withdrawn invitation stops the next read. |
| **B. Separate Resource Server** | The Resource Server is another domain (a laboratory, a vaccine registry, an EHR), bound as in Section 3.1. | A UCAN Invocation over a delegation chain rooted in the Patient's Agent DID, verified offline (Step 7). | Bounded by the delegation's exp. A short exp and a revocation feed are REQUIRED. |
| **H. Host-held passkey (first demonstration)** | There is no Notary. The host that runs the Patient's Agent is the passkey Relying Party for invited users, and one passkey serves every patient on that host. | As Profile A. | As Profile A. |

Profile H exists so that the invitation, the request vocabulary and the patient's experience can be demonstrated before a Notary is available. (v0.11) As built, the patient withdraws an invitation in one step, before or after it is redeemed; a withdrawn invitation stops the next request from any device bound to it, the next read of anything already granted, and the rule it added. It deliberately sets aside two principles of this section: the host operates a WebAuthn Relying Party, and there is no blinded log and no deposit. It issues no credential that another host would accept, so it proves only that a requester is the party who redeemed a given patient's invitation. Passkeys cannot move between Relying Party IDs, so a clinician who later uses a Notary creates a new passkey there. A Patient's Agent SHOULD therefore record an invited user as (issuer, subject identifier), so that the record survives a change of issuer. (v0.24) A withdrawn invitation stays withdrawn unless its clinician asks to restart, once, and the patient lets them back in; that puts back the same invitation, subject identifier, devices and rule, so their earlier conversations are theirs again. Nothing else does. After the patient declines, the clinician may ask again only after ten minutes, and a clinician the patient took off their list of guests can't ask.

## 2. System Actors & Cryptographic Anchors

| **Actor** | **Protocol Role & Economic Model** | **Cryptographic Anchor** | **Trust Boundary & Responsibilities** |
|---|---|---|---|
| **Patient** | Resource Owner (RO)<br>(Individual) | Root policy authority on Patient's Agent | Configures accepted Notary DIDs, minimum required VC claims, deposit policy, RS trust bindings, and revocation policies. |
| **Patient's Agent** | GNAP AS & UCAN Issuer<br>(Non-commercial / Open-source / Unregulated) | Stable root DID (e.g., did:web:agent.patient.example) | Verifies deposit receipts, SD-JWT VCs, and blinded logs locally; mints UCANs; retains minimal unmasking evidence. |
| **Notary** | Passkey IdP, VC Issuer, Blinded Log & Deposit Escrow<br>(Commercial / Institutional) | Trusted DID (e.g., did:web:notary.example) | Hosts the single Passkey RP ID; issues key-bound SD-JWT VCs; operates append-only blinded log, refundable deposit escrow, and break-glass unmasking as a neutral witness. |
| **User** | Accountable Requesting Party (RqP)<br>(Clinician / Authorized Agent) | Single synced Passkey bound to Notary RP ID | Authenticates at the Notary; funds Notary account/deposits; bears legal and audit accountability via Notary escrow. |
| **User's Agent** | Autonomous Client / MCP Host<br>(Commercial or Open-source) | Local did:key (Ed25519) bound via VC cnf | Holds SD-JWT VC, stakes blinded commitments/deposits, signs GNAP requests, sub-delegates UCANs, and signs UCAN Invocations. |
| **Resource Server (RS)** | Best-Effort Executor / MCP Server<br>(Commercial / Institutional) | Target sub / aud DID (e.g., did:web:rs.example.org) | Verifies UCAN chains offline against Patient's Agent root DID; unaware of Passkeys or Notaries; may meter or charge for fulfillment. |

## 3. RS-to-Patient-Agent Trust Bootstrapping & Capability Vocabulary

Because this architecture eliminates UMA 2.0's runtime Protection API (PAT) and resource registration endpoints, two lightweight prerequisites must be established before the 7-step flow executes: binding a patient's record at the Resource Server to their Patient Agent's DID, and agreeing on a shared capability vocabulary.

### 3.1 Out-of-Band Trust Bootstrapping (Replacing UMA PAT)

For a Resource Server (such as an EHR, lab portal, or personal health MCP server) to accept UCAN Delegations signed by a Patient's Agent, the RS must record a binding between the patient's local record identifier and the Patient Agent's root DID:

- **1. Patient-Authenticated Binding:** The Patient logs into the Resource Server's existing patient portal (using standard portal authentication) and registers their Patient Agent's stable root DID (e.g., did:web:agent.patient.example) along with an optional revocation feed URL.

- **2. Cryptographic Proof of Control:** The RS issues a short-lived challenge nonce; the Patient's Agent signs the nonce with its root DID private key (or returns a signed setup attestation) so the RS confirms active control before persisting the mapping (patient\_record\_id -\> patient\_agent\_did).

- **3. Zero Runtime Coupling:** Once bound, the RS requires no ongoing PAT token refresh, no resource-set registration calls, and no synchronous token introspection against the Patient's Agent. Key rotation is handled natively via standard did:web document updates.

### 3.2 Interoperable Capability Vocabulary (cmd & pol)

Without a resource registration API, the Patient's Agent and Resource Server rely on a minimal, standardized capability vocabulary inside UCAN cmd and pol fields so best-effort fulfillment works predictably across implementations:

- **Clinical / FHIR Resources:** Map UCAN cmd strings to hierarchical clinical actions (e.g., /fhir/read, /fhir/search) with pol constraints aligned to SMART on FHIR v2 resource scopes (e.g., resourceType: "Observation", category: "laboratory", date\_after: "2026-01-01").

- **MCP Resources & Tools:** When targeting an MCP Server, map UCAN cmd strings to /mcp/resources/read and /mcp/tools/call with pol constraints restricting allowed URI prefixes (e.g., fhir://patient/labs/\*) or specific tool names and argument bounds.

#### 3.2.1 Shared Request Vocabulary (v0.5)

One vocabulary is used in four places: the GNAP access request (Step 5), the patient's rules (Step 6), the UCAN cmd and pol (Steps 6–7), and the request an agent drafts from a clinician's words (Section 4.4). A value that is not in the vocabulary is refused, never coerced into a nearby one.

**Commands.** A rule that allows read also allows ask for the same categories, because an answer discloses no more than the records it is drawn from. A rule that allows only ask never releases the records themselves.

(v0.7) The patient is not offered a rule that allows only ask. When a question waits for the patient, the rule offered is one that allows read, which covers the question and later reads alike (Section 4.3). A rule that allows only ask stays valid for software that writes rules directly.

(v0.6) A rule that allows only ask limits the form of what leaves, not its content. An answer is written from the records in the named categories, so a requester who asks enough questions can learn most of what those categories hold. The patient should name in an ask rule only categories they would let that requester learn about (open issue 12).

| **UCAN cmd** | **GNAP action** | **Meaning** |
|---|---|---|
| /record/read | read | Return the records in the named categories. |
| /record/ask | ask | Answer one question, using only the records in the named categories. |
| /record/add | add | Add a document to the patient's record. |
| /record/notify | notify | Reach the patient. No record data is returned. |

**Constraints.**

| **Constraint (pol)** | **GNAP access member** | **Values** |
|---|---|---|
| Category | datatypes | One or more of the categories below. |
| Period | period.start, period.end | Calendar dates. Either may be omitted. (v0.6) The period selects dated entries. An undated entry, such as an allergy list, is a standing fact: it is always included and marked undated. |
| Purpose | purpose | clinical, research, public-health, peer-support, marketing. |
| Form | form | identified or pseudonymized. The request states a preference; the patient's rules decide (Section 1.1). |

**Categories.** The first set is what a patient's own export of their records already separates, plus two documents the patient has verified. Each maps to a SMART on FHIR v2 resource scope, so a separate Resource Server (Profile B) can evaluate the same policy against its own data.

| **Category** | **Contents** | **SMART on FHIR v2 equivalent** |
|---|---|---|
| allergies | Allergies and intolerances | AllergyIntolerance |
| clinical-notes | Visit and progress notes | DocumentReference?category=clinical-note |
| clinical-vitals | Vital signs | Observation?category=vital-signs |
| conditions | Problems and diagnoses | Condition |
| immunizations | Immunizations | Immunization |
| lab-results | Laboratory results | Observation?category=laboratory |
| medication-records | Prescriptions and medication history | MedicationRequest |
| procedures | Procedures | Procedure |
| patient-summary | The summary the patient has reviewed and verified | Composition (International Patient Summary) |
| meds-allergies | The current medications and allergies the patient has verified | MedicationStatement, AllergyIntolerance |

*Listing 5: The same request as a GNAP access object and as a UCAN capability (v0.5; the UCAN policy is illustrative).*

```json
{
  "type": "urn:maia:access:record:v2",
  "actions": ["ask"],
  "datatypes": ["lab-results", "medication-records"],
  "purpose": "clinical",
  "period": { "start": "2026-01-01" },
  "question": "What was the most recent hemoglobin A1c?",
  "form": "identified"
}
```

```json
{
  "cmd": "/record/ask",
  "pol": [
    ["all", ".datatypes", ["or", [["==", ".", "lab-results"], ["==", ".", "medication-records"]]]],
    ["==", ".purpose", "clinical"],
    ["==", ".form", "identified"],
    [">=", ".period.start", 20260101]
  ]
}
```

UCAN 1.0 compares only numbers with >= and <=, so dates in pol are written as YYYYMMDD integers. Under Profile B the GNAP access object also carries locations, naming the Resource Server (RFC 9635 Section 8.1).

(v0.10) **One requester, who may ask anything.** A rule may name one requester: the key their client signs requests with (its RFC 7638 thumbprint), with the name they gave as a label. Until the invitation binds a passkey to an invited user (Steps 1–3), that key is how the Patient's Agent knows a requester again; it identifies a device, not a verified person (open issue 29). One rule can be said only of one requester: that they may ask anything. It covers a question about any category, and the answer is written by the patient's own private AI from the whole record, not only from the categories the request names (Step 7); it is pseudonymized unless the requester was invited. It is the one rule whose answer is not bounded by what a read of the same categories would release, so its sentence says so, it is offered only by name on a question from that requester (Section 4.3, option 8), and it is saved only by the patient's tap (open issue 30). In UCAN it is /record/ask with no category constraint, delegated to that requester's key.

(v0.11) **The person the patient invited.** A rule may instead name an invited user: the subject identifier the Patient's Agent recorded when they redeemed the invitation (Step 3), with the name they gave as a label (vocabulary v6). It matches that person's requests from every device bound to the invitation, and no one else's, and its sentence says "(whom I invited)". A rule names exactly one of a key or a person. A request from an invited user carries both their key and their subject, and counts as verified by the patient (`verified-by-me`), the strongest identity a rule can require. When the patient ticks it on the invitation, redemption adds the rule that this person may ask anything, with real names; the patient's tick is their confirmation of it. In UCAN the audience is the DID of that subject's current key, re-delegated when a device is added.

#### 3.2.2 A Request from the Requester's Own Words (v0.7)

A clinician should not have to know the vocabulary. The Patient's Agent offers an endpoint that turns what a requester types (later, says) into a request in the vocabulary of Section 3.2.1. The address's discovery document names it as maia\_draft\_endpoint. The requester's software posts the words and gets back a draft, shows it to the requester, and sends it as an ordinary request only when the requester confirms.

- **What the drafter is given.** The words, the vocabulary and today's date. It is not given the patient's records, the patient's rules, or which categories the patient has. A draft therefore says nothing about the patient, and the same words give the same draft at every patient's address.
- **Least disclosure.** The draft names the fewest categories the answer would come from. It asks a question (ask) when the requester wants to know something, and asks for the records (read) only when they want the records themselves. It carries a period only when the words give one.
- **Checked, never coerced.** The draft is checked against the vocabulary before it is returned. A category outside the vocabulary is dropped, a period that is not one is dropped, and a draft that names no category is no draft. What is returned always passes the same validation as a request.
- **The requester's words stay the requester's.** For ask, the question is the requester's question as one sentence that stands on its own. The requester sees it, and can change it, before anything is sent. The patient sees the question that was sent, not the words it was drafted from.
- **Nothing happens at draft time.** No request is created, nothing is recorded for the patient, and the words are not logged. The endpoint is limited by address and by rate.
- **Not a request.** Words that ask for nothing a health record could hold produce no draft. This matters more for speech (Section 4.4), where most statements are not requests.

MAIA drafts with a model that the patient's host runs, the same hosting as the answers of Step 7. When no model replies, a keyword table drafts instead; it knows few terms, and the reply says which of the two made the draft.

*Listing 7: A draft returned for "what was her last TSH in the past year?", asked on 2026-12-11 (v0.7). With a purpose, draft is a v2 access object.*

```json
{
  "draft": {
    "action": "ask",
    "datatypes": ["lab-results"],
    "period": { "start": "2025-12-11" },
    "question": "What was the patient's most recent TSH result?"
  },
  "words": "an answer from Lab Results since 2025-12-11",
  "by": "model"
}
```

#### 3.2.3 Conversations and Messages (v0.9)

An encounter is a conversation among three parties: the requester, the patient, and the Patient's Agent acting as the patient's digital twin, much as a patient may be accompanied by a family member who knows their history. Either person may write to the other, and either may ask the twin. The twin answers only what it is asked.

- **A conversation is named by the requester's client.** A grant request may carry maia\_thread, a label of 8 to 64 letters, digits, "-" or "\_" that the requester's client chooses, at random, for one conversation. Requests with the same label are shown together on the patient's device, in time order. The label groups requests for display only: it grants nothing, and each request is still evaluated by itself (open issue 25). A request without a label is a conversation of its own.
- **A message to the patient.** A requester who wants to say something rather than ask for records sends a notify request (the earlier access type) with the words in maia\_message. It waits for the patient like a request that no rule allows, and the patient answers it by writing back (Section 4.3, option 6). The twin writes nothing. The requester's software asks on each Send where it goes: to the patient, or to the patient's twin, which drafts a request from the words (Section 3.2.2).
- **The patient writes back, or asks their twin, in a conversation.** What the patient sends is added to one of the requester's requests that is still open in that conversation: a waiting message first, then a request the requester can still read, then a waiting request, which the patient's entry then answers (Section 4.3). The entry carries the conversation's label. A conversation the patient starts, or one whose requests are closed, uses that requester's newest request they can still read.
- **The twin, asked by the patient.** (v0.10) The patient is not a requester, and no rule applies to them. (v0.17: the patient's own policy applies, and words that ask for records are answered with the records, Section 3.2.4.) Their question goes to their own private AI, with their whole record, as a turn of their private chat with MAIA: the same agent, the same instructions and the same context. The twin is also told that the question comes during a visit and what the requester wrote in this conversation, and it sees the patient's earlier questions to it here, with its answers. Only the patient sees the answer. The patient then shares it with the requester or keeps it private, once for each answer. Shared, the question and the answer are added to one of the requester's open requests as the patient's words are, and kept with it; the answer is pseudonymized unless the patient invited the requester (Listing 9). On a waiting request that is the whole answer, as a reply is. Kept private, nothing reaches the requester. Either way the question and the answer stay on the patient's own copy of the request (open issue 31). (v0.9 drafted the patient's question into categories and showed the answer to the requester at once; that resolved open issues 23 and 24 the wrong way round.)
- **Each phone is told at once.** (v0.13) A phone in an encounter holds open an event stream (Server-Sent Events) from the Patient's Agent: the patient's phone through their session, an invited user's phone through theirs. Each time a request, its grant, an answer or an invitation changes, the stream says only that something changed, and which request; the phone then reads what it may see through its usual routes, so the stream discloses nothing itself. An invited user's stream carries only the changes to their own requests and to their invitation. A phone still checks now and then (every 15 seconds while its stream is open, every few seconds without one), which covers a missed event (open issue 39).
- **The patient's phone.** (v0.13) On a phone, a patient whose twin has a Patient Summary opens to their side of the encounter: the conversations, their replies, their questions to the twin, the invitations they made, and the suggested rules of Section 4.3. One button opens the rest of the patient's app (their chat, records and rules) for that browser tab. Setup and the patient's folder stay on the computer where the records were provisioned.

#### 3.2.4 Release by Policy, and What a Model Writes (v0.17)

In testing, the patient asked their twin "Show me the patient summary." The question went to their private AI, which wrote a new summary that looked like the one the patient had verified but had lost every page citation, and the patient then shared it with the requester. A model was standing in for a record. This section separates the two ways information leaves.

- **Deterministic release is the default, for everyone.** Records leave by the patient's rules, evaluated deterministically (Section 3.2.1), as the records themselves: the entries of a category, or a document the patient verified, copied from the patient's files. The patient is not outside this. They hold an owner policy that lets them read, and ask about, everything, and their reads are evaluated, answered and logged as a requester's are (`decidedBy: owner`). For now the patient's reads and questions are logged the same way as everyone's; whether they need a log of their own is left for later.
- **Words become a request first.** What the patient types or says to their twin goes through the drafter of Section 3.2.2, told that the words are the patient's own. A draft that reads (a copy, a list, a document such as the Patient Summary) is answered by the resource server's read of Step 7, with real names, and no model writes anything. Only a draft that asks, or words that name nothing, go to a model.
- **A model is a capability of its own.** Asking a model is the ask action, a separate authorization: the owner policy grants it to the patient over the whole record; a rule grants it to a requester over named categories, or over everything (option 8 of Section 4.3). A model is told to cite the page of each fact and, when it repeats the summary, to keep the summary's citations.
- **What a model writes is labelled.** A model's answer may reach a requester, by the patient's share or by a rule, but it is always marked as written by a model: on each phone and page (the label "written by AI"), and in what the resource server returns (`generated: true` on a shared twin entry, Listing 9; the attribution of an answer). Records copied from the files are marked as copied (`generated: false`, with the records in place of an answer).
- **Sharing a read shares records.** When the patient shares records they read, the requester receives the same records read again in the requester's own form (pseudonymized unless invited), not the patient's identified copy.
- **A rule to ask anything reads too.** (Policy vocabulary v7.) A model answering from the whole record can quote any of it, so a read discloses nothing more, and it is the records rather than a model's rewriting. A rule that lets one requester ask anything, saved from v7 on, therefore also lets them read any category; its sentence says so ("may read my records and ask MAIA anything about them"). A rule saved before v7 keeps its edition and its meaning: questions only.
- **The patient's own documents are outside this for now.** Changes the patient makes in their workbook (the summary they verify, the lists, the files) are not evaluated by policy. A policy that could refuse the patient's own edits would need a model good enough to explain itself, and is left for later.
- **The patient's own conversation.** (v0.18) The patient also asks their twin outside any visit, in a conversation of their own on their phone ("My MAIA"; MAIA's design is in Phone_First_Setup.md §6.9). Their words go the same way as above, under their own policy: a read returns the records, a question goes to their private AI with the whole record, labelled as written by AI. There is no requester, no grant and no request: the owner is acting on their own record. The conversation is kept for the patient alone until they delete it; it is never on a requester's device, in a request, or in a clinician's record of a visit, and an answer there cannot be shared from it (the patient asks again in a requester's conversation to share).
- **Three questions to ask.** (v0.26) Past the last conversation on their phone, the patient's own private AI is asked one fixed question, "What are the 3 most important questions to ask?", told that conversation: what was asked, written, shared and said in it, and what the patient asked their twin there. It is always a question, so it is not drafted first; it is the owner asking about their own record, so there is no request or grant. The answer, labelled as written by AI, goes only to the phone that asked and is not kept: it isn't added to the conversation, the patient's own page or any log but the line that the patient asked (without the words). Asked again on each return, it replaces what is on screen unless the patient keeps that. A clinician may ask it too, about their conversation with the patient, but only while a rule lets them ask anything (option 8 of Section 4.3), with every rule that decides it being one: it is one of their questions under that rule, answered from the whole record in the form the rule gives, and told only what the clinician's own device shows of the conversation. Their answer is kept and shown to the patient in that conversation. It enters the clinician's record of the visit only once their device has shown it on screen, since that record is of what they saw: an answer that arrives after they chose to keep an earlier one on screen, or after they left, is not in it. It is not added to the conversation, and deleting the conversation deletes it. MAIA's design is in Phone_First_Setup.md §6.11.
- **Spoken commands are not requests.** A patient or clinician who says something that is a command to MAIA ("stop listening", "share that with her") is not making a request to be evaluated by policy. MAIA may act on it only where a model reliably recognises it as a command, and only after a clear confirmation on the speaker's own phone that names what will happen. None is built (open issue 51).

## 4. Baseline 7-Step Protocol Flow

### Step 1: Opaque Patient-Specific Invitation

The Patient's Agent generates a high-entropy, opaque invitation URL (e.g., https://agent.patient.example/inv/9f8c...) and delivers it via email, SMS, or patient portal. Critical constraint: The GET handler MUST be strictly read-only, idempotent, and contain zero PII so email link scanners and preview bots cannot prematurely consume the invitation or break forwarding.

**Single use (v0.5).** An invitation can be redeemed once. Redemption is a POST made after the passkey ceremony of Step 3 succeeds; nothing before that point consumes the invitation. An invitation expires at a time the patient sets, and the patient can withdraw it before or after it is redeemed.

**As built under Profile H (v0.11).** The link is /i/ followed by a 192-bit random token. The Patient's Agent finds the invitation by a hash of the token; it keeps the token itself only while the link is open, so that the patient can copy it again (open issue 33). The page the link opens shows nothing about the patient: it asks the host, by POST, only whether the invitation is open, redeemed, expired or withdrawn. When making it, the patient names the person as they know them, chooses how long the link stays open (one, seven or thirty days), and ticks whether this person may ask MAIA anything about their record, with real names; the box is ticked by default. The patient's phone shows the link with a QR code and a share control, and lists their invitations with when each was redeemed and the name the redeemer gave.

### Step 2: Opening Challenge (\[Continue with Notary Passkey\] / \[Not Yet\])

The invitation landing page displays the patient's accepted Notaries and offers two actions: \[Continue with Notary Passkey\] and \[Not Yet\]. Selecting \[Not Yet\] leaves the invitation unredeemed and surfaces a copy/share control so the recipient can forward the exact link to a colleague, care coordinator, or another device before use.

**Forwarding (v0.5).** Forwarding an unredeemed invitation is the only delegation an invitation provides: whoever redeems it becomes the invited user. Delegation after redemption is UCAN sub-delegation (Section 4.1). The Patient's Agent MUST show the patient when an invitation was redeemed and the name the redeemer gave, so that a forwarded invitation never changes hands silently. Under Profile H the first action reads \[Continue with passkey\] and the ceremony takes place at the host. (v0.11) As built, \[Not yet\] shows the link with Copy and Share and changes nothing.

### Step 3: Notary Passkey Authentication & SD-JWT VC Issuance

Selecting \[Continue with Notary Passkey\] redirects the recipient to their chosen Notary:

- First-time user: Creates a single synced Passkey scoped to the Notary's RP ID and is explicitly informed that it will be used to sign their requests.

- Returning clinician: Authenticates with their existing Notary Passkey; no new per-patient passkey is created.

The Notary verifies the user's real identity (sub\_real) and issues a key-bound SD-JWT VC (typ: "dc+sd-jwt") whose cnf.jwk claim binds it to the User's Agent did:key. Identifying claims (full\_name, npi) and role claims (role, license\_state) are encoded as selectively disclosable salted SHA-256 digests in \_sd.

**What redemption binds (v0.5).** On return from the Notary, the User's Agent redeems the invitation by presenting the VC (under Profile H, the host's statement that the passkey ceremony succeeded) with proof that it holds the bound key. The Patient's Agent then records an invited user: the issuer, a subject identifier that is stable for this clinician at this Patient's Agent, the key of the User's Agent, and the name shown to the patient. Later requests from that subject are requests from an invited user (Section 1.1), including requests from a new device whose key the issuer has bound to the same subject. The subject identifier MUST NOT allow two Patient's Agents to recognize the same clinician; how a Notary provides that without learning which patient it is for is open (Section 8.1, item 5).

**As built under Profile H (v0.11).** A new clinician gives their name as the patient should see it and creates one discoverable passkey at the host, with user verification; a returning clinician signs in with it, and a patient's own passkey for the same host is refused there (open issue 34). The User's Agent is the browser: it holds an Ed25519 key and redeems the invitation with a POST signed by that key (RFC 9421) that names the key, sent with the clinician's host session. The first redemption to be saved holds the invitation; any later one by another clinician is refused. The Patient's Agent then records a subject identifier, 22 random characters made for this clinician at this patient, and binds the key as a GNAP client instance marked as invited. Another device of the same clinician is added by signing in there and signing the same kind of POST; it gets its own client instance under the same subject. The clinician's phone page lists the patients who invited them and, for each, only the requests their own devices made, drawn from what the Resource Server would tell those devices: never the patient's reasons, options, rules or private questions.

**Let them in (v0.19).** A clinician in the room needs no link. They scan the patient's QR code (Step 4), ask from their own phone's browser, and verify an email (`Phone_First_Setup.md` §6.6, decisions D1 and D2). The request waits on the patient's phone as any request does, with one more choice, offered only when the requester's email is verified: **Let them in**. One tap does what redeeming an invitation does. The Patient's Agent records an invitation that is already redeemed, a clinician known by that email, and a subject identifier for them at this patient; it marks the client instance the request came from as invited; it adds the rule that this person may read the records and ask anything, with real names (vocabulary v7); and it grants the waiting request as the patient's decision. Withdrawing the invitation later stops them as for any other. Such a clinician has no passkey yet: until the record of the visit gives them one (`Phone_First_Setup.md` §6.7), the device they asked from signs them in to their conversation with a POST signed by its request key that names its client instance (open issue 52). *Decide this request only* keeps the options of Section 4.3.

**In person and remote (v0.20).** Which way in a visitor uses tells the Patient's Agent whether they are in the room (`Phone_First_Setup.md` §6.10, decisions D11 to D13):
- *An in-person invitation* is a one-time invitation the patient's phone shows as a QR code for ten minutes. Whoever scans it gives a name and redeems it with a POST signed by their browser's request key; they become an invited user with no passkey yet, and that device signs them in again as a let-in clinician's does (open issue 52). Their first passkey, saved later, is added to who they already are.
- *An invitation link* is unchanged, except that the patient may tick *Ask for their email*: the email is then verified in the redeeming browser before it is redeemed, and the patient sees it.
- *At the request address*, the visitor says whether they are with the patient. Someone with the patient sends the grant request with the extension field `maia_with_patient: true` and no `interact`; the request waits for the patient, and *Let them in* is offered for it with no email, unless the patient's own setting asks for an email in person too. Their client instance is made at that tap. The visitor's word is only a claim: the patient's tap is the check (open issue 55). Anyone else verifies an email before sending, at `POST /gnap/as/<asId>/identify` and `…/identify/verify`, signed by the key; the Patient's Agent then gives that key a client instance with the verified email, so the request itself arrives recognized, with no interaction, and the patient's answer can't overtake the email check. A grant request that still uses `interact` may finish its email step after the patient answered; the answer stands.

### Step 4: Patient-Specific Authorization Request Endpoint (QR + Link)

Once redeemed—or anytime the patient chooses to present it directly—the interface displays the patient's stable GNAP Grant Request Endpoint (e.g., https://agent.patient.example/gnap/p\_7a2b...) as both a clickable link and a QR code, alongside the patient's disclosure policy (trusted Notary DIDs, minimum required VC claims, and the required Processing Deposit policy described in Section 4.2). Security does not depend on URL secrecy; unauthenticated calls only initiate GNAP negotiation.

**As built (v0.19).** The QR code MAIA shows is the requester's page, `https://<host>/r/<asId>`, not the endpoint, so that a phone's camera opens something a person can use. Software given that address finds the endpoint from it: the page carries a `Link` header naming `/gnap/as/<asId>`, and an `OPTIONS` request to it returns the same discovery document as the endpoint (RFC 9635 §9). The relation type is RFC 9635's own address, used as an extension relation (RFC 8288 §2.1.2), until a registered one exists (open issue 53). The endpoint and the Resource Server are named separately, so this holds when the Resource Server is on another domain.

(v0.20) A `GET` of that address that asks for JSON gets the same discovery document, with `maia_identify_endpoint`, the email step before a request (Step 3). A browser gets the page, which first asks the host who opened it (the patient, one of their guests, or a browser that remembers the patient's MAIA ID) and learns only that.

### Step 5: Blinded Request Logging, Processing Deposit & GNAP Submission

The User's Agent constructs the canonical GNAP grant request R (target patient endpoint, requested UCAN cmd/pol, agent did:key, and timestamp) and generates a 256-bit random salt s:

1. Blinded Commitment & Deposit Escrow: Computes C = SHA-256(JCS(R) || s) using RFC 8785 canonical JSON and submits (vc\_jti, C, deposit\_amount) signed by its cnf key to POST https://notary.example/log. The commercial Notary places a small refundable hold (the Processing Deposit) against the User's Notary account.

2. Log Inclusion & Deposit Receipt: The Notary appends (log\_id, sub\_real, vc\_jti, C, deposit\_escrow\_id, iat) to its append-only log—learning nothing about the patient, Resource Server, or clinical scope—and returns a signed receipt\_jwt attesting to both log inclusion and the escrowed deposit.

3. Selective Disclosure Presentation: The User's Agent assembles the SD-JWT VC revealing only the claims required by the patient's policy (withholding full\_name and npi when permitted) plus a Key Binding JWT (KB-JWT) signed by its cnf key containing sd\_hash, aud, nonce, and log\_id.

4. GNAP Submission: The User's Agent POSTs (R, s, receipt\_jwt, sd\_jwt\_presentation) to the Patient's Agent GNAP endpoint.

**GNAP encoding (v0.5).** The request is an RFC 9635 grant request, proved with HTTP Message Signatures (RFC 9421, proof method httpsig) under the cnf key:

- R is the grant request as it is sent, without the notary member. The commitment C is computed over JCS(R), so the receipt can be added afterwards without changing what was committed.
- The requested access is the object of Section 3.2.1.
- The SD-JWT presentation travels in user.assertions (RFC 9635 Section 2.4) with format dc+sd-jwt. That format name is not yet registered for GNAP.
- The salt and the receipt travel in an extension member, notary: { "receipt": receipt\_jwt, "salt": s }.

An invited user's request carries no deposit (Section 1.1). Whether it still carries a log receipt, for audit and unmasking, is the patient's policy. Under Profile H there is no log.

### Step 6: Stateless Verification, Deposit Settlement, UCAN Issuance & Copyable Bundle

To prevent CPU or LLM-compute exhaustion, the Patient's Agent executes checks in strict cheap-first order with no synchronous call to the Notary:

- First (DoS Gate): Verifies the Notary's signature and timestamp freshness on receipt\_jwt and confirms the escrowed deposit meets the Patient's Agent's policy (rejecting immediately with HTTP 402 Payment Required if missing or insufficient).

- Second: Recomputes C' = SHA-256(JCS(R) || s) and verifies C' == receipt\_jwt.commitment.

- Third: Verifies the Notary's signature on the SD-JWT VC, validates disclosed claim digests against \_sd, verifies the KB-JWT signature against cnf.jwk, and confirms receipt\_jwt.vc\_jti == sd\_jwt.jti.

- Fourth (Compute/Policy Evaluation): Evaluates the disclosed claims and requested scope against patient policy (including any local or remote LLM policy engine, or prompting the patient for real-time approval).

If the request is valid and non-abusive (whether approved or politely declined), the Patient's Agent returns a signed deposit\_release token so the User's Agent can reclaim its Notary escrow. If approved, the Patient's Agent mints a UCAN 1.0 Delegation embedding meta: { "log\_id": "...", "notary": "did:web:notary.example" }, retains only (R, s, receipt\_jwt, ucan\_cid) locally, and returns a self-contained Capability Bundle with a one-click Copy icon.

**Clarifications (v0.5).**

- *Invited users first.* Before the DoS gate, the Patient's Agent checks whether the request comes from an invited user's bound key. If so, the deposit check is skipped.
- *Not stateless.* Verification needs no call to the Notary, but the Patient's Agent MUST remember each accepted log\_id until the receipt's deposit expires, and MUST refuse a second request that presents it. Without that, a receipt can be replayed.
- *Release on receipt, not on decision.* A decision can wait on the patient for longer than the deposit's exp (Section 4.3). The deposit\_release is therefore returned as soon as the request has been verified as well formed and non-abusive, whether or not a decision has been made.
- *What is granted.* The grant states exactly what was granted, which may be narrower than the request.
- *Profile A.* The Patient's Agent returns a key-bound GNAP access token for its own Resource Server in place of the Capability Bundle.

### Step 7: Autonomous Presentation to the Resource Server

No Passkey or Notary interaction occurs in this step. The User's Agent wraps the UCAN Delegation in a signed UCAN Invocation (specifying the concrete task, arguments, and replay-protection nonce) using its did:key and sends the UCAN Container to rs\_endpoint. The Resource Server verifies the UCAN signature chain offline against the bootstrapped Patient Agent DID (Section 3.1), checks expiration and any local revocation cache, and executes the capability on a best-effort basis.

(v0.5) This step describes Profile B. Under Profile A the User's Agent presents its key-bound access token to the Patient's Agent, which re-evaluates the patient's rules on every read; no UCAN Invocation is needed, and a rule the patient changes takes effect on the next read.

**What Profile A returns (v0.6).** The grant fixes the categories, the period, the question and the form; the read chooses none of them, except that a read request may name one of the granted categories instead of all.

- *read* returns the entries of each category, newest first, one per line with its date (Listing 6). A category the patient has no records for is listed in unavailable. If a rule allows a category the patient has no records for, the request goes to the patient instead of being answered in part.
- *ask* returns one answer and never the entries. The answer is written by a language model that the patient's host runs. The model is given only the granted categories, within the period, in the form the requester may see, and the question; it has no tools and no access to the rest of the record. The answer names the entries it rests on and says so when the records do not answer the question. It is marked as written by an AI.
- An answer that takes long returns 202 with a wait, and is collected on a later read. An answer is kept in memory for the token's lifetime and is not stored. A question is answered at most three times.
- A separate Resource Server (Profile B) returns its own format, for example FHIR resources, for the same categories.
- (v0.8) *The patient's own words.* The patient may write to the requester (Section 4.3). A reply to a waiting request approves the grant for the reply alone: the read returns only what the patient wrote (Listing 8), never the entries or an answer from them, whatever the request asked for. A reply to a request already shared is added to the read as a replies member beside the records or the answer. A reply is the patient's statement, not a record, and is marked as such. It leaves the same way as everything else: from the Resource Server, to the key the grant is bound to. Under Profile A a request takes at most ten replies of at most 1,000 characters, and none once the requester can no longer read. (v0.15) Someone the patient invited reads with their own sign-in rather than a token, so the patient may write to them for as long as the invitation stands.
- (v0.10) *The twin's answer the patient shared.* An answer the patient shared (Section 3.2.3) is an entry in replies with kind "twin", the patient's question, the answer as shared, and its form (Listing 9). It counts as a reply, is kept with the request like the patient's own words, and the attribution says the patient asked and chose to share. An entry shared under v0.9, when answers were only held, has answer null.
- (v0.10) *Asking anything.* Under a rule that lets this requester ask anything (Section 3.2.1), the answer to their question is written by the patient's own private AI from the whole record, told who is asking but not the patient's rules, requests or settings. It is pseudonymized unless the requester was invited, names the whole record as what it rests on, and says it was written under that rule. A category with nothing on file does not hold the request back.
- (v0.9) *Pages.* Each entry ends with the page of the patient's export it came from, when the export gives one, as "(p. 3)". An answer cites its entries with their pages. The page is a pointer into the patient's own file, which a requester cannot open (open issue 28). (v0.12) An invited user can: the Patient's Agent returns that one page, cut from the file, when something it told them with real names cites it.

*Listing 6: What a co-located Resource Server returns for read, and for ask (v0.6).*

```json
{
  "type": "records",
  "records": [
    { "datatype": "lab-results", "label": "Lab Results", "count": 1, "text": "- 2026-08-11: Hemoglobin A1c: 6.1 % (p. 3)", "undated": 0 }
  ],
  "form": "pseudonymized",
  "period": { "start": "2026-01-01" },
  "unavailable": ["medication-records"],
  "retrievedAt": "2026-12-11T12:00:00.000Z",
  "attribution": "Released by the patient's MAIA under the patient's sharing rules. Names are replaced with made-up ones."
}
```

```json
{
  "type": "answer",
  "question": "What was the most recent hemoglobin A1c?",
  "answer": "The most recent hemoglobin A1c was 6.1 % on 2026-08-11 (p. 3).",
  "basedOn": [{ "datatype": "lab-results", "label": "Lab Results", "count": 1 }],
  "form": "pseudonymized",
  "period": { "start": "2026-01-01" },
  "unavailable": ["medication-records"],
  "retrievedAt": "2026-12-11T12:00:00.000Z",
  "truncated": false,
  "model": "qwen3.8-max",
  "attribution": "Released by the patient's MAIA under the patient's sharing rules. Names are replaced with made-up ones. An AI wrote this answer from the records named here; check it against them before relying on it."
}
```

*Listing 8: What a co-located Resource Server returns when the patient answered a waiting request in their own words (v0.8).*

```json
{
  "type": "reply",
  "replies": [
    { "at": "2026-12-11T12:00:00.000Z", "text": "It was normal in August. I can bring the report." }
  ],
  "retrievedAt": "2026-12-11T12:00:05.000Z",
  "attribution": "Written by the patient, in their own words. Nothing here comes from the records."
}
```

*Listing 9: What a co-located Resource Server returns when, in one conversation, the patient wrote to the requester and then shared an answer their twin gave them (v0.10). (v0.17) `generated` says a model wrote it; records the patient read and shared come as `records`, with `generated: false`.*

```json
{
  "type": "reply",
  "replies": [
    { "at": "2026-12-12T12:00:00.000Z", "thread": "c1a6f0e93b2d4f57a8e1d0c4", "text": "Better, about seven hours most nights." },
    {
      "at": "2026-12-12T12:01:30.000Z",
      "thread": "c1a6f0e93b2d4f57a8e1d0c4",
      "kind": "twin",
      "question": "Should we lower my levothyroxine?",
      "answer": "Your most recent TSH was 6.13 uIU/mL on 2025-08-11 (p. 2), above the reference range, which usually points to too little thyroid hormone rather than too much. Lowering the dose is a decision for your clinician.",
      "generated": true,
      "form": "pseudonymized"
    }
  ],
  "retrievedAt": "2026-12-12T12:01:35.000Z",
  "attribution": "Written by the patient in their own words, and by their MAIA twin where the patient asked it a question and chose to share the answer: an AI wrote those answers from the patient's whole record, with names replaced with made-up ones. Check them against the records before relying on them."
}
```

*Listing 1: Step 6 Portable Capability Bundle and Deposit Release returned by the Patient's Agent.*

```json
{
  "rs_endpoint": "https://rs.example.org/mcp",
  "rs_did": "did:web:rs.example.org",
  "rs_protocol": "mcp-http-2025",
  "ucan_container": "<base64url DAG-CBOR UCAN Delegation>",
  "deposit_release": "<signed JWS releasing Notary escrow_id>",
  "expires_at": "2026-12-13T19:50:00Z",
  "log_id": "log_01JFG9..."
}
```

### 4.1 MCP & Agent-to-Agent Transport Profile for Step 7

When the Resource Server is a Model Context Protocol (MCP) Server (or another JSON-RPC 2.0 agent endpoint), the HTTP body must remain available for the JSON-RPC payload. This profile defines how UCAN Invocations travel over MCP's Streamable HTTP transport and how best-effort execution aligns with MCP step-up authorization:

- **Header-Based Invocation Transport:** The User's Agent (acting as an MCP Client) encodes the signed UCAN Invocation and its parent Delegation chain inside a Base64URL-encoded UCAN Container and attaches it via Authorization: UCAN \<container\> (or X-UCAN-Container when coexisting with proxy auth). The Invocation's cmd and args MUST match the JSON-RPC method (resources/read or tools/call) and target URI/tool name in the HTTP body.

- **Offline Sub-Delegation to Sub-Agents:** If the clinician's primary MCP Host invokes a specialized downstream sub-agent (e.g., an imaging summarizer), the Host attenuates the UCAN locally—narrowing cmd, pol, and exp—and delegates it to the sub-agent's did:key without contacting the Patient's Agent or Notary.

- **Best-Effort Fulfillment & Step-Up Scope Hints:** If a request spans capabilities only partially covered by the UCAN, the MCP Server executes the authorized subset and returns a structured step-up hint (modeled on MCP's WWW-Authenticate insufficient\_scope pattern). For HTTP-level denials (403 Forbidden) or partial JSON-RPC responses, the server indicates the exact missing cmd/pol so the User's Agent can autonomously initiate a fresh Step 5 GNAP request to the Patient's Agent.

*Listing 2: MCP Best-Effort Partial Fulfillment and Step-Up Challenge in Step 7.*

```http
HTTP/1.1 403 Forbidden
WWW-Authenticate: UCAN error="insufficient_scope",
    required_cmd="/mcp/resources/read",
    required_pol="uri_prefix:fhir://patient/imaging/*",
    gnap_hint="https://agent.patient.example/gnap/p_7a2b..."
Content-Type: application/json

{
  "jsonrpc": "2.0",
  "id": 42,
  "result": {
    "partial_fulfillment": true,
    "fulfilled": ["fhir://patient/labs/2026-cbc"],
    "step_up_required": [
      { "cmd": "/mcp/resources/read", "pol": { "uri_prefix": "fhir://patient/imaging/*" } }
    ]
  }
}
```

### 4.2 DoS Mitigation & Processing Deposits for Non-Commercial Patient Agents

A defining asymmetry of this architecture is that the Notary and Resource Server are presumed to be commercial (or institutionally funded) services capable of metering usage and charging fees, whereas the Patient's Agent is conceived as potentially non-commercial, compiled from open source, self-hosted, and unregulated. Because Step 4 exposes a stable, shareable GNAP endpoint—and Step 6 may invoke costly LLM policy evaluation or interrupt a human patient—the Patient's Agent is exposed to spam, wallet-draining compute attacks, and denial-of-service (DoS) floods.

- **Notary-Escrowed Refundable Deposit (Baseline Mechanism):** Rather than forcing a non-commercial Patient's Agent to become a merchant or payment processor, the commercial Notary handles the financial rail. When logging a blinded commitment in Step 5, the User's Agent stakes a nominal refundable Processing Deposit (e.g., $0.05–$0.25) from its existing Notary account. The Notary attests to the hold inside receipt\_jwt without learning which patient is being contacted.

- **Release on Good-Faith Processing; Forfeiture on Abuse:** For legitimate clinical requests (even if policy declines access), the Patient's Agent returns a signed deposit\_release token in Step 6, which the User's Agent presents to the Notary for an immediate refund—making good-faith clinical care effectively free. If a request is malformed, replayed, excessively frequent, or abusive, the Patient's Agent withholds the release. Upon escrow expiration, the forfeited deposit is routed by the Notary under SRO rules (e.g., to a public-good/SRO security fund, or optionally credited to offset metered hosting/LLM costs if the Patient's Agent uses a commercial host).

- **Known-Clinician Exemptions & Cheap-First Gating:** The Patient's Agent MAY exempt allowlisted clinicians or repeat pairwise relationships from deposits while enforcing strict cheap-first verification (checking the Notary's receipt\_jwt signature and deposit commitment before parsing SD-JWTs or invoking LLM inference).

- **Optional HTTP 402 / Proof-of-Work Fallback:** If a Patient's Agent wishes to accept requests without Notary escrow (for example, during a Notary outage), it MAY respond with HTTP 402 Payment Required specifying a privacy-preserving bearer micropayment (e.g., blinded ecash) or a lightweight client-side proof-of-work challenge.

- **Invited Users (v0.5):** An invited user (Section 1.1) owes no deposit. The exemption above becomes the default for them and is no longer only an option.

- **Blinding the Release (v0.5, deferred):** As specified, redeeming the deposit\_release tells the Notary which Patient's Agent was contacted. Section 8.1, item 1, proposes a fix. It is deferred.

### 4.3 When a Request Is Not Fulfilled Automatically (v0.5)

A request that no rule allows is not refused. It waits for the patient. Whether the architecture is usable in a clinic depends on this path, so it is specified here.

- **What the requester sees.** The Patient's Agent answers with a GNAP continuation and a wait interval. The requester is never told which rule decided, whether any rule exists, or what the patient was offered. When the patient decides, the requester receives either a grant that states exactly what was granted, or a refusal. The patient may also leave the request unanswered.

  (v0.7) The requester and the patient are often in one room, so the wait interval starts short: MAIA asks a waiting client to continue every 5 seconds for the first two minutes, every 15 seconds for the next three, and at growing intervals after that. A request that was declined silently is given the same intervals.

  (v0.13) The wait interval binds only while the request is waiting. Once the patient has decided, the client may continue at once, and its device is told that the decision was made (Section 3.2.3), so the grant or the refusal reaches the requester within about a second of the patient's tap.

- **What the patient sees, at once.** On the device in their hand: who is asking (the invited user's name, or what the request proved about the requester), what they ask for in the words of Section 3.2.1, and one sentence saying why it was not automatic. That sentence comes from the rules themselves: no rule covers a category; a rule covers it for a different purpose; a rule requires a stronger identity or a payment; a rule says to ask first; a rule that would allow it has not been confirmed; or sharing is paused.

- **The patient's options.** (1) Share once. (2) Always share these categories with this requester. (3) Always share these categories with anyone I invite. (4) Share less: only the part the rules already allow. (5) Not now.

  (v0.7) "Always" adds the rule and shares the waiting request in one step, after the patient has read the rule as a sentence. "Share less" narrows the grant before anything is issued, so the token, the records and an answer cover only that part, and the requester sees exactly what was granted. When the patient has nothing on file for part of a request, the patient is told so, and no rule is offered for that part.

  (v0.8) (6) Reply in my own words. The patient types an answer, and that is what the requester receives: the request is answered, nothing from the records is released, and no rule is added. The requester is told the words are the patient's own (Step 7, Listing 8). The patient may also add words to a request that was already shared, while the requester can still read it.

  (v0.10) (7) Ask my twin. The patient asks their twin, privately, as in their own chat with MAIA, and reads the answer. (v0.17) Asked for records, the twin returns the records themselves (Section 3.2.4). Then they share it with the requester or keep it (Section 3.2.3, Listing 9). Shared on a waiting request, it is the whole answer, as with option 6. No rule is added.

  (v0.10) (8) Let this requester ask anything. Offered on a question from a requester whose client signed it: a rule that lets them ask the twin anything, answered from the whole record (Section 3.2.1), pseudonymized unless they were invited. Like every "always" option it is shown as a sentence, saved by the patient's tap, and answers the waiting question at once. (v0.17) Offered on a read too; saved from policy vocabulary v7 on, the rule also lets them read any of the records, and its sentence says so (Section 3.2.4).

- **Options are computed, not generated.** Each "always" option is the smallest rule that would have allowed this request: the same purpose, the categories no rule yet covers, and this requester or this kind of requester. (v0.7) The rule is always one that shares the categories (read), also when the request was a question: an answer can draw out most of a category (open issue 12), so a rule for questions alone would promise the patient a limit it does not keep, and two kinds of rule for the same records proved confusing in testing. It is a deterministic function of the request and the rules. (v0.10) Option 8 is the one exception to "smallest": it covers the whole record, and its sentence says so. A language model may explain an option, but it MUST NOT author or choose one. The option is shown to the patient as a sentence and takes effect only when the patient confirms it.

- **Partial coverage.** A request for several categories is evaluated category by category, and the strictest result decides the whole request (refuse, then ask, then allow). The patient is shown which categories the rules already allow.

### 4.4 Requests Drafted from Speech in an Encounter (v0.5; built in v0.14)

The principal use is an encounter: the patient and the clinician are in one room, each with a phone signed in to the patient's host, and the Patient's Agent answers as the patient's digital twin.

1. **Attribution.** Each transcribed statement is attributed to a speaker. Attribution SHOULD come from a person's act on a signed-in device, not from a stored voiceprint. (v0.14) One phone listens. The speech service tells voices apart within one listening session and labels them (A, B, …) without knowing who they are. The first time a voice is heard, the listening phone asks who it is (the clinician, the patient or someone else), and that person's tap names the voice for what it said and says next in that session. The names are forgotten when the session ends, so the next session asks again; no voiceprint is kept. A statement the service could not assign to a voice is named on its own, from either phone. (v0.22) Both phones ask, not only the listening one: each shows the voice's first statement with the clinician's and the patient's names (and someone else), and the first tap on either phone names the voice. Until it is named, the voice's statements are neither shown nor drafted; then they appear, and the clinician's are drafted. (v0.25) Someone else may be given a name, typed by the person who names them; the name goes on every statement of that voice in the session, those already said too, and may be changed later from any of them. Like the voice's label, the name is forgotten for later sessions; the statements keep it. A name says only how to show the speaker: it gives them no part in the conversation.
2. **Drafting.** An agent drafts a request in the vocabulary of Section 3.2.1 from a clinician's statement. A statement that cannot be expressed in the vocabulary produces no request. (v0.7) Section 3.2.2 specifies the drafting. (v0.14) The same drafter is used: it sees one statement at a time, only once it is named as the clinician's, and never the patient's records or rules. What the patient or someone else says is never drafted. (v0.16) Under a question the patient said, their own phone offers to ask their twin. The patient's tap asks it privately, exactly as a typed question to the twin (Section 3.2.3): the whole record, an answer only the patient sees, then shared or kept. It is not a request, and no rule applies. The question names the statement it came from (`said`, the statement's id in that conversation), so the phone shows the statement once, with the answer under it.
3. **Accountability.** The request is signed with the clinician's User's Agent key and says that it was drafted from speech. The clinician sees the draft before it is sent. (v0.14) The draft is shown under the statement on the clinician's phone only, and is sent only by the clinician's tap ((v0.21) or, when they said the twin's name first, at once: item 8). The request then names the statement it came from (`maia_spoken`, with the conversation in `maia_thread`), and the statement records that it was sent. A draft the clinician ignores is never sent.
4. **Consent.** The patient decides by an act on their own device (Section 4.3), never by a spoken word.
5. **Audio.** Audio is not kept after transcription. If speech-to-text runs at another processor, the patient opts in to that processor first. (v0.14) The patient turns listening on from their own phone; the screen names the processor and says that what is said is kept. Until then, neither phone can listen. The phone sends the audio to the processor directly, with a token the Patient's Agent obtains for one session and that expires within a minute if unused; the processor's key stays on the host. Only the text reaches the Patient's Agent.
6. **(v0.14) The transcript.** Every statement is kept with its conversation on the Patient's Agent: its text, when it was said, which phone heard it, its voice label and who said it. Both phones see it; an invited clinician sees only the conversations of their own requests. The patient can delete what was said in a conversation; the requests and answers in it stay.
7. **(v0.14) One phone at a time.** Only one phone listens in a conversation. The other phone shows that it is listening, and may take over, which ends the first phone's session. A listening phone reports every 20 seconds; one that stops reporting for a minute no longer holds the conversation. A session lasts at most an hour and ends after ten quiet minutes, and a host may limit how many sessions start in a day. (v0.15) A phone opens its microphone from the tap that starts listening, before it asks the Patient's Agent for a session: phone browsers grant the microphone only within the tap. (v0.22) The patient's phone is the one that listens, so the clinician has nothing to set up; the clinician's phone shows that it is listening. When a guest joins in the room (an in-person invitation, or *Let them in*), the patient's phone asks once whether to listen ((v0.27) and goes on asking, on each of the patient's phones, until the patient answers: yes, or not now, which the Patient's Agent keeps with the visit so that no phone asks again in it until a guest who left comes back); the patient's tap opens the microphone in that guest's conversation, and, if listening isn't on yet, turns it on, the box naming the processor (item 5). A conversation listened to before either person has written is named by the invitation the guest used, so the guest's phone follows it from the start. (v0.23) One phone listens for the patient, in one conversation: the visit's (item 11). Listening ends when a person stops it, the visit ends, or ten minutes pass in silence. Anything else is an interruption: a lost connection, a locked phone, a reloaded page, the end of the hour. The phone that was listening then goes on by itself, with a new session in the same conversation, for up to ten minutes after the interruption; no other device may, and after that it takes a tap. A page that is merely hidden, as when its user turns to another desktop on a computer, goes on listening as long as its audio comes in and goes out. Where the browser insists on a tap before it opens the microphone again, any tap on the page is enough. Sessions that went on by themselves are counted apart from those a person started. What the phone heard just before it stopped is still accepted for two minutes, under the names the voices already had.
8. **(v0.21) Said to the twin by name.** A clinician's statement that begins with the twin's name ("MAIA, …", as a speech service writes it: Maia, Maya, Mya; not "Maya's" or "Mayan"), or that the same voice says within 20 seconds of the name alone, is put to the twin. Saying the name is the clinician's tap (item 3): their phone sends the drafted request without waiting, and shows "Asking MAIA" until it is sent. If two of the clinician's phones follow the conversation, the first to claim the statement sends it; a claim lasts a minute, and a statement already sent can't be claimed. Every other question the clinician said keeps a button to ask the twin, and the clinician may tap it on any statement of theirs. The speech service is told the twin's name as a term to expect. The patient's phone shows that the statement was said to the twin, and the patient decides as for any request (item 4). (v0.22) The speech service still writes the name as a person's name, so the Patient's Agent writes it as MAIA where the words are put to the twin (at the start, or after "ask" or "tell"), and leaves it elsewhere. The patient may put a question to the twin by name too: their own phone then asks it at once, privately, as their tap would (item 2), and offers to share the answer; the same claim keeps two of their phones from asking twice.
9. **(v0.21) Open questions.** A question put to the twin, by name or with a tap, that names no category of Section 3.2.1 is drafted as a question about the Patient Summary (`ask`, `patient-summary`, the clinician's words without the name). An invited clinician who may ask anything is then answered from the whole record. The same holds for a question the clinician types and sends with Ask MAIA.
10. **(v0.22) Spoken commands.** A short statement that is only a command to the speaker's own phone (sign out, stop listening, a new conversation, and for the clinician, saving their record), with the twin's name before it or not, is never put to the twin or drafted. Once its speaker is named, their phone offers it in a box they cannot miss, with the words they said, and does it only on their tap. If anyone says anything more before the tap, the statement was conversation: the offer goes. A clinician who says "stop listening" while the patient's phone listens confirms on their own phone, and the patient's phone stops. A command is never a decision about a request (item 4).
11. **(v0.23) The visit.** Neither person can be asked to watch a phone during an encounter, so what is going on is kept in one place. The Patient's Agent holds one current visit per patient: which guest, in which conversation, since when, and whether it is to be listened to, and on which device. It opens when a guest joins in the room (an in-person invitation, or *Let them in* for someone who said they're with the patient), in a conversation both phones share before anything is said or asked; or when the patient starts listening in a conversation. An invitation link, which can be used from anywhere, opens none. It ends when the guest signs out, when the patient ends it, removes the guest or deletes the conversation, when another guest's visit opens, or after four hours with nothing new. A guest who signed out and comes back within that time is in the same visit. Ending it stops the listening, and the conversation stays. Either phone may start a fresh page in the visit: both go to it, and the listening and the voices' names go along. Each phone's list names the visit; a clinician is told only of their own, and never which device listens. During a visit a phone rests on it: it opens to the visit, returns to it when it wakes, and returns by itself after a minute if its person looked at something else, but never from under words being written. Whatever page is on screen, the microphone listens to the visit. (v0.25) **Just me.** The patient may open a visit with no guest, on a fresh page of their own, for a conversation with someone who isn't on the Patient's Agent: in the room, on a phone call or a video call. It takes the place of a guest's visit, as another guest's would. No clinician's phone follows it or is told of it. Listening there is still the patient's choice (item 5), and the voices are named the patient or someone else (item 1); with no clinician, nothing said there is drafted. The patient's questions to their twin there, typed or said, are asked as on their own page (Section 3.2.4), not as requests; they are kept with that page and deleted with it. It ends as any visit does.

*Listing 10 (v0.14): What the clinician's phone reads of one conversation while it listens. The patient's phone reads the same, without the drafted request. `session` appears only on the phone listening now, so that it can name the voices. (v0.22) A statement of a voice not yet named carries `nameMe` (the voice's first, with `more`, how many of its statements wait) or `held`, and either phone names it by its id; a command carries `command`.* *(v0.23) A conversation a visit opened also carries `visitAt`, when that was.* *(v0.25) A statement of someone else who was given a name carries `name`; a Just me page carries `solo`, and only the patient's phone reads it.*

```json
{
  "thread": "visit-7f3c2a9e",
  "physicianName": "Dr. Lee Park",
  "createdAt": "2026-12-13T15:00:00.000Z",
  "updatedAt": "2026-12-13T15:02:10.000Z",
  "listening": { "by": "physician", "since": "2026-12-13T15:00:10.000Z" },
  "statements": [
    {
      "id": "s1", "at": "2026-12-13T15:01:10.000Z", "by": "physician", "speaker": "physician", "voice": "A",
      "text": "How have you been feeling since we changed the dose?", "session": "Qm9rT1xv4eWc8n2a"
    },
    {
      "id": "s2", "at": "2026-12-13T15:01:10.000Z", "by": "physician", "speaker": "patient", "voice": "B",
      "text": "Better, but more tired in the afternoons.", "session": "Qm9rT1xv4eWc8n2a"
    },
    {
      "id": "s3", "at": "2026-12-13T15:02:10.000Z", "by": "physician", "speaker": "physician", "voice": "A",
      "text": "What was her last TSH?", "session": "Qm9rT1xv4eWc8n2a",
      "suggestion": {
        "action": "ask", "datatypes": ["lab-results"], "question": "What was the most recent TSH result?",
        "words": "Lab Results", "by": "model"
      }
    }
  ]
}
```

A request sent from s3 carries `"maia_thread": "visit-7f3c2a9e"` and `"maia_spoken": "s3"` beside its access object; afterwards s3 carries `"sent"`, naming the request.

## 5. Cryptographic Artifacts: SD-JWT VC & Blinded Log Receipt

To keep the Patient's Agent lightweight and avoid introducing a parallel zero-knowledge proof stack, the baseline specification uses IETF SD-JWT VC (application/dc+sd-jwt; an Internet-Draft, draft-ietf-oauth-sd-jwt-vc, built on SD-JWT, RFC 9901) bound directly to the User's Agent Ed25519 did:key via the standard cnf claim. The same keypair signs the blinded log submission, the GNAP request, the KB-JWT, and subsequent UCAN Invocations.

*Listing 3: Key-bound SD-JWT VC issued by the Notary in Step 3.*

```jsonc
// Decoded SD-JWT VC Payload (signed by Notary)
{
  "iss": "did:web:notary.example",
  "jti": "vc_98a7f1...",
  "vct": "https://notary.example/credentials/licensed-clinician",
  "iat": 1796580000,
  "exp": 1799172000,
  "cnf": {
    "jwk": { "kty": "OKP", "crv": "Ed25519", "x": "<UserAgentPubKey>" }
  },
  "_sd_alg": "sha-256",
  "_sd": [
    "<sha256_digest_of_salt_and_role>",
    "<sha256_digest_of_salt_and_license_state>",
    "<sha256_digest_of_salt_and_full_name>",
    "<sha256_digest_of_salt_and_npi>"
  ]
}
```

*Listing 4: Blinded Log Inclusion Receipt with Notary-Escrowed Processing Deposit (Step 5).*

```jsonc
// Signed Log Inclusion & Deposit Receipt (receipt_jwt) returned by POST https://notary.example/log
{
  "typ": "notary-log-receipt+jwt",
  "iss": "did:web:notary.example",
  "log_id": "log_01JFG9...",
  "vc_jti": "vc_98a7f1...",
  "commitment": "<base64url(SHA-256(JCS(R) || s))>",
  "deposit": {
    "escrow_id": "esc_01JFG9...",
    "amount": "0.10",
    "currency": "USD",
    "exp": 1796584800
  },
  "iat": 1796581200
}
```

## 6. Exception Path: Revocation & Break-Glass Unmasking

If the Patient or Resource Server detects misuse of ucan\_cid (such as an unauthorized bulk export or improper forwarding), the Patient's Agent triggers revocation and unmasking without requiring cooperation from the requesting party:

- **1. Immediate Revocation:** The Patient's Agent publishes a signed UCAN Revocation referencing ucan\_cid to stop further Resource Server execution.

- **2. Submit Unmasking Proof:** The Patient's Agent (or an authorized legal/compliance representative) sends (receipt\_jwt, R, s) plus a signed governance/dispute attestation (e.g., patient-signed dispute + RS access log referencing ucan\_cid and log\_id) to POST https://notary.example/unmask.

- **3. Cryptographic Verification (Anti-Fishing Guarantee):** The Notary verifies its own signature on receipt\_jwt, retrieves (log\_id, sub\_real, vc\_jti, C, iat) from its append-only log, and confirms SHA-256(JCS(R) || s) == C. Because C is collision-resistant, the Notary has mathematical proof that the requester possesses the exact committed request—preventing anyone from fishing against arbitrary log entries.

- **4. Audited Identity Release:** The Notary records the unmasking event in its own tamper-evident audit trail (protecting clinicians against silent or frivolous unmasking) and returns sub\_real (verified Name, NPI, and Passkey credential ID) to the Patient's Agent.

(v0.5) Unmasking discloses R to the Notary, including the patient's endpoint and the requested scope. It is the one point at which Zero-PII logging is given up, and it happens on the patient's initiative. Under Profile H there is nothing to unmask: the host already knows which passkey redeemed the invitation.

## 7. Relationship to Existing Standards: UMA 2.0 & MCP

This specification builds directly on the party-to-party delegation principles of UMA 2.0 while resolving two major deployment bottlenecks—UMA's heavy RS-to-AS runtime coupling and MCP's current reliance on single-party OAuth 2.0.

| **Dimension** | **UMA 2.0 / HEART UMA** | **MCP OAuth 2.0 (Current)** | **This Specification (v0.5)** |
|---|---|---|---|
| **Party Model** | Party-to-party (RO \!= RqP) with asynchronous policy evaluation. | Assumes RO == User operating the MCP Client. | Party-to-party (Patient \!= Clinician) with autonomous agent execution. |
| **RS–AS Coupling** | Tight: requires Protection API (PAT), resource registration, permission tickets, and introspection. | Standard OAuth AS metadata discovery & token validation/introspection. | Loose / Offline: one-time DID binding (Section 3.1); RS verifies UCAN chains locally. |
| **Client Registration** | OAuth client registration at each AS. | Requires Pre-registration, Dynamic Client Registration (DCR), or Client ID Metadata Docs. | Zero client registration: User's Agent uses a local did:key authenticated via Notary SD-JWT VC. |
| **Discovery & Privacy** | Resource-first: RS discloses patient's AS URL + Permission Ticket to unauthenticated callers. | RS serves Protected Resource Metadata pointing to AS. | Invitation / QR-first: eliminates unauthenticated AS URL disclosure at the RS. |
| **Token & Sub-Delegation** | Opaque RPT (Requesting Party Token); no offline sub-delegation. | OAuth 2.0 access token; multi-agent delegation requires AS token exchange round-trips. | UCAN 1.0 Delegation + Invocation; native offline attenuation and multi-agent sub-delegation. |
| **Clinician Auth & DoS** | OIDC claims gathering; assumes commercial/institutional AS infrastructure. | Interactive OAuth login per server/AS; no built-in non-commercial AS DoS defense. | Single synced Passkey at a federated Blinded Notary + refundable Processing Deposit protecting self-hosted Patient Agents. |

### Why GNAP + UCAN + Blinded Notary Over Pure OAuth 2.0

- **Versus UMA 2.0:** Retains UMA's patient-centric policy engine and separation of RO and RqP, but eliminates the operational cost of maintaining a live Protection API and prevents the HEART UMA privacy leak where an RS exposes a patient's personal AS URL to strangers.

- **Versus MCP OAuth 2.0:** Fills MCP's cross-party delegation blind spot (allowing a clinician's MCP Host to query a patient's MCP Server under patient-set rules), removes Dynamic Client Registration overhead across thousands of personal agents, and enables offline sub-delegation to specialized sub-agents.

## 8. Known Issues, Tradeoffs & Governance Alignment

To keep the baseline specification practical and implementable, the following operational, cryptographic, economic, and governance tradeoffs are explicitly documented for deployment profiles and future revisions. In particular, the socio-legal trust layer for accrediting Notaries, governing forfeited deposits, and adjudicating break-glass disputes aligns directly with the Self-Regulating Organization (SRO) model advanced by the Digital Fiduciary Initiative (<https://digitalfiduciary.org>).

| **Issue / Risk** | **Impact in Baseline Specification** | **Mitigation Path / Governance & Future Enhancements** |
|---|---|---|
| **Patient's Agent DoS, Compute Cost & Regulatory Boundary** | A self-hosted, open-source Patient's Agent lacks enterprise WAFs and cannot absorb LLM/compute floods. Conversely, if a non-commercial Patient's Agent directly collects and retains money, it risks triggering commercial, tax, or money-transmission obligations. | Use Notary-escrowed refundable Processing Deposits (Section 4.2) with cheap-first receipt\_jwt verification before expensive parsing or LLM inference. Routing forfeited deposits to an SRO/public-good fund—rather than direct patient revenue—preserves the Patient's Agent's non-commercial, unregulated status while deterring abuse. |
| **Cross-Patient Correlation** | Issuing a single reusable SD-JWT VC per clinician allows two colluding Patient Agents to link visits by matching cnf.jwk, jti, \_sd digests, or issuer signatures. | Batch Single-Use SD-JWT VCs: Have the Notary issue a pool of N unlinkable VCs per Passkey login—each bound to a fresh ephemeral keypair with fresh claim salts, quantized iat/exp buckets, and randomly shuffled OAuth Status List indices—consumed pairwise or per-visit. |
| **Offline Notary / Availability** | Step 5 requires a live call to POST /log at the Notary. A Notary outage stalls new authorization requests (though already-issued UCANs continue working at the RS). | Support federated multi-Notary trust lists on the Patient's Agent, cache OAuth Status Lists locally with configurable grace periods, and define an optional patient-controlled emergency fallback (e.g., direct unnotarized local logging with HTTP 402 or proof-of-work DoS gating for urgent care). |
| **Offline UCAN Revocation Latency** | Because the Resource Server verifies UCANs offline, revoking a capability does not take effect instantaneously unless the RS checks a revocation feed. | Keep UCAN exp lifetimes short for sensitive scopes and require the RS to poll or subscribe to a lightweight signed revocation list from the Patient's Agent. |
| **Forwarded Capability Mode (Agent-Bound Only; revised in v0.5)** | Allowing the user to copy and forward the Step 6 bundle creates tension between convenience and security. v0.4 offered an Accountable Bearer UCAN (aud: null). UCAN 1.0 requires aud to be a DID, so a bearer delegation cannot be expressed; a null sub (a "powerline") is a different construct and does not remove the audience. A capability that works for whoever holds it would also undo the key binding of Steps 5–7. | Agent-Bound only: aud is the User's Agent did:key. The recipient of a forwarded bundle is given a sub-delegation to its own key (Section 4.1), narrowed in cmd, pol and exp, and the original Passkey-authenticated user remains accountable via log\_id. The Copy control of Step 6 therefore copies a bundle that only its audience can invoke. |
| **Break-Glass Unmasking Governance** | Hash commitment verification proves technical possession of the request, but cryptography alone cannot judge whether an unmasking demand is legally justified. Furthermore, unlike a single-subject fiduciary, healthcare disputes involve two human principals (Patient and Clinician) with potentially competing interests. | Adopt a Self-Regulating Organization (SRO) governance model such as the Digital Fiduciary Initiative (https://digitalfiduciary.org), positioning this spec as a candidate Digital Fiduciary Protocol. Keep the Blinded Notary strictly framed as a neutral, cryptographically constrained witness—avoiding conflicting duties of loyalty—while binding Notaries as Signatories to enforceable operating agreements, formal dispute resolution, and mandatory audit/notification rules for /unmask. |
| **Notary Centralization & Lock-In** | A single dominant Notary could become a rent-seeking gatekeeper or single point of failure across the healthcare ecosystem. | Keep the Notary role strictly pluggable and federated via open DID resolution (did:web). Accrediting competing Notaries (state medical boards, specialty societies, health systems, or independent services) under an open SRO framework like the Digital Fiduciary Association (https://digitalfiduciary.org) ensures accountability without vendor lock-in. |
| **Device Loss & Agent Key Recovery** | Synced Passkeys recover the clinician's Notary login across devices, but losing a device holding the User's Agent did:key exposes or strands the active SD-JWT VC. | Provide a self-service Notary revocation trigger (authenticated via Passkey from another device) that flips the old VC's bit in the OAuth Status List and issues a replacement SD-JWT VC bound to a new device did:key. |

### 8.1 Open Issues from the v0.5 Review

Each item says what the problem is and what is proposed. None of the proposals is adopted yet.

1. **The deposit release identifies the patient to the Notary (deferred).** The deposit\_release is signed by the Patient's Agent, so the Notary learns which Patient's Agent a clinician contacted when the release is redeemed. That contradicts Zero-PII logging. *Proposal:* the request endpoint hands out a fresh one-time release key with each discovery response; the User's Agent includes that key in the log entry; the Patient's Agent signs the release with the one-time key. The Notary can verify the release against the entry and learns nothing else.

2. **Deposit expiry and a patient who takes days.** Listing 4 gives the deposit an exp about an hour ahead, but a patient may take days to answer. *Adopted in the text:* release on receipt (Step 6). *Still open:* whether an abusive pattern discovered later can claw back a release.

3. **Replay.** Step 6 is called stateless, but a receipt can be replayed unless accepted log\_ids are remembered. *Adopted in the text* (Step 6). The title of Step 6 should change in a later revision.

4. **A stable root DID is a correlation handle, and patients rotate endpoints.** One did:web per patient, registered at every Resource Server (Section 3.1), lets Resource Servers link the patient across domains. A patient may also need to change a request endpoint that has attracted abuse, which a "stable" endpoint forbids. *Proposal:* a pairwise DID per Resource Server binding, and an endpoint the patient can rotate without rotating those DIDs.

5. **Recognizing a returning clinician without linking them across patients.** Section 8 answers cross-patient correlation with single-use VCs, but then a Patient's Agent cannot recognize the clinician it invited. *Proposal:* the User's Agent holds one key per Patient's Agent and takes a VC from the batch bound to that key, so the key is the pairwise subject identifier. After device loss, the Notary issues a successor VC that names the lost key's thumbprint. The Notary knows keys, never which patient a key is for.

6. **What a patient's rule can require of a credential.** The vocabulary of Section 3.2.1 describes what is requested, not who may request it. Rules need elements for accepted Notaries and required claims (for example, a role and a licensing state) alongside "anyone I invite".

7. **Unmasking and the Notary's knowledge.** Stated in Section 6. *Still open:* whether a dispute body, not the Notary, should receive R.

8. **Profile H and the principle it sets aside.** The host as Relying Party is for demonstration. *Still open:* the procedure by which an invited user's record moves from the host to a Notary as issuer.

9. **Sending drafted requests.** Whether a request drafted from speech is sent automatically or only on the clinician's tap. Automatic sending is the simpler experience; a tap keeps the clinician accountable for every request. *Adopted in v0.14:* only on the clinician's tap (Section 4.4). *Still open:* whether automatic sending should be a mode both parties turn on for an encounter.

10. **Where speech-to-text runs.** Streaming transcription with speaker attribution may need a processor outside the patient's host. *Adopted in v0.14:* the patient's opt-in to a named processor (Section 4.4). MAIA's host offers no speech model, so MAIA uses AssemblyAI. *Still open:* a self-hosted model as the alternative, and whether the patient may choose among processors.

11. **Maturity of the building blocks.** SD-JWT VC is an Internet-Draft, and the GNAP assertion format for it is unregistered. UCAN 1.0 has few maintained implementations outside Go and Rust. An implementation may need a narrow profile of each.

12. **(v0.6) A question can draw out the records.** A rule that allows only ask keeps the entries from being returned as such, but the answer is written from them. The model is told to refuse a request for a copy, and in testing it does; a requester can still ask many specific questions. *Still open:* whether an ask rule should limit how many questions one requester may ask in a period, and whether the patient should see each question before it is answered when no rule allows reading.

13. **(v0.6) The patient's copy of what was said for them.** The patient's request list records each question and that it was answered, but not the answer, because the answer is not stored. A patient cannot yet review what their agent said in their name. *Proposal:* seal each answer to the patient's own key and keep it with the request, as documents others add are kept.

14. **(v0.6) Who pays for an answer.** Each answer is a model call paid for by the patient's host. An invited user owes no deposit, and an other requester's deposit (Section 4.2) covers abuse, not cost. *Still open:* whether a rule can ask for prepayment of the cost of answers, and the limit on answers per requester.

15. **(v0.6) Pseudonymized is names only.** Dates, places, organizations and rare values can identify a patient to someone who knows them. *Still open:* whether to offer a stronger form (shifted dates, places removed) for research and public-health purposes, and what to call each form so a requester knows what it holds.

16. **(v0.6) An answer written by a model can be wrong.** The answer cites its entries and is marked as written by an AI, but a requester with only an ask grant cannot check it against the records. *Still open:* whether an answer should carry the cited entries in a structured form, and whether a clinical decision may rest on an answer alone.

17. **(v0.6) Categories and questions through a group.** A request sent to a whole group still uses the earlier access type. Asking every member of a group a question about a category multiplies the cost of issue 14 and the exposure of issue 12.

18. **(v0.7) Drafting is open to anyone with the address.** A draft may cost a model call, and the endpoint asks for no identity and no deposit. It is limited by rate only. *Still open:* whether drafting should need the same standing as a request, or move to the requester's side once clinicians sign in (Section 4, Steps 2 and 3).

19. **(v0.7) A restated question can shift meaning.** The model rewrites the requester's words as one question. The requester sees the result before sending, but in an encounter may confirm without reading closely, and the patient never sees the original words. *Proposed:* keep the original words with the request, for the requester's and the patient's logs.

20. **(v0.7) The drafter cannot know what the patient has.** It may name a category or a verified document the patient has nothing for, and the request then waits for the patient instead of being answered. Telling the drafter what exists would tell every requester the same. *Still open:* whether an invited user's software may learn which categories exist.

21. **(v0.8) The patient's own words are a statement, not a record.** A reply is typed by the patient, is checked against nothing, and may say more or less than the records do. The response marks it, but a requester's software could store it beside record data. *Proposed:* a separate Resource Server (Profile B) carries a patient's statement as its own resource type, never as an observation.

22. **(v0.8) Replies are kept by the host in the clear.** Until the request is removed, the patient's words are stored with it, as the requester's question and message are, and the patient's folder log keeps them. They are not sealed to the patient's folder key. *Still open:* whether to seal them, as documents others add are sealed.

23. **(v0.9) The twin's answers are held, not kept.** When the patient asks their twin in front of a requester, the question is kept with the request, but the answer is held in memory only while the requester can read, as every answer is (Step 7). After that, or after the host restarts, neither the patient nor the requester can see it again. *(v0.10) Resolved:* the patient asks privately and shares an answer by choice; a shared answer is kept with the request, like the patient's words (Section 3.2.3).

24. **(v0.9) Asking the twin in front of the requester is consent.** The answer goes to the requester whatever the patient's rules say about the categories it draws on. The patient's device says so before sending, but in an encounter the patient may tap without reading. *(v0.10) Resolved:* the question is private, and the patient shares each answer after reading it (Section 3.2.3).

25. **(v0.9) A conversation is a label, not a permission.** maia\_thread is chosen by the requester's client and only groups requests for display. A requester who reuses another requester's label puts its request on the same page of the patient's device; labels are random and long, so it needs the label first. *Still open:* whether to bind a label to the key that first used it.

26. **(v0.9) Each message is a request.** A message to the patient counts against the limit per address (30 requests in 10 minutes) and the 50 requests that may wait for one patient, which a long encounter could reach. *Still open:* a lighter message path for invited users (Steps 1–3).

27. **(v0.9) A requester learns of later entries only by reading again.** The patient's words and the twin's answers that come after the first read are returned by the next read, and nothing tells the requester's software to read. *Proposed:* tell it, by GNAP push or a long-held read, once clinicians sign in.

28. **(v0.9) A page points into the patient's own file.** "(p. 3)" names a page of the patient's export, which a requester cannot open. *Still open:* whether the Agent returns the page itself, under the same rule as the entry. (v0.12) *Resolved for invited users:* the Agent returns the one page, as a document of its own, when a response it gave them with real names cites it; never for a pseudonymized response, since the page carries the names the response replaced. A page holds more than the entry that cites it (other entries on the same page), which the patient accepts by inviting. Other requesters still cannot open a page.

29. **(v0.10) A key is a device, not a person.** A rule about one requester names the key their client signs with. Whoever holds that key asks as them, and the same clinician on a new device is a stranger again. The name in the rule is what they typed. *Proposed:* once the invitation binds a passkey (Steps 1–3), a rule names the invited user, and the key only for requesters who were not invited. *(v0.11) Resolved for invited users:* a rule may name the person the patient invited (Section 3.2.1); for anyone else it still names a key.

30. **(v0.10) Asking anything draws on the whole record.** Under that rule an answer may use any record the patient's private AI finds, sensitive categories included, and names are replaced only as well as the privacy filter finds them. The requester may also ask many questions. *Still open:* whether the rule should leave out sensitive categories, or cap how many questions it answers.

31. **(v0.10) The twin's private answers are kept on the host.** What the patient asks their twin, and its answers, are kept in the clear on the patient's own copy of the request, as their chat history is. *Still open:* whether to seal them to the patient's folder key, with the replies (open issue 22).

32. **(v0.10) A private answer can mention the patient's own business with MAIA.** The twin answers the patient as in their chat, with their rules, requests and settings in its context, so an answer may mention them. For a question asked during a visit, the twin is told to leave them out unless the patient asks, and the patient reads the answer before sharing; names in it are replaced, and the rest leaves as written. *Still open:* whether to take them out of the context for these questions altogether, at the cost of the answer differing from the chat's.

33. **(v0.11) An open link is kept on the host.** So that the patient can copy an unused link again, the Patient's Agent keeps the token while the invitation is open, and deletes it once it is redeemed or withdrawn; an expired link keeps its token but can no longer be redeemed. Anyone who can read the host's database while a link is open can redeem it. *Proposed:* keep only the hash, and show the link once when it is made.

34. **(v0.11) Clinician and patient passkeys share the host.** Under Profile H both are passkeys for the same Relying Party ID, so a browser's passkey picker may offer a patient's passkey on the clinician's page, and the reverse. Each sign-in refuses the other kind, but the choice can confuse someone who is both. A Notary removes this (Step 3).

35. **(v0.11) The clinician's session is the host's session.** It lasts a day, after which the clinician signs in with their passkey again; their devices keep their standing. On a browser where a patient is also signed in, it is the same session, so signing out as the patient signs the clinician out too.

36. **(v0.11) The name a clinician gives is not verified.** Under Profile H the patient sees the name typed at redemption beside the name they invited, and should compare them; a forwarded link is redeemed under whatever name its holder types. A Notary credential would carry a verified name.

37. **(v0.11) The rule added at redemption is saved by the host.** The patient ticked it, so it is confirmed, but the copy of the patient's rules in their own folder is written by their app and is not updated until the app next saves the rules.

38. **(v0.11) An invited user's answers are not yet sealed.** Identified answers travel to the clinician's device under TLS and the key-bound token, as other answers do, but are not encrypted to the device's key. *Proposed:* seal identified answers to the key the invitation bound, as documents are sealed to the patient's folder key.

39. **(v0.13) Change events live in one server process.** The Patient's Agent tells the phones from the process that saved the change. With more than one instance of the host, a phone connected to another instance misses the event and catches up at its next regular check, up to 15 seconds later. *Proposed:* when a host runs more than one instance, pass the events between them (for example through the database's change feed).

40. **(v0.13) A long-lived stream through the host's proxies.** The event stream is a long-lived HTTP response. It asks proxies not to buffer or compress it and sends a comment every 20 seconds so an idle connection is not closed; a closed stream is reopened by the browser within seconds. Whether every proxy in front of a deployed host honours this is to be checked on each deployment; where it does not, the phones fall back to their regular checks.

41. **(v0.13) The phone screen depends on the device.** A phone opens to the patient's side of the encounter when the browser cannot pick a folder, which is a property of the browser, not a declared preference. A patient on a tablet with such a browser gets the phone screen too; the one button opens the full app for that tab.

42. **(v0.14) A voice is not a person.** The speech service may split one person into two voices, or merge two, and labels can drift within a session. A statement named as the clinician's that someone else said would be drafted as the clinician's request. The clinician's tap is the safeguard, and either phone can rename a single statement. *Still open:* whether to ask again when a voice's statements look inconsistent.

43. **(v0.14) The drafter sees one statement.** "And her potassium?" means something only after "What was her last A1c?". Drafting each statement alone loses that, and a follow-up may draft nothing or the wrong category. *Still open:* giving the drafter the clinician's previous statements in the conversation, which are words, not records.

44. **(v0.14) Audio leaves the host.** The audio of everyone in the room goes to the speech processor, under the patient's opt-in alone; the clinician agrees by listening on their phone, and nobody else in the room is asked. Its terms say it does not keep the audio, which the Patient's Agent cannot check. *Still open:* how the clinician and others in the room are told, and whether a processor's terms are shown in full before the patient turns listening on.

45. **(v0.14) The transcript is kept in the clear on the host.** Statements are stored with the conversation, as the patient's own words are (issue 22). The patient can delete them; the clinician cannot. *Still open:* sealing the transcript to the patient's folder key, and whether the clinician keeps a copy of their own words.

46. **(v0.14) A phone must stay on to listen.** A web page cannot use the microphone with the screen locked or the browser in the background, so listening ends then and starts again with a tap. The page keeps the screen on while it listens, where the browser allows. *Still open:* an installed app, which could listen with the screen off.

47. **(v0.14) Who pays for listening.** The processor charges for each minute a session is open, quiet minutes included, and the host pays. Sessions end after ten quiet minutes and an hour at most, and a host may limit how many start in a day. *Still open:* as for answers (issue 14).

48. **(v0.17) The drafter decides read or ask for the patient too.** A model draws the line between "show me my summary" (read) and "is my TSH trending up?" (ask), and a keyword table when no model replies. A read drafted as an ask is answered by a model, labelled, which is what happened before v0.17; an ask drafted as a read returns records instead of an answer. *Still open:* whether the patient should see the draft, as a requester does, before anything is answered.

49. **(v0.17) A model can still repeat a record wrongly.** It is told to keep the summary's citations and to cite pages, and its answer is labelled, but nothing checks the answer against the records it cites. *Still open:* checking each cited page against the facts next to it before an answer is shown.

50. **(v0.17) Rules saved before v7 still cover questions only.** A requester the patient let ask anything before v7 waits for the patient on a read. Updating such a rule would widen what it allows, so it is left to the patient: saving it again from the offer makes it v7. *Still open:* telling the patient so, once, in plain words.

51. **(v0.17) Spoken commands.** A command said aloud during an encounter is not a request and is not evaluated by policy (Section 3.2.4). Acting on one needs a reliable way to tell a command from conversation and a confirmation the speaker cannot miss. (v0.22) Four are built (Section 4.4 item 10): a short statement that matches one of them exactly, offered on the speaker's phone and dropped when the conversation goes on. *Still open:* other commands, and commands said in the middle of a longer sentence.
52. **(v0.19) A clinician let in has no passkey yet.** The device they asked from is how they are known, and only that browser opens their conversation; clearing it loses the way back, and they can't add another device. The patient can withdraw and let them in again. *Still open:* the passkey that comes with the record of the visit (`Phone_First_Setup.md` §6.7, phase D). (v0.20) A clinician let in, or in person, may now save a passkey from their conversation once they have asked or written something; it is added to who they already are.
53. **(v0.19) No registered link relation names a GNAP grant endpoint.** MAIA uses RFC 9635's address as an extension relation type. *Still open:* registering one, or a well-known path.
54. **(v0.19) A clinician let in from a version 1 request.** A request made from the requester page's menu (the Patient Summary, or medications and allergies) uses the v1 access type, which is answered only from the privacy-filtered copy, with made-up names, whoever asks. Real names apply to requests in the vocabulary of Section 3.2.1 (what the clinician types, drafted per Section 3.2.2) and to everything after. *Still open:* whether letting someone in should also answer their v1 request with real names.
55. **(v0.20) "With the patient" is the visitor's own word.** A remote requester can claim it; their request then only waits, and the patient admits them by a tap that means "this person is in front of me". *Still open:* a check of presence that doesn't rest on the patient's attention, such as a code the patient's phone shows.
56. **(v0.21) The twin's name in other speech.** A patient or a relative named Maya, or a clinician saying "Maya" to someone else, puts what follows to the twin, and the clinician's phone sends it. The patient still decides (Section 4.4 item 4), and the clinician can withdraw it. *Still open:* a name the patient chooses for their twin, or a confirmation when the name is not at the start of a sentence. (v0.22) The name is written as MAIA only at the start or after "ask" or "tell"; "my daughter Maya" stays as said.
57. **(v0.21) The clinician's record holds what their phone still has.** Answers are held for an hour after the request is decided (Step 7); a record saved later says how many answers it no longer has. *Still open:* keeping answers for the clinician, sealed to a key of theirs (MAIA's `Phone_First_Setup.md` §6.7).
58. **(v0.22) Voices are named once per listening session.** The speech service's labels last one session, so a second session asks again, and a service that splits one person into two voices asks twice. Until a voice is named its words wait, so a missed question delays what MAIA hears. *Still open:* naming that carries from one session to the next without a stored voiceprint.
59. **(v0.23) A locked phone hears nothing.** A phone's browser stops the microphone while the phone is locked, so what is said then is lost, and listening goes on when the phone wakes; the voices are then named again (issue 58). The page keeps the screen awake while it listens, and a computer has no such gap. *Still open:* an app that may listen with the screen off, and telling both people what was missed.

## 9. Changes from v0.4

- **Header and Section 5:** SD-JWT VC is cited as an Internet-Draft built on SD-JWT (RFC 9901). v0.4 cited RFC 9901 as SD-JWT VC.
- **Section 1.1 (new):** invited users and other requesters, with their defaults for answers and deposits.
- **Section 1.2 (new):** Profiles A, B and H.
- **Section 3.2.1 (new):** the shared request vocabulary and Listing 5.
- **Steps 1–3:** the invitation is single-use; forwarding is the only delegation before redemption; what redemption binds.
- **Step 5:** how the request is encoded in GNAP; R excludes the notary member.
- **Step 6:** invited users skip the deposit gate; accepted log\_ids are remembered; release on receipt; the grant states what was granted; Profile A returns an access token.
- **Step 7:** applies to Profile B; Profile A re-evaluates rules on every read.
- **Section 4.2:** no deposit for invited users; blinding the release is deferred.
- **Section 4.3 (new):** what happens when a request is not fulfilled automatically.
- **Section 4.4 (new, planned):** requests drafted from speech.
- **Section 6:** what unmasking discloses.
- **Section 8:** the bearer mode is removed, because UCAN 1.0 cannot express it.
- **Section 8.1 (new):** open issues.
- **Section 10 (new):** implementation status.

### 9.1 Changes from v0.5 (v0.6)

- **Section 1.1:** when an answer is identified, and what pseudonymized means.
- **Section 3.2.1:** the limit of a rule that allows only ask; a period keeps undated entries.
- **Step 7:** what a co-located Resource Server returns for read and for ask, and how an answer is written (Listing 6).
- **Section 8.1:** open issues 12–17.
- **Section 10:** the request endpoint accepts the vocabulary, and the co-located Resource Server serves categories and answers.

### 9.2 Changes from v0.6 (v0.7)

- **Sections 3.2.1 and 4.3:** the patient is offered one kind of rule, about sharing, also for a question.
- **Section 4.3:** "always" adds the rule and shares at once; "share less" narrows the grant; nothing on file for part of a request.
- **Section 3.2.2 and Listing 7 (new):** a request drafted from the requester's own words.
- **Section 4.3:** short wait intervals at first.
- **Section 8.1:** open issues 18 to 20.
- **Section 10:** the reasons and options are shown to the patient; drafting from typed words; a preview of both phones.

### 9.3 Changes from v0.7 (v0.8)

- **Section 4.3:** a sixth option, a reply in the patient's own words.
- **Step 7 and Listing 8 (new):** what the Resource Server returns for a reply, alone or beside records or an answer.
- **Section 8.1:** open issues 21 and 22.
- **Section 10:** the reply is built; the preview of both phones is a conversation that both sides can type into.

### 9.4 Changes from v0.8 (v0.9)

- **Section 3.2.3 (new):** a conversation named by the requester's client (maia\_thread); a message to the patient; where the patient's entries go; the twin asked by the patient.
- **Section 4.3:** a seventh option, asking the twin in front of the requester.
- **Step 7 and Listing 9 (new):** the twin's answer in replies; pages in entries and answers (Listing 6).
- **Section 8.1:** open issues 21 and 22 moved here from Section 9, where v0.8 put them by mistake; open issues 23 to 28.
- **Section 10:** conversations, messages and the twin asked by the patient are built in the Mobile Preview.

### 9.5 Changes from v0.9 (v0.10)

- **Section 3.2.3:** the patient asks their twin privately, with their whole record, as in their private chat; then shares the answer or keeps it.
- **Section 3.2.1:** a rule about one requester, known by their key, and the rule that lets them ask anything.
- **Section 4.3:** option 7 is private, with a share step; option 8, letting this requester ask anything.
- **Step 7 and Listing 9:** a shared answer is kept with the request; an answer under the ask-anything rule comes from the whole record.
- **Section 8.1:** open issues 23 and 24 resolved; open issues 29 to 32.
- **Section 10:** both are built in the Mobile Preview.

### 9.6 Changes from v0.10 (v0.11)

- **Steps 1–3:** the invitation as built under Profile H: the link, the patient's choices, \[Not yet\], the clinician's passkey at the host, redemption signed by the device's key, the subject identifier, another device, and the clinician's own conversations.
- **Section 1.2:** withdrawing an invitation, as built.
- **Section 3.2.1:** a rule may name the person the patient invited (vocabulary v6); their requests count as verified by the patient.
- **Section 8.1:** open issue 29 resolved for invited users; open issues 33 to 38.
- **Section 10:** the invitation and invited users are built.

### 9.7 Changes from v0.11 (v0.12)

- **Section 3.2.3 (Pages) and open issue 28:** a page cited to an invited user with real names opens for them, as that one page.

### 9.8 Changes from v0.12 (v0.13)

- **Section 3.2.3:** each phone is told at once of the changes it may see (an event stream, filtered to an invited user's own requests); the patient's phone opens to their side of the encounter.
- **Section 4.3:** a client may continue at once once the patient has decided; the wait interval binds only while the request waits.
- **Section 8.1:** open issues 39 to 41.
- **Section 10:** the encounter on two phones is built.

### 9.9 Changes from v0.13 (v0.14)

- **Section 4.4:** built as decided. One phone listens; each voice is named by a tap once per session and forgotten after; every statement is kept with the conversation; what the clinician says is drafted into a request they send with a tap (`maia_spoken`); the patient opts in to the speech processor first; one phone at a time, with limits on a session. Listing 10 shows what the clinician's phone reads.
- **Section 8.1:** issues 9 and 10 settled as adopted in Section 4.4; open issues 42 to 47.
- **Section 10:** requests drafted from speech are built.

### 9.10 Changes from v0.14 (v0.15)

- **Step 7:** the patient may write to someone they invited for as long as the invitation stands, not only within the hour a token lasts.
- **Section 4.4, item 7:** a phone opens its microphone from the tap that starts listening, before it asks for a session.

### 9.11 Changes from v0.15 (v0.16)

- **Section 4.4, item 2:** a question the patient says aloud may be asked of their twin with the patient's tap, privately, as a typed question is; it names the statement it came from (`said`).

### 9.12 Changes from v0.16 (v0.17)

- **Section 3.2.4 (new):** release by policy is the default for the patient too, under their own policy; the patient's words become a request first, a read returns the records themselves, and only a question goes to a model; a model's answer is labelled wherever it is shown; the patient's workbook stays outside the policy for now; spoken commands are not requests.
- **Section 3.2.3:** the v0.10 "no rule applies to the patient" is reversed.
- **Section 4.3, options 7 and 8:** asking the twin for records returns records; the ask-anything rule is offered on reads too and, from policy vocabulary v7, covers reads.
- **Listing 9:** a shared twin entry says whether a model wrote it (`generated`), or carries the records the patient read.
- **Section 8.1:** open issues 48 to 51.

### 9.13 Changes from v0.17 (v0.18)

- **Section 3.2.4:** the patient's own conversation with their twin, outside any visit, under their own policy and with no request.
- **Section 10:** its status.

### 9.22 Changes from v0.26 (v0.27)

- **Section 4.4:** item 7, the patient asked about listening until they answer.

### 9.21 Changes from v0.25 (v0.26)

- **Section 3.2.4:** three questions to ask.
- **Section 10:** its status.

### 9.20 Changes from v0.24 (v0.25)

- **Section 4.4:** item 1, someone else's name; item 11, Just me. Listing 10's note.
- **Section 10:** their status.

### 9.19 Changes from v0.23 (v0.24)

- **Section 1.2:** a withdrawn invitation is put back only on the clinician's ask to restart and the patient's tap.
- **Section 10:** its status.

### 9.18 Changes from v0.22 (v0.23)

- **Section 4.4:** item 11, the visit; item 7, an interruption doesn't end listening, and one phone listens for the patient. Listing 10's note.
- **Section 8.1:** open issue 59.
- **Section 10:** their status.

### 9.17 Changes from v0.21 (v0.22)

- **Section 4.4:** item 1, either phone names a voice, and its words wait until then; item 7, the patient's phone listens, offered when a guest joins in the room; item 8, the name written as MAIA and the patient's own question to the twin by name; item 10, spoken commands. Listing 10's note.
- **Section 8.1:** open issue 58; issues 51 and 56 amended.
- **Section 10:** their status.

### 9.16 Changes from v0.20 (v0.21)

- **Section 1.1, when an answer is identified:** a rule that shares unfiltered decides over one that shares the filtered form.
- **Section 4.4:** items 8 and 9, the twin's name and open questions.
- **Section 8.1:** open issues 56 and 57.
- **Section 10:** their status, and the clinician's record.

### 9.15 Changes from v0.19 (v0.20)

- **Step 3:** in person and remote: the in-person invitation, the email an invitation link may ask for, the visitor with the patient, and the email before a request.
- **Step 4:** JSON discovery at the request address; what the page learns of who opened it.
- **Section 8.1:** open issue 55; issue 52 amended.
- **Section 10:** their status.

### 9.14 Changes from v0.18 (v0.19)

- **Step 3:** Let them in, a second way to become an invited user, for a clinician in the room who verified an email.
- **Step 4:** the QR code is the requester's page; discovery and a Link header at that address name the endpoint.
- **Section 8.1:** open issues 52 to 54.
- **Section 10:** their status.

## 10. MAIA Implementation Status

As of 2026-12-15. The plan follows the order in which the parts are needed for a first demonstration.

| **Part** | **In MAIA today** | **Planned** |
|---|---|---|
| GNAP authorization server, RFC 9421 key proof, key-bound tokens | Built ([group_requests.md](group_requests.md) §10). | |
| The patient's rules, evaluated deterministically | Built. Rules can name categories and the ask command. Why a request was not automatic, and the options of Section 4.3, are computed on the server and shown with each waiting request in the patient's Requests tab, which refreshes every few seconds while it is in view. (v0.17) The patient is under their own policy: what they ask their twin is drafted first, a read is answered with the records themselves, and only a question reaches a model, whose answer is labelled as written by one (Section 3.2.4). | The requester's software is told to check back every few seconds at first, but nothing is pushed to either phone. MAIA's Workbook has an optional Mobile Preview that shows each request as a conversation on the patient's phone and on the requester's phone. (v0.8) Both entry areas work there: the requester's sends a real request from typed words, and the patient's sends a reply in their own words (Section 4.3, option 6), which the Resource Server returns as in Listing 8. (v0.9) Each page of the preview is a conversation (Section 3.2.3): either person can write to the other without the twin answering, and a cited page opens the patient's file. (v0.10) The patient asks the twin privately, as in their chat, and shares each answer or keeps it (Listing 9); the patient can add the rule that lets this requester ask anything. |
| Request vocabulary (Section 3.2.1) | Built. The request endpoint accepts the v2 access object, and the categories, the read and ask commands and their coverage by rules are tested against this document. add and notify stay on the earlier access type, and so does a request to a whole group. | Categories chosen by hand without typing, and categories through a group. |
| A request from the requester's own words (Section 3.2.2) | Built for typed words: the endpoint, the check against the vocabulary, the keyword fallback, and the requester's page, where the clinician reads the draft and sends it. (v0.11) An invited clinician drafts and sends the same way from their own phone page. | Speech. |
| Co-located Resource Server (Profile A) | Serves the categories of the patient's health-record export, the Patient Summary and the current medications and allergies, within the period asked for, and answers a question from them (Step 7). (v0.11) Answers to an invited user are identified as Section 1.1 says; every other answer is pseudonymized. | Records beyond the health-record export. |
| Single-use invitation and invited users (Profile H) | (v0.11) Built. The patient makes, lists and withdraws invitations from their phone in the Mobile Preview; the clinician redeems one at /i/… with a passkey at the host and follows their own conversations at /c, on any device they add. (v0.12) A page cited to them with real names opens as that one page. A rule may name the invited person (vocabulary v6). (v0.19) A clinician in the room is let in with one tap from their waiting request, after scanning the patient's QR code and verifying an email; the request page's address answers GNAP discovery. (v0.20) In person: a ten-minute code used with a name only, and a visitor with the patient let in with no email; remote: an email before the request, and an invitation link that may ask for one. A clinician with no passkey may save one later. (v0.24) A clinician the patient stopped, or whose visit or conversation the patient ended, may ask to restart; the patient's *Let them in* puts back the same invitation. | A Notary in place of the host (last row). |
| The encounter on two phones (Section 3.2.3) | (v0.13) Built. The patient's phone (opened by default on a phone once there is a Patient Summary, or at /m) and the invited clinician's phone at /c are told of each change at once by an event stream, and fall back to regular checks. | Checked on a deployed host and real phones (open issue 40). |
| Requests drafted from speech (Section 4.4) | (v0.14) Built. The patient turns listening on from their phone; either phone listens, streaming its audio to AssemblyAI with a one-session token, and asks who each new voice is; statements are kept with the conversation and shown on both phones; the clinician's phone shows a drafted request under what they said, sent with a tap. Tested with a stand-in speech service; not yet tried with live audio. (v0.21) Said with the twin's name first, it is sent without a tap; any question they said can be asked with a tap; open questions go to the whole picture. The clinician saves their record of the patient as a PDF from their phone, with the pages cited to them. (v0.22) Only the patient's phone listens, offered when a guest joins in the room; both phones name each new voice, whose words wait until then; the name is written as MAIA; the patient's own question to the twin by name is asked at once; four spoken commands, each confirmed on the speaker's phone. Tested with a stand-in speech stream. (v0.23) The visit is a record on the patient's MAIA that both phones are drawn from; listening goes on by itself after an interruption. Tested in a browser with a stand-in speech stream: another desktop, a dropped connection, a reload, another tab. (v0.25) Just me, a visit with no guest, from the patient's +; someone else may be given a name, which relabels what they said. Tested in a browser with a stand-in speech stream. | The drafter given the clinician's previous statements (issue 43); a self-hosted speech model (issue 10). |
| The patient's own conversation with their twin (Section 3.2.4) | (v0.18) Built. The first page of the patient's phone; one question at a time, kept until the patient deletes it, with topics that end what the private AI is told. (v0.26) Three questions to ask, past the last conversation; not kept. A clinician whom a rule lets ask anything has it on their phone, in their record once shown, and shown to the patient. Tested in a browser with a stand-in private AI. | Sharing from it, and commands, later. |
| UCAN delegations and a separate Resource Server (Profile B) | Not built. | After the encounter. |
| Notary: passkey identity provider, SD-JWT VC, blinded log, deposits | Not built. MAIA has its own returnable credit deposits on one host. | Last. |
