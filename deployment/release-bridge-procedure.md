## Sprint 12 recovery transition — completed December 13, 2026 CST

The steps below are the reviewed procedure and historical acceptance gates, not permission to repeat a live migration. Application commit `9640d29d602b4ab7098b8cf4a2a0a66decdc062a` is running on Nora with migration 13. Native isolated Linux backup, off-host disposable restore, a fresh signed v3 pre-upgrade recovery point, exact-image cutover, signed v4 producer backup, off-host pull, real encrypted disposable restore and the updated timer/task were verified. The December 13 on-demand off-host task returned zero. Source review and bounded tests remain separate evidence; see `docs/Sprint_12_Agent_Permissions.md` for live readback and limitations.

1. Inventory and retain the accepted Sprint 11 **v3 producer candidate and configuration**, its immutable application images/release/receipt, existing backup generations, independent recipient/verifier pins and offline recovery identities. Do not overwrite candidate contents or change v3's twelve-ID contract. Complete and verify the pre-upgrade v3 backup with that retained candidate while the schema and config still describe Sprint 11. The new candidate's producer refuses twelve migrations; it is not the pre-upgrade producer.
2. Independently approve/package/verify/install the new operational candidate alongside the retained candidate on Nora and Reeba using the existing closed-inventory procedure below. Aggregate, envelope, backup, recovery, restore and pull modules plus all their operational helpers are already inventoried; no new executable dependency or config schema is introduced. New verification/pull/restore accepts historical signed v2/v3 quartets only under their original contracts and recorded immutable images. Preserve those images for old restores; never substitute the Sprint 12 image.
3. Use the approved release/build-receipt path below for Sprint 12. Gate migration 13 on the verified pre-upgrade backup and approved recovery path. Only after separately approved exact-image migrate/start succeeds may the producer transition to v4 for exactly thirteen ordered IDs ending in `20261212053229_AgentActionPermissions`. This tooling patch adds no grants/seeds. Existing migration 13 inserts the pre-Sprint-12 effective baseline for existing agents (including inactive agents); that behavior is unchanged and belongs to the separately approved application migration, not an autonomous policy change.
4. Under separate approval, reconcile Nora's producer service/wrapper candidate reference and release-specific private config, and Reeba's pull/restore candidate reference. Preserve prior config for historical operations. Coordinate scheduled execution with the cutover; never let v4 run as a supposed successful pre-upgrade backup. Check private monitoring/version assumptions without printing config or credentials. Existing recipient/signing/verification configuration formats are unchanged; no key rotation is implied. Any historical recipient generation still needs its independently approved pin/identity configuration.
5. Require a fresh signed **metadata v4** quartet with fourteen exact counts (including `agentPermissions` and `agentPermissionChanges`) and the exact thirteen ordered `migrationIds`. Verify producer restart/health and quartet authenticity, off-host pull/reverification, and restore to a uniquely named `nexus_s10_restore_*` disposable project using recorded images. Check both permission counts, every prior count, ordered IDs and key fingerprint, application/status probes and verified exact-project cleanup. Preserve evidence on refusal; no success/notification bypass. A v3 success cannot stand in for this post-upgrade v4 proof.
6. Record live completion only after approved verification. At the pre-cutover source stage, tests used synthetic data and injected Docker/age seams; the real disposable v3-data → migration-13 → v4 dump/restore rehearsal later passed and both databases were dropped. Native isolated backup/restore and the live signed recovery path also passed under the later deployment authorization. Do not use the protected `nexus` database or normal local application for future rehearsals.

The accepted Sprint 11 evidence in other documents remains historical. Existing commands below retain the reviewed lifecycle/locking/receipt procedure, not permission to execute it now.

### 1–3. Reeba: approved clean Gitea main, public packages (PowerShell)

Future authorized operation only. Publication/merge is a separate approval gate; this sequence fetches and verifies already accepted `gitea/main`, and does not push. The four existing absolute custody roots below must have approved non-reparse ancestry and be outside the checkout and each other. Do not run against this dirty review checkout. `Read-Host` inputs are public independently approved identities, not credentials.

