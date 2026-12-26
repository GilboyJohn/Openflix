import {el,box,modal,btn,icon,tv,loadingNote,noInternet,failureText,connectionMessage} from './ui.js';
import {openMoment} from './moments.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const mb=n=>(n/1048576).toFixed(1)+' MB';
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
function clock(value){
  const t=Math.floor(Math.max(0,value||0));
  const pad=n=>String(n).padStart(2,'0');
  return (t>=3600?Math.floor(t/3600)+':':'')+pad(Math.floor(t/60)%60)+':'+pad(t%60);
}

function glyph(id){
  const paths={
    scissors:'M8 8 21 18M8 16 21 6M9 6.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Zm0 11a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
    sun:'M12 2v2M12 20v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0Z',
    unlocked:'M6 10V8a6 6 0 0 1 11.6-2M4 10h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm7 5h2',
    thumb:'M7 11q2-2 3-5l.7-3q.3-1 1.4-.9c2.1.2 3.2 2.4 2.8 5.3L14.7 9H20q2.8 0 2 3.5l-1.8 6q-.9 3-4 3H11q-2.8 0-5-1.3H3q-1 0-1-1v-7q0-1.2 1.2-1.2H5',
    love:'M5 13Q8 9 8 6q1-2 2.6.3Q12 8 11 12h3q3.2 0 2.4 3l-1.5 5q-.6 2-3 2H9q-2 0-4-1H2.8q-1 0-1-1v-6q0-1 1-1M13.5 5l.6-2.4q.2-1 1.5-.6 2.8.8 2 6H20q3 0 2.2 3l-1.5 5q-.3 1.4-1.6 1.5',
    gauge:'M3 19a10 10 0 1 1 18 0M12 14l5-6-3.3 7.3a1.9 1.9 0 1 1-2.8-2.4Z',
    captions:'M2 3.5h20v15h-5v3.2l-5-3.2H2ZM6 9h3m3 0h6M6 13h7m3 0h2',
    fullscreen:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
    shrink:'M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6',
    subtitles:'M4 3h16q2 0 2 2v11q0 2-2 2h-7l-5 4v-4H4q-2 0-2-2V5q0-2 2-2ZM6 9h4m3 0h5M6 13h7m3 0h2',
    quality:'M2 5h20v14H2ZM6 9v6m5-6v6m-5-3h5m3-3v6h1a3 3 0 0 0 0-6Z',
    speed:'M3 17a10 10 0 1 1 18 0H3Zm9 0 4-7M5.5 12H7m1-4 1 1m3-2V6m6.5 6H17',
    rewind:'M5 8a9.2 9.2 0 1 1-2 7M5 3v5h5',
    forward:'M19 8a9.2 9.2 0 1 0 2 7m-2-12v5h-5'
  };
  if(!paths[id])return icon(id);
  const svg=icon('back');
  svg.firstChild.setAttribute('d',paths[id]);
  if(id==='rewind'||id==='forward'){
    const label=document.createElementNS(svg.namespaceURI,'text');
    label.setAttribute('text-anchor','middle');
    label.setAttribute('x','12');label.setAttribute('y','16.5');
    label.textContent='10';svg.append(label);
  }
  return svg;
}

// Only open the selected, authorized stream after a preview is requested.
// A single decoder coalesces pointer moves. No snapshots leave the device.
function seekPreview(video,track){
  const stamp=el('span');
  const frame=el('canvas',{width:320,height:180,hidden:true});
  const bubble=box('deck-preview',frame,stamp);
  bubble.setAttribute('aria-hidden','true');bubble.hidden=true;
  track.append(bubble);
  let decoder,target=0,timer,last=0,requested=-1,openTimer,following=false;
  function draw(source){
    if(!source||bubble.hidden||source.readyState<2||source.seeking)return;
    const w=source.videoWidth,h=source.videoHeight;
    if(!w||!h)return;
    const scale=Math.min(frame.width/w,frame.height/h);
    const c=frame.getContext('2d');
    if(!c)return;
    c.clearRect(0,0,frame.width,frame.height);
    c.drawImage(source,(frame.width-w*scale)/2,(frame.height-h*scale)/2,w*scale,h*scale);
    frame.hidden=false;
    if(source===decoder&&Math.abs(target-requested)>.08)schedule();
  }
  video.addEventListener('seeked',()=>{if(following)draw(video);});
  function seek(){
    timer=0;
    if(following||!decoder||decoder.seeking||!Number.isFinite(decoder.duration)||bubble.hidden)return;
    last=Date.now();
    requested=target;
    decoder.currentTime=clamp(target,0,Math.max(0,decoder.duration-.06));
  }
  function schedule(){
    if(!timer)timer=setTimeout(seek,Math.max(0,85-(Date.now()-last)));
  }
  function cancel(){
    clearTimeout(openTimer);openTimer=0;
    clearTimeout(timer);timer=0;
  }
  function reset(){
    bubble.hidden=frame.hidden=true;
    cancel();
    if(!decoder)return;
    decoder.onloadedmetadata=decoder.onseeked=decoder.onerror=null;
    decoder.removeAttribute('src');decoder.load();decoder=null;
  }
  function open(){
    openTimer=0;
    if(bubble.hidden||following||!video.src)return;
    decoder=el('video',{width:320,height:180,playsinline:true,preload:'metadata'});
    decoder.muted=true;
    decoder.onloadedmetadata=schedule;
    decoder.onseeked=()=>{if(!following)draw(decoder);};
    decoder.onerror=()=>{frame.hidden=true;};
    decoder.src=video.src;
  }
  function show(time,follow){
    if(!video.src||!Number.isFinite(video.duration)||!video.duration)return;
    if(decoder&&decoder.src!==video.src)reset();
    following=follow;
    target=clamp(time,0,video.duration);
    stamp.textContent=clock(target);
    bubble.style.setProperty('--at',(100*target/video.duration)+'%');
    bubble.hidden=false;
    // A committed seek already decodes that frame. Only a sustained hover or
    // drag needs a second stream. The timestamp follows every input immediately.
    if(following){cancel();draw(video);}
    else if(decoder)schedule();
    else if(!openTimer)openTimer=setTimeout(open,100);
  }
  return {show,hide:()=>{bubble.hidden=true;cancel();},reset};
}

