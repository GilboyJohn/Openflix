import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server.mjs';

export async function pair(page,app,url){
  const pin=app.store.setup();
  await page.goto(url);
  await page.locator('input[name=pin]').fill(pin);
  await page.locator('form .action').click();
  await page.locator('.viewer.add').click();
  await page.locator('#profile-name').fill('Alex');
  await page.locator('dialog [name=pin]').fill('9027');
  await page.locator('dialog .action').click();
  await page.locator('.cinema').waitFor();
}

test('local setup, source manager, device preferences, refresh and TV entry',async t=>{
  const home=await mkdtemp(join(tmpdir(),'openflix-ui-'));
  let app,browser;
  t.after(async()=>{
    await browser?.close();
    await app?.close();
    await rm(home,{recursive:true,force:true,maxRetries:5});
  });
  app=await createApp({home,origin:null});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+app.server.address().port;
  browser=await chromium.launch({channel:process.env.OPENFLIX_TEST_CHANNEL||undefined});
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6500);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
  await page.route('**/*',route=>{
    const {origin}=new URL(route.request().url());
    if(origin===url)return route.continue();
    errors.push('Unexpected request outside the library');
    return route.abort();
  });
  try{
    await pair(page,app,url);
    const button=name=>page.getByRole('button',{name,exact:true});
    await button('Media sources').click();
    await page.locator('.media-sources').waitFor();
    await button('Rescan library').click();
    await page.getByText('Scan complete.',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.profile-link').click();
    await button('Settings').click();
    await button('Appearance').click();
    await page.getByLabel('Library name',{exact:true}).fill('Lantern');
    await page.locator('select[name=accent]').selectOption('amber');
    await button('Save changes').click();
    await page.reload();
    await page.locator('.library-welcome').waitFor();
    assert.equal(await page.locator('html').getAttribute('data-accent'),'amber');
    for(const width of [320,390,768,1280]){
      await page.setViewportSize({width,height:844});
      await page.locator('.library-welcome').waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await page.goto(url+'/?tv=1');
    await page.locator('.viewer').first().waitFor();
    await page.locator('.viewer').first().click();
    await page.locator('dialog .pad').waitFor();
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors, (await page.locator('body').innerText()).slice(-520));
    throw e;
  }
});