```powershell
$ErrorActionPreference = 'Stop'
function Require-Exit { if ($LASTEXITCODE -ne 0) { throw 'External command refused' } }
$Source = 'C:\Nexus'
$ReleaseCustody = 'C:\Nexus Application Releases'
$OpsCustody = 'C:\Nexus Operations'
$Packages = 'C:\Nexus Public Packages'
$TransferRoot = 'C:\Nexus Transfer'
Set-Location -LiteralPath $Source
git fetch gitea main; Require-Exit
git switch main; Require-Exit
$Commit = (git rev-parse HEAD).Trim(); Require-Exit
$RemoteCommit = (git rev-parse refs/remotes/gitea/main).Trim(); Require-Exit
$ApprovedCommit = Read-Host 'Independently approved full commit'
if ($Commit -cnotmatch '^[a-f0-9]{40}$' -or $Commit -cne $ApprovedCommit -or $Commit -cne $RemoteCommit) { throw 'Commit mismatch' }
$Dirty = @(git status --porcelain=v1 --untracked-files=all); Require-Exit
if ($Dirty.Count -ne 0) { throw 'Clean checkout required' }
$ReleaseId = (node "$Source/scripts/production-release.mjs" construct --source $Source --commit $Commit --custody $ReleaseCustody).Trim(); Require-Exit
if ($ReleaseId -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid release ID' }
$Release = Join-Path $ReleaseCustody $ReleaseId
$Verified = (node "$Source/scripts/production-release.mjs" verify --release $Release).Trim(); Require-Exit
if ($Verified -cne $ReleaseId) { throw 'Release mismatch' }
$ReleasePackage = Join-Path $Packages "$ReleaseId.json"
node "$Source/scripts/production-release.mjs" package --release $Release --output $ReleasePackage; Require-Exit
$CandidateId = (node "$Source/scripts/production-candidate.mjs" construct --source $Source --custody $OpsCustody).Trim(); Require-Exit
if ($CandidateId -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid candidate ID' }
$Candidate = Join-Path $OpsCustody "tools/candidates/$CandidateId"
$Verified = (node "$Source/scripts/production-candidate.mjs" verify --candidate $Candidate).Trim(); Require-Exit
if ($Verified -cne $CandidateId) { throw 'Candidate mismatch' }
$CandidatePackage = Join-Path $Packages "$CandidateId.json"
node "$Source/scripts/production-candidate.mjs" package --candidate $Candidate --output $CandidatePackage; Require-Exit
$Stage = Join-Path $TransferRoot ([Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Stage | Out-Null
foreach ($Package in @($ReleasePackage, $CandidatePackage)) {
    $Item = Get-Item -LiteralPath $Package
    if ($Item.Length -gt 201326592 -or $Item.Length -le 0) { throw 'Package bound' }
    Copy-Item -LiteralPath $Package -Destination $Stage
    $Copied = Join-Path $Stage $Item.Name
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Copied).Hash -cne (Get-FileHash -Algorithm SHA256 -LiteralPath $Package).Hash) { throw 'Copy mismatch' }
}
if (@(Get-ChildItem -LiteralPath $Stage -Force).Count -ne 2) { throw 'Staging inventory' }
$ReleaseSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Stage "$ReleaseId.json")).Hash.ToLowerInvariant()
$CandidateSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Stage "$CandidateId.json")).Hash.ToLowerInvariant()
if ($ReleaseSha256 -cne $ReleaseId) { throw 'Release package ID mismatch' }
if ((Get-Content -Raw -LiteralPath (Join-Path $Stage "$CandidateId.json") | ConvertFrom-Json).id -cne $CandidateId) { throw 'Candidate package ID mismatch' }
$NoraUser = Read-Host 'Approved SSH user'
$NoraHost = Read-Host 'Approved SSH host'
if ($NoraUser -notmatch '^[a-z_][a-z0-9_-]*$' -or $NoraHost -notmatch '^[a-zA-Z0-9.-]+$') { throw 'Invalid transport endpoint' }
$NoraStage = '/srv/nexus/transfer/' + (Split-Path -Leaf $Stage)
# Stop here. Run Nora pre-transfer below before the separate Reeba transfer block.
# Record only these public values on the authenticated review channel:
$Commit; $ReleaseId; $CandidateId; $ReleaseSha256; $CandidateSha256; $NoraStage
```

