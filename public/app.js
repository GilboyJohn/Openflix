import {mobileTitle} from './mobile-title.js';
import {sourcePanel} from './sources.js';
import {el,box,btn,icon,tv,root,wordmark,pic,modal,avatar,pinForm,announce,finishIntro,pruneArtwork,appearance} from './ui.js';
import {enableRemote} from './remote.js';
import {play} from './player.js';
import {clipsPage} from './clips.js';
import {myOpenflix} from './my-openflix.js';
import {previewStage,attachTrailer,enablePeek,dismissPeek,monitorPreviews,allowPreviews} from './previews.js';
import {syncOffline,downloadButton,downloadsButton,showOffline} from './offline.js';
import {settingsPage} from './account.js';
import {trackActivity} from './activity.js';
import {serviceShelves,focusServices,cardBadges,servicePicture,titleDescription,previewCard,durationLabel,shortProviderName} from './services.js';
import {choosePortrait} from './avatars.js';
import {starter} from './portrait-catalog.js';
import {notificationButton,stopNotifications} from './notifications.js';
import {noInternet,failureText,connectionMessage} from './ui.js';
import {connectPage,googleButton,googleReturn,replacementDialog,installButton} from './signin.js';
import {startUpdates,scheduleUpdate} from './updates.js';

let state={},titles=[],view='Home',featured=0;
const handheld=()=>!tv&&['phone','tablet'].includes(document.documentElement.dataset.device);
const personalCatalog=new Map();
const personalTitles=()=>personalCatalog.size?[...titles,...personalCatalog.values()]:titles;
let stopActivity;
let catalogTime=0,catalogChecked=0;
let transitionId=0,shelfPages=new Map();
const byTitle=new Map(),byMedia=new Map();
let charts=[],highlightsPending=false,libraryRevision,stopCatalog=()=>{};
const connection=el('div',{cls:'connection-status',role:'status','aria-live':'polite',hidden:true});
document.body.append(connection);
function showConnection(){
  const message=navigator.onLine===false?noInternet:'';
  const hidden=!message||!!root.querySelector('.offline-shell');
  if(connection.textContent!==message)connectionMessage(connection,message);
  connection.hidden=hidden;
}
window.addEventListener('offline',showConnection);
window.addEventListener('online',showConnection);
function connectionFailure(){
  return Object.assign(Error(failureText()),{connection:true});
}
async function openDownloads(err){
  connection.hidden=true;
  await showOffline(err.message);
}
function applyCatalog(data){
  const current=titles[featured]?.id;
  titles=data.titles;catalogTime=catalogChecked=Date.now();
  shelfPages=new Map();
  byTitle.clear();byMedia.clear();
  for(const t of titles){
    byTitle.set(t.id,t);byMedia.set(t.id,t);
    for(const item of t.episodes||[])byMedia.set(item.id,t);
  }
  charts=data.charts||[];highlightsPending=!!data.highlightsPending;
  libraryRevision=data.revision;
  // A background catalog refresh must not reshuffle the visible feature.
  featured=Math.max(0,titles.findIndex(t=>t.id===current));
}
let lastFeature;
function chooseFeature(){
  let pool=titles.filter(t=>t.previewId||(!state.settings?.libraryOnly&&t.youtube));
  if(!pool.length)pool=titles.filter(t=>t.mediaId);
  if(!pool.length)pool=titles.filter(t=>t.art&&t.art!=='/filmwall.svg');
  if(!pool.length)return 0;
  // Keep only an ordinal in this tab, never profile data or viewing history.
  const key='openflix.home.feature';
  if(lastFeature===undefined){
    try{lastFeature=titles[sessionStorage.getItem(key)]?.id;}catch{/* Storage is optional. */}
  }
  if(pool.length>1)pool=pool.filter(t=>t.id!==lastFeature);
  const selected=pool[Math.floor(Math.random()*pool.length)];
  const index=titles.indexOf(selected);
  lastFeature=selected.id;
  try{sessionStorage.setItem(key,String(index));}catch{/* In-memory rotation still works. */}
  return index;
}
async function readCatalog(){
  const active=state.active;
  const data=await api(!highlightsPending&&libraryRevision&&Date.now()-catalogTime<15*60000?
    'catalog?since='+libraryRevision:'catalog');
  if(active!==state.active)return false;
  if(data.unchanged)catalogChecked=Date.now();
  else applyCatalog(data);
  return true;
}
const me=()=>state.profiles.find(p=>p.id===state.active);
const allDialogs=()=>[...document.querySelectorAll('dialog[open]')];
async function api(path,body,keepalive=false,signal){
  let res;
  const priority=path==='activity'||path==='notifications'?'low':undefined;
  try {
    res=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-Openflix':'1'},
      body:JSON.stringify({...body,viewer:state.active}),keepalive,signal,priority}:{cache:'no-store',signal,priority});
  } catch(error){if(signal?.aborted)throw error;throw connectionFailure();}
  const result=await res.json().catch(()=>{throw connectionFailure();});
  if(res.status>=502)throw connectionFailure();
  if(!res.ok){
    if(res.status===401||(res.status===403&&state.active&&path==='notifications'))boot();
    throw Error(result.error||'Try again in a moment.');
  }
  if(path==='request')shelfPages=new Map();
  showConnection();
  return result;
}
function problem(err) {
  const d=modal('Something interrupted Openflix');
  d.append(el('p',{role:'alert'},err.message),btn('Try again',()=>{d.close();boot();},'primary'));
}
function support(){
  const d=modal('Getting access');
  const canUseGoogle=state.google;
  if(canUseGoogle)d.append(el('p',{},'If your administrator approved your Gmail or Google Workspace address, choose Sign in with Google and select that account. You can also use a Google account you linked in Settings.'));
  d.append(el('p',{},(canUseGoogle?'For PIN access, ask':'Ask')+' your administrator for a new 8-digit PIN for this device. Each PIN works once and expires in 15 minutes.'),
    el('p',{},'Each browser or app counts as one device. To free a slot, open Settings on a linked device and choose Manage devices.'),
    el('p',{},'After you sign in, create a profile or unlock yours with its own 4-digit PIN.'),
    btn('Privacy',privacy,'text-link'));
  const install=installButton();
  if(install)d.append(install);
}
function privacy(){
  const d=modal('Your privacy');
  if(state.titleIndex)d.append(el('p',{},'The optional local index uses title metadata from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Search terms stay on the server.'));
  if(state.google)d.append(el('p',{},'Google sign-in is optional. Google shares your verified email and account ID. Openflix stores the ID to recognize you on future visits.'));
  d.append(el('p',{},'This server stores your profile name, avatar, protected PIN, likes, saved titles and viewing progress. The browser keeps cookies for this device and the active profile.'),
    el('p',{},'While you use Openflix online, your administrator can see your profile name, device type, browsing or playback status, current title and playback progress. Live reports expire after 45 seconds.'),
    el('p',{},'Each profile has its own notification read status. Other profiles on your account can see your picture.'),
    el('p',{},'Your settings and title requests are saved on the server. Downloads stay on this device, encrypted and locked with your profile PIN. Signing out removes them.'),
    el('p',{},'Previews use separate clips or an existing cached copy. They start muted and do not change your viewing history.'),
    el('p',{},state.discovery?'Optional discovery uses external metadata services. When you enable online previews, your browser may connect directly to YouTube.':'Search runs on your library server. Your administrator sets the cache limit and retention period.'),
    el('p',{},'Delete your profile from the viewer menu to remove its list and activity. Ask your administrator to remove the whole household. Signing out unlinks this device.'));
}
function screen(title,content,focus){
  document.title=title+' · '+(appearance.name||'Openflix');
  root.replaceChildren(content);
  pruneArtwork();
  showConnection();
  window.scrollTo(0,0);
  if(tv&&focus)root.querySelector(focus)?.focus({preventScroll:true});
  scheduleUpdate();
}
function gate(main,action){
  return box('gate',el('header',{cls:'top'},wordmark(),action),main);
}
function verify(){
  const login=pinForm(8,'8-digit access PIN','Continue',async pin=>{
    try{await transition(await api('verify',{pin}));}
    catch(error){if(tv)login.querySelector('.key')?.focus();throw error;}
  });
  if(tv){
    const pad=login.querySelector('.pad'),go=login.querySelector('.action');
    const digits=login.querySelector('.digits'),input=digits.querySelector('input');
    const help=btn('Need help?',support,'help',icon('help'),'Need help?');
    const instructions=box('entry-copy',el('h1',{},'Sign in to Openflix'),
      el('p',{id:'entry-instructions'},'Enter the 8-digit PIN your administrator sent you.'),
      digits,login.querySelector('.error'),help);
    input.setAttribute('aria-describedby','entry-instructions pin-error');
    login.replaceChildren(box('entry-keys',pad,go),instructions);
    if(state.google)instructions.append(googleButton(api));
    // A remote with a physical number row can finish with OK.
    const ready=()=>{if(input.value.length===8)go.focus({preventScroll:true});};
    input.addEventListener('input',ready);
    pad.addEventListener('click',ready);
    login.addEventListener('submit',()=>{
      if(input.value.length<8)pad.querySelector('.key').focus({preventScroll:true});
    });
    screen('Sign in',el('main',{cls:'gate tv-entry'},wordmark(),login),'.key');
    return;
  }
  const main=el('main',{cls:'center'},box('admission',
    box('lock-mark',icon('lock')),
    el('h1',{},'Enter access PIN'),el('p',{cls:'lead'},'Use the 8-digit PIN you received from your administrator.'),login,
    state.google?[el('div',{cls:'login-divider'},'or'),googleButton(api)]:null,installButton()));
  screen('Sign in',gate(main,btn('Need help?',support,'help',icon('help'),'Need help?')),'.key');
}
function logout(){
  const d=modal('Sign out of this device?');
  d.append(el('p',{},'Signing out removes downloads for all profiles on this device. '+(state.google?'Sign back in with a linked Google account or a new access PIN.':'You’ll need a new PIN from your administrator to sign back in.')),
    btn('Sign out',()=>change('logout'),'action'),btn('Cancel',()=>d.close(),'subtle'));
}
function profiles(){
  let managing=false;
  const heading=el('h1',{},state.profiles.length?'Who’s watching?':'Create your first profile');
  const choices=state.profiles.map(p=>btn(p.name,()=>profileDialog(p,managing),'viewer',
    box('viewer-image',avatar(p.avatar),icon('lock')),el('span',{},p.name)));
  if(state.canCreateProfile!==false&&choices.length<state.limits.profiles)choices.push(btn('Add profile',()=>profileDialog(),'viewer add',box('avatar',icon('plus')),el('span',{},'Add profile')));
  const manage=btn('Manage Profiles',()=>{
    managing=!managing;
    heading.textContent=managing?'Manage Profiles':'Who’s watching?';
    state.profiles.forEach((p,i)=>{
      choices[i].setAttribute('aria-label',managing?'Manage '+p.name:p.name);
      choices[i].querySelector('.viewer-image svg').replaceWith(icon(managing?'pencil':'lock'));
    });
    const label=managing?'Done':'Manage Profiles';
    manage.setAttribute('aria-label',label);
    manage.replaceChildren(icon(managing?'check':'pencil'),label);
    choices[0].focus();
  },'manage-profiles',icon('pencil'),'Manage Profiles');
  screen('Profiles',box('profiles',el('header',{cls:'top'},wordmark(),btn('Sign out',logout,'help')),
    el('main',{cls:'center'},box('people',heading,box('viewers',choices),
      state.profiles.length?manage:el('p',{cls:'account-caption'},'Choose a name and a four-digit profile PIN.')),
      box('profile-links',installButton(),btn('Privacy',privacy,'text-link')))),'.viewer');
}
function profileDialog(p,managing=false){
  const lockScreen=p&&!tv;
  const d=modal(p?'Unlock '+p.name:'Add profile',lockScreen?'portrait profile-lock':'portrait');
  if(lockScreen)d.querySelector('h2').classList.add('sr');
  let selected=p?.avatar??starter[0];
  const name=el('input',{type:'text',name:'name',id:'profile-name',required:true,maxlength:24,autocomplete:'off',placeholder:'Profile name'});
  const edit=btn('Change picture',()=>choosePortrait(selected,n=>{
    selected=n;edit.replaceChildren(avatar(n),'Change picture');
  },{name:name.value.trim()}),'portrait-change select-avatar',avatar(selected),'Change picture');
  const extras=lockScreen?[el('p',{cls:'lock-status'},'Profile Lock is currently on.'),
    el('p',{cls:'lock-prompt'},'Enter your PIN to '+(managing?'manage':'access')+' this profile.')]:
    p?[avatar(p.avatar),el('p',{cls:'lead'},'Enter your 4-digit profile PIN.')]:
    [edit,el('label',{for:'profile-name',cls:'sr'},'Profile name'),name,el('p',{cls:'lead'},'Choose a 4-digit profile PIN.')];
  d.append(pinForm(4,'4-digit profile PIN',p?'Unlock':'Create profile',async pin=>{
    if(!p&&!name.value.trim())throw Error('Enter a name for this profile.');
    const next=await api(p?'unlock':'profiles',p?{id:p.id,pin,tv}:{name:name.value.trim(),avatar:selected,pin,tv});
    await transition(next,pin);
    if(managing&&state.step==='home'&&state.active===p.id&&root.querySelector('.cinema'))account();
  },extras));
  if(lockScreen)d.append(btn('Forgot PIN?',()=>{
    const help=modal('Forgot your profile PIN?');
    help.append(el('p',{},'Use the four digits you chose for '+p.name+'. Your device access code won’t unlock a profile.'),
      el('p',{},'If you can’t remember your PIN, ask your administrator for help.'),
      btn('Try again',()=>{help.close();d.querySelector('input').focus();},'primary'));
  },'forgot-pin'));
  d.querySelector(p?(tv?'.key':'input'):(tv?'.select-avatar':'#profile-name')).focus();
}
function account(){
  const d=modal(me().name,'account');
  const linked=el('p',{cls:'linked-count'},state.deviceCount+' of '+state.limits.devices+' devices linked');
  const viewer=state.active;
  let synced=false;
  const deviceCount=count=>{
    if(d.open&&state.active===viewer){
      synced=true;
      state.deviceCount=count;
      linked.textContent=count+' of '+state.limits.devices+' devices linked';
    }
  };
  api('state').then(fresh=>{if(!synced&&fresh.active===viewer)deviceCount(fresh.deviceCount);}).catch(()=>{});
  const edit=btn('Change picture',()=>choosePortrait(me().avatar,async value=>{
    const updated=await api('portrait',{avatar:value});
    if(viewer!==state.active||updated.active!==viewer)return;
    state.profiles=updated.profiles;
    state.portraitHistory=updated.portraitHistory;
    edit.replaceChildren(avatar(me().avatar),'Change picture');
    for(const image of document.querySelectorAll('.profile-link .avatar,.mobile-dock .avatar')){
      image.replaceWith(avatar(me().avatar));
    }
    announce('Profile picture saved.');
  },{name:me().name,history:state.portraitHistory}),'portrait-change',avatar(me().avatar),'Change picture');
  d.append(edit,linked,btn('Switch profile',()=>change('lock'),'primary'),
    btn('Settings',()=>settingsPage(state,api,(enabled,libraryOnly)=>{
      allowPreviews(enabled,!state.discovery||libraryOnly);
      if(view==='Clips'){
        const feed=root.querySelector('.clips-page');
        if(feed&&feed.classList.contains('library-clips')!==directClips())feed.replaceWith(clipFeed());
      }
    },logout,deviceCount),'subtle'),
    ...(state.discovery?[btn('Browse services',()=>{d.close();jumpToServices();},'subtle')]:[]),
    btn('Sign out',logout,'subtle'));
  if(!tv)d.append(downloadsButton());
  d.append(btn('Privacy',privacy,'text-link'),
    btn('Delete profile',()=>{
      const confirm=modal('Delete '+me().name+'?');
      confirm.append(el('p',{},'Your profile, list and viewing history will be permanently removed.'),
        btn('Delete profile',()=>change('delete-profile'),'action'),btn('Cancel',()=>confirm.close(),'subtle'));
    },'text-link'));
}
async function change(route,data={}){
  try {await transition(await api(route,data));}catch(e){problem(e);}
}
async function transition(next,pin){
  const turn=++transitionId;
  stopCatalog();
  stopNotifications();
  stopActivity?.();
  stopActivity=undefined;
  allDialogs().forEach(d=>d.close());
  shelfPages=new Map();
  // The server has already checked the profile PIN. Fetch the authorized
  // catalog while this device unlocks offline storage and reconciles progress.
  const offline=syncOffline(next,pin);
  const catalog=next.step==='home'?api('catalog').then(data=>({data}),error=>({error})):null;
  await offline;
  if(turn!==transitionId)return;
  allowPreviews(next.settings?.previews!==false,!next.discovery||next.settings?.libraryOnly);
  personalCatalog.clear();
  state=next;view='Home';featured=0;titles=[];charts=[];highlightsPending=false;
  byTitle.clear();byMedia.clear();
  history.replaceState(next.step==='home'?{profile:next.active}:null,'',location.pathname+location.search);
  switch(state.step){
    case 'verify':return verify();
    case 'profiles':return profiles();
    case 'home':
      try {
        const {data,error}=await catalog;
        if(turn!==transitionId)return;
        if(error)throw error;
        applyCatalog(data);
        browse();
        stopActivity=trackActivity(api);
      }catch(e){if(e.connection)await openDownloads(e);else problem(e);}
  }
}
function reloadingProfile(){
  // Keep only the picker ID in this history entry. The server still requires
  // both cookies. A new visit, back navigation or sign-in must start locked.
  const nav=performance.getEntriesByType?.('navigation')?.[0];
  const reload=nav?nav.type==='reload':performance.navigation?.type===1;
  const profile=history.state?.profile;
  if(reload&&typeof profile==='string')return profile;
}
async function boot(){
  const opening=finishIntro();
  try {
    let result,error;
    if(location.pathname==='/auth/google/callback'){
      try{result=await googleReturn(api);}catch(e){error=e.message;}
    }
    if(location.pathname==='/connect'||result?.appApproved){await opening;return connectPage(api,result);}
    const resume=!result&&!error&&!state.active?reloadingProfile():undefined;
    let next;
    if(resume||document.querySelector('meta[name="openflix-entry"]')?.content==='lock')next=await api('entry',{resume});
    else{
      const s=await api('state');
      next=s.step==='home'?await api('lock',{}):s;
    }
    await opening;
    await transition(next);
    if(error){
      const d=modal('Google sign-in');
      d.append(el('p',{role:'alert'},error),btn('Close message',()=>d.close(),'action'));
    }else if(result?.confirmReplacement)replacementDialog(api);
    else if(result?.linked){
      const d=modal('Google account linked');
      d.append(el('p',{},'Next time you can sign in with Google, then unlock your profile with its PIN.'),
        btn('Choose profile',()=>d.close(),'action'));
    }
  }catch(err){
    if(err.connection)await openDownloads(err);
    else problem(err);
  }
}
// The server supplies a new most-recent-first array after each change.
// Reuse that ordering for every tile without scanning the whole history.
const positionIndexes=new WeakMap();
function positions(){
  const list=state.progress;
  if(!positionIndexes.has(list))positionIndexes.set(list,new Map(list.map((row,i)=>[row.item,{row,i}])));
  return positionIndexes.get(list);
}
const pos=id=>!state.progress||state.settings?.resume===false?undefined:positions().get(id)?.row;
function unit(t){
  if(!t.episodes)return t;
  if(!state.progress?.length)return t.episodes[0];
  const seen=positions();
  let latest=t.episodes[0],rank=Infinity;
  for(const episode of t.episodes){
    const entry=seen.get(episode.id);
    if(entry&&entry.i<rank){latest=episode;rank=entry.i;}
  }
  return latest;
}
const meta=t=>[t.year,t.genre,t.episodes?t.episodes.length+' episodes':t.minutes?t.minutes+' min':''].filter(Boolean).join('  ·  ');
function startFilm(t,item=unit(t)){
  dismissPeek();
  const profile=state.active;
  play(t,item,state.settings?.resume===false?0:pos(item.id)?.seconds||0,api,async()=>{
    if(profile!==state.active)return;
    try {
      const fresh=await api('state');
      if(fresh.active!==profile)return transition(fresh);
      state=fresh;
      if(!allDialogs().length)refreshShelves();
      else if(document.querySelector('.detail'))updateDetailProgress(t);
    }catch(err){problem(err);}
  },{...state.settings,rating:ratingFor(t),onRate:rating=>changeRating(t,profile,rating)});
}
function rememberListing(t){
  if(!t.catalogItem)return;
  if(state.list.includes(t.id)||state.likes.includes(t.id))personalCatalog.set(t.id,t);
  else personalCatalog.delete(t.id);
}
const ratingFor=t=>state.ratings?.[t.id]??(state.likes.includes(t.id)?'like':'none');
async function changeRating(t,profile,rating){
  if(profile!==state.active)throw Error('The active profile changed.');
  const result=await api('like',{id:t.id,liked:rating==='like'||rating==='love',rating});
  if(profile!==state.active)return;
  state.likes=result.likes;state.ratings=result.ratings;
  rememberListing(t);
  for(const button of document.querySelectorAll('.preference[data-like],[data-rate-title]')){
    if(button.dataset.like===t.id)button.setAttribute('aria-pressed',String(result.likes.includes(t.id)));
    if(button.dataset.rateTitle===t.id)button.setAttribute('aria-pressed',String(ratingFor(t)!=='none'));
  }
}
function progress(item){
  const p=pos(item.id);
  return p?el('progress',{max:p.duration,value:p.seconds,'aria-label':'Watched'}):null;
}
const lookupPreviews=async (ids,signal)=>(await api('previews',{ids},false,signal)).results;
function poster(t,portrait=true,thumbnail=true){
  return t.catalogItem?servicePicture(t.catalogItem,portrait,thumbnail):t.mediaId||t.serviceArt?servicePicture(t,portrait,thumbnail):pic(t,true,thumbnail);
}
function stage(t,kind,portrait=false){
  const art=poster(t,portrait,false);
  const local=t.previewId?{id:t.previewId}:unit(t);
  return attachTrailer(previewStage(local,art,lookupPreviews,t.previewId?'clip':kind),t,api);
}
function preference(t,like=false,compact=true){
  const field=like?'likes':'list';
  const label=like?'Like '+t.title:compact?'My List · '+t.title:'My List';
  const control=btn(label,async()=>{
    const viewer=state.active;
    const on=!state[field].includes(t.id);
    control.disabled=true;
    try{
      const fresh=await api(like?'like':'list',like?{id:t.id,liked:on}:{id:t.id,saved:on});
      if(viewer!==state.active)return;
      state[field]=fresh[field];
      if(like)state.ratings=fresh.ratings;
      rememberListing(t);
      for(const related of document.querySelectorAll('[data-save-title]')){
        if(!like&&related.dataset.saveTitle===t.id){
          related.setAttribute('aria-pressed',String(on));
          related.replaceChildren(icon(on?'check':'plus'),'My List');
        }
      }
      render();
      announce(like?(on?'Liked':'Like removed'):(on?'Added to My List':'Removed from My List'));
      if(['My List','My Openflix'].includes(view)&&!allDialogs().length){dismissPeek();refreshShelves();}
    }catch(err){problem(err);}finally{control.disabled=false;}
  },compact?'circle preference':'secondary');
  if(like)control.dataset.like=t.id;
  if(!like&&!compact)control.dataset.saveTitle=t.id;
  function render(){
    const on=state[field].includes(t.id);
    control.setAttribute('aria-pressed',String(on));
    control.replaceChildren(icon(like?'like':on?'check':'plus'),...(compact?[]:['My List']));
  }
  render();
  return control;
}
function quickView(t){
  const resume=pos(unit(t).id);
  return previewCard(t,stage(t),[
    btn((resume?'Resume ':'Play ')+t.title,()=>startFilm(t),'circle play-now',icon('play')),
    preference(t),preference(t,true)
  ],()=>details(t));
}
let focusTimer;
function card(t) {
  if(t.catalogItem){
    const button=btn(t.title,()=>details(t),'tile svc-tile',poster(t),el('span',{cls:'tile-name'},t.title));
    button.dataset.titleId=t.id;
    return button;
  }
  const tile=btn(t.title,()=>details(t),'tile'+(t.fromFolder&&!t.mediaId?' drive':''),t.mediaId?servicePicture(t,(handheld()&&view!=='Search')||!!t.chartLabel,true):t.fromFolder?box('film-type',icon(t.episodes?'series':'movie'),meta(t)):pic(t,true,true),
    el('span',{cls:'tile-name'},t.title),progress(unit(t)));
  tile.dataset.titleId=t.id;
  cardBadges(tile,t);
  enablePeek(tile,()=>quickView(t));
  if(tv){
    tile.onfocus=()=>{
      clearTimeout(focusTimer);
      focusTimer=setTimeout(()=>{
        if(document.activeElement!==tile)return;
        const feature=document.querySelector('.hero');
        if(feature&&feature.getBoundingClientRect().bottom>innerHeight*.32){
          if(feature.dataset.titleId!==t.id)feature.replaceWith(hero(t));
        }else{
          tile.append(stage(t));
        }
      },280);
    };
    tile.onblur=()=>{clearTimeout(focusTimer);tile.querySelector('.preview-stage')?.remove();};
  }
  return tile;
}
function updateDetailProgress(t){
  const dialog=[...document.querySelectorAll('dialog.detail[open]')].reverse().find(d=>d.dataset.libraryTitle===t.id);
  if(!dialog)return;
  const label=pos(unit(t).id)?'Resume':'Play';
  const playBtn=dialog.querySelector('.detail-play');
  playBtn.setAttribute('aria-label',label);
  playBtn.replaceChildren(icon('play'),label);
  if(dialog.refreshMobile)return dialog.refreshMobile();
  dialog.querySelectorAll('.episode').forEach((b,i)=>{
    const e=t.episodes[i];
    b.querySelector('progress')?.remove();
    if(pos(e.id))b.append(progress(e));
  });
}
// Keep catalog-only choices separate from local media IDs. Resolve them on
// the user's own shelves, never while loading Home or starting playback.
const catalogPick=item=>({...item,id:'catalog:'+item.id,catalogItem:item});
async function readPersonalCatalog(main){
  const viewer=state.active;
  const ids=[...new Set([...state.list,...state.likes])].filter(id=>id.startsWith('catalog:'));
  try{
    for(let i=0;i<ids.length;i+=48){
      const {results}=await api('saved-listings',{ids:ids.slice(i,i+48)});
      if(!main.isConnected||viewer!==state.active)return;
      for(const item of results)personalCatalog.set('catalog:'+item.id,catalogPick(item));
      refreshShelves();
    }
  }catch(e){if(main.isConnected&&viewer===state.active)announce(e.message);}
}
function savedDetails(item){
  const d=modal(item.title,'detail svc-detail',refreshShelves);
  const local=byTitle.get(item.playableId);
  const area=attachTrailer(previewStage(item,servicePicture(item)),item,api);
  const info=el('p',{role:'status',cls:'svc-explain'});
  if(local){
    const open=btn('Open library copy',()=>{d.close();details(local);},'primary',icon('play'),'Open library copy');
    info.textContent='Available in your library.';
    return catalogDetails(item,d,area,open,info);
  }
  const request=btn('Request',async()=>{
    request.disabled=true;
    try{
      const result=await api('request',{id:item.id,want:!item.requested});
      if(!d.open)return;
      item.requested=result.requested;
      paint();
    }catch(e){info.textContent=e.message;}
    finally{request.disabled=false;}
  },'primary');
  function paint(){
    const on=!!item.requested;
    request.setAttribute('aria-label',(on?'Cancel request for ':'Request ')+item.title);
    request.setAttribute('aria-pressed',String(on));
    request.replaceChildren(icon(on?'close':'plus'),on?'Cancel request':'Request');
    info.textContent=on?'Requested. Check Notifications for updates.':'Request a library copy to watch this title.';
  }
  paint();
  catalogDetails(item,d,area,request,info);
}
function catalogDetails(item,d,area,request,info){
  const pick=catalogPick(item);
  rememberListing(pick);
  const error=el('p',{role:'alert',cls:'error'});
  if(handheld())return titlePage(d,pick,area,request,[info,error]);
  d.querySelector('h2').before(area);
  d.append(box('detail-body',el('p',{cls:'meta'},[item.kind==='series'?'Show':'Movie',item.year].filter(Boolean).join(' · ')),
    box('actions',request,preference(pick,false,false),preference(pick,true)),titleDescription(item,api),info,error));
  request.focus({preventScroll:true});
}
function titlePage(d,t,area,main,supplement=[]){
  const viewer=state.active;
  const local=!t.catalogItem;
  const current=()=>unit(t);
  const provider=t.providers?.map(shortProviderName).filter(Boolean).join(' · ')||(t.episodes?'Openflix':'');

  // Keep the library by reference. Build artwork and controls only for visible recommendations.
  const related={titles,open:details,art:item=>poster(item,true,true)};
  const reminder=t.episodes?async enabled=>{
    const result=await api('reminder',{id:t.id,enabled});
    if(viewer!==state.active)throw Error('The active profile changed.');
    const ids=new Set(state.reminders);
    if(result.enabled)ids.add(t.id);else ids.delete(t.id);
    state.reminders=[...ids];
    return result.enabled;
  }:null;
  const dock=!t.episodes&&t.kind!=='series'?mobileDock(name=>{
    for(const dialog of allDialogs().reverse())dialog.close();
    if(name!==view)navigate(name);
  }):null;
  function trailer(){
    const part=box('title-trailers');
    const message=el('p',{role:'status'},'Checking previews…');
    const clip=local?stage(t):null;
    part.append(message);
    const display=kind=>{
      if(!d.open)return;
      if(!kind){message.textContent='No preview available for this title yet.';return;}
      clip.preview.known=kind;
      part.replaceChildren(clip,el('strong',{},t.title+' · Preview'));
      if(state.settings?.previews===false||matchMedia('(prefers-reduced-motion: reduce)').matches||navigator.connection?.saveData){
        part.append(el('p',{},'Preview autoplay is off.'));
      }
    };
    if(!clip||clip.preview.known)display(clip?.preview.known);
    else lookupPreviews([current().id]).then(matches=>display(matches[0]?.kind)).catch(()=>display());
    return part;
  }
  mobileTitle(d,t,{stage:area,main,supplement,description:titleDescription(t.catalogItem||t,api),
    provider,related,dock,trailer,api,current,play:local?item=>startFilm(t,item):null,progress,poster,
    save:preference(t,false,false),reminder,reminded:state.reminders?.includes(t.id),
    rating:()=>ratingFor(t),rate:value=>changeRating(t,viewer,value)});
}
function details(t){
  dismissPeek();
  if(t.catalogItem)return savedDetails(t.catalogItem);
  const d=modal(t.title,'detail',refreshShelves);
  d.dataset.libraryTitle=t.id;
  const label=pos(unit(t).id)?'Resume':'Play';
  const playBtn=btn(label,()=>startFilm(t),'primary detail-play',icon('play'),label);
  if(handheld())return titlePage(d,t,stage(t),playBtn);
  d.querySelector('h2').before(stage(t));
  const actions=box('actions',playBtn,preference(t,false,false),preference(t,true));
  if(t.episodes){
    const viewer=state.active;
    const reminder=btn('Episode reminders',async()=>{
      reminder.disabled=true;
      try{
        const {enabled}=await api('reminder',{id:t.id,enabled:!state.reminders.includes(t.id)});
        if(viewer!==state.active)return;
        state.reminders=state.reminders.filter(id=>id!==t.id);
        if(enabled)state.reminders.push(t.id);
        paint();
      }catch(error){problem(error);}
      finally{reminder.disabled=false;}
    },'secondary');
    function paint(){
      const on=state.reminders.includes(t.id);
      reminder.setAttribute('aria-pressed',String(on));
      reminder.textContent=on?'Reminders on':'Set reminders';
    }
    paint();actions.append(reminder);
  }
  d.append(box('detail-body',el('p',{cls:'meta'},meta(t)),actions,titleDescription(t,api)));
  if(!tv)d.append(downloadButton(t,unit(t),api));
  if(t.episodes){
    d.append(el('h3',{},'Episodes'),...t.episodes.map(e=>btn('Play '+e.title,()=>startFilm(t,e),'episode',
      icon('play'),el('span',{},'S'+e.season+' E'+e.episode+' · '+e.title),el('small',{},e.minutes?e.minutes+' min':''),progress(e))));
  }
  playBtn.focus({preventScroll:true});
}
function shelf(name,items,draw=card){
  if(!items.length)return null;
  const strip=box('strip',...items.map((t,i)=>el('div',{role:'group','aria-roledescription':'slide','aria-label':(i+1)+' of '+items.length},draw(t))));
  const step=dir=>{
    const end=strip.scrollWidth-strip.clientWidth;
    const x=strip.scrollLeft;
    strip.scrollTo({left:dir<0&&x<2?end:dir>0&&x>end-2?0:x+dir*strip.clientWidth*.86});
  };
  const more=box('controls',btn('Previous in '+name,()=>step(-1),'circle',icon('left')),btn('Next in '+name,()=>step(1),'circle',icon('right')));
  let settled;
  strip.onscroll=()=>{
    clearTimeout(settled);
    settled=setTimeout(()=>{
      const left=strip.getBoundingClientRect().left+10;
      const first=[...strip.children].findIndex(n=>n.getBoundingClientRect().right>left);
      if(first>=0)announce(name+', '+(first+1)+' of '+items.length);
    },220);
  };
  function fit(){more.hidden=strip.scrollWidth<=strip.clientWidth+1;}
  requestAnimationFrame(fit);
  if('ResizeObserver'in window){
    const r=new ResizeObserver(()=>{if(!strip.isConnected)r.disconnect();else fit();});r.observe(strip);
  }
  return el('section',{cls:'shelf','aria-label':name,'aria-roledescription':'carousel'},
    box('rail-head',el('h2',{},name),more),strip);
}
const watching=()=>[...new Set(state.progress.map(r=>byMedia.get(r.item)).filter(Boolean))];
const picksById=ids=>ids.map(id=>byTitle.get(id)||personalCatalog.get(id)).filter(Boolean);
const latest=()=>[...titles].sort((a,b)=>(b.year||0)-(a.year||0));
function refreshShelves(){
  if(state.step==='home'&&view==='My Openflix'){
    root.querySelector('.my-openflix')?.refreshRows(state,personalTitles());
    return;
  }
  const shelves=document.querySelector(view==='Home'?'.library-rows':'.shelves');
  if(!shelves||state.step!=='home')return;
  if(view==='My List'){showList(shelves);return;}
  if(view!=='Home')return;
  const liked=new Set(picksById(state.likes).map(t=>t.genre).filter(Boolean));
  const likedIds=new Set(state.likes);
  const suggestions=titles.filter(t=>!likedIds.has(t.id)&&t.id!==titles[featured]?.id)
    .sort((a,b)=>Number(liked.has(b.genre))-Number(liked.has(a.genre)));
  const continuing=watching();
  const library=titles;
  const groups=(!state.discovery||handheld()
    ?[['Continue Watching',continuing],['From Your Library',library]]
    :[['Continue watching',continuing],['From Your Library',library],['We Think You’ll Love These',suggestions]]
  ).filter(([,items])=>items.length);
  const title=titles[featured];
  const action=root.querySelector('.mobile-feature:not([data-platform]) .primary');
  if(action&&title){
    const label=mobilePlayLabel(title);
    action.setAttribute('aria-label',label);
    action.replaceChildren(icon('play'),label);
  }
  const existing=[...shelves.children];
  // Compare data before building any cards. Closing an unchanged detail
  // sheet should retain the rows, focus, scroll positions and decoded art.
  const signature=groups.map(([name,items])=>name+':'+items.map(t=>t.id).join()).join('|');
  if(existing.length&&shelves.signature===signature){
    shelves.querySelectorAll('.tile').forEach(b=>{
      const t=byTitle.get(b.dataset.titleId);
      const p=t&&pos(unit(t).id),meter=b.querySelector('progress');
      if(!p)meter?.remove();
      else if(!meter)b.append(progress(unit(t)));
      else if(meter.value!==p.seconds||meter.max!==p.duration){meter.max=p.duration;meter.value=p.seconds;}
    });
    return;
  }
  shelves.signature=signature;
  shelves.replaceChildren(...groups.map(([name,items])=>shelf(name,items)));
  pruneArtwork();
}
function showList(target){
  if(handheld()){
    const saved=picksById(state.list);
    target.replaceChildren(saved.length?box('grid',saved.map(card)):
      box('empty',el('p',{},'Save a movie or show to find it here.'),btn('Browse titles',()=>navigate('Home'),'primary')));
    return;
  }
  const rows=[shelf('Continue watching',watching()),shelf('My List',picksById(state.list)),
    shelf('Titles You Liked',picksById(state.likes))].filter(Boolean);
  target.replaceChildren(...(rows.length?rows:[box('empty',el('p',{},'Save a title to My List or like it to find it here.'),btn('Browse titles',()=>navigate('Home'),'primary'))]));
}
function featureBadges(banner,t){
  banner.querySelector('.feature-badges')?.remove();
  if(!t?.newEpisode&&!t?.rank)return;
  banner.append(box('feature-badges',
    t.newEpisode?el('span',{},icon('series'),'New episode'):null,
    t.rank?el('span',{title:'Netflix Philippines · Week ending '+t.week},
      el('b',{},'TOP',el('br'),'10'),'#'+t.rank+' in '+(t.episodes?'Shows':'Movies')):null));
}
const mobilePlayLabel=t=>pos(unit(t).id)?'Resume':t.episodes?'Play Show':'Play Movie';
function hero(t=titles[featured],provider,controls){
  const mobile=handheld();
  const local=provider?byTitle.get(t.playableId):t;
  const show=provider?t.kind==='series':!!t.episodes;
  const info=[show?'Show':'Movie',provider?shortProviderName(provider):t.genre,t.year,durationLabel(t)].filter(Boolean);
  const open=()=>local?details(local):controls.details(t);
  const label=local&&(mobile?mobilePlayLabel(local):pos(unit(local).id)?'Resume':'Play');
  const primary=local?btn(label,()=>startFilm(local),'primary',icon('play'),label):controls.request(t);
  const title=mobile&&local?btn('More info',open,'feature-title',t.title):
    mobile?el('span',{cls:'feature-title'},t.title):t.title;
  const banner=el('section',{cls:mobile?'hero mobile-feature':'hero','aria-label':'Featured','data-title-id':t.id},
    provider?controls.stage(t,mobile):stage(t,undefined,mobile),
    mobile?null:el('span',{cls:'monogram','aria-hidden':'true'}),
    box('hero-copy',el('h1',{},title),el('p',{cls:'meta'},info.map(text=>el('span',{},text))),
      mobile?null:titleDescription(t,api,'synopsis'),
      box('actions',primary,mobile&&local?preference(local,false,false):btn('More info',open,'secondary','More Info'))));
  if(mobile)banner.append(btn('Open details for '+t.title,open,'open-feature',el('span',{cls:'sr'},t.title)));
  if(provider)banner.dataset.platform=provider;
  if(mobile&&t.title.length>28)banner.classList.add('long-title');
  if(local)banner.dataset.libraryTitle=local.id;
  const cover=banner.querySelector('img');
  if(cover){cover.loading='eager';cover.setAttribute('fetchpriority','high');}
  if(!tv)featureBadges(banner,t);
  return banner;
}

