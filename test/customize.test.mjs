import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPresentation } from '../lib/web-release.mjs';
import { presentation, serverSettings } from '../lib/config.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createCache } from '../lib/cache.mjs';

test('host configuration validates ranges and respects an explicit free space setting',()=>{
  const env={OPENFLIX_SCAN_SECONDS:'20',OPENFLIX_RESERVE_GIB:'0',OPENFLIX_TRANSFERS:'4'};
  assert.equal(serverSettings(env).scanSeconds,20);
  assert.equal(serverSettings(env).cacheOptions.minFreeBytes,0);
  assert.equal(serverSettings(env).cacheOptions.maxConcurrent,4);
  assert.equal(serverSettings({}).cacheOptions.retentionDays,90);
  for(const [key,value] of Object.entries({CACHE_DAYS:'0',SCAN_SECONDS:'1',TRANSFERS:'99',MAX_FILE_GIB:'0.2',RESERVE_GIB:'NaN'}))
    assert.throws(()=>serverSettings({['OPENFLIX_'+key]:value}),/must be a whole number/);
});

test('custom retention applies when the cache first prepares a file',async t=>{
  const home=await mkdtemp(join(tmpdir(),'openflix-retention-'));
  let clock=Date.now();
  const entry={id:'valley',source:join(home,'valley.mp4')};
  await writeFile(entry.source,'0000ftypisom0000abcdef0123456789');
  const cache=await createCache({dir:join(home,'cache'),retentionDays:2,now:()=>clock});
  t.after(async()=>{await cache.close();await rm(home,{recursive:true,force:true,maxRetries:4});});
  await cache.start(entry);
  let data;
  for(let i=0;i<100;i++){
    data=await cache.status(entry);
    if(data.state==='ready')break;
    await wait(15);
  }
  assert.equal(data.expiresAt,clock+2*86400000);
  clock=data.expiresAt;
  assert.notEqual((await cache.status(entry)).state,'ready');
});

test('installation appearance affects both entry pages and PWA without interpreting markup',()=>{
  const settings=presentation({OPENFLIX_NAME:'A & <b>"$&"',OPENFLIX_ACCENT:'orchid'});
  const files=new Map([['index.html','<title>Openflix</title></head>'],
    ['offline.html','<title>Downloads · Openflix</title></head>'],['manifest.webmanifest','{}']]);
  applyPresentation(files,settings);
  for(const key of ['index.html','offline.html']){
    const value=files.get(key).toString();
    assert.ok(value.includes('A &amp; &lt;b&gt;&quot;$&amp;&quot;'));
    assert.doesNotMatch(value,/<b>/);
    assert.match(value,/orchid/);
  }
  assert.equal(JSON.parse(files.get('manifest.webmanifest')).name,settings.name);
  assert.throws(()=>presentation({OPENFLIX_ACCENT:'red;'}),/OPENFLIX_ACCENT/);
  assert.throws(()=>presentation({OPENFLIX_NAME:'a'.repeat(25)}),/OPENFLIX_NAME/);
});
