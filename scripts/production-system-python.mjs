// Fixed Linux system contract. No argv/env/config interpreter selection.
import {lstatSync,realpathSync,readlinkSync} from 'node:fs';
import {isAbsolute,resolve,posix} from 'node:path';
import {spawnSync} from 'node:child_process';
const interpreter='/usr/bin/python3';
const fail=()=>{throw Error('System interpreter refused');};
// Direct metadata-only unit seam; the executable path is never injectable.
export function validateSystemPython({stat=lstatSync,realpath=realpathSync,readlink=readlinkSync}={}){
 try{
  // Use Linux path semantics even for metadata-only tests on other platforms.
  const ancestry=path=>{
   for(let p=posix.dirname(path);;p=posix.dirname(p)){
    const a=stat(p);
    if(realpath(p)!==p||!a.isDirectory()||a.isSymbolicLink()||a.uid!==0||(a.mode&0o7022))fail();
    if(p==='/')break;
   }
  };
  ancestry(interpreter);
  const s=stat(interpreter),target=realpath(interpreter);
  if(!posix.isAbsolute(target)||posix.normalize(target)!==target||realpath(target)!==target)fail();
  if(s.isSymbolicLink()){
   if(s.uid!==0)fail();
   // Accept a direct distro link (including python3.14), not hidden link chains.
   const link=readlink(interpreter);
   if(!link)fail();
   if(posix.isAbsolute(link)){
    if(posix.normalize(link)!==link||link!==target)fail();
   }else{
    if(link==='.'||link==='..'||link.includes('/')||posix.join(posix.dirname(interpreter),link)!==target)fail();
   }
  }else if(target!==interpreter)fail();
  const t=stat(target);
  if(!t.isFile()||t.isSymbolicLink()||t.uid!==0||(t.mode&0o7022)!==0||(t.mode&0o111)!==0o111)fail();
  ancestry(target);
  return interpreter;
 }catch{fail();}
}
export function systemPython(...args){
 try{
  if(process.platform!=='linux')fail();
  const r=spawnSync(validateSystemPython(),['-I',...args],{encoding:'utf8',timeout:30000,maxBuffer:65536,shell:false});
  if(r.error||r.status!==0||r.stderr)fail();return r.stdout;
 }catch{fail();}
}
export function systemAccountHome({run=systemPython,stat=lstatSync,realpath=realpathSync}={}){
 try{
  const text=run('-c','import pwd,os\nassert os.getuid()==os.geteuid()\nprint(pwd.getpwuid(os.getuid()).pw_dir)'),p=text.slice(0,-1);
  if(text!==p+'\n'||!p||p.includes('\n')||!isAbsolute(p)||resolve(p)!==p||realpath(p)!==p||!stat(p).isDirectory())fail();
  return p;
 }catch{fail();}
}
export function renameNoReplace(from,to){
 systemPython('-c','import ctypes,os,sys\nlib=ctypes.CDLL(None,use_errno=True)\nr=lib.renameat2(-100,os.fsencode(sys.argv[1]),-100,os.fsencode(sys.argv[2]),1)\nsys.exit(0 if r==0 else 1)',from,to);
}
export function noPosixAcl(paths){
 // JSON is public path input on stdin, not source interpolation or environment.
 try{
  const r=spawnSync(validateSystemPython(),['-I','-c',"import os,json,sys\nfor p in json.load(sys.stdin):\n a=os.listxattr(p,follow_symlinks=False)\n if any(x in a for x in ('system.posix_acl_access','system.posix_acl_default')): sys.exit(1)"],{input:JSON.stringify(paths),encoding:'utf8',timeout:30000,maxBuffer:65536,shell:false});
  if(r.error||r.status!==0||r.stdout||r.stderr)fail();
 }catch{fail();}
}
