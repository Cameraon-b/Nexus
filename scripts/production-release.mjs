// Application release v1: exact SHA-1 Git snapshot, independent of operational custody.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {lstatSync,realpathSync,openSync,fstatSync,readSync,closeSync,mkdirSync,readdirSync,writeFileSync,existsSync,mkdtempSync,fsyncSync,chmodSync,unlinkSync,rmdirSync} from 'node:fs';
import {resolve,dirname,basename,join,isAbsolute,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {candidateCustody} from './production-candidate-custody.mjs';
import {processIdentity,processIdentityAbsent} from './production-process-identity.mjs';
import {bindDirectory,bindPublicationSource,recheckDirectory,publishDirectoryNoReplace} from './production-directory-publication.mjs';
export const releaseLimits=Object.freeze({file:16*1024*1024,total:128*1024*1024,count:12000,directories:12000,depth:32,package:192*1024*1024});
const refuse=()=>{throw Error('Application release refused; inspect public release identity and custody.');};
const sha=(algorithm,bytes)=>createHash(algorithm).update(bytes).digest('hex');
const objectHash=(type,bytes)=>sha('sha1',Buffer.concat([Buffer.from(`${type} ${bytes.length}\0`),bytes]));
const fullSha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
export function canonicalReleasePath(path){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)refuse();
 for(let p=path;;p=dirname(p)){const s=lstatSync(p);if(s.isSymbolicLink()||realpathSync(p)!==p||p!==path&&!s.isDirectory())refuse();if(dirname(p)===p)break;}
 return path;
}
export function assertDisjointCustody(paths){
 for(const path of paths)canonicalReleasePath(path);
 for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){
  const within=(a,b)=>{const r=relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r);};
  if(within(paths[i],paths[j])||within(paths[j],paths[i]))refuse();
 }
}
export function readReleaseFile(path,cap=releaseLimits.package){
 canonicalReleasePath(path);const named=lstatSync(path,{bigint:true});
 if(!named.isFile()||named.nlink!==1n||named.size>BigInt(cap))refuse();
 const fd=openSync(path,'r'),fields=['dev','ino','nlink','mode','size','mtimeNs','ctimeNs'];
 try{
  const before=fstatSync(fd,{bigint:true});if(fields.some(k=>named[k]!==before[k]))refuse();
  const bytes=Buffer.alloc(Number(before.size)+1);let n=0,count;
  while(n<bytes.length&&(count=readSync(fd,bytes,n,bytes.length-n,null)))n+=count;
  for(const after of [fstatSync(fd,{bigint:true}),lstatSync(path,{bigint:true})])if(fields.some(k=>before[k]!==after[k]))refuse();
  if(n!==Number(before.size))refuse();return bytes.subarray(0,n);
 }finally{closeSync(fd);}
}
function keys(o,names){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).sort().join(',')!==names.split(',').sort().join(','))refuse();}
function decode(b64,cap){if(typeof b64!=='string'||b64.length>Math.ceil(cap/3)*4)refuse();const b=Buffer.from(b64,'base64');if(b.length>cap||b.toString('base64')!==b64)refuse();return b;}
export function validReleaseFilePath(path){
 if(typeof path!=='string'||path.length>1024||!path.length||path.split('/').length>releaseLimits.depth)refuse();
 for(const p of path.split('/')){
  if(!/^[\x20-\x7e]+$/.test(p)||p==='.'||p==='..'||/[\\:*?"<>|]/.test(p)||/[. ]$/.test(p)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))refuse();
  // Tracked private/generated inputs are refused, never silently omitted from a claimed Git tree.
  if(/^(\.git|\.gitmodules|\.gitconfig|\.git-credentials|\.netrc|\.npmrc|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|private\.config\.json|\.local|\.tools|node_modules|dist|bin|obj|postgres|postgresql|pgdata|keys|secrets|credentials|\.ssh|\.aws|coverage|test-results|playwright-report|__pycache__|\.cache|\.browsers|\.test-keys|artifacts|\.npm-cache|node-compile-cache)$/i.test(p)||/^\.env(?:$|\.)/i.test(p)&&p!=='.env.example'||/\.(pem|key|pfx|p12|env)$/i.test(p))refuse();
 }
}
function treeHash(node){
 const entries=[...node.entries()].map(([name,value])=>({name,value,sort:Buffer.from(name+(value instanceof Map?'/':''))})).sort((a,b)=>Buffer.compare(a.sort,b.sort));
 const bytes=Buffer.concat(entries.map(({name,value})=>Buffer.concat([Buffer.from(`${value instanceof Map?'40000':value.mode} ${name}\0`),Buffer.from(value instanceof Map?treeHash(value):value.blob,'hex')])));
 return objectHash('tree',bytes);
}
export function verifyReleaseBytes(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length>releaseLimits.package)refuse();
 const p=JSON.parse(bytes);keys(p,'version,commit,tree,rawCommit,files');
 if(p.version!==1||!fullSha(p.commit)||!fullSha(p.tree)||!Array.isArray(p.files)||p.files.length>releaseLimits.count)refuse();
 const raw=decode(p.rawCommit,1024*1024);
 if(objectHash('commit',raw)!==p.commit||!raw.subarray(0,46).equals(Buffer.from('tree '+p.tree+'\n')))refuse();
 const root=new Map(),aliases=new Map(),files=[];let total=0,directories=0,previous='';
 for(const f of p.files){
  keys(f,'path,mode,blob,data');validReleaseFilePath(f.path);
  if(previous&&Buffer.compare(Buffer.from(previous),Buffer.from(f.path))>=0||!['100644','100755'].includes(f.mode)||!fullSha(f.blob))refuse();previous=f.path;
  const data=decode(f.data,releaseLimits.file);total+=data.length;if(total>releaseLimits.total||objectHash('blob',data)!==f.blob)refuse();
  const parts=f.path.split('/');let node=root,prefix='';
  for(let i=0;i<parts.length;i++){
   const part=parts[i];prefix+=(i?'/':'')+part;const lower=prefix.toLowerCase();
   if(aliases.has(lower)&&aliases.get(lower)!==prefix)refuse();aliases.set(lower,prefix);
   if(i===parts.length-1){if(node.has(part))refuse();node.set(part,f);}
   else{if(!node.has(part)){if(++directories>releaseLimits.directories)refuse();node.set(part,new Map());}node=node.get(part);if(!(node instanceof Map))refuse();}
  }
  files.push({path:f.path,mode:f.mode,blob:f.blob,bytes:data});
 }
 if(treeHash(root)!==p.tree)refuse();
 const canonical=Buffer.from(JSON.stringify({version:1,commit:p.commit,tree:p.tree,rawCommit:p.rawCommit,files:p.files.map(f=>({path:f.path,mode:f.mode,blob:f.blob,data:f.data}))})+'\n');
 if(!bytes.equals(canonical))refuse();
 return {id:sha('sha256',bytes),commit:p.commit,tree:p.tree,files};
}
export function constructRelease(source,expected,gitRunner=spawnSync){
 canonicalReleasePath(source);if(!lstatSync(source).isDirectory()||!fullSha(expected))refuse();
 canonicalReleasePath(join(source,'.git'));if(!lstatSync(join(source,'.git')).isDirectory())refuse();
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.toUpperCase().startsWith('GIT_')));
 const git=(args,input)=>{const r=gitRunner('git',['--no-replace-objects','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-C',source,...args],{input,env,shell:false,maxBuffer:releaseLimits.package,timeout:120000});if(r.error||r.status!==0)refuse();return r.stdout;};
 if(git(['rev-parse','--show-toplevel']).toString().trim().replaceAll('\\','/')!==source.replaceAll('\\','/')||git(['rev-parse','--show-object-format']).toString().trim()!=='sha1'||git(['rev-parse','HEAD']).toString().trim()!==expected||git(['status','--porcelain=v1','--untracked-files=all']).length)refuse();
 if(git(['ls-files','-v','-z']).toString('utf8').split('\0').filter(Boolean).some(line=>line[0]!=='H'))refuse();
 const raw=git(['cat-file','commit',expected]);const tree=raw.toString('ascii',5,45);
 const listing=git(['ls-tree','-r','-z','--full-tree',expected]);
 const lines=listing.toString('utf8').split('\0').filter(Boolean);if(lines.length>releaseLimits.count)refuse();
 const entries=lines.map(line=>{
  const match=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);if(!match)refuse();const [,mode,blob,path]=match;validReleaseFilePath(path);
  canonicalReleasePath(join(source,...path.split('/')));const s=lstatSync(join(source,...path.split('/')));if(!s.isFile()||s.nlink!==1||s.size>releaseLimits.file)refuse();return {path,mode,blob};
 });
 if(entries.length>releaseLimits.count)refuse();
 // Batch reads preserve binary bytes and avoid worktree reads and per-file processes.
 const batch=git(['cat-file','--batch'],entries.map(e=>e.blob+'\n').join(''));let cursor=0,total=0;
 const files=entries.map(e=>{
  const end=batch.indexOf(10,cursor);if(end<0)refuse();const header=batch.toString('ascii',cursor,end),match=/^([a-f0-9]{40}) blob ([0-9]+)$/.exec(header);if(!match||match[1]!==e.blob)refuse();
  const size=Number(match[2]);total+=size;if(size>releaseLimits.file||total>releaseLimits.total)refuse();cursor=end+1;const data=batch.subarray(cursor,cursor+size);cursor+=size;if(batch[cursor++]!==10)refuse();return {...e,data:data.toString('base64')};
 }).sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));
 if(cursor!==batch.length)refuse();
 const bytes=Buffer.from(JSON.stringify({version:1,commit:expected,tree,rawCommit:raw.toString('base64'),files})+'\n');verifyReleaseBytes(bytes);
 // Refuse concurrent ordinary checkout/index changes too; identity still comes solely from objects.
 if(git(['rev-parse','HEAD']).toString().trim()!==expected||git(['status','--porcelain=v1','--untracked-files=all']).length)refuse();
 return bytes;
}
const members=['MANIFEST.sha256','RELEASE.json','RELEASE_ID'];
function installedBytes(bytes,{id}=verifyReleaseBytes(bytes)){return {id,files:{'RELEASE.json':bytes,'RELEASE_ID':Buffer.from(id+'\n'),'MANIFEST.sha256':Buffer.from(id+' *RELEASE.json\n')}};}
export function verifyRelease(root){
 canonicalReleasePath(root);if(!/^[a-f0-9]{64}$/.test(basename(root))||!lstatSync(root).isDirectory()||readdirSync(root).sort().join(',')!==members.join(','))refuse();
 const bytes=readReleaseFile(join(root,'RELEASE.json')),v=verifyReleaseBytes(bytes),expected=installedBytes(bytes,v);
 if(v.id!==basename(root))refuse();for(const name of ['MANIFEST.sha256','RELEASE_ID'])if(!readReleaseFile(join(root,name),expected.files[name].length).equals(expected.files[name]))refuse();
 candidateCustody(root);return v;
}
function syncReleaseDirectory(path){if(process.platform==='linux'){const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}}
function releaseStageAcl(path,privateRoot=false){
 if(process.platform!=='win32')return;
 const user=spawnSync('whoami.exe',[],{encoding:'utf8',timeout:10000});if(user.status!==0)refuse();
 const args=privateRoot?[path,'/inheritance:r','/grant:r',user.stdout.trim()+':(OI)(CI)F']:[path,'/grant:r',user.stdout.trim()+':F'];
 if(spawnSync('icacls.exe',args,{encoding:'utf8',timeout:30000}).status!==0)refuse();
}
function cleanupReleaseStage(owned){
 // Validate the entire exact owned set before changing permissions or removing
 // anything. Never recurse through replacement or populated evidence.
 for(const [path,id] of owned){const s=lstatSync(path,{bigint:true});if(s.dev!==id.dev||s.ino!==id.ino||s.isSymbolicLink())refuse();if(id.isDirectory()&&readdirSync(path).some(n=>!owned.has(join(path,n))))refuse();}
 for(const [path,id] of [...owned].reverse())if(process.platform==='win32')releaseStageAcl(path);else chmodSync(path,id.isDirectory()?0o700:0o600);
 for(const [path,id] of [...owned].reverse())id.isDirectory()?rmdirSync(path):unlinkSync(path);
}
export function installRelease(custody,bytes,{boundary=()=>{}}={}){
 canonicalReleasePath(custody);if(!lstatSync(custody).isDirectory())refuse();const binding=bindDirectory(custody);const {id,files}=installedBytes(bytes),root=join(custody,id);
 const exact=()=>{recheckDirectory(binding);verifyRelease(root);for(const [name,b] of Object.entries(files))if(!readReleaseFile(join(root,name)).equals(b))refuse();recheckDirectory(binding);return id;};
 if(existsSync(root))return exact();
 const prefix='.release-stage-'+basename(custody)+'-';
 if(readdirSync(dirname(custody)).filter(n=>n.startsWith(prefix)).length>=32)refuse();
 // Private same-filesystem sibling, never a member of the closed final root.
 const wrapper=mkdtempSync(join(dirname(custody),prefix)),stage=join(wrapper,id),ownerPath=join(wrapper,'OWNER.json');
 const owned=new Map([[wrapper,lstatSync(wrapper,{bigint:true})]]);let primary,result;
 try{
  if(lstatSync(wrapper).dev!==lstatSync(custody).dev)refuse();
  chmodSync(wrapper,0o700);releaseStageAcl(wrapper,true);bindPublicationSource(binding,stage,{parentOnly:true});
  const ownerFd=openSync(ownerPath,'wx',0o600);owned.set(ownerPath,lstatSync(ownerPath,{bigint:true}));
  try{writeFileSync(ownerFd,JSON.stringify({version:1,owner:processIdentity(),releaseId:id})+'\n');fsyncSync(ownerFd);}finally{closeSync(ownerFd);}boundary('owner');
  mkdirSync(stage,{mode:0o700});owned.set(stage,lstatSync(stage,{bigint:true}));
  for(const [name,b] of Object.entries(files)){
   const path=join(stage,name),fd=openSync(path,'wx',0o600);owned.set(path,lstatSync(path,{bigint:true}));
   try{writeFileSync(fd,b);fsyncSync(fd);}finally{closeSync(fd);}boundary(name);
  }
  candidateCustody(stage,{install:true});bindPublicationSource(binding,stage);boundary('custody');
  if(verifyRelease(stage).id!==id)refuse();boundary('verify');syncReleaseDirectory(stage);syncReleaseDirectory(wrapper);boundary('rename');
  canonicalReleasePath(custody);
  try{publishDirectoryNoReplace(stage,custody,id,binding);}catch(e){recheckDirectory(binding);if(!existsSync(root))throw e;exact();}
  // Forget moved identities before any post-publication failure can occur.
  if(!existsSync(stage))for(const path of [...owned.keys()])if(path!==wrapper&&path!==ownerPath)owned.delete(path);
  boundary('published');syncReleaseDirectory(custody);result=exact();
 }catch(e){primary=e;}
 try{recheckDirectory(binding);cleanupReleaseStage(owned);}catch(cleanup){if(primary)throw new AggregateError([primary,cleanup],'Release installation and staging cleanup failed');throw cleanup;}
 if(primary)throw primary;recheckDirectory(binding);return result;
}
// Explicit bounded retirement, never automatic scavenging. Exact leaf consent,
// canonical owner metadata, positive PID/start absence and closed partial bytes
// are required. Live, malformed, foreign or replaced evidence is retained.
export function retireReleaseStage(custody,wrapper,confirmation){
 canonicalReleasePath(custody);canonicalReleasePath(wrapper);
 const prefix='.release-stage-'+basename(custody)+'-';
 if(!lstatSync(custody).isDirectory()||dirname(wrapper)!==dirname(custody)||confirmation!==basename(wrapper)||!basename(wrapper).startsWith(prefix)||!/^[a-zA-Z0-9]{6}$/.test(basename(wrapper).slice(prefix.length)))refuse();
 const ownerPath=join(wrapper,'OWNER.json'),bytes=readReleaseFile(ownerPath,8192),record=JSON.parse(bytes);keys(record,'version,owner,releaseId');keys(record.owner,'pid,start');
 if(record.version!==1||!/^[a-f0-9]{64}$/.test(record.releaseId)||!Buffer.from(JSON.stringify(record)+'\n').equals(bytes))refuse();
 const stage=join(wrapper,record.releaseId),expected=existsSync(stage)?['OWNER.json',record.releaseId].sort():['OWNER.json'];
 if(readdirSync(wrapper).sort().join(',')!==expected.join(','))refuse();
 const owned=new Map([[wrapper,lstatSync(wrapper,{bigint:true})],[ownerPath,lstatSync(ownerPath,{bigint:true})]]);
 if(existsSync(stage)){
  canonicalReleasePath(stage);if(!lstatSync(stage).isDirectory())refuse();owned.set(stage,lstatSync(stage,{bigint:true}));
  const names=readdirSync(stage);if(names.some(n=>!members.includes(n)))refuse();
  // A torn member is uncertain evidence, not safe retirement. Missing members
  // at a completed write boundary are permitted, just as for receipt stages.
  let expectedFiles;
  if(names.includes('RELEASE.json')){const b=readReleaseFile(join(stage,'RELEASE.json'));const v=verifyReleaseBytes(b);if(v.id!==record.releaseId)refuse();expectedFiles=installedBytes(b,v).files;}
  else if(names.length)refuse();
  for(const name of names){const path=join(stage,name);if(!readReleaseFile(path).equals(expectedFiles[name]))refuse();owned.set(path,lstatSync(path,{bigint:true}));}
 }
 for(const [path,s] of owned){
  if(s.isSymbolicLink()||!s.isDirectory()&&(!s.isFile()||s.nlink!==1n))refuse();
  if(process.platform==='linux'&&(s.uid!==BigInt(process.getuid())||![s.isDirectory()?0o700n:0o600n,s.isDirectory()?0o500n:0o400n].includes(s.mode&0o7777n)))refuse();
 }
 if(process.platform==='win32'){
  const script="$ErrorActionPreference='Stop';$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;foreach($p in ([Console]::In.ReadToEnd()|ConvertFrom-Json)){$a=Get-Acl -LiteralPath $p;if($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $u.Value){throw 'owner'};$raw=[Security.AccessControl.RawSecurityDescriptor]::new($a.GetSecurityDescriptorBinaryForm(),0);if($null -eq $raw.DiscretionaryAcl){throw 'acl'};foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($u.Value,'S-1-5-18','S-1-5-32-544') -and ($r.FileSystemRights -band 0x1F01FF) -ne 0){throw 'acl'}}}";
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify([...owned.keys()]),encoding:'utf8',timeout:30000});if(r.status!==0)refuse();
 }
 if(!processIdentityAbsent(record.owner)||!readReleaseFile(ownerPath,8192).equals(bytes))refuse();
 cleanupReleaseStage(owned);return 'retired';
}
export function releaseCommand(args,{gitRunner=spawnSync}={}){
 if(args[0]==='retire-stage'){
  if(args.length!==7||args[1]!=='--custody'||args[3]!=='--stage'||args[5]!=='--confirm')refuse();
  return retireReleaseStage(args[2],args[4],args[6]);
 }
 const action=args[0],schemas={construct:['--source','--commit','--custody'],verify:['--release'],package:['--release','--output'],install:['--package','--custody']},keys=schemas[action];
 if(!keys||args.length!==1+keys.length*2)refuse();const o={};
 for(let i=1;i<args.length;i+=2){if(!keys.includes(args[i])||Object.hasOwn(o,args[i]))refuse();o[args[i]]=args[i+1];if(args[i]!=='--commit'&&!isAbsolute(args[i+1]))refuse();}
 if(action==='construct'){
  assertDisjointCustody([o['--source'],o['--custody']]);
  return installRelease(o['--custody'],constructRelease(o['--source'],o['--commit'],gitRunner));
 }
 if(action==='verify')return verifyRelease(o['--release']).id;
 if(action==='install')return installRelease(o['--custody'],readReleaseFile(o['--package']));
 const v=verifyRelease(o['--release']),bytes=readReleaseFile(join(o['--release'],'RELEASE.json'));if(verifyReleaseBytes(bytes).id!==v.id)refuse();
 canonicalReleasePath(dirname(o['--output']));if(existsSync(o['--output'])){if(!readReleaseFile(o['--output']).equals(bytes))refuse();}else writeFileSync(o['--output'],bytes,{flag:'wx',mode:0o600});return v.id;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(releaseCommand(process.argv.slice(2)));}catch{console.error('Application release refused; inspect public release identity and custody.');process.exitCode=1;}
}
