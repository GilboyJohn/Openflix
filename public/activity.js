import {box,btn,el,icon,modal} from './ui.js';

// Only sample the main, online player. Preview videos, seek thumbnails and
// offline playback must never be counted as live streams.
const player='dialog.player[open] video[aria-label]';
function currentActivity(){
  const video=document.querySelector(player);
  const id=video?.getAttribute('src')?.match(/^\/media\/([a-z0-9-]+)$/)?.[1];
  if(id&&!video.ended&&!video.error&&Number.isFinite(video.duration)&&video.duration>0){
    const state=video.paused?'paused':video.readyState<3?'buffering':'playing';
    return {state,id,seconds:Math.floor(video.currentTime),duration:Math.ceil(video.duration)};
  }
  return {state:document.querySelector('main.clips-view')?'clips':'browsing'};
}

export function trackActivity(api){
  let timer,pending,stopped=false;
  const events=['playing','pause','waiting','ended','close'];
  function schedule(delay){
    clearTimeout(timer);
    if(!stopped&&!document.hidden&&navigator.onLine!==false)timer=setTimeout(report,delay);
  }
  async function report(){
    if(stopped||document.hidden||pending||navigator.onLine===false)return;
    if(document.querySelector('main.offline-shell,dialog.download-player[open]'))return schedule(15000);
    pending=new AbortController();
    const timeout=setTimeout(()=>pending.abort(),8000);
    try{await api('activity',currentActivity(),false,pending.signal);}
    catch{/* Reporting must never interrupt playback or browsing. */}
    finally{clearTimeout(timeout);pending=null;schedule(15000);}
  }
  function changed(event){
    if(event.target.matches?.(player+', dialog.player'))schedule(350);
  }
  function resume(){schedule(0);}
  for(const name of events)document.addEventListener(name,changed,true);
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('online',resume);
  resume();
  return ()=>{
    stopped=true;
    clearTimeout(timer);
    pending?.abort();
    for(const name of events)document.removeEventListener(name,changed,true);
    document.removeEventListener('visibilitychange',resume);
    window.removeEventListener('online',resume);
  };
}

const labels={playing:'Playing',paused:'Paused',buffering:'Buffering',browsing:'Browsing',clips:'Browsing Clips'};
function sessionRow(row){
  const device=row.device+(row.self?' · This device':'');
  const who=box('setting-copy',el('strong',{},row.profile),el('small',{},device));
  const what=box('activity-state',el('span',{},labels[row.state]));
  if(row.title){
    const percent=Math.floor(row.seconds*100/row.duration);
    what.append(el('small',{},row.title),box('activity-position',
      el('progress',{value:row.seconds,max:row.duration,'aria-label':'Playback progress for '+row.profile}),
      el('span',{'aria-hidden':'true'},percent+'%')));
  }
  return el('li',{},who,what);
}

function render(content,data){
  const metric=(label,n)=>el('div',{},el('dt',{},label),el('dd',{},n.toLocaleString()));
  const {profiles,sessions,playing,newGuests,requests}=data;
  const counts=el('dl',{cls:'activity-counts'},metric('Profiles',profiles),metric('Devices',sessions.length),
    metric('Playing',playing));
  const devices=sessions.length?el('ul',{cls:'activity-sessions',role:'list'},sessions.map(sessionRow)):
    el('p',{},'No devices have checked in during the last 45 seconds.');
  const daily=el('dl',{cls:'activity-daily'},metric('New guest accounts',newGuests),
    metric('New requests still open',requests));
  content.replaceChildren(counts,devices,el('h3',{},'Last 24 hours'),daily);
  content.append(el('p',{cls:'activity-note'},'Updates every 10 seconds. Devices drop off after 45 seconds without a report. Offline viewing is excluded.'));
}

export function activityPanel(api){
  let timer,pending,paused=false;
  const dialog=modal('Live activity','activity-panel',()=>{
    cancel();
    document.removeEventListener('visibilitychange',visibility);
    window.removeEventListener('online',resume);
  });
  const stamp=el('span',{},'Checking activity…');
  const error=el('div',{role:'status',cls:'activity-error'});
  const content=box('activity-content');
  const pause=el('button',{type:'button',cls:'text-link',onclick:()=>{
    paused=!paused;
    pause.textContent=paused?'Resume updates':'Pause updates';
    if(paused){
      cancel();
      if(!content.childElementCount)stamp.textContent='Updates paused';
    }else refresh();
  }},'Pause updates');
  const reload=btn('Refresh now',()=>refresh(),'text-link',icon('replay'));
  dialog.append(box('activity-tools',stamp,pause,reload),error,content);
  function cancel(){
    clearTimeout(timer);
    pending?.abort();
    pending=null;
  }
  function resume(){
    if(!paused)refresh();
  }
  function visibility(){
    if(document.hidden){
      cancel();
      content.replaceChildren();
      stamp.textContent=paused?'Updates paused':'Checking activity…';
    }else resume();
  }
  async function refresh(){
    if(!dialog.open||document.hidden||pending)return;
    clearTimeout(timer);
    const controller=pending=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),8000);
    try{
      const data=await api('owner/activity',undefined,false,controller.signal);
      if(pending!==controller||!dialog.open)return;
      render(content,data);
      error.textContent='';
      stamp.textContent='Updated '+new Date(data.at).toLocaleTimeString();
    }catch{
      if(pending!==controller||!dialog.open)return;
      content.replaceChildren();
      stamp.textContent='Unavailable';
      error.textContent='Couldn’t load live activity. Check your connection and owner access, then refresh.';
    }finally{
      clearTimeout(timeout);
      if(pending===controller){
        pending=null;
        if(dialog.open&&!paused&&!document.hidden)timer=setTimeout(refresh,10000);
      }
    }
  }
  document.addEventListener('visibilitychange',visibility);
  window.addEventListener('online',resume);
  refresh();
}
