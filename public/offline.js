import {el,btn,box,modal,pinForm,avatar,wordmark,root,icon,tv,connectionMessage,failureText,loadingNote,finishIntro} from './ui.js';
import {attachControls} from './player.js';

const smallNotice=()=>{const note=loadingNote();note.className='download-notice';return note;};
const day=86400000, chunkBytes=1024*1024, titleLimit=5;
const supported=()=>!tv&&window.isSecureContext&&window.indexedDB&&crypto.subtle&&navigator.serviceWorker;
const needed='Use the installed Openflix web app or a browser that supports offline downloads over HTTPS.';
const size=n=>(n/1048576).toFixed(1)+' MB';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const id=()=>Array.from(random(16),b=>b.toString(16).padStart(2,'0')).join('');
const encode=value=>new TextEncoder().encode(value);
const decode=value=>new TextDecoder().decode(value);
let database, access, pendingUnlock, playing, saving, capturing, offline=false, pendingSave=Promise.resolve();
export const offlineBusy=()=>Boolean(offline||saving||playing?.dialog.open);

// The browser accounts for this origin's downloads, cache and other data.
// Its quota is specific to Openflix and may differ from physical free space.
async function storageEstimate(){
  try{
    const {usage,quota}=await navigator.storage.estimate();
    if(Number.isFinite(usage)&&usage>=0){
      const available=Number.isFinite(quota)&&quota>=0?Math.max(0,quota-usage):null;
      return {usage,available};
    }
  }catch{/* Storage estimates can be disabled independently of downloads. */}
  return null;
}
function storageSize(bytes){
  const units=['B','KB','MB','GB','TB'];
  let i=0;
  while(bytes>=1024&&i<units.length-1){bytes/=1024;i++;}
  return Number(bytes.toFixed(1))+' '+units[i];
}
async function refreshStorage(section){
  const estimate=await storageEstimate();
  const used=estimate?.usage??Number(section.dataset.downloaded);
  const available=estimate?.available;
  const usageText=Number.isFinite(used)?storageSize(used):'Unavailable';
  const freeText=available==null?'Unavailable':storageSize(available);
  const capacity=available==null?0:used+available;
  section.replaceChildren(box('storage-heading',el('strong',{},'Device storage'),estimate&&el('span',{},'Browser estimate')));
  if(capacity>0)section.append(el('meter',{
    min:0,max:capacity,value:used,'aria-label':'Openflix storage used',
    'aria-valuetext':usageText+' used, '+freeText+' available to Openflix'
  }));
  section.append(box('storage-values',
    box('storage-used',el('span',{},estimate?'Used by Openflix':'Downloads'),el('strong',{},usageText)),
    box('storage-free',el('span',{},'Available to Openflix'),el('strong',{},freeText))));
}
function storageSummary(downloaded){
  const section=el('section',{cls:'storage-summary','data-downloaded':downloaded});
  refreshStorage(section);
  return section;
}

