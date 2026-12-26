import {el,box,btn,icon,tv,modal,failureText,loadingNote,announce,shareTitle,pic} from './ui.js';
import {servicePicture,titleDescription,shortProviderName} from './services.js';
import {previewStage,attachScene,sceneLimit} from './previews.js';

function requestButton(item,api,compact=false){
  const control=btn('',async()=>{
    if(control.getAttribute('aria-disabled')==='true')return;
    control.setAttribute('aria-disabled','true');
    try{
      const {requested}=await api('request',{id:item.id,want:!item.requested});
      if(!control.isConnected)return;
      item.requested=requested;
      paint();
      announce(requested?'Requested '+item.title+' from your administrator.':'Removed request for '+item.title+'.');
    }catch(error){if(control.isConnected)announce(error.message);}
    finally{control.removeAttribute('aria-disabled');}
  },'primary');
  function paint(){
    control.setAttribute('aria-label',(item.requested?'Cancel request for ':'Request ')+item.title);
    control.setAttribute('aria-pressed',String(!!item.requested));
    control.replaceChildren(icon(item.requested?'check':'plus'));
    if(!compact)control.append(item.requested?'Requested':'Request');
  }
  paint();
  return control;
}

// Never promote an old trailer-only response into the scene feed on a
// mixed-version deployment. Some official feeds omit the running time.
const isScene=item=>typeof item?.youtube==='string'&&/^[\w-]{11}$/.test(item.youtube)&&
  typeof item.sceneTitle==='string'&&item.sceneTitle.trim()&&!(item.duration>300);
const stamp=value=>Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');
const resolutions=new Map([['tiny','144p'],['small','240p'],['medium','360p'],['large','480p'],
  ['hd720','720p'],['hd1080','1080p'],['hd1440','1440p'],['hd2160','2160p']]);

function scenePlayer(item,handheld,local,file){
  const still=(handheld||file)&&local?.art?el('span',{cls:'svc-scene','aria-hidden':true},pic(local,true)):
    servicePicture(item,item.vertical===true);
  const stage=previewStage(item,still);
  const note=el('div',{cls:'clip-response',role:'status'});
  const seek=el('input',{type:'range',min:0,step:1,value:0,disabled:true,'aria-label':'Seek in clip'});
  const clock=el('span',{cls:'clip-time'});
  const quality=el('span',{cls:'clip-quality',title:'Video quality adjusts automatically.'});
  const controls=box('clip-controls',seek,clock,quality);
  const screen=box('clip-screen',stage,controls);
  stage.append(note);
  if(document.fullscreenEnabled&&screen.requestFullscreen){
    const expand=icon('movie');
    const enter=btn('Enter fullscreen',async()=>{
      try{
        if(document.fullscreenElement===screen)await document.exitFullscreen();
        else await screen.requestFullscreen();
      }catch{announce('Fullscreen is unavailable on this device.');}
    },'circle clip-full',expand);
    function reflect(){
      const full=document.fullscreenElement===screen;
      enter.setAttribute('aria-label',full?'Exit fullscreen':'Enter fullscreen');
      expand.firstChild.setAttribute('d',full?'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6':'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6');
    }
    screen.addEventListener('fullscreenchange',reflect);
    reflect();
    controls.append(enter);
  }
  let duration,dragging,playing;
  function position(value){
    const at=Math.max(0,Math.min(duration||sceneLimit,Math.floor(value)));
    const text=stamp(at)+(duration?' / '+stamp(duration):'');
    if(seek.getAttribute('aria-valuetext')!==text){
      clock.textContent=handheld&&duration?stamp(duration-at):text;
      seek.setAttribute('aria-valuetext',text);
      if(handheld)seek.style.setProperty('--clip-played',(duration?100*at/duration:0)+'%');
    }
    seek.value=String(at);
  }
  function length(seconds){
    duration=Math.min(Math.ceil(seconds)||0,sceneLimit);
    seek.max=String(duration);
    seek.disabled=!playing||!duration;
  }
  const scene={
    controls,note,
    quality(value){
      const label=Number.isInteger(value)&&value>0?value+'p':resolutions.get(value)||'Auto';
      if(quality.textContent!==label)quality.textContent=label;
    },
    reset(){
      playing=dragging=false;
      length(item.duration);position(0);
      scene.quality();
    },
    started(){playing=true;seek.disabled=!duration;},
    sync(info){
      if(info.duration>300)return false;
      if(info.playbackQuality)scene.quality(info.playbackQuality);
      if(Number.isFinite(info.duration)&&info.duration>0)length(info.duration);
      if(!dragging&&Number.isFinite(info.currentTime))position(info.currentTime);
      return true;
    }
  };
  seek.oninput=()=>{dragging=true;position(+seek.value);};
  seek.onchange=()=>{dragging=false;scene.seek?.(+seek.value);};
  seek.onpointercancel=seek.onblur=()=>{dragging=false;};
  if(handheld){
    // Route a tap on the picture through the same accessible native button
    // as keyboard playback. Keep vertical pan and pinch native to the browser.
    stage.addEventListener('click',event=>{
      if(!event.target.closest('.clip-response'))controls.querySelector('button:not(.clip-full)')?.click();
    });
  }
  scene.reset();
  attachScene(stage,item,scene,file);
  return {screen,stage};
}

