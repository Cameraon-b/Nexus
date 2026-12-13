import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {metadata,quartet} from './production-envelope.test.mjs';
import {verifyEnvelope} from './production-envelope.mjs';
import {sprint11MigrationIds,aggregateSql,aggregateTables,aggregateSqlFor} from './production-aggregates.mjs';
import {migrationIds,invalidMigrationIds} from './fixtures/sprint11-identity.mjs';
const project='nexus_prod_example';
test('authenticated migration identity rejects divergent twelve-row histories',()=>{
 signedCheck(m=>({...m,aggregates:{...m.aggregates,migrationIds}}),true);
 for(const ids of invalidMigrationIds)signedCheck(m=>({...m,aggregates:{...m.aggregates,migrationIds:ids}}),false);
 signedCheck(m=>({...m,migrationCount:11,aggregates:{...m.aggregates,migrationIds,migrations:11}}),false);
});
function signedCheck(make,accepted){
 const dir=mkdtempSync(join(tmpdir(),'nexus_s11_transition_'));
 try{const m=make(metadata()),n=quartet(dir,m),verify=()=>verifyEnvelope(dir,n.artifact,project,join(dir,'public.pem'),'a'.repeat(64));
  if(accepted)assert.deepEqual(verify(),m);else assert.throws(verify,/Recovery operation refused/);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
const old=m=>{const a={...m.aggregates,migrations:11};delete a.conversationReadCursors;delete a.migrationIds;return {...m,version:2,migrationCount:11,aggregates:a};};
const current=m=>({...m,version:3,migrationCount:12,aggregates:{...m.aggregates,migrations:12,conversationReadCursors:7,migrationIds}});
test('authenticated v2 remains accepted only for old closed schema; signed version downgrade cannot claim Sprint 11',()=>{
 signedCheck(old,true);
 signedCheck(m=>({...old(m),aggregates:{...old(m).aggregates,migrationIds}}),false);
 signedCheck(m=>{const v=old(m);return {...v,migrationCount:12,aggregates:{...v.aggregates,migrations:12}};},false);
 signedCheck(m=>({...old(m),aggregates:{...old(m).aggregates,conversationReadCursors:0}}),false);
 signedCheck(m=>({...current(m),version:2}),false);
 signedCheck(m=>({...old(m),version:3}),false);
});
test('authenticated Sprint 11 requires exact cursor count shape, including valid zero; never synthesize a missing value',()=>{
 signedCheck(current,true);
 signedCheck(m=>({...current(m),aggregates:{...current(m).aggregates,conversationReadCursors:0}}),true);
 for(const count of [undefined,null,-1,1.5,'0',Number.MAX_SAFE_INTEGER+1,{private:'row'}])signedCheck(m=>({...current(m),aggregates:{...current(m).aggregates,conversationReadCursors:count}}),false);
 signedCheck(m=>({...current(m),aggregates:{...current(m).aggregates,extraCursorCount:0}}),false);
});
test('signed version is authenticated, not an unauthenticated aggregate-shape hint',()=>{
 const dir=mkdtempSync(join(tmpdir(),'nexus_s11_signed_'));
 try{const m=old(metadata()),n=quartet(dir,m);writeFileSync(join(dir,n.metadata),JSON.stringify(current(m)));
  assert.throws(()=>verifyEnvelope(dir,n.artifact,project,join(dir,'public.pem'),'a'.repeat(64)));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('migration identity contract matches exact ordered public EF migration files in one snapshot',()=>{
 assert.deepEqual(sprint11MigrationIds,migrationIds);
 assert.deepEqual(readdirSync('backend/Nexus.Infrastructure/Migrations').filter(n=>/^\d{14}_[^.]+\.cs$/.test(n)).map(n=>n.slice(0,-3)).filter(id=>id!=='20261212053229_AgentActionPermissions').sort(),migrationIds);
 assert.match(aggregateSql,/json_agg\("MigrationId" ORDER BY "MigrationId" COLLATE "C"\)/);
 assert.equal(aggregateSql.split(';').length,2);
 assert.doesNotMatch(aggregateSqlFor(2),/migrationIds|MigrationId|ConversationReadCursors/);
});
test('cursor aggregate selects counts only, never private rows or secrets',()=>{
 assert.equal(aggregateTables.conversationReadCursors,'ConversationReadCursors');
 assert.match(aggregateSql,/'conversationReadCursors', \(SELECT count\(\*\) FROM "ConversationReadCursors"\)/);
 assert.doesNotMatch(aggregateSql,/messageId|participantId|password|tokenHash|SELECT \*/i);
});
