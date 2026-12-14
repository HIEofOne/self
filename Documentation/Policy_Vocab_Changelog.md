# Policy Vocabulary Changelog

Every change to the policy vocabulary (the axes and values of
`POLICY_MATRIX`, the signature ladder, the scope lattice) gets an entry
here **before** `POLICY_VOCAB_VERSION` is bumped (the constant lives in
`server/routes/policies.js` and `src/utils/policyCards.ts`, parity-tested).

Each entry classifies its changes:

- **compatible** — pure addition at the edge of an axis; no stored card's
  extension changes.
- **narrowing** — stored cards can only match *fewer* requests than
  before; safe direction, migrate silently.
- **consent-affecting** — a stored card could match requests its author
  never decided about (level removal/reorder, lattice edits, purpose
  splits). Requires a stated per-card migration rule; when equivalence
  can't be proven mechanically, the card is queued for the patient's
  review and **fails closed to ask** until reviewed. A card must never
  silently change meaning (invariant I-6/I-23, design doc §15.6).

---

## v7 — 2026-12-13 (app v2.0.25)

A rule that lets one requester ask anything also lets them read
([Blinded_Notary_Spec.md](Blinded_Notary_Spec.md) §3.2.4).

- **Changed** what an ask-anything card covers (action `ask`, scope
  `everything`, party `requester`): stamped edition 7 or later, it also
  matches a read of any category (`anythingReads` in
  `server/routes/policies.js` and `src/utils/policyCards.ts`). A model
  answering from the whole record can quote any of it, so a read discloses
  nothing more, and it returns the records themselves rather than a model's
  rewriting.
  *Consent-affecting, migrated by edition:* a card stamped 5 or 6 keeps its
  stamp when it round-trips (`normalizeCard` preserves a valid incoming
  stamp) and keeps covering questions only, so no stored card changes
  meaning. A card saved new, or from the offer of Section 4.3 option 8, is
  stamped 7.
- `policySentence` / `sentenceFor` say so for an edition-7 card: "Dr. Lee
  (whom I invited) may read my records and ask MAIA anything about them for
  any purpose, with real names." An older card keeps its v5 words.
- The offer ("Let Dr. Lee see my records and ask MAIA anything") is made on
  a read as well as on a question, from a requester who signed with a key,
  and only beside a rule that would share something now.

---

## v6 — 2026-12-12 (app v2.0.18)

The person the patient invited
([Blinded_Notary_Spec.md](Blinded_Notary_Spec.md) §3.2.1, Steps 1–3).

- **Added** to the party type `requester` a second way to name them: the
  person the patient invited (`invitee`, the 22-character base64url subject
  identifier the patient's MAIA records when they redeem the invitation),
  in place of a key. A `requester` card names exactly one of `thumbprint`
  or `invitee`; `normalizeCard` refuses one with both or neither.
  *Compatible.* No stored card has `invitee`, and a `thumbprint` card
  matches exactly as in v5.
- A request's policy input carries `party.invitee` when it comes from a
  device bound to a standing invitation (server/routes/invitations.js),
  as well as the signing key's `party.thumbprint`. An `invitee` card
  matches only a request carrying that same subject, from any of their
  devices; every other party type ignores it.
- Such a request's `signature` is `verified-by-me` (the top of the
  existing ladder). *Compatible:* the value already existed for a group
  member the patient vouched for, through a group (routes/groups.js); v6
  adds the direct request endpoint's way to reach it, an invitation the
  person redeemed with a passkey. A card requiring it still means "someone
  I vouched for"; it now also matches someone the patient invited.
- `normalizeCard` stamps an `invitee` card edition 6 (a `thumbprint` card
  stays edition 5).
- `policySentence` / `sentenceFor`: an `invitee` card says "(whom I
  invited)" in place of the identity check: "Dr. Lee Park (whom I invited)
  may ask MAIA anything about my record for any purpose, with real names."
- Redemption adds that card when the patient ticked it on the invitation
  (unfiltered, `verified-by-me`, `confirmedAt` = when the patient made the
  invitation). Withdrawing the invitation removes it.

---

## v5 — 2026-12-12 (app v2.0.17)

One requester, and a rule that lets them ask MAIA anything
([Blinded_Notary_Spec.md](Blinded_Notary_Spec.md) §3.2.1).

- **Added** the party type `requester`: one requester, known by the key
  their GNAP client signs with (`thumbprint`, the RFC 7638 SHA-256 JWK
  thumbprint, base64url), with the name they gave (`alias`, a label only).
  *Compatible.* No stored card has it. A request's policy input carries
  the thumbprint of the key that signed it (`party.thumbprint`); a
  `requester` card matches only a request signed with that key, and every
  other party type ignores the thumbprint. `normalizeCard` refuses a
  `requester` card without a well-formed thumbprint.
- **Added** the card "ask MAIA anything": action `ask` with scope
  `everything`, allowed only with party `requester`
  (`isAskAnything`). It covers a question about any datatype, every
  category included, and the question is answered from the whole record
  by the patient's own private AI, not only from the datatypes the
  request names. *Compatible:* `normalizeCard` refused an `ask` card for
  `everything` with any other party, and no stored card is a `requester`
  card, so no stored card changes meaning. This is the one card whose
  answer is not bounded by what a read of the same scope would release
  (the v4 equivalence): it says so in its sentence, and only the patient's
  click adds it.
- `normalizeCard` stamps a `requester` card edition 5.
- `policySentence` / `sentenceFor`: a `requester` card names the alias and
  says "(from the device they asked from)" in place of the identity check:
  "Dr. Lee (from the device they asked from) may ask MAIA anything about my
  record for any purpose, with names replaced."
