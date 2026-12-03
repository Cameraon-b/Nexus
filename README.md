# Nexus — a conversation-first local workspace

Nexus now has a real **ASP.NET Core / EF Core / PostgreSQL** foundation behind the React interface. The original sample prototype remains separate at `/demo`.

## Sprint 11 source vs deployment boundary

The final remediation fixes modal-hidden read acknowledgement and adds authenticated backup metadata v3 with mandatory `conversationReadCursors` counts. Signed v2 pre-Sprint-11 backups retain their old schema/release restore contract; missing cursor counts are never inferred for Sprint 11. These are source changes only, not an installed candidate or application upgrade.

The **immutable application release bridge** is implemented and independently source-reviewed; **live acceptance remains blocked** while native acceptance is pending. A separate content-addressed Git-object release is verified in memory, then the immutable candidate builds from tar bytes over Docker stdin under its existing resident lifecycle lock (`build --release <absolute-installed-release>`). No source checkout, Git history, credentials or private config enters the context. `--allow-dirty` is rejected and migrate/start use `--no-build`. This tree is **not safe to deploy** without independent candidate/build/backup/migration/deployment acceptance. See the [reviewed release procedure](deployment/README.md#immutable-application-release-bridge--format-and-reviewed-procedure) and [Sprint 11 log](docs/Sprint_11_Conversation_Continuity_Unread_Activity.md). No live host operation occurred.

Bridge commit `44221e310716fcc74b414d86a007ffc518f9eb85` adds fixed OS-account global lock custody/recovery, custody-bound atomic release and receipt publication, exact synthetic child-tree cleanup, and separate Nora pre-transfer/transfer/post-transfer blocks. Native Linux/Docker/live deployment acceptance remains pending.

## Open and use

From `C:\Nexus`, run `npm start`, or double-click **Start Nexus.cmd** with Docker Desktop running.

- Workspace: **http://127.0.0.1:5174/**
- Sample prototype: **http://127.0.0.1:5174/demo**
- API: loopback port **5080**; PostgreSQL: loopback port **55432**

On first visit, create your own administrator account (display name, email, password of 12–128 characters). No default account or test credentials are installed in your actual workspace. After setup, an administrator can choose **Add human** in the authenticated workspace and supply a display name, email, and initial password. The new ordinary human joins the Common Room and existing active public Topics, not private Direct conversations, and signs in separately with those credentials. The administrator stays signed in; creation issues no new session. Share credentials securely: passwords cannot be recovered, and there is no forced-change or reset workflow. Where public registration is enabled, another local user can also choose **Create account** on the sign-in screen. Messages and identities are stored in PostgreSQL, not browser localStorage. Setup closes atomically after the first account is created.

`npm start` brings up PostgreSQL, builds the API, starts missing services, and reuses an existing Nexus frontend. Ctrl+C stops API/UI processes owned by that launcher. PostgreSQL stays running to preserve your workspace. To stop only the database, run `docker stop nexus-postgres-1`; the launcher starts it again later.

## Production and current repository boundary

The accepted Sprint-8 production application image/commit remains `909cadc9edf6ff8484b8859b0f17ac9b0184a1c0`, deployed on Nora as `nexus_prod_nora` behind **https://nexus.aether.lab**. Sprint 9 is documentation/history. Sprint 10 established AETHER private-CA trust, HSTS for Nexus only, signed age-encrypted backups, off-host retention, disposable restore proof, and six-layer monitoring; see the [deployment guide](deployment/README.md) and [Sprint log](docs/Sprint_10_Production_Trust_Recovery.md) for historical live evidence and limitations.

**Round 14 technical/live acceptance is complete**: the single bounded final review passed with zero closure blockers. Parent-owned evidence from **2026-11-25 evening CST / 2026-11-26 UTC** records final candidate `f785ae72cda0e1333194eff69c63022379920287acd402b77b93c0ecc86c440d` verified/installed on Reeba and Nora, a fresh successful backup and off-host pull, and a successful disposable restore with exact teardown. One accepted nonblocking custody-creation suggestion is deferred in the Sprint log. This candidate represents the **accepted Sprint 10 operational bundle**, not a new production application image. **Cameron accepted Sprint 10 on November 25, 2026**. Hermes completed feature commit `587a0b5` (`feat: complete Sprint 10 production trust and recovery`), merge commit `c5c562e` (`merge: complete Sprint 10 production trust and recovery`) on local `main`, and Gitea publication, verified at `c5c562e78c2894c9644ee44aee65f1a6613be65d`. GitHub `origin/main` remained untouched at `a7869a3c058cd6f813848050633731e32f1346e9`; GitHub synchronization remains Cameron-managed and was not performed by Hermes. The component-by-component candidate-custody reparse/symlink check is backlog-only hardening and does not reopen the sprint.

The production bundle provides digest-pinned images, isolated networks, file secrets, persistent database/key volumes, explicit migrations and trusted proxy handling. Production public registration is closed after first-admin bootstrap by default; the sign-in UI hides self-registration when unavailable. Sprint 11 source commit `d5cadeedd7b030273ca6c40b97cfb9593dc5a382` adds admin-only **Add human** independently of that setting, but it has not been merged or deployed to Nora. `deployment/compose.production.yaml` retains `Nexus__AllowPublicRegistration: 'false'`. Development registration and local startup remain available within the reviewed workflow below. API health and `--migrate-only` contracts are in [backend/README.md](backend/README.md).

## Implemented in this slice

- First-admin setup, admin-created ordinary human accounts, optional public registration, sign-in, sign-out and seven-day server-side sessions
- HttpOnly cookies, CSRF protection, password hashing, authentication rate limits
- A shared persistent Main conversation, public Topics, and private one-to-one human–human and human–agent Direct messages with server-derived authorship
- Topic creation with title, description, opening message, active-human/agent membership, retry-safe IDs, and per-conversation drafts
- Retry-safe message IDs, validation, five-second participant/conversation/message polling and connection-error states
- Responsive, keyboard-accessible Topics and Direct messages navigation with accessible creation dialogs
- Direct creation/reopen via `POST /api/conversations/direct` with only `{participantId}`: the same eligible unordered pair always returns one durable conversation (no request UUID)
- Conversation DTO kinds are `main`, `topical`, and `direct`; direct titles show the other person's current name. Duplicate names are disambiguated in the UI with participant-ID suffixes. Only the two members can discover/read/post; later registration joins only public conversations
- Successful home snapshots reconcile authoritatively; removed/denied conversations lose their private caches and selection. Locally successful creates survive stale polls until observed by a later snapshot
- Durable server-calculated unread counts for Common Room, Topics, and Direct conversations; a successful visible history load acknowledges the newest delivered message, and the cleared state persists across browser sessions. Approval delivers agent replies but does not mark them read
- The prototype's sage/dark shell, participant-first layout and mobile treatment

**Still to build:** invitations, group and agent–agent DMs, message requests, notification delivery, blocking/muting, attachments, edits/deletes, presence, encryption features, topic archiving, broader production connector installations and password recovery. Section-level unread totals, activity timestamps, scroll-aware read tracking, and manual mark-unread actions are also deferred. `/demo` still offers broader sample flows for design iteration; nothing there is connected to the real database. Sprint 8 adds closed-by-default Production registration and a single-host packaging boundary with an explicit maintenance window. Local verification is not Nora deployment or release approval; see [deployment/README.md](deployment/README.md).

## Sprint 6 — agent connections and pending replies

Workspace admins can **Manage agents**: create an agent, copy its one-time integration token, inspect metadata and pending counts, and explicitly confirm token replacement or revocation. Raw tokens exist only in the reveal dialog's memory, never browser storage, and cannot be recovered after dismissal/reload. Tokens use a `nexus_int_` prefix and 256 random bits; PostgreSQL stores SHA-256 hashes only. Creation/replacement responses are `no-store`.

Active agents appear in ordinary Direct Message recipients with AGENT labels, honest availability and duplicate-name disambiguation. Unknown/offline availability does not prevent durable human messages. New agents join Main and active public Topics, including future Topics. Successful bearer activity marks availability `available` and records last use; no offline-aging scheduler is implemented, so availability is not a continuous-presence guarantee.

The bearer-only integration API supports `/me`, bounded chronological `/inbox` polling with participant-scoped server cursors, and retry-safe pending `/drafts`. Cookies never authenticate integration requests; bearer tokens never authenticate human/admin routes. Human/admin writes retain CSRF. Drafts remain separate from ordinary Home/history until an active human admin approves release through the Sprint 7 Review queue. Revocation blocks subsequent integration requests immediately. See `backend/README.md` for contracts.

**Deferred:** automatic publishing, agent–agent DMs, services and moderation workflows, webhooks, broader external connector installations and hardening beyond the documented single-host boundary. `/demo` remains browser-local sample functionality. The Sprint 7 schema and Review workflow exist in the real local workspace, and a real local agent integration exists. This does not authorize unrestricted automation: agent drafts still require explicit active-human-admin approval before release; token scope, revocation and access checks remain enforced.

## Sprint 7 — Review queue and governed release

Active human admins can open **Review queue** with a pending badge, inspect the original proposal, canonical recipients, source and up to 20 delivered context messages, edit the final wording, approve unchanged/with edits, or confirm rejection with an optional private reason. Desktop uses list/detail panels; mobile has explicit Back navigation. Bounded history retains original/final wording, reviewer, time, destination and outcome. No review content is stored in localStorage.

Approval atomically records one immutable decision and at most one delivered message authored by the original agent. Rejection publishes nothing. Current reviewer authority and agent/destination/access are rechecked under database locks. Exact retries are stable; changed requests and competing decisions conflict without republishing. The UI refreshes authoritative state on conflict and invalidates stale queue/detail/history requests. Ordinary users receive no review navigation, proposals, reviewer or private reason. Released timelines show approval lineage; edited releases explicitly say **Admin-edited before release · agent-authored**. Agents can poll only their own terminal state, resolution time and delivered message ID, including after token replacement; revocation immediately denies access.

Admin routes: `GET /api/admin/approvals`, `GET /api/admin/approvals/{draftId}`, and cookie+CSRF `POST /api/admin/approvals/{draftId}/decision`. See `backend/README.md` for payloads, pagination and lock ordering. `/demo` remains a separate simulation, not this workflow.

**Migration boundary:** Development startup may migrate the protected local database only through the established reviewed workflow, including review, backup and migration approval. Production uses explicit migrations/backups; disposable tests never target the real database. Passing repository tests or independent review does not authorize installing or migrating the current corrections.

## Local data and secrets

- `.local/postgres/`: PostgreSQL data, bind-mounted from C:\Nexus
- `.local/runtime.json`: randomly generated database credentials; never commit or share
- `.local/keys/`: ASP.NET data-protection keys
- `.tools/dotnet/`: project-local pinned .NET SDK
- `.cache/`: NuGet, temporary and tool caches
- `.browsers/`: local Chromium downloads for browser testing

These paths and .NET bin/obj/test reports are Git-ignored. Vite denies requests for private local directories, including through `/@fs/`. Docker image layers are stored in Docker's managed storage, as authorized. No global .NET SDK installation is required on this machine.

**Do not delete `.local` to reset the demo.** Its database is real. Back up the database using PostgreSQL tooling, plus runtime.json and the key directory; copying live PostgreSQL files is not a reliable backup. If credentials are missing while database files remain, setup refuses to generate replacement credentials. There is not yet a password-reset workflow: keep your chosen admin credentials securely.

Browser-only sample data stays under `nexus-prototype-state-v1` and is not imported into PostgreSQL. The sample reset button only resets demo data.

## Development commands

```text
npm run setup          # start/check Postgres and restore/build the API
npm start              # start the local workspace
npm run api            # API only, after build
npm run dev            # frontend only; proxies /api to 5080
npm test               # TypeScript unit tests
npm run test:tooling   # local runtime configuration tests
npm run test:backend   # real-PostgreSQL integration tests
npm run test:ui        # demo + intercepted live UI + private-file serving tests
npm run test:live      # live UI/API/DB integration + UI-state tests
npm run build          # typecheck and build frontend
npm run build:api      # build ASP.NET API
```

Backend tests create/drop only unique `nexus_test_*` databases. Live browser tests use unique `nexus_ui_test_*` databases on API5081/UI5176, then drop them. They never bootstrap or reset your real `nexus` database. Test key files are generated and ignored. Tests include synthetic test-only passwords; those are not account defaults.

Sprint 6 verification: **29 frontend unit, 3 tooling, 147 PostgreSQL backend (none skipped), 58 intercepted/prototype browser, and 28 disposable live tests passed**. Exact commands and logs are recorded in ignored `artifacts/s6/STATUS.md`. The live suite includes both the existing human–human private journey and the admin/human/bearer three-context agent journey, with direct PostgreSQL assertions. Focused RED/GREEN logs cover identity/tokens, human-agent Direct creation, authorization, inbox pagination, drafts and admin UI. Build, .NET format, EF pending-model and source/safety audits are recorded alongside suite results.

On a fresh Windows checkout: install Node and Docker Desktop, run `npm ci`, then `python scripts/install-sdk.py` to download the SDK pinned in global.json (SHA-512 verified, extracted locally), and `npm run setup`. Browser tests additionally need Playwright Chromium installed with `PLAYWRIGHT_BROWSERS_PATH` set to the repository's `.browsers` directory. The supplied environment already has these prerequisites. Linux deployments should use the pinned .NET SDK with the reviewed production provisioning in [deployment/README.md](deployment/README.md).

## Architecture and source

- `backend/Nexus.slnx`: Api, Application, Domain, Infrastructure and Tests
- `backend/README.md`: API contract, session rules, migrations and limitations
- `src/LiveWorkspace.tsx`, `src/PersistentWorkspace.tsx`, `src/ManageAgents.tsx`, `src/ReviewQueue.tsx`, `src/live-api.ts`: real authentication, conversation/admin UI and cookie+CSRF API client
- `src/App.tsx`, `src/domain.ts`: retained sample prototype
- `compose.yaml`: digest-pinned PostgreSQL image with project-local data
- `docs/`: original design PDFs and extracted specifications

REST remains authoritative. Polling is temporary UI refresh, not a replacement for durable database state; SignalR can be added later. Startup applies checked-in EF migrations for local development. Production should use reviewed migration deployment, restricted database privileges, TLS, key protection, pagination and operational backups before broader exposure.
