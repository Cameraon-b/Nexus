# Sprint 12 — bounded per-agent authorization

## Status and safety boundary

Source implementation began on `sprint-12-agent-permissions`, based on clean `d2962029df9558d862a642c7d8260acb435f495d`. **Independent authorization review and source-application closeout completed December 12, 2026 (CST).** After Cameron accepted the verified source, it was committed as `ab22cb50d2418a118a0dfba5e130c821ee63b8f9`, merged into local `main` as `479118cdf08a1dbd181bfd4339a1d37bf72572a3`, and published to Gitea `main` (remote ref read back at the merge commit). At the source-integration handoff, Sprint 12 was **not deployed and not approved for protected migration or live policy changes**. Cameron subsequently authorized a deployment effort; the recovery-contract prerequisite and remaining live gates are recorded below. During that source sprint, no SSH, protected `nexus`/Nora DB access, operational backup/key changes, or normal local app startup occurred. One Pi implemented and a separate Pi independently reviewed. All commands ran from `C:/Nexus`; only UUID-scoped disposable test databases and isolated listeners were used. One consolidated UI correction and one lock-order correction followed the initial implementation. The one authorized application closeout sequence was run; its live stage required focused isolated rechecks as described below.

Read boundaries: design packet roles/governance, Sprint 11 closeout, backend README, IntegrationStore, ConversationAccess, AgentStore, ApprovalStore, Program, EF model/migrations, ManageAgents/live-api and related tests. Search of backend source found only approval-specific governance history, not a general admin audit facility. A small dedicated permission-change table was therefore used, not a new audit platform.

## Authorization seam

`AgentAuthorization` accepts a **server-derived agent identity**, stable action identifiers and current resource eligibility. The four stable identifiers are:

| Identifier | Saved boolean | Scope |
|---|---|---|
| `agent.read-public` | `readPublic` | delivered non-self public inbox messages |
| `agent.read-direct` | `readDirect` | delivered non-self eligible Direct inbox messages |
| `agent.draft-public` | `draftPublic` | propose public drafts and authorize new reviewed public delivery |
| `agent.draft-direct` | `draftDirect` | propose Direct drafts and authorize new reviewed Direct delivery |

Public means active Main/Topical plus actual membership. Direct means an active canonical eligible pair containing this agent and one active human, under the existing constraints. Neither arbitrary private membership nor any of these flags admits another agent's Direct. Existing `ConversationAccess` remains the eligibility source. No policy engine, inheritance, exceptions, dynamic rules or external actions were added.

The persisted row has four independent non-null booleans, schema version 1 and a nonempty opaque UUID edit version. Missing row, unknown schema version, invalid edit version, unknown action or identity mismatch denies all permission-dependent actions. Database constraints also reject malformed stored versions. Active bearer/agent validation still precedes connector operations; permission grants cannot revive an inactive agent or revoked token. Permissions do not grant human/admin routes, membership or approval authority. Read and draft never imply one another.

### Connector routes

- `/me`: active bearer identity only; narrow `{id,name,description,kind,state}`. No conversation navigation, preview, counts, admin or permission-dependent metadata. Fully restricted agents can identify themselves.
- `/inbox`: permitted eligible classes are applied to the delivered/non-self query **before** cursor boundary lookup and pagination. All OFF returns an empty page without a cursor. Every supplied cursor still requires an authorized boundary; denied/deleted/foreign/malformed boundaries use the same generic `400 Invalid inbox cursor.` A denied class contributes neither content nor count/IDs. Cursor handles remain participant-scoped and survive token replacement.
- Historical grants: enabling a class can expose already-delivered messages from that class when polling from the start or from an earlier still-authorized boundary. Enabling a class does not rewind an existing boundary or implement per-class acknowledgement. Revoking a class invalidates cursors anchored in that class without disclosing their boundary; connectors must restart without that cursor. Cursor storage/retention is unchanged.
- POST `/drafts`: eligibility plus the matching draft gate precedes payload construction and idempotency lookup. Unknown, ineligible, cross-agent and policy-denied targets all receive `403 Draft destination unavailable.` An exact proposal retry cannot resurrect a revoked action. If a source ID is supplied while destination-class read is off, reject with `403 Draft source unavailable.` **before any Messages lookup**, identically for real/invented sources. With read enabled, the source must be delivered in the eligible destination. Draft-only permits a new proposal to an already-known eligible ID with no source/history. All proposals stay pending human review.
- GET `/drafts` and successful POST `/drafts` responses both return only own lifecycle fields `{id,clientRequestId,state,createdAt,resolvedAt,deliveredMessageId}`. No body, conversationId, sourceMessageId, submitting token, reviewer, reason or other-agent data. Restricted agents may check old outcomes while bearer/agent remain valid. This is a deliberate connector contract reduction; clients must retain their own submitted destination/source correlation.
- Identity, inbox, own lifecycle and admin permission responses are `no-store`.

