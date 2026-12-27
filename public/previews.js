import {btn,box,el,icon,tv,loadingNote} from './ui.js';
import {androidWebView} from './signin.js';

// One preview decoder shared by the banner, hover card, dialog and Clips.
// No preview path is allowed to invoke the full player or update progress.
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let autoplay=true,libraryOnly=false;
export function allowPreviews(value,local=false){
  if(autoplay===value&&libraryOnly===local)return;
  autoplay=value;libraryOnly=local;stop();schedule();
}
const manual=()=>!autoplay||reduced.matches||navigator.connection?.saveData;
let active=null, frame=0, hover=null, timer=0;
export function previewStage(item,art,lookup,known){
  const area=box('preview-stage',art);
  area.preview={item,lookup,known};
  return area;
}
const host='https://www.youtube-nocookie.com';
const trailerId=id=>typeof id==='string'&&/^[\w-]{11}$/.test(id);
const launcher=androidWebView||typeof window.tizen!=='undefined';
const platformHero=stage=>!!stage.closest('.hero[data-platform]');
const trailerLimit=20;

// Register only a possible fallback. Filling a shelf must never load players.
export function attachTrailer(stage,item,api){
  if(item.mediaId||trailerId(item.youtube))stage.preview.trailer={item,api};
  return stage;
}

// Scenes are already selected server-side. Never turn a missing scene into
// a trailer lookup, a local preview, or a request to download the movie.
export function attachScene(stage,item,scene,file){
  if(file)stage.preview.direct={file,scene};
  else if(trailerId(item.youtube))stage.preview.trailer={item,scene};
  return stage;
}
export const sceneLimit=180;

// Only the active slide gets a decoder. This endpoint cannot open a movie,
// fall back to a cached stream or attach a third-party player.
function directScene({stage,video,controller},advance){
  const {file,scene}=stage.preview.direct;
  const {controls,note}=scene;
  const {signal}=controller;
  const toggle=btn('Start clip',()=>video.paused?play():video.pause(),'circle',icon('play'));
  const sound=btn('Unmute clip',()=>{
    video.muted=!video.muted;
    label(sound,video.muted?'Unmute clip':'Mute clip',video.muted?'mute':'sound');
  },'circle',icon('mute'));
  sound.hidden=true;
  video.classList.add('scene-video');
  stage.append(video);
  controls.prepend(toggle,sound);
  let done=false;
  const current=()=>!signal.aborted&&stage.isConnected;
  const clear=()=>{toggle.removeAttribute('aria-busy');note.replaceChildren();};
  const listen=(event,fn)=>video.addEventListener(event,()=>{if(current())fn();},{signal});
  function play(){
    if(!current()||toggle.hasAttribute('aria-busy'))return;
    if(done){done=false;video.currentTime=0;}
    if(!video.hasAttribute('src')){
      video.src='/scene/'+encodeURIComponent(file);
      note.replaceChildren('Loading clip…',loadingNote());
    }
    toggle.setAttribute('aria-busy','true');
    video.play().catch(()=>{
      if(!current()||video.error||!video.paused)return;
      clear();label(toggle,'Start clip','play');
    });
  }
  function finish(){
    if(done)return;
    done=true;video.pause();clear();
    label(toggle,'Replay clip','replay');advance(false);
  }
  function update(){
    scene.sync({currentTime:video.currentTime,duration:Math.min(sceneLimit,video.duration),
      playbackQuality:Math.min(video.videoWidth,video.videoHeight)});
    if(video.currentTime>=sceneLimit)finish();
  }
  function clearTracks(){
    for(const track of Array.from(video.textTracks))track.mode='disabled';
  }
  video.textTracks.addEventListener?.('addtrack',clearTracks,{signal});
  listen('loadedmetadata',()=>{clearTracks();update();});
  listen('playing',()=>{
    clear();stage.classList.add('live');
    scene.started();label(toggle,'Pause clip','pause');
    sound.hidden='webkitAudioDecodedByteCount' in video&&video.webkitAudioDecodedByteCount===0;
  });
  listen('timeupdate',()=>{
    update();
    if(video.webkitAudioDecodedByteCount>0)sound.hidden=false;
  });
  listen('pause',()=>{if(!done&&!video.error)label(toggle,'Resume clip','play');});
  listen('ended',finish);
  listen('error',()=>{
    clear();stage.classList.remove('live');scene.reset();
    video.removeAttribute('src');sound.hidden=true;
    label(toggle,'Retry clip','replay');
    note.textContent=navigator.onLine===false?'No internet connection':'This clip is unavailable. Try again or skip it.';
    if(navigator.onLine!==false)advance(true);
  });
  scene.seek=seconds=>{if(current()&&video.readyState)video.currentTime=seconds;};
  if(!manual())play();
  return ()=>{clear();toggle.remove();sound.remove();scene.seek=null;scene.reset();};
}

