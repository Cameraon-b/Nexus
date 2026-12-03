// Direct-test-only loader/fixture; never imported by production or selected by argv/env.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {mkdirSync,mkdtempSync,readFileSync,lstatSync,realpathSync} from 'node:fs';
import {resolve,relative,sep,join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
const local=resolve('C:/Nexus/.local');
const namespaces=new Set(['custody-final-publication','cycle3-receipt','cycle4-acceptance-release','release-bridge-tests']);
export function syntheticPublicationChain(names){
 const index=names.findIndex(p=>{const parts=relative(local,p).split(sep);return parts.length===2&&namespaces.has(parts[0])&&/^(owned-|case-)[a-zA-Z0-9]{6}$/.test(parts[1]);});
 assert.ok(index>=0,'publication must be inside a recognized disposable root');
 return names.slice(index);
}
if(process.platform==='win32')registerHooks({load(url,context,next){
 if(!url.endsWith('/scripts/production-directory-publication.mjs'))return next(url,context);
 const source=readFileSync(new URL(url),'utf8'),marker='const names=paths(custody);';
 assert.equal(source.split(marker).length,2,'publication seam drift');
 return {format:'module',shortCircuit:true,source:`import {syntheticPublicationChain} from ${JSON.stringify(import.meta.url)};\n`+source.replace(marker,'const names=syntheticPublicationChain(paths(custody));')};
}});
export function protectPublicationAncestors(base,leaf=base){
 if(process.platform!=='win32')return;
 const parts=relative(local,base).split(sep);
 assert.ok(parts.length===2&&namespaces.has(parts[0])&&/^(owned-|case-)[a-zA-Z0-9]{6}$/.test(parts[1]));
 assert.ok(leaf===base||relative(base,leaf).split(sep).every(p=>p&&p!== '..'));
 const paths=[];for(let p=leaf;;p=dirname(p)){assert.ok(lstatSync(p).isDirectory()&&!lstatSync(p).isSymbolicLink());assert.equal(realpathSync(p),p);paths.unshift(p);if(p===base)break;}
 const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;foreach($p in ([Console]::In.ReadToEnd()|ConvertFrom-Json)){$a=Get-Acl -LiteralPath $p;if($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $u.Value){throw 'fixture owner'};$a.SetAccessRuleProtection($true,$false);foreach($r in @($a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))){$a.RemoveAccessRuleSpecific($r)};$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($u,'FullControl','ContainerInherit,ObjectInherit','None','Allow'));[IO.Directory]::SetAccessControl($p,$a);$v=Get-Acl -LiteralPath $p;if(-not $v.AreAccessRulesProtected -or $v.GetOwner([Security.Principal.SecurityIdentifier]) -ne $u){throw 'fixture ACL'}}";
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify(paths),encoding:'utf8',timeout:30000});
 assert.equal(r.status,0,r.stderr);
}
export function protectedPublicationRoot(parent,prefix='owned-'){
 assert.equal(dirname(resolve(parent)),local);assert.ok(namespaces.has(relative(local,resolve(parent))));
 mkdirSync(parent,{recursive:true});const base=mkdtempSync(join(parent,prefix));protectPublicationAncestors(base);return base;
}
export function mkdirPublicationDirectory(path,options){
 mkdirSync(path,options);
 if(process.platform!=='win32')return;
 const parts=relative(local,resolve(path)).split(sep);
 if(parts.length>=2&&namespaces.has(parts[0])&&/^(owned-|case-)[a-zA-Z0-9]{6}$/.test(parts[1]))protectPublicationAncestors(join(local,parts[0],parts[1]),resolve(path));
}
export function assertPublicationMutation({reached,saved,attempted}){
 assert.equal(reached,true,'boundary callback not reached');
 assert.ok(saved,'saved original identity missing');
 assert.equal(attempted,true,'replacement attempt missing');
}
