import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('cycle4 runbook specifies enforced interpreter, receipt custody, exact namespace and retirement gates',()=>{
 const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
 for(const phrase of ['/usr/bin/python3','root-owned fixed symlink','absolute canonical regular file','every resolved target ancestor','symlink chains refuse',"Nora's distro-managed",'no symlink','0700','0500','0400','POSIX ACL','protected ACL','exact production native namespace','primary retirement','secondary cleanup','receipt-test-preload.mjs'])assert.ok(doc.includes(phrase),phrase);
 for(const phrase of ['FD-bound `fchmod`','mandatory `finally`','Members remain **0400**','fsyncs the moved object and both source and target parents before reporting success','exact byte/inventory verification','crash or SIGKILL','never accept or auto-repair','Native Nora/ext4 acceptance verified'])assert.ok(doc.includes(phrase),phrase);
 assert.match(doc,/Source independent review/);assert.match(doc,/native Linux and real isolated Docker\/Compose/i);
});
test('acceptance correction documents atomic releases, closed six-file bootstrap, and deployed identities',()=>{
 const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
 for(const text of ['.release-stage-','RENAME_NOREPLACE','retire-stage --custody','at 32 stage names','primary plus cleanup uncertainty'])assert.ok(doc.includes(text),text);
 const closure=[...doc.slice(doc.indexOf('The complete bootstrap closure is '),doc.indexOf('Verify every closure file')).matchAll(/`(scripts\/[^`]+)`/g)].map(m=>m[1]);
 assert.equal(closure.length,6);assert.ok(closure.includes('scripts/production-system-python.mjs'));
 const sprint=readFileSync('docs/Sprint_11_Conversation_Continuity_Unread_Activity.md','utf8'),matrix=sprint.split('## Runtime-state matrix')[1].split('## How')[0];
 for(const text of ['9b0b61f1220a27acafd3c1e87644be82301e0b29','69ac1fab7a2956ae7af333a62459644b6022fb569ee241d4e02d96e32e317434','7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406','Native/release acceptance','GitHub remains Cameron-managed'])assert.ok(matrix.includes(text),text);
 assert.doesNotMatch(matrix,/uncommitted|Not deployed|acceptance.*pending/i);
 for(const text of ['root-owned fixed symlink','spawning still uses exactly `/usr/bin/python3`','Linux cross-parent publication mode correction','fsync the moved object and both source and target parents before reporting success','FD-bound `fchmod`','mandatory `finally`','Members remain **0400**','exact byte/inventory verification','never accept or auto-repair'])assert.ok(sprint.includes(text),text);
 assert.doesNotMatch(sprint,/A normal distribution symlink intentionally refuses/);
 assert.doesNotMatch(doc,/deliberately stricter than a distribution's usual symlink/);
});
