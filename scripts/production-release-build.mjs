import {provenanceLabels,installReceipt} from './production-build-receipt.mjs';
import {spawnSync} from 'node:child_process';
import {dirname,relative,isAbsolute,sep} from 'node:path';
import {canonicalReleasePath,verifyRelease} from './production-release.mjs';
import {releaseTar} from './production-release-tar.mjs';
import {checkedStep} from './production-resident-lock.mjs';
import {composeEnvironment} from './production-environment.mjs';
// All messages here are fixed public stage diagnostics, never subprocess output/config.
const refuse=message=>{throw Object.assign(Error(message),{code:'NEXUS_RELEASE_BUILD'});};
const contains=(base,path)=>{const r=relative(base,path);return !r||r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r);};
export function assertReleaseSeparation(root,protectedPaths){
 canonicalReleasePath(root);const custody=canonicalReleasePath(dirname(root));
 for(const path of protectedPaths){canonicalReleasePath(path);if(contains(custody,path)||contains(path,custody))refuse('Application release custody overlaps operational or private custody');}
}
export function prepareReleaseBuild(root,protectedPaths){
 assertReleaseSeparation(root,protectedPaths);
 const release=verifyRelease(root),context=releaseTar(release);
 // No pathname is retained by the build executor: only verified bytes/identity.
 return {release,context};
}
export function inspectApplicationImages(compose,lock,runner=spawnSync,{cwd,receipt,candidateId}={}){
 if(!lock?.check)refuse('Image inspection requires resident lifecycle lock');
 const commit=compose.services?.api?.image?.match(/^nexus-api:([a-f0-9]{40})$/)?.[1];
 if(!commit||compose.services?.migrate?.image!==`nexus-api:${commit}`||compose.services?.frontend?.image!==`nexus-frontend:${commit}`)refuse('Exact application image tags required');
 if(!receipt||receipt.commit!==commit||receipt.candidateId!==candidateId)refuse('Exact completed build receipt required');
 for(const name of ['api','frontend']){
  const r=checkedStep(lock,()=>runner('docker',['image','inspect',receipt.images[name]],{cwd,encoding:'utf8',stdio:'pipe',shell:false,env:composeEnvironment(),maxBuffer:1024*1024}));
  if(r.error||r.status!==0)refuse('Exact application images absent; build the verified release first');
  let images;try{images=JSON.parse(r.stdout);}catch{refuse('Application image identity invalid');}
  if(!Array.isArray(images)||images.length!==1||images[0]?.Id!==receipt.images[name]||Object.entries(provenanceLabels(receipt,name)).some(([k,v])=>images[0]?.Config?.Labels?.[k]!==v))refuse('Application image revision identity mismatch');
 }
}
export function buildReleaseImages(prepared,compose,lock,runner=spawnSync,{cwd,candidateId,receiptCustody}={}){
 const {release,context}=prepared,commit=release.commit,s=compose.services;
 if(!lock?.check)refuse('Release build requires resident lifecycle lock');
 if(s?.api?.image!==`nexus-api:${commit}`||s?.migrate?.image!==`nexus-api:${commit}`||s?.frontend?.image!==`nexus-frontend:${commit}`||s?.migrate?.build?.args?.NEXUS_COMMIT!==commit||s?.frontend?.build?.args?.NEXUS_COMMIT!==commit)refuse('Release commit must equal exact Compose image tags and build arguments');
 if(!/^[a-f0-9]{64}$/.test(candidateId??'')||!receiptCustody)refuse('Explicit receipt custody and candidate identity required');
 const provenance={commit,releaseId:release.id,candidateId};
 const result=[];
 for(const name of ['api','frontend']){
  const tag=`nexus-${name}:${commit}`,args=['build','--pull=false','--file',`deployment/${name}.Dockerfile`,'--tag',tag,'--build-arg',`NEXUS_COMMIT=${commit}`,'-'];
  for(const [key,value] of Object.entries(provenanceLabels(provenance,name)))args.splice(args.length-1,0,'--label',`${key}=${value}`);
  const options={cwd,encoding:'utf8',stdio:'pipe',shell:false,env:composeEnvironment(),maxBuffer:16*1024*1024};
  const build=checkedStep(lock,()=>runner('docker',args,{...options,input:context}));
  if(build.error||build.status!==0)refuse(`Release ${name} image build failed; no lifecycle startup attempted`);
  const inspection=checkedStep(lock,()=>runner('docker',['image','inspect',tag],options));
  if(inspection.error||inspection.status!==0)refuse(`Release ${name} image inspection failed`);
  let image;try{const images=JSON.parse(inspection.stdout);if(!Array.isArray(images)||images.length!==1)throw Error();image=images[0];}catch{refuse(`Release ${name} image inspection invalid`);}
  const revision=image?.Config?.Labels?.['org.opencontainers.image.revision'];
  if(revision!==commit||Object.entries(provenanceLabels(provenance,name)).some(([k,v])=>image?.Config?.Labels?.[k]!==v)||!/^sha256:[a-f0-9]{64}$/.test(image?.Id??''))refuse(`Release ${name} image revision identity mismatch`);
  result.push({tag,id:image.Id,revision});
 }
 return checkedStep(lock,()=>installReceipt(receiptCustody,{version:1,...provenance,candidateVersion:1,images:{api:result[0].id,frontend:result[1].id}}));
}
