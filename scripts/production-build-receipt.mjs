// Public, content-addressed completed pair. Never contains host/config/secret paths.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {processIdentity,processIdentityAbsent} from './production-process-identity.mjs';
import {join,basename,dirname} from 'node:path';
import {lstatSync,readdirSync,mkdirSync,writeFileSync,existsSync,mkdtempSync,openSync,fsyncSync,closeSync,chmodSync,unlinkSync,rmdirSync} from 'node:fs';
import {canonicalReleasePath,readReleaseFile} from './production-release.mjs';
import {candidateCustody} from './production-candidate-custody.mjs';
import {bindDirectory,bindPublicationSource,recheckDirectory,publishDirectoryNoReplace} from './production-directory-publication.mjs';
import {receiptCustody,receiptFinalCustody} from './production-receipt-custody.mjs';
const fail=()=>{throw Error('Completed build receipt refused');};
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=(x,n)=>typeof x==='string'&&new RegExp(`^[a-f0-9]{${n}}$`).test(x);
const keys=(o,k)=>{if(!o||Array.isArray(o)||Object.keys(o).sort().join(',')!==k.split(',').sort().join(','))fail();};
export function receiptBytes(value){
 keys(value,'version,commit,releaseId,candidateId,candidateVersion,images');
 if(value.version!==1||value.candidateVersion!==1||!hex(value.commit,40)||!hex(value.releaseId,64)||!hex(value.candidateId,64))fail();
 keys(value.images,'api,frontend');
 for(const role of ['api','frontend'])if(!/^sha256:[a-f0-9]{64}$/.test(value.images[role]??''))fail();
 if(value.images.api===value.images.frontend)fail();
 return Buffer.from(JSON.stringify({version:1,commit:value.commit,releaseId:value.releaseId,candidateId:value.candidateId,candidateVersion:1,images:{api:value.images.api,frontend:value.images.frontend}})+'\n');
}
const inventory=['MANIFEST.sha256','RECEIPT.json','RECEIPT_ID'];
function members(bytes){const id=hash(bytes);return {id,files:{'RECEIPT.json':bytes,'RECEIPT_ID':Buffer.from(id+'\n'),'MANIFEST.sha256':Buffer.from(id+' *RECEIPT.json\n')}};}
export function verifyReceipt(root){
 canonicalReleasePath(root);receiptCustody(dirname(root));
 if(!hex(basename(root),64)||!lstatSync(root).isDirectory()||readdirSync(root).sort().join(',')!==inventory.join(','))fail();
 const bytes=readReleaseFile(join(root,'RECEIPT.json'),4096),value=JSON.parse(bytes);
 if(!receiptBytes(value).equals(bytes))fail();
 const {id,files}=members(bytes);if(id!==basename(root))fail();
 for(const name of inventory)if(!readReleaseFile(join(root,name),4096).equals(files[name]))fail();
 candidateCustody(root);receiptFinalCustody(root);return {...value,id};
}
function syncDirectory(path){if(process.platform==='linux'){const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}}
function privateStage(path){
 if(process.platform!=='win32')return;
 const user=spawnSync('whoami.exe',[],{encoding:'utf8',timeout:10000});if(user.status!==0)fail();
 const r=spawnSync('icacls.exe',[path,'/inheritance:r','/grant:r',user.stdout.trim()+':(OI)(CI)F'],{encoding:'utf8',timeout:30000});if(r.status!==0)fail();
}
function cleanupStage(wrapper,owned){
 // Never recurse through a replaced/malformed staging object. The exact list
 // and identities were recorded as objects were created by this installation.
 for(const [path,id] of owned){const s=lstatSync(path,{bigint:true});if(s.dev!==id.dev||s.ino!==id.ino||s.isSymbolicLink())fail();if(id.isDirectory()&&readdirSync(path).some(n=>!owned.has(join(path,n))))fail();}
 for(const [path,id] of [...owned].reverse()){
  if(process.platform==='win32'){
   const user=spawnSync('whoami.exe',[],{encoding:'utf8',timeout:10000});if(user.status!==0)fail();
   const r=spawnSync('icacls.exe',[path,'/grant:r',user.stdout.trim()+':F'],{encoding:'utf8',timeout:30000});if(r.status!==0)fail();
  }else chmodSync(path,id.isDirectory()?0o700:0o600);
 }
 for(const [path,id] of [...owned].reverse())id.isDirectory()?rmdirSync(path):unlinkSync(path);
}
export function installReceipt(custody,value,{boundary=()=>{}}={}){
 canonicalReleasePath(custody);receiptCustody(custody);const binding=bindDirectory(custody);
 const bytes=receiptBytes(value),{id,files}=members(bytes),root=join(custody,id);
 const exact=()=>{recheckDirectory(binding);const result=verifyReceipt(root);if(result.id!==id||!readReleaseFile(join(root,'RECEIPT.json'),4096).equals(bytes))fail();recheckDirectory(binding);return {id,path:root};};
 if(existsSync(root))return exact();
 if(readdirSync(custody).length>=256)fail();
 if(readdirSync(dirname(custody)).filter(n=>n.startsWith('.receipt-stage-'+basename(custody)+'-')).length>=32)fail();
 // Sibling of the closed receipt inventory, on the same filesystem. A crash
 // stage is inert evidence, not an incomplete final ID or a retry blocker.
 const wrapper=mkdtempSync(join(dirname(custody),'.receipt-stage-'+basename(custody)+'-'));
 const owned=new Map([[wrapper,lstatSync(wrapper,{bigint:true})]]),stage=join(wrapper,id);
 let primary,result;
 try{
  chmodSync(wrapper,0o700);privateStage(wrapper);bindPublicationSource(binding,stage,{parentOnly:true});
  const ownerPath=join(wrapper,'OWNER.json'),ownerFd=openSync(ownerPath,'wx',0o600);owned.set(ownerPath,lstatSync(ownerPath,{bigint:true}));
  try{writeFileSync(ownerFd,JSON.stringify({version:1,owner:processIdentity(),receipt:value})+'\n');fsyncSync(ownerFd);}finally{closeSync(ownerFd);}boundary('owner');
  mkdirSync(stage,{mode:0o700});owned.set(stage,lstatSync(stage,{bigint:true}));
  for(const [name,data] of Object.entries(files)){
   const path=join(stage,name),fd=openSync(path,'wx',0o600);owned.set(path,lstatSync(path,{bigint:true}));
   try{writeFileSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}boundary(name);
  }
  candidateCustody(stage,{install:true});bindPublicationSource(binding,stage);boundary('custody');
  if(verifyReceipt(stage).id!==id)fail();boundary('verify');syncDirectory(stage);syncDirectory(wrapper);boundary('rename');receiptCustody(custody);
  try{publishDirectoryNoReplace(stage,custody,id,binding);}catch(e){recheckDirectory(binding);if(!existsSync(root))throw e;exact();}
  if(!existsSync(stage)){for(const path of [...owned.keys()])if(path!==wrapper&&path!==ownerPath)owned.delete(path);}
  boundary('published');syncDirectory(custody);result=exact();
 }catch(e){primary=e;}
 try{recheckDirectory(binding);cleanupStage(wrapper,owned);}catch(cleanup){if(primary)throw new AggregateError([primary,cleanup],'Receipt installation and staging cleanup failed');throw cleanup;}
 if(primary)throw primary;recheckDirectory(binding);return result;
}
// Reviewed stale-stage retirement: no recursive remove, no repair of malformed
// state, and exact process-start identity absence is mandatory. The CLI also
// retains the canonical global image lock for this entire transaction.
export function retireReceiptStage(custody,wrapper,confirmation){
 canonicalReleasePath(custody);receiptCustody(custody);canonicalReleasePath(wrapper);
 if(dirname(wrapper)!==dirname(custody)||confirmation!==basename(wrapper)||!basename(wrapper).startsWith('.receipt-stage-'+basename(custody)+'-')||!/[a-zA-Z0-9]{6}$/.test(basename(wrapper)))fail();
 const ownerPath=join(wrapper,'OWNER.json');canonicalReleasePath(ownerPath);
 const ownerStat=lstatSync(ownerPath);if(!ownerStat.isFile()||ownerStat.nlink!==1||ownerStat.size>8192)fail();
 const bytes=readReleaseFile(ownerPath,8192),record=JSON.parse(bytes);keys(record,'version,owner,receipt');keys(record.owner,'pid,start');
 if(record.version!==1||!Buffer.from(JSON.stringify(record)+'\n').equals(bytes))fail();
 const {id,files}=members(receiptBytes(record.receipt)),stage=join(wrapper,id);
 const expected=existsSync(stage)?['OWNER.json',id].sort():['OWNER.json'];
 if(readdirSync(wrapper).sort().join(',')!==expected.join(','))fail();
 const owned=new Map([[wrapper,lstatSync(wrapper,{bigint:true})],[ownerPath,lstatSync(ownerPath,{bigint:true})]]);
 if(existsSync(stage)){
  canonicalReleasePath(stage);if(!lstatSync(stage).isDirectory())fail();owned.set(stage,lstatSync(stage,{bigint:true}));
  for(const name of readdirSync(stage)){
   if(!inventory.includes(name))fail();const path=join(stage,name);canonicalReleasePath(path);const s=lstatSync(path);
   if(!s.isFile()||s.nlink!==1||!readReleaseFile(path,4096).equals(files[name]))fail();owned.set(path,lstatSync(path,{bigint:true}));
  }
 }
 for(const [path,s] of owned){
  if(s.isSymbolicLink()||!s.isDirectory()&&(!s.isFile()||s.nlink!==1n))fail();
  if(process.platform==='linux'&&(s.uid!==BigInt(process.getuid())||![s.isDirectory()?0o700n:0o600n,s.isDirectory()?0o500n:0o400n].includes(s.mode&0o7777n)))fail();
 }
 if(process.platform==='win32'){
  const script="$ErrorActionPreference='Stop';$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;foreach($p in ([Console]::In.ReadToEnd()|ConvertFrom-Json)){$a=Get-Acl -LiteralPath $p;if($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $u.Value){throw 'owner'};$raw=[Security.AccessControl.RawSecurityDescriptor]::new($a.GetSecurityDescriptorBinaryForm(),0);if($null -eq $raw.DiscretionaryAcl){throw 'acl'};foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($u.Value,'S-1-5-18','S-1-5-32-544') -and ($r.FileSystemRights -band 0x1F01FF) -ne 0){throw 'acl'}}}";
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify([...owned.keys()]),encoding:'utf8',timeout:30000});if(r.status!==0)fail();
 }
 if(!processIdentityAbsent(record.owner))fail();
 // Recheck the owner record and identities immediately before exact cleanup.
 if(!readReleaseFile(ownerPath,8192).equals(bytes))fail();
 cleanupStage(wrapper,owned);return 'retired';
}
export function assertReceiptRoot(custody){
 canonicalReleasePath(custody);receiptCustody(custody);
 // A receipt root is not a generic output directory: no checkout or other
 // subtree can reside above or below it, including ignored source custody.
 for(let p=custody;;p=dirname(p)){if(existsSync(join(p,'.git')))fail();if(dirname(p)===p)break;}
 const entries=readdirSync(custody);if(entries.length>256)fail();
 for(const name of entries){
  const root=join(custody,name);canonicalReleasePath(root);
  if(!hex(name,64)||!lstatSync(root).isDirectory()||readdirSync(root).sort().join(',')!==inventory.join(','))fail();
  for(const file of inventory){const path=join(root,file);canonicalReleasePath(path);const s=lstatSync(path);if(!s.isFile()||s.nlink!==1||s.size>4096)fail();}
  verifyReceipt(root);
 }
}
export function bindReceiptCustody(custody){
 canonicalReleasePath(custody);receiptCustody(custody);const names=[];
 for(let p=custody;;p=dirname(p)){names.push(p);if(dirname(p)===p)break;}
 const identities=names.map(n=>lstatSync(n,{bigint:true}));
 return ()=>{canonicalReleasePath(custody);receiptCustody(custody);for(let i=0;i<names.length;i++){const s=lstatSync(names[i],{bigint:true});for(const k of ['dev','ino','mode'])if(s[k]!==identities[i][k])fail();}};
}
export function bindReceipt(root){
 const ancestry=bindReceiptCustody(dirname(root));
 const value=verifyReceipt(root),names=[root,...inventory.map(n=>join(root,n))];
 const identities=names.map(n=>lstatSync(n,{bigint:true}));
 const check=()=>{
  ancestry();
  for(let i=0;i<names.length;i++){
   const s=lstatSync(names[i],{bigint:true});
   for(const key of ['dev','ino','mode','nlink','size','mtimeNs','ctimeNs'])if(s[key]!==identities[i][key])fail();
  }
  if(verifyReceipt(root).id!==value.id)fail();
 };
 return {value,check};
}
export function provenanceLabels({commit,releaseId,candidateId},role){return {'org.opencontainers.image.revision':commit,'org.nexus.release.id':releaseId,'org.nexus.candidate.id':candidateId,'org.nexus.image.role':role};}
export function exactImageOverride(receipt){return JSON.stringify({services:{migrate:{image:receipt.images.api},api:{image:receipt.images.api},frontend:{image:receipt.images.frontend}}})+'\n';}
