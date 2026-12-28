import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {pair,launchBrowser,readyForShot} from './session.mjs';
import {buildIndex} from '../lib/tmdb.mjs';
import {startDemo} from '../tools/demo.mjs';

const shotDir=process.env.OPENFLIX_SCREENSHOTS;
const demo=!!process.env.OPENFLIX_FFMPEG;
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
async function launch(t,{useDemo=false,index=false,desktop=false,reducedMotion='reduce'}={}){
  const errors=[];
  const home=await mkdtemp(join(tmpdir(),'openflix-titles-'));
  let server,browser,page;
  t.after(async()=>{
    try{
      await page?.close().catch(()=>{});
      await browser?.close();
    }
    finally{
      await server?.close();
      await rm(home,{recursive:true,force:true,maxRetries:5});
    }
  });
  if(useDemo)server=await startDemo();
  else{
    if(index)await buildIndex(join(home,'tmdb.sqlite'),'2026-12-24',{
      minimum:[1,1],links:async()=>[],
      source:kind=>kind==='movie'?[{id:42,original_title:'Northern Sky'}]:[{id:42,original_name:'Harbor Walk'}]
    });
    const sample={year:2026,genre:'Animation',source:join(home,'sample.mp4')};
    const app=await createApp({home,origin:null,tmdb:index,library:[
      {...sample,id:'spring',title:'Spring',year:2019,tmdbId:42},
      {id:'caminandes',title:'Caminandes',episodes:[
        {...sample,id:'llama-drama',title:'Llama Drama',season:1,episode:1},
        {...sample,id:'gran-dillama',title:'Gran Dillama',season:1,episode:2}]}
    ]});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    server={app,url:'http://127.0.0.1:'+app.server.address().port,close:()=>app.close()};
  }
  browser=await launchBrowser();
  const viewport=desktop?{width:1366,height:940}:{width:390,height:844};
  page=await browser.newPage({viewport,hasTouch:!desktop,isMobile:!desktop,reducedMotion});
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('frameattached',()=>errors.push('Unexpected frame'));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===server.url)return route.continue();
    errors.push('Unexpected network request');
    return route.abort();
  });
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text().slice(0,130));});
  try{await pair(page,server.app,server.url);}
  catch(e){console.error(errors);throw e;}
  return {page,errors,app:server.app};
}

async function capture(page,name){
  if(!demo||!shotDir)return;
  await readyForShot(page,'dialog.mobile-detail img');
  await page.screenshot({path:join(shotDir,name+'.png'),caret:'initial'});
}