### 4. Nora pre-transfer: exact empty private staging (Bash)

A package never installs itself. Before transfer, the approved operator creates the exact public transfer directory below using the recorded staging leaf. Choose exactly one `BOOTSTRAP_MODE`: `accepted-candidate` uses an already installed independently accepted candidate with the **current** inventory/installer contract; `verified-closure` uses a separately transferred independently hash-verified bootstrap closure. Leave every input for the other mode empty. Neither mode obtains bootstrap files or its authenticated hash list from either incoming package. Only successful mode-specific verification sets `BOOTSTRAP_CLI`. The complete bootstrap closure is `scripts/production-candidate.mjs`, `scripts/production-candidate-inventory.mjs`, `scripts/production-candidate-binding.mjs`, `scripts/production-candidate-custody.mjs`, `scripts/production-system-python.mjs`, and `scripts/candidate-custody.ps1`, preserving the `scripts/` layout. Verify every closure file against the separately authenticated approved SHA-256 list and protect it read-only before use. An old candidate with a different closed inventory is not a compatible installer. For a separate closure, the executable verifier below checks the separately authenticated list's digest, exact six-file inventory and every member hash before protecting the directory read-only. Authenticate the list and its digest outside both incoming packages and the closure itself; do not trust a manifest transported inside an unapproved package. Candidate mode calls real `verify --candidate`; closure mode never treats six files as a full candidate. Post-transfer repeats the chosen verification immediately before the real installer.

Existing approved roots: `/srv/nexus/shared/tools/candidates`, `/srv/nexus/releases`, `/srv/nexus/build-receipts`, `/srv/nexus/transfer`. They are distinct, operator-owned and non-reparse; receipts/releases are outside the entire shared private/operation custody. The lifecycle tools enforce read-only member custody, canonical ancestry and no-clobber installation. No config/secret values enter transfer or evidence.

