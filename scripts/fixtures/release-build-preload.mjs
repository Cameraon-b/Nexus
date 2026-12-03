// Test-only Docker seam. Loaded explicitly by synthetic subprocess tests, never inventory.
import {registerHooks} from 'node:module';
import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {processIdentity} from '../production-process-identity.mjs';
import {provenanceLabels} from '../production-build-receipt.mjs';
import {relaxFixture} from './operation-candidate.mjs';
const f=JSON.parse(process.env.NEXUS_SYNTHETIC_RELEASE_BUILD);
const localIds=new Set(Object.values(f.images??{}));
const tags=new Map([['nexus-api:'+f.commit,f.images?.api],['nexus-frontend:'+f.commit,f.images?.frontend]]);
if(!f.log.includes('release-bridge-tests'))throw Error('Not disposable');
globalThis.syntheticReleaseDocker=(exe,args,options)=>{
 if(exe!=='docker')throw Error('Unexpected non-Docker subprocess');
 appendFileSync(f.log,JSON.stringify({args,input:options.input?createHash('sha256').update(options.input).digest('hex'):null,stdin:typeof options.input==='string'?options.input:null,cwd:options.cwd})+'\n');
 if(args.includes('config')){
  if(f.hang){writeFileSync(join(f.base,'helpers.json'),JSON.stringify(globalThis.syntheticCurrentLock().helperPids.map(pid=>processIdentity(pid))));Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,120000);}
  if(f.death){process.kill(f.death==='global'?globalThis.syntheticCurrentLock().helperPids[0]:globalThis.syntheticCurrentLock().helperPid);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,200);}
  if(f.replace){relaxFixture(f.release);writeFileSync(f.release+'/RELEASE.json','synthetic pathname replacement');}
  return {status:0,stdout:JSON.stringify(f.compose)};
 }
 if(args[0]==='build')return {status:f.fail||f.partial&&args.includes(`nexus-frontend:${f.commit}`)?1:0,stdout:''};
 if(args[0]==='image'){
  if(f.deleted)return {status:1};
  const role=args[2].startsWith('nexus-api:')||args[2]===f.images.api?'api':'frontend';
  const labels=provenanceLabels({commit:f.commit,releaseId:f.releaseId,candidateId:f.candidateId},role);
  if(f.forged)labels['org.nexus.image.role']='forged';
  if(f.tagsReplaced&&role==='frontend')for(const tag of tags.keys())tags.set(tag,'sha256:'+'0'.repeat(64));
  if(f.replaceReceipt&&role==='frontend'){relaxFixture(f.receiptPath);writeFileSync(f.receiptPath+'/RECEIPT.json','replaced');}
  return {status:0,stdout:JSON.stringify([{Id:f.images[role],Config:{Labels:labels}}])};
 }
 if(['stop','up'].some(v=>args.includes(v))){
  if(!options.input||!args.includes('-'))throw Error('Mutable image consumption');
  if(args.includes('up')){
   if(f.deletedAtUp)localIds.delete(f.images.api);
   const override=JSON.parse(options.input);
   for(const role of ['migrate','api','frontend']){
    const reference=override.services[role].image,resolved=tags.get(reference)??reference;
    if(!localIds.has(resolved)||resolved!==f.images[role==='frontend'?'frontend':'api'])return {status:1};
   }
  }
  return {status:0,stdout:''};
 }
 throw Error('Unexpected lifecycle mutation');
};
registerHooks({load(url,context,next){
 if(url.endsWith('/scripts/production-global-image-lock.mjs')){
  const options={testRoot:join(f.base,'global-image-state'),testNamespace:createHash('sha256').update(f.base).digest('hex').slice(0,32)};
  return {format:'module',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace('acquireGlobalImageLock(options){','acquireGlobalImageLock(options='+JSON.stringify(options)+'){')};
 }
 // Tests must install only under ignored .local. Ignore just the enclosing
 // harness checkout, never a synthetic source repository beneath it.
 if(url.endsWith('/scripts/production-build-receipt.mjs'))return {format:'module',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace("if(existsSync(join(p,'.git')))fail();",`if(p!==${JSON.stringify(process.cwd())}&&existsSync(join(p,'.git')))fail();`)};
 if(url.endsWith('/scripts/production.mjs'))return {format:'module',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace("import {spawnSync} from 'node:child_process';","const spawnSync=globalThis.syntheticReleaseDocker;").replace('const externalStep=(...args)=>','globalThis.syntheticCurrentLock=()=>release; const externalStep=(...args)=>')};
 return next(url,context);
}});
