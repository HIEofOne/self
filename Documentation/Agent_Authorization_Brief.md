# Patient-controlled authorization between agents

*A brief for the workgroup on agent-to-agent protocols. December 2026.
Full specification: [Blinded_Notary_Spec.md](Blinded_Notary_Spec.md).
First demonstration: [Phone_First_Setup.md](Phone_First_Setup.md).*

## What we are building

Alice is a patient. Her agent (MAIA, open source) holds her health records
and her rules for sharing them. Bob is her doctor. During a visit, Bob's
agent asks Alice's agent for records or answers; her rules decide, and she
is asked only when they don't cover the request. The same request can later
be answered by a laboratory, a registry or an EHR that holds Alice's data.

## Two goals that drive every choice

1. **Alice's policies never leave her agent.** A resource server sees only
   the one capability she granted. The notary sees only a salted hash of
   each request. Neither learns her rules or what she refused.
2. **Bob is Alice's equal.** His agent can be compiled from source and needs
   nobody's registration or approval, as hers can. He can delegate what he
   was granted to a colleague or another agent, narrowed, without going back
   to Alice.

## The four parties

- **Alice's agent** is her authorization server: it holds her rules and
  issues capabilities. It is personal, self-hosted and non-commercial.
- **Bob's agent** is the client. It holds a key it made itself.
- **A resource server** holds Alice's data and honors her capabilities. In
  the first demonstration it is Alice's agent itself.
- **The notary** is a commercial service where Bob keeps one passkey. It
  vouches for who Bob is, keeps a log it can't read, and holds deposits.

## Why these standards

| Standard | Its job here | Why this one |
|---|---|---|
| **GNAP** (RFC 9635) | Bob's agent asks; Alice's agent grants. | Built for a requester who is not the owner. A client is known by its key, with no registration. A grant can wait days for Alice. |
| **GNAP Resource Server Connections** (RFC 9767) | How a resource server on another domain relates to Alice's agent. | It allows a token the server checks by itself, so the server never calls Alice's agent when Bob asks and never holds her rules. |
| **HTTP Message Signatures** (RFC 9421) | Each request is signed by the agent's key. | A copied token or capability is useless without the key. |
| **UCAN 1.0** | The capability: a signed delegation from Alice's agent to Bob's agent. | Bob can narrow it and pass it on offline. The server verifies the chain back to Alice's agent without asking anyone. |
| **DIDs** (W3C) | Names for keys: `did:key` for agents, `did:web` for Alice's agent, notaries and resource servers. | An agent names itself, so no registry decides which software takes part. |
| **Passkeys** (WebAuthn) | How people sign in: Alice at her agent, Bob at the notary. | Nothing to phish. [One passkey serves Bob for all his patients](https://trustee.substack.com/p/one-passkey-for-2000-patients). A passkey can also unlock a key, so a host stores what it can't read. |
| **SD-JWT VC** (IETF draft) | The notary's credential about Bob, bound to his agent's key. | Bob shows only what Alice's rules ask for, such as role and licensing state. |
| **Hash commitments** (SHA-256, RFC 8785) | The notary's log. | Bob is accountable for every request, and the notary can read none of them. |

Presenting a capability to a resource server can travel as an MCP tool
call. MCP's OAuth profile assumes the user owns the data; this design covers
the case where they are two people.

## Credits: who pays for spam

Alice's request address is public (it is the QR code she shows Bob), and
every request can cost her agent model time or interrupt her. A personal
agent can't absorb a flood. So a stranger's request carries a small
refundable deposit. The notary holds it, so Alice's agent never handles
money, and attests to the hold without learning which patient is asked. The
deposit is released once the request proves well formed and in good faith,
even if Alice declines; it is forfeited when the request is abusive. People
Alice invited owe nothing. Good-faith care is free, and a flood is
expensive. MAIA today has returnable credits on one host; the notary's
escrow is not built.

## Compromises

- **Checking offline delays revocation.** A separate resource server honors
  a capability until it expires, so capabilities are short-lived and the
  server must read Alice's revocation list.
- **The notary is trusted** for Bob's identity and the deposits. It sees how
  often Bob asks, though not whom.
- **A resource server has to change:** bind Alice's record to her agent
  once, and accept capabilities. No EHR does this today.
- **Answers to strangers are pseudonymized, not de-identified.** Names are
  replaced; dates and places are not.
- **The first demonstration cuts corners.** Alice's agent is also the
  resource server, and its host stands in for the notary: no blinded log
  and no escrow yet.
- **Not all of it is finished standards.** UCAN is a community
  specification, and SD-JWT VC is a draft.

## Major open issues

1. **Refunding a deposit tells the notary which agent Bob contacted.** A
   one-time release key is proposed.
2. **Linking.** One identifier for Alice's agent links her across resource
   servers, and her agent must recognize a returning Bob without two
   patients' agents being able to link him.
3. **Governance.** Who accredits notaries, where forfeited deposits go, and
   who decides a demand to unmask a logged request. We look to a
   self-regulating body such as the [Digital Fiduciary
   Initiative](https://digitalfiduciary.org).
4. **A shared vocabulary** of health-data capabilities that resource servers
   and patients' rules both use.
5. **Bob's own record of the visit,** when his EHR knows nothing of this,
   without sending readable records to his email.
6. **A model in the loop.** Records are released as copies, by rule; an
   answer written by a model is labelled. What "ask" means at a separate
   resource server is open.

**Status.** Built in MAIA: the authorization server with signed requests,
rules evaluated without a model, one-time invitations with passkeys, and a
visit on two phones with speech. Not built: UCAN with a separate resource
server, and the notary.
