import {mkdirSync,realpathSync,lstatSync,statSync,readFileSync,rmdirSync} from 'node:fs';
import {acquireGlobalImageLock} from './production-global-image-lock.mjs';
import {bindOperationCustody,acquireCustodyLock} from './production-lock-custody.mjs';
import {acquireDirectoryLock} from './production-directory-lock.mjs';
import {createHash} from 'node:crypto';
import {join,dirname,isAbsolute,relative,resolve,sep} from 'node:path';
export function validateSecret(secret,root){
 if(!secret||!isAbsolute(secret))throw Error('Secret path must be absolute');
 const canonical=realpathSync(secret),base=realpathSync(root);
 for(const candidate of [resolve(secret),canonical]){
  const rel=relative(base,candidate);
  if(!rel||(!rel.startsWith('..'+sep)&&!isAbsolute(rel)&&rel!=='..'))throw Error('Secret must be outside build context');
 }
 if(!statSync(canonical).isFile()||!readFileSync(canonical,'utf8').trim())throw Error('Secret file required');
}
// Production always supplies a custody binding. The raw directory form remains
// an explicit unit-test seam for the shared owner-token/retry primitive only.
export function operationLockRoot(config,root,options){return bindOperationCustody(config,root,options);}
export function acquireOperationLock(project,config,directory,options={}){
 if(typeof directory==='object')return acquireCustodyLock(project,config,directory,options);
 const {remove=rmdirSync}=options;
 try{mkdirSync(directory,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
 for(let part=resolve(directory);;part=dirname(part)){if(lstatSync(part).isSymbolicLink())throw Error('Unsafe operation lock root');if(dirname(part)===part)break;}
 if(!lstatSync(directory).isDirectory())throw Error('Unsafe operation lock root');
 const key=createHash('sha256').update(project).digest('hex');
 const lock=join(directory,key+'.lock');
 return acquireDirectoryLock(lock,{remove,cleanupCode:'NEXUS_OPERATION_LOCK_CLEANUP',lockedCode:'NEXUS_OPERATION_LOCKED',diagnostics:{config:realpathSync(config)}});
}
// Invariant order: host image namespace, then project. Both resident helpers
// remain alive through publication/consumption. Native global identity derives
// only from this constant key (not physical custody, candidate or config paths).
export async function acquireImageOperationLocks(project,config,binding,acquire=acquireOperationLock,globalOptions){
 const global=await (acquire===acquireOperationLock?acquireGlobalImageLock(globalOptions):acquire('nexus-application-images-v1',config,binding));
 let local;
 try{local=await acquire(project,config,binding);}catch(primary){try{await global();}catch(cleanup){throw new AggregateError([primary,cleanup],'Lock acquisition and cleanup failed');}throw primary;}
 const check=()=>{global.check();local.check();};
 const release=async()=>{
  const errors=[];try{check();}catch(e){errors.push(e);}
  for(const lock of [local,global])try{await lock();}catch(e){errors.push(e);}
  if(errors.length)throw new AggregateError(errors,'Image/project lock cleanup failed');
 };
 release.check=check;release.inputs=local.inputs;release.helperPid=local.helperPid;release.helperPids=[global.helperPid,local.helperPid];return release;
}
export function runMigration(run,start){
 try{
  run(['stop','frontend','api']);
  run(['up','-d','--no-build','--pull','never','--wait','postgres']);
  run(['up','--no-build','--pull','never','--no-deps','--force-recreate','--abort-on-container-exit','--exit-code-from','migrate','migrate']);
  if(start)run(['up','-d','--no-build','--pull','never','--no-deps','--wait','api','frontend']);
 }catch(error){
  // Also quiesce a partially started/unhealthy new API/frontend; never roll schema back.
  try{run(['stop','frontend','api']);}catch{console.error('Maintenance shutdown could not be verified; inspect this exact project before permitting traffic.');}
  throw error;
 }
}
