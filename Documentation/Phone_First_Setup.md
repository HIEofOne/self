# Phone-first setup — design and plan

Status: **v0.27 (2026-12-24). Phases A, B, B2 (*Me and my MAIA*, §6.9), C (the QR code and *Let them in*, §6.6) and C2 (visitors in person and remote, §6.10) built (§7), with three questions to ask (§6.11) and one setup on phones and computers alike, the welcome page's accounts at its top (§6.12); decisions D1–D14 made (§8); the doctor's record as a PDF saved from their phone built (§6.7), the rest of D (the sealed record) and E (MAIA's own Wallet card) set aside; F–G proposed.**
Scope: every MAIA host with patients (test.agropper.xyz; one MAIA since
v2.1.22). Group-only hosts (trustee.ai) keep their own welcome page.
Related: `Blinded_Notary_Spec.md` (requests, policies, the encounter; when
the pieces here are built, its sections on invitations and the encounter
point here), `Setup_Sequence.md` (today's records pipeline),
`New_User_Flows.md`, `NewRestore.md` (the folder as the source of truth).

## 1. Goal

A new patient sets up MAIA on an iPhone alone, with no computer, in about
ten minutes: an email, a passkey, their Apple Health records, a verified
Patient Summary, and their doctor connected. A computer and a folder become
optional, needed only to add files beyond the Apple Health export. The
doctor needs nothing but a phone, and leaves the visit with their own
record of it, which nobody else can read.

## 2. Principles

1. **One screen, one job, one button.** Each screen has a short title, at
   most one sentence, at most one field, and one prominent button. A second
   choice, if any, is a small text link. Everything else is behind ☰.
2. **The phone never has to stay open.** Anything that takes more than a
   few seconds runs on the server and continues while the phone is locked.
   Reopening MAIA shows where it got to.
3. **Taps that need the system happen inside the tap.** Passkeys, the file
   picker, Add to Wallet and the microphone are started directly by the
   button tapped; anything they need from the server is fetched before (the
   lesson of open issue 79: iOS refuses quietly otherwise).
4. **Until a folder is chosen, MAIA's copy on the server is the working
   copy.** The patient's own copy is the PDF they saved to Files (and the
   Health app itself). Choosing a folder later brings everything down to it,
   and from then on the folder is the source of truth, as today.
5. **One public address.** The QR code on the patient's card is their
   MAIA's request address, the same for a doctor's browser and for another
   agent. It holds no secret: the patient's rules decide what anyone who
   uses it gets, and only the patient's tap gives someone real names.
6. **No readable patient information by email or on the card.** The Wallet
   card and the new-account email carry the MAIA ID, never the patient's
   name or health details. The doctor's record reaches them sealed.
7. **The current welcome page stays the landing page** (decision D5), on
   computers and phones, with one prominent **Get Started** that opens S1
   (at `/start`). The folder-first setup on a computer is one tap below it.

## 3. The journey

| # | Who | Does | Screen | Runs on the server |
|---|---|---|---|---|
| 1 | Patient | Opens test.agropper.xyz on the iPhone, taps **Get Started** | landing → S1 Welcome | |
| 2 | Patient | Types their email, taps **New account** | S1 → S2 | a 6-digit code is emailed |
| 3 | Patient | Types the code, taps **Set passkey** | S2 | account created; private AI starts deploying |
| 4 | Patient | Face ID or Touch ID; iOS asks where to save the passkey | system sheet | passkey saved; folder key made and wrapped |
| 5 | | (*Welcome to MAIA* arrives: the MAIA ID and a link to it, §6.12) | | email sent |
| 6 | Patient | Taps **Add to Apple Wallet** | S3 | the MAIA card (.pkpass) is signed |
| 7 | Patient | Exports the records in Health (a 35-second video shows how), or makes a PDF | S4 | |
| 8 | Patient | Taps **Choose the file**, picks the one PDF | S4 | upload to Spaces |
| 9 | | (Waits, or locks the phone) | S6 Setting up | Lists → index → Summary draft, chained |
| 10 | Patient | Sees the summary, opened at Current Medications | S7 | |
| 11 | Patient | Taps **Verify** | S7 | meds and summary verified; filtered copy made |
| 12 | Patient | Taps **Got it** (a folder later, on a computer, §6.12) | S8 | |
| 13 | Patient | Shows the QR code (on screen, or the card in Wallet) | S9 | |
| 14 | Doctor | Scans it with the camera, types a question, taps **Send** | D1 | an ordinary request: the patient's rules apply |
| 15 | Doctor | Types their email and the code | D2 | email verified; the request waits for the patient |
| 16 | Patient | Taps **Let them in** on the doctor's request | S10 | the doctor becomes the patient's invited doctor |
| 17 | Both | Talk with each other and the twin | encounter screens (as today) | |
| 18 | Doctor | Taps **End visit**, makes a passkey | D3 | the visit record is sealed to the doctor's key; email notice |
| 19 | Doctor | Taps **Save as PDF** (or shares it to their EHR's app) | D4 | |
| 20 | Patient | (Optional) on a computer: Chrome, **Sign in**, **Choose a folder** | C1 | everything copied into the folder; the full app opens |

After step 16 both phones open the encounter screens as they do today for
an invited doctor (`PatientPhone.vue`, `/c/<asId>`).

## 4. Screens

Every screen: the MAIA mark at the top, ☰ at the top left on screens
before sign-in, nothing else in the header. The text is the wording to start
from.

### The patient

| Screen | Title | Text | Field | Button | Small link |
|---|---|---|---|---|---|
| S1 Welcome | MAIA | Your health records, and an AI that answers your doctor for you. | Email | **New account** | Sign in |
| S2 Code | Check your email | Type the 6-digit code we sent to *a…@example.com*. | Code (`autocomplete="one-time-code"`, so iOS offers it from Mail) | **Set passkey** | Send it again |
| S3 Card | Your MAIA card | Keep it in Wallet. It opens your MAIA, and its QR code lets your doctor ask your MAIA. | — | **Add to Apple Wallet** (Apple's badge) | Not now |
| S4 One file (v0.26; S4 and S5 before) | Add your health records | One PDF file is enough to start: the Apple Health records, the same from another app or a patient portal, or a short PDF with their name, age and current medications. A button plays *How to save your Apple Health records* (35 seconds); under it, the Health app's steps: your picture › Health Records › Export Health Records to PDF › Share › Save to Files. | — | **Choose the file** | Open Health (an iPhone) |
| S6 Setting up | Setting up your MAIA | You can lock your phone. MAIA keeps working and opens here when it's ready. | a running clock from the upload (m:ss), then rows: Uploaded · Lists · Indexed (where on) · Your private AI · Patient Summary, each ✓ or a spinner, the step it is on now and its own time | (none while working) | — |
| S7 Summary | Your Patient Summary | The summary, opened at **Current Medications**, which is highlighted. | — | **Verify** | Something's wrong |
| S8 Ready | Your MAIA is ready | (v0.26) When convenient, we recommend creating a MAIA Patient Folder using Chrome by signing in with your passkey on your personal computer. Use the link in your welcome email. You will be able to add more health records and index them into a comprehensive knowledge base for your private MAIA. | — | **Got it** (suggested), **Let's do it now** (§6.12; before v0.26 *Invite a doctor*, now on the + sheet) | — |
| S9 QR | Your MAIA card (v0.13; was *Show this to your doctor*) | A large QR code, with the patient's name (as their Patient Summary gives it) and MAIA ID under it. On an iPhone **Add to Photos and Wallet** and "Choose Save Image, which puts it in Photos. Then in Photos, swipe up on it and tap Add Pass to Wallet."; elsewhere **Save image**. The switch *Ask for an email in person too* (§6.10) | — | (none: S10 appears when they ask) | Done |
| S10 Let in | *Dr. Lee Park* is asking | *lpark@clinic.example*, verified: "What medications is she on?" Let them in to make them your doctor: real names, they may read your records and ask your MAIA anything, and they keep a record of what you share. | — | **Let them in** | Decide this request only |
| S11 My MAIA | My MAIA | Only you see this. Ask about your records, for example "What are my current medications?" | the entry box: "Ask your MAIA" | (Send) | — |
| C1 Folder (computer) | Keep a copy on this computer | Choose a folder. Your records, lists and summary are copied into it, and you can add more files. | — | **Choose a folder** | Not now |

### The doctor

| Screen | Title | Text | Field | Button | Small link |
|---|---|---|---|---|---|
| D1 Ask | Ask this patient's MAIA | The patient sees what you send on their phone. | Your question | **Send** | — |
| D2 Email | Who's asking? | The patient sees your email, and your record of the visit is tied to it. | Email, then the code | **Verify** | — |
| D3 End visit | Keep your record of this visit | It's locked to a passkey only you have. MAIA also emails you a locked copy. | — | **Make a passkey** (or **Use my passkey**) | — |
| D4 Record | Your record is saved | Visit on Dec 14, 10:05–10:32, 14 entries. Save it into your own records. | — | **Save as PDF** | Share to another app |

Notes:
- **S1** also serves returning patients through *Sign in*: the passkey sheet.
  On a device that has signed in before, MAIA remembers the MAIA ID and
  names the passkey, so Google Password Manager passkeys appear too (issue 71).
  On a new device, *Use my email instead* sends a code, then names the passkey.
  An email that already has a MAIA goes on to S2 like any other; once the
  code is right, S2 says so and signs in with that MAIA's passkey, or makes
  a new MAIA with the same email (v0.27, §6.1).
- **S2**: typing the sixth digit checks the code and fetches the passkey
  options at once, so **Set passkey** calls the passkey API inside the tap.
- **S4**: *Open Health* uses the Health app's URL scheme, which Apple doesn't
  document; if it stops working the link is hidden. The menu labels in the
  text differ between iOS versions and are kept in one place to update.
- **S5**: the upload shows a progress bar on the button. A file that isn't an
  Apple Health PDF is still accepted and indexed; only Lists need the Apple
  Health format.
- **S6**: if a stage fails, its row says so with **Try again** as the button.
- **S7**: *Something's wrong* opens one field, "What's wrong?", and MAIA
  revises the draft from it (phase G). Until then it says the summary can be
  fixed later from the full MAIA, and leaves it unverified.
- **S10** is the patient's in-person check of who the doctor is. It is the
  waiting-request card the patient's phone already shows, with **Let them
  in** added; it is offered only for a request whose sender verified an
  email (decision D2). *Decide this request only* opens today's choices
  (share once, a rule, not now). Phase C2 also offers it to a visitor who
  says they're with the patient, with no email (D11, §6.10).
- **D1–D2** are today's request page at `/r/<asId>` and its email check,
  which comes after the request is sent. Phase C2 replaces them with the
  visitor's screens V1–V5, where the email comes first (§6.10).
- **D3** also appears by itself after an hour with nothing new (§6.7).

### Menus (☰)

Before sign-in: **Sign in** · **About MAIA** (the landing page, `/`) ·
**Ask Claude about MAIA** · **How requests travel** · **Community forum**.
(Until v0.26 also *Set up with a folder on a computer*: a new MAIA now starts
the same way everywhere, and its folder comes later, §6.12.)

The patient, signed in on the phone: **Conversations** (the encounter
screen, whose first page is *My MAIA*, S11) · **Show my QR code** · **My doctors** (stop one) · **Patient
Summary** · **Add records from a computer** (tells them step 20) · **My MAIA
card** (add it to Wallet again) · **Full MAIA** · **Sign out**.

**Full MAIA and back** (v0.9). The phone screen's grid button (*Full MAIA*)
opens the full app for that browser tab (`sessionStorage maia_full_app`,
kept across reloads). The full app's Workbook then shows **Phone screen**
above *Sign out*, which goes back; a new sign-in also opens the phone screen,
whatever the tab chose before (`src/composables/usePhoneScreen.ts`). Before
v0.9 the choice outlived sign-out and sign-in, and only `/m` led back.

The doctor, signed in (`/c`): **My patients** · **My visit records** (each
one opens with the passkey) · **Open a record file** (for the emailed
attachment) · **Sign out**.

## 5. What exists and what is new

| Piece | Today | New |
|---|---|---|
| Email code | `server/emailVerification.js` (6 digits, 10 minutes, 5 tries); the Personal AS edition already requires a verified email for a new account | one account per verified email, checked at S1 |
| MAIA ID | generated (`/api/temporary/suggested-id`) | not shown during setup; on the card and in the email |
| Account + private AI | `/api/temporary/start`; the private AI starts in the background once the email is verified | — |
| Patient's passkey | `/api/passkey/register…`; PRF asked on every sign-in | PRF asked at creation too |
| Folder key | made in the browser only when a folder is connected (`src/utils/folderKey.ts`); wrapped copy at `/api/folder-key/wrapped` | made at sign-up on the phone, wrapped at once; written into the folder at step 20 |
| Request address | browsers open `/r/<asId>`; software posts to `/gnap/as/<asId>`; nothing on the page points to the endpoint | the page announces the endpoint (§6.6), so one QR code serves both |
| Wallet card | none | `.pkpass` signing; the card shows the request address |
| New-account email | a welcome email when setup completes (Resend) | sent at account creation instead; contents in §6.4 |
| Upload | `/api/files/upload` to Spaces, 50 MB | — |
| Pipeline | `records-pipeline.js`; `/api/pipeline/advance` runs the next stage when called | the server chains the stages itself |
| Meds + summary verification | two steps: Lists tab, then the summary dialog | one **Verify** on the drafted summary |
| Connecting a doctor | a one-time invitation link the patient makes and sends; the doctor's passkey on this host | **Let them in** on the doctor's first request; one-time links stay for a doctor who isn't in the room |
| Doctor's passkey | made when redeeming an invitation; no PRF, no email | made at the end of the visit; PRF asked; their verified email kept |
| Doctor's record of the visit | none | sealed to a key only the doctor's passkey opens; email notice with the sealed file; Save as PDF (§6.7) |
| Signing what MAIA said | none per patient | a signing key for each MAIA; visit records are signed |
| Phone screens | `PatientPhone.vue` (encounter), `ClinicianPage.vue` | `src/components/setup/` (S1–S10, D3–D4) and the ☰ menus |
| Folder from the server | the folder fills the server (restore), not the reverse | C1: copy the server's files down into an empty folder |

## 6. Design by area

### 6.1 Account and email
S1 posts the email; the server sends the same code whether or not the
address already has a MAIA on this host, so S1 doesn't reveal which
addresses have accounts. Once the code is right, `POST /api/phone-setup/email`
says what the address opens (decision D4):
- a MAIA with a passkey: S2 becomes **Welcome back**, names its MAIA ID (told
  only to whoever just proved the address) and signs in with that passkey;
  this is *Use my email instead* on a new device. (v0.27) It is the MAIA the
  address used last; up to four others with a passkey are named beside it
  ("It also has …"), and a tap on one names it for Sign in instead. Under
  Sign in, **Make a new MAIA** makes another with the same email (told that
  the one named keeps it too), or goes on to the passkey of one still waiting
  for it, and **Change email** goes back to S1. Without them, someone who
  typed an address an old test MAIA already had could only sign in to it;
- a MAIA still waiting for its passkey: this browser is signed in to it and
  goes on to make the passkey;
- otherwise a new MAIA, with a generated MAIA ID, by `/api/temporary/start`
  as today.

Only accounts whose email is verified count, and never the admin's. Limits
(not built yet, open issue 6): codes per address and per IP address per hour,
and new accounts per IP address per day, because each account deploys a
private AI. Today a code can be re-sent every 30 seconds per address.

**Sign in without the email.** S1's *Sign in* opens the passkey sheet. A
device that signed in before remembers the MAIA ID (`localStorage`
`maia_last_user_id`, not a secret: it is in the passkey) and names that
passkey; any other device asks for any passkey for the site
(`/api/passkey/discover`). The server's session store keeps no session
before sign-in, so the challenge for that second kind waits under a token
the page sends back (`X-Maia-Discover-Token`, five minutes, used once).
Before phase A it waited in a session that was never stored, so passkey-only
sign-in from a signed-out browser could not finish.

### 6.2 The patient's passkey and folder key
**Set passkey** calls `navigator.credentials.create` with the options already
fetched, asking for PRF. On iOS the system sheet asks where to save the
passkey; Apple Passwords is the one we test first (PRF works there from iOS
18.4; it fails over the cross-device QR on some versions). After creation
the browser makes the folder key (X25519, as today), keeps it in IndexedDB,
and stores the PRF-wrapped copy on the server. If the passkey gave no PRF
result at creation, the next sign-in does it. Every sign-in on S1 or S2 uses
its PRF secret the same way: it stores the copy, or opens it into a browser
that has no key. A key the server already has from elsewhere is never
replaced by a phone.

The folder key is not used for requests or their answers. It seals what
arrives for the patient while they are away, so the host keeps it but can't
read it: documents others add (refused today when there is no folder key),
answers from other MAIAs to the patient's own requests, and messages from
fellow group members. Each is opened in the patient's browser and, once a
folder exists, written to `Received/`. A phone-only patient opens them on
the phone; without PRF they wait until a folder is connected.

### 6.3 The MAIA card (Apple Wallet)
**Set aside (v0.11).** Since iOS 27, Wallet makes a pass from a photo or
screenshot of a code itself (**Add Pass to Wallet**; Apple asks for an
iPhone with Apple Intelligence and visual intelligence on), or from a code
scanned in Wallet's own *Create a Pass*. The patient keeps their QR code
that way: S9's **Save image** saves it with the patient's name, as their
Patient Summary gives it ("MAIA" before it names them), and their MAIA ID
under it (`src/utils/qrImage.ts`; the share sheet's Save Image on a phone,
a download elsewhere), and says how. An unlabelled code is never saved; the
one-time invitation link stays unnamed. MAIA signs no pass, so it needs no Apple
Developer membership or Pass Type ID. What a pass of MAIA's own would have
added (any iPhone, the card filled in for the patient, the card in the
new-account email) waits. The design below is kept for then.

**What Wallet made of it** (an iPhone, v0.11): a *Membership* pass, titled
"Membership", with the patient's name as "Member Name", the MAIA ID as
"Member Number", Wallet's own icon in the corner, and the QR code. MAIA
appears nowhere. Apple's pages say the patient can edit the name, change the
colour or use a photo as the background, and add or remove fields; they
don't say the title, the labels or the icon can be changed, or how Wallet
picks them. The only thing MAIA controls is the saved image, so phase C2
tries "MAIA" as a heading in it, to see whether Wallet uses it (open issue
20). The button is renamed **Add to Photos and Wallet** (§6.10), because the
share sheet's *Save Image* doesn't say where the image goes.

A generic pass, signed on the server with a Pass Type ID certificate:
front: "MAIA" and the MAIA ID; a QR code for the request address
`https://<host>/r/<asId>`; back: "Open my MAIA" (`https://<host>/?u=<MAIA
ID>`). No name, no health data, no secret. The card is static (no update
web service, no push certificate) and never needs replacing; if the patient
takes a new request address (MAIA can already issue one), they add the card
again.
Needs: an Apple Developer Program membership, a Pass Type ID, its
certificate and key, Apple's WWDR certificate. These are new secrets on the
test app (encrypted environment values), against our habit of deriving
secrets from the DigitalOcean token; there's no way around it for Wallet.
An Android version (Google Wallet) would need a Google Cloud issuer account;
not in this plan.

### 6.4 New-account email
(v0.26: built as *Welcome to MAIA*, sent with the first passkey, §6.12. What
follows was the earlier plan.) Subject "Your MAIA is set up". Body: the MAIA ID, the link to open MAIA,
**Add to Apple Wallet** (for anyone who skipped S3), how to sign in on a
computer, how to delete the account, and that until a folder is chosen
MAIA's copy is the working copy. No name and no health details. The welcome
email sent today at the end of setup is dropped in this edition.

### 6.5 Records, Lists and the summary
S5 uploads as today. The server then chains the stages without the phone:
the Lists build already starts at upload; when it finishes, indexing starts;
when indexing finishes, the draft starts (the same jobs `/api/pipeline/advance`
runs now, kicked by the previous job's end instead of by a client call).
S6 reads `/api/pipeline` and the live events. If the phone is closed, the
next visit opens S6 or S7, whichever applies.

(v0.16) S6 keeps a running clock, minutes and seconds from the upload, and
stops it when the draft is ready; S7 says "Ready in m:ss from the upload".
The private AI and the Patient Summary are rows of their own, since the AI
deploys from sign-up on while the Lists are built. Each row says the step
it is on while it runs, and its time:
- **Your private AI**: creating it on DigitalOcean, deploying the model,
  starting it, then "<model>, ready".
- **Patient Summary**: "Starts when your private AI is ready" while it
  waits, then reading the records, then "<model> is writing it from N pages".
- **Lists**: "9 lists from 137 pages" once built.
The phone's clock is set against the server's, which sends its time with
the progress. Nothing on a phone used to tell the server that the private
AI was running: the full app's setup check did that, so a phone alone could
wait until a computer opened the app (seen once, Dec 2026). The chain now
asks DigitalOcean itself while it waits, and each progress read checks
too. A progress read that hangs (a phone asleep, a changed network) is given
up after 10 seconds; S6 asks again every 3 seconds, at once when the phone
is unlocked or back online, and says "Reconnecting to MAIA…" after 15
seconds without an answer.
S7 shows the draft, with Current Medications taken from the Lists as today's
meds step does, scrolled to and highlighted. **Verify** is one new call that
does both of today's steps: verifies those medications, saves the draft as
the Patient Summary and verifies it, which also makes the privacy-filtered
copy that requesters without real names read (and so avoids issue 84).
**Verify** also turns sharing on (D14, v0.15): before, a MAIA set up on a
phone never did, so even a guest who may ask anything waited for the
patient on every request.

### 6.6 The QR code is the request address
The QR code, on S9 and on the card, is `https://<host>/r/<asId>`, the
address MAIA already gives each patient. Anyone who scans it is an ordinary
requester: the patient's rules decide, answers use made-up names by default,
and requests are limited as today.

**A doctor in the room** scans it with the phone's camera and lands on
today's request page (D1). Their request is sent at once, signed by the key
their browser made; the email check follows (D2). The request waits on the
patient's phone as any request does, with one new choice, **Let them in**
(S10). It turns that requester into the patient's invited doctor, as
redeeming an invitation does today: their key is recorded with a per-patient
subject (`party.invitee`), answers to them use real names, and the "may read
my records and ask MAIA anything" rule (vocabulary v7) is added for them.
The waiting request is answered under that rule, and the doctor's page
becomes the conversation. *Decide this request only* keeps today's choices.
Today's one-time links stay, for a doctor who isn't in the room.

**Agents** use the same address. Today the page and the endpoint are two
addresses, and nothing on the page tells software where to send. The page
will answer GNAP discovery (an `OPTIONS` request, RFC 9635 §9) and carry a
`Link` header naming the grant endpoint (`/gnap/as/<asId>`), so a client
that is given the QR code's address finds the endpoint from it. This keeps
working when a resource server lives on another domain, since the endpoint
and the resource server are named separately.

**As built (v0.10).**
- **S8** (`src/components/setup/PhoneReady.vue`) follows **Verify**.
  *Invite a doctor* opens the encounter screen with the QR code showing;
  *Later* opens it without.
- **S9** is the card behind the QR button in the encounter screen's header
  (`MobilePreview.vue`): the request page's address as a large QR code,
  **Done**, and *Not in the room? Send a one-time link*, which is today's
  invitation form with the list of the patient's doctors and invitations.
  While it is open, a new request replaces it on the screen. Under the code
  are the patient's name, as their Patient Summary gives it, and their MAIA
  ID (`GET /api/gnap/request-link` returns both); **Save image** (v0.11)
  saves the code with them, for Wallet (§6.3). The one-time link's view
  names nobody. Two parts of the phone ask for the address at once after
  Verify; the second no longer fails while the first makes it.
- **S10** is offered on a waiting request made at the request address by
  someone whose email is verified, and not on a document. **Let them in**
  calls `POST /api/invitations/let-in`
  (`server/routes/invitations.js`): an invitation already redeemed, marked
  `letIn` (the list says "Let in <date>"); a clinician named as the
  requester named themselves, with their verified email; the client
  instance the request came from, marked invited; the v7 rule; and the
  waiting grant decided by the patient (`letInGrant` in
  `server/routes/gnap.js`), so the doctor's next check gets the answer. The
  patient's header then reads "You let them in · <email>". A request whose
  email isn't verified yet gets today's choices.
- **The doctor's page.** Their request page (`RequestPage.vue`) tries, with
  each check, to open their conversation: `POST
  /gnap/clinician/patients/:asId/claim`, signed by the browser's request key
  and naming its client instance, signs that browser in as the clinician.
  It then goes to `/c/<asId>`, which also signs them in this way when they
  come back. A clinician with a passkey signs in with it instead.
- **Discovery.** `OPTIONS /r/<asId>` returns the endpoint's discovery
  document, and the page and that answer carry
  `Link: <…/gnap/as/<asId>>; rel="https://www.rfc-editor.org/rfc/rfc9635"`.
  The app's own CORS layer lets that `OPTIONS` through, as it does `/gnap/`.

### 6.7 The doctor's record of the visit
**Built in part (v0.14): Save to Files.** On the doctor's own phone (`/c`),
**+** offers *New conversation* and *Save the patient record in my Files*.
The phone makes one PDF (`src/utils/recordPdf.ts`) of every conversation it
shows with this patient, oldest first, as it shows them: what was said
aloud, typed, asked and answered, each with who and when, answers written by
AI marked so, and whether names were real. The record pages MAIA cited to
them with real names follow, one each (fetched from the page route they may
already open, at most 60). On an iPhone, **Save to Files** opens the share
sheet; elsewhere the PDF downloads. Nothing goes to the host: the PDF is
made from what the phone already has, and MAIA keeps no copy. An answer is
held for an hour (spec Step 7), so a record saved later says how many
answers it no longer has (spec open issue 57).

The rest of this section, the sealed record and the email, is **set aside
(v0.11)**; the design is kept for later. Until then a doctor let in has no
passkey (open issue 14) unless they save one (§6.10, D13).

The doctor must keep their own record of the encounter, including what the
patient's MAIA said and released. We can't assume their EHR knows MAIA, and
all we have is their verified email; patient information must never travel
by email in readable form.

**What is in it.** Everything the doctor's phone showed in that
conversation: the statements (who said what, as transcribed), the doctor's
requests and messages, the patient's words shared with them, every answer
(records copied, with the cited pages; answers written by AI, labelled, with
the model) and every decision with the rule that made it, each with its
time. Not: the patient's private questions to their twin unless shared, and
never audio (it isn't kept).

**When.** The visit ends when the doctor taps **End visit**, or after an hour
with nothing new. Anything added to the same conversation later makes a
new version of the record.

**How it is locked.**
1. *The doctor's record key.* When the doctor makes their passkey (D3), their
   browser makes an X25519 key pair. The private half is encrypted with the
   passkey's PRF secret, exactly as the patient's folder key is (§6.2), and
   kept on the host, which can't open it. The public half is kept on the
   doctor's account.
2. *Sealing.* The host seals the record to that public key and keeps only
   the sealed copy for the doctor.
3. *Opening.* On any device where the passkey is, the doctor signs in; the
   browser opens the key, then the record (D4). From there **Save as PDF**,
   or share it to another app (their EHR's app, Files, a printer). That copy
   is on their device and is theirs to keep, like any record they make.
4. *The email.* To the verified address: "Your record of a MAIA visit on
   Dec 14 at 10:05 is ready", a link, and the sealed record attached (a
   `.maia-visit` file). No patient name, no health details. The attachment
   is the doctor's own copy: ☰ → *Open a record file* opens it with the
   passkey, even after the host has dropped its copy.
5. *Signed.* Each record is signed by the patient's MAIA, with a signing key
   each MAIA gets for this (its public half published at the request
   address), and lists a hash of every answer in it. The patient's MAIA logs
   that the record was given, with the same hashes. Either side can later
   show what MAIA said and released, and that nothing was changed.

**Limits and fallbacks.**
- *A passkey without PRF* (some password managers; some cross-device
  sign-ins on a computer) can't lock the record. Then D3 goes straight to
  **Save as PDF**, the host keeps the record behind the doctor's sign-in (a
  permission check, not encryption) for 30 days, and the email is the
  notice alone.
- *The passkey belongs to this host's domain*, so the sealed file opens only
  here. The lasting copy is the PDF the doctor saves into their own records;
  the host's copy and the email are a safety net for 30 days (decision D7),
  not an archive. The notary, later, gives a doctor one passkey for many
  hosts.
- *A doctor who leaves without ending the visit*: after an hour the record is
  made and the email says so; its link asks them to verify their email again
  and make a passkey to claim it within 30 days.
- *The patient deleting what was said* changes their conversation, not the
  doctor's record, as with anything said in a visit (decision D6). S10 tells
  the patient the doctor keeps a record.
- *Later*: sending the record straight into the doctor's EHR by Direct
  secure messaging (most US EHRs have a Direct address) or FHIR, which needs
  an accredited sender.

### 6.8 The computer
On a computer, S1's *Sign in* uses the passkey: directly if it is in Apple
Passwords and the computer is a Mac, otherwise through the iPhone's QR code.
A MAIA with no folder yet then shows C1. **Choose a folder** opens the folder
picker and copies down: every uploaded file, the Lists files, the summary
PDFs (`src/utils/folderPdfs.ts`), `maia-state.json`, and the folder key
(unwrapped with the passkey's PRF). Then the full MAIA opens, as today.
If PRF isn't available on that computer, the phone hands the folder key over
once: the computer shows a QR code, the phone scans it and seals the key to
it. The rest of the copy doesn't depend on it.

### 6.9 Me and my MAIA (S11)
After setup the phone showed only conversations with a doctor. With none
yet, the patient could do nothing: "No conversations yet", the entry box
said "Nobody to send to here", and + was dimmed. Their private chat with
MAIA was only in the full MAIA. The twin is the patient's own first, so
the phone has a conversation with it from the moment the summary is
verified.

**What the patient sees.** The first page of the encounter screen is always
*My MAIA*, "Only you see this". **Verify** opens it, with three examples
under the empty page ("What are my current medications?", "When was my last
A1c?", and, since v0.23, "Show me the patient summary"). Conversations with doctors follow it, page by
page, as now. The entry box reads "Ask your MAIA", and **Send** asks the
twin: no choice of whom to send to, since nobody else is here. Each answer
is drawn as in a visit: records the patient asked for come back as the
records, "Copied from your records", with their pages ("p. 12") opening the
PDF; anything else goes to their private AI, whose answer is a gray bubble
labelled "written by AI", with the model. Each exchange can be deleted, and
so can the whole conversation. There is no microphone on this page:
listening is for visits, and the keyboard's dictation types a question.

**Under the patient's own policy, with no request.** The words go through
the same path as asking the twin in a visit (`patientAsk`,
`server/routes/gnap.js`; spec §3.2.4): the drafter, told they are the
patient's, makes them a read or a question. A read returns the records from
the Lists files (`readDatatypes`, identified), and needs no model, so it
works before the private AI has started. A question goes to the private AI
with the whole record (`server/private-ask.js`), with this conversation's
recent exchanges as its history. The patient is the owner acting on their
own record: there is no requester, no grant and no request row. It is
logged as asking the twin is (`gnap_patient_asked`, without the words).

**Kept on the server, for the patient only.** One document per patient in
`maia_gnap` holds the exchanges (question, then records or answer, whether
a model wrote it, the model, the time), so the patient's other devices and
the Workbook's Mobile Preview show the same page, and a live event tells
them it changed (`server/gnap/events.js`). It is never on a doctor's phone,
in the Requests tab, or in the doctor's record of a visit (§6.7).

**Topics.** **+** on this page starts a new topic: a line across the page,
and the private AI no longer sees what came before it. The earlier
exchanges stay above, until deleted.

**Not in this phase.** Sending an answer from here to a doctor (D9); the
full MAIA's chat showing this conversation (D10); commands ("invite Dr.
Lee", "turn on listening"), which would be recognized here with a clear
confirmation first (spec §3.2.4, *spoken commands*): until then, words here
are always questions.

**As built** (v0.8). The conversation is one `gnap_my_maia` document per
patient in `maia_gnap` (`my_maia_<userId>`, `server/gnap/my-maia.js`), drawn
as the first page of the patient's phone in `MobilePreview.vue`, so the
Workbook's Mobile Preview shows it too.

- **One question at a time.** The question is saved as waiting before the
  twin is asked, so the patient's other devices show it at once, and a phone
  that was locked finds the answer when it comes back. A second question
  waits until the first is answered.
- **Time limits.** An answer that takes more than 3 minutes is marked "took
  too long"; one still waiting after 5 minutes (its server stopped) shows as
  not finished. Either way **Try again** asks it once more, and **Delete**
  removes it.
- **When the private AI isn't ready** (a new MAIA right after setup), a
  question says so under it, and asking for records still works.
- **What the private AI is told:** that the patient is asking on their phone,
  in their own conversation, which nobody else sees; with this topic's
  earlier questions and the answers it wrote (the last four), not the
  records it read.
- **Live:** each change is an event (`my-maia`) on the patient's own stream
  (`server/gnap/events.js`), never on a clinician's.
- **Logged** as asking the twin in a visit is (`gnap_patient_asked`, without
  the words); deletions as `gnap_my_maia_deleted`.

**Routes** (Personal AS edition, in `ROUTE_FEATURES`; `server/routes/my-maia.js`):
`GET /api/user-groups/my-maia` (the exchanges, and whether the twin is
answering), `POST /api/user-groups/my-maia/ask` `{ text }` (one exchange),
`POST /api/user-groups/my-maia/topic` (a new topic),
`DELETE /api/user-groups/my-maia/:entryId` and `DELETE /api/user-groups/my-maia`.
The spec describes it in §3.2.4 (v0.18).

### 6.10 Visitors, in person and remote (phase C2)
Seen on an iPhone with phase C (v0.11):
- Everyone who scans the patient's QR code is treated as remote and asked
  for an email, which many doctors won't give.
- Once their request is sent, the visitor's page hardly changes. The only
  way on is the public welcome page, whose **Get Started** is for patients.
- A doctor who redeems an invitation sees an empty conversation with no
  explanation, and the patient's phone shows nothing: it stays on the
  previous guest's page.
- The header's QR and **+** buttons each guess what the patient wants.
- The email check comes after the request is sent, so it fails if the
  patient answers first.

**Three ways in.** Which one is used says whether the visitor is in the
room.

| Way in | Made by | For | Email | Passkey | Then |
|---|---|---|---|---|---|
| **In-person QR** | the patient's phone, when asked; one use, 10 minutes | someone in the room | not asked, unless the patient's rules ask (D11) | offered once they've asked or written something (D13) | in at once: showing it is the invitation |
| **Invitation link** | the invitation form; one use, for as long as the patient picks | someone not in the room; it can be passed on, put in a patient portal or a Zoom chat | not asked by default; the form has *Ask for their email* (D12) | first, as today | in once redeemed |
| **MAIA card** (the request address, in Wallet) | always there | anyone | asked, unless they say they're with the patient (D11); Hide My Email works, and the patient then sees the relay address | none | the patient's rules decide, or the patient's *Let them in* |

The in-person QR and the invitation link are both one-time invitations
(`server/gnap/invitations.js`). They differ in how long they last, whether a
passkey comes first, and whether they're shown or sent. "May ask anything",
ticked by default, holds for both. The MAIA card stays a request address:
it makes no one a guest until the patient lets them in.

**The patient's + sheet.** One **+** in the header, on every page, replaces
the QR and + buttons, and S8's *Invite a doctor* opens it too. It opens a
sheet of its own, opaque, like an iPhone menu:
- **New topic** (on *My MAIA*, D8, once something was asked), or **New
  conversation with Dr. Lee**, for the guest on screen when the patient can
  write to them.
- **Your guests** (v0.20). The current guest has a badge: their name,
  *Here now* or when they were last seen, *In person* or *Remote*, and
  *Has passkey* or *No passkey*. The current guest is the last to arrive, or
  to come back after signing out or after half an hour away. When they
  leave, the badge says *Signed out* or *Last seen* and stays, in case they
  come back, until someone else arrives or a day has passed. Everyone else
  is behind **History**, the last seen first, with the same details. A tap
  on a guest opens their latest conversation, or a new one. (v0.23) The
  badge has **Stop access** (and **End visit** during their visit): after
  asking, MAIA stops answering them and the rule that let them is removed
  (their invitations are withdrawn), and they move to History as *Access
  stopped*. A guest leaves History only by its trash, after asking: off the
  list for good, out if they weren't already, and no more asking to come
  back. Nothing else takes a guest off the list, because a guest the patient
  can't see must not keep their access. The conversations stay until
  deleted. Guests are grouped by name, as someone who joins again in
  person gets a new invitation. *Here now* means the guest's page asked the
  server in the last 45 seconds (it asks every 15 while on screen). *Last
  seen* counts visits to this patient's page only: one patient doesn't learn
  when a doctor was with another.
- (v0.24) **Just me**, first under *Invite*: "No invitation. Help support
  the conversation in-person, on a phone call or Zoom." It opens a fresh
  page of the patient's own as the visit, with no guest (it takes the place
  of a guest's visit, as the next guest's would), and offers listening.
  What the patient types there asks their twin, as on *My MAIA*, and stays
  on that page; a question they say there is asked of the twin with a tap,
  or at once when they say MAIA first. Naming a voice offers the patient and
  someone else. Its trash deletes it with what was asked there. While it is
  on, the sheet starts with *Just me is on* and **End**, and in the Workbook
  the physician phone is grayed and says why, and *Demo as …* waits until it
  ends. No guest's phone is told of it.
- **Someone here now**: the in-person QR, filling the card, with the minutes
  left and **Done**. When it's used, it closes and the new guest's
  conversation opens.
- **Send an invitation link**: today's form, with *Ask for their email*
  unticked, and **Share**. (v0.20) Under it, only the links not used yet,
  each with **Withdraw**.
- The in-person QR, the link and the card each open over a blank screen
  (v0.15), not over the conversation on screen, which may be another
  guest's.
- **Your MAIA card**: the labelled request address (S9), "Anyone can scan
  this. They verify an email unless they're with you", with **Add to Photos
  and Wallet**. After it: "Choose Save Image, which puts it in Photos. Then
  in Photos, swipe up on it and tap Add Pass to Wallet." A switch under it,
  *Ask for an email in person too*, is the patient's rule for D11 (off by
  default).

**A guest arrives.** When an invitation is redeemed, or someone is let in,
the patient's phone hears of it (the live events, §6.6) and adds a page for
them, moves to it and says so above the entry box: "Dr. Lee joined with the
code on your phone. They may ask anything, and see real names." The header
names them, with how they came in (*Joined in person*, *You let them in ·
in person*, *You invited them*, and the email when there is one), and
they're in *Your guests*. Their first question or message replaces that
page with their conversation. (v0.15) When the guest came in person (the
in-person QR, or *Let them in*), a box over it asks **Activate listening**;
the patient's tap opens the microphone there, and turns listening on first
if it isn't yet, naming where the audio goes (spec §4.4). (v0.27) The box,
here and for *Just me*, stays until the patient taps **Activate listening**
or **Not now**, on whichever of their phones: people don't know to tap the
microphone. A tap beside it isn't an answer, a phone that was asleep or
reloaded asks again however long ago the visit began, and *Not now* is kept
on the visit (`listenDeclinedAt`, op `not-now`), so no phone asks again in
it until a guest who signed out comes back. The guest's phone
follows that conversation from the start, before either has written: the
invitation names them. A link may be used from anywhere, so it isn't
offered then. The doctor's first screen isn't empty
either: "You're connected to <patient>'s MAIA. Ask about their records;
<patient> sees what you ask and what MAIA answers", with three example
questions, as on *My MAIA*.

**During a visit** (v0.21; spec §4.4 item 11). Neither person can be asked
to watch a phone, so no phone keeps the visit to itself: it is a record on
the patient's MAIA (`server/gnap/visit.js`), opened when a guest joins in
person or is let in by the patient they're with.
- The conversation is there from the start, on both phones, and stays when
  listening stops with nothing said.
- A phone that looks at something else shows "Your visit with Dr. Lee is on
  · **Back to it**", and goes back by itself after a minute, when it wakes,
  or when it reloads. It never turns the page while someone is writing.
- The microphone listens to the visit, whatever page is on screen. Another
  desktop, another tab of the Workbook, a lost connection or a reload
  doesn't end it: it goes on by itself, and a pill at the top of the full
  MAIA says it is on, with **Stop**. If the browser wants a tap first, any
  tap will do. Once someone stops it, it stays stopped.
- The doctor's phone has no back arrow during a visit. *Your patients* is in
  their **+**; that list shows "Back to your visit with …" first and goes
  back by itself after a minute. Opening `/c` goes straight to the visit.
- (v0.22) **Sign out** is always in sight on the doctor's phone, left of
  their +. It asks once ("This ends your visit with …"), since a stray tap
  would end the visit for both, and the page then says they are signed out.
  (v0.24) That card first offers **Save a passkey** to a guest who has
  none (without one, they won't see what the patient writes after they
  leave, unless they reopen their page on the same phone), and their
  record as a PDF (§6.7), made as the card opens so one tap saves it. Sign
  out on their list of patients offers the passkey too.
- (v0.24) **Someone else, by name.** Naming a voice *Someone else* asks for
  their name (or none); the name goes on everything that voice said in the
  session, earlier words too, and on what it says next. A tap on the name of
  someone else's bubble changes it, on either person's own phone.
- (v0.24) **Writing to a guest who won't see it.** When the guest of a
  conversation signed out with no passkey, or the patient stopped their
  access, the patient's phone says so above the entry box ("Dr. Lee signed
  out and has no passkey, so they won't see it. It is only added to this
  conversation."), and Send offers **Add to this conversation only**
  instead of *Send to Dr. Lee*; sharing a twin's answer is *Add to this
  conversation*. If they come back, they see it there.
- (v0.22) Both phones follow the conversation down to its latest words, and
  to what comes later under them (**Ask MAIA**, once the words are drafted)
  or takes room from the page (*Who said this?*, the listening bar). On the
  doctor's phone, what they have to read (an answer, a request, a message)
  is shown from its start and isn't pushed off the screen for half a
  minute, whatever is said meanwhile; (v0.23) the patient's phone, watching
  the visit, always goes on to the bottom. Someone who scrolls up is left
  there: an arrow, **New below** once something came, goes back, and in a
  visit the page goes back by itself after half a minute untouched
  (`src/utils/followLatest.ts`).
- (v0.23) **When the patient interrupts.** If the patient stops the doctor's
  access, ends the visit or deletes the conversation, the doctor's phone
  stays on the conversation (what was said stays on screen) and a card says
  what the patient did, with **Ask to Restart** and **Close Conversation**.
  The ask shows on the patient's phones: "Dr. Lee asks to restart your
  conversation", **Let them in** or **Not now**. Let them in puts back the
  same invitation (their devices, the rule, their conversations) and, for a
  guest in the room, opens the visit again in the conversation they asked
  from. After *Not now* they may ask again in ten minutes. Close
  Conversation takes a stopped doctor to their page for that patient, which
  says who stopped them and when, and offers Ask to Restart there too; a
  doctor still invited goes to their patients. *Your patients* is offered
  only when there is someone on it, and lists the patients who stopped them
  as well (`POST /gnap/clinician/patients/:asId/restart`,
  `POST /api/invitations/:id/restart`, `restartAsk` on the invitation).
- It ends when the doctor signs out, when the patient taps **End visit** in
  *Your guests*, removes the guest or deletes the conversation, when the
  next guest arrives, or after four quiet hours. A doctor who signed out by
  mistake and comes back is in the same visit.
- On the Workbook's physician phone, "Dr. Lee's phone is asleep or on
  another page" says why it may not match the phone in their hand.

**The Workbook's Mobile Preview with a real guest** (v0.16, v0.17). The
two phones are the patient's, labelled with the name on the Patient
Summary, and one physician's at a time. Until a physician joins, the
physician's phone is blank and grayed, labelled only "Physician": "Waiting
for a physician". The patient's + opens the same choices as on their phone,
and *Someone here now* shows the in-person code there. A physician who
scans it with their own phone, in another browser, is in: the label names
them, and their phone on the computer shows what their own phone shows, as
it happens, with their entry box inactive ("<name> writes from their own
phone"). (v0.18) Nothing on it acts for them: under what they said, **Ask
MAIA** is shown as on their phone but inactive, and it shows only their own
requests, as their phone does. A conversation is the physician's it was with
(the visit's guest, or the first invited requester in it), so another
request in it doesn't rename it on the patient's phone or take it off the
physician's. A physician who asks in a new conversation, or one whose
conversation was in progress (the last 15 minutes) when the preview opens,
is shown the same way. **Demo as Dr. Preview**, at the top right, lets the
patient try the physician's side themselves, as a stand-in whose requests
are real; **End the demo** goes back to the physician it showed before.
**Activate listening** is offered in the preview too, where the computer's
microphone listens; once one screen listens, the offer goes from the
others. For a demonstration: the preview on the computer, the code shown
from its patient phone, the doctor's side on a phone. A phone browser in the
background stops listening, so there the computer listens. (v0.19) When the
guest signs out on their phone, the physician phone goes back to *Waiting
for a physician* and the patient's phone says so; it shows them again when
they sign in again (their invitation keeps `signedOutAt` until then, and
each change tells the patient's phones).

**Deleting a conversation** (v0.19). The trash at the top of the patient's
phone deletes the conversation on screen, after asking: its requests, the
answers, what the patient wrote or asked their twin in it, and what was
said, from both phones. What its requests still share stops (their grants'
tokens are revoked); what the physician already saved stays with them, and
the patient's rules stay. A request in it that waits for the patient holds
it: they share or decline it first. The patient's folder log keeps its
record of what was asked and shared, as when the server prunes old
requests. *Me and my MAIA* has no trash: its topics have their own Delete
(§6.9). A new conversation not yet written in just closes.

**A patient signed in on the scanning browser** (v0.17). The page a code or
a link opens (`/i/<token>`) asks first when a patient is signed in on that
browser: "This phone is signed in as the patient" when it is the patient
who showed the code (as in a demonstration, the patient's own phone in a
second browser), else "This phone is signed in to a MAIA". **Sign out of
<MAIA ID>** ends only the patient's session there: a guest's own sign-in on
that browser, and an email it verified for the invitation, stay. Nothing
changes in the patient's MAIA, and other browsers on the phone keep their
own sign-ins. **Stay signed in** goes on as before.

**The request address in a browser** (`/r/<asId>`). The page first works out
who is there, without asking:
1. The patient, signed in on this browser: their phone screen (`/m`).
2. A browser that remembers this patient's MAIA (`maia_last_user_id`): *This
   is your MAIA* and **Sign in as <MAIA ID>**. The page sends the MAIA ID
   the browser remembers and learns only whether it is this patient's
   (`POST /gnap/as/<asId>/visitor`), so it never shows the MAIA ID to
   anyone else.
3. A guest of this patient: a clinician signed in, or this browser's
   request key bound to an invited client instance. Their conversation
   (`/c/<asId>`) opens.
4. Requests sent before from this browser: the latest, with where it
   stands, as before C2.

Anyone else gets the visitor's screens, one question each, one button,
with two small links under them: *I'm the patient: sign in* (any passkey)
and *What is MAIA?* (the welcome page, the only place **Get Started**
appears).

| Screen | Title | Field | Button | Small link |
|---|---|---|---|---|
| V1 Who | Who's asking? | Your name; organization (optional) | **Continue** | — |
| V2 Where | Are you with <the patient> now? | — | **Yes, I'm with them** | No |
| V3 Email | Your email | Email, then the code | **Verify** | — |
| V4 Ask | What do you want to know? | Your question, then the drafted request, as today | **Send** | No question yet: let them know I'm here |
| V5 Waiting | Waiting for <the patient> | — | **Ask something else** | Withdraw |

- **V2** "Yes" skips V3, unless the patient's rules ask for an email in
  person. The request then shows on the patient's phone as "Says they're
  with you · no email", and only the patient's tap lets them in (D11). A
  remote visitor who says yes only waits.
- **V3** comes before anything is sent, so the email is checked whatever the
  patient does meanwhile (issue 109 of the test log). It is
  `POST /gnap/as/<asId>/identify` and `…/identify/verify`, signed by the
  browser's request key, which is then given a client instance with the
  verified email, as the email step after a request gives one (§10.6 of
  `group_requests.md`): its request arrives from a verified email, with no
  interaction. An agent's request that still uses `interact` can verify
  after the patient answered: the answer stays as decided, and a request
  that was declined, withdrawn or expired says so instead of "Try again".
- **V4**'s small link sends a request that asks for nothing (`notify`), so
  a doctor in the room can just be let in. A visitor with the patient sends
  `maia_with_patient: true` in the grant request.
- **V5** shows how long it has waited and follows the request live; the
  answer appears on it, and *Let them in* opens the conversation: a visitor
  let in with no email has their device made theirs at that tap, and learns
  it with the answer. It never sends the visitor to the welcome page.

**Agents** use the same address. `GET /r/<asId>` with
`Accept: application/json` returns the discovery document, as `OPTIONS`
does since phase C (with `maia_identify_endpoint` for the email first);
browsers get the page. Saying `maia_with_patient` only puts a request on the
patient's phone with *Let them in*, which the patient taps for someone in
front of them; otherwise it waits like any request with no email.

**As built** (v0.13). The routes are `POST /gnap/as/:asId/visitor`,
`…/identify`, `…/identify/verify`, `POST /api/invitations/settings`
(`visitorEmailInPerson` on the patient's account), and for invitations
`POST /gnap/invite/:token/join` (in person: a name and this browser's
request key, signed by it), `…/email` and `…/email/verify` (the email an
invitation asks for, kept in that browser's session for that invitation).
An in-person guest is a clinician with no passkey yet (`inPerson`); their
phone signs them in again by `…/claim`, as one let in does, and the
clinician passkey routes add their first passkey to who they already are.
The patient's phone checks its invitations on every change event to see
who arrived.

### 6.11 Three questions to ask

Asked 2026-12-22. On the patient's phone, a swipe left on the last page
(the › of *n of m* where n = m, the gesture that would go to a later
conversation) goes to a page past it: **3 questions to ask**. It asks at
once, "What are the 3 most important questions to ask?", of the patient's
own private AI, which is told:
- the patient's summary, and their records through its knowledge base, as
  in every private turn;
- that conversation: what the guest asked MAIA or wrote, what the patient
  wrote or shared, what they asked their twin there, and what was said,
  by whom (commands left out); on a Just me page, that it is with someone
  who isn't on MAIA; in a visit, that it is going on now;
- to answer with three numbered questions, the most important first, each
  with one short line on why, short enough to read during the conversation.

Nothing in the conversation changes: nothing is added to it, to *My MAIA*
or to a log but the line that the patient asked; listening goes on, and
the guest's phone shows nothing. The answer is written by AI and labelled
so; it stays only on that screen.

- **Swiping back** to the conversation leaves the questions as they are.
- **Swiping to them again** asks again, while the earlier answers stay on
  screen with a blue **Keep this screen** at the bottom. Not pressed before
  the new answers come, they replace the screen and the button goes;
  pressed, the screen stays and what comes back is dropped. If asking again
  fails, the screen stays, with a note.
- The page stays on screen through the phone's refreshes and while the
  conversation goes on; a new conversation, or + for a new page, leaves it.
- In the Workbook, the patient's phone has it; the physician's phone
  doesn't, since nothing is sent from it.

`POST /api/user-groups/my-maia/questions` with `{ thread }` (the patient's
own session only; one at a time, at most 60 an hour) answers `{ text, at }`
and keeps nothing (`server/gnap/questions.js`, `patientQuestions` in
`server/routes/gnap.js`; spec v0.26, §3.2.4).

**The guest's phone.** Asked 2026-12-22: a guest has the same page on their
own phone (`/c/<asId>`) while the patient's rules let them ask MAIA
anything (the rule an invitation adds when *may ask anything* is ticked,
and nothing that asks first or refuses). It is the same private AI,
answering as it answers their whole-record questions: told who asks, with
real names only when their rule says so. It is told only what the guest's
phone shows of that conversation: their requests, what the patient sent
them, and what was said by voices someone named; never what the patient
asked their twin privately, or a Just me page. Unlike the patient's, each
answer is kept:
- **In their record, once shown.** Their PDF record of the patient (§6.7)
  is a record of what they actually saw, so a set goes into it only once
  their phone has shown it on screen: on the questions page, with the page
  in sight. One that came while they were back on the conversation goes in
  when they return to it; one that came after they tapped **Keep this
  screen**, or after they left, never does. Each is labelled *3 questions
  to ask, written by AI*, with when it was shown, where it falls in that
  conversation. A page it cites with real names opens for them once it is
  shown, as one cited in an answer does.
- **For the patient.** The patient's phone shows, in that conversation,
  *Dr. Lee Park asked MAIA for 3 questions to ask*, folded, for every ask;
  a tap shows what MAIA answered them, and whether their phone showed it.
- Nothing is added to the conversation on either phone. Deleting the
  conversation takes the kept answers with it, from the guest's record
  too.
- When the rule goes, or the patient pauses sharing, the page goes from
  their phone, and asking is refused.

`POST /gnap/clinician/patients/:asId/questions` with `{ thread }` (their own
session; one at a time, at most 60 an hour) answers `{ id, text, at }`;
their phone then says `POST …/questions/:id/shown` once it is on screen
(`shownAt`, the first time only). The conversations route gives back
`askAnything` and the answers shown (`questions`), and the patient's list
of requests gives every one, with `shownAt` (`guestQuestions`
(`askAnythingForm` in `server/gnap/grants.js`, `guestLines`,
`keepGuestQuestions` in `server/gnap/questions.js`, kept in
`questions_<userId>` in `maia_gnap`).

### 6.12 One setup, and the welcome page's accounts

Asked 2026-12-24. A new MAIA starts the same way on a phone and on a
computer, in any browser, with one file at most; the folder comes later.

**The welcome page.** Under the heading, now *MAIA and Trustee Host Group*
(the host's group, or just *MAIA*), comes every account button, link and
badge (`src/components/WelcomeAccounts.vue`), then the page's text, the tour
video, the maps and the footer. Notices about a group invitation come just
above it. The full edition's welcome page is as before.
- One button. **Get Started** when the browser knows no MAIA (no setup
  cookie, no MAIA signed in here); **Continue setting up** *robin42* when
  its setup cookie names a MAIA that has no passkey yet (it opens `/start`
  at *Set your passkey*: the signed cookie reopens the MAIA,
  `POST /api/temporary/start`); otherwise **Sign in to** *robin42*, the MAIA
  that signed in here last, with a small *Delete account* under it.
- This device's other MAIAs as badges, each with **Sign in** and **Delete
  account**: the MAIAs that signed in here (up to five, most recent first,
  `maia_recent_user_ids`), and those in folders on this computer.
- Two links: **Sign in with your MAIA ID** (the passkey view at the MAIA ID
  field) and **Start a new MAIA account** (`/start`); with Get Started,
  **Sign in with a passkey** (any passkey for this site) instead of the
  second.
- A MAIA that signed in here signs in and is deleted with its passkey on
  this page, the passkey sheet opening inside the tap (its options fetched
  ahead, as Safari needs). One in a folder on this computer goes through the
  folder flows as before (Continue, Restore, and the delete that also cleans
  the folder). Which button comes first is `welcomeAccounts` in
  `src/utils/phoneSetup.ts`.

**The cookie, in case the patient goes away.** Before the passkey, the
setup's signed cookie (`maia_temp_user`, seven days) keeps the MAIA, so
Continue setting up finds it. From the passkey on, the server sets
`maia_last_user` (signed, a year, Personal AS only, never the admin) at
every passkey made or used: a hint, not a credential, that names the MAIA
the welcome page offers to sign in to; `GET /api/welcome-status` reports it
as `lastUserId` while the account exists, and deleting the account clears
it. A cookie the server sets outlasts Safari's seven-day limit on what a
page stores itself (`maia_last_user_id` in localStorage, kept too). A
session still open (24 hours) goes straight back to the setup screen it
was on.

**Welcome to MAIA.** When a new MAIA saves its first passkey (not a
replaced one), the server emails its verified address once
(`server/welcome-email.js`, `welcomeEmailSentAt`): its MAIA ID; that its
passkey signs it in on any phone or computer that shares the passkey (for
example through iCloud Keychain or Google Password Manager); the link
`/?signin=<MAIA ID>`, which opens the welcome page with **Sign in to** that
MAIA; and the folder suggestion. Nothing from the records. Without an email
service (a local run) it is logged, not sent, and stays to be sent.

**The steps, on any device.** Email, code and passkey (S1, S2) as in phase
A. Then S4, one file: one screen, one PDF (Apple Health's, another app's or
a portal's, or a short one the patient makes with their name, age and
current medications), with the 35-second video of saving the Apple Health
records (`public/apple-health-export.mp4`; its button shows only where the
host serves the file) and the Health app's steps. A PDF
that isn't Apple Health's builds no Lists, and the summary is drafted from
its text. Then S6 and S7 as before, then S8: the folder suggestion, with
**Got it** suggested and **Let's do it now**.
- On a computer, after a sign-in, `PatientPhone` with `setupOnly` asks
  `GET /api/phone-setup/records?peek=1` (which only reads: it never starts
  the chain) and shows these screens until the summary is verified, unless
  the records came from a folder (`fromSetup` false: a MAIA set up with a
  folder before, which finishes in the full MAIA as before;
  `needsSetupScreens` in `src/utils/phoneRecords.ts`).
- **Got it** opens the chat: on a phone the patient's phone screen (*My
  MAIA* first), on a computer the full MAIA, with no setup checklist over it.
  At the next sign-in it opens if a step is missing, and, in Chrome or a
  related browser on a computer, while no folder is chosen: that is where
  the welcome email sent them for it (Workbook → Setup has it too).
- **Let's do it now** in Chrome or a related browser on a computer opens the
  full MAIA and the folder picker at once (still inside the tap), with the
  setup checklist showing its progress. Anywhere else a card says the MAIA
  Patient Folder works only in Chrome and related browsers on a computer,
  and to open the welcome email's link there.

The welcome page's folder-first form ("Or set up with a folder on this
computer", `/?setup=folder`) is gone, with its ☰ entry, and so is S8's
*Invite a doctor* (the + sheet has it).

## 7. Plan

| Phase | What | Depends on |
|---|---|---|
| A ✓ | **Get Started** on the landing page, S1, S2, the patient's passkey with PRF, folder key at sign-up, ☰, remembered MAIA ID, *Use my email instead* | — |
| B ✓ | S4–S7: upload, the server-chained pipeline, the progress screen, one-tap **Verify** | A |
| B2 ✓ | S11, *Me and my MAIA* (§6.9): the patient's own conversation with their twin, the first page of the encounter screen | B |
| C ✓ | S8–S10 and D1–D2: the QR code, **Let them in**, discovery at the request address | A |
| C2 ✓ | Visitors in person and remote (§6.10), built as one PR: the patient's side (the + sheet, *Your guests*, *Someone here now*, a guest's arrival on both phones, *Ask for their email* on the form, **Add to Photos and Wallet**) and the visitor's (the request address page, V1–V5, email before sending, the JSON answer for agents) | C |
| D | Set aside (v0.11). The doctor's record (§6.7): D3–D4, the record key, sealing, signing, the email, *Open a record file* | C |
| E | Set aside (v0.11): Wallet makes the pass from S9's saved image (§6.3). S3 and the new-account email: `.pkpass` signing, Add to Wallet | the Apple Developer membership |
| F | C1: the computer, copy into an empty folder, folder key from PRF or by QR | A, B |
| G | *Something's wrong* revises the draft | B |

**Phase A as built** (`src/components/setup/PhoneWelcome.vue`,
`src/utils/phoneSetup.ts`, `POST /api/phone-setup/email`): in the Personal AS
edition the landing page, on computers and phones, has **Get Started** under
its title, which opens S1 at `/start` (back returns to the landing page). On a
computer the folder-first form is folded under "Or set up with a folder on
this computer" (its button now reads SET UP WITH A FOLDER). A computer that
already knows a MAIA shows its card below Get Started, with *Sign in to
another MAIA* (the passkey sheet) for one set up elsewhere, as on a phone.
On a phone, "Open your MAIA" (sign-in with a passkey) stays below; on a
phone that signed in before, its button also reads "Sign in as <MAIA ID>"
and names that passkey. After the passkey, a new MAIA opens S4 (phase B).

**The tap never waits** (v0.9). Safari opens the passkey sheet only straight
from a tap, so the sign-in buttons (`PasskeyAuth.vue`, `PhoneWelcome.vue`)
hold their options before anyone taps. A named MAIA's options stay good
however old (the server keeps that challenge until a sign-in uses it, or a
newer one replaces it); options for any passkey last five minutes on the
server, so they are fetched again in the background, every minute the page
is shown and when the phone comes back to it, once three minutes old. Before
v0.9 a page left open more than four minutes fetched inside the tap, and
the first tap could fail.

**Phase B as built** (`src/components/setup/PhoneRecords.vue`,
`src/utils/phoneRecords.ts`, `server/phone-records.js`,
`server/routes/phone-records.js`): on a phone, a MAIA without a Patient
Summary opens S4–S7 in place of the full MAIA (`PatientPhone.vue`), and with
one, the patient's side of the encounter, as before. S5 uploads one PDF to
`/api/files/upload`, with the progress on its button, then
`POST /api/phone-setup/records` adds it to the account and starts the
server's chain: the Lists build, indexing when the edition has it on, and the
Patient Summary draft once the private AI is ready (it waits up to 20 minutes
for it). The chain runs on the server, so the phone can be locked; the next
visit, or the next `GET /api/phone-setup/records`, picks it up where it
stopped. While it uploads, the phone checks the file's first page for Apple's
export sentence and says so with the file, as the computer's setup does; the
Lists build also checks the text as extracted, before it removes the page
footers that carry that sentence. S6 asks that route every 3 seconds (not the live events), and a
failed stage shows **Try again** (`…/records/retry`). S7 opens at the draft's
own **Current Medications**, highlighted; **Verify** is the existing verified
save (`POST /api/patient-summary`), which also takes the medications from the
summary, verifies them and makes the privacy-filtered copy, so no new call
was needed. A MAIA whose records came from a phone no longer needs a folder
to close the full MAIA's setup list: the folder row says *(optional)*, and
the summary PDFs wait for a computer (the folder catch-up note).

A, B, C and D make the whole demo on two phones, with the QR code on screen;
E can be built alongside once the certificate exists. Each phase is its own
PR, with tests under both editions for anything on the server, and a run on
real iPhones in Safari and Chrome before merging.

## 8. Decisions

Decided 2026-12-14:

- **D1 "Choose wallet" (step 4)** is the iOS sheet asking where to save the
  passkey (Apple Passwords, Chrome, another manager). The Apple Wallet card
  is S3.
- **D2 Let them in only after a verified email.** The patient sees the
  address, and the doctor's record needs it. Since v0.12, not for a visitor
  who says they're with the patient (D11).
- **D3 The Apple Developer membership is the maintainer's, as an
  individual.** It can make the Pass Type ID and sign the card; what the card
  shows is its own `organizationName` (for example "MAIA"), not the account's
  name. The signing certificate and its key become secrets on the test app,
  held by that account, which renews the certificate when it expires. If an
  organization (HIE of One) should publish the card later: Apple converts an
  individual membership to an organization one on request (it needs a D-U-N-S
  number and can't be undone), or a Pass Type ID under the organization's own
  membership issues new cards and patients add the card again. The card's name
  and colors are still to choose.
- **D4 An email opens the MAIA it used last** on a host. (v0.27) It was one
  MAIA per email; now Welcome back names the address's other MAIAs and offers
  a new one (§6.1).
- **D5 The current welcome page stays the landing page,** on computers and
  phones, with a prominent **Get Started** that opens S1. Built in phase A.
- **D6 The patient's later deletions leave the doctor's record as it was.**
  The doctor's record documents what they saw.
- **D7 The host keeps the doctor's sealed copy for 30 days.** The doctor's PDF
  is the lasting copy.

Decided 2026-12-15 (*Me and my MAIA*, §6.9):

- **D8 One conversation, with topics.** *My MAIA* is one page; **+** starts a
  new topic in it, so the doctors' conversations stay one swipe away.
- **D9 Private only, for now.** An answer here can't be sent to a doctor; the
  patient asks again in that doctor's conversation, where **Share** exists.
- **D10 Kept until the patient deletes it,** the latest 200 exchanges; the full
  MAIA's chat stays separate for now.

Decided 2026-12-15 (visitors, §6.10):

- **D11 The MAIA card asks for an email unless the visitor is with the
  patient.** A visitor who says they're with the patient gives no email,
  and the patient's *Let them in* tap is the in-person check. The patient's
  rules can ask for an email in person too. Anyone else verifies one (Hide
  My Email works).
- **D12 An invitation link asks for no email by default.** The patient can
  tick *Ask for their email* when making it.
- **D13 The in-person QR asks only for a name.** The conversation opens at
  once on that phone; a passkey is offered once they've asked or written
  something (v0.13; designed as "after the first answer"), to come back
  later or from another device.

Decided 2026-12-15 (after trying 2.1.9):

- **D14 Verify turns sharing on** for a MAIA set up on a phone (§6.5), so
  the patient's rules, and a guest's "may ask anything", apply at once.

## 9. Open issues

1. The exact Health app path to Export PDF on the iOS versions we support.
2. PRF through Google Password Manager on iOS, and over the cross-device QR,
   for patients and doctors.
3. Apple Health PDFs over 50 MB.
4. How long indexing and the draft take for a large export, and whether S6
   should offer an email when it's done.
5. Until a folder is chosen the server copy is the working copy; deleting
   the account deletes it. The new-account email says so.
6. Signing up costs a private AI; the limits in §6.1 need numbers.
7. The format of the visit record: a PDF for people, and a structured copy
   (FHIR or C-CDA) an EHR could import.
8. Where each MAIA's signing key is published, and how a doctor checks a
   record's signature years later.
9. A computer that chooses a folder for a MAIA made on a phone takes the
   phone's folder key from the passkey copy when its sign-in gave the PRF
   secret. When it didn't (a passkey used over the cross-device QR, say),
   it still makes a new key and replaces the phone's, as for any lost key
   today. Phase F should ask for the passkey, or a QR from the phone, first.

10. The chain runs in the server's process: a deploy or restart stops it, and
    it resumes at the next progress read (the phone's, every 3 seconds while
    S6 is open, or the next time a phone opens it). A MAIA left alone in
    between waits.
11. ~~S7's page citations are plain text on the phone.~~ Since v0.6 they
    show as "(p. 12)" and open the page in the PDF viewer, as on the
    encounter screen. A citation of another file stays as written.
12. Only one file from the phone. More records, or a second export, are
    added in the full MAIA for now.
13. S7 shows the draft's Current Medications, not the Lists', which a
    folder MAIA's meds step uses. In this edition the draft is written from
    the records' full text, so the two should agree; a patient who sees a
    wrong one uses *Something's wrong* (phase G).
14. A doctor let in has no passkey (phase D, which would give them one, is
    set aside): only the browser they asked from opens their conversation,
    and they can't add a device.
    Clearing that browser loses the way back; the patient withdraws and
    lets them in again. Each *Let them in* makes a new clinician, even for
    an email already known.
15. The `Link` relation is RFC 9635's address used as an extension relation
    type; no registered relation names a GNAP grant endpoint yet.
16. A doctor's first request, if made from the request page's menu (the
    Patient Summary, or medications and allergies), is a version 1 request,
    answered from the privacy-filtered copy with made-up names, even after
    *Let them in*. What they type is drafted into a version 2 request, which
    is answered with real names. S10 says "real names" without this
    exception.
17. Not yet checked on an iPhone: that the pass Wallet makes from the saved
    image shows the same QR code (a scan of it opens the request page), and
    what an iPhone without Apple Intelligence offers. Its manual route
    scans the code with the camera, so the code must be on another screen.
    (v0.12: Wallet made a pass from it; what it shows is in §6.3.)
18. The in-person QR could be photographed and used by someone else within
    its 10 minutes. It works once, and the patient's phone says who joined;
    the patient withdraws them if it's wrong.
19. "With the patient" is the visitor's own word. Only the patient's tap
    checks it, so a remote visitor who claims it just waits. Requests with
    no email are limited per request address, as today.
20. Wallet's *Membership* template: its title, labels and icon are Wallet's.
    Since v0.13 the saved image has "MAIA" and "Scan to ask my MAIA" over
    the code; whether Wallet uses them is untried on an iPhone.
21. A guest without a passkey (let in, or in person before saving one) can
    come back only from the browser they used (as issue 14). Someone with
    several such browsers becomes several guests.
22. (Settled in v0.20) *Your guests* with many entries: a badge for the
    current guest and **History** for the rest, each with a trash (§6.10).
    Open: two guests with the same name show as one.
23. The visitor's check (`…/visitor`) says whether a remembered MAIA ID is
    this patient's. Someone who already knows the ID learns only that it is
    the one on this card, which the card itself shows.
24. A + sheet that grows: on a small phone it scrolls. Not yet seen with
    many guests on a real iPhone.

## Change log
- v0.27 (2026-12-24): Welcome back names an email's other MAIAs and offers
  **Make a new MAIA** and **Change email** (§6.1, D4 revised); Activate
  listening asked until the patient answers, Not now kept on the visit
  (§6.10); the folder card's title spaced as a title.
- v0.26 (2026-12-24): one setup on phones and computers, in any browser:
  email, code and passkey, the *Welcome to MAIA* email, one file with a
  35-second Apple Health video, the summary, then a MAIA Patient Folder
  suggested for later (Got it, or Let's do it now in Chrome on a computer);
  the welcome page's account buttons, badges and links at its top under
  *MAIA and <group> Host Group*; a year-long cookie names the MAIA that last
  signed in (§6.12).
- v0.25 (2026-12-22): three questions to ask, past the last conversation
  on the patient's phone, and on a guest's while a rule lets them ask MAIA
  anything, in their record once their phone has shown it, and shown to the
  patient (§6.11).
- v0.24 (2026-12-22): signing out offers a guest with no passkey to save
  one, and their record as a PDF; the patient's phone says when a guest
  won't see what they write, which is then only added to the conversation;
  *Just me*, a visit with no guest, first under *Invite*; someone else who
  spoke may be given a name (§6.10).
- v0.23 (2026-12-20): when the patient stops a doctor, ends the visit or
  deletes the conversation, the doctor's phone stays on it with **Ask to
  Restart** and **Close Conversation**, and the patient's **Let them in**
  puts the same invitation back; *Your guests* keeps a stopped guest under
  History until its trash; the patient's phone always follows to the
  bottom; *My MAIA* suggests "Show me the patient summary" (§6.9, §6.10).
- v0.22 (2026-12-20): both phones follow the conversation to its latest
  words, and **Sign out** is in sight on the doctor's phone (§6.10).
- v0.21 (2026-12-19): an in-person visit is kept on the patient's MAIA and
  every screen is drawn from it: phones go back to it by themselves,
  listening goes on after an interruption, `/c` opens to it, and *Your
  guests* has **End visit** (§6.10).
- v0.20 (2026-12-19): *Your guests* is a badge for the current guest, with
  **History** for the earlier ones; each says when they were last seen, how
  they joined and whether they have a passkey, and can be removed, which
  ends their access (§6.10).
- v0.19 (2026-12-18): a guest signing out on their phone shows on the
  patient's phones (the Workbook's physician phone waits again; *Your
  guests* says *signed out*), and the patient can delete a conversation
  with the trash at the top of their phone (§6.10).
- v0.18 (2026-12-18): the Workbook's physician phone, showing a guest, no
  longer sends for them (its Ask MAIA under their words sent as the
  stand-in, which renamed their conversation and took it off that phone),
  and shows only their own requests (§6.10).
- v0.17 (2026-12-17): the Workbook's Mobile Preview as a demonstration: the
  patient's phone named as in the Patient Summary, the physician's phone
  blank and grayed until a physician joins, then theirs as their phone shows
  it; **Demo as Dr. Preview** for the stand-in. The invitation page asks
  whether to sign out a patient signed in on that browser (§6.10).
- v0.16 (2026-12-16): S6 with a running clock, the private AI and the
  Patient Summary as rows of their own with the step each is on, and its
  time; "Ready in m:ss" on S7. The chain asks DigitalOcean whether the
  private AI runs, so a phone alone no longer waits for a computer; S6's
  progress reads time out and recover (§6.5). The Workbook's Mobile Preview
  shows no physician until someone joins, a real guest's side as their phone
  shows it, and offers Activate listening (§6.10).
- v0.15 (2026-12-15): D14, sharing on at Verify (§6.5); the in-person QR,
  the link and the card over a blank screen, and **Activate listening**
  when a guest comes in person (§6.10). In an encounter (spec v0.22): only
  the patient's phone listens; both phones name each new voice, and its
  words wait until then; MAIA spelled as MAIA; four spoken commands,
  confirmed on the speaker's phone.
- v0.14 (2026-12-15): the doctor's record, part built (§6.7): **+** on the
  doctor's phone saves a PDF of their conversations with the patient and
  the pages cited to them, to Files on an iPhone.
- v0.13 (2026-12-15): phase C2 built (§6.10, as built): the routes, the
  request address telling its page who opened it, the email first, a
  with-patient visitor let in with no email, the in-person guest with a
  passkey later (offered once they've asked or written, D13 amended), the
  + sheet as a menu of its own, the guest's arrival page giving way to their
  first message, "MAIA" over the saved image's code; open issues 20
  amended, 23–24.
- v0.12 (2026-12-15): phase C2 designed (§6.10): three ways in (the
  in-person QR, the invitation link, the MAIA card), the patient's + sheet,
  a guest's arrival on both phones, the request address working out who is
  there, the visitor's screens V1–V5 with the email first, JSON for agents;
  what Wallet made of the saved image (§6.3); decisions D11–D13, D2
  amended; open issues 18–22.
- v0.11 (2026-12-15): phases D and E set aside (§6.3, §6.7, §7): Wallet
  makes the pass itself from S9's new **Save image**, which saves the code
  with the patient's name and MAIA ID under it, as S9 shows it; open
  issue 17.
- v0.10 (2026-12-15): phase C built (§6.6 *As built*): S8 after Verify,
  the QR code card (S9), **Let them in** (S10), the doctor's device opening
  their conversation, discovery and a `Link` header at `/r/<asId>`; open
  issues 14–16.
- v0.9 (2026-12-15): *Full MAIA and back* (§4): a Phone screen button in the
  full app's Workbook, and a sign-in opens the phone screen; *The tap never
  waits* (§7): the sign-in buttons keep their passkey options ready.
- v0.8 (2026-12-15): phase B2 built (§6.9 *As built*): one question at a
  time, saved as waiting first; a 3-minute limit; the routes are under
  `/api/user-groups/my-maia`.
- v0.7 (2026-12-15): *Me and my MAIA* (§6.9, S11, phase B2): the patient's
  own conversation with their twin on the phone, under their own policy,
  with no request; decisions D8–D10.
- v0.6 (2026-12-15), after the first run on an iPhone: the Lists build
  recognizes an Apple Health export before its footer cleanup, and the phone
  marks the file at upload (S6 said "Not an Apple Health export" before the
  Lists appeared); S7's citations open the page (issue 11); a computer that
  knows a MAIA keeps Get Started and offers *Sign in to another MAIA*.
- v0.5 (2026-12-15): phase B built (§7): S4–S7, the server-run chain, the
  folder optional for a MAIA whose records came from a phone; open issues
  10–13.
- v0.4 (2026-12-14): decisions D1–D7 (§8); the landing page stays, with
  **Get Started** opening S1 (D5).
- v0.3 (2026-12-14): phase A built; §6.1 says what a verified email opens and
  how *Sign in* works without one; open issue 9.
- v0.2 (2026-12-14): the QR code is the request address, for browsers and
  agents; a doctor is let in from their first request; the doctor's record
  of the visit, sealed to their passkey (§6.7); what the folder key does
  (§6.2).
- v0.1 (2026-12-14): first proposal.