function db(){
  if(!database)database=new Promise((resolve,reject)=>{
    const opening=indexedDB.open('openflix-downloads',1);
    opening.onupgradeneeded=()=>{
      for(const name of ['profiles','copies','pieces'])opening.result.createObjectStore(name);
    };
    opening.onsuccess=()=>resolve(opening.result);
    opening.onerror=()=>reject(opening.error);
  });
  return database;
}
async function data(store,mode,run){
  const connection=await db();
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction(store,mode);
    const request=run(tx.objectStore(store));
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(tx.error||Error('Could not save to this device.'));
  });
}
const get=(s,k)=>data(s,'readonly',store=>store.get(k));
const all=s=>data(s,'readonly',store=>store.getAll());
const put=(s,k,v)=>data(s,'readwrite',store=>store.put(v,k));
async function removeWhere(test,dropProfile){
  const connection=await db();
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction(['profiles','copies','pieces'],'readwrite');
    const rows=tx.objectStore('copies');
    const copies=rows.getAll();
    copies.onsuccess=()=>{
      for(const row of copies.result.filter(test)){
        rows.delete(row.copy);
        tx.objectStore('pieces').delete(IDBKeyRange.bound([row.copy,0],[row.copy,Number.MAX_SAFE_INTEGER]));
      }
    };
    if(dropProfile){
      const profiles=tx.objectStore('profiles');
      const list=profiles.getAll();
      list.onsuccess=()=>{for(const p of list.result.filter(dropProfile))profiles.delete(p.profile);};
    }
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
const expired=row=>!Number.isSafeInteger(row.expiresAt)||row.expiresAt<=Date.now()||
  (row.pending&&row.updated<Date.now()-3600000);
const cleanup=()=>removeWhere(expired,p=>p.pairedUntil<=Date.now());
export async function purgeOffline(titleId,profileId){
  const session=access;
  if(session&&session.profile===profileId&&supported())
    await removeWhere(row=>owner(row)===owner(session)&&row.titleId===titleId);
}

// One per-profile non-exportable device secret and random salt, persisted in
// IndexedDB. Keep PIN-derived AES keys exclusively in this tab's memory.
async function derive(pin,p){
  const material=await crypto.subtle.sign('HMAC',p.secret,encode(pin));
  const base=await crypto.subtle.importKey('raw',material,'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:p.salt,iterations:600000,hash:'SHA-256'},
    base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(key,bytes,context){
  const iv=random(12);
  const buffer=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(context)},key,bytes);
  return {iv,buffer};
}
const unseal=(key,{iv,buffer},context)=>crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encode(context)},key,buffer);
const owner=p=>[p.profile,p.deviceId,p.accountId,p.pairedUntil].join('/');
const binding=(row,part)=>[owner(row),row.copy,row.titleId,row.media,row.bytes,row.expiresAt,part].join('/');
async function unlock(p,pin){
  if(p.pairedUntil<=Date.now())throw Error('Reconnect to verify this device.');
  const key=await derive(pin,p);
  await unseal(key,p.proof,owner(p));
  return key;
}
function lock(){
  capturing?.stop();
  if(playing?.dialog.open)playing.dialog.close();
  saving?.abort();
  access=null;
  pendingUnlock=null;
  playing=null;
}
async function onlineSession(s,pin){
  const who=s.profiles.find(p=>p.id===s.active);
  let p=await get('profiles',s.active);
  const fresh={profile:s.active,deviceId:s.deviceId,accountId:s.accountId,pairedUntil:s.pairedUntil,name:who.name,avatar:who.avatar,resume:s.settings?.resume!==false,captions:!!s.settings?.captions};
  if(!fresh.deviceId||!fresh.accountId||!Number.isSafeInteger(fresh.pairedUntil))return;
  if(p&&owner(p)===owner(fresh)){
    try{
      const key=await unlock(p,pin);
      return { ...p,...fresh,key };
    }catch(error){
      if(error.name!=='OperationError')throw error;
      // Changed PIN accepted online. Old encrypted copies can't be unlocked.
      await removeWhere(row=>row.profile===s.active,profile=>profile.profile===s.active);
    }
  }
  p={...fresh,salt:random(16),secret:await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign'])};
  const key=await derive(pin,p);
  p.proof=await seal(key,encode('Openflix'),owner(p));
  return {...p,key};
}
async function contact(endpoint,options={}){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),5000);
  try{return await fetch('/api/'+endpoint,{...options,cache:'no-store',redirect:'error',signal:controller.signal});}
  finally{clearTimeout(timeout);}
}
const progressFor=(s,row)=>s.progress.find(p=>p.item===row.media)||null;
const ratingFor=(state,title)=>state.ratings?.[title]??(state.likes?.includes(title)?'like':'none');
async function readRating(session,row){
  if(!row.reaction)return {base:'none',value:'none'};
  return JSON.parse(decode(await unseal(session.key,row.reaction,binding(row,'reaction'))));
}
async function sealRating(session,row,rating){
  return seal(session.key,encode(JSON.stringify(rating)),binding(row,'reaction'));
}
async function saveRating(session,row,rating){
  if(session!==access||expired(row))throw Error('Unlock your profile to rate.');
  const reaction=await sealRating(session,row,rating);
  await updateCopy(session,row,{reaction});
  row.reaction=reaction;
}
async function syncRating(session,row,state){
  const local=await readRating(session,row);
  let remote=ratingFor(state,row.titleId);
  if(local.value!==local.base&&local.base===remote){
    if(access!==session)return;
    const response=await contact('like',{method:'POST',headers:{'Content-Type':'application/json','X-Openflix':'1'},
      body:JSON.stringify({viewer:session.profile,id:row.titleId,rating:local.value,liked:['like','love'].includes(local.value)})});
    if(!response.ok)return;
    const result=await response.json();
    if(access!==session)return;
    state.likes=result.likes;state.ratings=result.ratings;
    remote=ratingFor(state,row.titleId);
  }
  if(local.value!==remote||local.base!==remote)await saveRating(session,row,{base:remote,value:remote});
}
async function readProgress(session,row){
  if(!row.position)return {base:null,current:null,dirty:false};
  return JSON.parse(decode(await unseal(session.key,row.position,binding(row,'position'))));
}
async function writeProgress(session,row,progress){
  const position=await seal(session.key,encode(JSON.stringify(progress)),binding(row,'position'));
  return updateCopy(session,row,{position});
}
// Merge against the current row. Artwork can finish after a seek or removal.
async function updateCopy(session,row,fields){
  const connection=await db();
  return new Promise((resolve,reject)=>{
    const tx=connection.transaction('copies','readwrite');
    const store=tx.objectStore('copies');
    const found=store.get(row.copy);
    found.onsuccess=()=>{
      const saved=found.result;
      if(saved&&!saved.pending&&!expired(saved)&&owner(session)===owner(saved)){
        store.put({...saved,...fields},row.copy);
      }
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
async function revalidate(session,state){
  // Snapshot completed copies first. Another tab can start saving a title
  // while this request is in flight. Its new copy is outside this response.
  const previous=(await all('copies')).filter(row=>owner(row)===owner(session)&&!row.pending&&!expired(row));
  if(!previous.length||access!==session)return;
  const copies=new Set(previous.map(row=>row.copy));
  const offline=[...new Set(previous.filter(row=>!row.profileQuota)
    .sort((a,b)=>b.updated-a.updated).map(row=>row.titleId))].slice(0,20);
  const response=await contact('quota',{method:'POST',headers:{'Content-Type':'application/json','X-Openflix':'1'},
    body:JSON.stringify({viewer:session.profile,offline})});
  if(!response.ok||access!==session)return;
  const {items,legacy}=await response.json();
  if(!Array.isArray(items)||!Array.isArray(legacy)||access!==session)return;
  const allowed=new Set(items.map(item=>item.id));
  const retained=new Set(legacy);
  await removeWhere(row=>copies.has(row.copy)&&owner(row)===owner(session)&&!allowed.has(row.titleId)&&
    (row.profileQuota||!retained.has(row.titleId)));
  if(!state)return;
  // Keep the online position if a different device moved it while disconnected.
  for(const row of await all('copies')){
    if(access!==session||row.pending||owner(row)!==owner(session))continue;
    await syncRating(session,row,state).catch(()=>{});
    const local=await readProgress(session,row).catch(()=>null);
    if(!local)continue;
    let remote=progressFor(state,row);
    if(local.dirty&&remote?.seconds===local.base?.seconds&&remote?.duration===local.base?.duration){
      const result=await contact('progress',{method:'POST',headers:{'Content-Type':'application/json','X-Openflix':'1'},
        body:JSON.stringify({viewer:session.profile,id:row.media,seconds:local.current.seconds,duration:local.current.duration})});
      if(!result.ok)continue;
      state.progress=state.progress.filter(p=>p.item!==row.media);
      const {seconds,duration}=local.current;
      remote=seconds>=1&&seconds/duration<=.97?{item:row.media,seconds,duration}:null;
      if(remote)state.progress.unshift(remote);
    }
    if(local.dirty||remote?.seconds!==local.base?.seconds||remote?.duration!==local.base?.duration)
      await writeProgress(session,row,{base:remote,current:remote,dirty:false});
  }
}
// Never use a stale pairing while the server can confirm a revocation.
// A network failure still leaves previously authorised offline copies usable.
async function checkLocalAccess(session){
  if(offline||!navigator.onLine)return;
  let state;
  try{
    const response=await contact('state');
    if(!response.ok)return;
    state=await response.json();
  }catch{return;}
  if(!state||!['home','verify','notice','email','profiles'].includes(state.step))return;
  if(session!==access)return;
  if(state.active!==session.profile||state.deviceId!==session.deviceId){
    await syncOffline(state);
    location.replace('/');
    return;
  }
  session.resume=state.settings?.resume!==false;
  await revalidate(session,state).catch(()=>{});
}
let transition=0;
export async function syncOffline(next,pin){
  const turn=++transition;
  if(next.active!==access?.profile||next.step!=='home'||pin)lock();
  offline=false;
  if(!supported())return;
  if(!access&&!pin&&next.step==='home')pendingUnlock={id:next.active,deviceId:next.deviceId};
  try{
    const invalid=p=>next.step==='verify'||next.step==='notice'||
      (next.profiles&&!next.profiles.some(item=>item.id===p.profile))||
      (next.deviceId&&next.deviceId!==p.deviceId);
    await removeWhere(row=>expired(row)||invalid(row),p=>p.pairedUntil<=Date.now()||invalid(p));
    if(next.step!=='home'||!pin||turn!==transition)return;
    const session=await onlineSession(next,pin);
    if(!session||turn!==transition)return;
    access=session;
    await revalidate(session,next);
  }catch{/* A browser that disallows local storage must still support streaming. */}
}

// Check before requesting a server transfer and again inside the local
// reservation transaction. Pending copies count, and episodes share a title.
function downloadConflict(session,rows,row){
  const current=rows.filter(r=>!expired(r)&&owner(r)===owner(session));
  if(current.some(r=>r.media===row.media))return 'Already downloading or saved. Check Downloads.';
  const sameKind=current.filter(r=>r.kind===row.kind);
  const ids=new Set(sameKind.map(r=>r.titleId));
  if(ids.size<titleLimit||ids.has(row.titleId))return;
  const limit=row.kind==='series'
    ? 'This profile can save '+titleLimit+' series. Remove a series in Settings → Server storage.'
    : 'This profile can save '+titleLimit+' movies. Remove a movie in Settings → Server storage.';
  return sameKind.some(r=>!r.profileQuota)?limit+' For older copies missing there, use Downloads.':limit;
}

// Reserve and commit in transactions. A second tab cannot bypass the local
// title count, or resurrect a partially written copy after sign out.
async function storePart(session,row,part,piece){
  const connection=await db();
  return new Promise((resolve,reject)=>{
    if(session!==access||expired(row))return reject(Error('Sign in to download again.'));
    const tx=connection.transaction(['profiles','copies','pieces'],'readwrite');
    const rows=tx.objectStore('copies');
    const request=part==='start'?rows.getAll():rows.get(row.copy);
    const fail=message=>{tx.abort();reject(Error(message));};
    request.onsuccess=()=>{
      if(part==='start'){
        const conflict=downloadConflict(session,request.result,row);
        if(conflict)return fail(conflict);
        const {key,...savedProfile}=session;
        tx.objectStore('profiles').put(savedProfile,session.profile);
      }else{
        if(!request.result?.pending)return fail('Download cancelled.');
        if(part==='finish')row.pending=false;
        else tx.objectStore('pieces').put(piece,[row.copy,part]);
      }
      row.updated=Date.now();
      rows.put(row,row.copy);
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
const display=(t,item)=>t.episodes?t.title+' · S'+item.season+' E'+item.episode+' · '+item.title:t.title;
// Reserve the top of the existing numeric piece range for WebVTT. Deleting
// a download atomically removes both video chunks and its encrypted tracks.
const trackPart=i=>Number.MAX_SAFE_INTEGER-i;
async function downloadTracks(session,row,item,signal){
  const tracks=[...(item.captions?[{language:'en',label:'English',src:item.captions}]:[]),...(item.subtitles||[])];
  const saved=[];
  for(const {language,label,src} of tracks){
    if(!/^\/art\/[a-z0-9_-]+\.vtt$/.test(src))continue;
    const response=await fetch(src,{signal,cache:'no-store',redirect:'error'});
    const size=Number(response.headers.get('Content-Length'));
    if(!response.ok||!response.headers.get('Content-Type')?.startsWith('text/vtt')||!(size>0&&size<=chunkBytes)){
      await response.body?.cancel();
      continue;
    }
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength!==size)continue;
    const index=saved.length;
    await storePart(session,row,trackPart(index),await seal(session.key,bytes,binding(row,'vtt-'+index)));
    saved.push({language,label});
  }
  if(saved.length)row.trackNames=await seal(session.key,encode(JSON.stringify(saved)),binding(row,'tracks'));
  return tracks.length-saved.length;
}
function offlineAvatar(p){
  return avatar(p.avatar);
}

// Store a small, re-encoded still with the protected copy, never in the public
// shell cache. Deleting or expiring a copy removes its image in the same write.
function thumbnailData(source){
  const w=source.videoWidth||source.naturalWidth,h=source.videoHeight||source.naturalHeight;
  if(!w||!h)return;
  const canvas=document.createElement('canvas');
  canvas.width=256;canvas.height=144;
  const scale=Math.max(canvas.width/w,canvas.height/h);
  canvas.getContext('2d').drawImage(source,(canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale);
  return canvas.toDataURL('image/jpeg',.82);
}
async function downloadArtwork(session,row,title,signal){
  const sources=[title.serviceArt,title.mediaId&&'/service-art/wide/'+title.mediaId,title.art];
  const allowed=/^\/(?:service-art\/wide\/[a-z0-9-]+|(?:library|art|service-art)\/[a-z0-9_-]+\.(?:webp|jpe?g|png))$/i;
  const controller=new AbortController();
  const stop=()=>controller.abort();
  signal.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,4000);
  try{
    for(const path of sources){
      if(!path||!allowed.test(path)||controller.signal.aborted||session!==access)continue;
      const response=await fetch(path,{signal:controller.signal,cache:'no-store',redirect:'error',mode:'same-origin'});
      const length=Number(response.headers.get('content-length'));
      if(!response.ok||!/^image\/(webp|jpeg|png)$/i.test(response.headers.get('content-type'))||!(length>0&&length<=4*chunkBytes)){
        await response.body?.cancel();
        continue;
      }
      const blob=await response.blob();
      if(blob.size>4*chunkBytes)continue;
      const image=new Image();
      const url=URL.createObjectURL(blob);
      try{
        image.src=url;
        await image.decode();
        const src=thumbnailData(image);
        if(src&&session===access)return await seal(session.key,encode(src),binding(row,'thumbnail'));
      }finally{URL.revokeObjectURL(url);}
    }
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}

// Older copies and personal files may have no artwork. Seek in the encrypted
// local stream, one title at a time. A one-use address is valid only while
// that profile's row is visible in this tab, never as a reusable copy URL.
async function localStill(session,row,target){
  if(!navigator.serviceWorker.controller||expired(row)||playing)return;
  capturing?.stop();
  const ticket=id();
  const video=el('video',{playsinline:true,preload:'metadata'});
  video.muted=true;
  try{
    const ready=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),5000);
      const finish=ok=>{clearTimeout(timer);resolve(ok);};
      capturing={ticket,session,target,row,stop:()=>finish(false)};
      video.onerror=()=>finish(false);
      video.onloadedmetadata=()=>{video.currentTime=Number.isFinite(video.duration)?Math.min(1,video.duration/3):1;};
      video.onseeked=()=>finish(true);
      video.src='/offline-video/'+ticket;
    });
    if(ready&&session===access&&target.isConnected)return thumbnailData(video);
  }finally{
    if(capturing?.ticket===ticket)capturing=null;
    video.removeAttribute('src');video.load();
  }
}
async function rememberStill(session,row,src){
  if(!src||session!==access||expired(row))return;
  const thumbnail=await seal(session.key,encode(src),binding(row,'thumbnail'));
  if(session!==access)return;
  await updateCopy(session,row,{thumbnail});
  row.thumbnail=thumbnail;
}
async function fillThumbnails(session,entries){
  // Show stored pictures immediately before trying the slower frame fallback.
  entries.sort(([a],[b])=>Number(!!b.thumbnail)-Number(!!a.thumbnail));
  for(const [row,target] of entries){
    if(session!==access||!target.isConnected)return;
    if(expired(row))continue;
    try{
      const src=row.thumbnail?decode(await unseal(session.key,row.thumbnail,binding(row,'thumbnail'))):
        await localStill(session,row,target);
      if(!src?.startsWith('data:image/jpeg;base64,')||!target.isConnected||session!==access||expired(row))continue;
      const image=el('img',{alt:'',width:256,height:144,decoding:'async',src});
      image.onerror=()=>image.remove();
      target.prepend(image);
      if(!row.thumbnail)await rememberStill(session,row,src);
    }catch{/* The play button stays available if an optional still cannot be read. */}
  }
}
const downloadTitle=(t,item)=>({kind:t.episodes?'series':'movie',titleId:t.id,media:item.id});
async function transfer(session,t,item,job,signal,update){
  const {profile,accountId,deviceId,pairedUntil}=session;
  const expiresAt=Math.min(job.expiresAt,pairedUntil,Date.now()+90*day);
  const row={profile,accountId,deviceId,pairedUntil,expiresAt,profileQuota:true,...downloadTitle(t,item),
    bytes:job.bytes,copy:id(),pending:true,updated:Date.now()};
  if(!Number.isSafeInteger(job.bytes)||job.bytes<1||expired(row))throw Error('Reconnect and try downloading again.');
  const estimate=await storageEstimate();
  if(estimate?.available!=null&&estimate.available<job.bytes*1.02)throw Error('Free up '+size(job.bytes)+' on this device and try again.');
  row.name=await seal(session.key,encode(display(t,item)),binding(row,'name'));
  const state=await (await contact('state')).json();
  if(state.active!==session.profile||state.deviceId!==session.deviceId)throw Error('The active profile changed. Download again.');
  session.avatar=state.profiles.find(p=>p.id===session.profile)?.avatar;
  const base=progressFor(state,row);
  const initial=ratingFor(state,row.titleId);
  row.reaction=await sealRating(session,row,{base:initial,value:initial});
  session.resume=state.settings?.resume!==false;
  session.captions=!!state.settings?.captions;
  row.position=await seal(session.key,encode(JSON.stringify({base,current:base,dirty:false})),binding(row,'position'));
  await storePart(session,row,'start');
  try{
    const response=await fetch('/media/'+encodeURIComponent(item.id),{signal,cache:'no-store',redirect:'error'});
    if(response.status===503){
      const info=await response.json().catch(()=>null);
      throw Error(failureText());
    }
    if(response.status!==200||response.headers.get('Content-Type')!=='video/mp4'||!response.body||
       Number(response.headers.get('Content-Length'))!==job.bytes)throw Error('Video unavailable. Reconnect and try again.');
    const artwork=downloadArtwork(session,row,t,signal).catch(()=>null);
    const reader=response.body.getReader();
    const block=new Uint8Array(chunkBytes);
    let filled=0,total=0,part=0;
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if(total+value.length>row.bytes)throw Error('Video changed. Try again.');
      for(let i=0;i<value.length;){
        const n=Math.min(value.length-i,chunkBytes-filled);
        block.set(value.subarray(i,i+n),filled);
        filled+=n;i+=n;total+=n;
        if(filled===chunkBytes||total===row.bytes){
          const piece=await seal(session.key,block.subarray(0,filled),binding(row,part));
          await storePart(session,row,part++,piece);
          update(total,row.bytes);
          filled=0;
        }
      }
    }
    if(total!==row.bytes||signal.aborted)throw Error('Download interrupted. Please try again.');
    const skipped=await downloadTracks(session,row,item,signal);
    row.thumbnail=await artwork;
    if(signal.aborted)throw Error('Download cancelled.');
    await storePart(session,row,'finish');
    return skipped;
  }catch(error){
    await removeWhere(r=>r.copy===row.copy);
    throw error;
  }
}

async function requireWorker(){
  if(!supported())throw Error(needed);
  if(!navigator.serviceWorker.controller){
    await Promise.race([navigator.serviceWorker.ready,delay(5000)]);
    if(!navigator.serviceWorker.controller)throw Error('Reload Openflix while connected to enable offline downloads.');
  }
}
// A refreshed tab has the online profile, never the PIN-derived download key.
// Reuse the normal rate-limited PIN check only when a download action needs it.
function withDownloads(open){
  const profile=pendingUnlock;
  if(!profile||access)return open();
  const d=modal('Unlock Downloads','portrait download-unlock');
  d.append(pinForm(4,'4-digit profile PIN','Unlock',async pin=>{
    let response,state;
    try{
      response=await contact('unlock',{method:'POST',headers:{'Content-Type':'application/json','X-Openflix':'1'},
        body:JSON.stringify({...profile,pin,confirmViewer:true})});
      state=await response.json();
    }catch{throw Error('Connect to Openflix and try again.');}
    if(!d.open||profile!==pendingUnlock)return;
    if(!response.ok)throw Error(state.error||'Couldn’t unlock Downloads. Try again.');
    if(state.step!=='home'||state.active!==profile.id||state.deviceId!==profile.deviceId)
      throw Error('Your session changed. Refresh Openflix and try again.');
    await syncOffline(state,pin);
    if(!d.open)return;
    if(!access||access.profile!==profile.id||access.deviceId!==profile.deviceId)
      throw Error('Allow storage for Openflix, then refresh and try again.');
    d.close();
    open();
  },[el('p',{cls:'lead'},'Enter your 4-digit profile PIN to unlock downloads on this device.')]));
  d.querySelector('input').focus();
}
function transferDialog(t,first,api,queue=[first]){
  const d=modal('Download to this device','download-progress',()=>controller.abort());
  const controller=new AbortController();
  const status=el('p',{role:'status'},'Checking storage…');
  const progress=el('progress',{max:1,'aria-label':'Download progress'});
  const finish=btn('Cancel',()=>d.close(),'subtle');
  const help=smallNotice();
  const name=el('p',{cls:'download-name'},display(t,first));
  d.append(name,progress,status,help,finish);
  const update=(phase,bytes,total)=>{
    if(total)progress.value=bytes/total;
    else progress.removeAttribute('value');
    status.textContent=phase+' · '+size(bytes)+(total?' of '+size(total):'');
  };
  const session=access;
  async function save(){
    await requireWorker();
    if(!session||session!==access)throw Error('Unlock your profile again to enable encrypted downloads.');
    if(saving)throw Error('Let the current download finish first.');
    saving=controller;
    await cleanup();
    await revalidate(session);
    let skipped=false;
    for(const [index,item] of queue.entries()){
      if(!d.open||session!==access)return;
      const copies=await all('copies');
      if(queue.length>1){
        name.textContent=(index+1)+' / '+queue.length+' · '+display(t,item);
        if(copies.some(row=>owner(row)===owner(session)&&row.media===item.id&&!expired(row)&&!row.pending))continue;
        status.textContent='Checking storage…';
        progress.removeAttribute('value');
      }
      if(await saveOne(item,copies))skipped=true;
    }
    if(!d.open||session!==access)return;
    if(queue.length>1)name.textContent=t.title;
    progress.value=1;
    status.textContent=skipped?'Video saved. Some subtitle tracks were missing or over 1 MB.':'Saved. Open Downloads to watch offline.';
    finish.replaceWith(btn('Done',()=>d.close(),'primary'));
  }
  async function saveOne(item,copies){
    const conflict=downloadConflict(session,copies,downloadTitle(t,item));
    if(conflict)throw Error(conflict);
    if(!d.open||session!==access)return;
    let job=await api('play',{id:item.id,offline:true});
    while(d.open&&job.state==='loading'){
      update('Preparing on the server',job.bytes,job.total);
      await delay(900);
      if(!d.open||session!==access)return;
      job=await api('status',{id:item.id});
    }
    if(!d.open)return;
    if(job.state!=='ready')throw Error(job.error||'This video is unavailable.');
    const report=(bytes,total)=>update('Saving to this device',bytes,total);
    report(0,job.bytes);
    return transfer(session,t,item,job,controller.signal,report);
  }
  save().catch(error=>{
    if(!d.open)return;
    controller.abort();
    progress.hidden=true;
    connectionMessage(status,error.name==='QuotaExceededError'?'Free up space on this device and try again.':
      failureText(error)||'Couldn’t save the video. Please try again.');
    finish.replaceWith(btn('Close',()=>d.close(),'subtle'));
  }).finally(()=>{if(saving===controller)saving=null;help.remove();});
}
function downloadIcon(){
  const svg=icon('down');
  svg.firstChild.setAttribute('d','M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4');
  return svg;
}
export function episodeDownload(t,item,api,compact=false){
  const label='Download S'+item.season+':E'+item.episode;
  return btn(label+(compact?' · '+item.title:''),()=>withDownloads(()=>transferDialog(t,item,api)),
    compact?'episode-download':'download-button',icon('saveDown'),compact?null:label);
}
export function seasonDownload(t,items,api){
  return btn('Download all episodes in season '+items[0].season,()=>{
    const d=modal('Download season '+items[0].season+'?','download-progress');
    d.append(el('p',{},t.title+' · '+items.length+' episodes. Saved episodes will be skipped.'),
      btn('Download all',()=>{d.close();withDownloads(()=>transferDialog(t,items[0],api,items));},'primary'),
      btn('Cancel',()=>d.close(),'text-link'));
  },'season-download',icon('saveDown'),'All');
}
export function downloadButton(t,current,api){
  return btn(t.episodes?'Download an episode':'Download',()=>{
    if(!t.episodes)return withDownloads(()=>transferDialog(t,current,api));
    const d=modal('Download an episode','downloads');
    d.append(el('p',{},t.title),...t.episodes.map(item=>{
      const name='S'+item.season+' E'+item.episode+' · '+item.title;
      return btn('Download '+name,()=>{d.close();withDownloads(()=>transferDialog(t,item,api));},'download-choice',downloadIcon(),name);
    }));
  },'download-button',downloadIcon(),t.episodes?'Download an episode':'Download');
}
export const downloadsButton=()=>btn('Downloads',()=>withDownloads(()=>{
  const d=modal('Downloads','downloads');
  const list=box('download-list');
  d.append(list);
  showList(list);
}),'downloads-button',downloadIcon(),'Downloads');

async function showList(list){
  const session=access;
  const status=el('p',{role:'status'},'Checking downloads…');
  const note=smallNotice();
  list.replaceChildren(status,note);
  try{
    if(!supported())throw Error(needed);
    if(!session)throw Error('Unlock your profile again to open Downloads.');
    await checkLocalAccess(session);
    if(session!==access)return;
    await cleanup();
    const copies=(await all('copies')).filter(row=>!row.pending&&owner(row)===owner(session));
    const total=copies.reduce((n,row)=>n+row.bytes,0);
    const actions=[],thumbnails=[];
    for(const row of copies.sort((a,b)=>b.updated-a.updated)){
      let name;
      try{name=decode(await unseal(session.key,row.name,binding(row,'name')));}catch{}
      const title=name||'Unreadable download';
      const progress=await readProgress(session,row).catch(()=>({base:null,current:null,dirty:false}));
      const current=progress.current;
      const resume=session.resume!==false&&current?.seconds>=1&&current.seconds/current.duration<=.97;
      let tracks=[];
      if(row.trackNames)try{tracks=JSON.parse(decode(await unseal(session.key,row.trackNames,binding(row,'tracks'))));}catch{}
      const thumb=el('span',{cls:'download-thumb','aria-hidden':'true'},icon('play'));
      if(name)thumbnails.push([row,thumb]);
      const rating=await readRating(session,row).catch(()=>({base:'none',value:'none'}));
      const play=btn((resume?'Resume offline ':'Watch offline ')+title,()=>localPlayer(row,title,progress,list,tracks,rating),'download-watch',thumb,
        box('download-copy',el('strong',{},title),el('span',{},size(row.bytes)+' · Expires\u00a0'+new Date(row.expiresAt).toLocaleDateString()),
          resume?el('progress',{'aria-label':'Watched',max:current.duration,value:current.seconds}):null));
      play.disabled=!name;
      const remove=btn('Remove '+title,()=>{
        const d=modal('Remove download?');
        d.append(el('p',{},'Remove '+title+' from this device?'),
          btn('Remove download',async()=>{
            try{await removeWhere(r=>r.copy===row.copy);d.close();await showList(list);}
            catch{d.append(el('p',{role:'alert'},'Couldn’t remove the download. Please try again.'));}
          },'action'),btn('Keep download',()=>d.close(),'subtle'));
      },'circle',icon('close'));
      actions.push(box('download-row',play,remove));
    }
    if(session!==access)return;
    status.textContent=total?storageSize(total)+' downloaded for this profile':'No downloads on this device. Choose Download on a movie or show while online.';
    list.append(...actions,storageSummary(total));
    fillThumbnails(session,thumbnails);
    if(total)list.append(el('p',{cls:'download-foot'},'Signing out or clearing site data removes your downloads from this browser.'));
  }catch(error){status.textContent=error.message||'Couldn’t open downloads.';}
  finally{note.remove();}
}

// The worker accepts only this tab's video/track elements. A thumbnail gets
// a transient video-only ticket, not playback rights for the saved copy ID.
async function readPart({copy,offset,track}){
  const session=access;
  const current=playing;
  const still=capturing?.ticket===copy?capturing:null;
  const authorized=()=>!!session&&session===access&&(still?
    still===capturing&&session===still.session&&still.target.isConnected&&track===undefined:
    current===playing&&current?.dialog.open&&current.row.copy===copy);
  if(!authorized())return;
  if(still)copy=still.row.copy;
  const row=await get('copies',copy);
  if(!authorized()||!row||row.pending||owner(session)!==owner(row)||expired(row))return;
  if(Number.isInteger(track)&&track>=0&&track<=40&&row.trackNames){
    const piece=await get('pieces',[copy,trackPart(track)]);
    if(!piece)return;
    const bytes=await unseal(session.key,piece,binding(row,'vtt-'+track));
    if(authorized())return bytes;
    return;
  }
  if(offset===null)return row.bytes;
  if(!Number.isSafeInteger(offset)||offset<0||offset>=row.bytes)return;
  const index=Math.floor(offset/chunkBytes);
  const piece=await get('pieces',[copy,index]);
  const bytes=await unseal(session.key,piece,binding(row,index));
  if(authorized())return bytes.slice(offset%chunkBytes);
}
navigator.serviceWorker?.addEventListener('message',event=>{
  const port=event.ports[0];
  if(!port||event.source!==navigator.serviceWorker.controller||event.data?.type!=='openflix-read')return;
  readPart(event.data).then(value=>port.postMessage(value,value instanceof ArrayBuffer?[value]:[]))
    .catch(()=>port.postMessage(null)).finally(()=>port.close());
});
function localPlayer(row,name,progress,list,tracks,rating){
  const session=access;
  capturing?.stop();
  const v=el('video',{width:1280,height:720,playsinline:true,preload:'none','aria-label':name,tabindex:0});
  const problem=el('p',{role:'alert',cls:'error'});
  let last=0;
  function save(){
    const seconds=Number(v.dataset.momentPosition??v.currentTime),duration=v.duration;
    if(!session||!Number.isFinite(duration)||duration<=0||seconds<=0||seconds>duration)return;
    last=Date.now();
    const state={base:progress.base,current:{seconds,duration},dirty:true};
    pendingSave=pendingSave.then(()=>writeProgress(session,row,state)).catch(()=>{problem.textContent='Could not save your position.';});
  }
  const d=modal(name,'player download-player',async()=>{
    window.removeEventListener('pagehide',save);
    save();
    v.onpause=null;
    if(playing?.dialog===d)playing=null;
    v.pause();v.removeAttribute('src');v.load();
    await pendingSave;
    if(session===access&&list.isConnected)await showList(list);
  });
  d.append(v,problem);
  d.querySelector('button').setAttribute('aria-label','Exit player');
  if(!access||owner(row)!==owner(access)||expired(row)){
    problem.textContent='Download expired. Connect to Openflix and download it again.';return;
  }
  playing={row,dialog:d,save};
  window.addEventListener('pagehide',save);
  v.onloadedmetadata=()=>{
    const seconds=progress.current?.seconds;
    if(session.resume!==false&&seconds>=1&&seconds/v.duration<=.97)v.currentTime=seconds;
  };
  v.onpause=save;
  // Browsers that defer decoding until a user gesture can save the first
  // decoded frame once playback starts.
  if(!row.thumbnail)v.addEventListener('playing',async()=>{
    if(playing?.row!==row||row.thumbnail)return;
    try{await rememberStill(session,row,thumbnailData(v));}catch{/* Artwork is optional. */}
  },{once:true});
  v.onplaying=()=>{problem.textContent='';};
  v.onended=()=>d.close();
  v.onerror=()=>{problem.textContent='Couldn’t open this download. Reconnect and download the video again.';};
  v.ontimeupdate=()=>{if(expired(row)&&d.open)d.close();else if(Date.now()-last>10000)save();};
  const english=tracks.find(t=>/^en\b/i.test(t.language));
  tracks.forEach((t,i)=>v.append(el('track',{kind:'captions',label:t.label,srclang:t.language,
    src:'/offline-track/'+row.copy+'/'+i+'.vtt',default:t===english&&session.captions===true})));
  const deck=attachControls(d,v,name,{rating:rating.value,async onRate(value){
    const copies=(await all('copies')).filter(item=>!item.pending&&!expired(item)&&
      owner(item)===owner(session)&&item.titleId===row.titleId);
    if(!copies.length)throw Error('This download is no longer available.');
    await Promise.all(copies.map(async copy=>{
      const {base}=await readRating(session,copy);
      await saveRating(session,copy,{base,value});
    }));
    if(!offline&&navigator.onLine)await checkLocalAccess(session);
  }});
  v.src='/offline-video/'+row.copy;
  deck.start();
  v.focus({preventScroll:true});
}
function offlineProfile(p,main){
  const d=modal('Unlock '+p.name,'portrait');
  d.append(pinForm(4,'4-digit profile PIN','Unlock',async pin=>{
    const latest=await get('profiles',p.profile);
    if(!latest||latest.pairedUntil<=Date.now())throw Error('Reconnect to verify this device.');
    if(latest.retryAt>Date.now())throw Error('Please wait a minute before trying again.');
    let key;
    try{key=await unlock(latest,pin);}
    catch{
      latest.attempts=(latest.attempts||0)+1;
      if(latest.attempts>=5){latest.retryAt=Date.now()+60000;latest.attempts=0;}
      await put('profiles',p.profile,latest);
      throw Error('Check your profile PIN and try again.');
    }
    await put('profiles',p.profile,{...latest,attempts:0,retryAt:0});
    if(!d.open||!offline)return;
    access={...latest,key};
    d.close();
    const list=box('download-list');
    main.replaceChildren(el('h1',{},'Downloads'),el('p',{cls:'download-profile'},p.name),
      list,btn('Lock profile',()=>showOffline(),'subtle',icon('lock'),'Lock profile'));
    await showList(list);
  },[offlineAvatar(p),el('p',{cls:'lead'},'Enter your 4-digit profile PIN.')]));
  d.querySelector('input').focus();
}
export async function showOffline(reason=failureText()){
  lock();
  offline=true;
  document.title='Downloads · Openflix';
  const intro=el('p',{cls:'download-disconnected',role:'status'});
  connectionMessage(intro,reason);
  const main=box('offline-list',el('h1',{},'Watch offline'),intro);
  const retry=btn('Try again',()=>location.replace('/'),'text-link','Try again',icon('arrow'));
  const shell=el('main',{cls:'offline-shell'},box('offline-top',wordmark(),retry),main,smallNotice());
  root.replaceChildren(shell);
  let downloaded;
  try{
    if(!supported())return;
    await cleanup();
    const rows=(await all('copies')).filter(r=>!r.pending);
    downloaded=rows.reduce((n,row)=>n+row.bytes,0);
    const profiles=(await all('profiles')).filter(p=>rows.some(row=>owner(p)===owner(row)));
    if(!profiles.length){main.append(el('p',{},'No downloads on this device.'));return;}
    main.append(...profiles.map(p=>btn('Unlock '+p.name,()=>offlineProfile(p,main),'download-profile-choice',offlineAvatar(p),el('span',{},p.name),icon('lock'))));
  }catch{main.append(el('p',{role:'alert'},'Downloads are unavailable in this browser.'));}
  finally{main.append(storageSummary(downloaded));}
}
async function reconnect(){
  if(!offline)return;
  try{
    const response=await contact('state');
    if(!response.ok)return;
    const state=await response.json();
    if(!offline||!['verify','notice','email','profiles','home'].includes(state.step))return;
    if(playing?.dialog.open){
      playing.save();
      if(state.active===access?.profile&&state.deviceId===access?.deviceId)return;
    }
    await pendingSave;
    await syncOffline(state);
    location.replace('/');
  }catch{/* Stay on the PIN-protected local library while disconnected. */}
}
function updateOfflineNotice(){
  const intro=root.querySelector('.download-disconnected');
  if(intro)connectionMessage(intro,failureText());
}
window.addEventListener('offline',updateOfflineNotice);
window.addEventListener('online',()=>{updateOfflineNotice();reconnect();});
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  // Returning to an old document is not the viewer refreshing their tab.
  history.replaceState(null,'');
  location.reload();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return;
  document.querySelectorAll('.storage-summary').forEach(refreshStorage);
  if(offline&&navigator.onLine)reconnect();
  if(access&&access.pairedUntil<=Date.now()){
    lock();
    cleanup().catch(()=>{});
    location.reload();
  }
});
window.addEventListener('pagehide',lock);
if(document.body.hasAttribute('data-offline'))finishIntro().then(()=>showOffline()).then(reconnect);
