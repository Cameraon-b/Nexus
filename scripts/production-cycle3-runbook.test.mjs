import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,existsSync,readdirSync,unlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {removeFixture} from './fixtures/operation-candidate.mjs';
const text=readFileSync('deployment/release-bridge-procedure.md','utf8').replaceAll('\r\n','\n');
const block=heading=>{const section=text.slice(text.indexOf(heading));return section.split('```')[1].replace(/^[^\n]*\n/,'');};
const hash=b=>createHash('sha256').update(b).digest('hex');
function zero(){const root=resolve('.local/cycle3-runbook');mkdirSync(root,{recursive:true});assert.equal(readdirSync(root).length,0,'Synthetic fixture contamination; foreign state preserved');}
test.before(zero);test.after(zero);
test('runbook pre-transfer is executable before files; transfer then post installs and removes only successful exact stage',()=>{
 const parent=resolve('.local/cycle3-runbook');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-'));
 try{
  const cwd=spawnSync('bash',['--noprofile','--norc','-c','pwd'],{encoding:'utf8',timeout:10000});assert.equal(cwd.status,0);
  const posix=cwd.stdout.trim()+'/'+base.slice(resolve('.').length+1).replaceAll('\\','/');
  const release=Buffer.from('synthetic release package'),candidate=Buffer.from('synthetic candidate package');
  const values={COMMIT:'a'.repeat(40),RELEASE_ID:hash(release),CANDIDATE_ID:'b'.repeat(64),RELEASE_SHA256:hash(release),CANDIDATE_SHA256:hash(candidate),STAGE_LEAF:'c'.repeat(32),BOOTSTRAP_ID:'d'.repeat(64),BOOTSTRAP_MODE:'accepted-candidate',BOOTSTRAP_CANDIDATE:posix+'/shared/tools/candidates/'+'d'.repeat(64),BOOTSTRAP_CLOSURE:'',BOOTSTRAP_MANIFEST:'',BOOTSTRAP_MANIFEST_SHA256:''};
  const adapt=s=>s.replaceAll('/srv/nexus/transfer',posix+'/transfer').replaceAll('/srv/nexus/shared',posix+'/shared').replaceAll('/srv/nexus/releases',posix+'/releases');
  const inputs=Object.entries(values).map(([k,v])=>`${k}='${v}'`).join('\n');
  const pre=adapt(block('### 4. Nora pre-transfer')).replace(/^read -r -p .* ([A-Z_0-9]+)$/gm,(_,key)=>`${key}='${values[key]}'`);
  // Git Bash does not implement POSIX private mode bits on NTFS. Adapt only
  // that OS contract; inventory, hashing, identity and control flow execute.
  const modeAdapter=process.platform==='win32'?`stat(){ if [[ "$1:$2" = '-c:%a' ]]; then printf '700\\n'; else command stat "$@"; fi; }\n`:'';
  const run=script=>spawnSync('bash',['--noprofile','--norc'],{input:modeAdapter+script,encoding:'utf8',timeout:20000});
  mkdirSync(join(base,'transfer'));
  const nodeAdapter=`node(){ case "$1:$2" in *production-candidate.mjs:verify|*production-release.mjs:verify) basename -- "$4";; *production-candidate.mjs:install) printf '%s\\n' "$CANDIDATE_ID";; *production-release.mjs:install) printf '%s\\n' "$RELEASE_ID";; *) return 1;; esac; }\n`;
  const verifier=pre.slice(pre.indexOf('unset BOOTSTRAP_CLI'),pre.indexOf('\nverify_bootstrap\n'));
  const r=run(nodeAdapter+pre+`\nprintf '%s' "$STAGE_IDENTITY" > '${posix}/identity'\n`);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,'NEXUS_TRANSFER_READY\n');
  const stage=join(base,'transfer',values.STAGE_LEAF);assert.ok(existsSync(stage));
  // A premature post-transfer run refuses, preserving the empty stage.
  const prefix=`set -euo pipefail\n${inputs}\nSTAGE='${posix}/transfer/${values.STAGE_LEAF}'\nBOOTSTRAP='${posix}/shared/tools/candidates/${values.BOOTSTRAP_ID}'\nSTAGE_IDENTITY=$(< '${posix}/identity')\n${verifier}\n`;
  const post=adapt(block('### 5b. Nora post-transfer'));
  assert.notEqual(run(prefix+post).status,0);assert.ok(existsSync(stage));
  const packages=join(base,'packages');mkdirSync(packages);writeFileSync(join(packages,values.RELEASE_ID+'.json'),release);writeFileSync(join(packages,values.CANDIDATE_ID+'.json'),candidate);
  if(process.platform==='win32'){
   const q=s=>"'"+s.replaceAll("'","''")+"'";
   const transfer=`$ErrorActionPreference='Stop';function Require-Exit { if ($LASTEXITCODE -ne 0) { throw 'adapter refused' } };$ReleaseId=${q(values.RELEASE_ID)};$CandidateId=${q(values.CANDIDATE_ID)};$NoraUser='synthetic';$NoraHost='synthetic.invalid';$NoraStage='/srv/nexus/transfer/${values.STAGE_LEAF}';$Stage=${q(packages)};function scp { if ($args.Count -ne 3 -or $args[2] -cne "synthetic@synthetic.invalid:$NoraStage/") { throw 'transfer arguments' };Copy-Item -LiteralPath $args[0],$args[1] -Destination ${q(stage)};$global:LASTEXITCODE=0 };\n`+block('### 5a. Reeba transfer');
   const t=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(transfer,'utf16le').toString('base64')],{encoding:'utf8',timeout:30000});assert.equal(t.status,0,t.stderr);
  }else{
   const t=run(`cp -- '${posix}/packages/${values.RELEASE_ID}.json' '${posix}/packages/${values.CANDIDATE_ID}.json' '${posix}/transfer/${values.STAGE_LEAF}/'`);assert.equal(t.status,0,t.stderr);
  }
  const candidatePath=join(stage,values.CANDIDATE_ID+'.json');writeFileSync(candidatePath,'corrupt');
  assert.notEqual(run(prefix+nodeAdapter+post).status,0);assert.ok(existsSync(stage));writeFileSync(candidatePath,candidate);
  const extra=join(stage,'unexpected');writeFileSync(extra,'preserve');assert.notEqual(run(prefix+nodeAdapter+post).status,0);assert.equal(readFileSync(extra,'utf8'),'preserve');unlinkSync(extra);
  const p=run(prefix+nodeAdapter+post);assert.equal(p.status,0,p.stderr);assert.ok(!existsSync(stage));
 }finally{removeFixture(base,{recursive:true,force:true});}
});