### Admin contract and UX

Existing admin/token routes retain cookie-resolved active-human-admin authority and CSRF on writes. Agent list adds `permissions:{version,readPublic,readDirect,draftPublic,draftDirect}`; null is restricted/unavailable, not an implicit baseline grant.

`POST /api/admin/agents/{agentId}/permissions` requires exactly:

```json
{"expectedVersion":"<current UUID>","readPublic":false,"readDirect":false,"draftPublic":false,"draftDirect":false}
```

All five fields are required; extra/unknown, missing, null and wrong-type state fail 400. Empty edit version fails 400; stale/unavailable/invalid policy state fails 409 without writing. Successful save rotates the edit UUID and returns the current permission DTO. Concurrent saves with one version produce one success and one conflict; there is no automatic last-write-wins merge. Even an explicit same-state save records the actor and rotates the version. Missing/invalid rows are not silently repaired or granted; administrative repair is separately reviewed maintenance.

Manage Agents has four independently labeled checkboxes and plain scope descriptions, a restricted/enabled summary, inactive/no-token precedence, a membership/admin-rights disclaimer and human-review reminder. Save/cancel, transport errors, authoritative conflict reload, expiry, focus trapping/restoration, Escape and pending-operation closure guards reuse the existing modal lifecycle. Conflict reload shows current values and requires a deliberate new save. Polling cannot replace the edit snapshot. Token reveal remains memory-only and is never entered by a permission save. Token controls retain their narrow-mobile initial visibility.

## Approval and lock-order proof

New release decisions recheck active agent, destination eligibility **and matching draft permission** in the atomic decision. Read permission is irrelevant to release. A revoked draft gate returns actionable 409 while preserving the pending draft, with rejection available. Exact reviewer/request/payload retries return the committed result before policy recheck, even after revocation. Changed terminal decisions still conflict. Bearer token lifetime is deliberately irrelevant to human-governed delivery.

Existing advisory graph is retained: setup → public-membership → author/request for human setup/public operations; Direct creation uses canonical-pair only, with sorted participant row fences; human messages use author/request; agent creation uses public-membership; connector operations/token replacement/revocation use integration-agent; proposal writes use integration-agent → author/request.

New ordering:

1. **Connector:** integration-agent fence → authenticated token/agent recheck → plain current policy read → eligible query; proposals then author/request → draft persistence. The final availability/token update remains inside the same fence and transaction. No policy SHARE is held by connectors.
2. **Admin save (correction 1):** integration-agent fence → actor account SHARE → **actor + target agent participants together, SHARE in PostgreSQL UUID order** → recheck both admin flags/active human and account/actor binding under those locks → target-kind check → policy row UPDATE → policy + audit insert → commit. No author/request, draft, conversation or membership locks. All audit FK account/participant rows are already SHARE-locked before policy UPDATE; the audit cannot introduce a later participant KEY SHARE wait against Direct UPDATE.
3. **Approval release:** sorted reviewer/agent author/request advisory keys → draft UPDATE → reviewer account SHARE → involved participants SHARE in PostgreSQL UUID order → conversation SHARE → author membership SHARE → policy SHARE → eligibility/permission recheck → decision/release persistence → commit. Rejection skips delivery/policy locks. **Never acquire integration-agent after approval's author/request locks.** Exact retries skip the new policy check after durable decision reconciliation.

Policy UPDATE conflicts with approval SHARE, preventing a committed revocation from being bypassed by a stale release. If save wins first, approval sees revoked policy and refuses. If approval holds SHARE first, save waits until the committed release; the overlapping release linearizes before revocation. The agent fence serializes saves against connector reads/proposals and token operations.

