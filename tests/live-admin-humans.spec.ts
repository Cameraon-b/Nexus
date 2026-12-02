import {test,expect,APIRequestContext} from '@playwright/test';
async function post(api:APIRequestContext,path:string,data:unknown){const token=(await (await api.get('/api/auth/csrf')).json()).token;const response=await api.post(path,{headers:{'X-CSRF-TOKEN':token},data});expect(response.ok(),`${path}: ${response.status()}`).toBeTruthy();return response.json();}
test('closed-registration admin creates independent human with public access and unread continuity',async({page,browser,baseURL})=>{
 test.setTimeout(90000);
 if(process.env.NEXUS_UI_TEST!=='1'||!/^nexus_ui_test_[a-f0-9]{32}$/.test(process.env.NEXUS_UI_DATABASE??''))throw new Error('Disposable harness required');
 const password='Disposable-human-password-2026!';
 const admin=await post(page.request,'/api/auth/bootstrap',{email:'admin@example.test',displayName:'Journey Admin',password});
 const topic=(await post(page.request,'/api/conversations/topical',{title:'Existing Topic',openingMessage:'Before the new human',clientRequestId:crypto.randomUUID()})).conversation.id;
 const peer=await post(page.request,'/api/admin/agents',{displayName:'Private Peer',tokenLabel:'Disposable'});
 const direct=(await post(page.request,'/api/conversations/direct',{participantId:peer.agent.id})).id;
 await post(page.request,'/api/conversations/main/messages',{body:'Earlier Main history',clientRequestId:crypto.randomUUID()});
 await page.goto('/');await expect(page.getByRole('heading',{name:'The Common Room',exact:true})).toBeVisible();
 expect(await (await page.request.get('/api/auth/status')).json()).toEqual({requiresBootstrap:false,registrationAvailable:false});
 const other=await browser.newContext({baseURL});
 try{
  const reader=await other.newPage();await reader.goto('/');await expect(reader.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();await expect(reader.getByRole('button',{name:'Create account',exact:true})).toHaveCount(0);
  const token=(await (await other.request.get('/api/auth/csrf')).json()).token;
  expect((await other.request.post('/api/auth/register',{headers:{'X-CSRF-TOKEN':token},data:{email:'closed@example.test',displayName:'Closed',password}})).status()).toBe(403);
  await page.getByRole('button',{name:'Add human',exact:true}).click();await page.getByLabel('Display name',{exact:true}).fill('Journey Human');await page.getByLabel('Email',{exact:true}).fill('human@example.test');await page.getByLabel('Initial password').fill(password);await page.getByRole('button',{name:'Create account',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'supplied credentials'})).toBeVisible();expect((await (await page.request.get('/api/auth/me')).json()).id).toBe(admin.id);
  await expect(page.locator('.participant-row').filter({hasText:'Journey Human'})).toBeVisible({timeout:12000});
  await reader.getByLabel('Email',{exact:true}).fill('human@example.test');await reader.getByLabel('Password',{exact:true}).fill(password);await reader.getByRole('button',{name:'Sign in',exact:true}).click();await expect(reader.getByRole('heading',{name:'The Common Room',exact:true})).toBeVisible();await expect(reader.getByRole('button',{name:'Add human'})).toHaveCount(0);
  const me=await (await other.request.get('/api/auth/me')).json();expect(me.isAdmin).toBe(false);expect(me.id).not.toBe(admin.id);
  const home=await (await other.request.get('/api/workspace/home')).json();expect(home.conversations.map((c:{id:string})=>c.id).sort()).toEqual(['main',topic].sort());expect(home.conversations.every((c:{unreadCount:number})=>c.unreadCount===0)).toBe(true);expect((await other.request.get(`/api/conversations/${direct}/messages`)).status()).toBe(403);
  await reader.getByRole('button',{name:'Topics',exact:true}).click();await reader.getByRole('button',{name:'Existing Topic',exact:true}).click();await expect(reader.getByRole('log').getByText('Before the new human',{exact:true})).toBeVisible();
  await post(page.request,'/api/conversations/main/messages',{body:'Later admin delivery',clientRequestId:crypto.randomUUID()});
  const room=reader.getByRole('button',{name:'Common room',exact:true});await expect(room.getByLabel('1 unread message',{exact:true})).toBeVisible({timeout:12000});
  const ack=reader.waitForResponse(r=>r.url().endsWith('/main/read')&&r.request().method()==='POST');await room.click();await expect(reader.getByRole('log').getByText('Later admin delivery',{exact:true})).toBeVisible();expect((await ack).ok()).toBeTruthy();await expect(room.locator('.unread-badge')).toHaveCount(0);
 }finally{await other.close();}
});
