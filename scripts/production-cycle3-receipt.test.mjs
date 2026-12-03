import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs';
import {runOwnedNode,assertNoOwnedChildren} from './fixtures/owned-node.mjs';
import {resolve,join,dirname,basename} from 'node:path';
import {installReceipt,verifyReceipt,assertReceiptRoot,retireReceiptStage} from './production-build-receipt.mjs';
import {removeFixture,receiptFixtureCustody} from './fixtures/operation-candidate.mjs';
import {mkdirPublicationDirectory as mkdirProtected} from './fixtures/protected-publication-root.mjs';
function mkdirSync(path,options){mkdirProtected(path,options);if(basename(path)==='receipts')receiptFixtureCustody(path);}
function zero(){const root=resolve('.local/cycle3-receipt');mkdirSync(root,{recursive:true});assert.equal(readdirSync(root).length,0,'Synthetic fixture contamination; foreign state preserved');assertNoOwnedChildren();}
test.before(zero);test.after(zero);
const value={version:1,commit:'a'.repeat(40),releaseId:'b'.repeat(64),candidateId:'c'.repeat(64),candidateVersion:1,images:{api:'sha256:'+'d'.repeat(64),frontend:'sha256:'+'e'.repeat(64)}};
test('each receipt staging boundary failure leaves no final or stage; immediate retry succeeds',()=>{
 for(const boundary of ['owner','RECEIPT.json','RECEIPT_ID','MANIFEST.sha256','custody','verify','rename']){
  const parent=resolve('.local/cycle3-receipt');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'receipts');mkdirSync(custody);
  try{
   const primary=Error('injected '+boundary);
   assert.throws(()=>installReceipt(custody,value,{boundary:name=>{if(name===boundary)throw primary;}}),e=>e===primary);
   assert.deepEqual(readdirSync(custody),[]);assert.deepEqual(readdirSync(base),['receipts']);
   const result=installReceipt(custody,value);assert.equal(verifyReceipt(result.path).id,result.id);assert.deepEqual(installReceipt(custody,value),result);
   assert.deepEqual(readdirSync(base),['receipts']);
  }finally{removeFixture(base,{recursive:true,force:true});}
 }
});
test('interrupted sibling stage does not contaminate receipt inventory or prevent exact retry',()=>{
 const parent=resolve('.local/cycle3-receipt');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'receipts');mkdirSync(custody);
 try{
  const interrupted=join(base,'.receipt-stage-'+basename(custody)+'-synthetic');mkdirSync(interrupted);
  const r=installReceipt(custody,value);assert.equal(verifyReceipt(r.path).id,r.id);
  assertReceiptRootInventoryOnly(custody);assert.ok(readdirSync(base).includes(basename(interrupted)));
 }finally{removeFixture(base,{recursive:true,force:true});}
});
function assertReceiptRootInventoryOnly(root){assert.equal(readdirSync(root).length,1);}
test('abrupt installer exit leaves only inert sibling evidence; concurrent retry converges atomically',async()=>{
 assertNoOwnedChildren();const parent=resolve('.local/cycle3-receipt');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'receipts');mkdirSync(custody);
 try{
  const args=['scripts/fixtures/receipt-installer.mjs',custody,JSON.stringify(value)];
  const crash=await runOwnedNode([...args,'RECEIPT_ID'],{timeout:30000});assert.equal(crash.status,73);assert.deepEqual(readdirSync(custody),[]);
  const stale=readdirSync(base).filter(n=>n.startsWith('.receipt-stage-'));assert.equal(stale.length,1);
  const outcomes=await Promise.all([runOwnedNode(args,{timeout:60000}),runOwnedNode(args,{timeout:60000})]);
  for(const r of outcomes)assert.equal(r.status,0,r.stderr);
  assert.deepEqual(JSON.parse(outcomes[0].stdout),JSON.parse(outcomes[1].stdout));
  const receipt=JSON.parse(outcomes[0].stdout);assert.equal(verifyReceipt(receipt.path).id,receipt.id);
  assert.deepEqual(readdirSync(base).filter(n=>n.startsWith('.receipt-stage-')),stale);
  const wrapper=join(base,stale[0]);assert.throws(()=>retireReceiptStage(custody,wrapper,'wrong'));assert.ok(existsSync(wrapper));
  const owner=join(wrapper,'OWNER.json'),original=readFileSync(owner);writeFileSync(owner,'malformed');assert.throws(()=>retireReceiptStage(custody,wrapper,stale[0]));assert.equal(readFileSync(owner,'utf8'),'malformed');writeFileSync(owner,original);
  assert.equal(retireReceiptStage(custody,wrapper,stale[0]),'retired');assert.ok(!existsSync(wrapper));
 }finally{assertNoOwnedChildren();removeFixture(base,{recursive:true,force:true});}
});
test('live stage retirement refuses; populated staging cleanup preserves primary and uncertainty',()=>{
 const parent=resolve('.local/cycle3-receipt');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'receipts');mkdirSync(custody);const primary=Error('injected');let wrapper;
 try{
  assert.throws(()=>installReceipt(custody,value,{boundary:name=>{if(name==='RECEIPT.json'){
   const leaf=readdirSync(base).find(n=>n.startsWith('.receipt-stage-'));wrapper=join(base,leaf);
   assert.throws(()=>retireReceiptStage(custody,wrapper,leaf));writeFileSync(join(wrapper,'unexpected'),'preserve');throw primary;
  }}}),e=>e instanceof AggregateError&&e.errors[0]===primary);
  assert.deepEqual(readdirSync(custody),[]);assert.equal(readFileSync(join(wrapper,'unexpected'),'utf8'),'preserve');
 }finally{removeFixture(base,{recursive:true,force:true});}
});
test('atomic no-clobber refuses even an empty final inserted immediately before rename',()=>{
 const parent=resolve('.local/cycle3-receipt');mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,'owned-')),custody=join(base,'receipts');mkdirSync(custody);let final,reached=false;
 try{
  assert.throws(()=>installReceipt(custody,value,{boundary:name=>{if(name==='rename'){
   reached=true;const wrapper=readdirSync(base).find(n=>n.startsWith('.receipt-stage-')),id=readdirSync(join(base,wrapper)).find(n=>/^[a-f0-9]{64}$/.test(n));final=join(custody,id);mkdirSync(final);
  }}}));
  assert.equal(reached,true,'rename callback not reached');assert.ok(final);assert.ok(existsSync(final));assert.deepEqual(readdirSync(final),[]);assert.deepEqual(readdirSync(base),['receipts']);
 }finally{removeFixture(base,{recursive:true,force:true});}
});