Why connectors do **not** take policy SHARE: they finally update participant availability. A connector holding policy SHARE and waiting for approval's participant SHARE could form a queue inversion if an admin UPDATE is queued before approval's policy SHARE. Plain policy reads under the common agent fence avoid that edge. A save waiting on the agent fence now holds **no row locks**, not merely no policy lock. After obtaining the fence it locks all audit participants before policy UPDATE. Approval never waits for the agent fence. Existing conversation delivery/read-cursor fencing remains unchanged.

Whole-transaction no-cycle argument for the corrected graph:

- Connector/token operations and saves serialize at the same agent fence; a waiting save cannot block a connector's final availability UPDATE via its actor lock. Token replacement's agent FK check is within the fence and introduces no actor lock. Revocation updates only the token.
- Direct takes pair advisory → participant UPDATE in UUID order → conversation/membership writes. Save and approval use that same participant order, so neither can hold a high participant while requesting a lower one. Direct never requests agent fence, account, policy or author/request. Audit FK locks are covered by save's prior account/participant SHARE locks, including the target agent; moving only the actor lock would not suffice.
- Approval takes author/request → draft → account → ordered participants → conversation/membership → policy. Save shares account → ordered participants → policy, but never requests approval's author/request, draft or delivery rows. If save holds policy UPDATE, it already holds all its participant locks; if approval holds policy SHARE, its required participants are already locked. Connector proposals may wait for approval's author/request, but approval never needs their agent fence or policy SHARE from connectors.
- Current admin-state mutation coverage uses single-row account/participant UPDATEs, which can wait on SHARE but do not request agent, author/request or policy locks afterward. Authority changes committed before save's row locks are rechecked and denied; later ones wait until save commits. There is no multi-row admin-state mutation service here. Any future combined authority writer must preserve account → UUID-ordered participants, not add participant → account/fence edges. Arbitrary out-of-order external multi-row transactions are not claimed deadlock-free.

Deterministic races pause before the connector agent fence, before approval policy SHARE, or just after the SHARE query acquired its lock. The latter test observes a real PostgreSQL lock wait before releasing approval, not a sleep-based timing guess. Tests cover both public/Direct revocation, preserved pending state/rejection, serialized save and exact post-revocation retry. Correction 1 promotes the independent review's connector/save/Direct reproduction into `AgentPermissionRaceTests.Save_connector_and_direct_commit_in_both_participant_uuid_orders`: each case owns a disposable DB, pauses the connector after acquiring its fence, observes save's actual PostgreSQL advisory lock wait, then starts Direct and observes either its participant-row lock wait (old implementation) or completion (corrected implementation) before releasing the connector. Both UUID orders require all three HTTP operations to succeed, a committed new policy version, exactly one audit and committed connector availability. No sleeps establish ordering.

## Correction 1 — independent deadlock blocker

The independent review reproduced PostgreSQL 40P01 with `/me` / save / Direct = 200 / 500 / 200. The previous lock proof was incorrect: actor SHARE before the agent fence participated in a three-way cycle, and audit's implicit agent KEY SHARE was not necessarily compatible with Direct UPDATE. This correction supersedes that proof; it does not dismiss the failure as cosmetic. No architecture expansion or new migration was needed. Independent re-review remains required.

Bounded verification (all from `C:/Nexus`, Release):

1. **RED before production correction:** `node scripts/test-backend.mjs -c Release --filter 'FullyQualifiedName~Save_connector_and_direct_commit'` — **1 failed (low agent UUID, HTTP 500), 1 passed**, 8 s. `artifacts/s12-correction-1-red.log`.
2. **GREEN after correction:** same command — **2 passed**, 7 s. `artifacts/s12-correction-1-green.log`. Both require the save to commit and audit exactly once, not merely avoid an exception.
3. `node scripts/test-backend.mjs -c Release --filter 'FullyQualifiedName~AgentPermissionTests|FullyQualifiedName~AgentPermissionRaceTests|FullyQualifiedName~ApprovalRaceTests|FullyQualifiedName~ApprovalCorrectionTests|FullyQualifiedName~ApprovalContextTests|FullyQualifiedName~IntegrationInboxTests|FullyQualifiedName~IntegrationTokenTests|FullyQualifiedName~IntegrationRaceTests'` — **75 passed**, 1 m 27 s; no skipped/failed tests. `artifacts/s12-correction-1-affected.log`.