```bash
set -euo pipefail
read -r -p 'Approved full commit: ' COMMIT
read -r -p 'Approved release ID: ' RELEASE_ID
read -r -p 'Approved candidate ID: ' CANDIDATE_ID
read -r -p 'Approved release package SHA-256: ' RELEASE_SHA256
read -r -p 'Approved candidate package SHA-256: ' CANDIDATE_SHA256
read -r -p 'Approved staging leaf (32 lowercase hex): ' STAGE_LEAF
read -r -p 'Bootstrap mode (accepted-candidate or verified-closure): ' BOOTSTRAP_MODE
read -r -p 'Accepted bootstrap ID (candidate mode only): ' BOOTSTRAP_ID
read -r -p 'Accepted bootstrap path (candidate mode only): ' BOOTSTRAP_CANDIDATE
read -r -p 'Verified closure directory (closure mode only): ' BOOTSTRAP_CLOSURE
read -r -p 'Separately authenticated hash list path (closure mode only): ' BOOTSTRAP_MANIFEST
read -r -p 'Separately authenticated hash list SHA-256 (closure mode only): ' BOOTSTRAP_MANIFEST_SHA256
[[ "$COMMIT" =~ ^[a-f0-9]{40}$ && "$STAGE_LEAF" =~ ^[a-f0-9]{32}$ ]]
for ID in "$RELEASE_ID" "$CANDIDATE_ID" "$RELEASE_SHA256" "$CANDIDATE_SHA256"; do [[ "$ID" =~ ^[a-f0-9]{64}$ ]]; done
STAGE="/srv/nexus/transfer/$STAGE_LEAF"
# Fail closed: no installer is selected until its own verification succeeds.
unset BOOTSTRAP_CLI
verify_bootstrap() {
 case "$BOOTSTRAP_MODE" in
 accepted-candidate)
  [[ "$BOOTSTRAP_ID" =~ ^[a-f0-9]{64}$ && "$BOOTSTRAP_CANDIDATE" = "/srv/nexus/shared/tools/candidates/$BOOTSTRAP_ID" ]]
  test -z "$BOOTSTRAP_CLOSURE$BOOTSTRAP_MANIFEST$BOOTSTRAP_MANIFEST_SHA256"
  test "$(node "$BOOTSTRAP_CANDIDATE/scripts/production-candidate.mjs" verify --candidate "$BOOTSTRAP_CANDIDATE")" = "$BOOTSTRAP_ID"
  BOOTSTRAP_CLI="$BOOTSTRAP_CANDIDATE/scripts/production-candidate.mjs"
  ;;
 verified-closure)
  test -z "$BOOTSTRAP_ID$BOOTSTRAP_CANDIDATE"
  test -n "$BOOTSTRAP_CLOSURE" && test -n "$BOOTSTRAP_MANIFEST"
  [[ "$BOOTSTRAP_MANIFEST_SHA256" =~ ^[a-f0-9]{64}$ ]]
  # This verifier is independent of both incoming packages and the closure.
  /usr/bin/python3 -I - "$BOOTSTRAP_CLOSURE" "$BOOTSTRAP_MANIFEST" "$BOOTSTRAP_MANIFEST_SHA256" "$STAGE" 2>/dev/null <<'PY'
import hashlib, os, pathlib, re, stat, sys
root, manifest, digest, stage = map(str, sys.argv[1:])
def canonical(p):
 assert os.path.isabs(p) and os.path.realpath(p) == p
 return pathlib.Path(p)
r, m, s = map(canonical, (root, manifest, stage))
assert r != s and r not in s.parents and s not in r.parents
assert m != s and s not in m.parents and m != r and r not in m.parents
expected = sorted('scripts/' + n for n in ('production-candidate.mjs','production-candidate-inventory.mjs','production-candidate-binding.mjs','production-candidate-custody.mjs','production-system-python.mjs','candidate-custody.ps1'))
assert m.is_file() and not m.is_symlink() and m.stat().st_nlink == 1
raw = m.read_bytes()
assert hashlib.sha256(raw).hexdigest() == digest
lines = raw.decode('ascii').splitlines()
assert len(lines) == 6
entries = [re.fullmatch(r'([a-f0-9]{64}) [ *](scripts/[^\s]+)', line) for line in lines]
assert all(entries) and sorted(e[2] for e in entries) == expected
actual = sorted(str(p.relative_to(r)).replace(os.sep,'/') for p in r.rglob('*') if not p.is_dir())
assert actual == expected
assert sorted(str(p.relative_to(r)) for p in r.rglob('*') if p.is_dir()) == ['scripts']
for p in [r, *r.rglob('*')]:
 st = p.lstat()
 assert not p.is_symlink() and st.st_uid == os.getuid()
 assert stat.S_ISDIR(st.st_mode) or (stat.S_ISREG(st.st_mode) and st.st_nlink == 1)
for e in entries:
 assert hashlib.sha256((r / e[2]).read_bytes()).hexdigest() == e[1]
PY
  # Never call candidate verify on a standalone closure.
  chmod -R u=rX,go= -- "$BOOTSTRAP_CLOSURE" 2>/dev/null
  BOOTSTRAP_CLI="$BOOTSTRAP_CLOSURE/scripts/production-candidate.mjs"
  ;;
 *) return 1 ;;
 esac
}
verify_bootstrap
test "$(realpath -e -- /srv/nexus/transfer)" = /srv/nexus/transfer
(umask 077; mkdir -- "$STAGE")
test ! -L "$STAGE" && test -d "$STAGE"
test "$(stat -c %a -- "$STAGE")" = 700
test "$(stat -c %u -- "$STAGE")" = "$(id -u)"
test "$(find "$STAGE" -mindepth 1 -maxdepth 1 | wc -l)" -eq 0
STAGE_IDENTITY=$(stat -c '%d:%i' -- "$STAGE")
printf '%s\n' NEXUS_TRANSFER_READY
```

Keep this Nora shell and its validated variables for post-transfer. Do not rerun pre-transfer against an existing stage. Failure retains evidence; never reuse a different stage with the old variables.

### 5a. Reeba transfer (PowerShell)

Only after the authenticated public ready marker, continue in the Reeba shell from steps 1–3. No directory creation occurs during transfer.

