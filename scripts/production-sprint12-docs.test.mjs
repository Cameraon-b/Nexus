import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {candidateInventory} from './production-candidate-inventory.mjs';
test('v4 closed candidate inventory includes transitive operational module dependencies',()=>{
 const inventory=new Set(candidateInventory);
 for(const path of ['scripts/production-aggregates.mjs','scripts/production-envelope.mjs','scripts/production-backup.mjs','scripts/production-recovery.mjs','scripts/production-restore.mjs','scripts/pull-production-backup.mjs'])assert.ok(inventory.has(path),path);
 for(const path of candidateInventory.filter(p=>p.endsWith('.mjs'))){
  const source=readFileSync(path,'utf8');
  for(const match of source.matchAll(/(?:from\s*|import\s*)['"](\.\.?\/[^'"]+\.mjs)['"]/g)){
   const dependency=posix.normalize(posix.join(posix.dirname(path),match[1]));
   assert.ok(inventory.has(dependency),path+' requires '+dependency);
  }
 }
});
test('root README identifies Sprint 12 as current and Sprint 11 as historical',()=>{
 const doc=readFileSync('README.md','utf8'),current=doc.split('## Historical Sprint 11 deployed state')[0];
 assert.ok(current.length<doc.length);
 for(const text of ['## Current Nora production — Sprint 12','9640d29d602b4ab7098b8cf4a2a0a66decdc062a','four independent per-agent','signed v4 backup','off-host pull'])assert.ok(current.includes(text),text);
 assert.doesNotMatch(current,/Sprint 11 is deployed|Sprint 11 now runs|Sprint 12 .*not deployed/i);
});

test('v4 current docs record live acceptance while preserving historical recovery contracts',()=>{
 const sections=[
  ['deployment/README.md','## Sprint 11 release boundary'],
  ['docs/Sprint_10_Production_Trust_Recovery.md','## Round 14'],
  ['deployment/release-bridge-procedure.md','### 1–3. Reeba']
 ];
 for(const [path,nextSection] of sections){
  const doc=readFileSync(path,'utf8'),current=doc.split(nextSection)[0];
  assert.ok(current.length<doc.length,path+': current status boundary');
  for(const text of ['v4','v3','v2','agentPermissions','agentPermissionChanges','migrationIds','20261212053229_AgentActionPermissions'])assert.ok(doc.includes(text),path+': '+text);
  assert.match(current,/live accepted|live acceptance completed|completed December 13, 2026 CST/i);
  assert.doesNotMatch(current,/deployment pending|deployment remains pending|not deployed or live-verified|rehearsal remains pending|live backup\/pull\/disposable restore remain pending/i);
  assert.match(current,/retain|preserve/i);assert.match(current,/pre-upgrade/i);
  assert.match(current,/restore/i);
 }
});
