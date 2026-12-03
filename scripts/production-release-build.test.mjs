import test from 'node:test';
import {provenanceLabels,verifyReceipt,installReceipt} from './production-build-receipt.mjs';
import {acquireImageOperationLocks as acquireImageLocks} from './production-operations.mjs';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {installCandidate} from './production-candidate.mjs';
import {candidateInventory} from './production-candidate-inventory.mjs';
import {runOwnedNode,assertNoOwnedChildren} from './fixtures/owned-node.mjs';
import {recoverGlobalImageLock} from './production-global-image-lock.mjs';
import {recoverCustodyLock} from './production-lock-custody.mjs';
import {processIdentity} from './production-process-identity.mjs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {prepareReleaseBuild,buildReleaseImages,assertReleaseSeparation,inspectApplicationImages} from './production-release-build.mjs';
import {constructRelease,installRelease} from './production-release.mjs';
import {releaseTar,requiredReleaseInputs} from './production-release-tar.mjs';
import {parseLifecycleOptions} from './production-lifecycle-options.mjs';
import {runMigration,acquireOperationLock,operationLockRoot} from './production-operations.mjs';
import {removeFixture,relaxFixture,privateCustody,receiptFixtureCustody} from './fixtures/operation-candidate.mjs';
function globalOptions(base){return {testRoot:join(base,'global-image-state'),testNamespace:createHash('sha256').update(base).digest('hex').slice(0,32)};}
const acquireImageOperationLocks=(project,config,binding)=>acquireImageLocks(project,config,binding,undefined,globalOptions(dirname(binding.custody)));
mkdirSync(resolve('.local/release-bridge-tests'),{recursive:true});
if(readdirSync(resolve('.local/release-bridge-tests')).length)throw Error('Synthetic fixture contamination; foreign state preserved');
test.afterEach(()=>{assertNoOwnedChildren();assert.deepEqual(readdirSync(resolve('.local/release-bridge-tests')),[],'Synthetic fixture cleanup uncertain');});
function fixture(){
 const base=mkdtempSync(resolve('.local/release-bridge-tests/build-')),source=join(base,'source'),custody=join(base,'releases');try{mkdirSync(source);mkdirSync(custody);
 const git=(...a)=>{const r=spawnSync('git',['-c','core.autocrlf=false','-C',source,...a],{encoding:'utf8',timeout:15000});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','--object-format=sha1');git('config','user.name','Synthetic');git('config','user.email','synthetic@example.invalid');
 for(const p of requiredReleaseInputs){mkdirSync(join(source,p,'..'),{recursive:true});writeFileSync(join(source,p),'public '+p+'\n');}
 git('add','.');git('commit','-m','synthetic');const commit=git('rev-parse','HEAD'),bytes=constructRelease(source,commit),id=installRelease(custody,bytes);
 const c={services:{api:{image:'nexus-api:'+commit},migrate:{image:'nexus-api:'+commit,build:{args:{NEXUS_COMMIT:commit}}},frontend:{image:'nexus-frontend:'+commit,build:{args:{NEXUS_COMMIT:commit}}}}};
 const receiptCustody=join(base,'receipts');mkdirSync(receiptCustody);receiptFixtureCustody(receiptCustody);
 return {base,source,root:join(custody,id),commit,c,releaseId:id,candidateId:'b'.repeat(64),receiptCustody,images:{api:'sha256:'+'a'.repeat(64),frontend:'sha256:'+'b'.repeat(64)},cleanup:()=>removeFixture(base,{recursive:true,force:true})};
 }catch(primary){try{removeFixture(base,{recursive:true,force:true});}catch(cleanup){throw new AggregateError([primary,cleanup],'Synthetic setup and cleanup failed');}throw primary;}
}
test('candidate without source builds twice from exact verified stdin; pathname replacement cannot change consumed bytes',()=>{
 const f=fixture();try{
  const candidate=join(f.base,'candidate');mkdirSync(candidate);const prepared=prepareReleaseBuild(f.root,[candidate]);
  assert.deepEqual(prepared.context,releaseTar(prepared.release));
  relaxFixture(f.root);writeFileSync(join(f.root,'RELEASE.json'),'replaced');
  let checks=0;const lock=()=>{};lock.check=()=>{checks++;};const calls=[];
  const run=(exe,args,options)=>{calls.push({exe,args,options});const role=args[2]?.startsWith('nexus-api')?'api':'frontend';return {status:0,stdout:JSON.stringify([{Id:f.images[role],Config:{Labels:provenanceLabels(f,role)}}])};};
  const result=buildReleaseImages(prepared,f.c,lock,run,f);
  assert.equal(verifyReceipt(result.path).releaseId,f.releaseId);assert.equal(calls.length,4);assert.equal(checks,10);
  for(const [i,name] of ['api','frontend'].entries()){
   const call=calls[i*2];assert.equal(call.exe,'docker');assert.deepEqual(call.args,['build','--pull=false','--file',`deployment/${name}.Dockerfile`,'--tag',`nexus-${name}:${f.commit}`,'--build-arg',`NEXUS_COMMIT=${f.commit}`,...Object.entries(provenanceLabels(f,name)).flatMap(([k,v])=>['--label',`${k}=${v}`]),'-']);
   assert.ok(Buffer.isBuffer(call.options.input));assert.deepEqual(call.options.input,prepared.context);assert.equal(call.options.shell,false);
  }
  assert.throws(()=>prepareReleaseBuild(f.root,[candidate]));
 }finally{f.cleanup();}
});
test('installed candidate CLI holds native resident locks and consumes original tar after release replacement',async()=>{
 const f=fixture();let owner;try{
  const shared=join(f.base,'shared');mkdirSync(shared);privateCustody(shared);
  const id=installCandidate(shared,Object.fromEntries(candidateInventory.map(p=>[p,readFileSync(p)]))),candidate=join(shared,'tools/candidates',id);f.candidateId=id;
  const configDir=join(shared,'config');mkdirSync(configDir);const secret=join(configDir,'password');writeFileSync(secret,'synthetic only',{mode:0o600});
  const env=join(configDir,'production.env');writeFileSync(env,`NEXUS_SECRET_FILE=${secret}\n`,{mode:0o600});
  f.c.secrets={database_password:{file:secret}};const prepared=prepareReleaseBuild(f.root,[shared]),log=join(f.base,'docker.jsonl');
  const args=['--import',pathToFileURL(resolve('scripts/fixtures/release-build-preload.mjs')).href,join(candidate,'scripts/production.mjs'),'build','--project','nexus_s8_bridge_'+f.commit.slice(0,16),'--config-file',env,'--release',f.root,'--receipt-custody',f.receiptCustody];
  const fixtureEnv={...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,release:f.root,log})};
  owner=await acquireImageOperationLocks('nexus_prod_build_contender',env,operationLockRoot(env,candidate));writeFileSync(log,'');
  const locked=await runOwnedNode(args,{encoding:'utf8',timeout:60000,env:fixtureEnv});assert.equal(locked.status,1);assert.match(locked.stderr,/operation lock is held/);assert.equal(readFileSync(log,'utf8'),'');
  await owner();owner=undefined;
  const sourceOverlap=await runOwnedNode([...args.slice(0,-1),f.source],{encoding:'utf8',timeout:60000,env:fixtureEnv});assert.equal(sourceOverlap.status,1);assert.ok(!sourceOverlap.stdout);assert.equal(readFileSync(log,'utf8'),'');
  const failed=await runOwnedNode(args,{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,release:f.root,fail:true,log})}});
  assert.equal(failed.status,1);assert.ok(!failed.stdout.includes('verified'));assert.match(failed.stderr,/NEXUS_RELEASE_BUILD.*api image build failed/);assert.ok(!failed.stderr.includes(secret));
  const failedCalls=readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(failedCalls.length,2);assert.ok(failedCalls.every(c=>!c.args.includes('up')&&!c.args.includes('stop')));writeFileSync(log,'');
  const partial=await runOwnedNode(args,{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,release:f.root,partial:true,log})}});
  assert.equal(partial.status,1);assert.match(partial.stderr,/frontend image build failed/);assert.deepEqual(readdirSync(f.receiptCustody),[]);assert.ok(!partial.stdout);
  const refusedStart=await runOwnedNode([...args.slice(0,3),'start','--project','nexus_s8_bridge_'+f.commit.slice(0,16),'--config-file',env,'--receipt',join(f.receiptCustody,'0'.repeat(64))],{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,log})}});
  assert.equal(refusedStart.status,1);assert.ok(!refusedStart.stdout);writeFileSync(log,'');
  const r=await runOwnedNode(args,{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,release:f.root,replace:true,log})}});
  assert.equal(r.status,0,r.stderr);assert.equal(verifyReceipt(JSON.parse(r.stdout).path).candidateId,id);assert.ok(!r.stdout.includes(secret));
  const calls=readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);assert.equal(calls.length,5);
  const builds=calls.filter(c=>c.args[0]==='build');assert.equal(builds.length,2);for(const b of builds)assert.equal(b.input,createHash('sha256').update(prepared.context).digest('hex'));
  assert.ok(calls.every(c=>!c.args.includes('up')&&!c.args.includes('stop')));
 }finally{try{if(owner)await owner();}finally{f.cleanup();}}
});
test('installed read-only candidate migrate/start consume receipt IDs before mutation and fail closed',async()=>{
 const f=fixture();let owner;try{
  const shared=join(f.base,'shared');mkdirSync(shared);privateCustody(shared);
  const id=installCandidate(shared,Object.fromEntries(candidateInventory.map(p=>[p,readFileSync(p)]))),candidate=join(shared,'tools/candidates',id);f.candidateId=id;
  const configDir=join(shared,'config');mkdirSync(configDir);const secret=join(configDir,'password');writeFileSync(secret,'synthetic only',{mode:0o600});
  const env=join(configDir,'production.env');writeFileSync(env,`NEXUS_SECRET_FILE=${secret}\n`,{mode:0o600});f.c.secrets={database_password:{file:secret}};
  const value={version:1,commit:f.commit,releaseId:f.releaseId,candidateId:id,candidateVersion:1,images:f.images},receipt=installReceipt(f.receiptCustody,value),log=join(f.base,'cli.jsonl');
  const project='nexus_s8_receipt_'+f.commit.slice(0,12);
  const invoke=async(command,extra={},path=receipt.path,projectName=project)=>{
   writeFileSync(log,'');
   const r=await runOwnedNode(['--import',pathToFileURL(resolve('scripts/fixtures/release-build-preload.mjs')).href,join(candidate,'scripts/production.mjs'),command,'--project',projectName,'--config-file',env,'--receipt',path],{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,log,...extra})}});
   return {r,calls:readFileSync(log,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)};
  };
  for(const command of ['migrate','start']){
   writeFileSync(log,'');
   const missingArgument=await runOwnedNode(['--import',pathToFileURL(resolve('scripts/fixtures/release-build-preload.mjs')).href,join(candidate,'scripts/production.mjs'),command,'--project',project,'--config-file',env],{encoding:'utf8',timeout:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,log})}});
   assert.equal(missingArgument.status,1);assert.ok(!missingArgument.stdout);assert.equal(readFileSync(log,'utf8'),'');
   const {r,calls}=await invoke(command,{tagsReplaced:true});assert.equal(r.status,0,r.stderr);
   assert.deepEqual(calls.slice(1,3).map(c=>c.args),[['image','inspect',f.images.api],['image','inspect',f.images.frontend]]);
   const mutations=calls.slice(3);assert.ok(mutations.length>=3);
   for(const c of mutations){assert.ok(c.args.includes('-'));assert.equal(JSON.parse(c.stdin).services.api.image,f.images.api);assert.equal(JSON.parse(c.stdin).services.migrate.image,f.images.api);assert.equal(JSON.parse(c.stdin).services.frontend.image,f.images.frontend);if(c.args.includes('up')){assert.ok(c.args.includes('--no-build'));assert.equal(c.args[c.args.indexOf('--pull')+1],'never');}}
   assert.ok(calls.every(c=>!c.args.includes('build')&&!c.args.includes('pull')));
   for(const extra of [{forged:true},{deleted:true}]){const result=await invoke(command,extra);assert.equal(result.r.status,1);assert.ok(!result.r.stdout);assert.ok(result.calls.every(c=>!c.args.includes('stop')&&!c.args.includes('up')));}
   const missing=await invoke(command,{},join(f.receiptCustody,'0'.repeat(64)));assert.equal(missing.r.status,1);assert.deepEqual(missing.calls,[]);
   for(const field of ['commit','candidateId','releaseId']){
    const bad=installReceipt(f.receiptCustody,{...value,[field]:'0'.repeat(field==='commit'?40:64)});
    const result=await invoke(command,{},bad.path);assert.equal(result.r.status,1);assert.ok(!result.r.stdout);assert.ok(result.calls.every(c=>!c.args.includes('stop')&&!c.args.includes('up')));
   }
   const deleted=await invoke(command,{deletedAtUp:true});assert.equal(deleted.r.status,1);assert.ok(!deleted.r.stdout);assert.ok(deleted.calls.filter(c=>c.args.includes('up')).every(c=>c.args[c.args.indexOf('--pull')+1]==='never'));
  }
  owner=await acquireImageOperationLocks('nexus_prod_other_project',env,operationLockRoot(env,candidate));
  for(const command of ['migrate','start']){const result=await invoke(command);assert.equal(result.r.status,1);assert.match(result.r.stderr,/operation lock is held/);assert.deepEqual(result.calls,[]);}
  await owner();owner=undefined;
  const replacement=installReceipt(f.receiptCustody,{...value,releaseId:'f'.repeat(64)});
  const replaced=await invoke('start',{releaseId:'f'.repeat(64),replaceReceipt:true,receiptPath:replacement.path},replacement.path);
  assert.equal(replaced.r.status,1);assert.ok(!replaced.r.stdout);assert.ok(replaced.calls.every(c=>!c.args.includes('stop')&&!c.args.includes('up')));
  const dead=await invoke('start',{death:true});assert.equal(dead.r.status,1);assert.ok(!dead.r.stdout);assert.ok(dead.calls.every(c=>!c.args.includes('stop')&&!c.args.includes('up')));
  const globalDead=await invoke('migrate',{death:'global'},receipt.path,'nexus_s8_global_death_'+f.commit.slice(0,12));assert.equal(globalDead.r.status,1);assert.ok(!globalDead.r.stdout);assert.ok(globalDead.calls.every(c=>!c.args.includes('stop')&&!c.args.includes('up')));
 }finally{try{if(owner)await owner();}finally{f.cleanup();}}
});
test('timed-out installed operation kills exact helper tree, recovers owned evidence, and immediate retry succeeds',async()=>{
 assertNoOwnedChildren();const f=fixture();try{
  const shared=join(f.base,'shared');mkdirSync(shared);privateCustody(shared);
  const id=installCandidate(shared,Object.fromEntries(candidateInventory.map(p=>[p,readFileSync(p)]))),candidate=join(shared,'tools/candidates',id);f.candidateId=id;
  const env=join(shared,'test.env'),secret=join(shared,'password');writeFileSync(secret,'synthetic only',{mode:0o600});writeFileSync(env,`NEXUS_SECRET_FILE=${secret}\n`,{mode:0o600});f.c.secrets={database_password:{file:secret}};
  const log=join(f.base,'timeout.jsonl'),project='nexus_s8_timeout_'+f.commit.slice(0,12);
  const args=['--import',pathToFileURL(resolve('scripts/fixtures/release-build-preload.mjs')).href,join(candidate,'scripts/production.mjs'),'build','--project',project,'--config-file',env,'--release',f.root,'--receipt-custody',f.receiptCustody];
  const invoke=hang=>runOwnedNode(args,{timeout:hang?12000:60000,env:{...process.env,NEXUS_SYNTHETIC_RELEASE_BUILD:JSON.stringify({...f,compose:f.c,log,hang})}});
  const first=await invoke(true);assert.ok(first.timedOut);assert.deepEqual(readdirSync(f.receiptCustody),[]);
  const helpers=JSON.parse(readFileSync(join(f.base,'helpers.json'),'utf8'));assert.equal(helpers.length,2);
  for(const helper of helpers)assert.throws(()=>processIdentity(Number(helper.pid)),'Synthetic helper survived exact tree termination');
  assert.equal(await recoverGlobalImageLock(globalOptions(f.base)),'recovered');
  assert.equal(await recoverCustodyLock(project,env,operationLockRoot(env,candidate)),'recovered');
  const second=await invoke(false);assert.equal(second.status,0,second.stderr);assert.equal(verifyReceipt(JSON.parse(second.stdout).path).candidateId,id);
  assert.equal(await recoverGlobalImageLock(globalOptions(f.base)),'absent');assertNoOwnedChildren();
 }finally{assertNoOwnedChildren();f.cleanup();}
});
test('alternate candidate/config/release paths still contend on the same native project lock',async()=>{
 const f=fixture();let owner;try{
  const shared=join(f.base,'shared');mkdirSync(shared);privateCustody(shared);
  const members=Object.fromEntries(candidateInventory.map(p=>[p,readFileSync(p)])),one=installCandidate(shared,members);
  members['deployment/README.md']=Buffer.concat([members['deployment/README.md'],Buffer.from('\nSynthetic alternate candidate\n')]);const two=installCandidate(shared,members);
  const candidates=[one,two].map(id=>join(shared,'tools/candidates',id)),configs=['one.env','two.env'].map(p=>join(shared,p));for(const c of configs)writeFileSync(c,'synthetic public config\n',{mode:0o600});
  const secondCustody=join(f.base,'other-releases');mkdirSync(secondCustody);const id=installRelease(secondCustody,readFileSync(join(f.root,'RELEASE.json'))),releases=[f.root,join(secondCustody,id)];
  const project='nexus_s8_release_paths_'+f.commit.slice(0,16);
  owner=await acquireImageOperationLocks(project,configs[0],operationLockRoot(configs[0],candidates[0]));prepareReleaseBuild(releases[0],[shared]);
  let verifiedSecond=false;
  await assert.rejects(async()=>{const second=await acquireOperationLock(project,configs[1],operationLockRoot(configs[1],candidates[1]));try{prepareReleaseBuild(releases[1],[shared]);verifiedSecond=true;}finally{await second();}},{code:'NEXUS_OPERATION_LOCKED'});
  assert.equal(verifiedSecond,false);
  await assert.rejects(()=>acquireImageOperationLocks('nexus_prod_different_project',configs[1],operationLockRoot(configs[1],candidates[1])),{code:'NEXUS_OPERATION_LOCKED'});
  const alternate=join(f.base,'alternate-shared');mkdirSync(alternate);privateCustody(alternate);
  const alternateId=installCandidate(alternate,Object.fromEntries(candidateInventory.map(p=>[p,readFileSync(p)]))),alternateCandidate=join(alternate,'tools/candidates',alternateId),alternateConfig=join(alternate,'other.env');writeFileSync(alternateConfig,'synthetic\n',{mode:0o600});
  await assert.rejects(()=>acquireImageOperationLocks('nexus_s8_other_custody',alternateConfig,operationLockRoot(alternateConfig,alternateCandidate)),{code:'NEXUS_OPERATION_LOCKED'});
  await owner();owner=undefined;
  const second=await acquireOperationLock(project,configs[1],operationLockRoot(configs[1],candidates[1]));try{prepareReleaseBuild(releases[1],[shared]);}finally{await second();}
 }finally{try{if(owner)await owner();}finally{f.cleanup();}}
});
test('migration/start preflight refuses absent images and label drift before stack mutations',()=>{
 const commit='a'.repeat(40),c={services:{api:{image:'nexus-api:'+commit},migrate:{image:'nexus-api:'+commit},frontend:{image:'nexus-frontend:'+commit}}},lock=()=>{};lock.check=()=>{};
 for(const r of [{status:1},{status:0,stdout:'[{}]'}])assert.throws(()=>inspectApplicationImages(c,lock,()=>r));
 let n=0;assert.throws(()=>inspectApplicationImages(c,lock,()=>{n++;return {status:0};}));assert.equal(n,0);
});
test('wrong commit/tag/arg, Docker failure, wrong or absent revision, helper death all refuse',()=>{
 const f=fixture();try{
  const p=prepareReleaseBuild(f.root,[]),lock=()=>{};lock.check=()=>{};
  for(const change of [c=>c.services.api.image='nexus-api:'+'0'.repeat(40),c=>c.services.frontend.image='nexus-frontend:'+'0'.repeat(40),c=>c.services.migrate.build.args.NEXUS_COMMIT='0'.repeat(40),c=>delete c.services.frontend.build.args.NEXUS_COMMIT]){
   const c=structuredClone(f.c);change(c);let n=0;assert.throws(()=>buildReleaseImages(p,c,lock,()=>{n++;}));assert.equal(n,0);
  }
  for(const run of [()=>({status:1}),(_e,a)=>({status:0,stdout:a[0]==='build'?'':JSON.stringify([{Id:'sha256:'+'a'.repeat(64),Config:{Labels:{'org.opencontainers.image.revision':'wrong'}}}])}),()=>({status:0,stdout:'[{}]'})])assert.throws(()=>buildReleaseImages(p,f.c,lock,run,f));
  for(const after of [false,true]){let calls=0,checks=0;lock.check=()=>{if(++checks===(after?2:1))throw Error('helper dead');};assert.throws(()=>buildReleaseImages(p,f.c,lock,()=>{calls++;return {status:0};},f));assert.equal(calls,after?1:0);}
 }finally{f.cleanup();}
});
test('closed build option and symmetric release custody exclusion; migrate/start never build',()=>{
 const prefix=['--project','nexus_prod_bridge','--config-file',resolve('.local/public.env')],release=resolve('.local/releases/','a'.repeat(64));
 assert.equal(parseLifecycleOptions('build',[...prefix,'--release',release,'--receipt-custody',resolve('.local/receipts')]).releasePath,release);
 for(const args of [prefix,[...prefix,'--allow-dirty'],[...prefix,'--release','relative'],[...prefix,'--release',release,'--release',release]])assert.throws(()=>parseLifecycleOptions('build',args));
 assert.throws(()=>parseLifecycleOptions('start',[...prefix,'--release',release]));
 const d=mkdtempSync(resolve('.local/release-bridge-tests/separation-'));try{
  const custody=join(d,'releases');mkdirSync(custody);const root=join(custody,'a'.repeat(64));mkdirSync(root);
  for(const protectedPath of [root,custody,d,join(root,'nested')]){if(protectedPath.endsWith('nested'))mkdirSync(protectedPath);assert.throws(()=>assertReleaseSeparation(root,[protectedPath]));}
  const other=join(d,'private');mkdirSync(other);assert.doesNotThrow(()=>assertReleaseSeparation(root,[other]));
 }finally{removeFixture(d,{recursive:true,force:true});}
 const calls=[];runMigration(a=>calls.push(a),true);for(const a of calls.filter(a=>a[0]==='up'))assert.ok(a.includes('--no-build'));
 const cli=readFileSync('scripts/production.mjs','utf8');assert.ok(!cli.includes("externalStep('git'"));assert.ok(!cli.includes("run(['build'"));assert.match(cli,/prepareReleaseBuild/);
});