```powershell
if ($ReleaseId -cnotmatch '^[a-f0-9]{64}$' -or $CandidateId -cnotmatch '^[a-f0-9]{64}$' -or $ReleaseId -ceq $CandidateId) { throw 'Invalid package identities' }
if ($NoraUser -notmatch '^[a-z_][a-z0-9_-]*$' -or $NoraHost -notmatch '^[a-zA-Z0-9.-]+$' -or $NoraStage -cnotmatch '^/srv/nexus/transfer/[a-f0-9]{32}$') { throw 'Invalid transfer destination' }
scp -- (Join-Path $Stage "$ReleaseId.json") (Join-Path $Stage "$CandidateId.json") "${NoraUser}@${NoraHost}:$NoraStage/"; Require-Exit
```

### 5b. Nora post-transfer: verify and install (Bash)

Continue in the same Nora shell. Exactly two regular single-link package files are required. On any failure retain the exact stage for diagnosis; cleanup is reached only after both installations and verifications succeed.

```bash
test ! -L "$STAGE" && test -d "$STAGE"
test "$(stat -c '%d:%i' -- "$STAGE")" = "$STAGE_IDENTITY"
test "$(find "$STAGE" -mindepth 1 -maxdepth 1 | wc -l)" -eq 2
for PACKAGE in "$STAGE/$RELEASE_ID.json" "$STAGE/$CANDIDATE_ID.json"; do
 test ! -L "$PACKAGE" && test -f "$PACKAGE"
 test "$(stat -c %h -- "$PACKAGE")" -eq 1
done
printf '%s  %s\n' "$RELEASE_SHA256" "$STAGE/$RELEASE_ID.json" "$CANDIDATE_SHA256" "$STAGE/$CANDIDATE_ID.json" | sha256sum --check --strict -
test "$RELEASE_SHA256" = "$RELEASE_ID"
verify_bootstrap
test "$(node "$BOOTSTRAP_CLI" install --package "$STAGE/$CANDIDATE_ID.json" --custody /srv/nexus/shared)" = "$CANDIDATE_ID"
CANDIDATE="/srv/nexus/shared/tools/candidates/$CANDIDATE_ID"
test "$(node "$CANDIDATE/scripts/production-candidate.mjs" verify --candidate "$CANDIDATE")" = "$CANDIDATE_ID"
test "$(node "$CANDIDATE/scripts/production-release.mjs" install --package "$STAGE/$RELEASE_ID.json" --custody /srv/nexus/releases)" = "$RELEASE_ID"
RELEASE="/srv/nexus/releases/$RELEASE_ID"
test "$(node "$CANDIDATE/scripts/production-release.mjs" verify --release "$RELEASE")" = "$RELEASE_ID"
test "$(stat -c '%d:%i' -- "$STAGE")" = "$STAGE_IDENTITY"
printf '%s  %s\n' "$RELEASE_SHA256" "$STAGE/$RELEASE_ID.json" "$CANDIDATE_SHA256" "$STAGE/$CANDIDATE_ID.json" | sha256sum --check --strict -
rm -- "$STAGE/$RELEASE_ID.json" "$STAGE/$CANDIDATE_ID.json"
rmdir -- "$STAGE"
```

Reconcile the private config to exactly `NEXUS_COMMIT=$COMMIT` using the existing nonlogging private procedure; never print resolved config/secret values. For Sprint 12, preserve the accepted Sprint 11 v3 producer/config on the old twelve-migration schema until the separately approved v4 producer transition above.

### 6–7. Nora: completed receipt and exact-ID lifecycle (Bash)

Only after independent build acceptance and the separately approved backup/quiesce/upgrade gate: retain old images/candidate, secret, verified authenticated pre-upgrade PostgreSQL/key backup and the separately reviewed v3→v4 producer transition (the earlier v2→v3 transition is historical). The commands below do not themselves grant this approval.