No full backend/UI/live suite was rerun. Correction files: `AgentStore.cs` (transaction order), `ApprovalStore.cs` and `IntegrationStore.cs` (lock comments), `AgentPermissionRaceTests.cs` (repository regression), this document and `backend/README.md`. Existing authorization/CSRF, expected-version conflict and atomic-audit failure coverage all passed in the affected run. No commit/merge/push/deploy, protected DB access, normal app startup or operational changes. `git diff --check` passed. Read-only catalog query against `postgres` for `nexus_test_%` / `nexus_ui_test_%` returned zero rows after the runs. Only each test workspace's own DB/key cleanup was used. Available resource evidence is test durations above; peak CPU/memory was not collected.

## Persistence, audit and rollback

Migration `20261212053229_AgentActionPermissions` adds `AgentPermissions` and `AgentPermissionChanges`, mapped by EF with generated designer and updated snapshot. Existing agents receive all four ON because pre-sprint Inbox/Propose already admitted both eligible classes, including inactive agents whose state/token restrictions remain untouched. No existing participant, token, membership, conversation, inbox cursor, human cursor, message, draft or decision is changed. New agents receive all four OFF atomically with creation while public memberships remain as before.

The dedicated audit contains actor account/participant IDs, agent ID, exact before/after versioned boolean DTOs and a database-generated UTC `CommittedAt` event timestamp. This is the write time of the event in the committed transaction, not an independently measured PostgreSQL WAL commit instant. Failed transactions retain neither update nor event. No token/hash/secret/body is recorded. A row trigger prevents UPDATE/DELETE; no dashboard, retention job or general audit infrastructure was added. Migration baseline/creation is not an administrator permission edit and does not fabricate an actor audit event.

Down drops only the two new tables and dedicated immutability function/trigger. It preserves pre-existing and subsequently created identity/collaboration/governance records, but **loses permission settings and permission audit history**. Returning to the old application also returns to its broader permission baseline. Rollback is not a security-preserving substitute for restoring the reviewed schema/application; it requires an independently approved backup/rollback plan. Migration and downgrade were tested only on disposable databases with exact old-row snapshots.

**Original deployment/recovery blocker at source handoff:** production backup metadata and release machinery were intentionally unchanged in the application-scope brief. Their exact Sprint-11/twelve-migration contract could not describe this thirteen-migration schema or the new permission/audit aggregates. Cameron later authorized the separate transition described below. The original production-schema contract tests were not relaxed to make an old contract green; v4 is a new closed schema, while v2/v3 stay historical.

## Focused evidence and correction budget

Logs are ignored under `artifacts/s12-*`. No full backend/repository/browser/live/production suite ran.

