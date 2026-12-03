// Host/user identity is obtained from OS account APIs, never argv/config/env.
import {spawnSync} from 'node:child_process';
import {mkdirSync,lstatSync,writeFileSync,readFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {bindOperationCustody,acquireCustodyLock,recoverCustodyLock} from './production-lock-custody.mjs';
import {systemAccountHome} from './production-system-python.mjs';
const key='nexus-application-images-v1';
const fail=()=>{throw Error('Global image lock custody refused');};
function accountHome(){
 const windows=process.platform==='win32';
 if(!windows){try{return systemAccountHome();}catch{fail();}}
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)"],{encoding:'utf8',timeout:30000});
 if(r.status!==0||!r.stdout.trim())fail();return resolve(r.stdout.trim());
}
export function globalImageRoot(){return join(accountHome(),process.platform==='win32'?'NexusImageLifecycle':'.nexus-image-lifecycle');}
export function globalImageBinding({testRoot,testNamespace,testExactProductionNamespace=false}={}){
 // Direct API seam only. No production caller supplies options.
 if(testExactProductionNamespace?(!testRoot||!!testNamespace):(!!testRoot!==!!testNamespace)||testNamespace&&!/^[a-f0-9]{32}$/.test(testNamespace))fail();
 const custody=testRoot?resolve(testRoot):globalImageRoot();
 for(let p=dirname(custody);;p=dirname(p)){
  const s=lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())fail();
  if(process.platform==='linux'&&(![0,process.getuid()].includes(s.uid)||(s.mode&0o022)))fail();
  if(dirname(p)===p)break;
 }
 if(process.platform==='win32'){
  // Create with a protected ACL at creation, not an inheritance window followed
  // by icacls. Existing roots are not repaired: the resident helper validates.
  const script="$ErrorActionPreference='Stop';$p=[Console]::In.ReadToEnd();if(-not [IO.Directory]::Exists($p)){$s=[Security.AccessControl.DirectorySecurity]::new();$s.SetAccessRuleProtection($true,$false);$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;$s.SetOwner($u);$s.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($u,'FullControl','ContainerInherit,ObjectInherit','None','Allow'));$d=[IO.DirectoryInfo]::new($p);$d.Create($s)};$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;$a=Get-Acl -LiteralPath $p;$owner=$a.GetOwner([Security.Principal.SecurityIdentifier]).Value;if($owner -ne $u.Value){throw 'owner'};$raw=[Security.AccessControl.RawSecurityDescriptor]::new($a.GetSecurityDescriptorBinaryForm(),0);if($null -eq $raw.DiscretionaryAcl){throw 'acl'};foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($u.Value,'S-1-5-18','S-1-5-32-544') -and ($r.FileSystemRights -band 0x1F01FF) -ne 0){throw 'acl'}}";
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:custody,encoding:'utf8',timeout:30000});if(r.status!==0)fail();
 }else{try{mkdirSync(custody,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}}
 const s=lstatSync(custody);if(!s.isDirectory()||s.isSymbolicLink()||process.platform==='linux'&&(s.uid!==process.getuid()||(s.mode&0o7777)!==0o700))fail();
 const config=join(custody,'identity');
 try{writeFileSync(config,'Nexus global image lifecycle v1\n',{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
 const c=lstatSync(config);if(!c.isFile()||c.isSymbolicLink()||c.nlink!==1||readFileSync(config,'utf8')!=='Nexus global image lifecycle v1\n')fail();
 // No candidate input is consumed by this helper. Project helper alone pins
 // candidate/config; both helpers stay resident for the entire operation.
 const candidate=join(custody,'tools/candidates/global');
 const binding=bindOperationCustody(config,candidate,{custodyRoot:custody,globalOnly:true});
 return {binding,config,key:testNamespace?key+'-'+testNamespace:key};
}
export function acquireGlobalImageLock(options){const b=globalImageBinding(options);return acquireCustodyLock(b.key,b.config,b.binding);}
export function recoverGlobalImageLock(options){const b=globalImageBinding(options);return recoverCustodyLock(b.key,b.config,b.binding);}
