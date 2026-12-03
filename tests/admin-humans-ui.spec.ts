import {test,expect,Page} from '@playwright/test';
async function fixture(page:Page,admin=true){
 await page.route('**/api/**',route=>{
  const p=new URL(route.request().url()).pathname;
  if(p.endsWith('/status'))return route.fulfill({json:{requiresBootstrap:false,registrationAvailable:false}});
  if(p.endsWith('/me'))return route.fulfill({json:{id:'a',participantId:'h',displayName:'Admin',isAdmin:admin}});
  if(p.endsWith('/csrf'))return route.fulfill({json:{token:'csrf'}});
  if(p.endsWith('/home'))return route.fulfill({json:{participants:[{id:'h',name:'Admin',kind:'human',state:'active',isAdmin:admin}],conversation:{id:'main',title:'The Common Room',participantIds:['h']},messages:[]}});
  if(p.endsWith('/messages'))return route.fulfill({json:[]});
  return route.fulfill({status:404});
 });await page.goto('/');
}
async function fill(page:Page){await page.getByLabel('Display name',{exact:true}).fill('Second Human');await page.getByLabel('Email',{exact:true}).fill('second@example.test');await page.getByLabel('Initial password',{exact:true}).fill('Disposable-human-password!8');}
test('admin modal validation, keyboard lifecycle, guarded pending success and mobile fit',async({page})=>{
 await page.setViewportSize({width:390,height:844});await fixture(page);
 const trigger=page.getByRole('button',{name:'Add human',exact:true});await trigger.click();
 const dialog=page.getByRole('dialog',{name:'Create human account'}),name=page.getByLabel('Display name',{exact:true});
 await expect(name).toBeFocused();await expect(page.locator('.workspace-surface')).toHaveAttribute('inert','');
 const submit=dialog.getByRole('button',{name:'Create account',exact:true});await submit.focus();await page.keyboard.press('Tab');await expect(name).toBeFocused();await page.keyboard.press('Shift+Tab');await expect(submit).toBeFocused();
 await submit.click();await expect(name).toHaveAttribute('aria-invalid','true');await name.fill('Second Human');await expect(name).not.toHaveAttribute('aria-invalid','true');
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused();await trigger.click();await fill(page);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 let release!:()=>void;const gate=new Promise<void>(r=>release=r);let reached=false;
 await page.route('**/api/admin/humans',async route=>{expect(route.request().postDataJSON()).toEqual({displayName:'Second Human',email:'second@example.test',password:'Disposable-human-password!8'});reached=true;await gate;await route.fulfill({json:{isAdmin:false}});});
 await submit.click();try{await expect.poll(()=>reached).toBe(true);await page.keyboard.press('Escape');await expect(dialog).toBeVisible();await expect(dialog.getByRole('button',{name:'Cancel'})).toBeDisabled();await page.keyboard.press('Tab');expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true);}finally{release();}
 await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused();await expect(page.getByRole('status').filter({hasText:'supplied credentials'})).toBeVisible();await trigger.click();await expect(page.getByLabel('Initial password')).toHaveValue('');await page.getByRole('button',{name:'Cancel',exact:true}).click();
});
test('server field errors clear on correction, safe fields survive failure, 401 expires session',async({page})=>{
 await fixture(page);await page.getByRole('button',{name:'Add human'}).click();await fill(page);
 await page.route('**/api/admin/humans',route=>route.fulfill({status:400,json:{title:'Check the fields.',errors:{Email:['Choose a different email.']}}}));
 await page.getByRole('button',{name:'Create account',exact:true}).click();await expect(page.getByLabel('Email',{exact:true})).toHaveAttribute('aria-invalid','true');await expect(page.getByLabel('Display name',{exact:true})).toHaveValue('Second Human');await expect(page.getByLabel('Initial password')).toHaveValue('');
 await page.getByLabel('Email',{exact:true}).fill('corrected@example.test');await expect(page.getByText('Choose a different email.')).toHaveCount(0);
 await page.getByLabel('Initial password').fill('Another-human-password!8');await page.route('**/api/admin/humans',route=>route.fulfill({status:401,json:{title:'Authentication required.'}}));await page.route('**/api/auth/me',route=>route.fulfill({status:401}));
 await page.getByRole('button',{name:'Create account',exact:true}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
});
test('ordinary human has no account creation affordance',async({page})=>{await fixture(page,false);await expect(page.getByRole('heading',{name:'The Common Room',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Add human'})).toHaveCount(0);});
