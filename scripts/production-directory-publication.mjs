// One identity-bound, no-clobber publication transaction for releases and receipts.
import {lstatSync,realpathSync,readFileSync} from 'node:fs';
import {dirname,resolve,basename,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {systemPython} from './production-system-python.mjs';
const fail=()=>{throw Error('Directory publication refused');};
function chain(path){const out=[];for(;;){out.unshift(path);const p=dirname(path);if(p===path)return out;path=p;}}
function paths(custody){if(resolve(custody)!==custody||realpathSync(custody)!==custody)fail();return chain(custody);}
function identity(path){const s=lstatSync(path,{bigint:true});if(!s.isDirectory()||s.isSymbolicLink())fail();return {path,dev:String(s.dev),ino:String(s.ino),mode:String(s.mode),uid:String(s.uid),gid:String(s.gid)};}
function windows(input){const script=readFileSync(new URL('./windows-directory-publication.ps1',import.meta.url),'utf8');const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify(input),encoding:'utf8',timeout:30000,maxBuffer:65536,shell:false,windowsHide:true});if(r.error||r.status!==0||r.stderr)fail();return JSON.parse(r.stdout);}
export function bindDirectory(custody){try{const names=paths(custody);return process.platform==='win32'?windows({action:'bind',paths:names}):names.map(identity);}catch{fail();}}
export function bindPublicationSource(binding,stage,{parentOnly=false}={}){
 const capture=p=>process.platform==='win32'?windows({action:'bind',paths:[p]})[0]:identity(p);
 if(parentOnly)binding.source=capture(dirname(stage));else binding.object=capture(stage);
}
export function recheckDirectory(binding){try{if(process.platform==='win32'){windows({action:'check',binding});return;}for(const b of binding)if(JSON.stringify(identity(b.path))!==JSON.stringify(b))fail();}catch{fail();}}
const python=`import os,sys,json,ctypes,stat
x=json.loads(sys.argv[1]); held=[]
def ident(s): return [str(s.st_dev),str(s.st_ino),str(s.st_mode),str(s.st_uid),str(s.st_gid)]
def expected(b): return [b[k] for k in ('dev','ino','mode','uid','gid')]
def openbound(b):
 fd=os.open(b['path'],os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW); held.append(fd)
 assert ident(os.fstat(fd))==expected(b)
 return fd
try:
 for b in x['binding']: target=openbound(b)
 source=openbound(x['source'])
 before=os.stat(x['id'],dir_fd=source,follow_symlinks=False)
 assert ident(before)==expected(x['stage']) and stat.S_ISDIR(before.st_mode)
 assert stat.S_IMODE(before.st_mode)==0o500
 obj=os.open(x['id'],os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=source); held.append(obj)
 assert ident(os.fstat(obj))==ident(before)
 lib=ctypes.CDLL(None,use_errno=True)
 # Cross-parent directory rename changes '..' and requires owner write on Linux.
 # Restore the same inode even on rename failure; restoration uncertainty refuses.
 try:
  os.fchmod(obj,0o700)
  assert ident(os.stat(x['id'],dir_fd=source,follow_symlinks=False))==ident(os.fstat(obj))
  if lib.renameat2(source,os.fsencode(x['id']),target,os.fsencode(x['id']),1)!=0:
   error=ctypes.get_errno()
   raise OSError(error,os.strerror(error))
 finally:
  os.fchmod(obj,0o500)
  assert ident(os.fstat(obj))==ident(before)
 os.fsync(obj)
 os.fsync(source)
 os.fsync(target)
 after=os.stat(x['id'],dir_fd=target,follow_symlinks=False)
 assert ident(after)==ident(before)==ident(os.fstat(obj))
 assert ident(os.stat(os.path.join(x['binding'][-1]['path'],x['id']),follow_symlinks=False))==ident(before)
 for b in x['binding']+[x['source']]:
  assert ident(os.stat(b['path'],follow_symlinks=False))==expected(b)
finally:
 for fd in reversed(held): os.close(fd)
`;
export function publishDirectoryNoReplace(stage,custody,id,expectedBinding){
 try{
  if(basename(stage)!==id||!/^[a-f0-9]{64}$/.test(id)||join(custody,id)===stage)fail();
  recheckDirectory(expectedBinding);
  const source=expectedBinding.source,object=expectedBinding.object;
  if(!source||!object)fail();
  if(process.platform==='linux')systemPython('-c',python,JSON.stringify({binding:expectedBinding,source,stage:object,id}));
  else if(process.platform==='win32')windows({action:'publish',binding:expectedBinding,source,object,stage,id,custody});
  else fail();
  recheckDirectory(expectedBinding);
 }catch{fail();}
}
