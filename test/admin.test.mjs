import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openStore,limits} from '../lib/store.mjs';
import {notifications} from '../lib/notifications.mjs';
import {createApp} from '../server.mjs';

async function fixture(t){
  const home=await mkdtemp(join(tmpdir(),'openflix-owner-'));
  const store=openStore(home);
  t.after(async()=>{store.close();await rm(home,{recursive:true,force:true,maxRetries:4});});
  return {home,store};
}

function unlock(store,pin,who='Guest'){
  const token=store.verify(pin,'test');
  const locked=store.session(token);
  assert.equal(store.state(locked).step,'profiles');
  assert.equal(store.isOwner(locked),false);
  const grant=store.openProfile(locked,{name:who,pin:'0041',avatar:0},true);
  return {token,grant,s:store.session(token,grant)};
}

test('only setup can authorize an unlocked owner device',async t=>{
  const {store}=await fixture(t);
  assert.deepEqual(store.state(null),{step:'verify'});
  assert.equal(store.get('SELECT count(*) n FROM households').n,0);
  assert.throws(()=>store.invite(' oWnEr '),/reserved/);
  const first=store.setup(),second=store.setup();
  assert.match(second,/^\d{8}$/);
  if(first!==second)assert.throws(()=>store.verify(first,'test'),{status:403});
  const {token,s}=unlock(store,second,'Host');
  assert.throws(()=>store.verify(second,'test'),{status:403});
  assert.equal(store.get('SELECT count(*) n FROM setup_pins').n,0);
  assert.equal(store.state(s).owner,true);
  assert.equal(store.isOwner(store.session(token,'invalid')),false);
  assert.equal(store.state(store.session(token)).canCreateProfile,false);
  assert.throws(()=>store.openProfile(store.session(token),{name:'Second',pin:'2345',avatar:1},true),{status:403});
  assert.throws(()=>store.issuePin(s.household),{status:403});
  assert.throws(()=>store.pairDevice(s.household),{status:403});
  const guest=unlock(store,store.invite('Visitors'),'Owner');
  assert.equal(store.state(guest.s).step,'home');
  assert.equal(store.isOwner({...guest.s,owner:true}),false);
  assert.deepEqual(store.state(guest.s).limits,limits);
  store.run('UPDATE devices SET idle=0 WHERE token=?',s.token);
  assert.equal(store.isOwner(s),false);
  const grant=store.openProfile(store.session(token),{id:s.active,pin:'0041'});
  const unlocked=store.session(token,grant);
  assert.equal(store.isOwner(unlocked),true);
  assert.equal(store.isOwner(s),false,'old grant remains invalid after unlock');
  store.revoke('Owner');
  assert.equal(store.isOwner(unlocked),false);
  assert.equal(store.session(token,grant),undefined);
  assert.equal(store.get('SELECT count(*) n FROM owner_devices').n,0);
});

test('expired setup codes cannot sign in, and a redirected CLI cannot issue a PIN',async t=>{
  const {store,home}=await fixture(t);
  const pin=store.setup();
  store.run('UPDATE invitations SET expiry=0');
  assert.throws(()=>store.verify(pin,'test'),{status:403});
  store.prune();
  assert.equal(store.get('SELECT count(*) n FROM setup_pins').n,0);
  for(const args of [['setup'],['invite','Guest']]){
    const result=spawnSync(process.execPath,[fileURLToPath(new URL('../owner.mjs',import.meta.url)),...args],{
      env:{...process.env,OPENFLIX_HOME:home},encoding:'utf8',timeout:15000});
    assert.equal(result.status,1);
    assert.match(result.stderr,/interactive terminal/);
    assert.equal(result.stdout,'');
    assert.equal(store.get('SELECT count(*) n FROM invitations').n,0);
  }
});

test('in-app notifications work without an email address and stay inside their intended household',async t=>{
  const {store}=await fixture(t);
  const mail=notifications(store);
  const guest=unlock(store,store.invite('Visitors'));
  const other=unlock(store,store.invite('Another account'));
  assert.equal(mail.audience().find(row=>row.id===guest.s.household).email,'');
  const delivery=mail.publish('New in the library','A new episode is ready.',[guest.s.household]);
  assert.equal(mail.inbox(guest.s).items[0].id,delivery.id);
  assert.deepEqual(mail.inbox(other.s).items,[]);
  assert.throws(()=>mail.read(other.s,delivery.id),{status:404});
  assert.throws(()=>mail.register(store.session(guest.token),'guest@example.org'),{status:403});
  mail.register(guest.s,'guest@example.org');
  assert.equal(store.state(guest.s).step,'home');
  assert.throws(()=>mail.register(guest.s,'other@example.org'),{status:409});
});

test('owner APIs require the unlocked profile on the paired device, including after a refresh',async t=>{
  const home=await mkdtemp(join(tmpdir(),'openflix-owner-http-'));
  let app;
  t.after(async()=>{await app?.close();await rm(home,{recursive:true,force:true,maxRetries:4});});
  app=await createApp({home,origin:null});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+app.server.address().port;
  function browser(){
    const jar=new Map();
    return async (path,body,status=200,from=origin)=>{
      const headers={origin:from,'x-openflix':'1','content-type':'application/json',
        cookie:[...jar.values()].join('; ')};
      const response=await fetch(origin+'/api/'+path,{headers,
        ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
      assert.equal(response.status,status,path);
      for(const header of response.headers.getSetCookie()){
        assert.match(header,/HttpOnly; SameSite=Strict/);
        jar.set(header.split('=')[0],header.split(';')[0]);
      }
      return response.json();
    };
  }
  const owner=browser(),guest=browser();
  const profile={name:'Owner',avatar:0,pin:'9012'};
  const pin=app.store.setup();
  await owner('verify',{pin},403,'https://elsewhere.example.org');
  assert.equal((await owner('verify',{pin})).step,'profiles');
  await owner('email-access',null,401);
  const viewer=await owner('profiles',profile);
  assert.equal(viewer.owner,true);
  assert.equal((await owner('state')).active,viewer.active);
  assert.deepEqual((await owner('email-access')).guests,[]);
  const guestPin=app.store.invite('Family');
  await guest('verify',{pin:guestPin,owner:true});
  const visitor=await guest('profiles',{...profile,owner:true});
  assert.equal(visitor.owner,false);
  for(const path of ['email-access','owner/sources','owner/activity','owner/audience','owner/storage'])
    await guest(path,null,403);
  await guest('email-access/grant',{viewer:visitor.active,email:'viewer@example.org',owner:true},403);
  assert.deepEqual((await owner('email-access')).guests,[]);
  assert.equal((await owner('lock',{viewer:viewer.active})).canCreateProfile,false);
  await owner('profiles',{...profile,name:'Another'},403);
  await owner('email-access',null,401);
  await owner('unlock',{id:viewer.active,pin:profile.pin});
  assert.deepEqual((await owner('email-access')).guests,[]);
  app.store.revoke('Owner');
  await owner('email-access',null,401);
});