1. `node scripts/test-backend.mjs -c Release --filter 'FullyQualifiedName~AgentPermission'` — **28 passed**, 53 s (`s12-backend-initial.log`). Includes 16 configurations, class/source/own-status isolation, mixed cursor historical grants/revocation, new defaults, invalid identity/policy, audit atomicity, migration preservation and deterministic races.
2. `node scripts/test-backend.mjs -c Release --filter 'FullyQualifiedName~Integration|FullyQualifiedName~ApprovalApiTests|FullyQualifiedName~ApprovalRaceTests|FullyQualifiedName~ApprovalOutcomeTests|FullyQualifiedName~AgentCreationTests|FullyQualifiedName~AgentMigrationTests|FullyQualifiedName~UnreadMembershipTests'` — **52 passed**, 57 s (`s12-regressions.log`). `UnreadMembershipTests.cs` actually belongs to `UnreadTests`; the final command below includes that class.
3. `npm run build` — passed TypeScript/Vite (`s12-ui-build.log`); repeated after the final small UI summary adjustment, also passed (`s12-ui-build-final.log`, 606 ms Vite build).
4. `PLAYWRIGHT_BROWSERS_PATH=C:/Nexus/.browsers node node_modules/playwright/cli.js test --config playwright.config.ts agent-permissions-ui.spec.ts agents-ui.spec.ts agents-review.spec.ts` — **45 passed, 2 failed** (`s12-ui-focused.log`). New test used ambiguous global status selector; added permission copy moved existing token controls below initial narrow-mobile viewport. One consolidated correction scoped status selection and moved unchanged token controls before the summary.
5. `PLAYWRIGHT_BROWSERS_PATH=C:/Nexus/.browsers node node_modules/playwright/cli.js test --config playwright.config.ts agent-permissions-ui.spec.ts agents-review.spec.ts --grep 'four independent|conflict reloads|narrow mobile'` — **3 passed**, 4.3 s (`s12-ui-correction.log`). No broad rerun.
6. Exactly one `node scripts/test-live.mjs live-agent-permissions.spec.ts` — **1 passed**, 8.3 s test time (`s12-live.log`). Browser admin save → connector public read/source draft → no premature publication → human cookie/CSRF approval → visible delivered agent reply/minimal own outcome. Harness built API with zero warnings/errors, created/dropped its unique `nexus_ui_test_*` DB and cleaned its own test-key directory/API/UI.
7. Added four explicit endpoint authority cases, then `node scripts/test-backend.mjs -c Release --filter 'FullyQualifiedName~AgentPermission|FullyQualifiedName~ApprovalCorrectionTests|FullyQualifiedName~ApprovalContextTests|FullyQualifiedName~UnreadTests'` — **59 passed**, 1 m 20 s (`s12-backend-final-focused.log`), including **32 new permission cases**. This is focused coverage, not closeout.
8. Local EF tooling: `PATH="/c/Nexus/.tools/dotnet:$PATH" DOTNET_ROOT=C:/Nexus/.tools/dotnet DOTNET_CLI_HOME=C:/Nexus/.local/dotnet-home .tools/ef/dotnet-ef.exe migrations add AgentActionPermissions --project backend/Nexus.Infrastructure --startup-project backend/Nexus.Infrastructure` — succeeded; generated migration then received the explicit baseline/immutability/Down SQL. Same environment with `migrations has-pending-model-changes` — **no model changes**. Existing EF tool 10.0.0/runtime 10.0.7 warning remains.

Legacy backend/live fixtures explicitly opt in to four ON when exercising their old baseline. The one new disposable admin-save → connector → reviewed-delivery journey passed during implementation and again as an isolated closeout check. Existing S6, S7 and unread journeys also passed with their explicit grants when individually isolated. See the closeout evidence below; a single shared database is not a valid full live-journey harness.

## Independent review and source closeout (December 12, 2026 CST)

A different Pi reviewed the complete tracked/untracked implementation, security boundaries and focused evidence. It reproduced one **significant concurrency blocker**: permission save held the administrator participant `FOR SHARE` before waiting for the integration-agent fence; an active connector held that fence while waiting for an agent-row update; Direct creation held the agent-row update while waiting for the administrator row. PostgreSQL returned `40P01` and save returned 500 (`artifacts/s12-independent-review-report.md`). The implementer corrected the order to agent fence → actor account SHARE → actor and target agent SHARE in UUID order → authority recheck → policy UPDATE and atomic audit. The new two-order deterministic regression failed RED in the low-agent order, passed GREEN in both orders, and the affected backend checks passed **75/75** (`artifacts/s12-correction-1-{red,green,affected}.log`). Independent re-review reran the original real-PostgreSQL scenario with a success expectation: `/me`, save and Direct each returned **200**, with exactly one correct audit row and no deadlock (`artifacts/s12-independent-review-correction-1-report.md`). No critical authorization finding remains; no further correction cycle was needed.

| Runtime surface | Verified state at handoff |
|---|---|
| Source | Committed as `ab22cb5`, merged into local `main` as `479118c`, published to Gitea `main`; no GitHub push. |
| Disposable acceptance | Migration 13, API/UI, authorization and journeys exercised only in uniquely named temporary PostgreSQL databases, subsequently dropped. |
| Normal local workspace | No startup or migration of protected local `nexus`; a developer source checkout is **not** evidence that the running local API has this feature. |
| Nora production | Still the Sprint 11 release; read-only frontend-proxy probes returned `{"status":"ready"}` and `{"requiresBootstrap":false,"registrationAvailable":false}`. Sprint 12 permissions are **not deployed or configured**. |
| Release/recovery at source handoff | No new images, candidate, backup metadata or restore contract existed then; the separately authorized v4 source transition and its remaining live gates appear below. |

