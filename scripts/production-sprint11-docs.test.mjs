import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
for(const path of ['README.md','backend/README.md','deployment/README.md','docs/Sprint_11_Conversation_Continuity_Unread_Activity.md'])test('Sprint 11 deployed/recovery boundary: '+path,()=>{
 const doc=readFileSync(path,'utf8');
 assert.match(doc,/immutable (?:application )?release bridge/i);
 assert.ok(doc.includes('9b0b61f1220a27acafd3c1e87644be82301e0b29'));
 assert.match(doc,/metadata[- ]v3/i);
 assert.match(doc,/deployed|deployment/i);
});
test('current deployment boundary records the executable bridge and accepted live identities',()=>{
 const doc=readFileSync('deployment/README.md','utf8');
 for(const stale of ['No executable Nora update procedure','no reviewed bridge','currently cannot build','--pull=false --allow-dirty','Sprint 11 is not deployed','isolated/native Docker/live acceptance remains pending'])assert.ok(!doc.includes(stale),stale);
 for(const text of ['read-only','stdin','SHA-1','SHA-256','RELEASE_ID','MANIFEST.sha256','9b0b61f1220a27acafd3c1e87644be82301e0b29','7eddbf7a5da2d63466d8b9d9deb402c491719e265a2e0abff68f365c42cb9406','disposable restore verification'])assert.ok(doc.includes(text),text);
 assert.match(doc.split('## Sprint 11 release boundary — accepted')[1].split('## Immutable application release bridge')[0],/deployed on Nora|live deployment/i);
});
test('Sprint 11 final closeout section records completed restore without stale engineering blockers',()=>{
 const sprint=readFileSync('docs/Sprint_11_Conversation_Continuity_Unread_Activity.md','utf8');
 const final=sprint.split('## Final merge, native acceptance and Nora deployment')[1];
 assert.ok(final,'final closeout section');
 for(const text of ['Recovery operation verified','successful run restored PostgreSQL/data-protection keys','removed every disposable project resource'])assert.ok(final.includes(text),text);
 assert.doesNotMatch(final,/deployment remains blocked|Sprint 11 is not deployed|native .* acceptance remains pending|disposable restore verification (?:is |remains )?pending/i);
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
