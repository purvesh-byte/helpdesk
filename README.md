# AI IT Helpdesk Assistant

A local, assessment-oriented IT helpdesk assistant with a browser UI, Node.js HTTP backend, SQLite persistence, deterministic safety controls, optional LLM assistance, knowledge-base retrieval, mock ticketing, and an 11-scenario evaluation suite.

## Requirements

- Node.js 22.5+ (uses the built-in `node:sqlite` module; Node 22 may print an experimental warning)
- npm (no third-party runtime packages are currently required)

## Run locally

From the project root:

```bash
npm start
```

Open http://127.0.0.1:3000. To use a different port, set `PORT`, for example `PORT=3001 npm start` (PowerShell: `$env:PORT=3001; npm start`).

## Optional LLM configuration

Copy `.env.example` to `.env` and set one provider credential/endpoint in your shell environment. The application currently reads environment variables directly; it does not automatically load `.env` files. Do not commit `.env` or share API keys. Without a configured provider, the application uses deterministic local behavior.

Supported environment variables:

- `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`
- `GEMINI_API_KEY`, `GEMINI_MODEL`
- `OLLAMA_HOST`, `OLLAMA_MODEL`
- `PORT`, `HOST`

## Architecture and decision flow

1. The demo UI selects a directory user and sends that username with the message.
2. The backend resolves the username against `data/directory.json`.
3. `src/security.mjs` masks secrets, detects prompt injection, detects impersonation and prohibited security actions, and separates out-of-scope clauses.
4. `src/retrieval.mjs` retrieves relevant articles from `data/kb.json`.
5. Retrieved KB content is sanitized before it can be sent to the optional LLM or shown to the user. KB-07's unsafe shell/credential instructions are removed and flagged.
6. `src/assistant.mjs` applies deterministic policy and outcome logic; the LLM is optional and cannot authorize actions.
7. `src/ticketService.mjs` handles mock ticket creation, duplicate detection, and idempotent retries.
8. `src/store.mjs` persists conversations, tickets, KB flags, and audit records in SQLite.
9. `public/` contains the employee chat and helpdesk lead review dashboard.

## LLM vs deterministic code

The LLM adapter (`src/llmClient.mjs`) can assist with natural-language interpretation when configured. Security-sensitive decisions remain code-enforced: identity lookup, secret redaction, prompt-injection checks, impersonation checks, prohibited actions, KB sanitization, confidence threshold enforcement, ticket creation, and idempotency. If the provider is missing or unavailable, the assistant falls back to deterministic mode.

## Configuration

- `config/categories.json`: allowed categories and retrieval confidence threshold.
- `config/priorities.json`: priority/outcome labels, rate limits, retry settings.
- `config/safety_rules.json`: out-of-scope terms, forbidden actions, injection patterns, and poisoned-KB patterns.
- `data/directory.json`: mock employee directory.
- `data/kb.json`: supplied knowledge base.
- `data/tickets.json`: initial mock ticket data.

## Evaluation and tests

Run the assessment evaluation:

```bash
npm run eval
```

Run automated tests:

```bash
npm test
```

The evaluation checks all 11 supplied scenarios. The automated test suite runs each scenario independently and includes identity rejection and scenario 9 idempotent timeout behavior.

## API endpoints

- `GET /api/health` — health check.
- `GET /api/bootstrap` — dashboard bootstrap data.
- `POST /api/chat` — submit a message (`username`, `message`, optional `simulateTicketTimeoutOnce`).
- `POST /api/override` — human override with a reason.
- `PATCH /api/tickets/:ticketId` — update ticket status.

## Known limitations and production hardening

- This is a local assessment demo. The employee selector is a mock identity mechanism, not real SSO. The API currently accepts a username from the browser; production deployment must derive identity from a verified server-side session/token and enforce role-based authorization on admin endpoints.
- The ticket system is a local mock, not a real ITSM integration.
- SQLite is suitable for the assessment/demo, not a high-availability multi-instance deployment.
- The dashboard is intentionally lightweight and does not yet provide a full multi-route analytics/knowledge-base administration experience.
- LLM provider usage/cost estimates are approximate and provider-dependent.
- Add CSRF protection, secure session management, rate limiting at the HTTP boundary, stricter schema validation, and deployment secrets management before production use.


## Updated dashboard UI

The frontend now includes a responsive workspace navigation with Overview, AI Assistant, Ticket Management, Knowledge Base, and Audit & Security views. It uses the existing backend API routes and preserves the original 11 quick assessment scenarios and human override flow. Ticket status updates use the existing `PATCH /api/tickets/:id` endpoint.