let sequence=0;
// A browser toolbar can cover part of the layout viewport even on builds
// supporting dvh. Keep the picture and its controls on the same visible area.
function followViewport(dialog){
  const view=window.visualViewport;
  if(!view)return;
  function fit(){
    if(view.scale===1&&view.height>0)dialog.style.setProperty('--visible-height',view.height+'px');
    else dialog.style.removeProperty('--visible-height');
  }
  fit();
  view.addEventListener('resize',fit);
  dialog.addEventListener('close',()=>view.removeEventListener('resize',fit),{once:true});
}

function supportsVolume(){
  // Some mobile players leave volume to the hardware keys. Never move the
  // viewer's actual volume just to decide whether to show a slider.
  try{
    const probe=document.createElement('video');
    probe.volume=.5;
    return probe.volume===.5;
  }catch{return false;}
}

// Keep the video surface separate from the transport buttons and timeline.
// Defer a single side tap so a pair never pauses or starts the movie first.
function videoTaps(d,v,{single,skip}){
  const interval=330;
  let down,last,singleTimer,fadeTimer,feedback,ignoreClicksUntil=0;
  function hide(){
    feedback?.remove();feedback=null;
    d.classList.remove('skipping');
  }
  function reset(){
    clearTimeout(singleTimer);clearTimeout(fadeTimer);
    down=last=null;hide();
  }
  function show(side,seconds){
    clearTimeout(fadeTimer);
    feedback?.remove();
    const arrows=box('deck-skip-arrows',icon('play'),icon('play'),icon('play'));
    feedback=el('div',{cls:'deck-skip '+(side<0?'backward':'forward'),'aria-hidden':'true'},
      box('deck-skip-label',arrows,seconds+' seconds'));
    d.classList.add('skipping');d.append(feedback);
    fadeTimer=setTimeout(hide,720);
  }
  function begin(e,revealOnly,menuOpen){
    if(e.pointerType!=='touch'){
      ignoreClicksUntil=0;reset();return false;
    }
    // Some mobile browsers dispatch a MouseEvent with no pointerType afterwards.
    ignoreClicksUntil=e.target===v?performance.now()+700:0;
    if(e.target!==v||menuOpen||!e.isPrimary||down){reset();return false;}
    const rect=v.getBoundingClientRect();
    const fraction=(e.clientX-rect.left)/rect.width;
    const side=fraction<.4?-1:fraction>.6?1:0;
    const now=performance.now();
    if(!last||!side||side!==last.side||now-last.end>interval||
       Math.hypot(e.clientX-last.x,e.clientY-last.y)>72)reset();
    clearTimeout(singleTimer);
    down={id:e.pointerId,x:e.clientX,y:e.clientY,start:now,side,revealOnly};
    return true;
  }
  const moved=e=>Math.hypot(e.clientX-down.x,e.clientY-down.y)>14;
  d.addEventListener('pointermove',e=>{
    if(down?.id===e.pointerId&&moved(e))reset();
  });
  d.addEventListener('pointercancel',reset);
  d.addEventListener('pointerup',e=>{
    if(down?.id!==e.pointerId)return;
    if(e.pointerType==='touch'&&e.target===v)ignoreClicksUntil=performance.now()+700;
    const end=performance.now();
    if(moved(e)||end-down.start>400){reset();return;}
    const tap=down;down=null;
    if(!tap.side){single(tap.revealOnly);return;}
    const seconds=last?last.seconds+10:0;
    last={...tap,end,seconds};
    if(seconds){
      if(skip(tap.side*10))show(tap.side,seconds);
    }else{
      singleTimer=setTimeout(()=>{last=null;single(tap.revealOnly);},interval);
    }
  });
  // A tap can expose a button between pointerup and the emulated click.
  // A deliberate button press has its own pointerdown, clearing this window.
  d.addEventListener('click',e=>{
    if(e.detail>0&&performance.now()<ignoreClicksUntil){
      e.preventDefault();e.stopPropagation();
    }
  },true);
  document.addEventListener('visibilitychange',reset);
  d.addEventListener('close',()=>{
    reset();document.removeEventListener('visibilitychange',reset);
  },{once:true});
  return {begin,reset,ignore:e=>e.pointerType==='touch'||performance.now()<ignoreClicksUntil};
}