export function clipsPage({api,titles,unit,pos,startFilm,preference,details,libraryOnly=true}){
  const handheld=!tv&&['phone','tablet'].includes(document.documentElement.dataset.device);
  const feed=el('div',{cls:'clips',role:'region','aria-label':'Clips','aria-roledescription':'carousel'});
  const status=el('div',{role:'status',cls:'clips-status'});
  const container=box('clips-page',el('h1',{cls:'sr'},'Clips'),feed,status);
  if(handheld)container.classList.add('hand-clips');
  if(libraryOnly)container.classList.add('library-clips');
  const library=new Map(titles.map(title=>[title.id,title]));
  let ranked=[],offset=0,failures=0,selected;
  // Use the actual slide boundaries, including when zoomed text wraps.
  feed.currentClip=()=>{
    if(!feed.clientHeight||!feed.children.length)return;
    const center=feed.scrollTop+feed.clientHeight/2;
    let low=0,high=feed.children.length-1;
    while(low<high){
      const mid=Math.floor((low+high+1)/2);
      if(feed.children[mid].offsetTop>center)high=mid-1;else low=mid;
    }
    return feed.children[low];
  };
  function controls(){
    const slide=feed.currentClip();
    if(!slide||slide===selected)return;
    const previous=selected;
    const focus=document.activeElement;
    const focused=previous?.contains(focus);
    slide.removeAttribute('inert');
    slide.removeAttribute('aria-hidden');
    if(focused){
      // Repeated Enter on Next must never become a request for the new title.
      const nav=focus.closest('.clips-nav');
      const destination=nav&&slide.querySelector('.clips-nav').children[focus===nav.firstChild?0:1];
      const target=nav?(destination.disabled?slide.querySelector('h2'):destination):
        slide.querySelector(handheld?'h2':'.actions button');
      target?.focus({preventScroll:true});
    }
    previous?.setAttribute('inert','');
    previous?.setAttribute('aria-hidden','true');
    selected=slide;
    if(offset<ranked.length&&Number(slide.dataset.index)>=offset-3)batch();
  }
  function step(direction,automatic=false){
    const current=feed.currentClip();
    if(!current||document.fullscreenElement)return;
    const target=direction===1?current.nextElementSibling:current.previousElementSibling;
    if(!automatic)failures=0;
    if(!target){
      if(tv&&direction<0)document.querySelector('.browse [aria-current]')?.focus({preventScroll:true});
      return;
    }
    feed.scrollTo({top:target.offsetTop,behavior:'auto'});
  }
  container.addEventListener('keydown',event=>{
    if(!selected||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
    const key=({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown'})[event.keyCode]||event.key;
    if(tv&&(key==='ArrowLeft'||key==='ArrowRight')){
      // Keep every button reachable even when the caption and transport
      // controls appear in different columns. Up/down always change scenes.
      const scope=document.fullscreenElement||selected;
      const buttons=[...scope.querySelectorAll('button:not(:disabled),a[href]')].filter(n=>n.getClientRects().length);
      const target=buttons[buttons.indexOf(document.activeElement)+(key==='ArrowLeft'?-1:1)];
      event.preventDefault();event.stopPropagation();
      target?.focus({preventScroll:true});return;
    }
    if(key!=='ArrowUp'&&key!=='ArrowDown')return;
    if(!tv&&event.target.matches('input')){event.stopPropagation();return;}
    event.preventDefault();event.stopPropagation();step(key==='ArrowDown'?1:-1);
  });
  feed.addEventListener('scroll',controls,{passive:true});
  if(handheld){
    let settled,spoken=0;
    function announceSlide(){
      if(!selected?.isConnected||spoken===Number(selected.dataset.index)||document.querySelector('dialog[open]'))return;
      spoken=Number(selected.dataset.index);
      announce(selected.getAttribute('aria-label')+', clip '+(spoken+1)+' of '+ranked.length);
    }
    if('onscrollend' in feed)feed.addEventListener('scrollend',announceSlide);
    else feed.addEventListener('scroll',()=>{
      clearTimeout(settled);settled=setTimeout(announceSlide,160);
    },{passive:true});
  }

  function append(item,index){
    const local=library.get(item.playableId);
    const file=directFile(item);
    const title=local||item;
    const name=local&&(pos(unit(local).id)?'Resume':'Play');
    const facts=[item.rank?'#'+item.rank+' in '+(item.kind==='series'?'Series':'Movies'):'',item.year,
      ...(item.providers||[]).map(shortProviderName)].filter(Boolean).join(' · ');
    const showInfo=()=>{
      if(local)return details(local);
      const dialog=modal(title.title,'clip-info');
      dialog.append(el('p',{},facts),titleDescription(item,api));
      if(!file)dialog.append(el('p',{},[item.channel,'YouTube'].filter(Boolean).join(' · ')));
    };
    const {screen,stage}=scenePlayer(item,handheld,local,file);
    const previous=btn('Previous clip',()=>step(-1),'circle',icon('down'));
    const next=btn('Next clip',()=>step(1),'circle',icon('down'));
    previous.disabled=index===0;
    next.disabled=index===ranked.length-1;
    const nav=box('clips-nav',previous,next);
    nav.hidden=ranked.length===1;
    const heading=el('h2',{title:title.title,tabindex:-1},title.title);
    const infoLabel='More info about '+title.title;
    // A studio upload title can contain hashtags and transcript fragments.
    // Keep the same catalog copy here as on the title's details page.
    const summary=titleDescription(title,api,'clip-synopsis');
    if(!title.description)summary.textContent='';
    let copy;
    if(handheld){
      const share=btn('Share '+title.title,()=>shareTitle(title),'circle clip-share',icon('networkShare'));
      const save=local?preference(local):requestButton(item,api,true);
      const art=local?.art?pic(local,true):servicePicture(item,true);
      const poster=local?btn(name+' '+title.title,()=>startFilm(local),'clip-disc',art,icon('play')):
        btn('View details for '+title.title,showInfo,'clip-disc',art);
      const tags=[title.genre,item.kind==='series'?'Series':'Movie',item.year,
        ...(item.providers||[]).map(shortProviderName)].filter(Boolean).join(' • ');
      copy=box('clip-copy',nav,box('actions',save,share),poster,
        box('clip-description',heading,el('p',{cls:'clip-facts'},tags),
          box('clip-summary',summary,btn(infoLabel,showInfo,'clip-more','More'))));
    }else{
      const actions=local?[btn(name+' '+title.title,()=>startFilm(local),'primary',icon('play'),name),preference(local),
        preference(local,true)]:[requestButton(item,api)];
      copy=box('clip-copy',box('clip-heading',box('clip-description',heading,
        el('p',{cls:'clip-facts',title:facts},facts)),nav),
        summary,box('actions',actions,btn(infoLabel,showInfo,'circle',icon('info'))));
    }
    const section=el('section',{'aria-label':title.title,'aria-roledescription':'slide',role:'group',inert:true,'aria-hidden':'true',
      cls:'clip-slide'+(item.vertical?' vertical':''),'data-index':index},screen,copy);
    stage.preview.advance=unavailable=>{
      if(feed.currentClip()!==section||document.querySelector('dialog[open]'))return;
      if(unavailable){
        // A connection failure should never retry the entire list.
        if(++failures>=3)return;
      }else failures=0;
      step(1,true);
    };
    feed.append(section);
  }
  function batch(){
    const end=Math.min(ranked.length,offset+8);
    for(;offset<end;offset++)append(ranked[offset],offset);
  }
  function directFile(item){
    if(isScene(item)&&item.sceneId==='ranked.'+item.youtube)return item.sceneId;
    const id=library.get(item.playableId)?.previewId;
    return /^[a-z0-9][a-z0-9-]{0,95}$/.test(id||'')?id:null;
  }
  async function load(){
    status.replaceChildren('Finding clips…',loadingNote());
    let message='No scenes are available yet.';
    try{
      const data=await api('clips');
      if(!Array.isArray(data.results))throw Error('Clips unavailable');
      ranked=data.results.filter(isScene).slice(0,200);
      if(libraryOnly)ranked=ranked.filter(directFile);
      const device=document.documentElement.dataset.device;
      if((device==='phone'||device==='tablet')&&matchMedia('(orientation:portrait)').matches)
        ranked=ranked.filter(row=>row.vertical===true).concat(ranked.filter(row=>row.vertical!==true));
    }catch(error){message=failureText(error);}
    if(libraryOnly||!ranked.length){
      const seen=new Set(ranked.map(item=>item.playableId));
      for(const title of titles){
        const entry={id:title.id,playableId:title.id,title:title.title,year:title.year,
          kind:title.episodes?'series':'movie'};
        if(!seen.has(title.id)&&directFile(entry))ranked.push(entry);
      }
    }
    if(!container.isConnected)return;
    if(!ranked.length){
      status.replaceChildren(el('p',{},message),btn('Try again',load,'secondary'));
      return;
    }
    container.classList.add('ranked-clips');
    status.replaceChildren();
    batch();controls();
    if(tv&&!document.querySelector('dialog[open]')&&
      (document.activeElement===document.body||document.activeElement.matches('.browse [aria-current]')))
      feed.querySelector('.actions button')?.focus({preventScroll:true});
  }
  requestAnimationFrame(load);
  return container;
}
