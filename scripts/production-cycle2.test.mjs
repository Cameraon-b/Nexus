import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,renameSync,writeFileSync,linkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {validRuntimeImageReference} from './production-backup-audit.mjs';
import {acquireImageOperationLocks} from './production-operations.mjs';
import {removeFixture,relaxFixture,receiptFixtureCustody} from './fixtures/operation-candidate.mjs';
import {buildReleaseImages,inspectApplicationImages} from './production-release-build.mjs';
import {verifyReceipt,provenanceLabels,exactImageOverride,receiptBytes,installReceipt,bindReceipt} from './production-build-receipt.mjs';
import {runMigration} from './production-operations.mjs';
const commit='a'.repeat(40),candidateId='b'.repeat(64),releaseId='c'.repeat(64),ids={api:'sha256:'+'d'.repeat(64),frontend:'sha256:'+'e'.repeat(64)};
const compose={services:Object.fromEntries(['api','migrate','frontend'].map(s=>[s,{image:`nexus-${s==='frontend'?s:'api'}:${commit}`,build:{args:{NEXUS_COMMIT:commit}}}]))};
const lock=()=>{};lock.check=()=>{};
const value={version:1,commit,releaseId,candidateId,candidateVersion:1,images:ids};
function fixture(){const base=resolve('.local/release-bridge-tests');mkdirSync(base,{recursive:true});const root=mkdtempSync(join(base,'receipt-'));receiptFixtureCustody(root);return root;}
function runner(failFrontend=false){return (_cmd,args)=>{
 if(args[0]==='build'){
  const role=args[args.indexOf('--tag')+1].startsWith('nexus-api')?'api':'frontend';
  for(const [k,v] of Object.entries(provenanceLabels(value,role)))assert.ok(args.includes(`${k}=${v}`));
  return {status:failFrontend&&role==='frontend'?1:0};
 }
 const role=args[2].startsWith('nexus-api')||args[2]===ids.api?'api':'frontend';
 return {status:0,stdout:JSON.stringify([{Id:ids[role],Config:{Labels:provenanceLabels(value,role)}}])};
};}
test('pair publishes one canonical protected receipt only after both verified builds; partial has none',()=>{
 for(const partial of [true,false]){const custody=fixture();try{
  const build=()=>buildReleaseImages({release:{id:releaseId,commit},context:Buffer.from('synthetic')},compose,lock,runner(partial),{candidateId,receiptCustody:custody});
  if(partial){assert.throws(build);assert.deepEqual(readdirSync(custody),[]);}
  else{const receipt=build();assert.deepEqual(verifyReceipt(receipt.path),{...value,id:receipt.id});assert.deepEqual(build(),receipt);assert.equal(readdirSync(custody).length,1);}
 }finally{removeFixture(custody,{recursive:true,force:true});}}
});
test('exact receipt authorizes image pair, not revision-only labels or tags',()=>{
 assert.throws(()=>inspectApplicationImages(compose,lock,runner(),{candidateId}));
 inspectApplicationImages(compose,lock,runner(),{candidateId,receipt:value});
 for(const field of ['candidateId','commit'])assert.throws(()=>inspectApplicationImages(compose,lock,runner(),{candidateId,receipt:{...value,[field]:'0'.repeat(field==='commit'?40:64)}}));
 for(const field of ['releaseId','images'])assert.throws(()=>inspectApplicationImages(compose,lock,runner(),{candidateId,receipt:{...value,[field]:field==='images'?{...ids,api:ids.frontend}:'0'.repeat(64)}}));
 assert.throws(()=>inspectApplicationImages(compose,lock,()=>({status:1}),{candidateId,receipt:value}));
 for(const mutate of [v=>v.extra=true,v=>delete v.commit,v=>v.images.migrate=ids.api,v=>v.candidateVersion=2]){const v=structuredClone(value);mutate(v);assert.throws(()=>receiptBytes(v));}
 const override=JSON.parse(exactImageOverride(value));assert.equal(override.services.migrate.image,ids.api);assert.equal(override.services.frontend.image,ids.frontend);
});
test('receipt replacement, extra inventory, hardlinks and incomplete pair refuse',()=>{
 const custody=fixture();try{
  const installed=installReceipt(custody,value),bound=bindReceipt(installed.path);bound.check();
  relaxFixture(installed.path);renameSync(join(installed.path,'RECEIPT.json'),join(custody,'old'));
  writeFileSync(join(installed.path,'RECEIPT.json'),receiptBytes(value));assert.throws(bound.check);
  assert.throws(()=>verifyReceipt(installed.path)); // writable replacement is not protected custody
  linkSync(join(installed.path,'RECEIPT.json'),join(custody,'hard'));assert.throws(()=>verifyReceipt(installed.path));
  assert.throws(()=>receiptBytes({...value,images:{api:ids.api}}));
 }finally{removeFixture(custody,{recursive:true,force:true});}
});
test('runtime image ID reference must equal exact container identity; public tag remains supported',()=>{
 for(const reference of [ids.api,'nexus-api:'+commit])assert.ok(validRuntimeImageReference({Image:ids.api,Config:{Image:reference}},'nexus-api:'+commit));
 for(const reference of [ids.frontend,'nexus-api:'+'0'.repeat(40)])assert.equal(validRuntimeImageReference({Image:ids.api,Config:{Image:reference}},'nexus-api:'+commit),false);
});
test('dual resident lock order, liveness, reverse cleanup and primary acquisition errors',async()=>{
 const calls=[],locks=[];
 const acquire=async key=>{calls.push(key);const lock=async()=>{calls.push('release:'+key);};lock.check=()=>{calls.push('check:'+key);};locks.push(lock);return lock;};
 const retained=await acquireImageOperationLocks('nexus_prod_a','config',{},acquire);assert.deepEqual(calls,['nexus-application-images-v1','nexus_prod_a']);
 retained.check();for(const lock of locks){const check=lock.check;lock.check=()=>{throw Error('helper dead');};assert.throws(retained.check);lock.check=check;}
 await retained();assert.deepEqual(calls.slice(-2),['release:nexus_prod_a','release:nexus-application-images-v1']);
 const primary=Error('primary');let released=false;
 await assert.rejects(()=>acquireImageOperationLocks('p','c',{},async key=>{if(key==='p')throw primary;const lock=async()=>{released=true;};lock.check=()=>{};return lock;}),e=>e===primary);assert.ok(released);
});
test('every migration/start up forbids pulling and building',()=>{
 const calls=[];runMigration(a=>calls.push(a),true);
 for(const a of calls.filter(a=>a[0]==='up')){assert.ok(a.includes('--no-build'));assert.equal(a[a.indexOf('--pull')+1],'never');}
});
