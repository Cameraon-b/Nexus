import {test,expect,Page} from '@playwright/test';
const person={id:'human',name:'Admin',kind:'human',state:'active',availability:'available',isAdmin:true};
const agent={...person,id:'agent',name:'Helper',kind:'agent',isAdmin:false};
const main={id:'main',title:'The Common Room',kind:'main',state:'active',participantIds:['human','agent']};
const off={version:'version-1',readPublic:false,readDirect:false,draftPublic:false,draftDirect:false};
async function fixture(page:Page){
 let policy={...off},posts=0;let status=200;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/status'))return route.fulfill({json:{requiresBootstrap:false,registrationAvailable:false}});
  if(path.endsWith('/csrf'))return route.fulfill({json:{token:'csrf'}});
  if(path.endsWith('/me'))return route.fulfill({json:{id:'account',participantId:'human',displayName:'Admin',isAdmin:true}});
  if(path.endsWith('/home'))return route.fulfill({json:{participants:[person,agent],conversation:main,conversations:[main],messages:[]}});
  if(path.endsWith('/messages'))return route.fulfill({json:[]});
  if(path==='/api/admin/agents')return route.fulfill({json:[{agent,tokens:[],pendingCount:0,permissions:policy}]});
  if(path.endsWith('/permissions')){
   posts++;expect(route.request().headers()['x-csrf-token']).toBe('csrf');
   const {expectedVersion,...state}=route.request().postDataJSON();
   expect(Object.keys(state).sort()).toEqual(['draftDirect','draftPublic','readDirect','readPublic']);
   expect(expectedVersion).toBe(policy.version);
   if(status===409){policy={...off,version:'version-2',readDirect:true};return route.fulfill({status,json:{title:'Conflict'}});}
   if(status!==200)return route.fulfill({status,json:{title:'Failed'}});
   policy={...state,version:'saved'};return route.fulfill({json:policy});
  }
  return route.fulfill({status:404});
 });
 await page.goto('/');await page.getByRole('button',{name:'Manage agents',exact:true}).click();
 return {posts:()=>posts,status:(next:number)=>{status=next;}};
}
test('four independent permissions save and cancel with restricted summary and keyboard focus',async({page})=>{
 await page.setViewportSize({width:390,height:844});const f=await fixture(page);
 await expect(page.getByText('Restricted: all four permissions are off.',{exact:false})).toBeVisible();
 const edit=page.getByRole('button',{name:'Edit permissions'});await edit.click();
 const dialog=page.getByRole('dialog',{name:'Agent permissions'});
 await expect(dialog.getByRole('checkbox',{name:'Read public conversations',exact:true})).toBeFocused();
 await dialog.getByRole('checkbox',{name:'Draft direct replies',exact:true}).check();
 await expect(dialog.getByRole('checkbox',{name:'Read direct conversations',exact:true})).not.toBeChecked();
 await expect(dialog).toContainText('pending human review');
 await dialog.getByRole('button',{name:'Save permissions'}).focus();await page.keyboard.press('Tab');
 await expect(dialog.getByRole('checkbox',{name:'Read public conversations',exact:true})).toBeFocused();
 await dialog.getByRole('button',{name:'Save permissions'}).click();await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('status').filter({hasText:'Permissions saved'})).toBeVisible();await expect(edit).toBeFocused();
 expect(f.posts()).toBe(1);await expect(page.getByText('Enabled: Draft direct replies.',{exact:false})).toBeVisible();
 await edit.click();await page.getByRole('checkbox',{name:'Read public conversations',exact:true}).check();await page.keyboard.press('Escape');await expect(edit).toBeFocused();expect(f.posts()).toBe(1);
 await edit.click();await expect(page.getByRole('checkbox',{name:'Read public conversations',exact:true})).not.toBeChecked();
});
test('conflict reloads authoritative state without silent overwrite; transport errors retain edits and expiry exits',async({page})=>{
 const f=await fixture(page);await page.getByRole('button',{name:'Edit permissions'}).click();
 const dialog=page.getByRole('dialog',{name:'Agent permissions'});await dialog.getByRole('checkbox',{name:'Draft public replies',exact:true}).check();
 f.status(503);await dialog.getByRole('button',{name:'Save permissions'}).click();await expect(dialog.getByRole('alert')).toContainText('server is unavailable');await expect(dialog.getByRole('checkbox',{name:'Draft public replies',exact:true})).toBeChecked();
 f.status(409);await dialog.getByRole('button',{name:'Save permissions'}).click();await expect(dialog.getByRole('alert')).toContainText('Current values are shown');await expect(dialog.getByRole('checkbox',{name:'Read direct conversations',exact:true})).toBeChecked();await expect(dialog.getByRole('checkbox',{name:'Draft public replies',exact:true})).not.toBeChecked();
 f.status(401);await dialog.getByRole('button',{name:'Save permissions'}).click();await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
});