```bash
read -r -p 'Approved exact production project: ' PROJECT
[[ "$PROJECT" =~ ^nexus_prod_[a-z0-9_]+$ ]]
CONFIG='/srv/nexus/shared/config/production.env'
RECEIPT_CUSTODY='/srv/nexus/build-receipts'
COMPLETED=$(node "$CANDIDATE/scripts/production.mjs" build --project "$PROJECT" --config-file "$CONFIG" --release "$RELEASE" --receipt-custody "$RECEIPT_CUSTODY")
RECEIPT_ID=$(printf '%s' "$COMPLETED" | node --input-type=module -e 'let s="";for await(const b of process.stdin)s+=b;const r=JSON.parse(s);if(!/^[a-f0-9]{64}$/.test(r.id))process.exit(1);console.log(r.id)')
RECEIPT="$RECEIPT_CUSTODY/$RECEIPT_ID"
node --input-type=module - "$CANDIDATE" "$RECEIPT" "$COMMIT" "$CANDIDATE_ID" "$RELEASE_ID" "$RECEIPT_ID" <<'NODE'
import {pathToFileURL} from 'node:url';
const [candidate,path,commit,candidateId,releaseId,id]=process.argv.slice(2);
const {verifyReceipt}=await import(pathToFileURL(candidate+'/scripts/production-build-receipt.mjs'));
const r=verifyReceipt(path);
if(r.id!==id||r.commit!==commit||r.candidateId!==candidateId||r.releaseId!==releaseId)process.exit(1);
console.log(r.id);
NODE
# Separate upgrade approval and verified pre-upgrade backup required before these:
node "$CANDIDATE/scripts/production.mjs" migrate --project "$PROJECT" --config-file "$CONFIG" --receipt "$RECEIPT"
node "$CANDIDATE/scripts/production.mjs" start --project "$PROJECT" --config-file "$CONFIG" --receipt "$RECEIPT"
```

Lock order is invariant: host-global Nexus application-image namespace first, project second; release verification/build/receipt publication and receipt verification/Compose consumption retain **both** resident helpers. Global identity is a fixed host-wide native namespace key (no user/project/path component), independent of project, custody/config/candidate/release/receipt path. Project identity is unchanged. Helper death and before/after checks gate each external step. Cleanup retains primary failures. Recovery must verify both retained keys; do not steal unknown stale evidence. The durable global lock is now in a fixed OS-account state root, independent of all installation/config paths; no argv/environment/config override is accepted. Linux derives the real account home through the passwd database; Windows uses the LocalApplicationData known folder. Its private path is never printed. Only after the existing owner-death/custody verification procedure, use these exact non-Docker recovery commands; the global command always recovers the fixed root, even from alternate candidate/config custody:

```bash
node "$CANDIDATE/scripts/production.mjs" recover-operation-lock --project nexus-application-images-v1 --config-file "$CONFIG" --confirm-recover-lock nexus-application-images-v1
node "$CANDIDATE/scripts/production.mjs" recover-operation-lock --project "$PROJECT" --config-file "$CONFIG" --confirm-recover-lock "$PROJECT"
```

Application releases publish only after all three exact members (`RELEASE.json`, `MANIFEST.sha256`, `RELEASE_ID`) are fsynced, protected and verified in a unique private same-filesystem sibling `.release-stage-<custody-leaf>-<six-character-suffix>`. Linux uses the fixed validated `/usr/bin/python3` renameat2(RENAME_NOREPLACE) contract without fallback; Windows uses native no-replace rename. A final ID is never reserved with an incomplete directory. Exact existing finals are idempotent; incomplete/mismatched finals refuse. Normal failures clean only recorded stage identities and preserve primary plus cleanup uncertainty. Crash stages remain outside the final-root inventory and do not block immediate retry; at 32 stage names new staging refuses. After inspecting public evidence and positively establishing original PID/start absence, an operator may invoke `production-release.mjs retire-stage --custody ABSOLUTE_ROOT --stage ABSOLUTE_SIBLING --confirm EXACT_STAGE_LEAF`. Retirement is exact and nonrecursive; live, malformed, torn, populated or foreign state is retained, never repaired or automatically swept.

For both release and receipt Linux publication, the helper opens and retains an FD for the exact staged directory only after verifying its bound identity and **0500** mode. Immediately before the cross-parent `renameat2(RENAME_NOREPLACE)`, FD-bound `fchmod` temporarily grants owner write (**0700**) because Linux must update the directory's `..` entry. Members remain **0400** throughout. A mandatory `finally` restores the same bound object to **0500** through its FD on success, collision or other rename failure, before any success/failure return. Rename failures remain failures; restoration/verification uncertainty fails closed. After restoration on success, the helper fsyncs the moved object and both source and target parents before reporting success, then verifies exact final identity/pathname/ancestry/mode. The caller still performs exact byte/inventory verification. No weaker rename fallback or production argv/env/config bypass exists; Windows behavior is unchanged.

