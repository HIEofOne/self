# MAIA Running Environment

MAIA runs on DigitalOcean infrastructure. A single **DigitalOcean API Token** (`DIGITALOCEAN_TOKEN`) serves as the master secret from which most other credentials and access tokens are derived.

---

## DigitalOcean Token Derivations

The DO token is used directly for all DO API calls (App Platform, Droplets, Spaces management, GenAI agents, knowledge bases, serverless inference). Several internal secrets are derived from it using HMAC-SHA256, so they never need to be stored as separate environment variables:

| Derived Value | Derivation | Purpose |
|---|---|---|
| CouchDB admin password | `HMAC-SHA256(token, 'maia-couchdb-admin')` base64url, first 32 chars | Authenticates to the CouchDB database |
| Session secret | `HMAC-SHA256(token, 'maia-session-secret')` base64url, first 32 chars | Signs Express session cookies |
| Admin passphrase | DO token used directly | Pasted once at first admin login, then passkey takes over |
| DO Inference Model Access Key | Created via `POST /v2/gen-ai/models/api_keys`, cached in CouchDB | Authenticates chat requests to all public AI providers |

The CouchDB username and admin username are both hard-coded to `admin`.

**Token rotation warning:** If the DO token is rotated, the derived CouchDB password changes but the CouchDB droplet still has the old one. Before or after rotating, update the CouchDB admin password via the CouchDB config API (`PUT /_node/_local/_config/admins/admin`) or via SSH to the droplet. Session secret rotation simply logs out all users (they re-authenticate with passkeys). The cached inference key in CouchDB (`maia_config/do_inference_key`) will also need to be deleted so a new one is created on next startup.

---

## App Platform

The application runs as a single **DigitalOcean App Platform** web service:

- **Runtime:** Node.js (Express.js backend + Vue 3 SPA frontend)
- **Build:** `npx vite build` produces the `dist/` folder; Express serves it as static files in production
- **Port:** App Platform sets `PORT` automatically; defaults to `3001` locally
- **HTTPS:** App Platform terminates TLS at its load balancer and proxies to the app over HTTP. The app sets `trust proxy` when `PUBLIC_APP_URL` starts with `https://` so secure cookies work correctly behind the reverse proxy.
- **Secure cookies:** Enabled automatically when `PUBLIC_APP_URL` starts with `https://`

---

## CouchDB

### Cloud (DO Droplet)

When `PUBLIC_APP_URL` starts with `https://` (i.e., a cloud deployment), the server automatically provisions a DigitalOcean Droplet running CouchDB 3 in Docker:

- **Droplet:** `s-1vcpu-1gb` Ubuntu 22.04 in `tor1` region
- **Container:** `couchdb:3` with persistent volumes
- **Port:** 5984
- **Credentials:** `admin` / derived password (see token derivations above)
- **Startup:** The server retries the CouchDB connection up to 10 times at 30-second intervals while the droplet warms up

**Backups / snapshots (required once Groups exist).** Most secrets are
derived from the DO token and most user data can be restored from
patient-side backups, but `maia_groups` is the exception: each group's
private signing key is random entropy that exists only in that database
(deliberately not token-derived — see `Documentation/Groups.md` §6.7). If
the CouchDB droplet is lost without a backup, every group it hosts becomes
unrecoverable within 24 hours (membership credentials stop refreshing).
Enable DigitalOcean Droplet snapshots (or equivalent) on the CouchDB
droplet, and ensure each group's admin has downloaded its **recovery kit**
(admin page → Patient Groups → key icon), which is the off-server escrow of
the group's key material.

### Local (Docker)

For local development, CouchDB runs in a Docker container:

```
docker run -d --name couchdb -p 5984:5984 \
  -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=adminpass \
  couchdb:3
```

- **URL:** `http://localhost:5984`
- **Credentials:** `admin` / `adminpass` (hard-coded defaults when no DO token is present)

### Databases

| Database | Purpose |
|---|---|
| `maia_sessions` | Express session store |
| `maia_users` | User documents (profile, agent info, KB status, indexing state) |
| `maia_audit_log` | Audit trail |
| `maia_chats` | Saved chat conversations |
| `maia_config` | Server configuration (cached DO Inference key, OpenSearch database ID) |
| `maia_groups` | Group registry: groups, members, suggested policies, the group's private signing key (back up, see above) |
| `maia_relay` | Sealed relay messages between members, and outside-request tallies |
| `maia_as_requests` | Requests to each member's authorization server, and their decisions |
| `maia_credits` | Credits ledger: balances keyed by verified email, holds, and settlements |

