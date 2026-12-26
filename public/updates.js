import {btn,el,tv} from './ui.js';
import {offlineBusy} from './offline.js';

const current=document.querySelector('meta[name="openflix-build"]')?.content;
const valid=value=>typeof value==='string'&&/^[a-f0-9]{20}$/.test(value);
const idleTime=30000;
let available,checking,applying=false,worker,lastCheck=0,lastInput=Date.now(),idleTimer;

// The only possible destination is the current Openflix page. Neither an
// asset URL nor a redirect can be supplied by the version response.
async function latest(){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch('/api/version',{cache:'no-store',credentials:'omit',
      redirect:'error',signal:controller.signal});
    if(!response.ok||!response.headers.get('Content-Type')?.startsWith('application/json'))throw Error();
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
    }).finally(()=>{checking=null;});
  }
  return checking;
}
function lockedAndIdle(){
  // A full launch intentionally locks an unlocked profile. Never do that to
  // someone watching, browsing, typing a PIN or managing a download.
  return !document.hidden&&!offlineBusy()&&!document.querySelector('dialog[open]')&&
    (document.querySelector('#root .profiles')||document.querySelector('#root .gate input[name=pin]'))&&
    ![...document.querySelectorAll('#root input')].some(input=>input.value)&&
    !document.activeElement?.matches('input,textarea,[contenteditable]')&&
    location.pathname!=='/auth/google/callback';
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
  if(!available||!lockedAndIdle())return;
  idleTimer=setTimeout(()=>automatic(true),Math.max(0,lastInput+idleTime-Date.now()));
}
async function automatic(force=false){
  if(document.hidden||applying||(!force&&Date.now()-lastCheck<30000))return;
  try{
    const version=await check();
    if(!version||!lockedAndIdle())return;
    if(Date.now()-lastInput>=idleTime)reload(version);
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
  for(const type of ['keydown','pointerdown','touchstart','input','click']){
    document.addEventListener(type,activity,{capture:true,passive:true});
  }
  document.addEventListener('close',scheduleUpdate,true);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)automatic(true);});
  window.addEventListener('online',()=>automatic(true));
  window.addEventListener('focus',()=>automatic());
  window.addEventListener('pageshow',()=>automatic());
  setInterval(()=>automatic(),15*60000);
  automatic();
}

export function updateControls(dialog,isSaving){
  const ready='An update is ready. Update now to return to the profile screen, or wait until your next launch.';
  const hint='Openflix updates automatically when you open it or leave it idle on the sign-in or profile screen.';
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
      else if(!apply||apply!==version)message.textContent=ready;
      else if(isSaving()||offlineBusy()||document.hidden||
        [...document.querySelectorAll('dialog[open]')].pop()!==dialog){
        message.textContent='Finish what you’re doing, then choose Update now.';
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
  },'subtle');
  // The native button text stays synchronized with its accessible name.
  button.removeAttribute('aria-label');
  return [el('h3',{},'App updates'),message,button];
}
