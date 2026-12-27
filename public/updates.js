import {btn,el,tv} from './ui.js';
import {offlineBusy} from './offline.js';

const current=document.querySelector('meta[name="openflix-build"]')?.content;
const valid=value=>typeof value==='string'&&/^[a-f0-9]{20}$/.test(value);
const idleTime=30000,quietTime=2000;
const prompted=new Set();
const canPrompt=typeof window.HTMLDialogElement?.prototype.showModal==='function';
let available,checking,applying=false,worker,lastCheck=0,lastInput=Date.now(),idleTimer;

// The only possible destination is the current Openflix page. Neither an
// asset URL nor a redirect can be supplied by the version response.
async function latest(){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch('/api/version',{cache:'no-store',credentials:'omit',mode:'same-origin',
      redirect:'error',signal:controller.signal});
    if(!response.ok||response.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json')throw Error();
    const {version}=await response.json();
    if(!valid(version)||!valid(current))throw Error();
    return version;
  }finally{clearTimeout(timer);}
}
function check(){
  if(!checking){
    lastCheck=Date.now();
    checking=latest().then(version=>{
      if(version!==current&&version!==available&&worker?.update)worker.update().catch(()=>{});
      available=version===current?null:version;
      return available;
    }).catch(error=>{available=null;throw error;}).finally(()=>{checking=null;});
  }
  return checking;
}
const locked=()=>document.querySelector('#root .profiles,#root .gate input[name=pin]');
function safeToUpdate(dialog){
  // Check again after the network round-trip. Settings can sit above the
  // read-only account menu, but never interrupt a different dialog or job.
  const open=[...document.querySelectorAll('dialog[open]')];
  if(open.at(-1)!==dialog||open.slice(0,-1).some(d=>!d.matches('.account')))return false;
  if(document.hidden||offlineBusy()||document.fullscreenElement||document.pictureInPictureElement||
     location.pathname==='/auth/google/callback'||location.pathname==='/connect')return false;
  if(!locked()&&!document.querySelector('#root .cinema'))return false;
  if(document.querySelector('#root iframe,#root [aria-busy=true],#root .clips-page')||
     [...document.querySelectorAll('video,audio')].some(media=>!media.paused&&!media.ended))return false;
  if(document.activeElement?.matches('input,textarea,select,[contenteditable]'))return false;
  return ![...document.querySelectorAll('#root input,#root textarea,#root [contenteditable]')].some(field=>
    !field.matches('[type=range],[type=hidden],[type=checkbox],[type=radio]')&&(field.value||field.textContent));
}
function alreadyOffered(version){
  if(prompted.has(version))return true;
  try{
    return sessionStorage.getItem('openflix-later-'+version)==='1'||
      Number(sessionStorage.getItem('openflix-update-'+version))>Date.now()-600000;
  }catch{return false;}
}
function offer(version){
  const dialog=el('dialog',{cls:'app-update','aria-labelledby':'update-title','aria-describedby':'update-copy'});
  const later=el('button',{type:'button',cls:'secondary',autofocus:true,onclick:()=>dialog.close()},'Later');
  const [message,apply]=updateAction(dialog,()=>false,true);
  message.id='update-copy';
  dialog.append(el('h1',{id:'update-title'},'Update Openflix?'),message,
    el('div',{cls:'update-actions'},later,apply));
  dialog.addEventListener('close',()=>{
    // Later, Escape and the TV Back key all defer this build in this tab.
    for(const seen of [version,available]){
      if(!seen)continue;
      prompted.add(seen);
      try{sessionStorage.setItem('openflix-later-'+seen,'1');}catch{/* Memory still works. */}
    }
    dialog.remove();
  },{once:true});
  document.body.append(dialog);
  dialog.showModal();
  prompted.add(version);
}
function reload(version,manual=false){
  if(applying)return;
  try{
    // A proxy that returns stale HTML must never trigger a reload loop.
    const key='openflix-update-'+version;
    if(!manual&&Number(sessionStorage.getItem(key))>Date.now()-600000)return;
    sessionStorage.setItem(key,String(Date.now()));
  }catch{if(!manual)return;}
  applying=true;
  // An app update explicitly returns to the locked picker.
  history.replaceState(null,'');
  location.reload();
}
export function scheduleUpdate(){
  clearTimeout(idleTimer);
  if(applying||!available||alreadyOffered(available)||!safeToUpdate())return;
  if(!canPrompt&&!locked())return;
  idleTimer=setTimeout(()=>{
    if(applying||!available||alreadyOffered(available)||!safeToUpdate())return;
    if(canPrompt)offer(available);
    else automatic(true);
  },Math.max(0,lastInput+(canPrompt?quietTime:idleTime)-Date.now()));
}
async function automatic(force=false){
  if(document.hidden||applying||document.querySelector('.app-update[open]')||(!force&&Date.now()-lastCheck<30000))return;
  try{
    const version=await check();
    if(!version||alreadyOffered(version))return;
    // Older clients without native dialogs keep the locked-only idle refresh.
    if(!canPrompt&&locked()&&safeToUpdate()&&Date.now()-lastInput>=idleTime)reload(version);
    else scheduleUpdate();
  }catch{/* Keep the current session and offline library intact. */}
}
export function startUpdates(){
  if(!valid(current))return;
  if(!tv&&'serviceWorker' in navigator){
    try{
      const rules={createScriptURL:()=>'/sw.js'};
      const policy=window.trustedTypes?.createPolicy('openflix-worker',rules)??rules;
      navigator.serviceWorker.register(policy.createScriptURL('/sw.js'),{updateViaCache:'none'})
        .then(registration=>{worker=registration;}).catch(()=>{});
    }catch{/* The hosted interface can update without offline support. */}
  }
  const activity=()=>{lastInput=Date.now();if(available)scheduleUpdate();};
  for(const type of ['keydown','pointerdown','touchstart','input','click','wheel']){
    document.addEventListener(type,activity,{capture:true,passive:true});
  }
  for(const type of ['close','focusout','pause','ended','fullscreenchange']){
    document.addEventListener(type,scheduleUpdate,true);
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)automatic(true);});
  window.addEventListener('online',()=>automatic(true));
  window.addEventListener('focus',()=>automatic());
  window.addEventListener('pageshow',()=>automatic());
  setInterval(()=>automatic(),15*60000);
  automatic();
}

