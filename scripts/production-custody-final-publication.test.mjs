import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,readdirSync,renameSync,lstatSync,existsSync,chmodSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {bindDirectory,bindPublicationSource,publishDirectoryNoReplace} from './production-directory-publication.mjs';
import {removeFixture,privateCustody,receiptFixtureCustody} from './fixtures/operation-candidate.mjs';
import {installRelease} from './production-release.mjs';
import {installReceipt} from './production-build-receipt.mjs';
import {createHash} from 'node:crypto';
import {protectPublicationAncestors,syntheticPublicationChain,assertPublicationMutation} from './fixtures/protected-publication-root.mjs';
const parent=resolve('.local/custody-final-publication');
const id='a'.repeat(64);
function zero(){mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[]);}
test.before(zero);test.after(zero);
function fixture(){const base=mkdtempSync(join(parent,'owned-')),ancestor=join(base,'ancestor'),custody=join(ancestor,'custody'),wrapper=join(ancestor,'wrapper'),stage=join(wrapper,id);mkdirSync(custody,{recursive:true});mkdirSync(stage,{recursive:true});writeFileSync(join(stage,'evidence'),'exact original');if(process.platform==='linux'){chmodSync(join(stage,'evidence'),0o400);chmodSync(stage,0o500);}try{if(process.platform==='win32'){protectPublicationAncestors(base,custody);protectPublicationAncestors(base,stage);}return {base,ancestor,custody,wrapper,stage};}catch(error){removeFixture(base,{recursive:true,force:true});throw error;}}
function stat(path){const s=lstatSync(path,{bigint:true});return {path,dev:String(s.dev),ino:String(s.ino),mode:String(s.mode),uid:String(s.uid),gid:String(s.gid)};}
function chain(p){const out=[];for(;;){out.unshift(p);if(dirname(p)===p)return out;p=dirname(p);}}
const ps=readFileSync('scripts/windows-directory-publication.ps1','utf8');
function powershell(script,input){const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:JSON.stringify(input),encoding:'utf8',timeout:30000});return r;}
// Same synthetic audit boundary as the installer seam; native helper unchanged.
function windowsBinding(f){const script=ps;const bind=p=>{const r=powershell(script,{action:'bind',paths:p});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};return {script,binding:bind(syntheticPublicationChain(chain(f.custody))),source:bind([f.wrapper])[0],object:bind([f.stage])[0]};}
function request(f,b){return {action:'publish',binding:b.binding,source:b.source,object:b.object,stage:f.stage,id,custody:f.custody};}
async function heldPublish(f,b,mutate){
 const script=b.script.replace('[PublicationNative]::Move($object.handle,','[Console]::Out.WriteLine("BOUND");[Console]::Out.Flush();Start-Sleep -Milliseconds 5000\n   [PublicationNative]::Move($object.handle,');
 const p=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{stdio:['pipe','pipe','pipe']});
 let out='',err='',acted=false,callbackError;
 p.stdout.on('data',chunk=>{out+=chunk;if(!acted&&out.includes('BOUND')){acted=true;try{mutate();}catch(e){callbackError=e;}}});p.stderr.on('data',c=>err+=c);p.stdin.end(JSON.stringify(request(f,b)));
 const [code]=await once(p,'close');assert.ok(acted,err);if(callbackError)throw callbackError;return {code,err};
}
const sha1=b=>createHash('sha1').update(b).digest('hex');
const tree=sha1(Buffer.from('tree 0\0')),raw=Buffer.from('tree '+tree+'\n'),commit=sha1(Buffer.concat([Buffer.from('commit '+raw.length+'\0'),raw]));
const releaseBytes=Buffer.from(JSON.stringify({version:1,commit,tree,rawCommit:raw.toString('base64'),files:[]})+'\n');
const receipt={version:1,commit:'a'.repeat(40),releaseId:'b'.repeat(64),candidateId:'c'.repeat(64),candidateVersion:1,images:{api:'sha256:'+'d'.repeat(64),frontend:'sha256:'+'e'.repeat(64)}};
for(const kind of ['release','receipt'])for(const location of ['custody','ancestor'])for(const phase of ['rename','published'])test(`installer ${kind}: replacing ${location} at ${phase} refuses without cleanup traversing replacement`,()=>{
 const f=fixture();try{
  // Remove the helper-only stage before invoking the real installer.
  removeFixture(f.wrapper,{recursive:true,force:true});privateCustody(f.base);receiptFixtureCustody(f.custody);
  let saved,wrapper,snapshot,leaf,owner,originalIdentity,reached=false,attempted=false;
  const boundary=n=>{if(n!==phase)return;reached=true;wrapper=readdirSync(f.ancestor).find(n=>n.startsWith('.'+kind+'-stage-'));assert.ok(wrapper);const stageRoot=phase==='published'?f.custody:join(f.ancestor,wrapper);leaf=readdirSync(stageRoot).find(n=>n!=='OWNER.json');owner=readFileSync(join(f.ancestor,wrapper,'OWNER.json'));snapshot=Object.fromEntries(readdirSync(join(stageRoot,leaf)).map(n=>[n,readFileSync(join(stageRoot,leaf,n))]));const path=f[location];originalIdentity=stat(path);saved=path+'-original';attempted=true;renameSync(path,saved);assert.equal(stat(saved).ino,originalIdentity.ino);mkdirSync(path);writeFileSync(join(path,'replacement'),'untouched');};
  assert.throws(()=>kind==='release'?installRelease(f.custody,releaseBytes,{boundary}):installReceipt(f.custody,receipt,{boundary}));
  assertPublicationMutation({reached,saved,attempted});assert.deepEqual({...stat(saved),path:originalIdentity.path},originalIdentity);assert.notEqual(stat(f[location]).ino,originalIdentity.ino);assert.deepEqual(readdirSync(f[location]),['replacement']);assert.equal(readFileSync(join(f[location],'replacement'),'utf8'),'untouched');
  const original=location==='custody'?saved:join(saved,'custody');assert.deepEqual(readdirSync(original),phase==='published'?[leaf]:[]);
  const wrapperRoot=join(location==='ancestor'?saved:f.ancestor,wrapper),stageRoot=phase==='published'?original:wrapperRoot;
  assert.deepEqual(readFileSync(join(wrapperRoot,'OWNER.json')),owner);
  assert.deepEqual(readdirSync(join(stageRoot,leaf)),Object.keys(snapshot));
  for(const [n,bytes] of Object.entries(snapshot))assert.deepEqual(readFileSync(join(stageRoot,leaf,n)),bytes);
  renameSync(f[location],f[location]+'-replacement');renameSync(saved,f[location]);
  assert.deepEqual(stat(f[location]),originalIdentity);assert.equal(readFileSync(join(f[location]+'-replacement','replacement'),'utf8'),'untouched');
 }finally{removeFixture(f.base,{recursive:true,force:true});assert.equal(existsSync(f.base),false);}
});
test('control: an installer error before the requested boundary cannot pass causal acceptance',()=>{
 const f=fixture();try{
  removeFixture(f.wrapper,{recursive:true,force:true});receiptFixtureCustody(f.custody);
  const state={reached:false,saved:undefined,attempted:false},early=Error('control before rename');
  assert.throws(()=>installRelease(f.custody,releaseBytes,{boundary:n=>{if(n==='owner')throw early;if(n==='rename')state.reached=true;}}),e=>e===early);
  assert.throws(()=>assertPublicationMutation(state),{code:'ERR_ASSERTION',message:/boundary callback not reached/});
  assert.deepEqual(readdirSync(f.custody),[]);assert.deepEqual(readdirSync(f.ancestor),['custody']);
 }finally{removeFixture(f.base,{recursive:true,force:true});assert.equal(existsSync(f.base),false);}
});
for(const kind of ['release','receipt'])for(const location of ['custody','ancestor']){
 test(`Windows real handles/file IDs: ${kind} ${location} replacement before bind refuses; after bind is blocked or cannot redirect`,{skip:process.platform!=='win32'},async()=>{
  const f=fixture();try{
   // Protect only our disposable root, never the enclosing checkout.
   const acl=powershell("$ErrorActionPreference='Stop';$p=[Console]::In.ReadToEnd()|ConvertFrom-Json;$u=[Security.Principal.WindowsIdentity]::GetCurrent().Name; & icacls.exe $p /inheritance:r /grant:r ($u+':(OI)(CI)F') | Out-Null",f.base);assert.equal(acl.status,0,acl.stderr);
   const b=windowsBinding(f),path=f[location],saved=path+'-original';
   renameSync(path,saved);mkdirSync(path);writeFileSync(join(path,'replacement'),'untouched');
   assert.notEqual(powershell(b.script,request(f,b)).status,0);assert.deepEqual(readdirSync(path),['replacement']);
   // Restore exact original names without deleting replacement evidence.
   renameSync(path,path+'-replacement');renameSync(saved,path);
   let replaced=false,attempted=false;
   const r=await heldPublish(f,b,()=>{attempted=true;try{renameSync(path,saved);replaced=true;mkdirSync(path);writeFileSync(join(path,'redirect'),'must remain alone');}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;}});
   assert.equal(attempted,true,'held boundary replacement attempt missing');
   if(replaced){assert.notEqual(r.code,0,'changed original binding must never return success');assert.deepEqual(readdirSync(path),['redirect']);}
   else assert.equal(r.code,0,r.err);
   const original=replaced?(location==='custody'?saved:join(saved,'custody')):f.custody;
   assert.equal(readFileSync(join(original,id,'evidence'),'utf8'),'exact original');
   assert.equal(readFileSync(join(path+'-replacement','replacement'),'utf8'),'untouched');
   assert.deepEqual(readdirSync(replaced&&location==='ancestor'?join(saved,'wrapper'):f.wrapper),[]);
  }finally{removeFixture(f.base,{recursive:true,force:true});}
 });
}
for(const kind of ['release','receipt'])test(`Linux real dirfds: ${kind} before-open replacement refuses and no-clobber preserves final`,{skip:process.platform!=='linux'},()=>{
 const f=fixture();try{
  const binding=bindDirectory(f.custody);bindPublicationSource(binding,f.stage,{parentOnly:true});bindPublicationSource(binding,f.stage);
  renameSync(f.custody,f.custody+'-original');mkdirSync(f.custody);writeFileSync(join(f.custody,'replacement'),'untouched');
  assert.throws(()=>publishDirectoryNoReplace(f.stage,f.custody,id,binding));assert.deepEqual(readdirSync(f.custody),['replacement']);assert.ok(existsSync(f.stage));
  renameSync(f.custody,f.custody+'-replacement');renameSync(f.custody+'-original',f.custody);
  mkdirSync(join(f.custody,id));const original=stat(f.stage);assert.throws(()=>publishDirectoryNoReplace(f.stage,f.custody,id,binding));assert.deepEqual(readdirSync(join(f.custody,id)),[]);assert.deepEqual(stat(f.stage),original);assert.equal(lstatSync(f.stage).mode&0o7777,0o500);assert.equal(lstatSync(join(f.stage,'evidence')).mode&0o7777,0o400);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('Linux protected cross-parent publication retains exact inode, inventory, bytes and modes',{skip:process.platform!=='linux'},()=>{
 const f=fixture();try{
  const original=stat(f.stage),binding=bindDirectory(f.custody);bindPublicationSource(binding,f.stage,{parentOnly:true});bindPublicationSource(binding,f.stage);
  publishDirectoryNoReplace(f.stage,f.custody,id,binding);
  const final=join(f.custody,id);assert.deepEqual(stat(final),{...original,path:final});assert.equal(existsSync(f.stage),false);
  assert.deepEqual(readdirSync(final),['evidence']);assert.equal(readFileSync(join(final,'evidence'),'utf8'),'exact original');assert.equal(lstatSync(join(final,'evidence')).mode&0o7777,0o400);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('Linux extracted helper syncs restored moved object and both source and target parents before success',{skip:process.platform!=='linux'},()=>{
 const f=fixture();try{
  const helper=readFileSync('scripts/production-directory-publication.mjs','utf8').match(/const python=`([\s\S]*?)`;/)[1];
  const input={binding:chain(f.custody).map(stat),source:stat(f.wrapper),stage:stat(f.stage),id};
  const script=helper.replace('try:\n for b',`synced=[]
real_fsync=os.fsync
def checked_fsync(fd):
 assert stat.S_IMODE(os.fstat(obj).st_mode)==0o500
 synced.append(fd)
 real_fsync(fd)
os.fsync=checked_fsync
try:
 for b`)+`\nassert synced==[obj,source,target], synced\n`;
  assert.notEqual(script,helper);const r=spawnSync('/usr/bin/python3',['-I','-c',script,JSON.stringify(input)],{encoding:'utf8',timeout:10000});assert.equal(r.error,undefined);assert.equal(r.status,0,r.stderr);
  assert.equal(lstatSync(join(f.custody,id)).mode&0o7777,0o500);assert.equal(lstatSync(join(f.custody,id,'evidence')).mode&0o7777,0o400);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
for(const fault of ['rename','source fsync','final identity','restore'])test(`Linux fixed helper: forced ${fault} failure refuses without accepting writable evidence`,{skip:process.platform!=='linux'},()=>{
 const f=fixture();try{
  // Modify only the extracted test source: no production argv/env failure switch.
  const helper=readFileSync('scripts/production-directory-publication.mjs','utf8').match(/const python=`([\s\S]*?)`;/)[1];
  const input={binding:chain(f.custody).map(stat),source:stat(f.wrapper),stage:stat(f.stage),id},original=stat(f.stage);
  const script=fault==='rename'?helper.replace("target,os.fsencode(x['id']),1)","-1,os.fsencode(x['id']),1)").replace('os.fsync(obj)',"raise AssertionError('failed rename must not fsync')"):
   fault==='source fsync'?helper.replace('os.fsync(source)',"assert stat.S_IMODE(os.fstat(obj).st_mode)==0o500\n raise OSError('forced source fsync failure')"):
   fault==='final identity'?helper.replace('os.fsync(target)',"os.fsync(target)\n os.rename(x['id'],'retained',src_dir_fd=target,dst_dir_fd=target)\n os.mkdir(x['id'],dir_fd=target)"):
   helper.replace('os.fchmod(obj,0o500)',"raise OSError('forced restoration uncertainty')");
  assert.notEqual(script,helper);const r=spawnSync('/usr/bin/python3',['-I','-c',script,JSON.stringify(input)],{encoding:'utf8',timeout:10000});assert.equal(r.error,undefined);assert.equal(r.status,1,r.stderr);
  if(fault==='rename'){
   assert.match(r.stderr,/\[Errno 9\]/);assert.deepEqual(stat(f.stage),original);assert.deepEqual(readdirSync(f.custody),[]);
  }else if(fault==='source fsync'){
   assert.match(r.stderr,/OSError: forced source fsync failure/);assert.equal(existsSync(f.stage),false);
   const final=join(f.custody,id);assert.deepEqual(stat(final),{...original,path:final});assert.equal(lstatSync(final).mode&0o7777,0o500);assert.deepEqual(readdirSync(f.wrapper),[]);
  }else if(fault==='final identity'){
   assert.match(r.stderr,/AssertionError/);assert.deepEqual(stat(join(f.custody,'retained')),{...original,path:join(f.custody,'retained')});assert.deepEqual(readdirSync(join(f.custody,id)),[]);
  }else{
   assert.match(r.stderr,/OSError: forced restoration uncertainty/);
   const final=join(f.custody,id);assert.equal(lstatSync(final).mode&0o7777,0o700);
   // An interrupted transition is evidence, not something a retry may repair.
   const retry={...input,source:stat(f.custody),stage:stat(final)};
   const refused=spawnSync('/usr/bin/python3',['-I','-c',helper,JSON.stringify(retry)],{encoding:'utf8',timeout:10000});assert.equal(refused.error,undefined);assert.equal(refused.status,1,refused.stderr);assert.match(refused.stderr,/AssertionError/);assert.equal(lstatSync(final).mode&0o7777,0o700);
  }
  const member=fault==='rename'?join(f.stage,'evidence'):join(f.custody,fault==='final identity'?'retained':id,'evidence');assert.equal(lstatSync(member).mode&0o7777,0o400);assert.equal(readFileSync(member,'utf8'),'exact original');
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
for(const location of ['custody','ancestor'])test(`Linux real dirfds: ${location} after binding cannot redirect publication and cannot return false success`,{skip:process.platform!=='linux'},async()=>{
 const f=fixture();try{
  // Direct source seam coordinates the fixed helper; no production argv/env hook.
  const source=readFileSync('scripts/production-directory-publication.mjs','utf8').match(/const python=`([\s\S]*?)`;/)[1];
  const binding=chain(f.custody).map(stat),input={binding,source:stat(f.wrapper),stage:stat(f.stage),id};
  const script=source.replace('before=os.stat',"print('BOUND',flush=True)\n import time;time.sleep(1.2)\n before=os.stat");
  const p=spawn('/usr/bin/python3',['-I','-c',script,JSON.stringify(input)]);let acted=false,out='';
  p.stdout.on('data',c=>{out+=c;if(!acted&&out.includes('BOUND')){acted=true;renameSync(f[location],f[location]+'-original');mkdirSync(f[location]);writeFileSync(join(f[location],'replacement'),'untouched');}});
  const [code]=await once(p,'close');assert.ok(acted);assert.notEqual(code,0,'original binding recheck must refuse success');
  const original=location==='custody'?f.custody+'-original':join(f.ancestor+'-original','custody');
  assert.equal(readFileSync(join(original,id,'evidence'),'utf8'),'exact original');assert.equal(lstatSync(join(original,id)).mode&0o7777,0o500);assert.deepEqual(readdirSync(f[location]),['replacement']);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