A crash or SIGKILL during this tiny writable transition cannot be made atomic in userspace. Any surviving **0700** stage/final is uncertain evidence: retry/verification must reject it, never accept or auto-repair it. Preserve it for separately reviewed recovery. The ordinary protected crash-stage retry statements above and below do not authorize reuse of a writable object. Native Nora/ext4 acceptance verified the corrected **0500 → 0700 → 0500** transition, exact no-clobber publication, and moved-object/source-parent/target-parent fsync sequence before production use.

A completed receipt is canonical compact JSON plus LF with exact fields `version,commit,releaseId,candidateId,candidateVersion,images` (version and candidateVersion 1); images has exactly `api,frontend`, each a distinct immutable `sha256:<64 lowercase hex>` ID. Inventory is exactly `RECEIPT.json`, `RECEIPT_ID`, `MANIFEST.sha256`, binding SHA-256 of JSON, under its exact ID directory. Receipt JSON is bounded to 4096 bytes; files are regular single-link with non-reparse ancestry and protected read-only custody, installed deterministically/no-clobber. There is no mutable latest receipt. The external receipt root holds at most 256 ID directories with only receipt members, never other subtrees; Git ancestry (including ignored checkout children) refuses without invoking Git. This excludes source custody in either direction. Synthetic CLI tests ignore only the enclosing harness checkout via the test-only preload so all test installations remain under ignored `.local`; synthetic source `.git` custody is still refused. Both builds must pass and inspections verify explicit public labels `org.opencontainers.image.revision`, `org.nexus.release.id`, `org.nexus.candidate.id`, `org.nexus.image.role`. Labels alone authorize nothing. Failed/partial builds publish no completed receipt. Migrate/start require `--receipt`, verify exact candidate/commit/pair under both locks, reject receipt replacement and inspect **IDs**, never tags. A descriptor-free in-memory JSON Compose override is supplied by stdin `-f -`; base Compose remains the reviewed topology. Migrate/API share the API ID; frontend uses its receipt ID. All up commands use `--no-build --pull never`, including PostgreSQL. Tag replacement cannot change consumption; missing/deleted IDs fail without pull/build. Backup retains public tags/commit but accepts ID-based `Config.Image` only if it equals `container.Image`, preserving revision/service and false-success audits.

### Enforced Linux interpreter and live receipt custody (cycle 4)

Linux invokes only the fixed `/usr/bin/python3` path: either a trusted regular file or a root-owned fixed symlink directly resolving to a fully validated absolute canonical regular file. A distro-relative link such as `python3.14` is accepted only when it resolves directly to that canonical target; relative/noncanonical realpath results and symlink chains refuse. The target must be root-owned, executable for all, with no special bits or group/other write. Both the fixed path ancestry (`/`, `/usr`, `/usr/bin`) and every resolved target ancestor must be canonical, root-owned directories with no symlink or group/other write. Missing, dangling or untrusted metadata fails closed. Do not replace distro-managed links or redirect invocation through PATH, argv, environment or private config. Nora's distro-managed `/usr/bin/python3` symlink passed this exact native validation; PATH/HOME/XDG cannot select another interpreter. The same validated interpreter resolves real/effective account identity through `pwd.getpwuid(os.getuid())`, checks POSIX ACL aliases, runs the resident lock helper, and performs `renameat2(RENAME_NOREPLACE)`. Invalid results fail closed without printing custody/home paths.

The pre-provisioned receipt root and immediate staging parent must be canonical, current-account-owned private directories: Linux **0700**, no POSIX ACL access/default aliases, and no symlink ancestry. Higher system ancestors may permit read/traverse but not untrusted ownership or group/other writes. Windows requires a protected ACL at the root and staging parent, owned by the current user, with access only for that user, SYSTEM and Administrators; higher non-volume ancestors cannot grant broad write. The OS volume anchor retains its system traversal/creation policy. Do not silently chmod/repair existing operational custody. Setup approval must establish this contract before invoking the installer, which audits it again; every bind/verify/retire re-audits it, and bound ancestry identities reject replacement. Final receipt directories are **0500**, members **0400** on Linux; Windows finals have protected current-user read/execute with only SYSTEM/Administrators retaining administrative control and no extra read/write principals. Published finals must never be made writable for reuse.

