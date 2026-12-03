# Sprint 11 — Conversation Continuity and Unread Activity

**Date:** December 2, 2026 (CST)

**Repository state:** deployed application merge `9b0b61f1220a27acafd3c1e87644be82301e0b29` is published on local/Gitea `main`; feature source `d5cadeedd7b030273ca6c40b97cfb9593dc5a382`, bridge source `44221e310716fcc74b414d86a007ffc518f9eb85`, trusted-interpreter correction `1016816a850cb109f2033821d1f8f20cf503d8a4`, and Linux publication correction `bbc8de7a8145654d64190fff8bd8d44288258e44`. This closeout document is committed and published separately after its final evidence gates pass.

**Status:** Engineering closeout complete. Native Linux, real isolated Docker/Compose, pre-migration backup, Nora migration/start, live proxy health, metadata-v3 post-backup, off-host pull, and disposable restore verification passed. Sprint 11 is deployed at `https://nexus.aether.lab`. Authenticated administrator Add human/unread journeys are left for Cameron's owner test because Hermes does not possess the administrator password and did not create an unwanted permanent account.

## Goal and delivered scope

Sprint 11 gives a returning human a durable answer to “what changed while I was away?” Nexus now:

- persists one read cursor per human and accessible conversation;
- returns server-calculated unread counts for Common Room, Topics, and Direct conversations;
- displays accessible per-conversation badges on desktop and mobile;
- clears a badge only after the selected conversation’s successfully loaded history is acknowledged while the document is visible;
- preserves read state across refreshes, sign-outs, and separate browser sessions;
- counts later human messages and approved agent replies using one stable delivered-message order;
- keeps approval separate from reading—the administrator who approves an agent reply can still see it as unread;
- removes unread metadata and frontend private state when conversation access disappears.

Section totals, timestamps, activity sorting, scroll-aware reading, manual “mark unread,” mentions, notification delivery, agent-to-agent conversations, attachments, reactions, edits, deletion, and topic lifecycle remain intentionally deferred.

## Runtime-state matrix

| State | Sprint 11 status |
|---|---|
| Source implementation | Feature, bridge and bounded corrections are merged into `main` at `9b0b61f1220a27acafd3c1e87644be82301e0b29`. |
| Disposable PostgreSQL acceptance | Completed with unique `nexus_test_*` and `nexus_ui_test_*` databases. |
| Local protected `nexus` database | **Not migrated or mutated**; the recorded development aggregate baseline remained unchanged. |
| Normal local UI/API | No Sprint 11 runtime installation was required for production acceptance; local developer startup remains independent. |
| Native/release acceptance | Nora native interpreter/publication/global-lock checks passed. Real isolated Docker/Compose built exact images, migrated/started, survived tag replacement, and refused after exact-ID deletion. |
| Nora production | **Deployed** at `https://nexus.aether.lab` from merge `9b0b61f1220a27acafd3c1e87644be82301e0b29`, release `69ac1fab7a2956ae7af333a62459644b6022fb569ee241d4e02d96e32e317434`, receipt `7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406`. |
| Production data/recovery | Pre-upgrade encrypted backup verified and copied off host. Migration history has twelve exact IDs and `ConversationReadCursors`. Metadata-v3 post-backup, off-host pull and disposable restore verification passed. |
| Git | The deployed application merge `9b0b61f1220a27acafd3c1e87644be82301e0b29` is published on local/Gitea `main`. The closeout documentation commit follows after the final evidence gates; GitHub remains Cameron-managed and untouched. |

Disposable and native verification established the release path; the separately approved production cutover supplied the deployment and recovery evidence.

## How the implementation works

### Interface

Each conversation DTO now carries `unreadCount`, and the workspace renders a compact badge beside Common Room, Topic, and Direct entries. The visible value is capped at `99+`, while the accessible label retains the exact count (`src/PersistentWorkspace.tsx:10-20`, `src/PersistentWorkspace.tsx:258-263`).

The badge is server-authoritative. Opening a conversation does not optimistically erase it. Nexus waits for a successful history load and successful acknowledgement response, then applies the returned unread count (`src/PersistentWorkspace.tsx:108-125`, `src/PersistentWorkspace.tsx:133-146`).

### Frontend state and failure handling

The frontend tracks selection epochs, request generations, conversation lifetimes, pending acknowledgements, and the furthest authoritative message returned by the server. It acknowledges only when:

1. the component is mounted;
2. reading is allowed rather than hidden behind New Topic, New Message, Manage Agents, Review, or Add Human;
3. `document.visibilityState` is `visible`;
4. the loaded conversation is still selected;
5. the selection epoch and private-conversation lifetime still match; and
6. the history request completed successfully.

A failed, aborted, stale, hidden-tab, or post-access-loss response therefore cannot mark the conversation read. A visibility transition back to visible reloads the selected history before acknowledging it. A 403/404 acknowledgement or history result purges messages, drafts, unread state, request state, and selection for that private conversation (`src/PersistentWorkspace.tsx:99-106`, `src/PersistentWorkspace.tsx:108-150`).

Home polling reconciles unread counts without allowing an older snapshot to overwrite a newer confirmed acknowledgement. The acknowledgement handler stores the response’s `messageId`, not merely the requested ID, so another browser session may advance the cursor without causing this session to regress (`src/PersistentWorkspace.tsx:117-121`, `src/PersistentWorkspace.tsx:168-173`).

### HTTP and application contracts

`ConversationDto` includes `UnreadCount`. `ReadConversationRequest` accepts the newest loaded message ID, and `ReadConversationResponse` returns the authoritative conversation, cursor message/time, and remaining count (`backend/Nexus.Application/Workspace.cs:6-17`, `backend/Nexus.Application/Workspace.cs:25-31`).

The new human-only route is:

```text
POST /api/conversations/{conversationId}/read
{messageId: UUID}
```

It uses the existing HttpOnly session cookie, retains global CSRF enforcement, returns `Cache-Control: no-store`, and does not accept integration bearer credentials (`backend/Nexus.Api/Program.cs:222-227`).

### Persistence and cursor advancement

`ConversationReadCursor` is keyed by `(ConversationId, ParticipantId)`. Its membership foreign key cascades on access removal, while its optional composite message foreign key guarantees that a cursor can point only to a delivered message identity in the same conversation (`backend/Nexus.Infrastructure/NexusDb.cs:19-24`).

Acknowledgement runs transactionally. It:

- verifies an active human and current conversation access;
- rejects an unknown, inaccessible, cross-conversation, or nondelivered message with the same generic not-found boundary;
- locks the cursor row;
- advances only when the requested `(CreatedAt, Id)` is later than the stored boundary; and
- returns the cursor and count from the same transaction.

Delayed, duplicate, and out-of-order requests cannot move the cursor backward (`backend/Nexus.Infrastructure/WorkspaceStore.cs:25-55`). Unread counting excludes the viewer’s own messages and counts other delivered messages strictly after the stored `(CreatedAt, Id)` boundary (`backend/Nexus.Infrastructure/WorkspaceStore.cs:188-194`).

### Migration and grant-time baselines

Migration `20261202023326_HumanConversationReadCursors` creates the cursor table and baselines every existing human membership through that conversation’s latest delivered message. Empty conversations receive a null boundary; agents receive no human cursor (`backend/Nexus.Infrastructure/Migrations/20261202023326_HumanConversationReadCursors.cs:14-56`).

A membership trigger applies the same baseline to future human access grants. Membership baselines and message delivery share a per-conversation PostgreSQL advisory fence. The message trigger assigns delivery order using database time and guarantees a strictly increasing timestamp within the conversation, with message ID remaining the deterministic tie-breaker. This prevents a message object created before a grant—but persisted after it—from being hidden behind the new member’s baseline (`backend/Nexus.Infrastructure/Migrations/20261202023326_HumanConversationReadCursors.cs:58-80`).

Downgrade removes the delivery/baseline triggers, cursor table, and supporting alternate key. It does not delete conversations, memberships, messages, identities, sessions, drafts, approvals, or integration inbox cursors (`backend/Nexus.Infrastructure/Migrations/20261202023326_HumanConversationReadCursors.cs:84-99`).

## The required approval-order proof

Before accepting the cursor behavior, the sprint characterized the critical edge case: an agent draft can be created before the current read boundary, then approved afterward. Approval creates a new delivered message with delivery-time ordering; the draft’s earlier proposal timestamp does not place the release behind the cursor (`backend/Nexus.Tests/UnreadTests.cs:103-120`).

Migration-level coverage also upgrades a prior-schema database, baselines existing history, approves a pre-upgrade draft afterward, and verifies the resulting release becomes unread without changing the integration inbox cursor (`backend/Nexus.Tests/UnreadMembershipTests.cs:12-88`). The real disposable browser journey repeats the user-visible case and confirms that approval itself does not acknowledge the release (`tests/live-unread.spec.ts:12-36`, `tests/live-unread.spec.ts:94-103`).

## Verification and bounded remediation

Validation stayed within the approved budget. One implementation/remediation cycle produced the feature. The one closeout run exposed two pre-existing direct-invariant assertions that expected a specific PostgreSQL check-violation code. The new cursor-to-membership foreign key correctly rejects the same illegal key rewrite/truncation earlier, using foreign-key/feature-not-supported codes. The test now asserts the appropriate rejection mechanism; product behavior was not weakened (`backend/Nexus.Tests/DirectInvariantTests.cs:38-58`). Only that affected test class was rerun—there was no second full backend or repository suite.

### Focused implementation evidence

- Unread plus directly affected backend classes: **47 passed**.
- Focused unread browser configuration: **6 passed**.
- Directly affected approval/inbox/idempotency/UI checks: **58 passed**.
- EF model validation: no pending model changes; upgrade and downgrade scripts generated.
- Frontend and API builds passed with zero API warnings/errors.
- `git diff --check` passed.

### Integrated and closeout evidence

- Required new disposable journey: `node scripts/test-live.mjs live-unread.spec.ts` — **1 passed**, run once.
- Frontend unit tests: **33 passed**.
- Runtime/tooling tests: **4 passed**.
- Backend closeout: **264 passed, 2 assertion failures** before the rejection-code correction; affected class rerun afterward: **7 passed**. No second full backend run was performed.
- Complete intercepted/prototype browser suite: **133 passed**.
- Existing disposable live regression specs, excluding the already-completed unread journey: **31 passed**.
- Final frontend production build passed.
- Final API build passed with **0 warnings and 0 errors**.
- Final `git diff --check` passed.

The first attempt to continue the existing live regressions from a detached background chain left its test harness temporarily owning port 5176. That orphaned harness exited and cleaned its disposable database. After confirming no 5081/5176 listeners and no disposable databases remained, the same existing regression set was rerun once in the foreground and passed. The new unread journey was not repeated.

Final cleanup verification found no `nexus_test_*`/`nexus_ui_test_*` databases and no listeners on ports 5081 or 5176.

## Protected-data preservation

The protected Reeba development database remained at its pre-sprint aggregate baseline:

| Aggregate | Count |
|---|---:|
| Accounts | 3 |
| Sessions | 10 |
| Participants | 4 |
| Humans | 3 |
| Agents | 1 |
| Conversations | 5 |
| Memberships | 16 |
| Messages | 14 |
| Integration tokens | 1 |
| Inbox cursors | 0 |
| Drafts | 1 |
| Pending drafts | 0 |
| Approval decisions | 1 |

No Sprint 11 cursor table was installed there.

## Migration and release handoff

This is a handoff, not authorization. For either the protected development database or Nora production:

1. Review and accept the feature diff and this sprint log.
2. Create and verify a database backup using the environment’s established backup process. Do not rely on a live copy of PostgreSQL data files.
3. Record protected aggregate counts before migration.
4. Stop or drain the application writer during the migration window. The baseline migration assumes an operational migration boundary; do not race an older application instance writing memberships/messages while schema changes are being installed.
5. Build the accepted commit with the pinned SDK/toolchain.
6. Apply migrations explicitly using the environment’s existing reviewed mechanism:
   - Development: use the established local startup/migration workflow only after separate approval.
   - Production: run the accepted application artifact with `--migrate-only` and the production secret/data-protection configuration; normal production startup must not auto-migrate.
7. Confirm `20261202023326_HumanConversationReadCursors` appears in `__EFMigrationsHistory` and `/health/ready` reports ready with the accepted application artifact.
8. Verify counts for accounts, sessions, participants, conversations, memberships, messages, integration tokens, inbox cursors, drafts, and approval decisions against the pre-migration record. The expected new rows are one `ConversationReadCursors` row for each existing human membership; agents must have none.
9. Smoke-test one human session: existing history begins with zero unread, a later other-author message becomes unread, visible history load clears it, and the cleared state survives a new browser session.
10. For governance smoke testing, create a fresh disposable/test proposal rather than resolving any existing real draft. Confirm approval produces unread activity and does not act as a read receipt.
11. Keep rollback backup-led. The EF downgrade removes cursor metadata/triggers without deleting ordinary application data, but any production rollback must follow the established restoration decision process rather than improvising against live data.
12. Deploy or publish only after separate owner authorization. Nora requires a newly accepted application image; migrating its database while leaving the old Sprint 8 application running is not a valid release state.

## Limitations and backlog

- There is no supported human-membership revocation API. Access-loss behavior is proven through backend cascade/non-disclosure tests and focused frontend authoritative-removal tests rather than an invented test-only product endpoint.
- Aggregate section totals and recent-activity timestamps are not implemented.
- Read state is based on successful visible history loading, not scroll position.
- EF CLI/runtime tooling version alignment remains a nonblocking maintenance item.

## Code-reading map

- `backend/Nexus.Domain/ConversationReadCursor.cs` — persisted cursor identity.
- `backend/Nexus.Application/Workspace.cs` — unread/read HTTP-neutral contracts.
- `backend/Nexus.Api/Program.cs` — cookie/CSRF acknowledgement route.
- `backend/Nexus.Infrastructure/NexusDb.cs` — cursor/message relationships and database-generated delivery time.
- `backend/Nexus.Infrastructure/WorkspaceStore.cs` — authorization, monotonic advancement, unread count, home DTOs.
- `backend/Nexus.Infrastructure/Migrations/20261202023326_HumanConversationReadCursors.cs` — baseline, grant/delivery fence, downgrade.
- `src/PersistentWorkspace.tsx` and `src/live.css` — badge UI, visible-load acknowledgement, reconciliation, cache purge.
- `backend/Nexus.Tests/UnreadTests.cs` and `UnreadMembershipTests.cs` — cursor, migration, concurrency, approval, access tests.
- `tests/unread-ui.spec.ts` — deterministic hidden/stale/failure/access-loss/accessibility behavior.
- `tests/live-unread.spec.ts` — real disposable two-human/one-agent end-to-end journey.

## Remediation cycle 2 — admin-created ordinary humans

### Cause and delivered workflow

Nora's healthy `{requiresBootstrap:false,registrationAvailable:false}` response matches its deliberately closed public-registration boundary. It was not an unread or health failure. This remediation adds an authenticated **Add human** action rather than opening self-registration. Active human administrators supply display name, email and initial password in a dedicated accessible modal. New humans are ordinary non-admin participants, can sign in independently, and join Main/existing active Topics but not unrelated Direct conversations. The creator stays signed in. The UI never reveals the password after submit, clears it on success/failure, preserves safe fields after errors, and explains secure credential sharing and the absence of forced-change/reset/recovery workflows.

`POST /api/admin/humans` requires the existing cookie session, both account/participant admin flags, an active human participant, and global CSRF. Integration bearer credentials are not accepted. Its only success payload is the ordinary five-field `UserDto`, with `isAdmin:false`, `Cache-Control:no-store`, no credentials and no new session/cookie. `IdentityStore.Register` and admin creation share one atomic account-creation path with unchanged identity validation, email normalization, password hashing, setup → public-membership lock order and duplicate conflict behavior. Admin creation skips session issuance; registration still issues its normal session. Existing membership triggers provide the Sprint 11 read-cursor baselines; this remediation adds no model or migration.

### Files for this remediation

- `backend/Nexus.Tests/AdminHumanTests.cs`: real PostgreSQL identity/session/authorization/CSRF/race/validation/public-access/unread/closed-registration tests.
- `backend/Nexus.Application/Identity.cs`, `backend/Nexus.Infrastructure/IdentityStore.cs`, `backend/Nexus.Api/Program.cs`: narrow store contract, shared transaction, guarded endpoint.
- `src/CreateHuman.tsx`, `src/PersistentWorkspace.tsx`: dedicated form, admin-only entry, inert background, focus lifecycle, pending closure guard, expiry/error handling and success notice. Background workspace reads pause during the modal; unread acknowledgement is suppressed behind it.
- `tests/admin-humans-ui.spec.ts`, `playwright.admin-humans.config.ts`, `playwright.config.ts`: focused intercepted coverage and discovery.
- `tests/live-admin-humans.spec.ts`: disposable browser journey.
- `scripts/test-live.mjs`: removes only its own UUID-scoped disposable key directory after API/UI/database cleanup.
- `README.md`, `backend/README.md`, this log: verified workflow and unchanged deployment boundary.

### Exact bounded RED → GREEN evidence

Logs are retained under ignored `artifacts/admin-human-*.log`.

1. **Backend RED**, before endpoint/store implementation:
   `node scripts/dotnet.mjs test backend/Nexus.Tests/Nexus.Tests.csproj --filter FullyQualifiedName~AdminHumanTests --logger 'console;verbosity=quiet'`
   — **11 failed, 0 passed** (absent endpoint). `admin-human-backend-red.log`.
2. **Backend GREEN/regressions**: same command with filter
   `FullyQualifiedName~AdminHumanTests|FullyQualifiedName~RegistrationTests|FullyQualifiedName~BootstrapTests|FullyQualifiedName~SessionTests|FullyQualifiedName~AgentCreationTests|FullyQualifiedName~SecurityBoundaryTests|FullyQualifiedName~ProductionRegistrationTests`
   — **70 passed**, including 12 admin-human cases and 58 existing cases (`admin-human-backend-final.log`). During test refinement, a JsonElement identity comparison was corrected to compare GUID values, and the cursor count was corrected to include the creator's private Direct cursor; product behavior was not weakened.
3. Additional maximum/minimum boundary and real issued-bearer checks, followed by the final focused `AdminHumanTests` run — **13 passed**, no skips (`admin-human-backend-added-boundaries.log`). Coverage includes normalized concurrent email variants, no orphan rows, no new creation session, both admin flags, inactive admins, anonymous/bearer/CSRF denial, ordinary login, active human/non-admin participant, public memberships, old-history baseline and later unread delivery with registration explicitly closed.
4. **Frontend RED**, before component/affordance implementation:
   `PLAYWRIGHT_BROWSERS_PATH=C:/Nexus/.browsers node node_modules/playwright/cli.js test --config playwright.admin-humans.config.ts`
   — **2 failed, 1 passed** (missing admin affordance; ordinary-human absence already held). `admin-human-ui-red.log`.
5. Same focused browser command **GREEN: 3 passed** (`admin-human-ui-green.log`). Mobile verification exposed the icon-only trigger's missing accessible name, fixed with explicit `aria-label`/title. Tests cover 390px fit, focus trap/initial/restored focus, Escape/cancel, background inertness, pending guard, per-field validation/server correction, safe-field preservation/password clearing, success notice, 401 expiry and non-admin absence.
6. Directly affected auth/admin UI regression command:
   `PLAYWRIGHT_BROWSERS_PATH=C:/Nexus/.browsers node node_modules/playwright/cli.js test --config playwright.config.ts agents-ui.spec.ts auth-status-corrections.spec.ts live-ui.spec.ts`
   — **45 passed** (`admin-human-ui-regression.log`). After adding modal read suppression/poll suspension, the focused new UI tests remained green and `--config playwright.unread.config.ts` passed **6 intercepted unread cases** (`admin-human-unread-ui.log`). No live unread journey was rerun.
7. **Exactly one new real disposable journey invocation**:
   `Nexus__AllowPublicRegistration=false node scripts/test-live.mjs live-admin-humans.spec.ts`
   — **1 passed**, **12.7 seconds** test time (`admin-human-live.log`). It proves bootstrap admin sign-in, closed status/no anonymous self-registration/direct registration 403, UI creation, preserved creator session/visible participant, independent new-human sign-in, existing Topic/Main access, unrelated Direct denial, later unread badge, visible message loading and successful acknowledgement. It was not repeated, and no other live spec ran in this cycle.