test('title tabs animate only when motion is enabled',async t=>{
  const {page,errors}=await launch(t,{useDemo:demo,reducedMotion:'no-preference'});
  await page.locator('.tile[data-title-id="spring"]').first().click();
  const detail=page.locator('dialog.mobile-detail');
  await button(detail,'My List').click();
  const activeIcon=detail.locator('.title-tools [data-save-title][aria-pressed=true] svg').first();
  const tab=detail.locator('.title-tabs [aria-selected=true]').first();
  assert.equal(await tab.evaluate(el=>getComputedStyle(el,'::before').animationName),'title-tab-in');
  assert.notEqual(await activeIcon.evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
  // The device allows motion. The viewer can still turn it off in Openflix.
  await button(detail,'Back').click();
  await button(page,'My Openflix').click();
  await page.locator('.my-profile').click();
  await button(page,'Settings').click();
  await button(page,'Appearance').click();
  await page.getByLabel('Interface motion').selectOption('reduce');
  await button(page,'Save changes').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await button(page,'Home').click();
  await page.locator('.tile[data-title-id="spring"]').first().click();
  assert.equal(await tab.evaluate(el=>getComputedStyle(el,'::before').animationName),'none');
  // tokens.css keeps a minimal duration for transition event listeners.
  // Verify the saved icon itself stays at its natural size.
  assert.equal(await activeIcon.evaluate(el=>getComputedStyle(el).transform),'none');
  assert.deepEqual(errors,[]);
});

test('mobile title actions, accessible tabs, reminders and downloads',{timeout:180000},async t=>{
  const {page,errors}=await launch(t,{useDemo:demo});
  const detail=page.locator('dialog.mobile-detail');
  const action=name=>button(detail,name);
  try{
    await page.locator('.open-feature').click({position:{x:80,y:80}});
    await action('Back').click();
    await page.locator('.tile[data-title-id="spring"]').first().click();
    await detail.waitFor();
    await capture(page,'spring-movie');
    await action('My List').click();
    await detail.locator('[data-save-title][aria-pressed=true]').waitFor();
    const tab=detail.locator('.title-tabs [aria-selected=true]').first();
    assert.equal(await tab.evaluate(el=>getComputedStyle(el,'::before').animationName),'none');
    const saved=detail.locator('.title-tools [data-save-title][aria-pressed=true] svg').first();
    assert.equal(await saved.evaluate(el=>getComputedStyle(el).transform),'none');
    await capture(page,'spring-my-list');
    await action('Rate').click();
    await button(page,'Love this').click();
    await detail.locator('[data-rate-title][aria-pressed=true]').waitFor();
    await detail.getByRole('tab',{name:'Collection'}).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await detail.getByRole('tab',{name:'More Like This'}).getAttribute('aria-selected'),'true');
    await action('Back').click();
    await page.locator('.tile[data-title-id=caminandes]').first().click();
    await detail.locator('.title-episode').first().waitFor();
    await capture(page,'caminandes-episodes');
    for(const width of [320,375,768,390]){
      await page.setViewportSize({width,height:844});
      assert.ok(await detail.evaluate(d=>d.scrollWidth<=d.clientWidth+1),'No horizontal overflow at '+width);
      assert.ok(await detail.evaluate(d=>{
        const rect=s=>d.querySelector(s).getBoundingClientRect();
        return rect('.title-platform').bottom<=rect('h2').top&&rect('.detail-back').bottom<=rect('.title-backbar').bottom;
      }),'Keep the Back button, label and heading separate at '+width);
    }
    await action('Set Reminders').click();
    await detail.locator('.title-reminder[aria-pressed=true]').waitFor();
    await action('Download all episodes in season 1').click();
    await button(page.getByRole('dialog',{name:'Download season 1?'}),'Cancel').click();
    await detail.getByRole('tab',{name:'Trailers & More'}).click();
    await detail.getByRole('tab',{name:'Episodes'}).click();
    await page.keyboard.press('Escape');
    await detail.waitFor({state:'detached'});
    await page.locator('.tile[data-title-id=caminandes]').first().click();
    assert.equal(await detail.locator('.title-reminder').getAttribute('aria-pressed'),'true');
    if(demo){
      await action('Download all episodes in season 1').click();
      await button(page,'Download all').click();
      await button(page,'Done').waitFor({timeout:60000});
      await button(page,'Done').click();
      await action('Play Gran Dillama').click();
      await page.waitForFunction(()=>[...document.querySelectorAll('video')].some(v=>v.currentTime>0&&!v.paused&&v.currentSrc.includes('/media/gran-dillama')));
      await button(page,'Exit player').click();
      await page.locator('dialog.player').waitFor({state:'detached'});
      await action('Back').click();
      await detail.waitFor({state:'detached'});
    }
    assert.deepEqual(errors,[]);
  }catch(e){
    if(shotDir)await page.screenshot({path:join(shotDir,'debug.png')});
    console.error(errors,(await page.locator('body').innerText()).slice(-570));
    throw e;
  }
});

test('desktop library opens a series and restores focus after closing',async t=>{
  const {page,errors}=await launch(t,{useDemo:demo,desktop:true});
  const series=page.locator('.tile[data-title-id=caminandes]').first();
  await series.waitFor();
  if(demo&&shotDir){
    await readyForShot(page,'.hero img,.tile img');
    await page.waitForFunction(()=>[...document.querySelectorAll('.hero img,.tile img')].every(i=>i.complete&&i.naturalWidth));
    // Keep the demo preview available at its original URL for existing links.
    await page.screenshot({path:join(shotDir,'preview.jpg'),quality:92,caret:'initial'});
  }
  await series.focus();
  await page.keyboard.press('Enter');
  const detail=page.locator('dialog.detail');
  await detail.waitFor();
  assert.equal(await detail.locator('.episode').count(),2);
  await page.keyboard.press('Escape');
  await detail.waitFor({state:'detached'});
  assert.ok(await series.evaluate(el=>el===document.activeElement));
  assert.deepEqual(errors,[]);
});

test('catalog-only results can be saved and requested without offering playback',async t=>{
  const {page,errors}=await launch(t,{index:true});
  try{
    await page.locator('.mobile-dock').getByRole('button',{name:'Search'}).click();
    await page.getByRole('searchbox').fill('42');
    await page.locator('.mobile-search-list').getByText('Harbor Walk',{exact:true}).first().click();
    const detail=page.locator('dialog.mobile-detail');
    await detail.waitFor();
    assert.equal(await detail.locator('.detail-play,.download-button,iframe').count(),0);
    await button(detail,'Request Harbor Walk').click();
    await button(detail,'Cancel request for Harbor Walk').waitFor();
    await button(detail,'My List').click();
    await detail.locator('[data-save-title][aria-pressed=true]').waitFor();
    await button(detail,'Back').click();
    await page.locator('.mobile-dock').getByRole('button',{name:'My Openflix'}).click();
    await page.locator('.my-openflix').getByRole('button',{name:'Harbor Walk',exact:true}).click();
    await button(detail,'Cancel request for Harbor Walk').waitFor();
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(errors,(await page.locator('body').innerText()).slice(-570));
    throw e;
  }
});