// Store only an ordinal, never profile details, history or a third-party URL.
// Cycle the services first, then step down each service's weekly chart.
let featureTurn;
function homeShowcase(main){
  let features=[],controls,failures=0;
  const key='openflix.home.platformTurn';
  function next(){
    if(featureTurn===undefined){
      try{featureTurn=Number(sessionStorage.getItem(key));}catch{/* Private browsing. */}
      if(!Number.isSafeInteger(featureTurn)||featureTurn<=0)featureTurn=Math.floor(Math.random()*features.length);
    }
    const group=features[featureTurn%features.length];
    const pick=group[Math.floor(featureTurn/features.length)%group.length];
    featureTurn++;
    try{sessionStorage.setItem(key,String(featureTurn));}catch{/* Retain the in-memory cursor. */}
    return pick;
  }
  function display(banner){
    const before=main.querySelector('.feature-pending,.hero');
    const focus=document.activeElement;
    const restore=tv&&(before?.contains(focus)||before?.classList.contains('feature-pending')&&focus.matches('.browse [aria-current]'));
    if(before)before.replaceWith(banner);
    else main.prepend(banner);
    if(restore)banner.querySelector(focus.matches('.secondary')?'.secondary':'.primary')?.focus({preventScroll:true});
  }
  function rotate({item,provider}=next()){
    const banner=hero(item,provider,controls);
    banner.querySelector('.preview-stage').preview.advance=failed=>{
      if(!banner.isConnected||!features.length||allDialogs().length||banner.querySelector('[aria-disabled=true][data-service-request]'))return;
      if(banner.contains(document.activeElement)&&(!tv||!document.activeElement.closest('.actions')))return;
      failures=failed?failures+1:0;
      if(failures>=features.length||features.length===1&&features[0].length===1)return;
      const following=next();
      // Swap only the card promoted into the banner. Keep every other
      // poster, horizontal position and remote target in place.
      const promoted=[...main.querySelectorAll('.platform-picks [data-listing]')]
        .find(card=>card.dataset.listing===following.item.id);
      if(promoted?.contains(document.activeElement))return;
      if(promoted)promoted.replaceWith(controls.card(item,handheld()));
      rotate(following);
    };
    display(banner);
  }
  return (data,tools)=>{
    if(!data){main.querySelector('.feature-pending')?.remove();return;}
    controls=tools;features=data.features;
    const current=main.querySelector('.hero');
    if(features.length){
      const active=features.flat().find(({item,provider})=>item.id===current?.dataset.titleId&&provider===current.dataset.platform);
      if(!active)rotate();
      else if(current.dataset.libraryTitle!==byTitle.get(active.item.playableId)?.id)rotate(active);
      else current.querySelector('[data-service-request]')?.paint?.();
    }else if(titles.length){
      // Standalone installations may have a local library and no preview feeds.
      if(!current||current.dataset.platform){featured=chooseFeature();display(hero());}
    }else main.querySelector('.feature-pending,.hero')?.remove();
    const rail=main.querySelector('.platform-picks');
    const selected=main.querySelector('.hero')?.dataset.titleId;
    const items=data.picks.map(pick=>pick.item).filter(item=>item.id!==selected).slice(0,24);
    const left=rail.querySelector('.strip')?.scrollLeft;
    const focus=document.activeElement;
    const id=rail.contains(focus)&&focus.closest('[data-listing]')?.dataset.listing;
    const row=shelf('Your Next Watch',items,item=>controls.card(item,handheld()));
    rail.replaceChildren(...(row?[row]:[]));
    if(row&&left)row.querySelector('.strip').scrollLeft=left;
    if(row&&id){
      const card=[...row.querySelectorAll('[data-listing]')].find(node=>node.dataset.listing===id);
      (card?.querySelector(focus.matches('.svc-request')?'.svc-request':'.tile')||row.querySelector('.tile'))?.focus({preventScroll:true});
    }
  };
}
async function jumpToServices(){
  const q=view==='Search'?document.querySelector('#provider-search')?.value:'';
  if(view!=='Home')await navigate('Home');
  focusServices(q);
}
async function navigate(next,record=true) {
  if(Date.now()-catalogChecked>30000||Date.now()-catalogTime>=15*60000){
    try{if(!await readCatalog())return;}
    catch(e){if(state.step==='home')problem(e);return;}
  }
  if(next==='Services')next='Home';
  view=next;
  if(record&&location.hash!=='#'+encodeURIComponent(view))history.pushState({view,profile:state.active},'', '#'+encodeURIComponent(view));
  browse();
}
function moreShelves(){
  return box('more-library',shelf('Movies',latest().filter(t=>!t.episodes)),shelf('Series',titles.filter(t=>t.episodes)),
    shelf('Under five minutes',titles.filter(t=>t.minutes&&t.minutes<5)));
}
// Keep the provider search, horizontal scroll and remote target in place when
// a folder scan changes the library. Only rebuild the local rows on a change.
function updateLibraryRows(main,panel){
  const focus=document.activeElement;
  const local=main.contains(focus)&&!panel.contains(focus);
  const id=local&&focus.closest('[data-title-id]')?.dataset.titleId;
  const anchor=panel.getBoundingClientRect().top;
  const strips=new Map([...main.querySelectorAll(':scope > div:not(.service-panel) .strip')]
    .map(strip=>[strip.parentElement.getAttribute('aria-label'),strip.scrollLeft]));
  const feature=main.querySelector('.hero');
  const chosen=titles.find(t=>t.id===feature?.dataset.titleId);
  if(feature&&!feature.dataset.platform){
    if(!titles.length)feature.remove();
    else if(!chosen||chosen.fromFolder)feature.replaceWith(hero(chosen));
  }
  main.querySelector('.library-rows').replaceChildren();
  refreshShelves();
  main.querySelector('.more-library').replaceWith(moreShelves());
  for(const strip of main.querySelectorAll(':scope > div:not(.service-panel) .strip')){
    const left=strips.get(strip.parentElement.getAttribute('aria-label'));
    if(left)strip.scrollLeft=left;
  }
  if(anchor<innerHeight&&anchor+panel.offsetHeight>0)window.scrollBy(0,panel.getBoundingClientRect().top-anchor);
  if(local&&!focus.isConnected){
    const next=[...main.querySelectorAll('.tile')].find(t=>t.dataset.titleId===id);
    (next||main.querySelector('.hero .primary')||panel.querySelector('button'))?.focus({preventScroll:true});
  }
}
function categoryLibrary(category){
  const items=latest().filter(t=>category==='movie'?!t.episodes:!!t.episodes);
  return el('section',{cls:'category-library',hidden:!items.length},
    el('h2',{},'Available to play'),box('grid',items.map(card)));
}
function searchAction(id,name){
  const title=byTitle.get(id);
  if(!title)return null;
  const action=title.episodes?'Choose episode':pos(unit(title).id)?'Resume':'Play';
  return btn(action+' '+name,()=>title.episodes?details(title):startFilm(title),
    'svc-quick-play',icon('play'));
}
function localSearch(){
  const input=el('input',{id:'provider-search',type:'search',placeholder:'Search movies, shows and episodes',autocomplete:'off','aria-label':'Search your library'});
  const results=box('grid'),status=el('p',{role:'status'});
  const more=btn('Show more',()=>render(false),'secondary');
  const rows=titles.map(t=>[t,[t.title,t.genre,t.year,t.tmdbId,...(t.episodes||[]).map(e=>e.title)].join(' ').toLowerCase()]);
  let matches=[],count=0;
  function render(reset=true){
    if(reset){
      results.replaceChildren();
      const words=input.value.trim().toLowerCase().split(/\s+/);
      matches=rows.filter(([,name])=>words.every(w=>name.includes(w)));
      count=0;
      status.textContent=matches.length===1?'1 title':matches.length+' titles';
    }
    const batch=matches.slice(count,count+48);
    results.append(...batch.map(([t])=>card(t)));
    if(!reset)results.children[count]?.focus();
    count+=batch.length;
    more.hidden=count===matches.length;
  }
  input.addEventListener('input',()=>render());
  render();
  return box('local-search',input,status,results,more);
}
function localHome(main){
  if(titles.length){
    featured=chooseFeature();
    main.append(hero(),box('shelves',box('library-rows')));
    if(titles.length>8)main.append(moreShelves());
    return;
  }
  const owner=state.owner&&!tv;
  main.append(el('section',{cls:'library-welcome'},
    el('img',{src:'/brand.svg',width:62,height:62,alt:''}),
    el('h1',{},owner?'Add your first drive':'Your library is ready'),
    el('p',{},owner?'Connect a folder or mounted network drive on your server. Openflix reads the originals in place.':'Movies and shows will appear here when your administrator adds a folder.'),
    owner?el('code',{},'node owner.mjs add-folder "/path/to/movies"'):null,
    owner?btn('Media sources',()=>sourcePanel(api),'primary'):btn('Refresh',()=>boot(),'secondary')));
}
function watchLibrary(main){
  const timer=setInterval(async()=>{
    if(document.hidden||allDialogs().length||!main.isConnected)return;
    try{
      const fresh=await api('catalog?since='+libraryRevision);
      if(!fresh.unchanged&&main.isConnected&&!allDialogs().length){
        applyCatalog(fresh);
        browse();
      }
    }catch{/* Retry on the next scan. */}
  },60000);
  stopCatalog=()=>clearInterval(timer);
}
window.addEventListener('openflix:sources',async()=>{
  const viewer=state.active;
  try{
    const data=await api('catalog');
    if(!viewer||state.active!==viewer||state.step!=='home')return;
    applyCatalog(data);
    if(view==='Home'&&!state.discovery){
      const main=root.querySelector('main.home');
      if(main){main.replaceChildren();localHome(main);refreshShelves();}
    }
  }catch{catalogChecked=0;}
});
function catalogServices(main,category='all'){
  const home=view==='Home',searchPage=view==='Search';
  const active=state.active;
  let timer,flight,stopped=false,lastPoll=Date.now();
  const current=()=>!stopped&&main.isConnected&&state.step==='home'&&active===state.active;
  async function refresh(force){
    const complete=force||highlightsPending||Date.now()-catalogTime>=15*60000;
    const data=await api(complete?'catalog':'catalog?since='+libraryRevision);
    if(!current())return;
    if(data.unchanged){catalogChecked=Date.now();return;}
    const changed=libraryRevision!==data.revision;
    applyCatalog(data);
    if(changed){
      if(home)updateLibraryRows(main,panel);
      else if(!searchPage)main.querySelector('.category-library')?.replaceWith(categoryLibrary(category));
    }
    const updates=new Map(titles.map(t=>[t.id,t]));
    const banner=main.querySelector('.hero');
    if(banner&&!banner.dataset.platform&&!tv)featureBadges(banner,updates.get(banner.dataset.titleId));
    for(const tile of main.querySelectorAll('.tile[data-title-id]')){
      const item=updates.get(tile.dataset.titleId);
      if(item&&!tile.closest('.charts'))cardBadges(tile,item);
    }
    panel.updateCharts(charts,changed||!highlightsPending,changed);
  }
  function schedule(){
    clearTimeout(timer);
    if(!stopped)timer=setTimeout(check,highlightsPending?15000:60000);
  }
  function sync(force=false){
    if(!flight){
      lastPoll=Date.now();
      flight=refresh(force).finally(()=>{flight=null;schedule();});
    }
    return flight;
  }
  function check(){
    if(!current())return;
    if(document.hidden||allDialogs().length){schedule();return;}
    sync().catch(()=>{ /* Keep the last valid library until the next poll. */ });
  }
  function resume(){if(Date.now()-lastPoll>=5000)check();}
  window.addEventListener('focus',resume);
  document.addEventListener('visibilitychange',resume);
  stopCatalog=()=>{
    stopped=true;clearTimeout(timer);
    panel.stop();
    window.removeEventListener('focus',resume);
    document.removeEventListener('visibilitychange',resume);
  };
  const panel=serviceShelves(async(path,body,keepalive,signal)=>{
    // Cache only the three unfiltered shelf variants for this unlocked
    // viewer. Catalog refresh, request changes and profile switches reset it.
    const pages=shelfPages;
    const key=path==='providers'&&body.batch&&body.kind;
    const cached=key&&pages.get(key);
    if(cached&&cached.until>Date.now())return cached.page;
    const page=await api(path,body,keepalive,signal);
    // A manual filter or My requests can see a scan before the next poll.
    if(current()&&page.revision&&page.revision!==libraryRevision){
      await sync(true);
      if(current()&&!signal?.aborted&&page.revision!==libraryRevision)return api(path,body,keepalive,signal);
    }
    if(key&&current()&&!signal?.aborted&&pages===shelfPages&&page.batches&&!page.missing?.length)
      pages.set(key,{page,until:Date.now()+60000});
    return page;
  },(id,listing)=>{
    const title=byTitle.get(id);
    if(!title)return null;
    if(!listing)return card(title);
    const combined={...title,chartLabel:listing.chartLabel,previewId:listing.previewId,youtube:listing.youtube,
      mediaId:title.mediaId||listing.mediaId,serviceArt:title.serviceArt||listing.serviceArt};
    if(!title.hasSynopsis&&listing.description){
      combined.description=listing.description;
      combined.hasSynopsis=listing.hasSynopsis;
    }
    return card(combined);
  },'',charts,{category,searchPage,searchAction,onListing:catalogDetails,titleIndex:state.titleIndex,recommendations:()=>latest().slice(0,12),
    onHome:home?homeShowcase(main):null});
  schedule();
  return panel;
}
function desktopHeader(){
  const nav=(name,i,cls='',label=name)=>{
    const b=btn(label,()=>navigate(name),'nav '+cls,i?icon(i):null,el('span',{},label));
    if(view===name)b.setAttribute('aria-current','page');
    return b;
  };
  const logo=btn('Openflix home',()=>navigate('Home'),'logo',wordmark());
  const menu=el('nav',{'aria-label':'Browse'},nav('Home','home'),nav('Series','series','category','Shows'),nav('Movies','movie','category'),
    nav('New Releases',null,'recent'),nav('Clips','clips'),nav('My List','list','personal','My Openflix'));
  const search=nav('Search','search','find');
  const bell=notificationButton(api,state.active);
  const profile=btn('Viewer menu for '+me().name,account,'profile-link',avatar(me().avatar),icon('down'));
  if(tv)menu.prepend(search);else menu.append(search);
  return el('header',{cls:'top browse'},...(tv?[profile,bell,menu,logo]:[logo,menu,bell,profile]));
}
function mobileDock(select=navigate){
  const selected=view==='My List'?'My Openflix':['Series','Movies','New Releases'].includes(view)?'Home':view;
  const tabs=[['Home','dockHome'],['Clips','dockClips'],['Search','search'],['My Openflix']];
  const previous=[...root.querySelectorAll('.dock-tab')].findIndex(b=>b.hasAttribute('aria-current'));
  const dock=el('nav',{cls:'mobile-dock','aria-label':'Browse'},tabs.map(([name,symbol],index)=>{
    const tab=btn(name,()=>select(name),'dock-tab',symbol?icon(symbol):avatar(me().avatar),el('span',{cls:'dock-label'},name));
    if(selected===name){
      tab.setAttribute('aria-current','page');
      if(previous!==-1)tab.style.setProperty('--dock-shift',(previous-index)*100+'%');
    }
    return tab;
  }));
  return dock;
}
function mobileHeader(){
  const head=el('header',{cls:'browse mobile-bar'},mobileDock());
  if(['Clips','Search','My Openflix'].includes(view))return head;
  const download=downloadsButton();
  download.classList.add('mobile-download');
  download.replaceChildren(icon('saveDown'));
  const heading=view==='Series'?'Shows':view;
  const brand=view==='My List'
    ?btn('Back from My List',()=>history.back(),'mobile-title',icon('back'),heading)
    :btn('Openflix home',()=>navigate('Home'),'mobile-title',
      el('span',{cls:'monogram','aria-hidden':true}),heading);
  head.prepend(box('mobile-mast',brand,download,notificationButton(api,state.active)));
  if(view==='My List')return head;
  const chips=box('mobile-categories');
  chips.setAttribute('role','group');
  chips.setAttribute('aria-label','Browse categories');
  for(const [name,target] of [['Holidays','Holidays'],['Shows','Series'],['Movies','Movies'],['My List','My List'],['New Releases','New Releases'],['Browse services','Services']]){
    if(!state.discovery&&(target==='Services'||target==='Holidays'))continue;
    const chip=btn(name,async()=>{
      if(target==='Services')return jumpToServices();
      if(target==='Holidays'){
        await navigate('Search');
        const input=root.querySelector('#provider-search');
        if(input){input.value='Christmas';input.dispatchEvent(new Event('input'));}
        return;
      }
      navigate(view===target?'Home':target);
    },'mobile-chip');
    if(view===target)chip.setAttribute('aria-pressed','true');
    chips.append(chip);
  }
  head.append(chips);
  return head;
}
function directClips(){return !state.discovery||!!state.settings?.libraryOnly||!state.settings?.rankedEmbeds;}
function clipFeed(){
  return clipsPage({api,titles,unit,pos,startFilm,preference,details,libraryOnly:directClips()});
}
function browse(){
  stopCatalog();
  stopNotifications();
  const mobile=handheld();
  if(!mobile&&view==='My Openflix')view='My List';
  const head=mobile?mobileHeader():desktopHeader();
  const main=el('main',{cls:view==='Home'?'home':view==='Clips'?'clips-view':view==='My Openflix'?'my-page':view==='My List'?'mine library':'library',id:'main'});
  if(!state.discovery)watchLibrary(main);
  if(view==='Home'&&!state.discovery)localHome(main);
  else if(view==='Home'){
    const services=catalogServices(main);
    main.append(el('div',{cls:'feature-pending','aria-hidden':'true'}),
      box('shelves',box('platform-picks'),box('library-rows')),services,moreShelves());
  }
  else if(view==='Clips')main.append(clipFeed());
  else if(view==='My Openflix')main.append(myOpenflix({state,titles:personalTitles(),me:me(),account,downloadsButton,notificationButton,api,unit,pos,details,startFilm,preference,navigate,poster}));
  else {
    if(mobile&&view==='Search')main.classList.add('mobile-search-page');
    main.append(el('h1',{cls:view==='My List'||mobile?'sr':''},view==='My List'&&!mobile?'My Openflix':view==='Series'?'Shows':view));
    if(['Search','Movies','Series'].includes(view)){
      main.classList.add('discovery');
      const category=view==='Movies'?'movie':view==='Series'?'series':'all';
      if(state.discovery)main.append(catalogServices(main,category));
      else if(category==='all')main.append(localSearch());
      if(category!=='all')main.append(categoryLibrary(category));
    }
    else if(view==='My List')main.append(box('shelves'));
    else if(view==='New Releases')main.append(box('grid',latest().map(card)));
  }
  screen(view,box(mobile?'cinema mobile-shell'+(view==='Home'?' mobile-home':''):'cinema',el('a',{href:'#main',cls:'skip'},'Skip to titles'),head,main,
    mobile?null:el('footer',{},btn('Privacy',privacy,'text-link'),
      state.discovery?el('a',{cls:'episode-credit',href:'https://www.tvmaze.com/',target:'_blank',rel:'noopener noreferrer'},'Episode dates from TVmaze'):null)),view==='Home'?'.hero .primary,.library-welcome button':view==='Search'?'#provider-search':main.classList.contains('discovery')&&state.discovery?'.svc-filter':'.tile');
  if(view!=='My Openflix')refreshShelves();
  if(view==='My Openflix'||view==='My List')readPersonalCatalog(main);
  if(mobile){
    const chip=head.querySelector('.mobile-chip[aria-pressed=true]');
    if(chip&&chip.offsetLeft+chip.offsetWidth>innerWidth)chip.parentElement.scrollLeft=chip.offsetLeft-16;
  }
  if(tv&&document.activeElement===document.body)head.querySelector('[aria-current]')?.focus({preventScroll:true});
  if(view==='Search'&&!mobile)main.querySelector('input').focus();
}
window.addEventListener('scroll',()=>document.querySelector('.browse')?.classList.toggle('solid',scrollY>24),{passive:true});
window.addEventListener('popstate',e=>{
  if(state.step!=='home')return;
  if(allDialogs().length){allDialogs().pop().close();return;}
  navigate(e.state?.view||'Home',false);
});
monitorPreviews();
enableRemote(()=>{
  if(tv&&state.step==='home'&&!document.activeElement.closest('.browse')){
    const current=root.querySelector('.browse [aria-current]');
    if(current){
      current.focus({preventScroll:true});
      window.scrollTo(0,0);
      return true;
    }
  }
  if(state.step==='home'&&view!=='Home'){navigate('Home');return true;}
  if(tv)return false;
  if(state.step==='home'){account();return true;}
  return false;
});
startUpdates();
boot();
