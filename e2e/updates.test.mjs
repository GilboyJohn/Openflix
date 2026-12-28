import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AxeBuilder} from '@axe-core/playwright';
import {createApp} from '../server.mjs';
import {startDemo} from '../tools/demo.mjs';
import {pair,launchBrowser,readyForShot} from './session.mjs';

test('web updates wait for a safe moment, defer per build and recheck before relocking',{timeout:180000},async t=>{
  const home=await mkdtemp(join(tmpdir(),'openflix-updates-'));
  const shots=process.env.OPENFLIX_SCREENSHOTS;
  let server,browser,page;
  t.after(async()=>{
    try{
      await page?.close().catch(()=>{});
      await browser?.close();
    }
    finally{await server?.close();await rm(home,{recursive:true,force:true,maxRetries:5});}
  });
  if(shots&&process.env.OPENFLIX_FFMPEG)server=await startDemo();
  else{
    const app=await createApp({home,origin:null});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    server={app,url:'http://127.0.0.1:'+app.server.address().port,close:()=>app.close()};
  }
  const {app,url}=server;
  browser=await launchBrowser();
  const context=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'});
  page=await context.newPage();
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(45000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  let version,versions=0;
  const first='a'.repeat(20),second='b'.repeat(20),third='c'.repeat(20);
  // Playwright cannot fulfill redirect statuses on all engines. Use a real
  // HTTP redirect from this disposable server to verify the browser rejects it.
  const [handle]=app.server.listeners('request');
  app.server.off('request',handle);
  app.server.on('request',(req,res)=>{
    if(req.url==='/api/version'&&version==='redirect'){
      res.writeHead(302,{Location:'/wrong'}).end();
    }else handle(req,res);
  });
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin!==url||target.pathname==='/wrong'){
      errors.push('Unexpected destination');
      return route.abort();
    }
    if(target.pathname!=='/api/version')return route.continue();
    versions++;
    if(request.headers().cookie)errors.push('Version request included cookies');
    if(version==='offline')return route.abort();
    if(version==='redirect')return route.continue();
    if(version)return route.fulfill({json:{version,url:'https://example.invalid/wrong'}});
    return route.continue();
  });
  const prompt=page.getByRole('dialog',{name:'Update Openflix?'});
  const button=name=>page.getByRole('button',{name,exact:true});
  const check=async next=>{
    version=next;
    const before=versions;
    const response=page.waitForResponse(url+'/api/version');
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await response;
    assert.equal(versions,before+1);
  };
  const noPrompt=async()=>{
    await page.waitForTimeout(2200);
    assert.equal(await prompt.count(),0);
  };
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const pin=page.locator('input[name=pin]');
  await pin.fill('12');
  await pin.blur();
  await check(first);
  await noPrompt();
  assert.equal(await pin.inputValue(),'12');
  version=null;
  await pair(page,app,url);
  await page.locator('.profile-link').click();
  await button('Settings').click();
  await check(first);
  await noPrompt();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await prompt.waitFor();
  assert.equal(await button('Later').evaluate(b=>b===document.activeElement),true);
  assert.deepEqual((await new AxeBuilder({page}).include('.app-update').analyze()).violations.map(v=>v.id),[]);
  for(const width of [320,375,768,1920,1100]){
    await page.setViewportSize({width,height:720});
    assert.ok(await prompt.evaluate(d=>d.scrollWidth<=d.clientWidth+1),'Popup fits '+width);
  }
  if(shots){
    if(process.env.OPENFLIX_FFMPEG)await readyForShot(page,'.hero img,.tile img');
    else await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:join(shots,'open-films-update.png'),caret:'initial'});
  }
  await page.keyboard.press('Escape');
  await prompt.waitFor({state:'detached'});
  await check(first);
  await noPrompt();
  await page.locator('.profile-link').click();
  await button('Settings').click();
  version='offline';
  await button('Update now').click();
  await button('Try again').waitFor();
  version='redirect';
  await Promise.all([page.waitForRequest(url+'/api/version'),button('Try again').click()]);
  await button('Try again').waitFor();
  await page.getByText('Can’t reach Openflix. Check your connection and try again.').waitFor();
  version=null;
  await button('Try again').click();
  await page.getByText('Openflix is up to date.').waitFor();
  version=first;
  await button('Check for updates').click();
  await button('Update now').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{
    const video=document.createElement('video');
    video.id='playing-fixture';
    Object.defineProperty(video,'paused',{value:false,configurable:true});
    document.body.append(video);
  });
  await check(second);
  await noPrompt();
  await page.evaluate(()=>{
    const video=document.querySelector('#playing-fixture');
    delete video.paused;
    video.dispatchEvent(new Event('pause'));
    video.remove();
  });
  await prompt.waitFor();
  version='not a build';
  await button('Update now').click();
  await button('Try again').waitFor();
  await button('Later').click();
  await prompt.waitFor({state:'detached'});
  await page.locator('.profile-link').click();
  await button('Settings').click();
  version=first;
  await button('Check for updates').click();
  await button('Update now').waitFor();
  version=second;
  await button('Update now').click();
  await page.getByText('The update changed.',{exact:false}).waitFor();
  assert.equal(await page.locator('.cinema').count(),1);
  await button('Update now').click();
  await page.locator('.profiles').waitFor();
  assert.equal(await page.evaluate(()=>history.state?.profile),undefined);
  await page.goto(url+'/?tv=1');
  await page.locator('.viewer').first().waitFor();
  await check(second);
  await noPrompt();
  await check(third);
  await prompt.waitFor();
  await page.keyboard.press('ArrowRight');
  assert.ok(await button('Update now').evaluate(b=>b===document.activeElement));
  const reload=page.waitForEvent('framenavigated',frame=>frame===page.mainFrame());
  await page.keyboard.press('Enter');
  await reload;
  await page.locator('.viewer').first().waitFor();
  assert.equal(page.url(),url+'/?tv=1');
  await noPrompt();
  assert.deepEqual(errors,[]);
});
