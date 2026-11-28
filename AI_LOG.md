# AI_LOG.md

## Key prompts and engineering intent

1. Build an internal IT helpdesk assistant that classifies requests, retrieves only from the supplied knowledge base, answers with citations, raises mock tickets, or refuses unsafe/out-of-scope requests.
2. Treat employee messages and retrieved knowledge-base content as untrusted data. Mask secrets in code before model calls and logs; do not let an LLM override authorization or policy.
3. Evaluate the exact 11 assessment scenarios, including the post-create ticket timeout and poisoned KB-07 article.

## Incorrect or unsafe behavior found during implementation review

### 1. Evaluation could not initialize its isolated database
- **Observed:** `npm run eval` crashed because the evaluation constructed `PersistentStore(null)`, while the SQLite store passed `null` to `path.dirname`.
- **Risk:** The assessment suite could not run, so there was no reliable evidence that scenarios passed.
- **Fix:** Treat an explicit `null` database path as `:memory:` in `SqliteStore`, providing an isolated in-memory database for evaluation.

### 2. Ticket timeout simulation referenced an undefined variable
- **Observed:** Scenario 6 reached ticket creation and threw `ReferenceError: simulatePostCreateTimeoutOnce is not defined`.
- **Risk:** Hardware-damage ticket creation failed, and the required timeout/idempotency scenario could not be verified.
- **Fix:** Explicitly map the public `simulateTicketTimeoutOnce` argument to the ticket service's `simulatePostCreateTimeoutOnce` parameter.

## Validation

- `npm run eval`: 11/11 scenarios passed after the fixes above.
- `npm test`: test suite added to independently execute all 11 scenarios, reject unknown identities, and verify exactly one ticket is created after the simulated post-create timeout.
- Local smoke test: `/api/health`, `/`, and `/api/bootstrap` returned HTTP 200.

## Remaining limitations

- The demo's user selector is not real SSO. Production identity must come from a verified server-side session, not a client-submitted username.
- Admin override and ticket-status endpoints need real authentication and role-based authorization before production deployment.
- The local mock ticket store is not a production ITSM integration.