---

## Vector Database (OpenSearch)

A managed **DigitalOcean OpenSearch** cluster provides vector search for knowledge base queries:

- **Provisioning:** Discovered, or created if the DO account has none, via the DO API. In the `full` edition this happens at server startup, so a new DO account starts paying for the cluster ($19.60/month) as soon as the app boots. In the `personal-as` edition it happens only at the first KB creation, when a member turns on record search and indexes. One cluster per account: the server checks for existing clusters before creating.
- **Access:** The database UUID is resolved via the DO API (`GET /v2/databases?engine=opensearch`), cached in CouchDB (`maia_config/opensearch_database_id`), and used for KB creation via the DO GenAI endpoints.
- **Usage:** Agents query the OpenSearch-backed knowledge base when answering user questions
- **Legacy:** The `OPENSEARCH_URL` env var is still supported as a fallback but is no longer required.

---

## Agents

Each user gets a **DigitalOcean GenAI Agent** provisioned during setup:

- **Model:** `openai-gpt-oss-120b` (DO-hosted open-source model, selected via `DO_MODEL_ID` env var or auto-detected from the `/v2/gen-ai/models` API)
- **Endpoint:** Each agent has a unique endpoint (e.g., `https://<id>.agents.do-ai.run/api/v1`)
- **API Key:** Per-user agent API keys are created and stored in the user's CouchDB document
- **Knowledge Base:** Each agent is attached to a user-specific knowledge base for RAG (retrieval-augmented generation)

---

## Spaces Bucket and Folders

File storage uses a **DigitalOcean Spaces** bucket (S3-compatible):

- **Bucket name:** `maia`
- **Authentication:** `SPACES_AWS_ACCESS_KEY_ID` and `SPACES_AWS_SECRET_ACCESS_KEY` (S3-compatible credentials, cannot be derived from the DO token because Spaces uses the separate AWS S3 API)

### Folder Structure

Each user has three tiers of file storage within the bucket:

| Folder | Path Pattern | Purpose |
|---|---|---|
| Root | `{userId}/filename` | Temporary holding area for newly uploaded files |
| Archived | `{userId}/archived/filename` | Long-term storage; files preserved but not indexed |
| KB | `{userId}/{kbName}/filename` | Files uploaded to the knowledge base for AI indexing |

- `.keep` placeholder files are created to ensure empty directories exist
- Files are moved between folders as their status changes (e.g., root to archived after processing, or root to KB for indexing)

---

## Knowledge Bases

Each user's knowledge base is a **DigitalOcean GenAI Knowledge Base**:

- **Embedding model:** `gte-large-en-v1.5` (resolved from the `/v2/gen-ai/models?usecases=MODEL_USECASE_KNOWLEDGEBASE` API, or overridden with `DO_EMBEDDING_MODEL_ID`)
- **Backed by:** The shared OpenSearch cluster
- **Indexing:** Files in the KB folder are indexed asynchronously; the server polls the DO API for completion
- **Status tracking:** Indexing status (`phase`, `progress`, `indexed files`) is persisted in the user's CouchDB document

---

## Public AIs via Serverless Inference

When individual provider API keys are not set, MAIA routes public AI chat through **DigitalOcean Serverless Inference** at `https://inference.do-ai.run/v1`:

- **Authentication:** A Model Access Key is created automatically from the DO token at startup and cached in CouchDB
- **API format:** OpenAI-compatible (`/v1/chat/completions`)
- **Billing:** All usage billed through the single DO account

### Available Models

| Provider | Model ID on DO Inference | Default for |
|---|---|---|
| Anthropic Claude | `anthropic-claude-4.6-sonnet` | `anthropic` provider |
| OpenAI GPT | `openai-gpt-4o` | `openai` provider |
| DeepSeek | `deepseek-r1-distill-llama-70b` | `deepseek` provider |

### Gemini

Google Gemini is **not available** on DO Inference. To use Gemini, set `GEMINI_API_KEY` as a separate environment variable with a key obtained directly from Google AI Studio. When set, Gemini appears as an additional chat provider.

### Direct Provider Keys (Override)

If an individual provider key is set (e.g., `ANTHROPIC_API_KEY`), it takes precedence over DO Inference for that provider. This is useful for local development or if you prefer direct billing with a specific provider.

