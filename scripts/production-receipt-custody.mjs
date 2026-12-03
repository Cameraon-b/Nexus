import {lstatSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {noPosixAcl} from './production-system-python.mjs';
const fail=()=>{throw Error('Receipt custody refused');};
// Existing custody is audited, never silently repaired. The root and its staging
// parent are private current-account directories; system ancestors may be read
// and traversed but must not grant write authority to untrusted principals.
export function receiptFinalCustody(root){
 if(process.platform!=='win32')return;
 const paths=[root,...['MANIFEST.sha256','RECEIPT.json','RECEIPT_ID'].map(n=>join(root,n))];
 const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;foreach($p in ([Console]::In.ReadToEnd()|ConvertFrom-Json)){$a=Get-Acl -LiteralPath $p;if(-not $a.AreAccessRulesProtected -or $a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $u){throw 'private'};foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($u,'S-1-5-18','S-1-5-32-544') -and ($r.FileSystemRights -band 0x1F01FF) -ne 0){throw 'alias'}}}";
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify(paths),encoding:'utf8',timeout:30000,windowsHide:true});if(r.error||r.status!==0||r.stderr)fail();
}
export function receiptCustody(root){
 try{
  if(!isAbsolute(root)||resolve(root)!==root||realpathSync(root)!==root)fail();
  const paths=[];for(let p=root;;p=dirname(p)){
   const s=lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(p)!==p)fail();
   if(process.platform==='linux'){
    if(paths.length<2){if(s.uid!==process.getuid()||(s.mode&0o7777)!==0o700)fail();}
    else if(![0,process.getuid()].includes(s.uid)||(s.mode&0o7022))fail();
   }
   paths.push(p);if(dirname(p)===p)break;
  }
  if(process.platform==='linux'){noPosixAcl(paths);return;}
  if(process.platform!=='win32')fail();
  const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$paths=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd());$u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$trusted=@($u,'S-1-5-18','S-1-5-32-544');for($i=0;$i -lt $paths.Count;$i++){$a=Get-Acl -LiteralPath $paths[$i];$owner=$a.GetOwner([Security.Principal.SecurityIdentifier]).Value;if($i -lt 2){if($owner -ne $u -or -not $a.AreAccessRulesProtected){throw 'owner'}}elseif($i -lt ($paths.Count-1) -and $owner -notin $trusted){throw 'owner'};$raw=[Security.AccessControl.RawSecurityDescriptor]::new($a.GetSecurityDescriptorBinaryForm(),0);if($null -eq $raw.DiscretionaryAcl){throw 'acl'};foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin $trusted){if($i -lt 2 -and ($r.FileSystemRights -band 0x1F01FF) -ne 0){throw 'private'};if($i -ge 2 -and $i -lt ($paths.Count-1) -and ($r.FileSystemRights -band 0x500D0156) -ne 0){throw 'write'}}}}";
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify(paths),encoding:'utf8',timeout:30000,windowsHide:true});if(r.error||r.status!==0||r.stderr)fail();
 }catch{fail();}
}
