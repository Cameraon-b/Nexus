import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('cycle4 runbook specifies enforced interpreter, receipt custody, exact namespace and retirement gates',()=>{
 const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
 for(const phrase of ['/usr/bin/python3','root-owned fixed symlink','absolute canonical regular file','every resolved target ancestor','symlink chains refuse','blocked pending rerun of native Linux/real Docker isolated acceptance','no symlink','0700','0500','0400','POSIX ACL','protected ACL','exact production native namespace','primary retirement','secondary cleanup','receipt-test-preload.mjs'])assert.ok(doc.includes(phrase),phrase);
 for(const phrase of ['FD-bound `fchmod`','mandatory `finally`','Members remain **0400**','fsyncs the moved object and both source and target parents before reporting success','exact byte/inventory verification','crash or SIGKILL','never accept or auto-repair','Hermes reruns native acceptance on Nora'])assert.ok(doc.includes(phrase),phrase);
 assert.match(doc,/source independent review/);assert.match(doc,/native Linux\/real Docker isolated acceptance/);
});
test('acceptance correction documents atomic releases, closed six-file bootstrap, and committed source versus uncommitted bridge',()=>{
 const doc=readFileSync('deployment/release-bridge-procedure.md','utf8');
 for(const text of ['.release-stage-','RENAME_NOREPLACE','retire-stage --custody','at 32 stage names','primary plus cleanup uncertainty'])assert.ok(doc.includes(text),text);
 const closure=[...doc.slice(doc.indexOf('The complete bootstrap closure is '),doc.indexOf('Verify every closure file')).matchAll(/`(scripts\/[^`]+)`/g)].map(m=>m[1]);
 assert.equal(closure.length,6);assert.ok(closure.includes('scripts/production-system-python.mjs'));
 const sprint=readFileSync('docs/Sprint_11_Conversation_Continuity_Unread_Activity.md','utf8'),matrix=sprint.split('## Runtime-state matrix')[1].split('## How')[0];
 for(const text of ['d5cadeedd7b030273ca6c40b97cfb9593dc5a382','b0f623d6c090441a934c104f5b7031f77a71ef1b','uncommitted','909cadc9edf6ff8484b8859b0f17ac9b0184a1c0','native Linux/real Docker'])assert.ok(matrix.includes(text),text);
 assert.doesNotMatch(matrix,/No Sprint 11 commit|Present only on the uncommitted feature/);
 for(const text of ['root-owned fixed symlink','spawning still uses exactly `/usr/bin/python3`','blocked pending rerun of native Linux/real Docker isolated acceptance'])assert.ok(sprint.includes(text),text);
 for(const text of ['Linux cross-parent publication mode correction','fsync the moved object and both source and target parents before reporting success','FD-bound `fchmod`','mandatory `finally`','Members remain **0400**','exact byte/inventory verification','never accept or auto-repair','Deployment remains blocked pending Hermes\' native Nora rerun'])assert.ok(sprint.includes(text),text);
 assert.doesNotMatch(sprint,/A normal distribution symlink intentionally refuses/);
 assert.doesNotMatch(doc,/deliberately stricter than a distribution's usual symlink/);
});