### Speech-to-text (optional)

DO Inference has no speech-to-text model, so listening in an encounter (feature `encounter-listening`, spec §4.4) uses AssemblyAI. Set `ASSEMBLYAI_API_KEY` to an AssemblyAI API key to offer it; unset, the phones say listening isn't set up and nothing else changes. The key stays on the server: for each listening session MAIA asks AssemblyAI for a token that expires within a minute if unused, and the phone streams its audio straight to AssemblyAI with it. AssemblyAI bills for each minute a session is open (the medical model with speaker labels), so MAIA ends a session after ten quiet minutes or an hour, and starts at most 30 a day per patient.

---

## Environment Variables

### Production (DO App Platform)

Only these variables are needed in production:

| Variable | Purpose |
|---|---|
| `PUBLIC_APP_URL` | The public URL (e.g., `https://test.agropper.xyz`). Determines secure cookies, trust proxy, and passkey origin. |
| `DIGITALOCEAN_TOKEN` | Master secret for all DO API calls and derived credentials. Also used to auto-discover/create the OpenSearch cluster. |
| `SPACES_AWS_ACCESS_KEY_ID` | S3-compatible access key for DO Spaces. |
| `SPACES_AWS_SECRET_ACCESS_KEY` | S3-compatible secret key for DO Spaces. |

#### Optional — running a second app against shared infrastructure

Two MAIA deployments (e.g., a production app and a test app) can share one
CouchDB droplet, one Spaces subscription, and one OpenSearch cluster while
keeping their data fully separate. The production app sets **neither**
variable, so its existing databases and bucket are untouched; only the
second app sets both:

| Variable | Example | Purpose |
|---|---|---|
| `COUCHDB_DB_PREFIX` | `test_` | Namespaces every CouchDB database (`test_maia_users`, `test_maia_groups`, …) inside the shared instance. Applied inside `lib/cloudant`; the code's database names never change. |
| `SPACES_BUCKET` | `maia-test` | Separate bucket under the same $5/mo Spaces subscription (which covers 250 GiB across all buckets). Default is `maia`. |

The OpenSearch cluster needs no variable: auto-discovery enforces
one cluster per DO account, and Knowledge Bases are per-user resources, so
both apps share the cluster safely.

#### Optional — edition