- Requests: `urn:maia:access:record:v2` is unchanged. The direct request
  endpoint puts the signing key's thumbprint in the policy input of every
  grant it receives from app v2.0.17; earlier grants have none, so no
  `requester` card matches them.

---

## v4 — 2026-12-11 (app v2.0.12)

The request vocabulary of [Blinded_Notary_Spec.md](Blinded_Notary_Spec.md)
§3.2.1 (`server/request-vocabulary.js`): eight record categories
(`allergies`, `clinical-notes`, `clinical-vitals`, `conditions`,
`immunizations`, `lab-results`, `medication-records`, `procedures`) and the
two verified documents (`patient-summary`, `meds-allergies`) as datatypes a
request can name, several at once.

- **Added** the scope value `categories` with the card element
  `categories` (a list of those datatypes). *Compatible.* No stored card
  has it. A request made of one `SCOPES` value (`POLICY_SCOPES`,
  `READ_SCOPES`) never names it, so the older request paths are unchanged.
- **Added** the action value `ask`: answer one question from the record.
  A card about reading (no action, or `read`) also covers an `ask` for the
  same scope; a card about `ask` never covers a read. *Consent-affecting,
  with a mechanical equivalence:* a stored read card can now match an
  `ask` request, but the answer is drawn only from what a read of the same
  scope, by the same card, would have released, in the same filtered form.
  The implementation must keep that true: an answer is never given more
  context than the read it stands in for.
- **Lattice, cards that share (`allow`).** A card covers a category
  datatype only when it names it: a `categories` card, or an `ah-category`
  card whose `ahCategory` is that category's name (`Lab Results` ↔
  `lab-results`; with no `ahCategory`, all eight). *Compatible:* an
  `ah-category` card already matched an `ah-category` request for the same
  category, which is the same data under another spelling. `everything`,
  `not-sensitive` and `patient-summary` do **not** cover a category when
  they share: before v4 they released the Patient Summary, and no stored
  card may start releasing category records the patient never saw named.
- **Lattice, cards that refuse or ask first (`deny`, `ask`).**
  `everything` and `not-sensitive` also cover every category.
  *Narrowing* in effect: a stored card can only stop or hold more
  requests than before, never share more.
- A `categories` card that lists `patient-summary` covers `meds-allergies`
  too, as the scope `patient-summary` always has.
- `normalizeCard` refuses a `categories` card whose list is empty, repeats
  a value or names an unknown one, and an `ask` card for
  `notification-only`. It stamps a `categories` or `ask` card edition 4 at
  least; every other card keeps the edition it was stamped with.
- `policySentence` / `sentenceFor`: "…may receive my Conditions and Lab
  Results for clinical use, privacy-filtered." and "…may get answers from
  my Lab Results for clinical use, unfiltered."
- GNAP access type: `urn:maia:access:record:v1` carries editions 1–3 and
  is unchanged. `urn:maia:access:record:v2` carries edition 4's datatypes.
  It is defined and parsed (`parseAccessV2`). The direct request endpoint
  accepts it since app v2.0.13, when the resource server began serving
  each category and answering questions; that changed no card's meaning,
  so the edition stays 4. The equivalence above is kept in
  `server/gnap/answers.js`: the model that writes an answer is given only
  what a read by the same grant would return, in the same form.
- From app v2.0.14 MAIA's own screens no longer write an `ask` card: a
  rule made from a question is a card about reading, which covers the
  question too. `ask` remains a valid action, and stored `ask` cards keep
  their meaning. No vocabulary change.

## v3 — 2026-09-26 (app v1.6.35)

- **Added** the card element `action`, with values `read` and `add`, and the
  scope value `document`, which pairs only with `add` (and `add` only with
  `document`). *Compatible.* A card without `action` means `read`, exactly
  as before, and matching requires the card's action to equal the
  request's, so no stored card changes its extension and none of them can
  accept an add (I-32). Read requests carry no action and are matched as
  before; `document` is a new, exact-match point in the scope lattice that
  no read scope covers.
- `normalizeCard` refuses an add card that asks for no identity check:
  adding always needs at least `verified-email` (D15). It stamps an add
  card edition 3 at least; every other card keeps the edition it was
  stamped with.
- `policySentence` / `sentenceFor`: "Anyone with verified-email identity or
  stronger may add documents to my MAIA for clinical use."
- The older request paths (the full edition's form and relay) accept only
  the read scopes (`READ_SCOPES`), so they behave exactly as before.

## v2 — 2026-08-09 (app v1.5.173)

- **Removed** signature level `npi` from the authorable vocabulary
  (matrix cell, option lists, advisor prompts). *Consent-affecting
  removal.* Migration rule: legacy stored cards requiring `npi` keep
  their rank (above `verified-email`/`group-member`, equal to
  `doximity`, below `verified-by-me`) and remain accepted by
  `normalizeCard`, so they stay strictly unsatisfiable and editable.
  Rationale: dropping a level from the rank maps would make
  `SIGNATURE_RANK[e.signature]` undefined and the card would match
  **every** request — a removal must never weaken the card it strands.
  `normalizeCard` stamps any card still using `npi` as edition 1.

## v1 — baseline (through app v1.5.172)

The original vocabulary as shipped with the policy matrix (PR #276–#295):
scopes `notification-only | meds-allergies | patient-summary |
not-sensitive | everything | ah-category` with the downward-subsumption
lattice; purposes `any | peer-support | clinical | research |
public-health | marketing`; signatures `unverified < verified-email <
group-member < npi = doximity < verified-by-me`; payments `none |
spam-deposit | notification-deposit | ai-prepay | sharing-payment`;
actions `deny-silent | deny-respond | ask | respond`. Cards without a
`vocabVersion` stamp are edition-1 cards by definition.