function browserLink(id){
  const address='https://youtu.be/'+id;
  const input=el('input',{type:'text',readonly:true,value:address,'aria-label':'Trailer link'});
  const result=el('p',{role:'status'});
  const copy=btn('Copy trailer link',async()=>{
    try{
      await navigator.clipboard.writeText(address);
      result.textContent='Link copied.';
    }catch{
      input.focus();input.select();
      result.textContent='Select Copy to use this link in your browser.';
    }
  },'secondary');
  return box('svc-handoff',el('p',{},'Open this trailer in a browser or the YouTube app.'),input,copy,result);
}

// Every trailer uses the same playback controls as a local preview.
// Keep artwork visible until the embedded player reports actual playback.
function embedTrailer(stage,{item,api,scene},signal,advance,requested){
  const clip=!!scene;
  const featured=!clip&&platformHero(stage);
  const handoff=launcher&&!clip&&!featured;
  const tile=!!stage.closest('.tile');
  const detail=stage.closest('.detail')?.querySelector('.detail-body');
  if((tile&&manual())||(handoff&&(!detail||detail.querySelector('.svc-handoff'))))return;
  const slot=stage;
  const note=scene?.note;
  const toggle=btn('Start preview',togglePlay,'circle',icon('play'));
  const sound=btn('Unmute preview',()=>{
    if(!played)return;
    command(muted?'unMute':'mute');
    setMute(!muted);
  },'circle',icon('mute'));
  const controls=clip?scene.controls:box('preview-buttons',toggle,sound);
  let id=item.youtube,player,timer,handshake,played=false,paused=false,muted=true,loading=false;
  const current=()=>!signal.aborted&&stage.isConnected&&!document.hidden;
  function cleanup(){
    clearTimeout(timer);
    clearInterval(handshake);
    window.removeEventListener('message',message);
    player?.remove();player=null;
    stage.classList.remove('live');
    played=paused=loading=false;
    toggle.removeAttribute('aria-busy');
    sound.hidden=true;
    if(!muted)setMute(true);
    if(note)note.textContent='';
    scene?.reset();
  }
  function prompt(text,symbol){
    if(clip){
      label(toggle,text.replace('preview','clip'),symbol);
      toggle.setAttribute('aria-disabled',String(loading));
      return;
    }
    label(toggle,text,symbol);
    if(!tile&&!controls.isConnected)slot.append(controls);
  }
  function unavailable(missing=false){
    cleanup();
    if(!current())return;
    if(note){
      note.textContent=navigator.onLine===false?'No internet connection':'This clip is unavailable. Try again or skip it.';
      if(navigator.onLine!==false&&trailerId(id))note.append(el('a',{href:'https://youtu.be/'+id,
        target:'_blank',rel:'noopener noreferrer',cls:'text-link'},'Watch on YouTube'));
    }
    if(missing&&!clip){
      if(controls.isConnected)controls.replaceChildren(el('span',{cls:'preview-error',role:'status'},'Preview unavailable'));
    }else prompt('Retry preview','replay');
    if(navigator.onLine!==false)advance(true);
  }
  function send(event,func,args){
    player?.contentWindow?.postMessage(JSON.stringify({event,func,args,id:1,channel:'widget'}),host);
  }
  function command(func,args=[]){send('command',func,args);}
  function setMute(value){
    muted=value;
    label(sound,(muted?'Unmute ':'Mute ')+(clip?'clip':'preview'),muted?'mute':'sound');
  }
  function togglePlay(){
    if(!current()||loading)return;
    if(!player){play();return;}
    command(paused?'playVideo':'pauseVideo');
  }
  function message(event){
    if(!current()||!player||event.origin!==host||event.source!==player.contentWindow||
      typeof event.data!=='string'||event.data.length>65536)return;
    let data;
    try{data=JSON.parse(event.data);}catch{return;}
    if(data?.event==='onError'){unavailable();return;}
    if(data?.event==='onAutoplayBlocked'){cleanup();prompt('Start preview','play');return;}
    if(data?.event==='onReady'){
      clearInterval(handshake);
      if(!played)command('mute');
      for(const name of ['onStateChange','onError','onAutoplayBlocked'])command('addEventListener',[name]);
      if(clip)command('addEventListener',['onPlaybackQualityChange']);
    }
    const info=data?.event==='infoDelivery'||data?.event==='initialDelivery'?data.info:null;
    if(clip&&data?.event==='onPlaybackQualityChange')scene.quality(data.info);
    if(clip&&info&&!scene.sync(info)){unavailable();return;}
    if(typeof info?.muted==='boolean'&&info.muted!==muted)setMute(info.muted);
    // Some embeds keep reporting playback past the requested end. Detach
    // the frame and its listener before advancing, even if ended follows.
    const pastLimit=featured&&data?.event==='infoDelivery'&&
      Number.isFinite(info?.currentTime)&&info.currentTime>=trailerLimit;
    const state=clip&&info?.currentTime>=sceneLimit?0:data?.event==='onStateChange'?data.info:info?.playerState;
    if(pastLimit||(state===0&&played)){
      cleanup();prompt('Replay preview','replay');
      advance(false);
    }else if(state===1&&(!played||paused)){
      clearTimeout(timer);clearInterval(handshake);
      played=true;paused=loading=false;
      toggle.removeAttribute('aria-busy');
      stage.classList.add('live');
      if(note)note.textContent='';
      if(!tile){
        sound.hidden=false;
        if(clip)scene.started();
        prompt('Pause preview','pause');
      }
    }else if(state===2&&played&&!paused){
      paused=true;
      prompt('Resume preview','play');
    }
  }
  async function play(){
    if(!current()||loading)return;
    loading=true;
    toggle.setAttribute('aria-busy','true');
    if(clip){
      prompt('Loading clip','play');
      note.replaceChildren('Loading clip…',loadingNote());
    }
    try{
      if(!clip&&!trailerId(id))id=(await api('teaser',{id:item.mediaId},false,signal)).youtube;
      if(!current())return;
      if(!trailerId(id)){unavailable(true);return;}
      if(handoff){
        detail.append(browserLink(id));
        return;
      }
      const url=new URL('/embed/'+id,host);
      url.search=new URLSearchParams({playsinline:1,mute:1,autoplay:1,controls:0,fs:0,disablekb:1,
        end:clip?sceneLimit:trailerLimit,rel:0,enablejsapi:1,origin:location.origin});
      player=el('iframe',{cls:'preview-embed',src:url.href,title:item.title+(clip?' scene':' trailer'),
        width:clip?(item.vertical?1080:1920):640,height:clip?(item.vertical?1920:1080):360,
        tabindex:-1,referrerpolicy:'origin',allow:'autoplay; encrypted-media'});
      player.addEventListener('load',()=>{
        if(!current()||!player)return;
        send('listening');
        if(!played)handshake=setInterval(()=>send('listening'),500);
      },{once:true});
      timer=setTimeout(()=>unavailable(),18000);
      window.addEventListener('message',message);
      slot.append(player);
    }catch{if(current())unavailable();}
  }
  sound.hidden=true;
  if(clip){
    setMute(true);
    controls.hidden=false;
    controls.prepend(toggle,sound);
    scene.seek=seconds=>{if(played&&current())command('seekTo',[seconds,true]);};
  }
  if(manual()&&!handoff)prompt('Start preview','play');
  if(requested||!manual()||handoff)play();
  return ()=>{
    cleanup();
    if(clip){
      toggle.remove();sound.remove();
      scene.seek=null;
    }else controls.remove();
  };
}
function stop(){
  if(!active)return;
  const {video,buttons,stage,timeout,dispose,controller}=active;
  active=null;
  controller.abort();
  clearTimeout(timeout);
  stage.querySelector('.preview-time')?.remove();
  dispose?.();
  stage.classList.remove('live');
  buttons.remove();
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
}
function label(control,text,symbol){
  control.setAttribute('aria-label',text);
  control.replaceChildren(icon(symbol));
}
function activate(stage){
  const {item,lookup,known}=stage.preview;
  const video=el('video',{cls:'preview-video',width:640,height:360,playsinline:true,muted:true,preload:'none','aria-hidden':'true',tabindex:-1});
  video.muted=true;
  const sound=btn('Unmute preview',()=>{
    video.muted=!video.muted;
    label(sound,video.muted?'Unmute preview':'Mute preview',video.muted?'mute':'sound');
  },'circle',icon('mute'));
  const toggle=btn('Start preview',()=>{
    if(pending)return;
    if(!kind){prepare(true);return;}
    if(video.paused)run();else video.pause();
  },'circle',icon('play'));
  const buttons=box('preview-buttons',toggle,sound);
  const controller=new AbortController();
  const owner=active={stage,video,buttons,controller};
  const advance=unavailable=>{
    if(owner===active&&!manual()&&stage.isConnected&&!document.hidden)stage.preview.advance?.(unavailable);
  };
  function embed(requested=false){
    if(libraryOnly||!stage.preview.trailer||owner!==active||!stage.isConnected||document.hidden)return false;
    video.onerror=null;
    const restoreFocus=buttons.contains(document.activeElement);
    video.remove();buttons.remove();
    owner.dispose=embedTrailer(stage,stage.preview.trailer,controller.signal,advance,requested);
    if(restoreFocus)stage.querySelector('.preview-buttons button')?.focus({preventScroll:true});
    return true;
  }
  let offset=0,kind,finished=false,pending=false;
  const timeline=stage.closest('.mobile-detail')?el('progress',{cls:'preview-time',max:18,value:0,'aria-hidden':'true'}):null;
  if(timeline)stage.append(timeline);
  function finish(){
    if(owner!==active||finished)return;
    finished=true;video.pause();
    video.removeAttribute('src');
    video.load();
    stage.classList.remove('live');
    label(toggle,'Replay preview','replay');
    sound.hidden=true;
    advance(false);
  }
  function run(){
    if(owner!==active)return;
    if(!video.hasAttribute('src')){
      video.src='/preview/'+encodeURIComponent(item.id);
      video.onloadedmetadata=()=>{
        if(owner!==active)return;
        offset=kind==='cached'&&Number.isFinite(video.duration)?Math.min(video.duration*.14,75):0;
        if(offset>0)video.currentTime=offset;
      };
    }else if(finished)video.currentTime=offset;
    finished=false;
    video.play().catch(()=>{if(owner===active&&video.paused)label(toggle,'Start preview','play');});
  }
  video.onplaying=()=>{
    if(owner!==active)return;
    stage.classList.add('live');
    label(toggle,'Pause preview','pause');
    sound.hidden='webkitAudioDecodedByteCount' in video&&video.webkitAudioDecodedByteCount===0;
  };
  video.onpause=()=>{if(owner===active&&!finished)label(toggle,'Resume preview','play');};
  video.ontimeupdate=()=>{
    if(timeline){
      timeline.max=Math.min(18,video.duration-offset)||18;
      timeline.value=Math.max(0,video.currentTime-offset);
    }
    if(video.currentTime>=offset+18)finish();
    else if(!finished&&video.webkitAudioDecodedByteCount>0)sound.hidden=false;
  };
  video.onended=finish;
  video.onerror=()=>{
    if(owner!==active)return;
    stage.classList.remove('live');
    if(embed())return;
    buttons.replaceChildren(el('span',{cls:'preview-error',role:'status'},'Preview unavailable'));
    advance(true);
  };
  async function prepare(requested=false){
    if(owner!==active||!stage.isConnected||document.hidden)return;
    pending=true;
    toggle.setAttribute('aria-busy','true');
    try{
      kind=known||(lookup&&(await lookup([item.id],controller.signal))[0]?.kind);
      if(owner!==active||!stage.isConnected||document.hidden)return;
      if(!kind){embed(requested);return;}
      sound.hidden=true;
      if(!video.isConnected)stage.append(video);
      if(!stage.closest('.tile')&&!buttons.isConnected)stage.append(buttons);
      if(requested||!manual())run();
    }catch{embed(requested);}
    finally{pending=false;toggle.removeAttribute('aria-busy');}
  }
  owner.timeout=setTimeout(()=>{
    // Delay both sources of a matched library title until the viewer opts
    // in. A local-only title still needs a metadata check to know if it
    // even has a preview.
    if(stage.preview.direct){
      owner.dispose=directScene(owner,advance);
      return;
    }
    if(!libraryOnly&&(!launcher||platformHero(stage))&&manual()&&lookup&&!known&&stage.preview.trailer){
      if(stage.closest('.tile'))return;
      sound.hidden=true;
      stage.append(video,buttons);
      return;
    }
    prepare();
  },stage.closest('.clip-slide')?120:stage.closest('.peek')?0:tv?550:320);
}
function choose(){
  frame=0;
  const dialog=[...document.querySelectorAll('dialog[open]')].pop();
  const target=dialog||document.querySelector('.peek')||document.querySelector('.clips')||document.querySelector('.tile:focus .preview-stage')?.parentElement||document.querySelector('.hero');
  let chosen;
  if(target?.currentClip&&!document.hidden){
    const stage=target.currentClip()?.querySelector('.preview-stage');
    if(stage){
      const player=stage.getBoundingClientRect(),feed=target.getBoundingClientRect();
      const visible=Math.min(player.bottom,feed.bottom,innerHeight)-Math.max(0,player.top,feed.top);
      if(player.width>0&&visible>player.height/2)chosen=stage;
    }
  }
  else if(target&&!document.hidden){
    let ratio=0;
    for(const stage of target.querySelectorAll('.preview-stage')){
      const r=stage.getBoundingClientRect();
      const visible=(Math.min(innerHeight,r.bottom)-Math.max(0,r.top))/r.height;
      if(r.width>0&&r.right>0&&r.left<innerWidth&&visible>.44&&visible>ratio){chosen=stage;ratio=visible;}
    }
  }
  if(chosen!==active?.stage){
    stop();
    if(chosen)activate(chosen);
  }
}
function schedule(){if(!frame)frame=requestAnimationFrame(choose);}
export function dismissPeek(){
  clearTimeout(timer);
  if(!hover)return false;
  const {panel,tile}=hover;
  hover=null;
  tile.removeAttribute('aria-details');
  tile.removeAttribute('aria-expanded');
  panel.remove();
  schedule();
  return true;
}
export function enablePeek(tile,render){
  if(tv)return;
  let onTile=false;
  const inside=()=>hover?.tile===tile&&(hover.pointer()||hover.panel.contains(document.activeElement));
  const leave=()=>{
    if(hover&&hover.tile!==tile)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{if(!inside()&&!onTile&&!tile.matches(':focus-visible'))dismissPeek();},120);
  };
  function show(){
    if(hover?.tile===tile||!tile.isConnected||document.querySelector('dialog[open]'))return;
    dismissPeek();
    const rect=tile.getBoundingClientRect();
    const panel=render();
    panel.id='title-peek';
    panel.setAttribute('role','group');
    panel.setAttribute('aria-label',tile.getAttribute('aria-label')+' preview');
    tile.setAttribute('aria-expanded','true');
    tile.setAttribute('aria-details',panel.id);
    // Keep the popup next in tab order while escaping the rail's overflow.
    tile.after(panel);
    let onPanel=false;
    hover={panel,tile,pointer:()=>onTile||onPanel};
    const w=Math.min(innerWidth-24,Math.max(312,Math.min(510,rect.width*1.5)));
    panel.style.width=w+'px';
    const h=panel.offsetHeight;
    panel.style.left=Math.max(12,Math.min(innerWidth-w-12,rect.left+rect.width/2-w/2))+'px';
    panel.style.top=Math.max(8,Math.min(innerHeight-h-8,rect.top+rect.height/2-h/2))+'px';
    panel.onpointerenter=e=>{if(e.pointerType==='mouse'){onPanel=true;clearTimeout(timer);}};
    panel.onpointerleave=()=>{onPanel=false;leave();};
    panel.onfocusout=leave;
    panel.onfocusin=()=>clearTimeout(timer);
    schedule();
  }
  function queue(){
    if(innerWidth<=720||innerHeight<380)return;
    clearTimeout(timer);
    timer=setTimeout(show,430);
  }
  tile.onpointerenter=e=>{if(e.pointerType==='mouse'){onTile=true;queue();}};
  tile.onpointerleave=()=>{onTile=false;leave();};
  tile.onfocus=()=>{if(tile.matches(':focus-visible'))queue();};
  tile.onblur=leave;
}
export function monitorPreviews(){
  new MutationObserver(()=>{
    if(hover&&(!hover.tile.isConnected||document.querySelector('dialog[open]')))dismissPeek();
    schedule();
  }).observe(document.body,{childList:true,subtree:true,attributeFilter:['open']});
  document.addEventListener('scroll',e=>{
    if(hover&&!hover.panel.contains(e.target))dismissPeek();
    schedule();
  },{passive:true,capture:true});
  window.addEventListener('resize',()=>{dismissPeek();schedule();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){dismissPeek();stop();}else schedule();});
  window.addEventListener('pagehide',()=>{dismissPeek();stop();});
  window.addEventListener('pageshow',schedule);
  reduced.addEventListener?.('change',()=>{stop();schedule();});
  let saving=!!navigator.connection?.saveData;
  navigator.connection?.addEventListener?.('change',()=>{
    const next=!!navigator.connection.saveData;
    if(saving===next)return;
    saving=next;
    stop();schedule();
  });
  document.addEventListener('keydown',e=>{
    if(!hover||e.key!=='Escape')return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if(hover.panel.contains(document.activeElement))hover.tile.focus({preventScroll:true});
    dismissPeek();
  },true);
}
