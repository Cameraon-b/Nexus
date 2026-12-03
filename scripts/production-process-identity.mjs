import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const fail=()=>Object.assign(Error('Operation owner could not be verified'),{code:'NEXUS_OPERATION_LOCK_CLEANUP'});
// Internal only. Never include process identities or interpreter diagnostics in errors.
export function processIdentity(pid=process.pid){
 if(!Number.isSafeInteger(pid)||pid<=0)throw fail();
 try{
  let start;
  if(process.platform==='linux'){
   const fields=readFileSync(`/proc/${pid}/stat`,'utf8').split(') ').at(-1).trim().split(/\s+/);
   if(['Z','X'].includes(fields[0]))throw fail();
   start=fields[19];
  }else if(process.platform==='win32'){
   const command=`$ErrorActionPreference='Stop';$p=Get-Process -Id ${pid};if($p.HasExited){exit 1};$p.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()`;
   const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:1024});
   if(r.error||r.status!==0)throw fail();start=r.stdout.trim();
  }else throw fail();
  if(!/^[1-9][0-9]{0,19}$/.test(start))throw fail();
  return Object.freeze({pid:String(pid),start});
 }catch{throw fail();}
}
// Positive absence proof; query failures are not absence. A reused PID is
// acceptable only when its independently queried start identity differs.
export function processIdentityAbsent(expected){
 if(!expected||!/^[1-9][0-9]*$/.test(expected.pid)||!/^[1-9][0-9]*$/.test(expected.start))throw fail();
 const pid=Number(expected.pid);if(!Number.isSafeInteger(pid))throw fail();
 if(process.platform==='linux'){
  try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH')return true;throw fail();}
 }else if(process.platform==='win32'){
  const command=`$ErrorActionPreference='Stop';$p=@(Get-Process -Id ${pid} -ErrorAction SilentlyContinue);if($p.Count -eq 0){[Console]::Out.Write('absent')}else{[Console]::Out.Write($p[0].StartTime.ToUniversalTime().ToFileTimeUtc().ToString())}`;
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',timeout:10000,windowsHide:true});
  if(r.status!==0)throw fail();if(r.stdout==='absent')return true;if(!/^[1-9][0-9]*$/.test(r.stdout))throw fail();return r.stdout!==expected.start;
 }else throw fail();
 return processIdentity(pid).start!==expected.start;
}
export function assertProcessIdentity(expected){
 const actual=processIdentity(Number(expected.pid));
 if(actual.start!==expected.start)throw fail();
}
