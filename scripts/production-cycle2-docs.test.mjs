import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
const blocks=lang=>[...doc.matchAll(new RegExp('```'+lang+'\\r?\\n([\\s\\S]*?)```','g'))].map(m=>m[1].replaceAll('\r\n','\n'));
test('Reeba is parsed PowerShell, not a POSIX sketch or metacharacter placeholder',()=>{
 const ps=blocks('powershell');assert.equal(ps.length,2);const combined=ps.join('\n');assert.doesNotMatch(combined,/<[^>]+>|^COMMIT=|^SOURCE=|cut -f/m);
 for(const token of ['git fetch gitea main','git switch main','$Commit =','git status --porcelain','construct --source','verify --release','package --release','verify --candidate','package --candidate','Copy-Item','Get-FileHash','scp --','${NoraUser}@${NoraHost}:$NoraStage/'])assert.ok(combined.includes(token),token);
 if(process.platform==='win32'){
  const code=`$tokens=$null;$errors=$null;[System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$tokens,[ref]$errors)>$null;if($errors.Count){$errors|ForEach-Object{[Console]::Error.WriteLine($_.Message)};exit 1}`;
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{input:combined,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);
 }
});
test('Nora is parsed Bash with validated assigned identities and exact receipt consumption',()=>{
 const sh=blocks('bash');assert.equal(sh.length,5);
 for(const script of sh){assert.doesNotMatch(script,/<exact-|<approved-/);const r=spawnSync('bash',['-n'],{input:script,encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
 for(const token of ['/srv/nexus/shared/tools/candidates','/srv/nexus/releases','/srv/nexus/build-receipts','sha256sum --check','--receipt-custody "$RECEIPT_CUSTODY"','--receipt "$RECEIPT"','PROJECT=','read -r -p'])assert.ok(doc.includes(token)||token==='PROJECT='&&doc.includes("' PROJECT"),token);
 assert.match(doc,/bootstrap closure/);assert.ok(doc.includes('7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406'));
 assert.doesNotMatch(readFileSync('deployment/README.md','utf8'),/Windows operators use.*POSIX|<exact-approved-project>/);
});
