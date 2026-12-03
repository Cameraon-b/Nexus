import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readdirSync,chmodSync,writeFileSync,lstatSync,existsSync,renameSync,symlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {installReceipt,verifyReceipt,bindReceiptCustody,retireReceiptStage} from './production-build-receipt.mjs';
import {retireStageCommand,receiptStageMain} from './production-receipt-stage.mjs';
import {removeFixture,privateCustody} from './fixtures/operation-candidate.mjs';
const parent=resolve('.local/bridge-cycle4-security');
const value={version:1,commit:'a'.repeat(40),releaseId:'b'.repeat(64),candidateId:'c'.repeat(64),candidateVersion:1,images:{api:'sha256:'+'d'.repeat(64),frontend:'sha256:'+'e'.repeat(64)}};
function zero(){mkdirSync(parent,{recursive:true});assert.deepEqual(readdirSync(parent),[]);}
test.before(zero);test.after(zero);
function fixture(){const base=mkdtempSync(join(parent,'owned-'));chmodSync(base,0o700);privateCustody(base);const custody=join(base,'receipts');mkdirSync(custody,{mode:0o700});privateCustody(custody);return {base,custody};}
function ps(script,input){const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$p=[Console]::In.ReadToEnd();"+script,'utf16le').toString('base64')],{input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
test('receipt root and parent custody rejects actual broad ACL/mode at install, bind and retirement',()=>{
 for(const target of ['root','parent']){const f=fixture();try{
  const p=target==='root'?f.custody:f.base;
  if(process.platform==='linux')chmodSync(p,0o777);
  else ps("$a=Get-Acl -LiteralPath $p;$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),'Modify','Allow'));[IO.Directory]::SetAccessControl($p,$a)",p);
  assert.throws(()=>installReceipt(f.custody,value));assert.deepEqual(readdirSync(f.custody),[]);
  assert.throws(()=>bindReceiptCustody(f.custody));
  assert.throws(()=>retireReceiptStage(f.custody,join(f.base,'.receipt-stage-receipts-abcdef'),'.receipt-stage-receipts-abcdef'));
 }finally{removeFixture(f.base,{recursive:true,force:true});}}
});
test('receipt verification rejects writable finals and broad read aliases; bound root detects replacement',()=>{
 const f=fixture();try{
  const r=installReceipt(f.custody,value),check=bindReceiptCustody(f.custody);check();
  if(process.platform==='linux')chmodSync(r.path,0o700);
  else ps("$a=Get-Acl -LiteralPath $p;$u=[Security.Principal.WindowsIdentity]::GetCurrent().User;$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($u,'Modify','Allow'));[IO.Directory]::SetAccessControl($p,$a)",r.path);
  assert.throws(()=>verifyReceipt(r.path));
  renameSync(f.custody,join(f.base,'old'));mkdirSync(f.custody,{mode:0o700});privateCustody(f.custody);assert.throws(check);
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('Windows protected root rejects extra read ACL and inheritance',{skip:process.platform!=='win32'},()=>{
 for(const script of ["$a=Get-Acl -LiteralPath $p;$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),'ReadAndExecute','Allow'));[IO.Directory]::SetAccessControl($p,$a)","& icacls.exe $p /inheritance:e | Out-Null;if($LASTEXITCODE -ne 0){throw 'acl'}"]){
  const f=fixture();try{ps(script,f.custody);assert.throws(()=>installReceipt(f.custody,value),undefined,script);}finally{removeFixture(f.base,{recursive:true,force:true});}
 }
});
test('Windows junction alias and extra final read ACE refuse',{skip:process.platform!=='win32'},()=>{
 const f=fixture();try{
  const r=installReceipt(f.custody,value);
  ps("$a=Get-Acl -LiteralPath $p;$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),'ReadAndExecute','Allow'));[IO.Directory]::SetAccessControl($p,$a)",r.path);
  assert.throws(()=>verifyReceipt(r.path));
  const alias=join(f.base,'alias');symlinkSync(f.custody,alias,'junction');assert.throws(()=>bindReceiptCustody(alias));
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('Windows real owner mismatch refuses',{skip:process.platform!=='win32'},t=>{
 const f=fixture();try{
  const set=spawnSync('icacls.exe',[f.custody,'/setowner','*S-1-5-32-544'],{encoding:'utf8'});
  if([1307,1314].includes(set.status)){t.skip('Token cannot assign another owner; privileged Windows acceptance required');return;}
  assert.equal(set.status,0);assert.throws(()=>bindReceiptCustody(f.custody));
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
test('Linux receipt root owner/mode/ACL and alias checks',{skip:process.platform!=='linux'},async()=>{
 const f=fixture();try{
  chmodSync(f.custody,0o755);assert.throws(()=>installReceipt(f.custody,value));chmodSync(f.custody,0o700);
  const {symlinkSync,chownSync}=await import('node:fs');const alias=join(f.base,'alias');symlinkSync(f.custody,alias);assert.throws(()=>installReceipt(alias,value));
  if(process.getuid()===0){chownSync(f.custody,65534,65534);assert.throws(()=>installReceipt(f.custody,value));chownSync(f.custody,0,0);}
  const acl=spawnSync('/usr/bin/setfacl',['-m','u:65534:r-x',f.custody]);assert.equal(acl.status,0,'Linux acceptance requires setfacl');assert.throws(()=>installReceipt(f.custody,value));
 }finally{removeFixture(f.base,{recursive:true,force:true});}
});
for(const [retireFails,releaseFails] of [[true,false],[false,true],[true,true],[false,false]])test(`retirement outcome primary=${retireFails} cleanup=${releaseFails}`,async()=>{
 const primary=Object.assign(Error('injected retirement'),{code:'NEXUS_RECEIPT_RETIREMENT'}),cleanup=Object.assign(Error('injected release'),{code:'NEXUS_OPERATION_LOCK_CLEANUP'});let released=0;
 const lock=async()=>{released++;if(releaseFails)throw cleanup;};lock.check=()=>{};
 const args=['--receipt-custody',resolve('.local/synthetic-receipts'),'--stage',resolve('.local/synthetic-stage'),'--confirm-stage','synthetic-stage'];
 const run=()=>retireStageCommand(args,{acquire:async()=>lock,retire:()=>{if(retireFails)throw primary;}});
 if(retireFails||releaseFails)await assert.rejects(run,e=>retireFails&&releaseFails?e instanceof AggregateError&&e.errors[0]===primary&&e.errors[1]===cleanup:e===(retireFails?primary:cleanup));else await run();
 assert.equal(released,1);
 const stdout=[],stderr=[];
 const status=await receiptStageMain(args,{acquire:async()=>lock,retire:()=>{if(retireFails)throw primary;}},{log:s=>stdout.push(s),error:s=>stderr.push(s)});
 assert.equal(status,retireFails||releaseFails?1:0);
 if(status){assert.deepEqual(stdout,[]);if(retireFails)assert.match(stderr[0],/^NEXUS_RECEIPT_RETIREMENT:/);assert.equal(stderr.some(s=>s.startsWith('NEXUS_OPERATION_LOCK_CLEANUP:')),releaseFails);}
 else assert.deepEqual(stdout,['Receipt stage retirement verified.']);
});
