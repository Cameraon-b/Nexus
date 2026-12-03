import test from 'node:test';
import {mkdirPublicationDirectory as mkdirSync} from './fixtures/protected-publication-root.mjs';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,readdirSync,unlinkSync,linkSync,symlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {removeFixture,relaxFixture} from './fixtures/operation-candidate.mjs';
import {createHash} from 'node:crypto';
import {constructRelease,verifyReleaseBytes,installRelease,verifyRelease,releaseCommand,releaseLimits,validReleaseFilePath} from './production-release.mjs';
const local=resolve('.local/release-bridge-tests');mkdirSync(local,{recursive:true});
function zero(){assert.deepEqual(readdirSync(local),[],'foreign fixture evidence preserved');}
test.before(zero);test.after(zero);
function fixture(format='sha1'){
 const base=mkdtempSync(join(local,'case-')),source=join(base,'source');mkdirSync(source);
 const git=(...args)=>{const r=spawnSync('git',['-c','core.autocrlf=false',...args],{cwd:source,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','--object-format='+format);git('config','user.name','Synthetic');git('config','user.email','synthetic@example.invalid');
 writeFileSync(join(source,'hello.txt'),'committed\n');writeFileSync(join(source,'.gitignore'),'ignored\nreleases/\n.local/\n');git('add','.');git('commit','-m','synthetic');
 return {base,source,git,commit:git('rev-parse','HEAD'),cleanup:()=>removeFixture(base,{recursive:true,force:true})};
}
test('release deterministic committed-object identity, canonical verify, package and empty staging install',()=>{
 const f=fixture();try{
  writeFileSync(join(f.source,'ignored'),'never included');
  const a=constructRelease(f.source,f.commit),b=constructRelease(f.source,f.commit);assert.deepEqual(a,b);
  const v=verifyReleaseBytes(a);assert.equal(v.commit,f.commit);assert.equal(v.tree,f.git('rev-parse','HEAD^{tree}'));assert.equal(v.id,createHash('sha256').update(a).digest('hex'));assert.ok(!a.toString().includes(f.source));assert.equal(v.files.find(x=>x.path==='hello.txt').bytes.toString(),'committed\n');assert.equal(v.files.length,2);
  const custody=join(f.base,'releases');mkdirSync(custody);const id=installRelease(custody,a),root=join(custody,id);
  assert.equal(verifyRelease(root).id,id);assert.equal(installRelease(custody,a),id);
  const transport=join(f.base,'package.json');assert.equal(releaseCommand(['package','--release',root,'--output',transport]),id);
  assert.deepEqual(readFileSync(transport),a);
  const staging=join(f.base,'empty-staging');mkdirSync(staging);
  assert.equal(releaseCommand(['install','--package',transport,'--custody',staging]),id);
  assert.equal(verifyRelease(join(staging,id)).commit,f.commit);
  const empty=join(f.base,'malformed-staging');mkdirSync(empty);writeFileSync(transport,'{}\n');assert.throws(()=>releaseCommand(['install','--package',transport,'--custody',empty]));assert.deepEqual(readdirSync(empty),[]);
 }finally{f.cleanup();}
});
test('construct rejects source/custody containment before Git reads or installation',()=>{
 const f=fixture();try{
  for(const custody of [f.source,join(f.source,'.git'),join(f.source,'.git','custody'),join(f.source,'ignored'),join(f.source,'releases'),join(f.source,'.local'),f.base]){
   if(![f.source,join(f.source,'.git'),f.base].includes(custody))mkdirSync(custody);
   const before=readdirSync(custody);let gitReads=0;
   assert.throws(()=>releaseCommand(['construct','--source',f.source,'--commit',f.commit,'--custody',custody],{gitRunner:()=>{gitReads++;throw Error('Git must not run');}}));
   assert.equal(gitReads,0);assert.deepEqual(readdirSync(custody),before);
  }
  const alias=join(f.base,'alias');symlinkSync(f.source,alias,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>releaseCommand(['construct','--source',f.source,'--commit',f.commit,'--custody',alias]));
  const external=join(f.base,'external');mkdirSync(external);
  assert.throws(()=>releaseCommand(['construct','--source',alias,'--commit',f.commit,'--custody',external]));
  assert.deepEqual(readdirSync(external),[]);
 }finally{f.cleanup();}
});
test('construct refuses dirty/index/untracked/wrong commit and linked source ancestry',()=>{
 const f=fixture();try{
  assert.throws(()=>constructRelease(f.source,'0'.repeat(40)));
  writeFileSync(join(f.source,'hello.txt'),'dirty');assert.throws(()=>constructRelease(f.source,f.commit));f.git('add','.');assert.throws(()=>constructRelease(f.source,f.commit));f.git('reset','--hard','HEAD');
  writeFileSync(join(f.source,'untracked'),'private');assert.throws(()=>constructRelease(f.source,f.commit));unlinkSync(join(f.source,'untracked'));
  const alias=join(f.base,'alias');symlinkSync(f.source,alias,process.platform==='win32'?'junction':'dir');assert.throws(()=>constructRelease(alias,f.commit));
  const hard=join(f.base,'hard');linkSync(join(f.source,'hello.txt'),hard);assert.throws(()=>constructRelease(f.source,f.commit));
 }finally{f.cleanup();}
});
test('release v1 refuses SHA-256 repositories and preserves committed executable modes',()=>{
 const other=fixture('sha256');try{assert.throws(()=>constructRelease(other.source,'a'.repeat(40)));}finally{other.cleanup();}
 const f=fixture();try{f.git('update-index','--chmod=+x','hello.txt');f.git('commit','-m','executable');const v=verifyReleaseBytes(constructRelease(f.source,f.git('rev-parse','HEAD')));assert.equal(v.files.find(f=>f.path==='hello.txt').mode,'100755');}finally{f.cleanup();}
});
test('construct refuses index assume-unchanged/skip-worktree hiding dirty inputs',()=>{
 const f=fixture();try{
  for(const flag of ['assume-unchanged','skip-worktree']){
   f.git('update-index','--'+flag,'hello.txt');writeFileSync(join(f.source,'hello.txt'),'hidden dirty\n');
   assert.throws(()=>constructRelease(f.source,f.commit));
   f.git('update-index','--no-'+flag,'hello.txt');f.git('reset','--hard',f.commit);
  }
 }finally{f.cleanup();}
});
test('bounds and forbidden tracked private/generated paths refuse before packaging',()=>{
 for(const path of ['.git-credentials','.gitmodules','.gitconfig','.netrc','.npmrc','id_ed25519','private.config.json','a/'.repeat(33)+'x','.cache/input','.browsers/input','.test-keys/key.xml','artifacts/evidence','node-compile-cache/data','.npm-cache/data','keys/key.xml','.git/config','.local/private','node_modules/pkg','dist/index.html','postgres/base','credentials/token','secret.key','.env','config/production.env'])assert.throws(()=>validReleaseFilePath(path),path);
 const f=fixture();try{
  const p=JSON.parse(constructRelease(f.source,f.commit));
  assert.throws(()=>verifyReleaseBytes(Buffer.alloc(releaseLimits.package+1)));
  const many={...p,files:Array.from({length:releaseLimits.count+1},()=>p.files[0])};assert.throws(()=>verifyReleaseBytes(Buffer.from(JSON.stringify(many)+'\n')));
  const large=structuredClone(p);large.files[0].data=Buffer.alloc(releaseLimits.file+1).toString('base64');assert.throws(()=>verifyReleaseBytes(Buffer.from(JSON.stringify(large)+'\n')));
  // Valid new blob identity with old tree proves recursive tree reconstruction, not just blob checks.
  const altered=structuredClone(p),data=Buffer.from('new bytes');altered.files[0].data=data.toString('base64');altered.files[0].blob=createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${data.length}\0`),data])).digest('hex');assert.throws(()=>verifyReleaseBytes(Buffer.from(JSON.stringify(altered)+'\n')));
  for(const mode of ['120000','160000']){f.git('update-index','--add','--cacheinfo',mode,mode==='160000'?f.commit:p.files[0].blob,'unsupported');f.git('commit','-m','unsupported');assert.throws(()=>constructRelease(f.source,f.git('rev-parse','HEAD')));f.git('reset','--hard',f.commit);}
 }finally{f.cleanup();}
});
test('canonical package tampering, exact inventory, hardlinks and incomplete install refuse',()=>{
 const f=fixture();try{
  const bytes=constructRelease(f.source,f.commit),v=verifyReleaseBytes(bytes),p=JSON.parse(bytes);
  for(const mutate of [x=>x.files[0].data='AA==',x=>x.commit='0'.repeat(40),x=>x.tree='0'.repeat(40),x=>x.rawCommit='AA==',x=>x.files[0].mode='120000',x=>x.files[0].path='../escape',x=>{x.files.push({...x.files[0],path:'HELLO.TXT'});x.files.sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));},x=>x.extra=true]){
   const x=structuredClone(p);mutate(x);assert.throws(()=>verifyReleaseBytes(Buffer.from(JSON.stringify(x)+'\n')));
  }
  assert.throws(()=>verifyReleaseBytes(Buffer.concat([bytes,Buffer.from(' ')])));
  const custody=join(f.base,'releases');mkdirSync(custody);mkdirSync(join(custody,v.id));assert.throws(()=>installRelease(custody,bytes));
  removeFixture(join(custody,v.id),{recursive:true});installRelease(custody,bytes);const root=join(custody,v.id);relaxFixture(root);
  linkSync(join(root,'RELEASE.json'),join(f.base,'link'));assert.throws(()=>verifyRelease(root));unlinkSync(join(f.base,'link'));
  writeFileSync(join(root,'EXTRA'),'no');assert.throws(()=>verifyRelease(root));
 }finally{f.cleanup();}
});
