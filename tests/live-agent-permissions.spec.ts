import {test,expect} from '@playwright/test';

test('disposable admin permission save → connector → human-governed delivery',async({page,playwright,baseURL})=>{
 if(process.env.NEXUS_UI_TEST!=='1'||!/^nexus_ui_test_[a-f0-9]{32}$/.test(process.env.NEXUS_UI_DATABASE??''))throw new Error('Disposable harness required');
 await page.goto('/');await page.getByLabel('Display name').fill('Permission Admin');await page.getByLabel('Email').fill('permissions@example.test');await page.getByLabel('Password',{exact:true}).fill('Disposable-permission-password-2026');await page.getByRole('button',{name:'Create workspace'}).click();
 await expect(page.getByRole('heading',{name:'The Common Room'})).toBeVisible();
 const csrf=(await (await page.request.get('/api/auth/csrf')).json()).token;
 const headers={'X-CSRF-TOKEN':csrf};
 const created=await page.request.post('/api/admin/agents',{headers,data:{displayName:'Permission helper',tokenLabel:'Disposable'}});expect(created.status()).toBe(200);const agent=await created.json();
 const connector=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Authorization:`Bearer ${agent.rawToken}`}});
 try{
  expect((await (await connector.get('/api/integrations/inbox')).json()).messages).toEqual([]);
  await page.getByRole('button',{name:'Manage agents',exact:true}).click();await page.getByRole('button',{name:'Edit permissions'}).click();
  const dialog=page.getByRole('dialog',{name:'Agent permissions'});await dialog.getByRole('checkbox',{name:'Read public conversations',exact:true}).check();await dialog.getByRole('checkbox',{name:'Draft public replies',exact:true}).check();await dialog.getByRole('button',{name:'Save permissions'}).click();await expect(page.getByRole('status').filter({hasText:'Permissions saved'})).toBeVisible();await page.getByRole('button',{name:'Close manage agents'}).click();
  const sent=await page.request.post('/api/conversations/main/messages',{headers,data:{body:'Permission input',clientRequestId:crypto.randomUUID()}});expect(sent.status()).toBe(200);const source=await sent.json();
  const inbox=await (await connector.get('/api/integrations/inbox')).json();expect(inbox.messages.map((m:{id:string})=>m.id)).toContain(source.id);
  const proposed=await connector.post('/api/integrations/drafts',{data:{conversationId:'main',body:'Governed permission reply',sourceMessageId:source.id,clientRequestId:crypto.randomUUID()}});expect(proposed.status()).toBe(200);const draft=await proposed.json();expect(Object.keys(draft)).not.toContain('conversationId');
  expect(await (await page.request.get('/api/conversations/main/messages')).text()).not.toContain('Governed permission reply');
  const decision=await page.request.post(`/api/admin/approvals/${draft.id}/decision`,{headers,data:{outcome:'approved',clientRequestId:crypto.randomUUID()}});expect(decision.status()).toBe(200);
  await expect(page.getByRole('log').getByText('Governed permission reply',{exact:true})).toBeVisible({timeout:12000});
  const outcomes=await (await connector.get('/api/integrations/drafts')).json();expect(outcomes[0].state).toBe('approved');expect(JSON.stringify(outcomes)).not.toMatch(/conversationId|sourceMessageId|body|reviewer/i);
 }finally{await connector.dispose();}
});
