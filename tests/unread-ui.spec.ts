import {test,expect,Page,Route} from '@playwright/test';
const me={id:'account',email:'a@example.test',displayName:'Alice',participantId:'a',isAdmin:true};
const people=[{id:'a',name:'Alice',kind:'human',state:'active'},{id:'b',name:'Bob',kind:'human',state:'active'}];
const main={id:'main',title:'The Common Room',kind:'main',state:'active',participantIds:['a','b'],unreadCount:3};
const topic={...main,id:'topic',title:'Topic',kind:'topical',unreadCount:100};
const direct={...main,id:'direct',title:'Bob',kind:'direct',unreadCount:1};
const message=(id:string,conversationId='main')=>({id,conversationId,authorId:'b',body:`Loaded ${id}`,state:'delivered',createdAt:'2026-12-01T12:00:00Z'});
async function fixture(page:Page,handle:(route:Route,path:string)=>Promise<boolean>){
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(await handle(route,path))return;
  if(path.endsWith('/status'))return route.fulfill({json:{requiresBootstrap:false,registrationAvailable:false}});
  if(path.endsWith('/me'))return route.fulfill({json:me});
  if(path.endsWith('/csrf'))return route.fulfill({json:{token:'test'}});
  if(path.endsWith('/home'))return route.fulfill({json:{participants:people,conversation:main,conversations:[main,topic,direct],messages:[message('main-last')]}});
  if(path.endsWith('/messages'))return route.fulfill({json:[message('topic-last','topic')]});
  return route.fulfill({status:404});
 });
 await page.goto('/');
}
function gate(){let release!:()=>void;const promise=new Promise<void>(r=>release=r);return {promise,release};}
async function visibility(page:Page,value:'hidden'|'visible'){
 await page.evaluate(state=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>state});document.dispatchEvent(new Event('visibilitychange'));},value);
}
test('failed and stale history never acknowledge; access loss purges private draft and badge',async({page})=>{
 const stale=gate();let mode='failed';const acks:string[]=[];
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks.push(path);await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:3}});return true;}
  if(path==='/api/conversations/topic/messages'){
   if(mode==='failed')await route.fulfill({status:500});
   else if(mode==='stale'){await stale.promise;await route.fulfill({json:[message('stale','topic')]});}
   else if(mode==='lost')await route.fulfill({status:404});
   else await route.fulfill({json:[message('private','topic')]});return true;
  }return false;
 });
 await expect.poll(()=>acks.length).toBe(1);
 await page.getByRole('button',{name:'Topics',exact:true}).click();
 const choose=()=>page.getByRole('button',{name:'Topic',exact:true}).click();
 await choose();await expect(page.getByRole('status').filter({hasText:'Connection lost'})).toBeVisible();
 expect(acks).toEqual(['/api/conversations/main/read']);
 await expect(page.getByLabel('100 unread messages',{exact:true})).toBeVisible();
 mode='stale';const loading=page.waitForRequest(r=>r.url().endsWith('/topic/messages'));
 await visibility(page,'visible');await loading;
 await page.getByRole('button',{name:'Common room',exact:true}).click();stale.release();
 mode='ok';await choose();await expect(page.getByRole('log').getByText('Loaded private',{exact:true})).toBeVisible();
 await page.getByRole('textbox',{name:'Message Topic',exact:true}).fill('Private unsent');
 mode='lost';await visibility(page,'visible');
 await expect(page.getByRole('heading',{name:'The Common Room',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Topic',exact:true})).toHaveCount(0);
 await expect(page.getByRole('log').getByText('Loaded private',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('textbox')).toHaveValue('');
 expect(acks.filter(p=>p.includes('/topic/'))).toHaveLength(1); // only the successful private load
});
test('hidden activity waits for visible history and server failure preserves the authoritative badge',async({page})=>{
 const confirm=gate();let attempts=0;let loads=0;
 await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'}));
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){attempts++;if(attempts===1)await route.fulfill({status:500});else {await confirm.promise;await route.fulfill({json:{conversationId:'main',messageId:'activity',unreadCount:2}});}return true;}
  if(path==='/api/conversations/main/messages'){loads++;await route.fulfill({json:[message('activity')]});return true;}
  return false;
 });
 await expect(page.getByRole('log').getByText('Loaded main-last',{exact:true})).toBeVisible();expect(attempts).toBe(0);
 await visibility(page,'hidden');expect(attempts).toBe(0);
 await visibility(page,'visible');await expect.poll(()=>attempts).toBe(1);
 await expect(page.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 await visibility(page,'hidden');await visibility(page,'visible');await expect.poll(()=>attempts).toBe(2);expect(loads).toBe(2);
 await expect(page.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 confirm.release();await expect(page.getByLabel('2 unread messages',{exact:true})).toBeVisible();
});
test('queue approval is not a read acknowledgement of the delivered message',async({page})=>{
 await page.clock.install();let approved=false;let acks=0;
 const agent={id:'agent',name:'Review Agent',kind:'agent',state:'active'};
 const draft={id:'proposal',body:'Proposal to release',state:'pending',createdAt:'2026-01-01T00:00:00Z',authorId:'agent',conversationId:'main'};
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:0}});return true;}
  if(path==='/api/admin/approvals'){await route.fulfill({json:{items:approved?[]:[{draft,agent,destination:main}],pendingCount:approved?0:1,nextCursor:null}});return true;}
  if(path.endsWith('/decision')){approved=true;await route.fulfill({json:{outcome:'approved',deliveredMessageId:'approved'}});return true;}
  if(path==='/api/admin/approvals/proposal'){await route.fulfill({json:{draft,agent,destination:main,recipients:people,context:[],sourceMessage:null,decision:null}});return true;}
  if(path.endsWith('/home')&&approved){await route.fulfill({json:{participants:[...people,agent],conversation:{...main,unreadCount:1},conversations:[{...main,unreadCount:1},topic,direct],messages:[message('approved')]}});return true;}
  return false;
 });
 await expect.poll(()=>acks).toBe(1);
 await page.getByRole('button',{name:/^Review queue,/}).click();
 await page.getByRole('button').filter({hasText:'Proposal to release'}).click();
 await page.getByRole('button',{name:'Approve unchanged',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Proposal resolved: approved.'})).toBeVisible();
 await page.clock.runFor(5000);
 expect(acks).toBe(1);
 await expect(page.getByRole('log').getByText('Loaded approved',{exact:true})).toHaveCount(0);
});
test('authoritative acknowledgement boundary from another session is retained',async({page})=>{
 let acknowledgements=0;let loaded=0;
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acknowledgements++;await route.fulfill({json:{conversationId:'main',messageId:'server-later',unreadCount:0}});return true;}
  if(path==='/api/conversations/main/messages'){loaded++;await route.fulfill({json:[message('server-later')]});return true;}
  return false;
 });
 await expect.poll(()=>acknowledgements).toBe(1);
 await expect(page.getByRole('button',{name:'Common room',exact:true}).locator('.unread-badge')).toHaveCount(0);
 const response=page.waitForResponse(r=>r.url().endsWith('/main/messages'));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await response;
 await expect(page.getByRole('log').getByText('Loaded server-later',{exact:true})).toBeVisible();
 // A second visibility load provides a causal turn after the first has reconciled.
 const again=page.waitForResponse(r=>r.url().endsWith('/main/messages'));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await again;
 await expect.poll(()=>loaded).toBe(2);expect(acknowledgements).toBe(1);
});
for(const dialog of ['New topic','New message'])test(`opening ${dialog} aborts an already pending selected history`,async({page})=>{
 const pending=gate();let loads=0,acks=0;
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:3}});return true;}
  if(path==='/api/conversations/main/messages'){loads++;await pending.promise;await route.fulfill({json:[message('behind-dialog')]});return true;}
  return false;
 });
 await expect.poll(()=>acks).toBe(1);
 await visibility(page,'visible');await expect.poll(()=>loads).toBe(1);
 await page.getByRole('button',{name:dialog==='New topic'?'Topics':'Direct messages',exact:true}).click();
 await page.getByRole('button',{name:dialog,exact:true}).click();
 await expect(page.getByRole('dialog',{name:dialog,exact:true})).toBeVisible();
 pending.release();await visibility(page,'visible');
 await expect(page.getByRole('dialog',{name:dialog,exact:true})).toBeVisible();
 expect(acks).toBe(1);expect(loads).toBe(1);
 await expect(page.locator('.timeline')).not.toContainText('Loaded behind-dialog');
});
for(const dialog of ['New topic','New message'])test(`delivery behind ${dialog} waits for visible successful reload`,async({page})=>{
 await page.clock.install();let delivered=false,homes=0,acks=0,mode='ok';const reload=gate();
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;await route.fulfill({json:{conversationId:'main',messageId:delivered?'delivered':'main-last',unreadCount:delivered?0:3}});return true;}
  if(path.endsWith('/home')){homes++;if(mode==='failed'){await route.fulfill({status:500});return true;}if(mode==='held')await reload.promise;
   await route.fulfill({json:{participants:people,conversation:main,conversations:[main,topic,direct],messages:[message(delivered?'delivered':'main-last')]}});return true;}
  return false;
 });
 await expect.poll(()=>acks).toBe(1);
 await page.getByRole('textbox',{name:'Message the Common Room',exact:true}).fill('Preserved draft');
 await page.getByRole('button',{name:dialog==='New topic'?'Topics':'Direct messages',exact:true}).click();
 await page.getByRole('button',{name:dialog,exact:true}).click();
 await expect(page.getByRole('dialog',{name:dialog,exact:true})).toBeVisible();
 delivered=true;const before=homes;
 await page.clock.runFor(10000);await visibility(page,'visible');
 expect(homes).toBe(before);expect(acks).toBe(1);
 await expect(page.locator('.primary-nav > button').first().locator('.unread-badge')).toHaveAttribute('aria-label','3 unread messages');
 mode='failed';await page.getByRole('button',{name:`Close ${dialog.toLowerCase()}`,exact:true}).click();
 await expect(page.getByRole('button',{name:dialog,exact:true})).toBeFocused();
 await page.clock.runFor(5000);await expect.poll(()=>homes).toBe(before+1);expect(acks).toBe(1);
 mode='held';await page.clock.runFor(5000);await expect.poll(()=>homes).toBe(before+2);expect(acks).toBe(1);
 await expect(page.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 reload.release();await expect(page.getByRole('log').getByText('Loaded delivered',{exact:true})).toBeVisible();
 await expect.poll(()=>acks).toBe(2);await expect(page.getByLabel('3 unread messages',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Message the Common Room',exact:true})).toHaveValue('Preserved draft');
});
// Disable transport cancellation to model a decoded response settling before
// passive cleanup. Logical ownership must be sufficient without abort support.
for(const dialog of ['New topic','New message','Manage agents','Review queue','Add human'])
for(const source of ['home','history'])
for(const status of [200,401,403,500])
for(const settling of ['owned','closed'])test(`generation fence ${dialog} ${source} held ${status} settles ${settling}`,async({page})=>{
 await page.clock.install();
 await page.addInitScript(()=>{AbortController.prototype.abort=function(){};});
 const held=gate();let hold=false,reads=0,acks=0;
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;await route.fulfill({json:{conversationId:'main',messageId:hold?'fresh':'main-last',unreadCount:3}});return true;}
  if(path==='/api/admin/agents'){await route.fulfill({json:[]});return true;}
  if(path==='/api/admin/approvals'){await route.fulfill({json:{items:[],pendingCount:0,nextCursor:null}});return true;}
  if(path.endsWith('/home')||path==='/api/conversations/main/messages'){
   reads++;const target=source==='home'?path.endsWith('/home'):path.endsWith('/messages');
   if(hold&&target){hold=false;await held.promise;
    await route.fulfill(status===200?{json:path.endsWith('/home')?{participants:people,conversation:main,conversations:[main],messages:[message('stale-modal')]}:[message('stale-modal')]}:{status});return true;}
   await route.fulfill({json:path.endsWith('/home')?{participants:people,conversation:main,conversations:[main,topic,direct],messages:[message(hold?'main-last':'fresh')]}:[message('fresh')]});return true;
  }return false;
 });
 await expect.poll(()=>acks).toBe(1);
 await page.getByRole('textbox',{name:'Message the Common Room',exact:true}).fill('Retained draft');
 hold=true;const before=reads;
 if(source==='home')await page.clock.runFor(5000);else await visibility(page,'visible');
 await expect.poll(()=>reads).toBe(before+1);
 if(dialog==='New topic'||dialog==='New message')await page.getByRole('button',{name:dialog==='New topic'?'Topics':'Direct messages',exact:true}).click();
 await page.getByRole('button',{name:dialog==='Review queue'?/^Review queue,/:dialog,exact:dialog!=='Review queue'}).click();
 const modal=page.getByRole('dialog');await expect(modal).toBeVisible();
 if(settling==='owned')held.release();await page.clock.runFor(10000);await visibility(page,'visible');
 await expect(modal).toBeVisible();
 await expect(page.locator('.timeline')).not.toContainText('stale-modal');
 await expect(page.locator('.live-connection')).toHaveText('Local · connected');
 expect(reads).toBe(before+1);expect(acks).toBe(1);
 await modal.getByRole('button',{name:dialog==='Add human'?'Cancel':/^Close /}).click();
 await expect(modal).toHaveCount(0);if(settling==='closed')held.release();await page.clock.runFor(5000);
 await expect(page.getByRole('log')).toContainText('Loaded fresh');
 await expect(page.getByRole('log')).not.toContainText('stale-modal');
 await expect.poll(()=>acks).toBe(2);
 await expect(page.getByRole('textbox',{name:'Message the Common Room',exact:true})).toHaveValue('Retained draft');
});
for(const dialog of ['New topic','New message','Manage agents','Review queue','Add human'])
for(const status of [200,401,403,500])test(`acknowledgement fence ${dialog} held ${status}`,async({page})=>{
 await page.clock.install();const held=gate(),fresh=gate();let acks=0,homes=0,loads=0;
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;expect(route.request().postDataJSON()).toEqual({messageId:'main-last'});
   if(acks===1){await held.promise;await route.fulfill(status===200?{json:{conversationId:'main',messageId:'stale-boundary',unreadCount:9}}:{status});}
   else {await fresh.promise;await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:0}});}return true;}
  if(path.endsWith('/home')){homes++;await route.fulfill({json:{participants:people,conversation:main,conversations:[main,topic,direct],messages:[message('main-last')]}});return true;}
  if(path==='/api/conversations/main/messages'){loads++;await route.fulfill({json:[message('main-last')]});return true;}
  if(path==='/api/admin/agents'){await route.fulfill({json:[]});return true;}
  if(path==='/api/admin/approvals'){await route.fulfill({json:{items:[],pendingCount:0,nextCursor:null}});return true;}
  return false;
 });
 await expect.poll(()=>acks).toBe(1);
 if(dialog==='New topic'||dialog==='New message')await page.getByRole('button',{name:dialog==='New topic'?'Topics':'Direct messages',exact:true}).click();
 await page.getByRole('button',{name:dialog==='Review queue'?/^Review queue,/:dialog,exact:dialog!=='Review queue'}).click();
 const modal=page.getByRole('dialog');await expect(modal).toBeVisible();await page.clock.runFor(10000);await visibility(page,'visible');
 await expect(modal).toBeVisible();expect(acks).toBe(1);expect(homes).toBe(1);
 await expect(page.locator('.primary-nav > button').first().locator('.unread-badge')).toHaveAttribute('aria-label','3 unread messages');
 await expect(page.locator('.live-connection')).toHaveText('Local · connected');
 expect(loads).toBe(0);
 await modal.getByRole('button',{name:dialog==='Add human'?'Cancel':/^Close /}).click();await expect(modal).toHaveCount(0);await page.clock.runFor(5000);
 await expect.poll(()=>homes).toBe(2);await expect.poll(()=>acks).toBe(2); // stale request is still held
 const reload=async()=>{const response=page.waitForResponse(r=>r.url().endsWith('/main/messages'));await visibility(page,'visible');await response;await expect(page.getByRole('log')).toContainText('Loaded main-last');};
 await reload();await reload();expect(loads).toBe(2);expect(acks).toBe(2); // same-generation in-flight deduplication
 await expect(page.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 fresh.release();
 const room=page.getByRole('button',{name:'Common room',exact:true});await expect(room.locator('.unread-badge')).toHaveCount(0);
 const staleResponse=page.waitForResponse(r=>r.url().endsWith('/main/read')&&r.status()===status);
 held.release();await staleResponse;
 // Causal history turns after stale settlement expose expiry/purge, cursor overwrite,
 // and lost deduplication without advancing the polling clock.
 await reload();await reload();expect(loads).toBe(4);expect(acks).toBe(2);expect(homes).toBe(2);
 await expect(room.locator('.unread-badge')).toHaveCount(0);
 await expect(page.locator('.live-connection')).toHaveText('Local · connected');
 await expect(page.getByRole('button',{name:'Topics',exact:true})).toBeVisible();
});
test('stale acknowledgement cleanup cannot clear fresh generation pending identity',async({page})=>{
 await page.clock.install();const stale=gate(),fresh=gate();let acks=0,homes=0,loads=0;
 await fixture(page,async(route,path)=>{
  if(path.endsWith('/read')){acks++;expect(route.request().postDataJSON()).toEqual({messageId:'main-last'});
   if(acks===1){await stale.promise;await route.fulfill({json:{conversationId:'main',messageId:'stale-boundary',unreadCount:9}});}
   else {await fresh.promise;await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:0}});}return true;}
  if(path.endsWith('/home')){homes++;await route.fulfill({json:{participants:people,conversation:main,conversations:[main,topic,direct],messages:[message('main-last')]}});return true;}
  if(path==='/api/conversations/main/messages'){loads++;await route.fulfill({json:[message('main-last')]});return true;}
  return false;
 });
 await expect.poll(()=>acks).toBe(1);
 await page.getByRole('button',{name:'Topics',exact:true}).click();await page.getByRole('button',{name:'New topic',exact:true}).click();
 const modal=page.getByRole('dialog');await expect(modal).toBeVisible();await modal.getByRole('button',{name:/^Close /}).click();await expect(modal).toHaveCount(0);
 await page.clock.runFor(5000);await expect.poll(()=>homes).toBe(2);await expect.poll(()=>acks).toBe(2);
 const staleResponse=page.waitForResponse(r=>r.url().endsWith('/main/read')&&r.status()===200);stale.release();await staleResponse;
 const reload=async()=>{const response=page.waitForResponse(r=>r.url().endsWith('/main/messages'));await visibility(page,'visible');await response;};
 await reload();await reload();expect(loads).toBe(2);expect(acks).toBe(2); // stale cleanup did not remove the fresh pending identity
 fresh.release();const room=page.getByRole('button',{name:'Common room',exact:true});await expect(room.locator('.unread-badge')).toHaveCount(0);
 await reload();expect(loads).toBe(3);expect(acks).toBe(2); // confirmed cursor suppresses later duplicates
});
for(const width of [1440,390])test(`badges render accessible exact counts and wait for confirmation at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);const acks:string[]=[];
 await fixture(page,async(route,path)=>{
  if(!path.endsWith('/read'))return false;
  acks.push(path);expect(route.request().postDataJSON()).toEqual({messageId:'main-last'});
  await gate;await route.fulfill({json:{conversationId:'main',messageId:'main-last',unreadCount:1}});return true;
 });
 const room=page.getByRole('button',{name:'Common room',exact:true});
 await expect(room.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 await expect.poll(()=>acks.length).toBe(1);
 const topics=page.getByRole('button',{name:'Topics',exact:true});await topics.focus();await page.keyboard.press('Enter');
 await expect(page.getByRole('button',{name:'Topic',exact:true}).getByLabel('100 unread messages',{exact:true})).toHaveText('99+');
 await page.getByRole('button',{name:'Direct messages',exact:true}).click();
 await expect(page.getByRole('button',{name:'Bob',exact:true}).getByLabel('1 unread message',{exact:true})).toHaveText('1');
 await expect(room.getByLabel('3 unread messages',{exact:true})).toBeVisible();
 release();await expect(room.getByLabel('1 unread message',{exact:true})).toBeVisible();
});
