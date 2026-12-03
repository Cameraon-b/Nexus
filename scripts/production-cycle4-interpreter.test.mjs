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