export function attachControls(d,v,name,{sources=[],changeSource,selected=()=>0,rating='none',onRate}={}){
  const key='deck-'+(++sequence);
  d.classList.add('has-controls');
  const mobile=!tv&&['phone','tablet'].includes(document.documentElement.dataset.device);
  d.classList.toggle('handheld',mobile);
  followViewport(d);
  v.controls=false;
  const exit=d.querySelector('.dismiss');
  exit.replaceChildren(icon('back'));
  exit.setAttribute('aria-label','Exit player');
  let mutedVolume=1,dragging=false,hideTimer,previewTimer,noticeTimer,decoderTimer,ownsFullscreen=false;
  let menuOwner=null,keyboard=false,tapReveals=false,locked=false,lockTimer,unlockTimer;
  const control=(label,id,fn)=>{
    const b=btn(label,fn,'deck-button',glyph(id));b.title=label;return b;
  };
  function paint(button,label,id){
    if(label===button.title)return;
    const image=glyph(id);
    if(mobile&&id==='pause'){
      image.firstChild.setAttribute('d','M5.4 4.8q0-.8.8-.8h3q.8 0 .8.8v14.4q0 .8-.8.8h-3q-.8 0-.8-.8ZM14 4.8q0-.8.8-.8h3q.8 0 .8.8v14.4q0 .8-.8.8h-3q-.8 0-.8-.8Z');
      image.firstChild.setAttribute('stroke','none');
      image.firstChild.setAttribute('fill','currentColor');
    }
    button.setAttribute('aria-label',label);button.title=label;button.replaceChildren(image);
  }
  const alive=()=>d.open&&v.isConnected;
  const duration=()=>Number.isFinite(v.duration)?v.duration:0;
  const flash=el('div',{cls:'deck-msg',role:'status',hidden:true});
  function note(text){
    flash.textContent=text;flash.hidden=false;
    clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{flash.hidden=true;},3000);
  }
  // A download can also take time to open or seek while chunks decrypt.
  // Show one loading treatment and avoid flashing it on short seeks.
  const waitScreen=box('buffer-screen',box('loading-ring',el('span',{cls:'spinner','aria-hidden':'true'})),
    el('span',{cls:'sr',role:'status'},'Buffering'),loadingNote());
  let bufferTimer;
  function ready(){
    clearTimeout(bufferTimer);
    waitScreen.hidden=true;
  }
  ready();d.append(waitScreen);
  for(const event of ['waiting','seeking'])v.addEventListener(event,()=>{
    clearTimeout(bufferTimer);
    bufferTimer=setTimeout(()=>{if(alive())waitScreen.hidden=false;},300);
  });
  for(const event of ['playing','canplay','error','seeked','pause'])v.addEventListener(event,ready);
  function start(){
    if(!v.readyState&&v.hasAttribute('src'))waitScreen.hidden=false;
    v.play().catch(()=>{
      if(!alive()||v.error||!v.paused)return;
      ready();
      note('Press Play to watch.');
    });
  }
  const toggle=()=>v.paused?start():v.pause();
  function jump(delta){
    if(!duration())return false;
    v.currentTime=clamp(v.currentTime+delta,0,duration());
    return true;
  }
  const taps=videoTaps(d,v,{skip:jump,single:revealOnly=>{
    if(!alive())return;
    reveal();
    if(!revealOnly)toggle();
  }});
  const play=control('Play','play',toggle);
  const back=control('Back 10 seconds','rewind',()=>jump(-10));
  const forward=control('Forward 10 seconds','forward',()=>jump(10));
  const mute=control('Mute','sound',()=>{
    if(v.muted||v.volume===0){if(!v.volume)v.volume=mutedVolume;v.muted=false;}
    else v.muted=true;
  });
  const level=el('input',{type:'range',min:0,max:100,step:1,value:100,'aria-label':'Volume'});
  level.hidden=!supportsVolume();
  function volume(){
    const silent=v.muted||v.volume===0;
    if(v.volume>0)mutedVolume=v.volume;
    level.value=String(silent?0:Math.round(v.volume*100));
    level.setAttribute('aria-valuetext',level.value+'%');
    level.style.setProperty('--played',level.value+'%');
    paint(mute,silent?'Unmute':'Mute',silent?'mute':'sound');
  }
  level.oninput=()=>{v.volume=Number(level.value)/100;v.muted=v.volume===0;volume();};
  v.addEventListener('volumechange',volume);volume();

  const seek=el('input',{type:'range',min:0,max:1,value:0,step:.1,'aria-label':'Seek'});
  const track=box('deck-track',seek);
  const preview=seekPreview(v,track);
  const remaining=el('span',{cls:'deck-remaining'},'00:00');
  function update(){
    const total=duration();
    if(seek.disabled!==!total)seek.disabled=!total;
    if(Number(seek.max)!==(total||1))seek.max=total||1;
    if(!dragging)seek.value=v.currentTime||0;
    const at=Number(seek.value);
    let end=0;
    const buffered=v.buffered;
    for(let i=0;i<buffered.length;i++){
      if(buffered.start(i)<=at+.1&&buffered.end(i)>=at){end=buffered.end(i);break;}
    }
    seek.style.setProperty('--played',(total?100*at/total:0)+'%');
    seek.style.setProperty('--loaded',(total?100*end/total:0)+'%');
    const label=clock(at)+' of '+clock(total),left=clock(Math.ceil(total-at));
    if(seek.getAttribute('aria-valuetext')!==label)seek.setAttribute('aria-valuetext',label);
    if(remaining.textContent!==left)remaining.textContent=left;
  }
  function hover(at,follow=false){
    clearTimeout(previewTimer);clearTimeout(decoderTimer);
    preview.show(at,follow);
  }
  function hidePreview(){
    preview.hide();
    clearTimeout(decoderTimer);
    decoderTimer=setTimeout(preview.reset,3500);
  }
  seek.onpointerdown=()=>{dragging=true;};
  seek.onpointermove=e=>{
    if(dragging||e.pointerType==='touch')return;
    const rect=seek.getBoundingClientRect();
    if(rect.width)hover((e.clientX-rect.left)/rect.width*duration());
  };
  seek.onpointerleave=()=>{if(!dragging)hidePreview();};
  // Let the native slider handle pointer capture, keyboard and touch.
  seek.oninput=()=>{
    const at=Number(seek.value);
    if(!dragging)v.currentTime=at;
    hover(at,!dragging);
    if(!dragging)previewTimer=setTimeout(hidePreview,1200);
    update();
  };
  function commit(){
    if(!dragging)return;
    const at=Number(seek.value);
    dragging=false;
    if(duration()){v.currentTime=at;hover(at,true);}
    previewTimer=setTimeout(hidePreview,500);
    update();reveal();
  }
  seek.onchange=commit;
  d.addEventListener('pointerup',commit,true);
  seek.onpointercancel=()=>{dragging=false;hidePreview();update();};
  seek.onblur=()=>{commit();hidePreview();};
  for(const event of ['loadedmetadata','durationchange','progress','timeupdate','seeked'])v.addEventListener(event,update);
  v.addEventListener('emptied',preview.reset);update();

  const menu=box('deck-picker');
  menu.hidden=true;menu.id=key+'-menu';
  const options=el('div',{role:'menu',focusgroup:'menu nomemory'});
  function closeMenu(restore=true){
    if(!menuOwner)return;
    const trigger=menuOwner;
    menuOwner=null;
    trigger.setAttribute('aria-expanded','false');
    menu.hidden=true;
    if(restore)(trigger.isConnected?trigger:subtitles).focus({preventScroll:true});
    reveal();
  }
  function choice(label,id,items){
    const trigger=control(label,id,e=>{
      if(menuOwner===trigger){closeMenu();return;}
      closeMenu(false);hidePreview();
      const entries=items();
      options.replaceChildren();
      options.setAttribute('aria-labelledby',trigger.id);
      for(const {text,current,choose} of entries){
        const b=btn(text,()=>{
          closeMenu();
          if(!current)choose();
        },'deck-option',icon('check'),el('span',{},text));
        b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(current));
        if(matchMedia('(hover: hover)').matches)b.onpointermove=()=>b.focus({preventScroll:true});
        if(!('focusGroup' in HTMLElement.prototype))b.tabIndex=-1;
        options.append(b);
      }
      menu.replaceChildren(el('strong',{},label),options);
      if(entries.length===1)menu.append(el('p',{},id==='quality'?'Only the original is available.':'No subtitles for this video.'));
      if(mobile&&trigger===subtitles){
        if(v.audioTracks?.length>1){
          const tracks=Array.from(v.audioTracks);
          const audio=el('select',{'aria-label':'Audio language'},tracks.map((t,i)=>
            el('option',{value:i,selected:t.enabled},t.label||t.language||'Audio '+(i+1))));
          audio.onchange=()=>tracks.forEach((t,i)=>{t.enabled=i===audio.selectedIndex;});
          menu.append(el('label',{cls:'hand-audio'},'Audio',audio));
        }
        menu.append(more);
      }
      menu.scrollTop=0;
      menuOwner=trigger;
      trigger.setAttribute('aria-expanded','true');
      menu.hidden=false;
      if(!e.detail||tv||!trigger.isConnected)options.firstChild.focus({preventScroll:true});
      reveal();
    });
    trigger.id=key+'-'+id;
    trigger.setAttribute('aria-haspopup','menu');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-controls',menu.id);
    trigger.addEventListener('keydown',e=>{
      if(e.key!=='ArrowDown')return;
      e.preventDefault();e.stopPropagation();
      if(menuOwner!==trigger)trigger.click();
      else options.firstChild.focus();
    });
    return trigger;
  }
  const speed=choice('Playback speed',mobile?'gauge':'speed',()=>[.5,.75,1,1.25,1.5,2].map(rate=>({
    text:rate===1?'1× (Normal)':rate+'×',current:v.playbackRate===rate,choose:()=>{v.playbackRate=rate;}
  })));
  const tracks=()=>Array.from(v.textTracks).filter(track=>['captions','subtitles'].includes(track.kind));
  function setTrack(choice){
    tracks().forEach(t=>{t.mode=t===choice?'showing':'disabled';});
  }
  const subtitles=choice(mobile?'Audio & Subtitles':'Subtitles',mobile?'captions':'subtitles',()=>[null,...tracks()].map(track=>({
    text:track?(track.label||track.language):'Off',
    current:track?track.mode==='showing':!tracks().some(t=>t.mode==='showing'),
    choose:()=>setTrack(track)
  })));
  v.querySelectorAll('track').forEach(track=>track.addEventListener('error',()=>{
    track.track.mode='disabled';note('Couldn’t load these subtitles. Choose another track.');
  }));
  const quality=choice('Video quality','quality',()=>{
    const index=selected();
    const original=(index===0&&v.videoHeight)||sources[0]?.height;
    const base=(original?original+'p · ':'')+'Original';
    return [{text:base,current:index===0,choose:()=>changeSource?.(0)},
      ...sources.slice(1).map((s,i)=>({text:s.height+'p',current:index===i+1,choose:()=>changeSource?.(i+1)}))];
  });
  const full=control('Full screen','fullscreen',async()=>{
    try{
      if(document.fullscreenElement){await document.exitFullscreen();return;}
      if(document.fullscreenEnabled){
        await document.documentElement.requestFullscreen();
        ownsFullscreen=true;
      }else if(v.webkitEnterFullscreen)v.webkitEnterFullscreen();
      else note('Full screen is unavailable on this device.');
    }catch{note('Full screen is unavailable on this device.');}
  });
  if(!document.fullscreenEnabled&&!v.webkitEnterFullscreen)full.hidden=true;
  v.addEventListener('dblclick',e=>{if(!locked&&!full.hidden&&!taps.ignore(e))full.click();});
  function fullscreen(){
    if(!document.fullscreenElement)ownsFullscreen=false;
    paint(full,document.fullscreenElement?'Exit full screen':'Full screen',document.fullscreenElement?'shrink':'fullscreen');
  }
  document.addEventListener('fullscreenchange',fullscreen);fullscreen();
  const transport=box('deck-transport',...(mobile?[back,play,forward]:[play,back,forward]));
  const sound=box('deck-volume',mute,level);
  const more=mobile?box('hand-more',sound,quality,full):null;
  const time=box('deck-time',track,remaining);
  const controls=box('deck-controls');
  if(mobile){
    const ratings=el('div',{cls:'hand-ratings',role:'group','aria-label':'Rate this title'});
    let saving=false;
    const select=value=>{
      rating=value;
      for(const b of ratings.children)b.setAttribute('aria-pressed',String(b.dataset.rating===value));
    };
    for(const [value,label] of [['dislike','Not for me'],['like','I like this'],['love','Love this']]){
      const button=control(label,value==='love'?'love':'thumb',async()=>{
        if(saving)return;
        const old=rating,next=old===value?'none':value;
        saving=true;select(next);
        try{
          await onRate?.(next);
          if(alive())note(next==='none'?'Rating removed':label);
        }catch{select(old);if(alive())note('Couldn’t save this rating. Try again.');}
        finally{saving=false;}
      });
      button.dataset.rating=value;ratings.append(button);
    }
    select(rating);
    const brightness=el('input',{type:'range',min:0,max:100,value:50,step:1,
      'aria-orientation':'vertical','aria-label':'Video brightness'});
    const light=box('hand-brightness',glyph('sun'),box('hand-light-rail',brightness));
    function adjustLight(){
      const value=Number(brightness.value);
      brightness.style.setProperty('--played',value+'%');
      brightness.setAttribute('aria-valuetext',value===50?'Original':value+'%');
      v.style.filter=value===50?'':'brightness('+(0.2+value*.016)+')';
    }
    brightness.oninput=adjustLight;adjustLight();
    // A slow vertical drag can last longer than the player hide timer.
    brightness.addEventListener('pointerup',reveal);
    brightness.addEventListener('pointercancel',reveal);
    const clip=control('Clip','scissors',()=>openMoment(d,v,name,note));
    clip.classList.add('hand-clip');clip.append(el('span',{},'Clip'));
    const rateLabel=el('span');
    const rateText=()=>{rateLabel.textContent='Speed ('+v.playbackRate+'x)';};
    v.addEventListener('ratechange',rateText);rateText();speed.append(rateLabel);
    subtitles.append(el('span',{},'Audio & Subtitles'));
    const tools=box('deck-tools',clip,speed,subtitles);
    controls.append(ratings,light,transport,time,tools,menu);
    const lock=control('Lock controls','unlocked',()=>{
      if(!locked){
        closeMenu(false);taps.reset();hidePreview();
        locked=true;
        d.classList.add('hand-locked');d.classList.remove('quiet');
        paint(lock,'Unlock controls','lock');lock.focus({preventScroll:true});
        showLock();
      }else if(!unlockTimer){
        paint(lock,'Tap again to unlock','lock');lock.append(el('span',{},'Tap again to unlock'));
        showLock();
        unlockTimer=setTimeout(()=>{unlockTimer=null;paint(lock,'Unlock controls','lock');},3000);
      }else{
        clearTimeout(unlockTimer);clearTimeout(lockTimer);unlockTimer=null;
        locked=false;d.classList.remove('hand-locked','lock-hidden');
        paint(lock,'Lock controls','unlocked');reveal();
      }
    });
    lock.classList.add('hand-lock');
    function showLock(){
      d.classList.remove('lock-hidden');clearTimeout(lockTimer);
      lockTimer=setTimeout(()=>{if(locked&&!keyboard)d.classList.add('lock-hidden');},3500);
    }
    d.addEventListener('pointerdown',()=>{if(locked)showLock();});
    d.addEventListener('keydown',e=>{
      if(!locked)return;
      keyboard=true;showLock();
      if(e.target!==lock||!['Enter',' '].includes(e.key)){
        e.preventDefault();e.stopImmediatePropagation();lock.focus({preventScroll:true});
      }
    },true);
    d.addEventListener('close',()=>{clearTimeout(lockTimer);clearTimeout(unlockTimer);},{once:true});
    d.append(lock);
  }else{
    controls.append(time,box('deck-row',transport,sound,
      el('strong',{cls:'deck-title','aria-hidden':'true'},name),box('deck-tools',speed,subtitles,quality,full)),menu);
  }
  d.append(controls,flash);
  function reveal(){
    if(!alive()||locked)return;
    clearTimeout(hideTimer);
    d.classList.remove('quiet');
    if(!v.paused)hideTimer=setTimeout(()=>{
      if(!locked&&!menuOwner&&!dragging&&!v.paused&&!(keyboard&&document.activeElement!==v)
          &&!d.querySelector('.hand-brightness input:active')){
        d.classList.add('quiet');hidePreview();
      }
    },3200);
  }
  function playing(e){
    paint(play,v.paused?'Play':'Pause',v.paused?'play':'pause');
    if(e?.type==='playing'&&d.classList.contains('quiet'))return;
    reveal();
  }
  v.addEventListener('playing',playing);
  v.addEventListener('pause',playing);
  v.addEventListener('play',playing);
  d.addEventListener('pointerdown',e=>{
    keyboard=false;
    if(locked){
      if(e.target!==v)taps.begin(e,false,true);
      return;
    }
    tapReveals=e.target===v&&(d.classList.contains('quiet')||!!menuOwner);
    if(taps.begin(e,tapReveals,!!menuOwner))return;
    if(menuOwner&&!menu.contains(e.target)&&!menuOwner.contains(e.target))closeMenu(false);
    reveal();
  });
  d.addEventListener('pointermove',e=>{
    if(e.pointerType==='mouse'){keyboard=false;reveal();}
  });
  d.addEventListener('focusin',e=>{
    if(e.target===v&&taps.ignore(e))return;
    if(menuOwner&&!menu.contains(e.target)&&menuOwner!==e.target)closeMenu(false);
    reveal();
  });
  v.addEventListener('click',e=>{
    if(!locked&&!taps.ignore(e)&&!tapReveals)toggle();
    tapReveals=false;
  });
  d.addEventListener('keydown',e=>{
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    taps.reset();keyboard=true;reveal();
    const k=({10009:'Back',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown'})[e.keyCode]||e.key;
    const stop=()=>{e.preventDefault();e.stopPropagation();};
    if(menuOwner){
      if(k==='Escape'||k==='Back'){stop();closeMenu();return;}
      if(mobile&&menu.contains(e.target)&&!options.contains(e.target))return;
      if(mobile&&k==='Tab'&&menuOwner===subtitles)return;
      if(k==='Tab'){closeMenu();return;}
      if(['ArrowUp','ArrowDown','Home','End'].includes(k)){
        e.stopPropagation();
        if('focusGroup' in HTMLElement.prototype&&options.contains(e.target))return;
        e.preventDefault();
        const items=[...options.children],i=items.indexOf(document.activeElement);
        const next=k==='Home'?0:k==='End'?items.length-1:(i+(k==='ArrowUp'?-1:1)+items.length)%items.length;
        items[next].focus();return;
      }
      if(k==='ArrowLeft'||k==='ArrowRight'){stop();closeMenu();}
      return;
    }
    if(k==='MediaPlayPause'||k==='k'||((k===' '||k==='Enter')&&e.target===v)){stop();toggle();return;}
    if(k==='MediaPlay'){stop();start();return;}
    if(k==='MediaPause'){stop();v.pause();return;}
    if(k==='f'){stop();full.click();return;}
    if(k==='m'){stop();mute.click();return;}
    if(k==='c'&&tracks().length){stop();setTrack(tracks().some(t=>t.mode==='showing')?null:tracks()[0]);return;}
    if(k==='j'||k==='l'){stop();jump(k==='j'?-10:10);return;}
    if(e.target===v){
      if(k==='ArrowLeft'||k==='ArrowRight'){stop();jump(k==='ArrowLeft'?-10:10);}
      if(k==='ArrowDown'||k==='ArrowUp'){stop();(k==='ArrowDown'?play:exit).focus();}
    }else if(e.target===seek&&(k==='ArrowLeft'||k==='ArrowRight')){
      stop();jump(k==='ArrowLeft'?-5:5);hover(v.currentTime,true);previewTimer=setTimeout(hidePreview,1200);
    }
  });
  d.addEventListener('cancel',e=>{if(locked||menuOwner){e.preventDefault();closeMenu();}});
  d.addEventListener('close',()=>{
    document.removeEventListener('fullscreenchange',fullscreen);
    if(ownsFullscreen&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    [hideTimer,noticeTimer,previewTimer,decoderTimer,bufferTimer].forEach(clearTimeout);
    preview.reset();
  },{once:true});
  playing();
  return {note,start};
}

export function play(title,item,seconds,request,onClose,settings={}){
  let video,last=0,pending=Promise.resolve(),closed=false,selected=0,switching=false,savedPosition;
  const preparation=new AbortController();
  const name=item===title?title.title:title.title+' · '+item.title;
  const sources=[item,...(item.qualities||[])];
  const d=modal(name,'player',async()=>{
    closed=true;preparation.abort();
    if(video){
      save();
      video.pause();video.removeAttribute('src');video.load();
    }
    window.removeEventListener('pagehide',save);
    await pending;
    onClose();
  });
  d.setAttribute('closedby','closerequest');
  const error=el('p',{cls:'error',role:'alert'});
  const message=el('p',{role:'status'},'Checking the server…');
  const percent=el('span',{cls:'loading-percent'});
  const ring=el('div',{cls:'loading-ring',role:'progressbar','aria-label':'Download progress'},
    el('span',{cls:'spinner','aria-hidden':'true'}),percent);
  const stage=box('prepare',ring,message,loadingNote(),error);
  d.append(stage);
  const exit=d.querySelector('button');
  exit.replaceChildren(icon('back'));exit.setAttribute('aria-label','Exit player');
  function save(){
    if(!video||!Number.isFinite(video.duration)||!video.duration)return;
    const position=Number(video.dataset.momentPosition??video.currentTime);
    if(savedPosition===position)return;
    savedPosition=position;
    last=Date.now();
    pending=request('progress',{id:item.id,seconds:position,duration:video.duration},true)
      .catch(()=>{
        if(savedPosition===position)savedPosition=undefined;
        if(!closed&&!video.error)connectionMessage(error,navigator.onLine===false?noInternet:'Could not save your position.');
      });
  }
  async function prepare(id,update){
    // A cache hit can return immediately. For a fresh transfer the server can
    // resolve the same request at readiness, avoiding a full polling interval.
    let job=await request('play',{id,wait:400},false,preparation.signal);
    let fallback=100;
    while(d.open&&job.state==='loading'){
      update(job);
      if(!job.waited){
        // An older server needs client pacing during rolling upgrades.
        await wait(fallback);
        if(!d.open)return;
        fallback=Math.min(750,fallback*2);
      }
      job=await request('status',{id,wait:1200},false,preparation.signal);
    }
    if(job.state!=='ready')throw Error(job.error||'The copy expired. Try again.');
  }
  async function start(){
    try{
      await prepare(item.id,job=>{
        if(job.total){
          const value=Math.floor(clamp(job.bytes/job.total,0,1)*100);
          ring.setAttribute('aria-valuenow',String(value));
          percent.textContent=value+'%';
        }
        message.textContent='Preparing video · '+mb(job.bytes)+(job.total?' of '+mb(job.total):'');
      });
      if(!d.open)return;
      video=el('video',{width:1280,height:720,playsinline:true,poster:title.fromFolder?null:title.art,
        'aria-label':name,tabindex:0,preload:'auto'});
      const tracks=[...(item.captions?[{language:'en',label:'English',src:item.captions}]:[]),...(item.subtitles||[])];
      const english=tracks.find(t=>/^en\b/i.test(t.language));
      for(const t of tracks)video.append(el('track',{kind:'captions',src:t.src,srclang:t.language,label:t.label,default:t===english&&settings.captions===true}));
      video.addEventListener('loadedmetadata',()=>{
        // A resume seek emits timeupdate before the first frame. Save when
        // playback advances, or immediately on pause/exit, including pagehide.
        last=Date.now();
        if(seconds>0&&seconds<video.duration)video.currentTime=seconds;
      },{once:true});
      video.addEventListener('timeupdate',()=>{if(Date.now()-last>10000&&video.currentTime>1)save();});
      video.addEventListener('pause',()=>{if(!closed)save();});
      video.addEventListener('ended',()=>d.close());
      video.addEventListener('error',async()=>{
        if(closed)return;
        const failed=video.currentSrc;
        let warning='Playback failed. Check the MP4 format and try again.';
        if(navigator.onLine===false)warning=noInternet;
        else try{
          // The public site remains healthy while its private video source is offline.
          await request('status',{id:sources[selected].id},false,preparation.signal);
        }catch(err){warning=failureText(err);}
        if(!closed&&video.currentSrc===failed&&video.error)connectionMessage(error,warning);
      });
      const lost=()=>{if(!closed)connectionMessage(error,noInternet);};
      const restored=()=>{if(!video.error&&error.textContent===noInternet)connectionMessage(error,'');};
      window.addEventListener('offline',lost);
      window.addEventListener('online',restored);
      d.addEventListener('close',()=>{
        window.removeEventListener('offline',lost);
        window.removeEventListener('online',restored);
      },{once:true});
      window.addEventListener('pagehide',save);
      stage.replaceWith(video,error);
      async function changeSource(index){
        if(switching){deck.note('A video quality change is in progress.');return;}
        switching=true;
        try{
          const next=sources[index];
          await prepare(next.id,job=>deck.note('Preparing '+next.height+'p · '+mb(job.bytes)));
          if(!d.open)return;
          // Keep the original playing while the selected rendition is being
          // prepared. Carry forward the position at the moment of the swap.
          const at=video.currentTime,paused=video.paused,rate=video.playbackRate;
          const modes=Array.from(video.textTracks,track=>track.mode);
          error.textContent='';
          selected=index;
          video.addEventListener('loadedmetadata',()=>{
            video.currentTime=clamp(at,0,video.duration);
            video.playbackRate=rate;
            Array.from(video.textTracks).forEach((track,i)=>{if(modes[i])track.mode=modes[i];});
            deck.note(video.videoHeight+'p');
          },{once:true});
          video.src='/media/'+next.id;
          if(!paused)deck.start();
        }catch(e){if(d.open)deck.note(e.message);}
        finally{switching=false;}
      }
      const deck=attachControls(d,video,name,{sources,changeSource,selected:()=>selected,
        rating:settings.rating,onRate:settings.onRate});
      video.src='/media/'+item.id;
      video.focus({preventScroll:true});
      deck.start();
    }catch(e){
      if(!d.open)return;
      connectionMessage(error,failureText(e));message.textContent='Couldn’t prepare this video';ring.hidden=true;
      const retry=btn('Try again',()=>{
        connectionMessage(error,'');message.textContent='Checking the server…';
        ring.hidden=false;percent.textContent='';ring.removeAttribute('aria-valuenow');
        retry.remove();start();
      },'primary');
      stage.append(retry);retry.focus();
    }
  }
  start();
}
