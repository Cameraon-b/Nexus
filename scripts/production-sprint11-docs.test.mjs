import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
for(const path of ['README.md','backend/README.md','deployment/README.md','docs/Sprint_11_Conversation_Continuity_Unread_Activity.md'])test('Sprint 11 source/deployment boundary: '+path,()=>{
 const doc=readFileSync(path,'utf8');
 assert.match(doc,/release-build bridge remains a deployment blocker/);
 assert.match(doc,/metadata v3/);
 assert.match(doc,/not safe to deploy/i);
});
test('cycle 4 docs distinguish authenticated public migration identity from counts and preserve v2',()=>{
 for(const path of ['deployment/README.md','docs/Sprint_11_Conversation_Continuity_Unread_Activity.md']){
  const doc=readFileSync(path,'utf8');
  for(const text of ['migrationIds','20261202023326_HumanConversationReadCursors','reordered','count twelve alone','v2'])assert.ok(doc.includes(text),path+': '+text);
 }
});
test('transition documentation forbids missing-count fallback and manual build bypass',()=>{
 const doc=readFileSync('deployment/README.md','utf8');
 for(const text of ['conversationReadCursors','Never invent zero','1–11','exactly 12','Do not bypass production.mjs','No executable Nora update procedure'])assert.ok(doc.includes(text),text);
});