export function updateControls(dialog,isSaving){
  return [el('h3',{},'App updates'),...updateAction(dialog,isSaving,false)];
}
function updateAction(dialog,isSaving,popup){
  const ready=locked()?'A new version is ready. Reload this page to use it.':
    'A new version is ready. Openflix will reload and ask you to unlock your profile again.';
  const hint='Openflix checks for updates while you’re online. You can also check here.';
  const message=el('p',{cls:'account-caption',role:'status','aria-atomic':'true'},available?ready:hint);
  const label='Check for updates';
  let busy=false,offered=available;
  const button=btn(offered?'Update now':label,async()=>{
    if(busy||applying)return;
    busy=true;
    button.setAttribute('aria-disabled','true');
    const apply=offered;
    button.textContent=apply?'Updating…':'Checking…';
    try{
      const version=await check();
      if(!dialog.open)return;
      offered=version;
      if(!version)message.textContent='Openflix is up to date.';
      else if(!apply)message.textContent=ready;
      else if(apply!==version)message.textContent='The update changed. Choose Update now again to reload the latest version.';
      else if(isSaving()||!safeToUpdate(dialog)){
        message.textContent='Finish your edits, playback or downloads, then choose Update now.';
      }else reload(version,true);
      button.textContent=offered?'Update now':label;
    }catch{
      offered=null;
      button.textContent='Try again';
      message.textContent='Can’t reach Openflix. Check your connection and try again.';
    }finally{
      button.removeAttribute('aria-disabled');
      busy=false;
    }
  },popup?'primary':'subtle');
  // The native button text stays synchronized with its accessible name.
  button.removeAttribute('aria-label');
  return [message,button];
}
