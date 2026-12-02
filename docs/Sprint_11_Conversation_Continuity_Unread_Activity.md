# Sprint 11 — Conversation Continuity and Unread Activity

**Date:** December 1, 2026 (CST)

**Repository state:** feature commit `d5cadeedd7b030273ca6c40b97cfb9593dc5a382` on `sprint-11-conversation-unread-state`, based on `c2093254ac520390a5a0f7ac32daf57150f56251`

**Status:** Source/disposable evidence and independent source acceptance are recorded below. Cycle 4 corrected authenticated schema identity and modal response races. The source is committed on the feature branch, but the release-build bridge remains a deployment blocker. Not safe to deploy. Merge, real-database migration, Nora deployment, and main-branch publication remain pending.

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
| Source implementation | Present only on the uncommitted feature branch/worktree |
| Disposable PostgreSQL acceptance | Completed with unique `nexus_test_*` and `nexus_ui_test_*` databases |
| Local protected `nexus` database | **Not migrated or mutated**; aggregate baseline remained unchanged |
| Normal local UI/API | No Sprint 11 runtime installation was performed; existing processes were not used as migration evidence |
| Nora production | **Not deployed**; it remains on the accepted Sprint 8 application image/commit `909cadc9edf6ff8484b8859b0f17ac9b0184a1c0` |
| Git | No Sprint 11 commit, merge, Gitea push, or GitHub push has been performed |

Disposable verification proves the code and migration path; it is not authorization to alter either real database.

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

A safe implementation needs separately authenticated read-only/content-addressed or descriptor-backed application release custody that pins every authorized public build input through consumption, with canonical non-reparse authorized ancestry, exact clean full-SHA validation, private-path exclusion and existing project-wide lifecycle locking across config/candidate paths. That is not a safe bounded pathname-only change. Per the explicit stop condition, no bridge, manual Docker workaround, speculative update commands, candidate-source copy, or lock/config relaxation was implemented. The exact accepted boundary is **verified source changes only, not a deployable Sprint 11 release**. No executable clean-Gitea → release-custody → candidate build/migrate/start Nora update procedure exists yet; deployment documentation states that refusal instead of inventing one.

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

The two authorized source findings are resolved. Independent acceptance found no blocker, significant, minor, or optional source finding in the final acknowledgement correction; the source was committed as `d5cadeedd7b030273ca6c40b97cfb9593dc5a382`. Nora remains unsafe to deploy because the separately documented release-build bridge is unresolved. No merge, main-branch publication, real migration, image build, or deployment is implied.