The **one authorized application closeout sequence** ran stages serially. Backend **313/313** (`artifacts/s12-closeout-backend.log`), frontend Vitest **33/33** (`s12-closeout-frontend.log`), and intercepted Playwright UI **249/249** (`s12-closeout-ui.log`) passed. The first full live command ran **28 passed, 6 failed** (`s12-closeout-live.log`): its single shared disposable database let one bootstrap contaminate later stateful journeys, and the closed-registration case had the development default enabled. This was a harness topology/configuration failure, not accepted green evidence. The harness dropped that database. A redirected background attempt printed `stdin is not a tty` and started no test; exact affected journeys were then run **in a foreground terminal** with one disposable database per invocation. The closed-registration case used a command-scoped `Nexus__AllowPublicRegistration=false`; all six formerly failing cases passed, and the second integration case also passed (7 isolated tests total). The earlier 28 live results were not rerun. The full sequence was **not** repeated. The stages that had not started then passed: tooling **4/4**, TypeScript/Vite production build, API Release build (zero warnings/errors), EF no-pending-model-changes, and `git diff --check`. Logs for the six isolated journeys are in the terminal capture for that foreground run; each emitted CREATE/DROP DATABASE and its pass count. No production-tooling/recovery suite is claimed—deployment tooling was intentionally outside this source sprint and is not compatible with migration 13 yet.

Resource boundary: one implementation Pi and one separate reviewer Pi, one significant correction cycle after a consolidated minor UI correction, one application closeout sequence with only affected live journeys isolated after its failure. Backend closeout took about four minutes; intercepted browser tests about five; focused tests and live runs added time. No peak CPU/memory or token usage was measured. Cameron accepted source integration, **not deployment**. Connector clients must adapt to reduced `/me`/draft DTOs and invalidated cursors. No general audit dashboard, per-conversation exceptions, automatic publication, external authority or protected data migration was attempted.

## Changed-file map

- `backend/Nexus.Domain/AgentPermissions.cs`: policy and dedicated audit entities.
- `backend/Nexus.Application/Agents.cs`: narrow connector identity/lifecycle DTOs, exact save and versioned admin permission contracts.
- `backend/Nexus.Infrastructure/AgentAuthorization.cs`: fixed-action eligibility seam.
- `AgentStore.cs`, `IntegrationStore.cs`, `ApprovalStore.cs`, `NexusDb.cs`: defaults/admin audit+fence, connector gates/privacy, atomic review fence, EF mapping.
- `backend/Nexus.Api/Program.cs`: admin save route, no-store reads.
- `backend/Nexus.Infrastructure/Migrations/20261212053229_AgentActionPermissions{,.Designer}.cs`, `NexusDbModelSnapshot.cs`: additive baseline schema and safe Down.
- `backend/Nexus.Tests/AgentPermission{,Race,Migration}Tests.cs`: new focused coverage; `IntegrationInboxTests.cs`, `AgentMigrationTests.cs`: explicit legacy grants.
- `src/ManageAgents.tsx`: four-control admin editor; `live-api.ts` was read and its existing CSRF/error behavior reused unchanged.
- `tests/agent-permissions-ui.spec.ts`, `tests/live-agent-permissions.spec.ts`, `tests/agent-permission-fixture.ts`, three existing `live-{s6-agents,s7-approvals,unread}.spec.ts`, `playwright.config.ts`: focused UI/live coverage/discovery and explicit old fixture grants.
- `backend/README.md`, this log: API/architecture/operator handoff. No design packet rewrite, deployment machinery or backup-schema update.

## Cleanup, resources and remaining boundary

Disposable backend workspaces use and drop only their own `nexus_test_<UUID>` DBs and key directories. Final read-only cleanup commands:

```sh
docker exec nexus-postgres-1 psql -U nexus -d postgres -tA -c "SELECT datname FROM pg_database WHERE datname LIKE 'nexus_test_%' OR datname LIKE 'nexus_ui_test_%';"
powershell.exe -NoProfile -Command 'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 5081,5175,5176 } | Select-Object LocalAddress,LocalPort,OwningProcess'
git diff --check
git status --short --branch
```

