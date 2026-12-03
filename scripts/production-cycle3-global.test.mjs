import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,existsSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {acquireGlobalImageLock,recoverGlobalImageLock,globalImageRoot} from './production-global-image-lock.mjs';
import {removeFixture,privateCustody} from './fixtures/operation-candidate.mjs';
import {acquireImageOperationLocks,operationLockRoot} from './production-operations.mjs';
import {runOwnedNode,assertNoOwnedChildren} from './fixtures/owned-node.mjs';
import {parseLifecycleOptions} from './production-lifecycle-options.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function zero(){const root=resolve('.local/cycle3-global');mkdirSync(root,{recursive:true});assert.equal(readdirSync(root).length,0,'Synthetic fixture contamination; foreign state preserved');assertNoOwnedChildren();}
test.before(zero);test.after(zero);
for(const platform of ['win32','linux'])test(`${platform}: dead global owner survives alternate custody until reviewed recovery`,{skip:process.platform!==platform},async()=>{
 assertNoOwnedChildren();const parent=resolve('.local/cycle3-global');mkdirSync(parent,{recursive:true});
 const base=mkdtempSync(join(parent,'owned-')),options={testRoot:join(base,'state'),testNamespace:randomBytes(16).toString('hex')},ready=join(base,'ready');let running;
 try{
  const make=name=>{const custody=join(base,name);mkdirSync(custody,{mode:0o700});privateCustody(custody);const candidate=join(custody,'tools/candidates',name);mkdirSync(candidate,{recursive:true,mode:0o700});const config=join(custody,'test.env');writeFileSync(config,'synthetic\n',{mode:0o600});return {custody,candidate,config,project:'nexus_s8_cycle3_'+name,globalOptions:options};};
  const a=make('a'),b=make('b'),binding=operationLockRoot(b.config,b.candidate,{custodyRoot:b.custody});
  const acquireB=()=>acquireImageOperationLocks(b.project,b.config,binding,undefined,options);
  const probeB=async()=>{const lock=await acquireB();await lock();};
  running=runOwnedNode(['scripts/fixtures/global-image-owner.mjs',JSON.stringify(a),ready],{timeout:12000});
  for(let i=0;i<100&&!existsSync(ready);i++)await delay(50);
  assert.ok(existsSync(ready),'Synthetic owner not ready');
  await assert.rejects(()=>recoverGlobalImageLock(options)); // never recover live owner/helper
  await assert.rejects(probeB,{code:'NEXUS_OPERATION_LOCKED'});
  const outcome=await running;assert.ok(outcome.timedOut);
  await assert.rejects(probeB,{code:'NEXUS_OPERATION_LOCKED'});
  assert.equal(await recoverGlobalImageLock(options),'recovered');
  const acquired=await acquireB();try{acquired.check();}finally{await acquired();}
  assert.equal(await recoverGlobalImageLock(options),'absent');
 }finally{try{if(running)await running;}finally{assertNoOwnedChildren();removeFixture(base,{recursive:true,force:true});}}
});
test('global durable populated/malformed state refuses and preserves bytes',async()=>{
 const parent=resolve('.local/cycle3-global');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-'));
 const options={testRoot:join(base,'state'),testNamespace:randomBytes(16).toString('hex')};
 try{
  const lock=await acquireGlobalImageLock(options);await lock();
  const root=join(options.testRoot,'.nexus-production-locks'),name=createHash('sha256').update('nexus-application-images-v1-'+options.testNamespace).digest('hex')+'.lock';
  const path=join(root,name);mkdirSync(path,{mode:0o700});writeFileSync(join(path,'foreign'),'preserve',{mode:0o600});
  await assert.rejects(()=>recoverGlobalImageLock(options));assert.deepEqual(readdirSync(path),['foreign']);
 }finally{removeFixture(base,{recursive:true,force:true});}
});
test('production environment cannot redirect OS-account global root (no state created)',()=>{
 const expected=globalImageRoot(),names=['HOME','XDG_STATE_HOME','LOCALAPPDATA','USERPROFILE','NEXUS_GLOBAL_IMAGE_ROOT','NEXUS_GLOBAL_LOCK_ROOT'],old=new Map(names.map(n=>[n,process.env[n]]));
 const base=mkdtempSync(resolve('.local/cycle3-global/env-'));
 try{for(const name of names){
  process.env[name]=base;
  let actual;try{actual=globalImageRoot();}catch(e){assert.equal(e.message,'Global image lock custody refused');}
  if(actual)assert.ok(actual===expected,'OS account root was redirected');
  const prior=old.get(name);prior===undefined?delete process.env[name]:process.env[name]=prior;
 }}finally{for(const [name,value] of old)value===undefined?delete process.env[name]:process.env[name]=value;removeFixture(base,{recursive:true,force:true});}
});
test('official lifecycle argv cannot redirect global state',()=>{
 for(const option of ['--global-root','--test-root','--custody-root','--test-namespace'])assert.throws(()=>parseLifecycleOptions('build',['--project','nexus_prod_cycle3','--config-file',resolve('.local/synthetic.env'),option,resolve('.local/other')]));
});