Tests use `scripts/fixtures/receipt-test-preload.mjs` explicitly to exclude only enclosing `.local` harness ancestors after auditing the real synthetic root and staging parent. This loader is excluded from the candidate inventory and is never a production root/ACL override. The serial **exact production native namespace** test first inspects real production owner/evidence, refuses/skips without mutation when occupied, redirects only synthetic durable state, and asserts the native helper's production-branch marker plus live exclusion, exact owner/helper absence, reviewed recovery and reacquisition. Ordinary parallel tests keep unique native names. Linux real-helper tests and privileged Windows owner reassignment remain platform acceptance requirements when unavailable on the source host.

Retirement preserves the **primary retirement** classification and **secondary cleanup** uncertainty together. Release failure alone or alongside retirement failure suppresses success; cleanup diagnostics require scheduling suspension and private recovery inspection. No path is printed. Source independent review completed across bridge commits `44221e310716fcc74b414d86a007ffc518f9eb85`, `1016816a850cb109f2033821d1f8f20cf503d8a4`, and `bbc8de7a8145654d64190fff8bd8d44288258e44`. Native Linux and real isolated Docker/Compose gates subsequently passed; live deployment used final merge commit `9b0b61f1220a27acafd3c1e87644be82301e0b29`, release `69ac1fab7a2956ae7af333a62459644b6022fb569ee241d4e02d96e32e317434`, and receipt `7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406`.

### Receipt publication and bounded stale-stage retirement

Completed receipt members are fsynced in a unique private sibling `.receipt-stage-<receipt-root-leaf>-<six-character suffix>`, outside the closed final inventory. `OWNER.json` records only the exact installer PID/start identity and public receipt inputs. The complete protected receipt verifies before atomic no-clobber rename (Windows rename, Linux `renameat2(RENAME_NOREPLACE)`, with no weaker fallback). Existing exact finals converge; incomplete/mismatched finals refuse. Normal failures/success remove only recorded run-owned objects, retaining primary and cleanup uncertainty together. Partial image pairs never reach this installer.

A crash stage never enters final inventory or prevents a same-receipt retry. At most 32 sibling stage names for this receipt-root leaf are permitted before new staging refuses (exact already-published finals still verify). Do not manually recurse/delete or silently sweep stages. Retirement is explicit, serial under the canonical global image lock, requires the exact stage leaf confirmation, validates canonical private custody and bounded closed metadata/member bytes, and positively proves the exact installer PID/start identity absent. Live, malformed, truncated, populated, reparse or replaced state refuses and is retained; diagnosis requires a separately reviewed recovery, not relaxed validation. Recovery messages disclose no private path.

Only for a separately reviewed **stale** stage, in the existing validated Nora shell:

```bash
read -r -p 'Reviewed absolute stale receipt stage: ' STALE_STAGE
STAGE_CONFIRMATION=$(basename -- "$STALE_STAGE")
[[ "$STAGE_CONFIRMATION" =~ ^\.receipt-stage-build-receipts-[a-zA-Z0-9]{6}$ ]]
node "$CANDIDATE/scripts/production-receipt-stage.mjs" --receipt-custody "$RECEIPT_CUSTODY" --stage "$STALE_STAGE" --confirm-stage "$STAGE_CONFIRMATION"
```

Verify migration identity, ready/live health, HTTPS sign-in/CSRF and registration false. Failed migration remains quiesced; never roll back incompatible schema by retagging. Use the reviewed retained-release/backup restore plan. The Sprint 11 production cutover completed with a verified pre-migration backup, exact receipt migration/start, healthy live proxy, metadata-v3 post-backup, off-host pull and disposable restore. Authenticated administrator journeys remain owner-operated because deployment automation does not possess Cameron's password and did not create a permanent test account.
