// Exact run-owned child lifecycle; no process-name kills.
import {spawnNode} from './spawn-node.mjs';
import {spawnSync} from 'node:child_process';
import {processIdentity,assertProcessIdentity} from '../production-process-identity.mjs';
const active=new Map();
export function assertNoOwnedChildren(){if(active.size)throw Error('Synthetic child contamination');}
export async function runOwnedNode(args,{timeout=60000,...options}={}){
 const child=spawnNode(['--import',new URL('./receipt-test-preload.mjs',import.meta.url).href,...args],{...options,stdio:['ignore','pipe','pipe'],detached:process.platform==='linux',windowsHide:true});
 let stdout='',stderr='',closed=false,timedOut=false,identity,timer,terminationAttempted=false,primary;
 const close=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(status,signal)=>{closed=true;resolve({status,signal});});});
 child.stdout.on('data',b=>{stdout+=b;});child.stderr.on('data',b=>{stderr+=b;});
 active.set(child.pid,child);
 const terminate=()=>{
  if(closed||terminationAttempted)return;
  terminationAttempted=true;
  if(!identity)throw Error('Synthetic child identity unavailable');
  // It may have exited between the timer and identity query. Never kill a
  // reused PID; only the close event can establish completed cleanup below.
  try{assertProcessIdentity(identity);}catch{return;}
  if(process.platform==='win32'){
   const r=spawnSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{encoding:'utf8',timeout:15000,windowsHide:true});
   if(r.status!==0&&!closed)throw Error('Synthetic child cleanup uncertain');
  }else process.kill(-child.pid,'SIGKILL');
 };
 try{
  try{identity=processIdentity(child.pid);}catch(e){
   // A fast refusal may have exited while the OS identity query ran. Drain
   // its already-owned pipes before deciding cleanup is uncertain.
   const outcome=await Promise.race([close,new Promise((_,reject)=>{const t=setTimeout(()=>reject(e),2000);t.unref();})]);
   return {...outcome,stdout,stderr,timedOut};
  }
  const expiry=new Promise((resolve,reject)=>{timer=setTimeout(()=>{timedOut=true;try{terminate();}catch(e){reject(e);return;}Promise.race([close,new Promise((_,fail)=>{const t=setTimeout(()=>fail(Error('Synthetic child close uncertain')),10000);t.unref();})]).then(resolve,reject);},timeout);});
  const outcome=await Promise.race([close,expiry]);
  return {...outcome,stdout,stderr,timedOut};
 }catch(e){primary=e;throw e;}finally{
  clearTimeout(timer);const errors=[];
  try{if(!closed&&child.exitCode===null)terminate();}catch(e){errors.push(e);}
  try{await Promise.race([close,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('Synthetic child close uncertain')),10000);t.unref();})]);}catch(e){errors.push(e);}
  if(closed)active.delete(child.pid);
  if(errors.length)throw new AggregateError([...(primary?[primary]:[]),...errors],'Synthetic child cleanup uncertain');
 }
}
