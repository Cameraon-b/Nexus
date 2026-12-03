import test from 'node:test';
import {mkdirPublicationDirectory as mkdirSync} from './fixtures/protected-publication-root.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readdirSync,readFileSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import * as release from './production-release.mjs';
import {removeFixture,receiptFixtureCustody} from './fixtures/operation-candidate.mjs';
import {runOwnedNode,assertNoOwnedChildren} from './fixtures/owned-node.mjs';
const parent=resolve('.local/cycle4-acceptance-release');
const hash=b=>createHash('sha1').update(b).digest('hex');
const tree=hash(Buffer.from('tree 0\0')),raw=Buffer.from('tree '+tree+'\n'),commit=hash(Buffer.concat([Buffer.from('commit '+raw.length+'\0'),raw]));
const bytes=Buffer.from(JSON.stringify({version:1,commit,tree,rawCommit:raw.toString('base64'),files:[]})+'\n');
function zero(){mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[],'foreign evidence preserved');assertNoOwnedChildren();}
test.before(zero);test.after(zero);
function fixture(){const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'releases');mkdirSync(custody);receiptFixtureCustody(custody);return {base,custody};}
test('release failures at every write/custody/verification/publication boundary clean exact stage and retry',()=>{
 for(const at of ['owner','RELEASE.json','RELEASE_ID','MANIFEST.sha256','custody','verify','rename','published']){
  const f=fixture(),primary=Error(at);try{
   assert.throws(()=>release.installRelease(f.custody,bytes,{boundary:n=>{if(n===at)throw primary;}}),e=>e===primary);
   const entries=readdirSync(f.custody);assert.equal(entries.length,at==='published'?1:0);
   for(const id of entries)assert.equal(release.verifyRelease(join(f.custody,id)).id,id);
   assert.deepEqual(readdirSync(f.base),['releases']);const id=release.installRelease(f.custody,bytes);
   assert.equal(release.verifyRelease(join(f.custody,id)).id,id);assert.equal(release.installRelease(f.custody,bytes),id);
  }finally{removeFixture(f.base,{recursive:true,force:true});}
 }
});
test('abrupt death at each boundary leaves inert sibling; concurrent retry and owner-aware retirement',async()=>{
 for(const at of ['owner','RELEASE.json','RELEASE_ID','MANIFEST.sha256','custody','verify','rename','published']){
  const f=fixture();try{
   const args=['scripts/fixtures/release-installer.mjs',f.custody,bytes.toString('base64')];
   const crash=await runOwnedNode([...args,at],{timeout:60000});assert.equal(crash.status,73,crash.stderr);
   const entries=readdirSync(f.custody);assert.equal(entries.length,at==='published'?1:0);for(const id of entries)release.verifyRelease(join(f.custody,id));
   const stale=readdirSync(f.base).filter(n=>n.startsWith('.release-stage-'));assert.equal(stale.length,1);
   const outcomes=await Promise.all([runOwnedNode(args),runOwnedNode(args)]);
   for(const r of outcomes)assert.equal(r.status,0,r.stderr);assert.equal(outcomes[0].stdout,outcomes[1].stdout);
   const id=JSON.parse(outcomes[0].stdout);assert.equal(release.verifyRelease(join(f.custody,id)).id,id);
   const leaf=stale[0],wrapper=join(f.base,leaf),owner=join(wrapper,'OWNER.json'),original=readFileSync(owner);
   assert.throws(()=>release.retireReleaseStage(f.custody,wrapper,'wrong'));
   const extra=join(wrapper,'unexpected');writeFileSync(extra,'preserve');
   assert.throws(()=>release.retireReleaseStage(f.custody,wrapper,leaf));assert.equal(readFileSync(extra,'utf8'),'preserve');
   // Exact fixture-owned extra only; no production cleanup helper repairs it.
   unlinkSync(extra);
   writeFileSync(owner,'malformed');assert.throws(()=>release.retireReleaseStage(f.custody,wrapper,leaf));assert.equal(readFileSync(owner,'utf8'),'malformed');writeFileSync(owner,original);
   assert.equal(release.retireReleaseStage(f.custody,wrapper,leaf),'retired');assert.deepEqual(readdirSync(f.base),['releases']);
  }finally{assertNoOwnedChildren();removeFixture(f.base,{recursive:true,force:true});}
 }
});
test('live/malformed/populated stages preserve evidence and primary plus cleanup uncertainty',()=>{
 const f=fixture(),primary=Error('primary');let wrapper;try{
  assert.throws(()=>release.installRelease(f.custody,bytes,{boundary:n=>{if(n==='RELEASE.json'){
   const leaf=readdirSync(f.base).find(n=>n.startsWith('.release-stage-'));wrapper=join(f.base,leaf);
   assert.throws(()=>release.retireReleaseStage(f.custody,wrapper,leaf));writeFileSync(join(wrapper,'unexpected'),'preserve');throw primary;
  }}}),e=>e instanceof AggregateError&&e.errors[0]===primary);
  assert.deepEqual(readdirSync(f.custody),[]);assert.equal(readFileSync(join(wrapper,'unexpected'),'utf8'),'preserve');
  assert.throws(()=>release.retireReleaseStage(f.custody,wrapper,wrapper.split(/[\\/]/).at(-1)));
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('no-clobber publication preserves empty or mismatched competing final; bounded stages refuse',()=>{
 for(const populated of [false,true]){const f=fixture();try{
  const id=release.verifyReleaseBytes(bytes).id,root=join(f.custody,id);let reached=false;
  assert.throws(()=>release.installRelease(f.custody,bytes,{boundary:n=>{if(n==='rename'){reached=true;mkdirSync(root);if(populated)writeFileSync(join(root,'foreign'),'preserve');}}}));
  assert.equal(reached,true,'rename callback not reached');assert.ok(existsSync(root));assert.deepEqual(readdirSync(root),populated?['foreign']:[]);assert.deepEqual(readdirSync(f.base),['releases']);
 }finally{removeFixture(f.base,{recursive:true,force:true});}}
 const f=fixture();try{for(let i=0;i<32;i++)mkdirSync(join(f.base,'.release-stage-releases-'+String(i).padStart(6,'0')));assert.throws(()=>release.installRelease(f.custody,bytes));assert.deepEqual(readdirSync(f.custody),[]);}finally{removeFixture(f.base,{recursive:true,force:true});}
});
