import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,cpSync,unlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {candidateInventory} from './production-candidate-inventory.mjs';
import {installCandidate} from './production-candidate.mjs';
import {removeFixture} from './fixtures/operation-candidate.mjs';
const parent=resolve('.local/custody-final-runbook');
const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
const hash=b=>createHash('sha256').update(b).digest('hex');
const closure=[...doc.slice(doc.indexOf('The complete bootstrap closure is '),doc.indexOf('Verify every closure file')).matchAll(/`(scripts\/[^`]+)`/g)].map(m=>m[1]).sort();
const q=s=>"'"+s.replaceAll("'","'\\''")+"'";
function zero(){mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[]);}
test.before(zero);test.after(zero);
function fixture(){const base=mkdtempSync(join(parent,'owned-')),stage=join(base,'empty');mkdirSync(stage);assert.deepEqual(readdirSync(stage),[]);return {base,stage};}
function run(f,values,tail='verify_bootstrap\ntest -n "$BOOTSTRAP_CLI"\n'){
 let code=doc.slice(doc.indexOf('unset BOOTSTRAP_CLI'),doc.indexOf('\nverify_bootstrap\n'));
 code=code.replaceAll('/srv/nexus/shared',f.base.replaceAll('\\','/')+'/shared');
 // Git Bash/NTFS adapter only: native Python launcher and Windows path spelling.
 // The six-file/hash verifier and real Node CLI are unchanged. POSIX chmod gate is pending Linux.
 if(process.platform==='win32')code=code.replace('/usr/bin/python3 -I','py -3 -I').replace('os.path.realpath(p) == p','os.path.normcase(os.path.realpath(p)) == os.path.normcase(os.path.normpath(p))').replace('os.getuid()','0');
 if(process.platform==='win32')code='node(){ local args=("$1" "$2"); shift 2; while (( $# )); do args+=("$1" "$(cygpath -w "$2")"); shift 2; done; command node "${args[@]}"; }\n'+code;
 const vars={BOOTSTRAP_MODE:'',BOOTSTRAP_ID:'',BOOTSTRAP_CANDIDATE:'',BOOTSTRAP_CLOSURE:'',BOOTSTRAP_MANIFEST:'',BOOTSTRAP_MANIFEST_SHA256:'',STAGE:f.stage.replaceAll('\\','/'),...values};
 return spawnSync('bash',['--noprofile','--norc'],{input:'set -euo pipefail\n'+Object.entries(vars).map(([k,v])=>k+'='+q(v)).join('\n')+'\n'+code+'\n'+tail,encoding:'utf8',timeout:60000});
}
function incoming(f){const members=Object.fromEntries(candidateInventory.map(n=>[n,readFileSync(n)])),manifest=Buffer.from(candidateInventory.map(n=>hash(members[n])+' *'+n+'\n').join('')),id=hash(manifest),pkg=join(f.stage,id+'.json'),custody=join(f.base,'installed');mkdirSync(custody);writeFileSync(pkg,JSON.stringify({version:1,id,members:Object.fromEntries(candidateInventory.map(n=>[n,members[n].toString('base64')]))})+'\n');return `verify_bootstrap\ntest "$(node "$BOOTSTRAP_CLI" install --package ${q(pkg.replaceAll('\\','/'))} --custody ${q(custody.replaceAll('\\','/'))})" = '${id}'\n`;}
test('accepted-candidate mode invokes real verify and refuses wrong ID, mixed and missing inputs',()=>{
 const f=fixture();try{
  mkdirSync(join(f.base,'shared'));const id=installCandidate(join(f.base,'shared'),Object.fromEntries(candidateInventory.map(n=>[n,readFileSync(n)])));
  const values={BOOTSTRAP_MODE:'accepted-candidate',BOOTSTRAP_ID:id,BOOTSTRAP_CANDIDATE:join(f.base,'shared/tools/candidates',id).replaceAll('\\','/')};
  const r=run(f,values);assert.equal(r.status,0,r.stderr);
  assert.notEqual(run(f,{...values,BOOTSTRAP_ID:'0'.repeat(64)}).status,0);
  assert.notEqual(run(f,{...values,BOOTSTRAP_CLOSURE:f.base}).status,0);
  assert.notEqual(run(f,{BOOTSTRAP_MODE:'accepted-candidate'}).status,0);
  assert.notEqual(run(f,{}).status,0);
  assert.deepEqual(readdirSync(f.stage),[]);
  const installed=run(f,values,incoming(f));assert.equal(installed.status,0,installed.stderr);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('verified-closure mode verifies separately authenticated exact six files, never candidate verify; mutation/missing/extra/incoming lists refuse',()=>{
 const f=fixture();try{
  const root=join(f.base,'closure');mkdirSync(join(root,'scripts'),{recursive:true});
  for(const n of closure)cpSync(n,join(root,n));
  const manifest=join(f.base,'authenticated.sha256');writeFileSync(manifest,closure.map(n=>hash(readFileSync(n))+' *'+n+'\n').join(''));
  const values={BOOTSTRAP_MODE:'verified-closure',BOOTSTRAP_CLOSURE:root.replaceAll('\\','/'),BOOTSTRAP_MANIFEST:manifest.replaceAll('\\','/'),BOOTSTRAP_MANIFEST_SHA256:hash(readFileSync(manifest))};
  const verified=run(f,values);assert.equal(verified.status,0,verified.stderr);
  assert.notEqual(run(f,{...values,BOOTSTRAP_ID:'0'.repeat(64)}).status,0);
  // Restore fixture write access for deliberate faults; this is not production repair.
  const edit=()=>{if(process.platform==='win32')spawnSync('attrib.exe',['-R',root+'\\*','/S','/D']);else spawnSync('chmod',['-R','u+w',root]);};
  edit();const victim=join(root,closure[0]);const bytes=readFileSync(victim);writeFileSync(victim,'mutated');assert.notEqual(run(f,values).status,0);writeFileSync(victim,bytes);
  unlinkSync(victim);assert.notEqual(run(f,values).status,0);writeFileSync(victim,bytes);
  const extra=join(root,'extra');writeFileSync(extra,'evidence');assert.notEqual(run(f,values).status,0);unlinkSync(extra);
  const incomingList=join(f.stage,'hashes.sha256');cpSync(manifest,incomingList);assert.notEqual(run(f,{...values,BOOTSTRAP_MANIFEST:incomingList.replaceAll('\\','/')}).status,0);
  assert.notEqual(run(f,{...values,BOOTSTRAP_CLOSURE:f.stage.replaceAll('\\','/')}).status,0);
  assert.notEqual(run(f,{...values,BOOTSTRAP_MANIFEST_SHA256:'0'.repeat(64)}).status,0);
  assert.equal(run(f,values,'verify_bootstrap\nprintf mutation > "$STAGE/unapproved-package.json"\nverify_bootstrap\n').status,0,'incoming files are not bootstrap inputs');
  assert.equal(hash(readFileSync(manifest)),values.BOOTSTRAP_MANIFEST_SHA256);
  for(const n of closure)assert.deepEqual(readFileSync(join(root,n)),readFileSync(n));
  const installed=run(f,values,incoming(f));assert.equal(installed.status,0,installed.stderr);
  for(const n of closure)assert.deepEqual(readFileSync(join(root,n)),readFileSync(n));
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
