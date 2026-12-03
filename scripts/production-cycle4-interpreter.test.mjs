import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,readdirSync,chmodSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {globalImageRoot} from './production-global-image-lock.mjs';
import {installReceipt} from './production-build-receipt.mjs';
import {removeFixture} from './fixtures/operation-candidate.mjs';
const url=new URL('./production-system-python.mjs',import.meta.url);
test('fixed interpreter validation rejects missing, wrong, symlinked and untrusted metadata through direct seam',async()=>{
 assert.ok(existsSync(url),'fixed system interpreter validator missing');
 const {validateSystemPython}=await import(url);
 const good={isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o100755};
 const stat=p=>p==='/usr/bin/python3'?good:{...good,isDirectory:()=>true},realpath=p=>p;
 assert.equal(validateSystemPython({stat,realpath}),'/usr/bin/python3');
 for(const overrides of [{stat:()=>{throw Error('private path');}},{realpath:()=>'/tmp/alias'},{stat:()=>({...good,isFile:()=>false})},{stat:()=>({...good,isSymbolicLink:()=>true})},{stat:()=>({...good,uid:1000})},{stat:()=>({...good,mode:0o100777})},{stat:()=>({...good,mode:0o100644})}])assert.throws(()=>validateSystemPython({stat,realpath,...overrides}),{message:'System interpreter refused'});
});
test('fixed root-owned symlink accepts only a directly resolved trusted canonical target',async()=>{
 const {validateSystemPython}=await import(url),fixed='/usr/bin/python3',target='/opt/python/bin/python3.14';
 const file={isFile:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o100755};
 const directory={isDirectory:()=>true,isSymbolicLink:()=>false,uid:0,mode:0o40755};
 const link={isFile:()=>false,isSymbolicLink:()=>true,uid:0,mode:0o120777};
 const metadata=new Map([[fixed,link],[target,file],...['/','/usr','/usr/bin','/opt','/opt/python','/opt/python/bin'].map(p=>[p,directory])]);
 const deps={stat:p=>{if(!metadata.has(p))throw Error('missing');return metadata.get(p);},realpath:p=>p===fixed?target:p,readlink:()=>target};
 assert.equal(validateSystemPython(deps),fixed);
 // The distro's usual relative link is safe when its resolved target is canonical.
 const local='/usr/bin/python3.14';metadata.set(local,file);
 assert.equal(validateSystemPython({...deps,realpath:p=>p===fixed?local:p,readlink:()=> 'python3.14'}),fixed);
 const rejects=overrides=>assert.throws(()=>validateSystemPython({...deps,...overrides}),{message:'System interpreter refused'});
 // These raw spellings normalize to the trusted target but must not be traversed.
 for(const raw of ['/tmp/a/../../usr/bin/python3.14','./python3.14','subdirectory/../python3.14','/usr/bin/../bin/python3.14','/usr//bin/python3.14','../bin/python3.14','python3.14/','', '.', '..']){
  rejects({realpath:p=>p===fixed?local:p,readlink:()=>raw});
 }
 for(const patch of [{uid:1000},{isSymbolicLink:()=>false}])rejects({stat:p=>p===fixed?{...link,...patch}:deps.stat(p)});
 for(const patch of [{uid:1000},{mode:0o100775},{mode:0o100757},{mode:0o100754},{mode:0o104755},{mode:0o102755},{mode:0o101755},{isFile:()=>false},{isSymbolicLink:()=>true}])rejects({stat:p=>p===target?{...file,...patch}:deps.stat(p)});
 for(const p of ['/','/usr','/usr/bin','/opt','/opt/python','/opt/python/bin']){
  for(const patch of [{uid:1000},{mode:0o40775},{isSymbolicLink:()=>true},{isDirectory:()=>false}])rejects({stat:q=>q===p?{...directory,...patch}:deps.stat(q)});
  rejects({realpath:q=>q===p?'/elsewhere':deps.realpath(q)});
 }
 for(const bad of ['relative/python','/opt/python/bin/../bin/python3.14','/opt//python/bin/python3.14'])rejects({realpath:p=>p===fixed?bad:p});
 rejects({realpath:p=>p===target?'/different':deps.realpath(p)});
 rejects({stat:p=>{if(p===target)throw Error('dangling');return deps.stat(p);}});
 rejects({readlink:()=>'/opt/python/bin/intermediate-link'});
 rejects({readlink:()=>{throw Error('missing link');}});
});
test('account-home invalid/untrusted helper result fails closed through direct unit seam',async()=>{
 const {systemAccountHome}=await import(url),home=resolve('.local/synthetic-account');
 const deps={run:()=>home+'\n',stat:()=>({isDirectory:()=>true}),realpath:p=>p};
 assert.equal(systemAccountHome(deps),home);
 for(const override of [{run:()=>''},{run:()=> 'relative\n'},{run:()=>home+'\nextra\n'},{run:()=>{throw Error('private path');}},{realpath:()=>resolve('.local/alias')},{stat:()=>({isDirectory:()=>false})}])assert.throws(()=>systemAccountHome({...deps,...override}),{message:'System interpreter refused'});
});
test('Linux real fixed interpreter resolves account home and receipt rename ignores malicious PATH/HOME/XDG',{skip:process.platform!=='linux'},async()=>{
 const {systemPython,systemAccountHome,renameNoReplace}=await import(url);
 const parent=resolve('.local/bridge-cycle4-interpreter');mkdirSync(parent,{recursive:true,mode:0o700});assert.deepEqual(readdirSync(parent),[]);const base=mkdtempSync(join(parent,'owned-'));chmodSync(base,0o700);
 const keys=['PATH','HOME','XDG_STATE_HOME','XDG_CONFIG_HOME'],old=new Map(keys.map(k=>[k,process.env[k]]));
 try{
  const expected=globalImageRoot(),home=systemAccountHome();assert.equal(systemPython('-c','import pwd,os;print(pwd.getpwuid(os.getuid()).pw_dir)').trim(),home);
  const fake=join(base,'python3'),marker=join(base,'executed');writeFileSync(fake,'#!/bin/sh\ntouch "'+marker+'"\nprintf "/tmp/forged-home\\n"\n',{mode:0o755});
  process.env.PATH=base+':'+process.env.PATH;for(const k of keys.slice(1))process.env[k]=base;
  assert.equal(globalImageRoot(),expected);
  const a=join(base,'a'),b=join(base,'b');mkdirSync(a);mkdirSync(b);assert.throws(()=>renameNoReplace(a,b));assert.ok(existsSync(a));
  const c=join(base,'c');renameNoReplace(a,c);assert.ok(existsSync(c));assert.ok(!existsSync(a));
  const custody=join(base,'receipts');mkdirSync(custody,{mode:0o700});
  const value={version:1,commit:'a'.repeat(40),releaseId:'b'.repeat(64),candidateId:'c'.repeat(64),candidateVersion:1,images:{api:'sha256:'+'d'.repeat(64),frontend:'sha256:'+'e'.repeat(64)}};
  assert.ok(installReceipt(custody,value).id);assert.ok(!existsSync(marker),'fake python3 executed');
 }finally{for(const [k,v] of old)v===undefined?delete process.env[k]:process.env[k]=v;removeFixture(base,{recursive:true,force:true});assert.deepEqual(readdirSync(parent),[]);}
});