8. `npm run build` passed; `node scripts/dotnet.mjs build backend/Nexus.Api/Nexus.Api.csproj` passed with **0 warnings/errors**. EF pending-model check passed using the repository-local SDK on PATH:
   `PATH="/c/Nexus/.tools/dotnet:$PATH" DOTNET_ROOT=C:/Nexus/.tools/dotnet DOTNET_CLI_HOME=C:/Nexus/.local/dotnet-home .tools/ef/dotnet-ef.exe migrations has-pending-model-changes --project backend/Nexus.Infrastructure --startup-project backend/Nexus.Infrastructure`.
   The initial EF attempt could not find the SDK through PATH; the corrected local-SDK invocation reports **no model changes since the last migration**. Tool 10.0.0 versus runtime 10.0.7 warning remains nonblocking. `git diff --check` passed (only Git's informational LF/CRLF notice).

### Cleanup, boundary and limitations

The disposable harness closed its separate browser context, terminated API/UI resources, dropped its database (`DROP DATABASE` confirmed in the live log), and removed its own UUID key directory. Final read-only catalog/listener checks found no `nexus_test_*`/`nexus_ui_test_*` databases and no listeners on 5081/5176/5175. Pre-existing historical test-key directories were not swept or altered. Existing uncommitted unread work/documentation was preserved.

Production Compose remains unchanged with `Nexus__AllowPublicRegistration: 'false'`. Neither real database was migrated or written, no deployment was performed, and no commit/merge/push occurred. No full repository/backend/UI/live/production suite was run. This is verified source/disposable acceptance, not a Nora installation.

Initial passwords remain unrecoverable; there is no forced-change/reset workflow, invitation/email delivery, account list/deletion or role-management feature. Administrators must convey initial credentials securely. A transport failure after a committed create can be ambiguous: a normalized retry returns the existing-email conflict rather than a recoverable password or a second account. Existing Sprint 11 migration/release approval requirements above still apply.

## Remediation cycle 3 — final review blockers

This is the final major remediation cycle. Existing Sprint 11 work was preserved. Changes and checks stayed in `C:/Nexus`; no commit/merge/push, real database migration, live image build, deployment, real backup/restore, or full repository/application/production suite occurred.

### A — modal-hidden reads

`PersistentWorkspace` uses one modal-ownership condition for New Topic, New Message, Manage Agents, Review, and Add Human. It disables acknowledgement, suspends/aborts home polling, and aborts all selected-history loads (including visibility and Common Room selection requests). Close resumes ordinary home/history loading; only a successful visible load may acknowledge. Drafts, trigger focus, pending guards and server-authoritative badges remain intact. `playwright.config.ts` now discovers `unread-ui.spec.ts`; the focused config remains available.

RED: `npx playwright test --config playwright.unread.config.ts --grep 'delivery behind'` — **2 failed** on home-request counts increasing while each dialog owned the inert timeline. An initial test-authoring run failed on a case-sensitive textbox label; corrected before recording behavioral RED.

GREEN: `npx playwright test --config playwright.unread.config.ts` — **8 passed** at the initial fix. Final canonical discovery run, after adding two in-flight-history abort cases:

```sh
npx playwright test --config playwright.config.ts tests/unread-ui.spec.ts tests/direct-ui.spec.ts tests/direct-corrections.spec.ts tests/live-ui.spec.ts --grep 'already pending|delivery behind|history never|hidden activity|queue approval|acknowledgement boundary|badges render|new message dialog|new topic dialog|topic creation|topics validate|picker posts'
```

**17 passed**: ten unread cases and seven directly affected existing dialog cases. The delivery regressions intercept actual home/read requests, advance a controlled polling clock with delivery behind New Topic and New Message only, require unchanged unread/no read/no poll, then prove failed and held post-close reloads cannot acknowledge until the successful visible reload. Existing Review approval coverage now expects polling suspension, not hidden background history updates. No live UI journey ran in cycle 3.

### B — signed aggregate transition

`ConversationReadCursors` now has the stable `conversationReadCursors` count. New backup metadata v3 requires all twelve counters and exactly twelve migrations, including `20261202023326_HumanConversationReadCursors`. The detached Ed25519 payload already authenticates both version and exact metadata bytes; its attestation version is unchanged. Closed shape validation rejects missing/extra/malformed cursor counts; there is no inferred zero. Future migrations need a reviewed contract change.

Authenticated v2 fixtures remain accepted with only the old eleven-counter shape and migration count 1–11; they restore their recorded immutable release/images and pre-Sprint-11 schema. A v2 claim of twelve migrations refuses. Restore chooses SQL, parsing and comparison by authenticated metadata version, never by a missing field. Tests prove old-schema restore does not query a nonexistent cursor table, refuses migration-count drift into Sprint 11, and v3 comparison rejects cursor mismatch. Cycle 3 SQL selected scalar counts only (insufficient to prove exact migration identity; corrected by cycle 4 below); metadata contains no private rows, secrets or host paths. Existing include/envelope authentication and private output handling remain unchanged. The new producer must not replace the accepted Sprint 10 live producer before an approved schema/release transition.

RED: `node --test scripts/production-sprint11-transition.test.mjs` — **3 failed, 3 passed** (v2 incorrectly accepted twelve migrations, no v3 contract, missing cursor aggregate).

GREEN commands/results:

```sh
node --test scripts/production-sprint11-transition.test.mjs scripts/production-envelope.test.mjs scripts/production-review.test.mjs scripts/production-restore.test.mjs
# 24 passed before the additional explicit legacy/v3 restore test
node --test --test-name-pattern='aggregate|backup orders|backup records|Memberships|exact envelope|authenticated|signed version|cursor aggregate|Sprint 11 restore|all twelve' scripts/production-backup.test.mjs scripts/production-restore.test.mjs scripts/production-sprint11-transition.test.mjs scripts/production-review.test.mjs scripts/production-envelope.test.mjs
# 15 passed, including explicit legacy/v3 restore comparison
node --test --test-name-pattern='idempotent|signed|transport|envelope' scripts/production-pull.test.mjs
# 8 passed
```

An earlier combined invocation of those six affected files without name filters timed out at 120 seconds during the long pull tests (no failure reported before timeout); it is not a completed green run. The bounded filtered commands above completed. No broad `scripts/production*.test.mjs` command was run, and all backup/restore invocations here used synthetic runners, not live data.

### C — stop condition: unresolved deployment blocker

The **release-build bridge remains a deployment blocker**. Inspection of `production.mjs`, the closed candidate inventory and current custody/input machinery confirms the immutable operational candidate has no application source, while build still obtains Git HEAD/status and Compose context from that candidate root. Source-checkout mutation refuses. Adding a release-directory parameter or repeating Git/path checks would not stop same-user replacement during Docker consumption.

The historical review required separately authenticated read-only/content-addressed or descriptor-backed application release custody that pinned every authorized public build input through consumption, with canonical non-reparse authorized ancestry, exact clean full-SHA validation, private-path exclusion and project-wide lifecycle locking across config/candidate paths. That was not a safe bounded pathname-only change; the release bridge cycles below subsequently implemented the separate custody mechanism. Per the explicit stop condition, no bridge, manual Docker workaround, speculative update commands, candidate-source copy, or lock/config relaxation was implemented. At that historical checkpoint the accepted boundary was **verified source changes only, not a deployable Sprint 11 release**. No executable clean-Gitea → release-custody → candidate build/migrate/start Nora procedure existed then. The release bridge cycles below supersede that limitation; isolated/live acceptance is still pending.

Focused preservation check: `node --test scripts/production-candidate-binding.test.mjs scripts/production-round14-inputs.test.mjs` — **41 passed**, including manifest identity/drift, reparse/hardlink and pinned private-input tests. This is existing custody preservation evidence, not proof of a release bridge; no C RED→GREEN implementation or live Docker proof is claimed.

### Files and verification boundary

Cycle-3 changes: `src/PersistentWorkspace.tsx`, `tests/unread-ui.spec.ts`, `playwright.config.ts`; `scripts/production-{aggregates,backup,envelope,restore}.mjs`, their directly affected backup/envelope/restore/review/pull tests, `scripts/fixtures/{recovery,restore-runner}.mjs`, new `scripts/production-sprint11-{transition,docs}.test.mjs`; root/backend/deployment README files and this log. Other modified/untracked Sprint 11 files predate this cycle and were preserved.

`npm run build` passed. `node scripts/dotnet.mjs build backend/Nexus.Api/Nexus.Api.csproj` passed with **0 warnings/errors**. The repository-local EF command from cycle 2 passed with **no pending model changes** (existing EF tool 10.0.0/runtime 10.0.7 warning). No PowerShell/Python files changed, so no syntax checks were required. Documentation RED: `node --test scripts/production-sprint11-docs.test.mjs` — **5 failed** before boundary updates. GREEN: `node --test scripts/production-sprint11-docs.test.mjs scripts/production-round14-docs.test.mjs scripts/production-review-docs.test.mjs scripts/production-readme-boundary.test.mjs` — **16 passed**. `git diff --check` passed (only the pre-existing Identity.cs LF/CRLF informational warning); new cycle-3 untracked text was also checked explicitly.

The A/B source fixes are suitable for review/commit with this unresolved blocker explicitly recorded, not for declaring all Sprint 11 blockers closed. This tree is **not safe to deploy**. No independent cycle-3 acceptance or live release verification is implied.

## Authorized bounded source-correction cycle 4

Cycle 4 supersedes cycle 3's count-only schema identity and passive-cancellation race protection. Existing Sprint 11 work is preserved. No commit, merge, push, real database migration, live image build, real backup/restore or deployment occurred. The release-build bridge was not modified; Nora remains **not safe to deploy**.

### Exact authenticated schema identity

Metadata v3 now requires `aggregates.migrationIds`, the exact ordered twelve-element public EF migration ID sequence defined in `scripts/production-aggregates.mjs`, ending at `20261202023326_HumanConversationReadCursors`. A contract test independently compares it against all twelve public EF migration filenames. The drained aggregate SQL returns counts and ordered `MigrationId` values in one PostgreSQL statement/snapshot; the repeated capture and restore comparison include both. Exact metadata bytes, including the array, are authenticated by the existing detached signature. Count twelve alone is insufficient (the contract rejects count twelve alone). Missing, reordered, duplicate, unknown, divergent, extra, malformed, wrong-terminal and count/sequence disagreement refuse before publication or restore resource startup. Restored sequence drift also refuses. Cursor count mismatch protection and closed shapes remain mandatory; no fields are inferred.

Authenticated v2 retains its unchanged closed pre-Sprint-11 contract, including 1–11 migrations and no cursor count or migration identity array. It is not retroactively required to supply v3 identity and cannot claim Sprint 11. Public EF migration IDs are the only row-derived schema identity permitted: no application/private rows, secrets, credentials or host paths enter metadata or diagnostics. Synthetic producer tests verify private markers/path absence, failure messages remain generic, and SQL tests forbid private column/row selection.

RED: `node --test --test-name-pattern='authenticated migration identity' scripts/production-sprint11-transition.test.mjs` — **1 failed**, rejecting the required authenticated identity contract before implementation (`.local/cycle4-identity-red.log`).

GREEN:

```sh
node --test --test-name-pattern='migration identity|aggregate|backup orders|backup records|Memberships|exact envelope|authenticated|signed version|cursor aggregate|Sprint 11 restore|all twelve' scripts/production-backup.test.mjs scripts/production-restore.test.mjs scripts/production-sprint11-transition.test.mjs scripts/production-review.test.mjs scripts/production-envelope.test.mjs
```

**19 passed** (`.local/cycle4-schema-green.log`). These are synthetic backup/restore/envelope runners only, not real recovery operations.

### Synchronous modal/read generation fence

Modal ownership changes synchronously advance a monotonic read generation during render, before passive abort cleanup. Every home/history request captures it and checks current request identity, non-aborted signal, unchanged generation, no modal ownership and mounted/conversation lifetime before success, acknowledgement launch, purge, transport failure or session expiry. Acknowledgement responses/errors also check generation, request sequence, selection and lifetime. Closing cannot revive an older generation. Abort remains defense in depth; fresh normal home/history polling resumes after close. Drafts, focus, pending guards and server-authoritative unread semantics are preserved.

RED: `npx playwright test --config playwright.unread.config.ts --grep 'generation fence New topic history held 200'` — **1 failed**, stale hidden history visibly entered the timeline (`.local/cycle4-modal-red.log`). The tests deliberately disable transport abort to causally exercise logical fencing independently of passive cleanup.

Initial GREEN: `npx playwright test --config playwright.unread.config.ts` — **110 passed** (`.local/cycle4-unread-green.log`): ten preserved unread cases; eighty home/history cases (all five dialogs × both read sources × held 200/401/403/500 × settlement while owned or after close); twenty held acknowledgement cases across all five dialogs. The five dialogs are New Topic, New Message, Manage Agents, Review and Add Human. The home/history cases require no hidden timeline mutation, acknowledgement, purge or connection/session change while owned, then successful visible post-close reload and retained drafts. The original acknowledgement cases released stale requests while owned and used a different newest message after close; they did **not** prove same-message acknowledgement independence while stale work remained pending. That acceptance gap and collision are corrected below. This does not claim all administrative requests stop: each modal retains its own API behavior.

The first matrix run passed 32 cases then timed out because the Add Human test incorrectly looked for a Close button; its actual Cancel control was used in the corrected final run. This was a test-selector correction, not a product relaxation.

```sh
npx playwright test --config playwright.config.ts tests/direct-ui.spec.ts tests/direct-corrections.spec.ts tests/live-ui.spec.ts --grep 'new message dialog|new topic dialog|topic creation|topics validate|picker posts'
```

**7 passed** (`.local/cycle4-dialog-green.log`), preserving the directly affected Topic/Message focus, pending closure, retry, draft and recipient cases. No live journeys or broad UI suite ran.

### Cycle-4 acceptance correction — acknowledgement generation collision

This is a directly scoped correction within authorized cycle 4, not another remediation cycle. `pendingAcks` now keys each in-flight identity by read/modal generation plus conversation/message. Same-generation duplicates still share one identity; stale generations cannot block fresh requests, and each `finally` deletes only its own generation's key. Existing monotonic sequence, current-generation, selection, lifetime, server-confirmed badge and 401/403/404 guards are unchanged. The release-build bridge was not touched.

The corrected twenty-case acknowledgement-fence matrix (five dialogs × stale 200/401/403/500) holds the pre-dialog `main-last` acknowledgement through open and close. The fresh post-close home load returns the **same** `main-last`; a second acknowledgement must start while stale work is still held. Two visible history loads while the fresh acknowledgement is held prove same-generation in-flight suppression and unchanged unconfirmed badge. Fresh success confirms zero unread **before** stale release. Stale success returns a deliberately different cursor and nine unread; stale errors use the parameterized status. Two further visible history turns require the confirmed badge, loaded history and connected workspace to remain intact with exactly two acknowledgements (also detecting stale cursor overwrite), without another home poll. No hidden modal reads or acknowledgements occur.

RED → GREEN command (with `PLAYWRIGHT_BROWSERS_PATH=C:/Nexus/.browsers`):

```sh
node node_modules/playwright/cli.js test --config playwright.unread.config.ts --grep 'acknowledgement fence' --max-failures=1
# RED: 1 failed, 19 not run; fresh home returned, but acknowledgement count stayed 1 instead of 2.
node node_modules/playwright/cli.js test --config playwright.unread.config.ts --grep 'acknowledgement fence|stale acknowledgement cleanup'
# GREEN: 21 passed.
```

Logs: `.local/cycle4-ack-collision-{red,green}.log` and `.local/cycle4-ack-cleanup-green.log`. The twenty-case matrix proves fresh same-message acknowledgement can start and complete while a stale generation remains held across all five dialogs and stale 200/401/403/500 outcomes. The additional causal case settles stale cleanup while the fresh same-generation acknowledgement is still pending, triggers duplicate history loads, and proves the count remains exactly two before fresh confirmation; a later reload remains suppressed by the confirmed cursor. The directly relevant existing modal/unread subset used the cycle-3 canonical command above (same four spec files and name filter): **17 passed** (`.local/cycle4-ack-collision-subset.log`). No eighty-case home/history matrix, live tests, backend tests or broad production suite was rerun for this correction.

Correction checks: `npm run build` **passed** (`.local/cycle4-ack-collision-build.log`); `node --test scripts/production-sprint11-docs.test.mjs` **6 passed** (`.local/cycle4-ack-collision-docs.log`); `git diff --check` **passed** (informational LF/CRLF warnings only). Only `src/PersistentWorkspace.tsx`, `tests/unread-ui.spec.ts`, and this log changed for the correction; all other work was preserved. The implementation and focused evidence are ready for independent commit review; no commit was made. Nora remains unsafe to deploy because of the separate documented release-build bridge blocker.

### Documentation, builds and source boundary

Documentation RED: `node --test scripts/production-sprint11-docs.test.mjs` — **1 failed, 5 passed**, missing cycle-4 identity wording in this log (`.local/cycle4-docs-red.log`). GREEN: `node --test scripts/production-sprint11-docs.test.mjs scripts/production-round14-docs.test.mjs scripts/production-review-docs.test.mjs scripts/production-readme-boundary.test.mjs` — **17 passed** (`.local/cycle4-docs-green.log`). `git diff --check` passed, with informational LF/CRLF warnings only; cycle-4 untracked text was also whitespace-checked.

`npm run build` passed. `node scripts/dotnet.mjs build backend/Nexus.Api/Nexus.Api.csproj` passed with **0 warnings/errors**. The local EF command from cycle 2 again reported **no pending model changes**, with the existing tool 10.0.0/runtime 10.0.7 warning (`.local/cycle4-{frontend-build,api-build,ef}.log`).

Cycle-4 files: `src/PersistentWorkspace.tsx`, `tests/unread-ui.spec.ts`, `scripts/production-aggregates.mjs`, `scripts/production-restore.mjs`, `scripts/production-backup.test.mjs`, `scripts/production-restore.test.mjs`, `scripts/production-sprint11-transition.test.mjs`, `scripts/production-sprint11-docs.test.mjs`, `scripts/fixtures/recovery.mjs`, new `scripts/fixtures/sprint11-identity.mjs`, `deployment/README.md`, and this log. Other pre-existing modified/untracked files were preserved.

The two authorized source findings are resolved. Independent acceptance found no blocker, significant, minor, or optional source finding in the final acknowledgement correction; the source was committed as `d5cadeedd7b030273ca6c40b97cfb9593dc5a382`. At that historical checkpoint the release-build bridge was unresolved. The bridge implementation below supersedes that source limitation; Nora remains not deployed for Sprint 11, pending independent isolated/live acceptance. No merge, main-branch publication, real migration, image build, or deployment is implied.

## Deployment enablement cycle 1 — immutable application release bridge

This separately authorized cycle starts from source-acceptance commit `b0f623d6c090441a934c104f5b7031f77a71ef1b` on `sprint-11-release-build-bridge`. It supersedes the historical statements above that no executable bridge existed. The **immutable application release bridge** is now implemented for independent security/correctness review; **live acceptance remains blocked**. Sprint 11 is **not safe to deploy** until independent candidate/build/backup/migration/deployment acceptance. No live host operation occurred. No SSH, credentials/vault, real database/backup, candidate installation on a live host, live image build, commit, merge or push was performed. Public registration remains false. Application/API/frontend source was not changed, so no compile builds or application/backend/UI/live suites were run.

### Implementation and custody

- Release v1 is canonical bounded JSON from exact SHA-1 Git objects, bound by SHA-256 directory/marker/manifest identity. Construction requires exact expected full HEAD and clean index/worktree (including untracked files), and refuses assume-unchanged/skip-worktree flags. Git fsmonitor/untracked-cache shortcuts and replacement objects are disabled. Raw public commit, blobs and recursive Git trees are independently rehashed. Unsupported modes, symlinks/submodules, hardlinks, unsafe/case-alias paths, forbidden private/generated paths and size/count/depth limits refuse. No worktree source bytes, history, untracked/ignored data or private config is copied.
- Installed release inventory is exactly `RELEASE_ID`, `MANIFEST.sha256`, `RELEASE.json`; existing incomplete/mismatched state is never repaired. Construction, packaging, empty-staging installation, verification and idempotence are distinct from operational-candidate custody. Existing read-only custody enforcement is reused, with its runtime modules included in the candidate inventory.
- The candidate acquires its existing resident project lock before release verification and before the first Docker call. The full verified release stays in memory; deterministic ustar bytes feed both direct Docker builds over stdin, with exact tags/arguments/Dockerfiles and `--pull=false`. The executor retains no release/source pathname. Required inputs include the Sprint 11 migration. Replacing release JSON after verification cannot change consumed bytes. OCI revisions/image IDs are inspected; only public identities and fixed stage diagnostics are emitted. No Compose build, source Git command or failure-driven live-stack action occurs.
- Release custody is symmetrically excluded from candidate, operational/private/config/secret/lock custody. Alternate candidate/config/release paths still contend on the same resident project lock. Migrate/start inspect exact local images before maintenance and every `up`, including migration, has `--no-build`.
- Root/backend/deployment README boundaries now distinguish implementation from live completion. Deployment README provides the clean Gitea main → release package → new candidate package → independent trusted installer → separate `/srv/nexus/releases/<id>` → candidate build → existing approved backup/quiesce/migrate/start/smoke/rollback procedure. The historical dirty-build acceptance runner refuses before allocating secrets/resources; it is not a bridge bypass or current live evidence.

### Exact RED→GREEN evidence (ignored `.local` logs)

Initial vertical contract runs for release lifecycle, tar and build each failed **0 pass / 1 fail** on the intentionally absent corresponding implementation module: `bridge-release-red.log`, `bridge-tar-red.log`, `bridge-build-red.log`. Their initial GREEN runs were respectively **3/3**, **2/2**, **3/3**, before adding the later focused cases. This is import-level initial RED evidence, not a claim that each final case separately failed before implementation.

Additional behavioral RED→GREEN slices:

| Slice | RED | GREEN evidence |
| --- | --- | --- |
| Forbidden tracked cache/private paths | Missing expected exception for `.cache/input`, 0/1 | `bridge-bounds-green.log`, 4/4 at that stage |
| Hidden dirty index flags | Missing expected exception for assume-unchanged, 0/1 | `bridge-index-green.log`, 1/1; skip-worktree also covered |
| Tar directory bound | 2 passed / 1 failed: excessive required directories accepted | `bridge-tar-bounds-green.log`, 3/3 at that stage; decoded total also refuses |
| Safe CLI diagnostics | 0/1: expected public API build-failure stage missing | `bridge-diagnostic-green.log`, 1/1; native resident lock, failed Docker, no success/stack actions and subsequent successful replacement test |
| Known credential filenames | Missing expected exception for `.git-credentials`, 0/1 (`bridge-private-paths-red.log`) | Final focused GREEN below |
| Current docs boundary | 1 passed / 6 failed (`bridge-docs-red.log`) | `bridge-docs-green.log`, 18/18 across four relevant docs suites |

Final bounded commands:

```sh
node --test scripts/production-release.test.mjs scripts/production-release-tar.test.mjs scripts/production-release-build.test.mjs scripts/production-round12.test.mjs scripts/production-round14-builder.test.mjs scripts/production-round13-global.test.mjs scripts/production-sprint11-docs.test.mjs scripts/production-round14-docs.test.mjs scripts/production-readme-boundary.test.mjs scripts/production-review-docs.test.mjs
node --test --test-name-pattern='start and standalone' scripts/production-corrections.test.mjs
```

Final results: **54/54** and **1/1**, no skips, recorded in `.local/bridge-focused-green.log` and `.local/bridge-migrate-green.log`. Coverage includes independent tar parsing, exact Git/tree/blob/commit identity, canonical mutation/limits, dirty/untracked/wrong-commit/index-flag refusal, SHA-256 Git-format refusal, executable modes, unsupported Git symlink/gitlink modes, hardlink/junction ancestry, closed read-only installed inventories, malformed empty-staging transport, stdin byte identity, release replacement, wrong tags/arguments/revisions, Docker failure, helper death gates before/after mutations, native alternate-path lock contention, no-build migration/start and candidate transport/inventory. CLI tests use fake Docker only; no Docker images were built. Native helper/custody integration was exercised on Windows; native Linux execution was not claimed or newly exercised.

### Changed files, cleanup and review boundary

New files:
- `scripts/production-release.mjs`
- `scripts/production-release-tar.mjs`
- `scripts/production-release-build.mjs`
- `scripts/production-release.test.mjs`
- `scripts/production-release-tar.test.mjs`
- `scripts/production-release-build.test.mjs`
- `scripts/fixtures/release-build-preload.mjs`

Modified files:
- `scripts/production.mjs`
- `scripts/production-lifecycle-options.mjs`
- `scripts/production-operations.mjs`
- `scripts/production-operation-outcome.mjs`
- `scripts/production-candidate-inventory.mjs`
- `scripts/production-corrections.test.mjs`
- `scripts/production-round12.test.mjs`
- `scripts/production-round13-global.test.mjs`
- `scripts/production-round14-builder.test.mjs`
- `scripts/production-sprint11-docs.test.mjs`
- `scripts/test-production.mjs`
- `README.md`, `backend/README.md`, `deployment/README.md`, this Sprint 11 log.

All new/reused builder and lock fixtures for this run stayed under ignored repository-local `.local/release-bridge-tests`; synthetic read-only installs were relaxed only for teardown and removed. Only ignored evidence logs remain. `git diff --check` and whitespace checks for the explicit seven-file untracked inventory passed (informational LF/CRLF warnings only); inventory is `.local/bridge-untracked-inventory.log`. No secrets scan was run. No live host operation occurred.

Per the brief, speculative same-privilege hostile-code/namespace/direct-Docker hardening remains deferred; no release-binding, verified-byte-consumption, custody/lock or no-build blocker is intentionally deferred. Replacement of the retired broad live acceptance harness and actual live approvals/operations are outside this focused tooling implementation. Source is suitable for independent security/correctness review, not a claim of independent acceptance, Nora deployment or Sprint 11 completion.

## Release bridge remediation — cycle 2 of maximum 3

Cycle-1 work is preserved on `sprint-11-release-build-bridge`. This is repository-only deployment-enablement remediation of the independent review findings, **not deployed** and not deployment approval. No SSH/scp, credentials, Nora access, real data/backup, live Docker build, commit, merge or push occurred. Executable transfer/installation commands below are documentation only; all newly installed synthetic candidates/releases/receipts remained inside ignored `.local/release-bridge-tests`.

### Changes and causal coverage

- **A:** `construct` authenticates canonical source/custody paths and refuses equality or containment in either direction before any Git read or install. Tests create actual ignored `releases`, `.local`, ignored child and `.git` custody (including a `.git` child), inverse containment and junction aliases. An injected Git runner records zero calls; inventories remain unchanged. Existing single-link/reparse checks remain.
- **B:** Added `scripts/production-build-receipt.mjs`: exact canonical closed public JSON with SHA-256 directory/marker/manifest, bounded exact inventory, protected read-only single-link custody, deterministic no-clobber publication, replacement/ancestry checks and no private paths. Build supplies and verifies explicit revision/release/candidate/role labels for both exact IDs before publishing one completed receipt; partial frontend failure after API success publishes none and later start refuses. Receipt custody is explicit and separate from operational/private/release/source custody. Git ancestry and nonreceipt subtrees refuse without Git execution. The synthetic CLI preload ignores only the enclosing harness checkout to satisfy the mandated ignored-local-only test boundary; it still refuses nested synthetic source Git custody.
- **B/global:** Host-wide native image namespace identity has no user/project/candidate/config/release/receipt-path component. Acquisition order is always global then project, retained through build/publication or receipt verification/Compose consumption; cleanup is reverse order and preserves primary errors. Different supported projects and alternate candidate/config/private custody paths contend. Both helpers gate mutations; CLI tests kill each helper independently. Explicit existing recovery tooling accepts the reserved global key with exact confirmation, without Docker activity.
- **B/consumption:** Migrate/start require exact receipt path, authenticate candidate/commit/release/pair and inspect immutable IDs/labels before first stack mutation. Compose consumes an exact in-memory JSON override via stdin `-f -`, never an override pathname. All up steps include `--no-build --pull never`. The fixture replaces tags after inspection and emulates exact local ID resolution/deletion. Receipt replacement, absent ID, forged labels, wrong receipt provenance and lock/helper failures suppress success. Backup accepts exact-ID `Config.Image` only when equal to `container.Image`, retains public tags/commit and existing service/revision/backup/restore checks; a full stubbed producer test verifies signed public metadata and rejects ID/revision mismatch before publication.
- **C:** Installed, manifest-bound read-only candidates invoke actual `production.mjs build`, `migrate` and `start` through the explicit test-only preload. Only Docker is faked; Windows custody/resident helpers are real. CLI tests assert pre-mutation receipt/ID checks, exact stdin bytes, no mutable override path, no Git/Compose build/pull/implicit build, no completed receipt on partial build, alternate-project exclusion and no success on failure. Source-text inventory checks remain supplementary.
- **D:** `deployment/release-bridge-procedure.md` replaces the POSIX-only Reeba sketch with exact PowerShell fetch/switch/clean/full-commit checks, construct/verify/package, bounded two-package staging, SHA-256/ID verification and variable-safe scp. Bash specifies approved Nora roots, independent bootstrap closure, protected install/verify, validated variables, receipt capture/verification and exact receipt migrate/start. PowerShell AST and Bash syntax are parsed without executing operations. Older authoritative mutable-tag/no-receipt examples were removed; historical missing-bridge statements are past-tense/superseded. Live/isolated acceptance is still pending.

### RED → GREEN evidence (focused only)

Initial causal RED commands:

```sh
node --test --test-name-pattern='containment before' scripts/production-release.test.mjs
node --test scripts/production-cycle2.test.mjs
```

`.local/cycle2-overlap-red.log`: missing expected rejection before installation. `.local/cycle2-receipt-red.log`: every-up test failed because `--pull never` was absent. The containment and migration changes made these green.

Additional explicit regression probes temporarily reintroduced the old revision-label/tag-only inspection, tag-only runtime audit, tag consumption, project-derived image exclusion, or POSIX Reeba assignment, respectively. Each focused test failed causally; each probe was reverted before the final green run. These are regression-baseline probes, not a claim that all tests were written before all implementation changes:

```sh
node --test --test-name-pattern='exact receipt authorizes' scripts/production-cycle2.test.mjs
node --test --test-name-pattern='cycle2 backup accepts' scripts/production-backup.test.mjs
node --test --test-name-pattern='installed read-only' scripts/production-release-build.test.mjs
node --test --test-name-pattern='CLI holds native resident locks' scripts/production-release-build.test.mjs
node --test scripts/production-cycle2-docs.test.mjs
```

RED logs: `.local/cycle2-provenance-red.log` (matching revision without receipt accepted), `.local/cycle2-audit-red.log` (valid exact-ID runtime rejected), `.local/cycle2-cli-consumption-red.log` (retagged images changed tag consumption), `.local/cycle2-global-red.log` (different project's CLI build incorrectly succeeded while owner retained exclusion), `.local/cycle2-docs-red.log` (POSIX assignment refused). An early installed-CLI harness iteration also corrected its expected generic lock-held diagnostic; that assertion mismatch is not counted as a product-blocker RED.

Final focused GREEN command:

```sh
node --test --test-concurrency=1 scripts/production-release.test.mjs scripts/production-release-tar.test.mjs scripts/production-release-build.test.mjs scripts/production-cycle2.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-sprint11-docs.test.mjs scripts/production-backup.test.mjs scripts/production-round13-global.test.mjs scripts/production-round14-lifetime.test.mjs scripts/production-round14-builder.test.mjs scripts/production-corrections.test.mjs
```

Result: **93 tests, 89 passed, 4 existing Linux-only helper cases skipped, 0 failed**, `.local/cycle2-final-focused.log`. The skipped cases are real-Linux production-env replacement/in-place mutation at config/stop; Windows native fixture coverage is not Linux acceptance. POSIX helper syntax was compiled without execution using `python -c "from pathlib import Path; compile(Path('scripts/posix-operation-lock.py').read_text(), 'scripts/posix-operation-lock.py', 'exec'); print('POSIX helper syntax OK')"`.

After removing the remaining stale example shapes, documentation regression GREEN:

```sh
node --test scripts/production-cycle2-docs.test.mjs scripts/production-sprint11-docs.test.mjs scripts/production-round14-docs.test.mjs scripts/production-readme-boundary.test.mjs scripts/production-review-docs.test.mjs
```

Result: **20/20**, `.local/cycle2-docs-green.log`. No broad application/frontend/backend/Playwright/live suite was run.

### Safety inventory and remaining acceptance

`git diff --check` passed (informational LF/CRLF warnings only), recorded in `.local/cycle2-diff-check.log`. `git ls-files --others --exclude-standard` explicitly inventoried **11** untracked public repository files in `.local/cycle2-untracked-inventory.log`: the seven preserved cycle-1 additions plus the receipt module, two cycle-2 tests and the executable procedure. `python .local/cycle2-safety-scan.py` checked all tracked added lines and every inventoried untracked file: **zero high-signal credential/private-key findings and zero untracked whitespace findings**, `.local/cycle2-secret-scan.log`. The scan reports locations/counts, never matching bytes; it does not read private ignored custody. No real candidate was installed outside ignored `.local`.

**Source is ready for the final independent security/correctness review, not deployment approval.** Native Linux/helper and real isolated Docker/Compose acceptance (including exact-ID stdin consumption), independently rebuilt/approved candidate/release, backup/producer transition and separately authorized Nora migration/deployment/live smoke/rollback acceptance remain pending. Sprint 11 is not deployed and not claimed complete.

## Release bridge remediation — cycle 3 of maximum 3

Repository-only on `sprint-11-release-build-bridge`; cycles 1–2 above are preserved historical evidence, not final acceptance of this pass. No SSH, Nora access, credentials, real data/backup, live images, commit, merge or push. No application/Playwright suite.

### Implemented remediation

- Global image/project acquisition now first binds one fixed OS-account durable state root, independent of all installation/config/project/release/receipt custody. Linux uses the real passwd home; Windows uses the LocalApplicationData known folder. Production argv/config/environment cannot supply the direct-unit root/namespace seam. Existing global-key `recover-operation-lock` confirmation now routes to this same fixed root, reusing resident native semaphore/socket, process-start identity and handle-relative stale-lock recovery. Private roots are never logged.
- Completed receipts stage fsynced bytes and public owner metadata in private same-filesystem siblings, verify protected complete bytes, then publish with no-clobber rename (Linux requires `renameat2`, without fallback). Exceptions clean only recorded owned identities and preserve primary plus cleanup uncertainty. Crashes do not enter final inventory or block an exact retry. At 32 stage names new staging refuses; explicit `production-receipt-stage.mjs` retirement holds the canonical global lock, requires exact leaf confirmation and positive original PID/start absence, and preserves malformed/live/populated state.
- Installed CLI tests use bounded asynchronous run-owned launchers, record PID/start identity, kill the exact tree only, await close/output, and clean exact read-only fixtures in `finally`. Unit/global tests use unique direct-API namespaces; the full bridge command is serial. A forced timeout after both helpers acquire proves their absence, explicit recovery of exact owned evidence and an immediate successful second build.
- Runbook is split into Nora pre-transfer (empty private stage/public ready marker), Reeba exact-two-file transfer, and Nora post-transfer (single-link regular files, hashes/IDs, install/verify, success-only exact stage cleanup). Behavioral adapters execute real Bash control flow/inventory/hashing and PowerShell transfer arguments; only Git Bash's NTFS private-mode query and installation/transport commands are adapted. Native Linux permissions remain pending.

### Causal RED → GREEN and lifecycle observations

`node --test --test-concurrency=1 scripts/production-cycle3-receipt.test.mjs` initially failed **1/2** with missing expected boundary exception against direct-final installation (`.local/cycle3-receipt-red.log`); staged-boundary tests then passed. Later cases include actual abrupt installer exit, concurrent convergence, empty-final no-clobber, live/malformed retirement refusal and cleanup uncertainty preservation.

The global regression probe temporarily restored custody-local image acquisition, then ran `node --test --test-concurrency=1 --test-name-pattern='dead global owner' scripts/production-cycle3-global.test.mjs`: **0 passed, 1 failed, 1 Linux skip**, missing expected live-owner recovery refusal (`.local/cycle3-global-red.log`). Probe reverted. The restored implementation tests owner death from synthetic custody A, alternate project/candidate/config B refusing durable evidence, exact recovery and B success, plus malformed state and argv/environment non-redirection.

The runbook regression probe temporarily restored the old requirement for two packages in pre-transfer, then ran `node --test scripts/production-cycle3-runbook.test.mjs`: **0 passed, 1 failed** (`.local/cycle3-runbook-red.log`); probe reverted. The behavioral test also verifies premature post-transfer, corrupt hashes and unexpected inventory retain staging.

The first installed harness run exposed a fast-exit identity-query race (**1 passed, 1 failed**, `.local/cycle3-installed-first.log`), corrected by draining already-exited child pipes. A subsequent outer 300-second harness budget expired during the second long test; an OS process audit proved zero remaining helpers/CLI processes and only the exact recorded run-owned `build-WAFrQl` synthetic fixture was relaxed/removed. This is recorded as a failed validation attempt, not hidden green evidence. With a sufficient outer budget, the exact installed-build, migrate/start and forced-timeout regression command passed **3/3**, no skips (`.local/cycle3-installed-green.log`, 389967.621 ms). The two original installed tests themselves passed from zero-state baseline. The forced-timeout regression is new coverage, not a claim of a pre-change causal RED for every lifecycle failure mode.

### Final focused validation

The one full bridge-focused command was run sequentially, with zero current-run state verified first (`.local/cycle3-state-before.log`):

```sh
node --test --test-concurrency=1 scripts/production-release.test.mjs scripts/production-release-tar.test.mjs scripts/production-release-build.test.mjs scripts/production-cycle2.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-cycle3-global.test.mjs scripts/production-cycle3-receipt.test.mjs scripts/production-cycle3-runbook.test.mjs scripts/production-sprint11-docs.test.mjs scripts/production-backup.test.mjs scripts/production-round12.test.mjs scripts/production-round13-global.test.mjs scripts/production-round14-lifetime.test.mjs scripts/production-round14-builder.test.mjs scripts/production-corrections.test.mjs scripts/production-round14-docs.test.mjs scripts/production-readme-boundary.test.mjs scripts/production-review-docs.test.mjs
```

Result: **133 tests, 125 passed, 3 failed, 5 skipped**, 603056.3731 ms (`.local/cycle3-final-focused.log`). All three failures were stale Round-12 build/migrate/start option fixtures missing cycle-2 mandatory receipt arguments; these fixtures were corrected without weakening production parsing. The correction-only command `node --test --test-concurrency=1 scripts/production-round12.test.mjs` then passed **17/17**, no skips (`.local/cycle3-round12-correction-green.log`). **The full command was not repeated**, respecting the one-full-run boundary; the combined evidence is not represented as a green full rerun. The five skips are four existing real-Linux backup/env-helper cases and the new Linux global-owner/death/recovery case, all retained for later Linux execution.

The complete run passed both installed build and migrate/start cases, forced-timeout cleanup/retry, global death/alternate custody/recovery, receipt boundary/abrupt/concurrent/no-clobber/retirement, release/tar/build, backup compatibility and runbook behavior. Before/after audits prove zero current-run helpers, project/global locks, fixture children and stages in the isolated namespaces. Two unrelated preexisting historical lifetime fixture roots under `artifacts/` were detected, inventoried by identity and preserved unchanged; no claim is made that historical artifacts globally are empty. Current lifetime fixtures were moved into the isolated `.local/release-bridge-tests` namespace. No foreign process or custody was killed/deleted. The native helper process audit had zero matches; no concurrent reviewer/test process was used.

Syntax checks passed for **37 changed/new JS modules**, the Python helper and **2 PowerShell files** (`.local/cycle3-syntax.log`); behavioral docs tests also parse the Bash/PowerShell blocks. `git diff --check` passed. The explicit inventory contains **19 untracked public repository files**, preserving prior additions; the added-line/untracked scan reports **zero high-signal credential/private-key findings and zero untracked whitespace findings**. Evidence: `.local/cycle3-diff-check.log`, `.local/cycle3-untracked-inventory.log` and `.local/cycle3-secret-scan.log`. The corrected Round-12 JS file also passed `node --check` after its narrow rerun.

**Not safe to claim final independent acceptance:** the only full-run result contains three failures, despite the subsequent narrow fixture correction passing. Independent review must evaluate the code and evidence rather than infer a green full rerun. Native Linux/helper, real isolated Docker/Compose, independently rebuilt candidate/release, backup/producer transition and separately authorized Nora deployment/live smoke/rollback acceptance remain pending. No live operation, commit, merge or push occurred.

## Release bridge remediation — owner-authorized bounded cycle 4

Cameron authorized this additional cycle after cycles 1–3; their changes and evidence above are preserved. Work remained repository-only on `sprint-11-release-build-bridge`. No SSH/Nora access, credential use, real data/backup, live images, commit, merge or push. No application/backend/UI/browser suite ran.

### Four corrections

- Linux identity, receipt no-replace publication, receipt/candidate ACL inspection and the resident lock helper share fixed `/usr/bin/python3` validation. The fixed invocation path may be a trusted regular file or a root-owned fixed symlink directly resolving to a fully validated absolute canonical regular target (including the distro-relative `python3.14` link). The target must be root-owned, executable for all, without special bits or group/other write; fixed-path and resolved-target ancestry must be canonical, non-symlink, root-owned and not group/other writable. Missing/dangling metadata, relative/noncanonical realpath results, untrusted ownership/modes and symlink chains refuse. No production argv/env/config interpreter selection exists; spawning still uses exactly `/usr/bin/python3`. Account home comes from passwd for matching real/effective UID, with canonical directory/result validation and generic diagnostics. Native Nora acceptance reproduced the former blanket symlink refusal; this narrow correction does not require replacing the distro-managed link. Deployment remains blocked pending rerun of native Linux/real Docker isolated acceptance; metadata seam tests are not native acceptance.
- Ordinary unit locks keep random namespaces. A new serial exact-production-native acceptance test redirects only synthetic durable custody through a direct API seam. It inspects real production evidence/native ownership before mutation, asserts the helper production-branch marker and actual reserved native object, proves live exclusion/recovery refusal, exact tree death, retained durable evidence blocking alternate project custody, reviewed recovery and reacquisition. Production CLI redirection attempts refuse before locking. Final cleanup removes only the unique test fixture after exact owner/helper absence.
- Live receipt custody is audited during installation and every bind/verify/retire: canonical non-reparse ancestry, private current-account root and staging parent, trusted non-writable higher ancestry, no Linux POSIX ACL aliases, protected exact Windows ACL policy, and immutable/read-only finals. Root/staging parent stay private writable; finals remain Linux 0500/0400 or Windows protected read/execute with SYSTEM/Administrators administrative control. Bound identities reject replacement. A test-only loader excludes enclosing harness ancestors only after auditing the actual synthetic root/parent; it is excluded from installed inventory. Existing receipt fixtures explicitly establish private synthetic custody rather than relying on inherited checkout ACLs.
- Retirement now uses `finishOperation`: the original retirement error/classification remains primary, release uncertainty remains secondary, and either prevents success. Tests assert all operation/release combinations, exact error order/classification, cleanup diagnostics and no success output on uncertainty.

### Causal RED → GREEN evidence

Exact new-test commands (run from `C:/Nexus`):

```text
node --test scripts/production-cycle4-interpreter.test.mjs
node --test --test-concurrency=1 scripts/production-cycle4-global.test.mjs
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle4-security.test.mjs
node --test scripts/production-cycle4-docs.test.mjs
```

Interpreter RED: missing fixed validator (`.local/bridge-cycle4-interpreter-red.log`); subsequent metadata/result seam tests GREEN. Real Linux PATH/HOME/XDG poisoning, fixed-helper home resolution and no-replace tests are present but **not executed on this Windows host**. Global initial RED rejected the missing exact-namespace seam; a second causal control temporarily routed the exact key through the old nonproduction native branch: `.local/bridge-cycle4-native-branch-red.log` fails specifically **Production-only native branch not reached**. Restoring the reserved branch makes the same test GREEN; source-text search is not the oracle.

Security initial harness iterations encountered PowerShell privilege/protection-array issues; these are **not counted as causal product RED**. The corrected `.local/bridge-cycle4-causal-security-red.log` uses a temporarily omitted custody audit and the former plain `finally` release: **3 failures**, specifically accepted broad root/extra read ACL and lost primary error on dual failure. Restoring the custody audit/outcome pattern makes those exact cases GREEN. Temporary controls are removed. Docs RED identified the absent interpreter/custody contract (`.local/bridge-cycle4-docs-red.log`), then GREEN after the runbook correction.

Combined targeted GREEN command:

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle4-security.test.mjs scripts/production-cycle4-interpreter.test.mjs scripts/production-cycle4-global.test.mjs scripts/production-cycle4-docs.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-cycle3-runbook.test.mjs scripts/production-sprint11-docs.test.mjs
```

**27 tests: 23 passed, 0 failed, 4 explicit skips**, `.local/bridge-cycle4-targeted-green.log`. The skips are three Linux cases and Windows foreign-owner reassignment (token returns 1307; privileged acceptance required). Real Windows broad read/write ACL, inheritance, writable-final and junction tests passed. Linux owner reassignment runs when privileged; Linux ACL acceptance requires `setfacl`.

Receipt/atomicity targeted command `node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle3-receipt.test.mjs scripts/production-cycle2.test.mjs` passed 10/11 initially; abrupt-child test exposed a test-loader Windows file-URL issue, then `node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-name-pattern='abrupt installer' scripts/production-cycle3-receipt.test.mjs` passed after correction. The full closeout below subsequently passes both complete files.

Installed-candidate targeted command `node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-release-build.test.mjs` passed its first three cases, then the external 600-second command timeout interrupted it. Exact recorded owner/helper absence was positively verified before removing only `build-IcBKeu` synthetic custody (`.local/bridge-cycle4-timeout-cleanup.log`). No foreign process was killed. The remaining focused command passed:

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 --test-name-pattern='timed-out installed|alternate candidate|migration/start preflight|wrong commit/tag|closed build option' scripts/production-release-build.test.mjs
```

Evidence: `.local/bridge-cycle4-installed-first.log`, `.local/bridge-cycle4-installed-remainder-green.log`. An initial closeout preflight audit matched its own inspection command; it was corrected to exclude its own PID **before any closeout tests started**.

### Single sequential bridge-focused closeout

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle4-interpreter.test.mjs scripts/production-cycle4-global.test.mjs scripts/production-cycle4-security.test.mjs scripts/production-cycle4-docs.test.mjs scripts/production-release.test.mjs scripts/production-release-tar.test.mjs scripts/production-release-build.test.mjs scripts/production-cycle2.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-cycle3-global.test.mjs scripts/production-cycle3-receipt.test.mjs scripts/production-cycle3-runbook.test.mjs scripts/production-sprint11-docs.test.mjs scripts/production-round14-custody.test.mjs
```

**64 tests: 59 passed, 0 failed, 5 skipped**, 760343.5843 ms, `.local/bridge-cycle4-closeout.log`. Four skips are Linux-only (including the preserved cycle-3 global case); one is privileged Windows foreign-owner reassignment. This single complete run is GREEN; it is not native Linux or real Docker acceptance. Docker remains stubbed in installed-candidate tests; native Windows helpers/ACLs are real.

Before/after commands `node .local/bridge-cycle4-state-audit.mjs` and `node .local/cycle3-state-audit.mjs after` passed (`.local/bridge-cycle4-closeout-before.log`, `.local/bridge-cycle4-closeout-after.log`): **zero current-run helpers, project/global locks, fixture children or receipt stages**. Empty ignored namespace parents remain. Two unrelated historical artifact roots retain their prior identities and were not swept. No claim is made that all historical artifacts globally are empty.

Syntax: `node --check` on **21 cycle-4 affected JS files**, Python `ast.parse` on `scripts/posix-operation-lock.py` (no pycache), and PowerShell `Parser.ParseFile` on `scripts/windows-operation-lock.ps1` passed (`.local/bridge-cycle4-syntax.log`). Native tests also compile the helper's C# and docs tests parse PowerShell/Bash blocks. `git diff --check`, explicit `git ls-files --others --exclude-standard` inventory and tracked-added/untracked high-signal secret/whitespace scan passed: **27 explicit untracked public files, zero high-signal credential/private-key findings, zero untracked whitespace findings**. Evidence: `.local/bridge-cycle4-diff-check.log`, `.local/bridge-cycle4-untracked-inventory.log`, `.local/bridge-cycle4-secret-scan.log`. After this log update, only the affected documentation tests were rerun: `node --test --test-concurrency=1 scripts/production-cycle4-docs.test.mjs scripts/production-sprint11-docs.test.mjs`, **8/8 passed** (`.local/bridge-cycle4-log-docs-green.log`); the bridge closeout was not repeated.

**Source independently accepted and committed**, but **not safe to deploy**. Bridge commit: `44221e310716fcc74b414d86a007ffc518f9eb85`. Remaining gates, in order: **native Linux/real Docker isolated acceptance** (including the fixed regular interpreter contract, real helper/PATH/receipt mode/ACL tests, independent candidate/release rebuild and privileged Windows owner-mismatch check) **→ separately approved live backup/migration/deployment** with producer-transition, smoke and rollback evidence. No live operation occurred in source implementation.

## Cycle 4 scoped acceptance correction — atomic release and real bootstrap

This is a correction within the owner-authorized final cycle, not a new remediation cycle. All prior bridge work is preserved. The runtime/Git matrix distinguishes feature source commit `d5cadeedd7b030273ca6c40b97cfb9593dc5a382`, source acceptance docs commit `b0f623d6c090441a934c104f5b7031f77a71ef1b`, and bridge commit `44221e310716fcc74b414d86a007ffc518f9eb85`. Nora remains on the accepted old application image; no deployment is implied.

### RED → GREEN

- **Atomic application release:** `.local/cycle4-acceptance-release-red.log` records the new boundary test failing with “Missing expected exception” against the direct-to-final installer. `installRelease()` now writes exact fsynced members into a unique private same-filesystem sibling, applies release custody, fully verifies, and publishes with the fixed validated Linux `/usr/bin/python3` renameat2(RENAME_NOREPLACE) path or native Windows no-replace rename. No final ID directory is created before publication. Exact existing finals verify bytes/custody; mismatched finals refuse. Normal errors clean only recorded identities; cleanup uncertainty is aggregated with the primary error. Eight boundaries (owner, each of three members, custody, verification, before publication, after publication) are fault-injected and separately interrupted with abrupt process exit (no finally cleanup). Retry succeeds, final inventory contains only complete releases, identical concurrent installers converge, competing empty/mismatched finals are not overwritten, and no run-owned residue remains. At 32 sibling names staging refuses. Explicit `retire-stage` requires exact leaf confirmation, positive original PID/start absence, exact identities, protected ownership and closed partial bytes; malformed/live/populated evidence is retained.
- **Real empty-staging bootstrap:** `.local/cycle4-acceptance-bootstrap-red.log` records the real CLI failing with **ERR_MODULE_NOT_FOUND** for `production-system-python.mjs` when copying only the formerly documented closure. The runbook and closed assertions now enumerate **six** bootstrap files including that module. The behavioral test copies only those documented files to a genuinely empty directory and invokes the actual CLI, with no shell installer function, preload or module stub. Its synthetic package contains deliberately non-executable public member bytes, so it cannot self-bootstrap. Installation and read-only verification succeed; imports are confined to builtins/the six-file closure, bootstrap inventory has no extra files, installed bytes and identities/mode/mtime/ctime are unchanged by verification, and exact fixture cleanup passes.
- **Documentation:** the source/runtime/Git matrix is corrected and regression-tested; no bridge commit, merge, native acceptance, real Docker acceptance or deployment is claimed.

Focused command only (no application suite or bridge closeout repeat):

```text
node --test scripts/production-release.test.mjs scripts/production-cycle4-release-atomic.test.mjs scripts/production-cycle4-bootstrap.test.mjs scripts/production-cycle3-runbook.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-cycle4-docs.test.mjs scripts/production-sprint11-docs.test.mjs
```

**24/24 passed, zero skips**, 50077.3856 ms (`.local/cycle4-acceptance-focused-green.log`). The initial new-test-only GREEN was **5/5** (`.local/cycle4-acceptance-green.log`). Execution is Windows with real native filesystem/ACL/process checks; Linux publication code is not newly accepted by these Windows results. Native Linux/real Docker gates remain pending.

Pre-test process inspection found no independently running prior bridge test process; unrelated gateways/editor/browser test-server processes were left untouched. Five changed/new JS files pass `node --check`; `git diff --check` passes (informational CRLF warnings only). Nonignored modified/untracked files pass the high-confidence private-key/token scan. Explicit inventory records **30 untracked public files**, including preserved bridge files (`.local/cycle4-acceptance-inventory.log`, `.local/cycle4-acceptance-untracked.log`, `.local/cycle4-acceptance-hygiene.log`, `.local/cycle4-acceptance-secret-scan.log`). Exact zero-state checks pass for correction release/bootstrap stages, helpers/children and fixtures, plus the prior bridge project/global namespaces; the two unrelated historical artifact roots retain their recorded identities (`.local/cycle4-acceptance-state.log`). Empty ignored namespace parents and evidence logs remain intentionally. No foreign evidence was deleted.

**Safe for focused independent rereview; not safe to deploy.** Native Linux/real Docker isolated acceptance and separately approved live gates remain pending. No SSH, Nora access, real image build, real data mutation, repository commit, merge or push occurred.

## Cycle 4 final focused custody/bootstrap correction

This supersedes the preceding pathname-publication and ambiguous bootstrap-mode acceptance claims, not the accepted bridge work. Only the three final rereview blockers were addressed; no bridge closeout/application suite or live operation was repeated.

### RED → GREEN and scope of evidence

- **Custody-bound publication:** the supplied independent rereview's RED was replacement of an approved release/receipt directory at the rename boundary, followed by publication into its replacement and false success. Both installers now call `publishDirectoryNoReplace(stage,custody,id,expectedBinding)` from `scripts/production-directory-publication.mjs`. Initial custody/ancestor identities survive staging, publication and final verification. Linux uses only the fixed validated system interpreter, opens/rechecks ancestor, source-wrapper and target directory identities (device/inode/mode/uid/gid), and invokes `renameat2(RENAME_NOREPLACE)` relative to held dirfds. Windows uses the fixed `scripts/windows-directory-publication.ps1` transaction: canonical non-reparse native handles, stable volume/file IDs and owner/ACL snapshots, no-delete sharing on wrapper/target/ancestors, and native no-replace `NtSetInformationFile` with the **held target directory handle**, not a pathname destination. The source directory is renamed by handle. Final identity/ACL and original binding are rechecked before success; neither installer falls back to pathname rename. Cleanup refuses changed custody/ancestry rather than traversing replacement evidence. The two new production modules are in the closed candidate inventory; the bootstrap closure remains six files.
- **Causal tests:** real installer callbacks replace custody and an ancestor immediately before helper publication and after publication; errors retain exact original staged/final bytes, owner metadata and replacement evidence without false success. Direct fixed-helper source seams coordinate post-bind replacement attempts using real Windows handles/file IDs and, on Linux only, real dirfds. Replacement before native validation refuses; post-bind replacement is blocked or publication can only reach the held original identity with changed-binding success refused. Native-helper tests audit protected disposable custody; a clearly labeled test-only seam skips ACL auditing of the broad enclosing checkout, while retaining its real handles/canonical paths/file IDs. This is not evidence that production permits broad writable ancestors. Intermediate RED logs include `.local/custody-final-initial.log` and `.local/custody-final-publication-green-attempt.log`; these are development failures, not a rerun of the supplied original exploit. Final GREEN commands/results are below.
- **Two bootstrap modes:** executable `accepted-candidate` inputs require the exact full ID/path and invoke real `verify --candidate`. Executable `verified-closure` inputs require the exact six-file directory, an external separately authenticated SHA-256 list and its separately authenticated digest; an independent verifier checks canonical disjoint inputs, inventory, ownership/link type and every hash before read-only protection. It never candidate-verifies the standalone closure. Mixed/missing/unknown inputs refuse. Only successful verification selects `BOOTSTRAP_CLI`; post-transfer repeats the selected verifier immediately before real installation. Behavioral tests start with empty transfer staging, execute both modes and the real installer, reject wrong candidate ID, missing/extra/mutated closure members and incoming-package manifests/closure directories, and prove incoming packages do not change bootstrap files. Windows uses explicitly labeled Git Bash/native Python path/uid adapters; POSIX ownership/chmod acceptance still needs Linux.
- **Isolated bootstrap custody:** removed the repository custody import/call. Immediately after the isolated real CLI reports installation, the test imports only the isolated closure's **verify-only** custody module. It then proves isolated CLI verify does not change any file bytes or directory/file identity, owner/mode/timestamps, or Windows ACL snapshots. The former repository call was already verify-only by default; no claim is made that it actually repaired custody. Honest mutation evidence deliberately removes installer protection **and its own follow-up verification**, simulates reported success, and proves the immediate custody assertion fails before any repair or subsequent CLI verify. `.local/custody-final-bootstrap-red.log` is a pre-change baseline PASS, not custody RED evidence; the explicit mutation is the omission-detection evidence.

Focused commands:

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test scripts/production-custody-final-publication.test.mjs scripts/production-cycle3-receipt.test.mjs scripts/production-cycle4-release-atomic.test.mjs
node --test scripts/production-custody-final-runbook.test.mjs scripts/production-cycle3-runbook.test.mjs scripts/production-cycle4-bootstrap.test.mjs scripts/production-cycle4-docs.test.mjs scripts/production-cycle2-docs.test.mjs scripts/production-sprint11-docs.test.mjs
```

The publication/atomic regression run passed **17 tests, 4 Linux-only skips**, zero failures (`.local/custody-final-publication-green.log`). The bootstrap/mode/docs run passed **16/16, zero skips** (`.local/custody-final-bootstrap-green.log`). The final native causal-only rerun passed **12 tests, 4 Linux-only skips**, zero failures (`.local/custody-final-native-final.log`); it includes the subsequent post-publication replacement assertions. The final affected docs-only check passed **9/9** (`.local/custody-final-docs-final.log`). These are Windows results, not native Linux acceptance. Real Docker, native Linux and separately authorized live gates remain pending.

Syntax checks cover ten affected JavaScript modules, the embedded Linux helper (`ast.parse`, no pycache) and the fixed PowerShell helper (parser plus native C# compilation in tests). `git diff --check`, explicit untracked inventory and added-line/all-untracked high-signal credential/private-key and whitespace scan pass; evidence is `.local/custody-final-{syntax,diff-check,untracked-inventory,secret-scan}.log`. The inventory preserves existing work and records 34 untracked public files; the scan reports zero findings. Fixture after-hooks and `.local/custody-final-state.log` confirm all six correction staging roots empty and zero run-owned processes. Only ignored evidence logs/empty namespace parents remain; no foreign state is removed.

**Safe for one final focused independent rereview; not safe to deploy.** No SSH, Nora/credential access, real Docker/data/backup operation, commit, merge or push occurred. Native Linux/real Docker/live acceptance is explicitly still pending.

## Final-cycle Windows publication fixture correction

This fixture-only correction supersedes the preceding publication/atomic GREEN totals and causal acceptance claim: the earlier installer fixtures could fail in `bindDirectory()` before reaching their intended callback. The accepted bootstrap/runbook correction and all production files are unchanged by this correction. No broad bridge/application suite, SSH, Docker, commit or live operation was performed.

`scripts/fixtures/protected-publication-root.mjs` is the shared synthetic protected-root helper. It permits ACL changes only within recognized random disposable roots under ignored `C:/Nexus/.local`, verifies canonical non-reparse directory identities, and sets current-owner, protected, private inheritable ACLs on every synthetic ancestor through the requested leaf. It does not alter the checkout, `.local`, namespace parent or other enclosing ancestors. The existing direct-test loader now uses this helper to trim the publication binding chain at the exact synthetic root, rather than rewriting the native helper to bypass ancestor ACL checks. The production binder and fixed native helper remain unchanged; every directory in the synthetic binding is genuinely audited. This loader is imported only by test code/preload, including owned installer children; production CLI/argv/env has no selector for it. The existing receipt-custody test accommodation remains separate and unchanged. This is not production acceptance of broad enclosing ancestry.

All four affected files use the helper. Installer replacement tests prove the requested callback was reached, capture original identity and exact owner/member bytes before mutation, record the replacement attempt, require installer refusal, and verify original identity, exact staged/final inventory and untouched replacement evidence after cleanup refusal. They recover original names while preserving replacement evidence before exact fixture teardown. Native Windows tests retain real handles/file IDs and explicitly require the held-boundary replacement attempt; publication is blocked from redirection or reaches only the original identity. A control deliberately throws at `owner` before `rename`: although an installer exception occurs, the same causal acceptance gate fails with `boundary callback not reached`. Competing-final tests also explicitly assert the rename callback. Linux native test bodies and skip conditions are unchanged.

Two initial ACL-construction attempts failed during fixture setup (each **18 reported tests: 0 passed, 14 failed including the after-hook, 4 Linux skips**). These are fixture failures, not product RED. Logs: `.local/publication-fixture-production-custody-final-publication.log` and `.local/publication-fixture-publication-second.log`. Each created exactly 13 known synthetic roots before setup returned; their exact layout and evidence bytes were checked, then only those roots were recovered/removed (`.local/publication-fixture-setup-recovery.log`). The correction uses the existing directory security descriptor and persists only modified access rules, avoiding unavailable owner/SACL privileges. Subsequent publication runs pass; setup failure now also cleans its exact fixture.

Final sequential commands (one file per invocation, in this order):

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-custody-final-publication.test.mjs
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle3-receipt.test.mjs
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-cycle4-release-atomic.test.mjs
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-release.test.mjs
```

Respectively: **17 tests / 13 passed / 0 failed / 4 skipped**, **5/5 passed**, **4/4 passed**, **7/7 passed**; the last three have zero skips. Logs: `.local/publication-fixture-final-production-{custody-final-publication,cycle3-receipt,cycle4-release-atomic,release}.log`.

Then the combined focused command ran exactly once:

```text
node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 scripts/production-custody-final-publication.test.mjs scripts/production-cycle3-receipt.test.mjs scripts/production-cycle4-release-atomic.test.mjs scripts/production-release.test.mjs
```

**33 tests: 29 passed, 0 failed, 4 Linux-only skips**, 395019.7856 ms (`.local/publication-fixture-combined.log`). These are Windows results, not Linux acceptance.

Syntax checks pass for all six affected/new JavaScript files (`.local/publication-fixture-syntax.log`). `git diff --check` and the tracked-added/all-nonignored-untracked high-signal credential/private-key and whitespace scan pass (`.local/publication-fixture-{diff-check,secret-scan,untracked-inventory}.log`). All four fixture namespace parents are ignored and empty, and the process audit finds zero focused test/installer children (`.local/publication-fixture-state.log`). Only ignored logs and empty namespace parents remain.

**Safe for one focused independent rereview; not safe to deploy.** The earlier vacuous publication evidence is superseded, not treated as causal proof. Native Linux, real isolated Docker and separately authorized live acceptance remain pending.

## Linux cross-parent publication mode correction

Hermes reproduced `EACCES` on Nora ext4 when the protected **0500** staged directory moved across parents: Linux must update its `..` entry. This narrowly scoped correction preserves the shared release/receipt custody layout, identity/ancestry binding and `renameat2(RENAME_NOREPLACE)` contract; Windows production behavior is unchanged.

The Linux helper verifies the expected **0500** staged identity, opens and retains that exact directory FD, then uses FD-bound `fchmod` to grant **0700** immediately before rename. A mandatory `finally` restores the same bound object to **0500** on success, collision or other rename failure. Members remain **0400** throughout. Rename errors remain failures, and restoration/verification uncertainty fails closed. Only after restoration does success fsync the moved object and both source and target parents before reporting success and recheck final identity/pathname/ancestry/mode. The caller's exact byte/inventory verification remains mandatory.

A crash or SIGKILL during the temporary writable transition cannot be made atomic in userspace. Any surviving **0700** stage/final is uncertain evidence: reject it on retry/verification, never accept or auto-repair it. Preserve it for separately reviewed recovery; ordinary protected-stage retry guidance does not authorize accepting writable evidence.

Focused Linux cases cover protected cross-parent success with exact inode/content/inventory/modes, an extracted-helper assertion that the restored moved object and both source and target parents are synced, forced source-parent fsync failure after restoration to **0500**, no-clobber restoration, real syscall failure using an invalid target dirfd (with no fsync), final-path replacement and restoration failure. Failure injection modifies only an extracted copy of the fixed Python helper in the test process, never production selection through argv/env/config. The restoration-failure case deliberately leaves **0700** evidence and proves the unmodified helper refuses it without repair. The tests require concrete failure diagnostics and object/member outcomes, not merely any nonzero exit; synchronous fault-helper calls have bounded timeouts.

The interrupted prior focused command (`.local/linux-publication-mode-focused.log`) recorded passes for the eight installer replacement cases, causal early-error control, four Windows real-handle cases, five receipt cases, two docs cases, three interpreter unit cases and the release boundary-failure case. It did not finish and is **not** a completed suite or aggregate GREEN result. Its Linux-only cases were skipped on Windows. Completed expensive cases were not repeated for totals.

Continuation checks:

- `node --import ./scripts/fixtures/receipt-test-preload.mjs --test --test-concurrency=1 --test-name-pattern='Linux' scripts/production-custody-final-publication.test.mjs`: **0 passed, 0 failed, 8 Linux-only skips** (`.local/linux-publication-mode-continuation-linux.log`). This confirms discovery only, not Linux behavior.
- `node --test --test-concurrency=1 scripts/production-cycle4-docs.test.mjs scripts/production-sprint11-docs.test.mjs`: **9 passed, 0 failed, 0 skipped** (`.local/linux-publication-mode-continuation-docs.log`). Assertions cover both the reviewed procedure and this evidence's restoration/crash/deployment boundary.
- A bounded attempt at the two unfinished short release cases used `--test-name-pattern='live/malformed/populated|no-clobber publication preserves'` with the same preload and `scripts/production-cycle4-release-atomic.test.mjs`. It was **blocked before either test body**: the namespace zero-state hook found pre-existing `owned-IQyTwP` evidence. Runner totals: **0 passed, 3 failed** (two hook-blocked cases plus the after-hook). No product failure or completed acceptance is inferred. The existing evidence was preserved, not deleted or bypassed; no retry occurred (`.local/linux-publication-mode-continuation-release.log`).
- `node --check` passed for the publication module and both changed test files; Python `ast.parse` passed for the embedded Linux helper (syntax only, no native execution). `git diff --check` passed with informational LF/CRLF notices only.

Source-parent durability follow-up: syntax checks passed for the helper module and both changed test files; the focused procedure/Sprint docs tests passed **2/2**. Local Ubuntu WSL `/usr/bin/python3` execution of the extracted helper passed five focused scenarios: exact restored-object/source/target fsync sequence, forced source-fsync failure with protected **0500** final and **0400** member, failed rename without fsync, restoration failure, and final-identity failure. These were direct extracted-helper checks on disposable Linux temporary directories, not the Node unit runner (Linux Node was unavailable), Nora acceptance or real Docker acceptance.

The earlier continuation results remain Windows/source checks, not native Linux acceptance. **Deployment remains blocked pending Hermes' native Nora rerun**, real isolated Docker acceptance and separately authorized live gates. No commit, SSH, Nora/live-system access, Docker or production-data operation occurred.

## Final merge, native acceptance and Nora deployment

This section supersedes the historical pending-state conclusions above. Cameron authorized completion after the bounded bridge corrections. The deployed application merge `9b0b61f1220a27acafd3c1e87644be82301e0b29` was published to local/Gitea `main`; this closeout documentation is committed and published separately after final evidence validation. GitHub remained untouched.

### Accepted release identities

- Operational candidate: `db6036e9d408eaf6948da98d9aa68d128ce5809e80bfdf14f88897610d2b9e52`.
- Application release: `69ac1fab7a2956ae7af333a62459644b6022fb569ee241d4e02d96e32e317434`.
- Completed-build receipt: `7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406`.
- API image: `sha256:af9e980d0954b70bfcf598caeca696f7fbd65fe4b1193c7f398aa789ab8d2c95`.
- Frontend image: `sha256:dc68f8f66a3094db28877ab71363d86a5737885a80b7d8f922b24b1bd2914ef5`.

Reeba constructed the candidate and release from clean final Git objects, verified both identities, and transferred public packages plus the separately authenticated six-file bootstrap closure. Nora installed and reverified the exact bytes under bound custody. The receipt root and its parent were pre-provisioned as private `0700` custody before the real build.

### Native Linux and isolated Docker acceptance

Nora accepted its root-owned distro `/usr/bin/python3` symlink under the corrected single-component/canonical-target contract. Native publication exercised the protected `0500 → 0700 → 0500` directory transition, `RENAME_NOREPLACE`, final identity checks and moved-object/source-parent/target-parent fsync ordering. The exact production native global-lock namespace and receipt ACL path passed after establishing test-owned private fixture custody.

Real isolated Docker/Compose acceptance built both application images from deterministic release tar bytes over stdin, verified OCI revision/release/candidate/role labels, migrated and started from exact receipt IDs, passed ready/auth status checks and confirmed `ConversationReadCursors`. Retagging expected tags to old images did not change exact-ID consumption. Deleting the exact images caused the required refusal without pull or rebuild, and the disposable project was destroyed.

### Production backup, migration and live state

Before migration, the accepted Sprint 10 producer created and verified `nexus-backup-20261203T035606Z.tar.age`; its encrypted quartet was also copied off Nora and its ciphertext checksum independently matched. Production was quiesced, the retained old configuration was copied into rollback custody, and `production.env` was atomically advanced to final commit `9b0b61f1220a27acafd3c1e87644be82301e0b29`.

Migration and start consumed only receipt `7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406` through `--no-build --pull never`. Running API/frontend containers matched the receipt's exact image IDs; PostgreSQL, API and frontend were healthy. The live frontend proxy returned `{"status":"ready"}` and `{"requiresBootstrap":false,"registrationAvailable":false}`. Migration history contains the exact twelve ordered IDs ending in `20261202023326_HumanConversationReadCursors`; production aggregates after migration were accounts `1`, participants `1`, conversations `1`, messages `0`, sessions `6`, integration tokens `0`, message drafts `0`, approval decisions `0`, memberships `1`, inbox cursors `0`, and conversation read cursors `1`.

The backup systemd service now executes the final candidate and its timer is active/enabled. The Windows off-host pull wrapper also points at the final candidate.

### Metadata-v3 recovery proof

The final producer created `nexus-backup-20261203T040529Z.tar.age`. Verification authenticated metadata version `3`, final commit and exact image IDs, all twelve ordered migration IDs, and `conversationReadCursors:1`. The off-host pull verified the signed quartet and retention policy, retaining five backups.

The first disposable restore attempt refused before restoration because Reeba did not yet possess the receipt's exact API/frontend image IDs; exact-project cleanup left zero containers, networks or volumes. The two public application images were then streamed over the authenticated Nora SSH channel and loaded by exact SHA-256 ID. The noninteractive rerun correctly refused at the passphrase-protected age identity because no terminal was available. Cameron then entered the recovery passphrase locally in a dedicated terminal; the accepted command reported `Recovery operation verified; no private configuration displayed.` The successful run restored PostgreSQL/data-protection keys, compared exact metadata-v3 aggregates/migration identity, verified the frontend/auth contract, and removed every disposable project resource. Parent checks confirmed zero project containers, networks and volumes after exit.

### Owner acceptance boundary

The application is available at `https://nexus.aether.lab`. Hermes verified public HTTPS rendering, ready/auth capability state and anonymous authentication/CSRF refusal, but did not possess Cameron's administrator password. It therefore did not create a permanent test account merely to exercise Add human. Cameron's owner test remains: sign in, create the intended ordinary human, sign in independently, and exercise unread persistence/visible acknowledgement/dialog-hidden behavior. That owner journey is not an engineering deployment blocker and avoids leaving an unwanted non-revocable acceptance account.
