import {APIRequestContext,expect} from '@playwright/test';
// Existing pre-permission live journeys explicitly opt in to their historical baseline.
export async function grantLegacyAgentPermissions(api:APIRequestContext,id:string){
 const csrf=(await (await api.get('/api/auth/csrf')).json()).token;
 const list=await (await api.get('/api/admin/agents')).json();
 const permissions=list.find((a:{agent:{id:string}})=>a.agent.id===id).permissions;
 const saved=await api.post(`/api/admin/agents/${id}/permissions`,{headers:{'X-CSRF-TOKEN':csrf},data:{expectedVersion:permissions.version,readPublic:true,readDirect:true,draftPublic:true,draftDirect:true}});
 expect(saved.status()).toBe(200);
}
