export const migrationIds=Object.freeze([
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
export const invalidMigrationIds=[undefined,null,'private-secret',[],migrationIds.slice(1),[...migrationIds].reverse(),[...migrationIds.slice(0,-1),migrationIds[0]],[...migrationIds.slice(0,-1),'20261202023326_Unknown'],[...migrationIds,'20270101000000_Extra'],[...migrationIds.slice(0,-1),{private:'secret'}]];