The source-closeout catalog query found **zero** `nexus_test_*`/`nexus_ui_test_*` DBs; listener inspection found **zero** 5081/5175/5176 listeners. No protected DB was queried for a baseline or otherwise touched. Historical test directories were not swept. The acceptance snapshot had only source/test/documentation edits, and `git diff --check` passed. Following Cameron's source acceptance, `main` was merged and Gitea-published as above; that source-integration documentation closeout changed no application code. At that source handoff, production deployment, migration and live policy changes were unapproved and blocked by the recovery-contract transition. Cameron later authorized the deployment effort; the current pre-cutover state is below.

## Deployment prerequisite — metadata-v4 recovery transition (source verified, not deployed)

After the source was accepted and published, Cameron authorized deployment. The live Sprint 11 producer's signed metadata v3 requires exactly twelve migrations; it cannot attest migration 13 or its two new durable sets. The separate `sprint-12-metadata-v4` source branch adds a signed v4 contract with fourteen exact counts, including `AgentPermissions` and `AgentPermissionChanges`, and the exact thirteen ordered public migration IDs. The new producer refuses an unmigrated schema. Historical signed v2/v3 quartets retain their original version-specific validation and recorded immutable image requirements; no inferred zeros or schema upgrade during restore. The operational candidate inventory has no new dependency. Old installed candidate, images, keys and backups must remain available for the pre-upgrade recovery point.

An independent Pi review found **no critical/significant issue** (`artifacts/s12-v4-review.md`). It reproduced an inherited minor lock-test defect: missing lifecycle arguments meant the old test never reached its expected lock. A test-only correction now uses valid arguments and disposable global-lock custody; its four-test file passed. The bounded affected tooling closeout passed **142/146**, with four Linux-only skips on Windows. A real disposable PostgreSQL rehearsal migrated a synthetic twelve-migration database containing active/inactive agents, tokens, a session, memberships and a pending draft; pre-existing rows stayed byte-identical. Migration 13 created both old-agent policy baselines; one synthetic audit record and the immutable trigger survived a custom-format dump/restore into a second empty database. Versioned counts, all thirteen IDs and exact restored rows matched. Both named disposable databases were dropped. This did **not** exercise the signed encrypted producer, Data Protection key restoration or production images.

**Current runtime remains Sprint 11.** No Nora migration, candidate installation, schedule change, live policy edit or deployment occurred in this prerequisite stage. The next gates are native Linux/real-container acceptance, immutable candidate/release publication, verified fresh v3 pre-upgrade backup and off-host custody, exact-image migration/start, then a new signed v4 backup, off-host verification and disposable encrypted restore. Production rollback cannot be a blind old-image retag after migration; retain the reviewed pre-upgrade backup and recovery path.

## Practical code-reading map

1. Four fixed action names, fail-closed evaluation and existing conversation eligibility: `backend/Nexus.Infrastructure/AgentAuthorization.cs:10-26`, `ConversationAccess.cs:8-15`.
2. Connector auth, own-status minimization, source gate and inbox cursor filtering: `backend/Nexus.Infrastructure/IntegrationStore.cs:20-106`; transport DTOs: `backend/Nexus.Application/Agents.cs:5-31`.
3. New restricted defaults, admin save lock order and audit write: `backend/Nexus.Infrastructure/AgentStore.cs:21-107`; admin route: `backend/Nexus.Api/Program.cs:256-263`.
4. Human review-time permission recheck and pending preservation: `backend/Nexus.Infrastructure/ApprovalStore.cs:47-74`.
5. Database migration baseline/immutable audit and reversible schema: `backend/Nexus.Infrastructure/Migrations/20261212053229_AgentActionPermissions.cs:73-110`; UI editing: `src/ManageAgents.tsx:5-9,93-145`.
6. Focused full-state and concurrency checks: `backend/Nexus.Tests/AgentPermissionTests.cs`, `AgentPermissionRaceTests.cs`, `AgentPermissionMigrationTests.cs`; disposable browser journey: `tests/live-agent-permissions.spec.ts`.
