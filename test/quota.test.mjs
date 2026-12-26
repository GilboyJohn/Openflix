import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

// The test runner runs this file in its own process, just like a new server.
Object.assign(process.env,{
  OPENFLIX_DEVICE_LIMIT:'1', OPENFLIX_PROFILE_LIMIT:'1',
  OPENFLIX_MOVIE_LIMIT:'1', OPENFLIX_SERIES_LIMIT:'2'
});
const {openStore,limits}=await import('../lib/store.mjs');
const {createQuota}=await import('../lib/quota.mjs');

async function fixture(t){
  const home=await mkdtemp(join(tmpdir(),'openflix-quota-'));
  const store=openStore(home);
  t.after(async()=>{store.close();await rm(home,{recursive:true,force:true,maxRetries:4});});
  return store;
}

function joinHousehold(store,name){
  const token=store.verify(store.invite(name),'test');
  const grant=store.openProfile(store.session(token),{name:'Viewer',pin:'0001',avatar:23},true);
  return store.session(token,grant);
}

test('device and profile limits are enforced per household without consuming a blocked invitation',async t=>{
  const store=await fixture(t);
  const guest=joinHousehold(store,'House One');
  assert.deepEqual(limits,{devices:1,profiles:1,movies:1,shows:2});
  assert.deepEqual(store.state(guest).limits,limits);
  assert.throws(()=>store.picture(guest,24),{status:400});
  assert.throws(()=>store.openProfile(guest,{name:'Extra',pin:'5012',avatar:0},true),{status:409});
  const pin=store.invite('House One');
  assert.throws(()=>store.verify(pin,'test'),{status:409});
  const other=joinHousehold(store,'House Two');
  assert.throws(()=>store.openProfile(other,{id:guest.active,pin:'0001'}),{status:403});
  store.unlink('House One',store.devices('House One')[0].id);
  const paired=store.session(store.verify(pin,'test'));
  assert.equal(paired.household,guest.household);
  assert.equal(store.state(paired).canCreateProfile,false);
});

test('movie and series limits are independent and shared files still require a profile claim',async t=>{
  const store=await fixture(t);
  const profile=joinHousehold(store,'Library A').active;
  const second=joinHousehold(store,'Library B').active;
  const parents=new Map([['film','film'],['next','next'],['e1','show'],['e2','show'],['e3','more'],['e4','extra']]);
  const media=new Map([...parents.keys()].map(id=>[id,{id}]));
  const catalog=[...new Set(parents.values())].map(id=>({id,title:id,kind:media.has(id)?'movie':'series'}));
  const cached=new Set();
  const cache={
    keyOf:item=>item.id,
    snapshot:key=>({state:cached.has(key)?'ready':'missing',expiresAt:Date.now()+60000}),
    start(item,reserve){reserve(item.id,!cached.has(item.id));cached.add(item.id);},
    status(item){return this.snapshot(item.id);},
    discard(key,unused){if(unused())cached.delete(key);}
  };
  const library={media,parents,catalog};
  const quota=createQuota(store,cache,()=>library);
  const own=quota.forProfile(profile);
  const other=quota.forProfile(second);
  for(const id of ['film','e1','e2','e3'])own.start(media.get(id));
  const state=quota.list(profile);
  assert.deepEqual(state.limits,{movies:1,shows:2});
  assert.equal(state.movies,1);
  assert.equal(state.shows,2);
  assert.equal(state.items.find(item=>item.id==='show').episodes,2);
  for(const id of ['next','e4'])assert.throws(()=>own.start(media.get(id)),{status:409});
  const film=media.get('film');
  assert.equal((await other.status(film)).state,'missing');
  other.start(film);
  await quota.release(profile,'film');
  own.start(media.get('next'));
  assert.equal((await other.status(film)).state,'ready');
  assert.equal((await own.status(film)).state,'missing');
  await quota.release(second,'film');
  assert.equal(cached.has('film'),false);
});

test('invalid limits stop startup before opening storage',()=>{
  const url=new URL('../lib/store.mjs',import.meta.url).href;
  for(const [key,value] of [['PROFILE','0'],['DEVICE','NaN'],['SERIES','10001'],['MOVIE','1.5']]){
    const name='OPENFLIX_'+key+'_LIMIT';
    const result=spawnSync(process.execPath,['--input-type=module','-e','import '+JSON.stringify(url)],{
      env:{...process.env,[name]:value},encoding:'utf8',timeout:15000});
    assert.equal(result.status,1);
    assert.ok(result.stderr.includes(name+' must be a whole number'));
  }
});
