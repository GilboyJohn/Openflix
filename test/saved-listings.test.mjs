import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {buildIndex} from '../lib/tmdb.mjs';

test('catalog saves and ratings resolve only the unlocked profile’s own listings',async t=>{
  const home=await mkdtemp(join(tmpdir(),'openflix-saved-'));
  let app;
  t.after(async()=>{
    await app?.close();
    await rm(home,{recursive:true,force:true,maxRetries:3});
  });
  await writeFile(join(home,'providers.json'),JSON.stringify({version:1,updated:'2026-12-24',items:[
    {id:'Q17',kind:'movie',title:'Harbor Light',year:'2025',providers:['netflix']},
    {id:'tt0000007',kind:'series',title:'Island Rain',providers:['apple']}
  ]}));
  await buildIndex(join(home,'tmdb.sqlite'),'2026-12-24',{
    minimum:[1,1],links:async()=>[],
    source:kind=>kind==='movie'?[{id:24,original_title:'Daybreak'}]:[{id:24,original_name:'Nightfall'}]
  });
  // This file's local ID also occurs in the movie directory for an unrelated show.
  app=await createApp({home,origin:'',tmdb:true,library:[
    {id:'tt0000007',title:'Local movie',tmdbId:24,source:join(home,'sample.mp4')}
  ]});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  const origin='http://127.0.0.1:'+app.server.address().port;
  const cookies=new Map();
  async function post(path,data,status=200){
    const res=await fetch(origin+'/api/'+path,{method:'POST',headers:{
      origin,'x-openflix':'1','content-type':'application/json',
      cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')
    },body:JSON.stringify(data)});
    assert.equal(res.status,status,path);
    for(const value of res.headers.getSetCookie()){
      const [key,token]=value.split(';')[0].split('=');
      if(token)cookies.set(key,token);else cookies.delete(key);
    }
    return res.json();
  }
  const movie='catalog:Q17',series='catalog:tt0000007',local='tt0000007',tmdb='catalog:db-m-24';
  const ids=[movie,series,tmdb];
  const resolve=async viewer=>(await post('saved-listings',{viewer,ids})).results;
  await post('saved-listings',{ids},401);
  await post('verify',{pin:app.store.invite('Family')});
  await post('saved-listings',{ids},401);
  const {active:viewer}=await post('profiles',{name:'River',pin:'0420',avatar:1});
  for(const id of ['Q17','catalog:Q9999','catalog:db-m-024','catalog:custom-'+'a'.repeat(32),null,{id:movie}]){
    await post('list',{viewer,id,saved:true},400);
    await post('like',{viewer,id,liked:true},400);
  }
  for(const batch of [null,[],movie,[local],[movie,null],[{}],['catalog:custom-'+'a'.repeat(32)],Array(49).fill(movie)])
    await post('saved-listings',{viewer,ids:batch},400);
  await post('list',{viewer,id:movie,saved:1},400);
  await post('like',{viewer,id:movie,liked:false,rating:'love'},400);
  assert.deepEqual(await resolve(viewer),[]);
  await post('list',{viewer,id:local,saved:true});
  assert.deepEqual(await resolve(viewer),[]);
  await post('request',{viewer,id:'Q17',want:true});
  await post('list',{viewer,id:movie,saved:true,title:'Supplied title',source:'untrusted'});
  await post('like',{viewer,id:series,liked:true,rating:'love'});
  const state=await post('list',{viewer,id:tmdb,saved:true});
  assert.deepEqual(new Set(state.list),new Set([movie,local,tmdb]));
  assert.deepEqual(state.likes,[series]);
  assert.equal(state.ratings[series],'love');
  const rows=await resolve(viewer);
  assert.deepEqual(rows.map(r=>[r.id,r.title,r.requested,r.playableId]),[
    ['Q17','Harbor Light',true,undefined],['tt0000007','Island Rain',false,undefined],
    ['db-m-24','Daybreak',false,local]
  ]);
  assert.ok(rows.every(r=>r.description&&!r.source));
  const batch=await post('saved-listings',{viewer,ids:[series,...Array(47).fill(movie)]});
  assert.deepEqual(batch.results.map(r=>r.id),['tt0000007','Q17']);
  const {active:sibling}=await post('profiles',{name:'Lake',pin:'0951',avatar:2});
  await post('saved-listings',{viewer,ids},409);
  await post('like',{viewer,id:movie,liked:true},409);
  await post('list',{viewer,id:movie,saved:false},409);
  assert.deepEqual(await resolve(sibling),[]);
  await post('like',{viewer:sibling,id:movie,liked:true});
  assert.deepEqual((await resolve(sibling)).map(r=>[r.id,r.requested]),[['Q17',false]]);
  await post('unlock',{id:viewer,pin:'0420'});
  assert.deepEqual(await resolve(viewer),rows);
  await post('list',{viewer,id:movie,saved:false});
  await post('like',{viewer,id:series,liked:false,rating:'dislike'});
  assert.deepEqual((await resolve(viewer)).map(r=>r.id),['db-m-24']);
});
