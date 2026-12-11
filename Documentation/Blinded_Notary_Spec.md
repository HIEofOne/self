# Patient-Controlled Capability Authorization with a Blinded Notary

**Baseline technical specification, version 0.4**

Protocols: GNAP (RFC 9635) · UCAN 1.0 · SD-JWT VC (RFC 9901) · WebAuthn / Passkeys · MCP

*Added to this repository on 2026-12-11, converted from the v0.4 draft with no change to its content. It describes a target architecture. MAIA implements the GNAP parts today ([group_requests.md](group_requests.md) §10) but not yet the Notary, UCAN or SD-JWT VC parts.*

> **Companion Reading, Governance Alignment & Version 0.4 Changes**
>
> **Companion Substack Essay:** One Passkey for 2,000 Patients — <https://trustee.substack.com/p/one-passkey-for-2000-patients>
>
> **Foundational Perspective:** A Fork in the Road for Agentic AI — <https://trustee.substack.com/p/a-fork-in-the-road-for-agentic-ai>
>
> **Governance Framework:** Aligned as a candidate healthcare protocol for self-regulating Notary accreditation and dispute resolution modeled on the Digital Fiduciary Initiative (<https://digitalfiduciary.org>).
>
> **New in v0.4:** Adds DoS mitigation and processing-cost protection for non-commercial, self-hosted Patient Agents via a Notary-escrowed Processing Deposit (Section 4.2, Step 4–6 updates, Listing 4, and Section 8).

## 1. Purpose & Design Principles

This specification defines a minimal-trust authorization architecture that enables a Patient (Resource Owner) to grant scoped, verifiable capabilities to an Accountable Requesting Party (User) and their autonomous agent, fulfilled on a best-effort basis by a Resource Server (including FHIR APIs or Model Context Protocol servers). It is designed to preserve human agency in agentic workflows without imposing unworkable authentication overhead on clinicians.

- **One Passkey per Clinician:** A Notary acts as a Passkey Identity Provider (IdP) so a physician with 2,000 patients manages a single synced Passkey rather than 2,000 separate Relying Party credentials across individual Patient Agents.

- **Autonomous Execution:** Everything after initial Passkey authentication—including authorization requests, blinded logging, offline sub-delegation, and Resource Server invocations—can execute autonomously via the User's Agent.

- **Lightweight, Non-Commercial Patient's Agent:** The Patient's Agent is conceived as potentially non-commercial, compiled from open source, self-hosted, and unregulated. It verifies credentials and log receipts statelessly without operating a WebAuthn Relying Party, storing full identity directories, or maintaining commercial billing infrastructure.

- **Economic DoS Protection:** Because commercial Notaries and Resource Servers can charge for their services while a personal Patient's Agent cannot easily absorb compute or spam floods, incoming requests carry a lightweight Processing Deposit escrowed at the Notary.

- **Zero-PII Notary Logging:** The Notary anchors accountability and deposit escrow using salted hash commitments and never learns patient identifiers, Resource Server endpoints, or clinical scopes.

- **Decoupled Trust & No Lock-In:** Identity verification (Notary), consent policy (Patient's Agent), and data hosting (Resource Server) are strictly decoupled via open protocols and DIDs.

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

## 4. Baseline 7-Step Protocol Flow

### Step 1: Opaque Patient-Specific Invitation

The Patient's Agent generates a high-entropy, opaque invitation URL (e.g., https://agent.patient.example/inv/9f8c...) and delivers it via email, SMS, or patient portal. Critical constraint: The GET handler MUST be strictly read-only, idempotent, and contain zero PII so email link scanners and preview bots cannot prematurely consume the invitation or break forwarding.

### Step 2: Opening Challenge (\[Continue with Notary Passkey\] / \[Not Yet\])

The invitation landing page displays the patient's accepted Notaries and offers two actions: \[Continue with Notary Passkey\] and \[Not Yet\]. Selecting \[Not Yet\] leaves the invitation unredeemed and surfaces a copy/share control so the recipient can forward the exact link to a colleague, care coordinator, or another device before use.

### Step 3: Notary Passkey Authentication & SD-JWT VC Issuance

Selecting \[Continue with Notary Passkey\] redirects the recipient to their chosen Notary:

- First-time user: Creates a single synced Passkey scoped to the Notary's RP ID and is explicitly informed that it will be used to sign their requests.

- Returning clinician: Authenticates with their existing Notary Passkey; no new per-patient passkey is created.

The Notary verifies the user's real identity (sub\_real) and issues a key-bound SD-JWT VC (typ: "dc+sd-jwt") whose cnf.jwk claim binds it to the User's Agent did:key. Identifying claims (full\_name, npi) and role claims (role, license\_state) are encoded as selectively disclosable salted SHA-256 digests in \_sd.

### Step 4: Patient-Specific Authorization Request Endpoint (QR + Link)

Once redeemed—or anytime the patient chooses to present it directly—the interface displays the patient's stable GNAP Grant Request Endpoint (e.g., https://agent.patient.example/gnap/p\_7a2b...) as both a clickable link and a QR code, alongside the patient's disclosure policy (trusted Notary DIDs, minimum required VC claims, and the required Processing Deposit policy described in Section 4.2). Security does not depend on URL secrecy; unauthenticated calls only initiate GNAP negotiation.

### Step 5: Blinded Request Logging, Processing Deposit & GNAP Submission

The User's Agent constructs the canonical GNAP grant request R (target patient endpoint, requested UCAN cmd/pol, agent did:key, and timestamp) and generates a 256-bit random salt s:

1. Blinded Commitment & Deposit Escrow: Computes C = SHA-256(JCS(R) || s) using RFC 8785 canonical JSON and submits (vc\_jti, C, deposit\_amount) signed by its cnf key to POST https://notary.example/log. The commercial Notary places a small refundable hold (the Processing Deposit) against the User's Notary account.

2. Log Inclusion & Deposit Receipt: The Notary appends (log\_id, sub\_real, vc\_jti, C, deposit\_escrow\_id, iat) to its append-only log—learning nothing about the patient, Resource Server, or clinical scope—and returns a signed receipt\_jwt attesting to both log inclusion and the escrowed deposit.

3. Selective Disclosure Presentation: The User's Agent assembles the SD-JWT VC revealing only the claims required by the patient's policy (withholding full\_name and npi when permitted) plus a Key Binding JWT (KB-JWT) signed by its cnf key containing sd\_hash, aud, nonce, and log\_id.

4. GNAP Submission: The User's Agent POSTs (R, s, receipt\_jwt, sd\_jwt\_presentation) to the Patient's Agent GNAP endpoint.

### Step 6: Stateless Verification, Deposit Settlement, UCAN Issuance & Copyable Bundle

To prevent CPU or LLM-compute exhaustion, the Patient's Agent executes checks in strict cheap-first order with no synchronous call to the Notary:

- First (DoS Gate): Verifies the Notary's signature and timestamp freshness on receipt\_jwt and confirms the escrowed deposit meets the Patient's Agent's policy (rejecting immediately with HTTP 402 Payment Required if missing or insufficient).

- Second: Recomputes C' = SHA-256(JCS(R) || s) and verifies C' == receipt\_jwt.commitment.

- Third: Verifies the Notary's signature on the SD-JWT VC, validates disclosed claim digests against \_sd, verifies the KB-JWT signature against cnf.jwk, and confirms receipt\_jwt.vc\_jti == sd\_jwt.jti.

- Fourth (Compute/Policy Evaluation): Evaluates the disclosed claims and requested scope against patient policy (including any local or remote LLM policy engine, or prompting the patient for real-time approval).

If the request is valid and non-abusive (whether approved or politely declined), the Patient's Agent returns a signed deposit\_release token so the User's Agent can reclaim its Notary escrow. If approved, the Patient's Agent mints a UCAN 1.0 Delegation embedding meta: { "log\_id": "...", "notary": "did:web:notary.example" }, retains only (R, s, receipt\_jwt, ucan\_cid) locally, and returns a self-contained Capability Bundle with a one-click Copy icon.

### Step 7: Autonomous Presentation to the Resource Server

No Passkey or Notary interaction occurs in this step. The User's Agent wraps the UCAN Delegation in a signed UCAN Invocation (specifying the concrete task, arguments, and replay-protection nonce) using its did:key and sends the UCAN Container to rs\_endpoint. The Resource Server verifies the UCAN signature chain offline against the bootstrapped Patient Agent DID (Section 3.1), checks expiration and any local revocation cache, and executes the capability on a best-effort basis.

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

## 5. Cryptographic Artifacts: SD-JWT VC & Blinded Log Receipt

To keep the Patient's Agent lightweight and avoid introducing a parallel zero-knowledge proof stack, the baseline specification uses IETF SD-JWT VC (application/dc+sd-jwt, RFC 9901) bound directly to the User's Agent Ed25519 did:key via the standard cnf claim. The same keypair signs the blinded log submission, the GNAP request, the KB-JWT, and subsequent UCAN Invocations.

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

## 7. Relationship to Existing Standards: UMA 2.0 & MCP

This specification builds directly on the party-to-party delegation principles of UMA 2.0 while resolving two major deployment bottlenecks—UMA's heavy RS-to-AS runtime coupling and MCP's current reliance on single-party OAuth 2.0.

| **Dimension** | **UMA 2.0 / HEART UMA** | **MCP OAuth 2.0 (Current)** | **This Specification (v0.4)** |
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
| **Forwarded Capability Mode (Bearer vs. Agent-Bound)** | Allowing the user to copy and forward the Step 6 bundle creates tension between convenience and security. Agent-Bound UCANs (aud: did:key:UserAgent) require offline sub-delegation; Accountable Bearer UCANs (aud: null) let any recipient invoke immediately, increasing clipboard-leakage risk. | Default to Agent-Bound when client.key is present; permit Accountable Bearer only with tight exp windows and narrow pol constraints, with the original Passkey-authenticated user remaining legally accountable via log\_id. |
| **Break-Glass Unmasking Governance** | Hash commitment verification proves technical possession of the request, but cryptography alone cannot judge whether an unmasking demand is legally justified. Furthermore, unlike a single-subject fiduciary, healthcare disputes involve two human principals (Patient and Clinician) with potentially competing interests. | Adopt a Self-Regulating Organization (SRO) governance model such as the Digital Fiduciary Initiative (https://digitalfiduciary.org), positioning this spec as a candidate Digital Fiduciary Protocol. Keep the Blinded Notary strictly framed as a neutral, cryptographically constrained witness—avoiding conflicting duties of loyalty—while binding Notaries as Signatories to enforceable operating agreements, formal dispute resolution, and mandatory audit/notification rules for /unmask. |
| **Notary Centralization & Lock-In** | A single dominant Notary could become a rent-seeking gatekeeper or single point of failure across the healthcare ecosystem. | Keep the Notary role strictly pluggable and federated via open DID resolution (did:web). Accrediting competing Notaries (state medical boards, specialty societies, health systems, or independent services) under an open SRO framework like the Digital Fiduciary Association (https://digitalfiduciary.org) ensures accountability without vendor lock-in. |
| **Device Loss & Agent Key Recovery** | Synced Passkeys recover the clinician's Notary login across devices, but losing a device holding the User's Agent did:key exposes or strands the active SD-JWT VC. | Provide a self-service Notary revocation trigger (authenticated via Passkey from another device) that flips the old VC's bit in the OAuth Status List and issues a replacement SD-JWT VC bound to a new device did:key. |
