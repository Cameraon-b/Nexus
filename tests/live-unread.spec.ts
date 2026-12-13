import {test,expect,Page,APIRequestContext} from '@playwright/test';
import {grantLegacyAgentPermissions} from './agent-permission-fixture';

function gate(){let release!:()=>void;const promise=new Promise<void>(r=>release=r);return {promise,release};}
async function visible(page:Page,state:'hidden'|'visible'){
 await page.evaluate(value=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>value});document.dispatchEvent(new Event('visibilitychange'));},state);
}
async function post(api:APIRequestContext,path:string,data:unknown){
 const token=(await (await api.get('/api/auth/csrf')).json()).token;
 const response=await api.post(path,{headers:{'X-CSRF-TOKEN':token},data});
 expect(response.ok(),`${path}: ${response.status()} ${await response.text()}`).toBeTruthy();return response.json();
}
test('real disposable unread delivery, visibility, confirmation and durable sessions',async({page,browser,baseURL,playwright})=>{
 test.setTimeout(90000);
 if(process.env.NEXUS_UI_TEST!=='1'||!/^nexus_ui_test_[a-f0-9]{32}$/.test(process.env.NEXUS_UI_DATABASE??''))throw new Error('Disposable harness required');
 const password='Disposable-unread-password-2026!';
 const admin=await post(page.request,'/api/auth/bootstrap',{email:'unread-admin@example.test',displayName:'Unread Admin',password});
 const recipient=await browser.newContext({baseURL});
 const second=await browser.newContext({baseURL});
 let connector:APIRequestContext|undefined;
 const stale=gate(),confirmation=gate();
 try{
  const human=await post(recipient.request,'/api/auth/register',{email:'unread-reader@example.test',displayName:'Unread Reader',password});
  const agent=await post(page.request,'/api/admin/agents',{displayName:'Unread Agent',tokenLabel:'Disposable connector'});
  await grantLegacyAgentPermissions(page.request,agent.agent.id);
  connector=await playwright.request.newContext({baseURL,extraHTTPHeaders:{Authorization:`Bearer ${agent.rawToken}`}});
  const source=await post(page.request,'/api/conversations/main/messages',{body:'Source before draft',clientRequestId:crypto.randomUUID()});
  const proposal=await connector.post('/api/integrations/drafts',{data:{conversationId:'main',body:'Approved after read boundary',sourceMessageId:source.id,clientRequestId:crypto.randomUUID()}});
  expect(proposal.status()).toBe(200);const draft=await proposal.json();
  // Baseline the source before the later human delivery, with no page pretending to read it.
  await post(recipient.request,'/api/conversations/main/read',{messageId:source.id});
  const topicResult=await post(page.request,'/api/conversations/topical',{title:'Unread Topic',openingMessage:'Topic delivery',clientRequestId:crypto.randomUUID()});
  const topic=topicResult.conversation.id;
  const direct=(await post(page.request,'/api/conversations/direct',{participantId:human.participantId})).id;
  await post(page.request,`/api/conversations/${direct}/messages`,{body:'Direct delivery',clientRequestId:crypto.randomUUID()});
  await post(page.request,'/api/conversations/main/messages',{body:'Later read boundary',clientRequestId:crypto.randomUUID()});
  const counts=async(api=recipient.request):Promise<Record<string,number>>=>Object.fromEntries((await (await api.get('/api/workspace/home')).json()).conversations.map((c:{id:string;unreadCount:number})=>[c.id,c.unreadCount]));
  expect(await counts()).toMatchObject({main:1,[topic]:1,[direct]:1});
  expect(await counts(page.request)).toMatchObject({main:0,[topic]:0,[direct]:0});
  await recipient.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'}));
  const reader=await recipient.newPage();const acks:string[]=[];
  reader.on('request',r=>{if(r.url().endsWith('/read'))acks.push(new URL(r.url()).pathname);});
  await reader.goto('/');await expect(reader.getByRole('heading',{name:'The Common Room',exact:true})).toBeVisible();
  const room=reader.getByRole('button',{name:'Common room',exact:true});
  await expect(room.getByLabel('1 unread message',{exact:true})).toBeVisible();
  // A real post while the document is hidden is received through real home refresh.
  await post(page.request,'/api/conversations/main/messages',{body:'Hidden activity',clientRequestId:crypto.randomUUID()});
  await expect(room.getByLabel('2 unread messages',{exact:true})).toBeVisible({timeout:12000});expect(acks).toHaveLength(0);
  for(const width of [1440,390]){
   await reader.setViewportSize({width,height:900});
   const topics=reader.getByRole('button',{name:'Topics',exact:true});await topics.focus();await reader.keyboard.press('Enter');
   await expect(reader.getByRole('button',{name:'Unread Topic',exact:true}).getByLabel('1 unread message',{exact:true})).toBeVisible();
   const directs=reader.getByRole('button',{name:'Direct messages',exact:true});await directs.focus();await reader.keyboard.press('Enter');
   await expect(reader.getByRole('button',{name:'Unread Admin',exact:true}).getByLabel('1 unread message',{exact:true})).toBeVisible();
  }
  const mainAck=reader.waitForResponse(r=>r.url().endsWith('/main/read'));
  await visible(reader,'visible');expect((await mainAck).ok()).toBeTruthy();
  await expect(room.locator('.unread-badge')).toHaveCount(0);expect((await counts()).main).toBe(0);
  await post(second.request,'/api/auth/login',{email:'unread-reader@example.test',password});
  await second.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'}));
  const secondPage=await second.newPage();await secondPage.goto('/');
  await expect(secondPage.getByRole('button',{name:'Common room',exact:true}).locator('.unread-badge')).toHaveCount(0);
  expect((await counts(second.request)).main).toBe(0);
  // Fetch real history but hold its response until selection has changed.
  const fetched=gate();
  await reader.route(`**/api/conversations/${topic}/messages`,async route=>{
   const response=await route.fetch();fetched.release();await stale.promise;
   try{await route.fulfill({response});}catch{/* selection aborts the browser request */}
  });
  await reader.getByRole('button',{name:'Topics',exact:true}).click();
  await reader.getByRole('button',{name:'Unread Topic',exact:true}).click();await fetched.promise;
  await reader.route(`**/api/conversations/${direct}/messages`,route=>route.fulfill({status:500,json:{title:'Deterministic failed history'}}));
  await reader.getByRole('button',{name:'Direct messages',exact:true}).click();
  await reader.getByRole('button',{name:'Unread Admin',exact:true}).click();
  await expect(reader.getByRole('status').filter({hasText:'Connection lost'})).toBeVisible();stale.release();
  expect(await counts()).toMatchObject({[topic]:1,[direct]:1});
  expect(acks.filter(p=>p.includes(`/${topic}/`)||p.includes(`/${direct}/`))).toHaveLength(0);
  await reader.unroute(`**/api/conversations/${topic}/messages`);
  // Hold only the real server confirmation, never fake persisted read state.
  const confirmed=gate();
  await reader.route(`**/api/conversations/${topic}/read`,async route=>{
   const response=await route.fetch();expect(response.ok()).toBeTruthy();confirmed.release();await confirmation.promise;await route.fulfill({response});
  });
  await reader.getByRole('button',{name:'Topics',exact:true}).click();await reader.getByRole('button',{name:'Unread Topic',exact:true}).click();
  await confirmed.promise;
  await expect(reader.getByRole('log').getByText('Topic delivery',{exact:true})).toBeVisible();
  await expect(reader.getByRole('button',{name:'Unread Topic',exact:true}).getByLabel('1 unread message',{exact:true})).toBeVisible();
  expect((await counts())[topic]).toBe(0);confirmation.release();
  await expect(reader.getByRole('button',{name:'Unread Topic',exact:true}).locator('.unread-badge')).toHaveCount(0);
  await reader.unroute(`**/api/conversations/${direct}/messages`);
  await reader.getByRole('button',{name:'Direct messages',exact:true}).click();
  const dmAck=reader.waitForResponse(r=>r.url().endsWith(`/${direct}/read`));
  await reader.getByRole('button',{name:'Unread Admin',exact:true}).click();expect((await dmAck).ok()).toBeTruthy();
  await expect(reader.getByRole('button',{name:'Unread Admin',exact:true}).locator('.unread-badge')).toHaveCount(0);
  expect(await counts(second.request)).toMatchObject({main:0,[topic]:0,[direct]:0});
  const approval=await post(page.request,`/api/admin/approvals/${draft.id}/decision`,{outcome:'approved',clientRequestId:crypto.randomUUID()});
  expect(approval.deliveredMessageId).toBeTruthy();
  expect((await counts()).main).toBe(1); // approval is not an acknowledgement
  await expect(room.getByLabel('1 unread message',{exact:true})).toBeVisible({timeout:12000});
  await visible(reader,'hidden');await room.click();
  await expect(reader.getByRole('log').getByText('Approved after read boundary',{exact:true})).toBeVisible();
  expect((await counts()).main).toBe(1);
  const approvedAck=reader.waitForResponse(r=>r.url().endsWith('/main/read'));
  await visible(reader,'visible');expect((await approvedAck).ok()).toBeTruthy();
  await expect(room.locator('.unread-badge')).toHaveCount(0);expect((await counts(second.request)).main).toBe(0);
  expect(admin.participantId).not.toBe(human.participantId);
  // No supported product API revokes human membership. Backend cascade and UI
  // authoritative removal are covered in focused layers, not a private mutation endpoint.
 }finally{stale.release();confirmation.release();await connector?.dispose();await second.close();await recipient.close();}
});