| Variable | Values | Purpose |
|---|---|---|
| `MAIA_EDITION` | `full` (default) \| `personal-as` | Which edition this app runs (`server/edition.js`; design in `Documentation/group_requests.md` §4). Read once at startup; `/health` and `GET /api/edition` report it. `personal-as` keeps unlockable features off until a user turns them on, and skips the startup OpenSearch step (see Vector Database). An unknown value falls back to `full`. The test app, production (since v2.0.0) and trustee.ai all set `personal-as`. |
| `MAIA_HOST_ROLE` | `patients` (default) \| `group-only` | `group-only`: this app runs groups and nothing else — no patient accounts, no private AIs, no health records (trustee.ai as a demonstration host). Its welcome page lists its public groups, how to join them from your own MAIA host, and the group request page; the admin signs in at `/admin`. Needs `MAIA_EDITION=personal-as`. See `Documentation/Trustee_Host.md`. |
| `MAIA_MEMBER_HOSTS` | `https://maia.agropper.xyz` | On a group-only host: the MAIA hosts its welcome page offers ("Join with …"), comma-separated https URLs, at most five. |
| `MAIA_EMAIL_VERIFY_BYPASS` | unset (default) \| `a@example.com,b@example.com` | **Test apps only — never set in production.** To speed up manual testing: the welcome page fills in the first listed address and verifies it at once, so there is nothing to type, and any listed address is verified without a code (no email is sent). Anyone can then create accounts on that app without verifying an email, so remove it when testing is done. |
| `MAIA_ASK_DAILY_LIMIT` | `100` (default) | How many questions "Ask about MAIA" (the welcome page's box and `/ask`) answers per day on this host, for everyone together (`server/routes/ask-maia.js`). Each address may also ask 12 an hour and 40 a day. `0` hides the box. Each question carries a ~45k-token knowledge pack (the brief, code and documentation maps, the PR history), cached by the provider for an hour: on Claude Opus 5.5 the first question in an hour costs about $0.25, later ones about $0.03–0.10. The cap bounds the daily cost. |
| `MAIA_ASK_MODEL` | `anthropic-claude-opus-5.5` (default) | The model "Ask about MAIA" uses, a DigitalOcean serverless-inference id that supports tool calls. Probed at startup; if it doesn't answer, `anthropic-claude-4.6-sonnet` is used, and with neither the box is hidden. |
| `MAIA_PRIMARY_MODEL` | `qwen3.8-max` (default) | The model a new account's private AI runs on (a DigitalOcean catalog id of an agent-capable model); GPT-oss-120b if the catalog lacks it. Patients can switch in Workbook → AI Agents. |
| `MAIA_SUMMARY_RECORDS_MAX_CHARS` | 400000 (300000 for GPT-oss) | How much record text the Patient Summary draft may send (`server/utils/records-text.js`). Over it, the draft uses the extracts and the knowledge base instead. |
| `DISCOURSE_URL` | `https://forum.agropper.xyz` | The Community Forum (Discourse), for the two settings below (`server/forum.js`). |
| `DISCOURSE_API_KEY`, `DISCOURSE_ASK_CATEGORY`, `DISCOURSE_API_USERNAME` | a key scoped to `topics:write` for user `system`; the category's id; `system` (default) | With all three and `DISCOURSE_URL`, each "Ask Claude about MAIA" question (never the answer) is posted to that category as a new public topic, and the page says so below the question box. Leave unset on the test app. |
| `DISCOURSE_WEBHOOK_SECRET`, `FORUM_NOTIFY_EMAIL` | the forum webhook's secret; `agropper@trustee.ai` | On the one host the forum's webhook calls (`POST /api/forum/webhook`, events post created, user logged in, user created): checks the webhook's signature and emails that address about each sign-in, new account and post. |
| `MAIA_PUBLIC_AI_MODELS` | unset (default) \| `openai-o1,anthropic-claude-opus-5.5` | Personal AS edition: the public AIs listed in the chat's AI menu, below the private AI(s), as DigitalOcean catalog ids (`server/public-ais.js`). Unset: the four most expensive public models on serverless inference, newest per family, chosen 2026-09-27 (GPT-5.4 Pro, OpenAI o1, Claude Fable 5.1, GPT-6 Astra). Each is probed at startup, and only models that answer are offered. They cost the host's DigitalOcean account per token, and the pro and reasoning models are the most expensive there. |

### Local Development

| Variable | Typical Value | Purpose |
|---|---|---|
| `PUBLIC_APP_URL` | `http://localhost:5173` | Local Vite dev server URL |
| `CLOUDANT_URL` | `http://localhost:5984` | Local Docker CouchDB |
| `DIGITALOCEAN_TOKEN` | `dop_v1_...` | Required for DO API calls (agents, spaces, inference) |
| `SPACES_AWS_ACCESS_KEY_ID` | `DO00...` | Same as production |
| `SPACES_AWS_SECRET_ACCESS_KEY` | `f1Ru...` | Same as production |
| `SPACES_BUCKET` | `maia-dev` | Separate bucket for local files. Unset, local runs use `maia`, the production bucket. |

### Why the Variables Differ Between Local and Cloud

- **`PUBLIC_APP_URL`**: `http://localhost:5173` locally vs `https://...` in production. Controls secure cookies, trust proxy, and passkey configuration.
- **`CLOUDANT_URL`**: Points to local Docker CouchDB (`localhost:5984`). In production, the CouchDB droplet URL is set automatically by the provisioning code.
- **`PORT`**: Not needed as an env var. Defaults to 3001 locally; App Platform sets it automatically.

### Why Spaces Credentials Can't Be Derived from the DO Token

DigitalOcean Spaces uses the **S3-compatible API**, which requires its own access key and secret key pair. These are generated separately in the DO control panel (API > Spaces Keys) and are not related to the main DO API token. There is no API to create Spaces keys programmatically from the DO token.

---

## Setup Log Environment Info

Each **maia-setup-log.pdf** file includes the following environment information at the top:

| Field | Source |
|---|---|
| Generated | Current date and time |
| Version | App version from `package.json` |
| User | User ID |
| App URL | `window.location.origin` |
| Folder | Local folder name |
| Browser | Browser name, version, and OS (parsed from user agent) |
| Chat providers | Available providers with their model names (e.g., "DigitalOcean (openai-gpt-oss-120b), Anthropic (claude-opus-4-6)") |

This information helps diagnose issues by capturing the exact environment at the time of setup.
