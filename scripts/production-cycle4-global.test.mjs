import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,existsSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {globalImageRoot,acquireGlobalImageLock,recoverGlobalImageLock} from './production-global-image-lock.mjs';
import {removeFixture,privateCustody} from './fixtures/operation-candidate.mjs';
import {runOwnedNode,assertNoOwnedChildren} from './fixtures/owned-node.mjs';
import {acquireImageOperationLocks,operationLockRoot} from './production-operations.mjs';
const key=createHash('sha256').update('nexus-application-images-v1').digest('hex')+'.lock';
const parent=resolve('.local/bridge-cycle4-global');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
test('production CLI rejects global namespace/root redirection before any lock',async()=>{
 mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[]);
 for(const option of ['--test-root','--test-namespace','--global-root','--test-exact-production-namespace']){
  const r=await runOwnedNode(['scripts/production-receipt-stage.mjs',option,resolve(parent,'forbidden')],{env:{...process.env,NEXUS_GLOBAL_IMAGE_ROOT:resolve(parent,'forbidden'),NEXUS_GLOBAL_LOCK_ROOT:resolve(parent,'forbidden')}});
  assert.equal(r.status,1);assert.equal(r.stdout,'');assert.match(r.stderr,/retirement refused/);assert.deepEqual(readdirSync(parent),[]);
 }
});
function nativeAbsent(){
 const script=process.platform==='win32'?"$ErrorActionPreference='Stop';try{$s=[Threading.Semaphore]::OpenExisting('Global\\NexusApplicationImages-v1');$s.Dispose();exit 1}catch [Threading.WaitHandleCannotBeOpenedException]{exit 0}":null;
 const r=script?spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script]):spawnSync('/usr/bin/python3',['-I','-c',"import socket\na=socket.socket(socket.AF_UNIX);b=socket.socket(socket.AF_UNIX)\na.bind('\\0nexus-image-owner-v1');b.bind('\\0nexus-image-operation-v1')"]);
 return r.status===0;
}
for(const platform of ['win32','linux'])test(`${platform}: serial exact production native namespace acceptance`,{skip:process.platform!==platform},async t=>{
 assertNoOwnedChildren();mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[]);
 // Inspection only: never initialize/repair/remove real production custody.
 const real=globalImageRoot();if(existsSync(join(real,'.nexus-production-locks'))&&readdirSync(join(real,'.nexus-production-locks')).length||!nativeAbsent()){t.skip('Existing production owner/evidence; no mutation');return;}
 const base=mkdtempSync(join(parent,'owned-')),options={testRoot:join(base,'state'),testExactProductionNamespace:true},ready=join(base,'ready');privateCustody(base);let running;
 try{
  const custody=join(base,'alternate-project');mkdirSync(custody,{mode:0o700});privateCustody(custody);
  const candidate=join(custody,'tools/candidates/b');mkdirSync(candidate,{recursive:true,mode:0o700});
  const config=join(custody,'synthetic.env');writeFileSync(config,'synthetic\n',{mode:0o600});
  const binding=operationLockRoot(config,candidate,{custodyRoot:custody});
  const alternateProject=()=>acquireImageOperationLocks('nexus_s11_exact_alternate',config,binding,undefined,options);
  running=runOwnedNode(['scripts/fixtures/cycle4-global-owner.mjs',JSON.stringify(options),ready],{timeout:12000});
  for(let i=0;i<120&&!existsSync(ready);i++)await delay(50);
  assert.ok(existsSync(ready),'Exact native owner not ready');
  assert.equal(JSON.parse((await import('node:fs')).readFileSync(ready,'utf8')).nativeNamespace,'production-global');
  assert.equal(nativeAbsent(),false,'Production-only native branch not reached');
  await assert.rejects(()=>recoverGlobalImageLock(options));
  await assert.rejects(()=>acquireGlobalImageLock(options),{code:'NEXUS_OPERATION_LOCKED'});
  await assert.rejects(alternateProject,{code:'NEXUS_OPERATION_LOCKED'});
  assert.ok(!existsSync(join(custody,'.nexus-production-locks')),'Alternate project proceeded before global exclusion');
  const dead=await running;assert.equal(dead.timedOut,true);assert.ok(nativeAbsent(),'Exact helper/owner still live');
  assert.ok(existsSync(join(options.testRoot,'.nexus-production-locks',key)),'Owner death lost durable evidence');
  await assert.rejects(()=>acquireGlobalImageLock(options),{code:'NEXUS_OPERATION_LOCKED'});
  await assert.rejects(alternateProject,{code:'NEXUS_OPERATION_LOCKED'});
  assert.equal(await recoverGlobalImageLock(options),'recovered');
  const lock=await acquireGlobalImageLock(options);try{assert.equal(lock.nativeNamespace,'production-global');lock.check();}finally{await lock();}
  const project=await alternateProject();try{project.check();}finally{await project();}
  assert.equal(await recoverGlobalImageLock(options),'absent');
 }finally{
  if(running)await running;assertNoOwnedChildren();assert.ok(nativeAbsent(),'Test-owned native cleanup uncertain');
  // Only this unique fixture contains synthetic durable evidence.
  removeFixture(base,{recursive:true,force:true});assert.deepEqual(readdirSync(parent),[]);
 }
});
