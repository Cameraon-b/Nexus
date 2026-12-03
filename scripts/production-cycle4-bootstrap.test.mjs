import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync,cpSync,lstatSync} from 'node:fs';
import {resolve,join,dirname,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {candidateInventory} from './production-candidate-inventory.mjs';
import {removeFixture} from './fixtures/operation-candidate.mjs';
const parent=resolve('.local/cycle4-acceptance-bootstrap');
function zero(){mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[],'foreign evidence preserved');}
test.before(zero);test.after(zero);
const hash=b=>createHash('sha256').update(b).digest('hex');
function inventory(root,prefix=''){return readdirSync(join(root,prefix),{withFileTypes:true}).flatMap(e=>e.isDirectory()?inventory(root,prefix+e.name+'/'):[prefix+e.name]).sort();}
function directories(root,prefix=''){return [prefix,...readdirSync(join(root,prefix),{withFileTypes:true}).filter(e=>e.isDirectory()).flatMap(e=>directories(root,prefix+e.name+'/'))];}
function acls(root){if(process.platform!=='win32')return null;const script="$ErrorActionPreference='Stop';$p=[Console]::In.ReadToEnd();@($p;Get-ChildItem -LiteralPath $p -Recurse -Force|ForEach-Object {$_.FullName})|ForEach-Object {(Get-Acl -LiteralPath $_).Sddl}|ConvertTo-Json -Compress";const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{input:root,encoding:'utf8',timeout:60000});assert.equal(r.status,0);return r.stdout;}
for(const mutation of [false,true])test(mutation?'mutation evidence: installer omitting custody fails the immediate verify-only assertion (not a production failure)':'only documented bootstrap files start real candidate CLI in genuinely empty staging; installed verify is read-only',()=>{
 const base=mkdtempSync(join(parent,'owned-'));try{
  const staging=join(base,'empty');mkdirSync(staging);assert.deepEqual(readdirSync(staging),[]);
  const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
  // Delimit by prose rather than extensions so every documented member is copied.
  const closure=[...doc.slice(doc.indexOf('The complete bootstrap closure is '),doc.indexOf('Verify every closure file')).matchAll(/`(scripts\/[^`]+)`/g)].map(m=>m[1]).sort();
  assert.equal(new Set(closure).size,closure.length);
  for(const name of closure){mkdirSync(join(staging,name,'..'),{recursive:true});cpSync(resolve(name),join(staging,name));}
  assert.deepEqual(inventory(staging),closure);
  // Synthetic package is independent input, not a source of installer modules.
  const members=Object.fromEntries(candidateInventory.map(n=>[n,Buffer.from('synthetic public member '+n+'\n')]));
  const manifest=Buffer.from(candidateInventory.map(n=>hash(members[n])+' *'+n+'\n').join('')),id=hash(manifest),pkg=join(base,'candidate.json');
  writeFileSync(pkg,JSON.stringify({version:1,id,members:Object.fromEntries(candidateInventory.map(n=>[n,members[n].toString('base64')]))})+'\n');
  const custody=join(base,'custody');mkdirSync(custody);
  const cli=join(staging,'scripts/production-candidate.mjs');
  if(mutation){const source=readFileSync(cli,'utf8');assert.ok(source.includes('candidateCustody(root,{install:true});verifyCandidate(root);return id;'));writeFileSync(cli,source.replace('candidateCustody(root,{install:true});verifyCandidate(root);return id;','return id;'));}
  const run=args=>spawnSync(process.execPath,[cli,...args],{cwd:staging,encoding:'utf8',timeout:60000,env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}});
  const installed=run(['install','--package',pkg,'--custody',custody]);assert.equal(installed.status,0,installed.stderr);assert.equal(installed.stdout,id+'\n');
  assert.deepEqual(closure,['scripts/candidate-custody.ps1','scripts/production-candidate-binding.mjs','scripts/production-candidate-custody.mjs','scripts/production-candidate-inventory.mjs','scripts/production-candidate.mjs','scripts/production-system-python.mjs']);
  assert.deepEqual(inventory(staging),closure,'no hidden repo import or extra bootstrap member');
  for(const name of closure.filter(n=>n.endsWith('.mjs'))){
   const source=readFileSync(join(staging,name),'utf8');
   for(const [,specifier] of source.matchAll(/(?:from\s*|import\s*\()['"]([^'"]+)['"]/g)){
    if(specifier.startsWith('node:'))continue;
    assert.ok(specifier.startsWith('./'),'only local bootstrap or builtin imports');
    assert.ok(closure.includes(relative(staging,resolve(dirname(join(staging,name)),specifier)).replaceAll('\\','/')),'dependency must be in documented closure: '+specifier);
   }
  }
  const root=join(custody,'tools/candidates',id);
  // Import only the isolated closure's verify-only path. No install/repair call.
  const check=()=>{const r=spawnSync(process.execPath,['--input-type=module','-e',`import {candidateCustody} from ${JSON.stringify(new URL('file:///'+join(staging,'scripts/production-candidate-custody.mjs').replaceAll('\\','/')).href)};candidateCustody(process.argv[1]);`,root],{encoding:'utf8',timeout:60000,env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}});assert.equal(r.status,0,'immediate verify-only custody assertion');};
  if(mutation){assert.throws(check,/immediate verify-only custody assertion/);return;}
  check();
  const aclBefore=acls(root);
  const names=[...directories(root),...inventory(root)],before=names.map(n=>[n,lstatSync(join(root,n)).isFile()?readFileSync(join(root,n)):null,lstatSync(join(root,n),{bigint:true})]);
  const fileNames=inventory(root);
  const verified=run(['verify','--candidate',root]);assert.equal(verified.status,0,verified.stderr);assert.equal(verified.stdout,id+'\n');
  assert.deepEqual(inventory(root),fileNames);check();assert.equal(acls(root),aclBefore);
  for(const [n,bytes,s] of before){if(bytes)assert.deepEqual(readFileSync(join(root,n)),bytes);const now=lstatSync(join(root,n),{bigint:true});for(const k of ['dev','ino','uid','gid','mode','size','mtimeNs','ctimeNs'])assert.equal(now[k],s[k]);}
 }finally{removeFixture(base,{recursive:true,force:true});}
});
