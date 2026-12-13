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
test('v4 docs preserve historical contracts and make deployment/host transition pending',()=>{
 for(const path of ['deployment/README.md','docs/Sprint_10_Production_Trust_Recovery.md','deployment/release-bridge-procedure.md']){
  const doc=readFileSync(path,'utf8');
  for(const text of ['v4','v3','v2','agentPermissions','agentPermissionChanges','migrationIds','20261212053229_AgentActionPermissions'])assert.ok(doc.includes(text),path+': '+text);
  assert.match(doc,/pending/i);assert.match(doc,/retain|preserve/i);assert.match(doc,/pre-upgrade/i);assert.match(doc,/Hermes/);
 }
});
