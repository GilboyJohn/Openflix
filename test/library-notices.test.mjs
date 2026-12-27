import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadLibrary} from '../lib/library.mjs';
import {openStore} from '../lib/store.mjs';
import {notifications} from '../lib/notifications.mjs';
import {preferences} from '../lib/preferences.mjs';

const film={id:'db-m-42',kind:'movie',title:'First Light',year:''};
const show={id:'db-s-42',kind:'series',title:'The Harbor',year:''};
const copy={id:'film',title:'Local film',source:join(tmpdir(),'film.mp4'),tmdbId:42};
const series={id:'show',title:'Local series',tmdbId:42,
  episodes:[{id:'pilot',season:1,episode:1,source:join(tmpdir(),'pilot.mp4')}]};

test('TMDB tags match translated movies and shows independently, rejecting duplicates and malformed keys',()=>{
  const library=loadLibrary(tmpdir(),[copy,series]);
  const matches=library.matchResults([film,show,{...film,kind:'series'},{...show,kind:'movie'},
    {...film,id:'db-m-042',title:copy.title},{...film,id:'db-m-100',title:copy.title}]);
  assert.deepEqual(matches.map(r=>r.playableId),['film','show',undefined,undefined,undefined,undefined]);
  const duplicate=loadLibrary(tmpdir(),[copy,{...copy,id:'duplicate',title:film.title}]);
  assert.equal(duplicate.matchResults([film])[0].playableId,undefined);
});

test('TMDB title fallback requires one untagged file and one compatible listing',()=>{
  const local={...copy,tmdbId:undefined,title:'First-Light',year:2021};
  const library=loadLibrary(tmpdir(),[local]);
  assert.equal(library.matchResults([film])[0].playableId,local.id);
  for(const wrong of [{...film,year:'1970'},{...film,ambiguous:true},{...show,title:film.title}])
    assert.equal(library.matchResults([wrong])[0].playableId,undefined);
  assert.ok(library.matchResults([film,{...film,id:'db-m-8'}]).every(r=>!r.playableId));
  for(const tag of [{tmdbId:12},{imdb:'tt1234567'},{wikidata:'Q12'}])
    assert.equal(loadLibrary(tmpdir(),[{...local,...tag}]).matchResults([film])[0].playableId,undefined);
  const duplicate=loadLibrary(tmpdir(),[local,{...local,id:'duplicate'}]);
  assert.equal(duplicate.matchResults([film])[0].playableId,undefined);
});

async function setup(t){
  const home=await mkdtemp(join(tmpdir(),'openflix-notices-'));
  const store=openStore(home);
  t.after(async()=>{store.close();await rm(home,{recursive:true,force:true,maxRetries:5});});
  const prefs=preferences(store),mail=notifications(store);
  const ownerToken=store.verify(store.setup(),'host');
  const token=store.verify(store.invite('Test family'),'guest');
  function unlock(device,name){
    const grant=store.openProfile(store.session(device),{name,pin:'0041',avatar:0},true);
    return store.session(device,grant);
  }
  return {prefs,mail,owner:unlock(ownerToken,'Host'),viewer:unlock(token,'River'),sibling:()=>unlock(token,'Lake')};
}

test('only an unlocked owner sees incoming requests, and availability receipts stay private',async t=>{
  const {mail,prefs,owner,viewer,sibling}=await setup(t);
  prefs.request(viewer.active,show,true);
  prefs.request(viewer.active,show,true);
  mail.reconcileRequests(loadLibrary(tmpdir(),[copy]));
  const [receipt]=mail.inbox(viewer,true).items;
  assert.equal(receipt.kind,'request');
  assert.deepEqual(mail.inbox(owner).items,[]);
  const [incoming]=mail.inbox(owner,true).items;
  assert.equal(incoming.kind,'incoming');
  assert.throws(()=>mail.read(viewer,incoming.id,true),/unavailable/);
  mail.read(owner,incoming.id,true);
  assert.equal(mail.inbox(owner,true).items[0].unread,false);
  assert.equal(mail.inbox(viewer).items[0].unread,true);
  const lib=loadLibrary(tmpdir(),[copy,series]);
  mail.reconcileRequests(lib);
  mail.reconcileRequests(lib);
  const rows=mail.inbox(viewer).items;
  assert.equal(rows.length,2);
  assert.equal(rows.find(x=>x.kind==='ready').playableId,series.id);
  assert.equal(mail.read(viewer,receipt.id).items.find(x=>x.kind==='request').unread,false);
  const other=sibling();
  assert.deepEqual(mail.inbox(other,true).items,[]);
  assert.throws(()=>mail.read(other,receipt.id),/unavailable/);
  prefs.request(viewer.active,show,false);
  assert.deepEqual(mail.inbox(owner,true).items,[]);
});

test('series reminders ignore repeated scans, disconnected drives and other profiles',async t=>{
  const {mail,viewer,owner}=await setup(t);
  const byId=new Map([[series.id,series],[copy.id,copy]]);
  const on={id:series.id,enabled:true};
  assert.throws(()=>mail.reminder(viewer,{id:copy.id,enabled:true},byId),/Choose a series/);
  assert.throws(()=>mail.reminder(viewer,{id:series.id,enabled:'yes'},byId),/setting/);
  mail.reminder(viewer,on,byId);
  mail.reconcileReminders(byId);
  assert.deepEqual(mail.inbox(viewer).items,[]);
  byId.set(series.id,{...series,episodes:[...series.episodes,{id:'next'}]});
  mail.reminder(viewer,on,byId);
  mail.reconcileReminders(byId);
  mail.reconcileReminders(new Map());
  mail.reconcileReminders(byId);
  const messages=mail.inbox(viewer).items;
  assert.equal(messages.length,1);
  assert.equal(messages[0].kind,'episode');
  assert.equal(mail.read(viewer,messages[0].id).items[0].unread,false);
  assert.deepEqual(mail.inbox(owner,true).items,[]);
  assert.deepEqual(mail.reminders(viewer.active),[series.id]);
  mail.reminder(viewer,{...on,enabled:false},new Map());
  assert.deepEqual(mail.inbox(viewer).items,[]);
});
