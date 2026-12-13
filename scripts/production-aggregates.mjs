import {exactKeys,fail} from './production-recovery.mjs';
const legacyAggregateTables={accounts:'Accounts',participants:'Participants',conversations:'Conversations',messages:'Messages',sessions:'Sessions',integrationTokens:'IntegrationTokens',messageDrafts:'MessageDrafts',approvalDecisions:'ApprovalDecisions',memberships:'Memberships',inboxCursors:'InboxCursors',migrations:'__EFMigrationsHistory'};
export const aggregateTables=Object.freeze({...legacyAggregateTables,conversationReadCursors:'ConversationReadCursors'});
export const sprint12AggregateTables=Object.freeze({...aggregateTables,agentPermissions:'AgentPermissions',agentPermissionChanges:'AgentPermissionChanges'});
// Public EF schema identity, not application row data. Order is part of v3/v4.
export const sprint11MigrationIds=Object.freeze([
 '20261029234711_InitialIdentity',
 '20261029235447_Workspace',
 '20261029235629_Messages',
 '20261029235913_MessageIdempotency',
 '20261113044904_PublicTopicalConversations',
 '20261120041404_DirectConversations',
 '20261121053613_AgentIdentity',
 '20261121053807_AgentConstraints',
 '20261121055805_PendingAgentDrafts',
 '20261121060535_ParticipantInboxCursors',
 '20261122043002_ApprovalGovernance',
 '20261202023326_HumanConversationReadCursors'
]);
export const sprint12MigrationIds=Object.freeze([...sprint11MigrationIds,'20261212053229_AgentActionPermissions']);
function tablesFor(version){if(version===2)return legacyAggregateTables;if(version===3)return aggregateTables;if(version===4)return sprint12AggregateTables;fail();}
// Counts and ordered public migration identity share one PostgreSQL MVCC snapshot.
export const aggregateSqlFor=(version)=>'SELECT json_build_object('+[
 ...Object.entries(tablesFor(version)).map(([key,table])=>`'${key}', (SELECT count(*) FROM "${table}")`),
 ...(version>=3?[`'migrationIds', (SELECT json_agg("MigrationId" ORDER BY "MigrationId" COLLATE "C") FROM "__EFMigrationsHistory")`]:[])
].join(', ')+')::text;';
// Retained v3 helper defaults are historical; the v4 producer explicitly selects 4.
export const aggregateSql=aggregateSqlFor(3);
export function validateAggregates(value,version=3){
 const tables=tablesFor(version),keys=Object.keys(tables);
 exactKeys(value,[...keys,...(version>=3?['migrationIds']:[])]);
 if(keys.some(k=>!Number.isSafeInteger(value[k])||value[k]<0)||value.migrations<1)fail();
 const ids=version===4?sprint12MigrationIds:sprint11MigrationIds;
 if(version===2&&value.migrations>11||version>=3&&(value.migrations!==ids.length||!Array.isArray(value.migrationIds)||JSON.stringify(value.migrationIds)!==JSON.stringify(ids)))fail();
 return {...Object.fromEntries(keys.map(k=>[k,value[k]])),...(version>=3?{migrationIds:[...value.migrationIds]}:{})};
}
export function parseAggregates(bytes,version=3){try{return validateAggregates(JSON.parse(bytes.toString().trim()),version);}catch{fail();}}
export const sameAggregates=(a,b,version=3)=>JSON.stringify(validateAggregates(a,version))===JSON.stringify(validateAggregates(b,version));
export const psqlArgs=(id,sql)=>['exec',id,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-U','nexus','-d','nexus','-c',sql];
