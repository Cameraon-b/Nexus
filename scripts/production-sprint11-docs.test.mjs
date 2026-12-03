import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
for(const path of ['README.md','backend/README.md','deployment/README.md','docs/Sprint_11_Conversation_Continuity_Unread_Activity.md'])test('Sprint 11 source/deployment boundary: '+path,()=>{
 const doc=readFileSync(path,'utf8');
 assert.match(doc,/immutable application release bridge/i);
 assert.match(doc,/live acceptance remains blocked/i);
 assert.match(doc,/metadata v3/);
 assert.match(doc,/not safe to deploy/i);
});
test('current deployment boundary no longer claims the executable bridge is absent',()=>{
 const doc=readFileSync('deployment/README.md','utf8');
 for(const stale of ['No executable Nora update procedure','no reviewed bridge','currently cannot build','--pull=false --allow-dirty'])assert.ok(!doc.includes(stale),stale);
 for(const text of ['read-only','stdin','SHA-1','SHA-256','RELEASE_ID','MANIFEST.sha256','No live host operation occurred'])assert.ok(doc.includes(text),text);
});
test('cycle 4 docs distinguish authenticated public migration identity from counts and preserve v2',()=>{
 for(const path of ['deployment/README.md','docs/Sprint_11_Conversation_Continuity_Unread_Activity.md']){
  const doc=readFileSync(path,'utf8');
  for(const text of ['migrationIds','20261202023326_HumanConversationReadCursors','reordered','count twelve alone','v2'])assert.ok(doc.includes(text),path+': '+text);
 }
});
test('transition documentation forbids missing-count fallback and manual build bypass',()=>{
 const doc=readFileSync('deployment/README.md','utf8')+readFileSync('deployment/release-bridge-procedure.md','utf8');
 for(const text of ['conversationReadCursors','Never invent zero','1–11','exactly 12','Do not bypass production.mjs','--release','RELEASE.json','--no-build','git fetch gitea main','/srv/nexus/releases','verified in-memory bytes'])assert.ok(doc.includes(text),text);
});
