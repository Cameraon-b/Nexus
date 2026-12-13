import {migrationIds as sprint11Ids} from './sprint11-identity.mjs';
import {aggregates as sprint11Aggregates} from './recovery.mjs';
export const migrationIds=Object.freeze([...sprint11Ids,'20261212053229_AgentActionPermissions']);
export const aggregates={...sprint11Aggregates,migrations:13,migrationIds,agentPermissions:2,agentPermissionChanges:3};
export const invalidMigrationIds=[undefined,null,'private-secret',[],migrationIds.slice(1),[...migrationIds].reverse(),[...migrationIds.slice(0,-1),migrationIds[0]],[...migrationIds.slice(0,-1),'20261212053229_Unknown'],[...migrationIds,'20270101000000_Extra'],[...migrationIds.slice(0,-1),{private:'secret'}]];
