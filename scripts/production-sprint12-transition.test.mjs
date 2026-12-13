import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {metadata,quartet} from './production-envelope.test.mjs';
import {verifyEnvelope,validateMetadata} from './production-envelope.mjs';
import {aggregateSqlFor,validateAggregates,sameAggregates} from './production-aggregates.mjs';
import {migrationIds,aggregates,invalidMigrationIds} from './fixtures/sprint12-identity.mjs';
const project='nexus_prod_example';
const current=()=>({...metadata(),version:4,migrationCount:13,aggregates:{...aggregates}});
function signedCheck(make,accepted){
 const dir=mkdtempSync(join(tmpdir(),'nexus_s12_transition_'));
 try{const m=make(current()),n=quartet(dir,m),verify=()=>verifyEnvelope(dir,n.artifact,project,join(dir,'public.pem'),'a'.repeat(64));
  if(accepted)assert.deepEqual(verify(),m);else assert.throws(verify,/Recovery operation refused/);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
test('v4 authenticates exact thirteen-ID schema and all prior counts',()=>{
 signedCheck(m=>m,true);
 for(const ids of invalidMigrationIds)signedCheck(m=>({...m,aggregates:{...m.aggregates,migrationIds:ids}}),false);
 for(const n of [0,11,12,14])signedCheck(m=>({...m,migrationCount:n,aggregates:{...m.aggregates,migrations:n}}),false);
 signedCheck(m=>({...m,migrationCount:12}),false);
});
test('v4 closed counts reject missing extra invalid fields; zero is valid, never synthesized',()=>{
 for(const key of Object.keys(aggregates).filter(k=>!['migrations','migrationIds'].includes(k))){
  signedCheck(m=>({...m,aggregates:{...m.aggregates,[key]:0}}),true);
  for(const value of [undefined,null,-1,1.5,'0',Number.MAX_SAFE_INTEGER+1,{private:'row'}])signedCheck(m=>({...m,aggregates:{...m.aggregates,[key]:value}}),false);
 }
 signedCheck(m=>({...m,extra:0}),false);
 signedCheck(m=>({...m,aggregates:{...m.aggregates,extra:0}}),false);
});
test('v4 does not reinterpret historical v2/v3 or weaken immutable identity and recipient fields',()=>{
 const v3=metadata(),v2={...v3,version:2,migrationCount:11,aggregates:{...v3.aggregates,migrations:11}};
 delete v2.aggregates.conversationReadCursors;delete v2.aggregates.migrationIds;
 for(const old of [v2,v3]){
  assert.equal(validateMetadata(old,project),old);
  signedCheck(()=>old,true);
  signedCheck(()=>({...old,version:4}),false);
 }
 for(const version of [2,3])signedCheck(m=>({...m,version}),false);
 for(const change of [{recipientFingerprint:undefined},{recipientFingerprint:'wrong'},{imageIds:{...current().imageIds,api:'nexus-api:mutable'}},{keyFingerprint:'invalid'},{version:5}])signedCheck(m=>({...m,...change}),false);
});
test('v4 counts migration IDs and version cannot be modified after signing',()=>{
 for(const mutate of [m=>m.aggregates.agentPermissions++,m=>m.aggregates.agentPermissionChanges++,m=>m.aggregates.migrationIds.reverse(),m=>m.version=3]){
  const dir=mkdtempSync(join(tmpdir(),'nexus_s12_signature_'));
  try{const m=current(),n=quartet(dir,m),copy=JSON.parse(readFileSync(join(dir,n.metadata)));mutate(copy);writeFileSync(join(dir,n.metadata),JSON.stringify(copy));assert.throws(()=>verifyEnvelope(dir,n.artifact,project,join(dir,'public.pem'),'a'.repeat(64)));}
  finally{rmSync(dir,{recursive:true,force:true});}
 }
});
test('v4 SQL captures permission counts and ordered public migration identity in one snapshot; historical SQL stays versioned',()=>{
 assert.deepEqual(readdirSync('backend/Nexus.Infrastructure/Migrations').filter(n=>/^\d{14}_[^.]+\.cs$/.test(n)).map(n=>n.slice(0,-3)).sort(),migrationIds);
 const sql=aggregateSqlFor(4);
 for(const [key,table] of [['agentPermissions','AgentPermissions'],['agentPermissionChanges','AgentPermissionChanges']])assert.ok(sql.includes(`'${key}', (SELECT count(*) FROM "${table}")`));
 assert.match(sql,/json_agg\("MigrationId" ORDER BY "MigrationId" COLLATE "C"\)/);
 assert.equal(sql.split(';').length,2);assert.doesNotMatch(sql,/SELECT \*|participantId|tokenHash/i);
 assert.doesNotMatch(aggregateSqlFor(3),/AgentPermissions|AgentPermissionChanges/);
 assert.doesNotMatch(aggregateSqlFor(2),/AgentPermissions|AgentPermissionChanges|ConversationReadCursors|migrationIds/);
 assert.deepEqual(validateAggregates(aggregates,4),aggregates);
 for(const key of ['agentPermissions','agentPermissionChanges'])assert.equal(sameAggregates(aggregates,{...aggregates,[key]:aggregates[key]+1},4),false);
});
