import {el,btn,box,icon,modal,loadingNote,announce,tv,loadArtwork,pruneArtwork} from './ui.js';
import {enablePeek,dismissPeek,previewStage,attachTrailer} from './previews.js';

const names=new Map([
  ['netflix','Netflix'],['disney','Disney+'],['hbo','HBO / Max'],['amazon','Amazon Prime Video'],
  ['apple','Apple TV'],['paramount','Paramount+']
]);
export const shortProviderName=id=>id==='hbo'?'HBO Max':id==='amazon'?'Prime Video':names.get(id);
export function servicePicture(item,portrait=false,thumbnail=false){
  const picture=el('span',{cls:'svc-scene','aria-hidden':'true'});
  const fallback=()=>{
    picture.replaceChildren(icon(item.kind==='series'?'series':'movie'));
    picture.refreshAt=Date.now()+15*60000;
  };
  const auto=item.mediaId&&'/service-art/'+(portrait?'poster':'wide')+'/'+encodeURIComponent(item.mediaId);
  function still(src){
    if(!src)return fallback();
    const image=el('img',{alt:'',loading:'lazy',decoding:'async',width:portrait?360:640,height:portrait?540:360});
    image.onload=()=>{picture.refreshAt=Date.now()+(portrait?6:24)*3600000;};
    image.onerror=()=>auto&&src!==auto?still(auto):fallback();
    loadArtwork(image,src,thumbnail);
    picture.replaceChildren(image);
  }
  still(item.serviceArt||auto);
  if(auto||item.serviceArt)picture.refresh=()=>{
    if(picture.refreshAt<=Date.now()){
      picture.refreshAt=Infinity;
      still(item.serviceArt||auto);
    }
  };
  return picture;
}
function stage(item,api,portrait=false){
  const local=item.previewId;
  const area=previewStage(local?{id:local}:item,servicePicture(item,portrait),null,local?'clip':null);
  return attachTrailer(area,item,api);
}

// Take one pick per service before taking a second from any of them.
// A syndicated title can have different identifiers in different feeds.
export function homePicks(batches){
  const groups=batches.map(([provider,page])=>{
    const {top=[],latest=[],results=[]}=page;
    const queue=[];
    for(let i=0;i<Math.max(top.length,latest.length);i++)queue.push(top[i],latest[i]);
    // The ordinary browse index can be historical or alphabetic. Keep it
    // in Browse services unless a title has a verified preview of its own.
    if(!queue.length)queue.push(...results.filter(item=>item.youtube||item.previewId));
    return {provider,queue:queue.filter(item=>item?.id&&item.title),items:[]};
  });
  const ids=new Set(),titles=new Set(),picks=[];
  while(groups.some(group=>group.queue.length)){
    for(const {queue,items,provider} of groups){
      while(queue.length){
        const item=queue.shift();
        const name=[item.kind,item.title.trim().toLowerCase(),item.year].join('|');
        if(ids.has(item.id)||titles.has(name))continue;
        ids.add(item.id);titles.add(name);
        const pick={item,provider};
        picks.push(pick);items.push(pick);
        break;
      }
    }
  }
  const features=groups.map(({items})=>{
    const ready=items.filter(({item})=>item.youtube||item.previewId);
    return ready.length?ready:items.filter(({item})=>item.mediaId);
  }).filter(items=>items.length);
  return {picks,features};
}

// The server always supplies useful title facts. Resolve a longer synopsis
// only for the visible feature, hover card, open details or current clip.
export function titleDescription(item,api,cls='title-description'){
  const text=el('p',{cls},item.description||[item.title,item.year,item.genre].filter(Boolean).join(' · '));
  if(!item.mediaId||item.hasSynopsis)return text;
  async function enrich(){
    if(!text.isConnected)return;
    try{
      const {description}=await api('synopsis',{id:item.mediaId});
      if(text.isConnected&&typeof description==='string'&&description.trim()){
        text.textContent=description;
        item.description=description;
        item.hasSynopsis=true;
      }
    }catch{/* The catalog description stays readable when metadata is offline. */}
  }
  if('IntersectionObserver' in window){
    const visible=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        visible.disconnect();
        enrich();
      }
    });
    visible.observe(text);
  }else if(cls!=='clip-synopsis')requestAnimationFrame(enrich);
  return text;
}
function label(item){
  return [item.kind==='series'?'Show':'Movie',item.year,...item.providers.map(p=>names.get(p))].filter(Boolean).join(' · ');
}
export function durationLabel(item){
  const count=item.episodes?.length;
  if(count)return count+(count===1?' Episode':' Episodes');
  return item.minutes?item.minutes+' min':'';
}
export function previewCard(item,media,controls,open,api){
  const show=item.kind==='series'||!!item.episodes;
  const resolution=item.height>=2160?'4K':item.height>=720?'HD':'';
  const tags=item.genre?.split(/\s*[,·|]\s*/).filter(Boolean)||[];
  const providers=item.providers?.map(shortProviderName).filter(Boolean)||[];
  media.append(el('strong',{cls:'peek-title'},item.title));
  return box('peek'+(api?' svc-peek':''),media,box('quick-body',
    box('quick-actions',controls,btn('More info about '+item.title,open,'circle expand',icon('down'))),
    box('quick-facts',el('span',{},show?'Show':'Movie'),item.year?el('span',{},item.year):null,
      durationLabel(item),resolution?el('span',{cls:'resolution'},resolution):null),
    tags.length||providers.length?box('quick-tags',tags.concat(providers).slice(0,3).map(text=>el('span',{},text))):null,
    api?titleDescription(item,api):null));
}
let badgeId=0;
const chartDate=week=>new Date(week+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
export function cardBadges(tile,item){
  tile.querySelector('.card-badges')?.remove();
  tile.classList.toggle('has-episode',!!item.newEpisode);
  tile.classList.toggle('has-rank',!!item.rank);
  tile.removeAttribute('aria-describedby');
  if(!item.rank&&!item.newEpisode)return;
  const id='badge-'+(++badgeId);
  const text=[];
  if(item.rank)text.push('Netflix Philippines number '+item.rank+' for the week ending '+chartDate(item.week));
  if(item.newEpisode)text.push('New Episode');
  tile.append(el('span',{cls:'card-badges'},
    item.rank?el('span',{cls:'top-ten','aria-hidden':'true'},'TOP',el('b',{},'10')):null,
    item.newEpisode?el('span',{cls:'episode-tag','aria-hidden':'true'},'New Episode'):null,
    el('span',{id,cls:'sr'},text.join('. '))));
  tile.setAttribute('aria-describedby',id);
}
function rankNumber(rank){
  const ns='http://www.w3.org/2000/svg';
  const graphic=document.createElementNS(ns,'svg'),digit=document.createElementNS(ns,'text');
  graphic.setAttribute('class','chart-rank');
  graphic.setAttribute('aria-hidden','true');
  graphic.setAttribute('viewBox','0 0 60 100');
  graphic.setAttribute('preserveAspectRatio','none');
  digit.setAttribute('x','2');digit.setAttribute('y','96');
  digit.setAttribute('textLength',rank>=10?'53':'49');
  digit.setAttribute('lengthAdjust','spacingAndGlyphs');
  digit.textContent=rank;
  graphic.append(digit);
  return graphic;
}
function carousel(id,items,count,makeCard,seeAll,{week,heading:label,top=false}={}){
  const name=week?'Top 10 '+(id==='series'?'TV Shows':'Movies')+' in the Philippines':label||names.get(id);
  const strip=box('strip',...items.map((item,i)=>el('div',{role:'group','aria-roledescription':'slide','aria-label':(i+1)+' of '+items.length},
    week?rankNumber(item.rank):top?rankNumber(i+1):null,makeCard(top?{...item,chartLabel:item.title}:item))));
  let pending,timer;
  function step(direction){
    const end=strip.scrollWidth-strip.clientWidth;
    const x=pending??strip.scrollLeft;
    pending=direction<0&&x<=1?end:direction>0&&x>=end-1?0:Math.max(0,Math.min(end,x+direction*strip.clientWidth*.83));
    strip.scrollTo({left:pending});
  }
  const arrows=box('controls',btn('Previous in '+name,()=>step(-1),'circle',icon('left')),
    btn('Next in '+name,()=>step(1),'circle',icon('right')));
  function fit(){arrows.hidden=strip.scrollWidth<=strip.clientWidth+1;}
  function settled(){
    pending=undefined;
    if(!strip.isConnected)return;
    const left=strip.getBoundingClientRect().left+strip.firstElementChild.offsetLeft-strip.offsetLeft;
    const first=Array.from(strip.children).findIndex(child=>child.getBoundingClientRect().right>left+1);
    if(first>=0)announce(name+', '+(first+1)+' of '+items.length);
  }
  if('onscrollend' in strip)strip.addEventListener('scrollend',settled);
  else strip.addEventListener('scroll',()=>{clearTimeout(timer);timer=setTimeout(settled,180);},{passive:true});
  requestAnimationFrame(fit);
  if('ResizeObserver' in window){
    const observer=new ResizeObserver(()=>strip.isConnected?fit():observer.disconnect());
    observer.observe(strip);
  }
  const heading=week?box('chart-heading',el('h2',{},name),
    el('a',{href:'https://www.netflix.com/tudum/top10/philippines'+(id==='series'?'/tv':''),target:'_blank',rel:'noopener noreferrer'},
      'Netflix · Week ending ',el('time',{datetime:week},chartDate(week)))):el('h3',{},name);
  return el('section',{cls:'shelf svc-shelf'+(week||top?' chart-shelf':''),'aria-label':name,'aria-roledescription':'carousel'},
    box('rail-head',heading,seeAll&&count>items.length?btn('See all '+(label||names.get(id)),()=>seeAll(id),'svc-all','See all',icon('right')):null,arrows),strip);
}

// The site never records audio. The viewer can dictate a title with the
// system keyboard when their phone supports it.
function dictationHelp(input,form){
  const hint=el('p',{id:'dictation-help',cls:'dictation-help',hidden:true},
    'Tap the microphone on your keyboard and say a title.');
  const mic=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(mic.namespaceURI,'path');
  mic.setAttribute('viewBox','0 0 24 24');mic.setAttribute('aria-hidden','true');
  path.setAttribute('d','M8.5 5.5a3.5 3.5 0 0 1 7 0v6a3.5 3.5 0 0 1-7 0Zm-3.5 6a7 7 0 0 0 14 0M12 18.5V22');
  mic.append(path);
  function toggle(open){
    hint.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
    if(open)input.setAttribute('aria-describedby',hint.id);
    else input.removeAttribute('aria-describedby');
  }
  const button=btn('How to search by voice',()=>{
    toggle(hint.hidden);
    input.focus({preventScroll:true});
  },'search-dictation',mic);
  button.setAttribute('aria-controls',hint.id);
  input.addEventListener('input',()=>toggle(false));
  input.addEventListener('keydown',e=>{if(e.key==='Escape'&&!hint.hidden){e.preventDefault();toggle(false);}});
  toggle(false);
  form.append(button);
  return hint;
}

// The unfiltered providers index already interleaves weekly charts across
// all services. Mix in playable library picks without repeating a listing.
function mobilePicks(listings,library,limit){
  const matches=new Map(listings.filter(item=>item.playableId).map(item=>[item.playableId,item]));
  const picks=library.map(t=>matches.get(t.id)||{id:t.id,playableId:t.id,title:t.title});
  const ids=new Set(picks.map(t=>t.playableId));
  const rest=listings.filter(t=>!ids.has(t.playableId));
  const items=[];
  while(items.length<limit&&(picks.length||rest.length)){
    if(picks.length)items.push(picks.shift());
    items.push(...rest.splice(0,3));
  }
  return items.slice(0,limit);
}

// The same server-backed results appear on Home, Movies, Shows and Search.
export function serviceShelves(api,libraryCard,query='',charts=[],{category='all',searchPage=false,searchAction,recommendations=()=>[],onHome,onListing,titleIndex=false}={}){
  const mobile=searchPage&&!tv&&['phone','tablet'].includes(document.documentElement.dataset.device);
  const prompt=titleIndex?'Search by title or TMDB ID':category==='movie'?'Search movies':category==='series'?'Search shows':'Search across services';
  const input=el('input',{type:'search',id:'provider-search',placeholder:mobile&&!titleIndex?'Search shows, movies…':prompt,value:query,maxlength:100,enterkeyhint:'search',
    autocomplete:'off',autocorrect:'off',autocapitalize:'none',spellcheck:'false'});
  const form=el('form',{cls:'svc-search',onsubmit:e=>{e.preventDefault();if(mobile)input.blur();offset=0;load();}},
    el('label',{for:input.id,cls:'sr'},prompt),
    mobile?el('button',{type:'submit','aria-label':'Submit search'},icon('search')):icon('search'),input);
  const services=box('svc-filters'),types=box('svc-filters svc-types'),rows=box('svc-rows');
  const filters=box('svc-select',services,category==='all'?types:null);
  const status=el(mobile?'div':'p',{role:'status',cls:'svc-status'});
  const note=loadingNote();
  note.hidden=true;
  const source=el('p',{cls:'svc-source'});
  const compact=category!=='all'||searchPage;
  const section=el('section',{id:'services',cls:'service-shelves'+(compact?' search-catalog':''),'aria-labelledby':'svc-heading'},
    el('search',{},box('svc-heading',el('h2',{id:'svc-heading',cls:compact?'sr':''},'Browse services'),form),
      mobile?dictationHelp(input,form):null,filters),status,note,rows,source);
  if(mobile)filters.hidden=true;
  let service='all',kind=category,offset=0,version=0,timer,fetching;
  const limit=24;
  const requests=new Map(),pending=new Set();
  function action(item,mode,dialog){
    const id=item.id;
    const button=btn('Request '+item.title,async()=>{
      if(pending.has(id))return;
      pending.add(id);
      update(id);
      const want=!requests.get(id);
      try{
        const result=await api('request',{id,want});
        if(!section.isConnected)return;
        requests.set(id,result.requested);
        announce(result.requested?'Requested '+item.title+' from your administrator.':'Removed request for '+item.title+'.');
        if(service==='mine'&&!result.requested){
          dialog?.close();dismissPeek();
          await load();
          if(section.isConnected)services.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        }
      }catch(err){
        const feedback=dialog?.querySelector('[role=alert]')||status;
        feedback.textContent=err.message;
      }finally{pending.delete(id);update(id);}
    },mode==='full'?'primary':mode==='preview'?'primary peek-request':'svc-request');
    button.dataset.serviceRequest=id;
    button.paint=()=>{
      const on=!!requests.get(id);
      const remove=mode==='remove'&&on;
      const wording=remove?'Remove request for ':on?'Cancel request for ':'Request ';
      button.setAttribute('aria-label',wording+item.title);
      button.setAttribute('aria-pressed',String(on));
      button.setAttribute('aria-disabled',String(pending.has(id)));
      button.title=wording+item.title;
      button.replaceChildren(icon(remove?'close':on?'check':'plus'),...(mode==='full'||mode==='preview'?[on?'Requested':'Request']:[]));
    };
    button.paint();
    return button;
  }
  function update(id){
    for(const button of document.querySelectorAll('[data-service-request]'))
      if(button.dataset.serviceRequest===id)button.paint?.();
  }
  function details(item){
    dismissPeek();
    const dialog=modal(item.title,'detail svc-detail');
    const heading=dialog.querySelector('h2');
    const request=action(item,'full',dialog);
    if(onListing){
      const info=el('p',{cls:'svc-explain',role:'status'});
      const paint=request.paint;
      request.paint=()=>{
        paint();
        item.requested=!!requests.get(item.id);
        info.textContent=item.requested?'Requested. Check Notifications for updates.':'Request a library copy to watch this title.';
      };
      request.paint();
      return onListing(item,dialog,stage(item,api),request,info);
    }
    heading.before(stage(item,api));
    dialog.append(box('detail-body',el('p',{cls:'meta'},label(item)),box('actions',request),
      titleDescription(item,api),
      el('p',{cls:'svc-explain'},'This title is missing from the library. Request it so your administrator can add a copy.'),
      el('p',{role:'alert',cls:'error'})));
    request.focus({preventScroll:true});
  }
  function makeSearchRow(item,name,fromLibrary,requested){
    const open=fromLibrary||btn('View '+name,()=>details(item),'',servicePicture(item,false,true));
    if(fromLibrary){
      open.setAttribute('aria-label','View '+name);
      open.querySelector('.tile-name')?.remove();
      open.classList.remove('tile');
    }else cardBadges(open,item);
    open.classList.add('mobile-search-open');
    const art=el('span',{cls:'mobile-search-art'},...open.childNodes);
    open.append(art,el('span',{cls:'mobile-search-name'},name));
    // The quick action can start an available movie, but listings must
    // open the existing detail sheet before a viewer can make a request.
    const preview=item.previewId||item.youtube||item.mediaId;
    const quick=fromLibrary&&searchAction?.(item.playableId,name)||
      btn((preview?'Preview ':'More info about ')+name,()=>open.click(),'svc-quick-play',icon(preview?'play':'info'));
    return el('div',{cls:'svc-card mobile-search-row','data-listing':item.id},
      open,quick,requested?action(item,'remove'):null);
  }
  function makeCard(item,requested=false,portrait=false){
    const fromLibrary=item.playableId&&libraryCard(item.playableId,item);
    if(!fromLibrary&&(!item.title||mobile&&!item.providers))return null;
    const name=item.chartLabel||item.title||fromLibrary?.getAttribute('aria-label');
    const wrap=(...children)=>{
      const node=el('div',{cls:'svc-card','data-listing':item.id},...children);
      node.previewId=item.previewId;
      node.serviceArt=item.serviceArt;
      return node;
    };
    requests.set(item.id,!!item.requested||requested);
    if(mobile)return makeSearchRow(item,name,fromLibrary,requested);
    if(fromLibrary){
      fromLibrary.setAttribute('aria-label','View '+name);
      if(item.chartLabel){
        fromLibrary.querySelector('.tile-name').textContent=name;
        cardBadges(fromLibrary,item);
      }
      const play=(!requested&&input.value.trim())?searchAction?.(item.playableId,name):null;
      return wrap(fromLibrary,play||el('span',{cls:requested?'svc-ready requested':'svc-ready','aria-hidden':'true'},icon('play')),
        requested?action(item,'remove'):null);
    }
    const open=()=>details(item);
    const title=el('span',{cls:'tile-name'},el('span',{},name));
    const tile=btn('View '+name,open,'tile svc-tile',servicePicture(item,portrait||!!item.chartLabel,true),title);
    cardBadges(tile,item);
    tile.dataset.titleId=item.id;
    if(tv&&(item.previewId||item.mediaId||item.youtube)){
      tile.onfocus=()=>tile.append(stage(item,api));
      tile.onblur=()=>tile.querySelector('.preview-stage')?.remove();
    }else{
      enablePeek(tile,()=>previewCard(item,stage(item,api),action(item,'preview'),open,api));
    }
    return wrap(tile,action(item,'compact'));
  }
  function paintFilters(){
    for(const [group,current] of [[services,service],[types,kind]])
      for(const button of group.children)button.setAttribute('aria-pressed',String(button.dataset.value===current));
  }
  function addFilter(group,id,text,accessible=text){
    const button=btn(accessible,()=>{
      if(group===services){service=id;popular=false;}else kind=id;
      offset=0;load();
    },'svc-filter',text);
    button.dataset.value=id;
    group.append(button);
  }
  for(const [key,name] of [['all','All services'],...names,['mine','My requests']])addFilter(services,key,name);
  for(const [key,name] of [['all','All titles'],['movie','Movies'],['series','Shows']])
    addFilter(types,key,name,key==='all'?name:name+' from services');
  // A rotation can move the selected filter past the edge. Scroll just the
  // filter strip, leaving the viewer's card and vertical position alone.
  if('ResizeObserver' in window){
    const observer=new ResizeObserver(entries=>{
      if(!section.isConnected){observer.disconnect();return;}
      for(const {target} of entries){
        const selected=target.querySelector('[aria-pressed=true]');
        if(!selected)continue;
        const bar=target.getBoundingClientRect(),rect=selected.getBoundingClientRect();
        if(rect.right>bar.right)target.scrollLeft+=rect.right-bar.right+16;
        else if(rect.left<bar.left)target.scrollLeft-=bar.left-rect.left+16;
      }
    });
    observer.observe(services);
    if(category==='all')observer.observe(types);
  }
  let popular=false;
  function seeAll(id){
    popular=id==='all';
    service=id;offset=0;load();
    const selected=services.querySelector('[aria-pressed=true]');
    selected.focus({preventScroll:true});selected.scrollIntoView({inline:'center',block:'nearest'});
    section.scrollIntoView({block:'start'});
  }
  async function paged(signal){
    if(service!=='mine')return api('providers',{provider:service,kind,q:input.value.trim(),offset,limit,popular:popular||mobile&&!input.value.trim()},false,signal);
    const data=await api('requests',undefined,false,signal);
    const term=input.value.trim().toLowerCase();
    const items=data.results.filter(t=>(kind==='all'||kind===t.kind)&&(!term||t.title.toLowerCase().includes(term)||t.year===term));
    return {total:items.length,results:items.slice(offset,offset+limit)};
  }
  async function groupedPages(signal){
    const page=await api('providers',{provider:'all',kind,shelves:true,limit:14,batch:true},false,signal);
    if(Array.isArray(page.batches)){
      return {batches:page.batches,popular:page.popular,missing:(page.missing||[]).map(id=>names.get(id)||id)};
    }
    // A previous server version returns an ordinary page when it does
    // not recognize the batch option. Preserve its per-platform fallback.
    const entries=await Promise.all([...names.keys()].map(async id=>{
      try{return [id,await api('providers',{provider:id,kind,shelves:true,limit:14},false,signal)];}
      catch(error){return [id,null,error];}
    }));
    const batches=entries.filter(([,page])=>page);
    if(!batches.length)throw entries[0][2];
    return {batches,missing:entries.filter(([,page])=>!page).map(([id])=>names.get(id))};
  }
  function serviceRows(batches){
    const groups=[];
    const type=kind==='movie'?' movies':kind==='series'?' shows':'';
    for(const [id,page] of batches){
      const platform=names.get(id)+(page.chartRegion==='US'?' (US)':'');
      const top=page.top||[],latest=page.latest||[];
      // Keep the provider's rank and date order. Without a feed, use the
      // ordinary provider shelf, which makes no claim about popularity.
      // Home interleaves movies and shows, each with its own ranking.
      if(top.length)groups.push(carousel(id,top,page.total,makeCard,seeAll,{heading:'Top'+type+' on '+platform,top:kind!=='all'}));
      if(latest.length)groups.push(carousel(id,latest,page.total,makeCard,top.length?null:seeAll,{heading:'Latest'+type+' on '+platform}));
      if(!top.length&&!latest.length&&page.results.length)
        groups.push(carousel(id,page.results,page.total,makeCard,seeAll));
    }
    return groups;
  }
  function pages(total){
    const buttons=box('svc-pages');
    for(const [label,dir] of [['Previous',-1],['Next',1]]){
      if(dir<0?offset<=0:offset+limit>=total)continue;
      buttons.append(btn(label,async()=>{
        offset+=limit*dir;
        await load();
        if(!section.isConnected)return;
        rows.querySelector('button')?.focus({preventScroll:true});
        section.scrollIntoView({block:'start'});
      },'secondary'));
    }
    return buttons;
  }
  function pageItems(page){
    const seen=new Set(page.results.map(item=>item.playableId));
    const local=[];
    // Unlisted files have no provider ID. They still use the normal player
    // and must never be sent to the request endpoint as platform titles.
    if(service==='all'&&input.value.trim()){
      for(const id of page.libraryIds||[]){
        if(!seen.has(id))local.push({id,playableId:id});
        seen.add(id);
      }
    }
    return {local,items:offset?page.results:[...local,...page.results]};
  }
  function replaceRows(children,quiet){
    if(!quiet){rows.replaceChildren(...children);return;}
    const strips=new Map([...rows.querySelectorAll('.strip')].map(node=>[node.parentElement.getAttribute('aria-label'),node.scrollLeft]));
    const focus=document.activeElement;
    const restore=rows.contains(focus);
    const card=focus.closest('.svc-card');
    const rail=focus.closest('.shelf')?.getAttribute('aria-label');
    rows.replaceChildren(...children);
    for(const node of rows.querySelectorAll('.strip')){
      const position=strips.get(node.parentElement.getAttribute('aria-label'));
      if(position)node.scrollTo({left:position,behavior:'instant'});
    }
    if(!restore)return;
    const area=[...rows.querySelectorAll('.shelf')].find(row=>row.getAttribute('aria-label')===rail)||rows;
    const next=card&&[...area.querySelectorAll('.svc-card')].find(node=>node.dataset.listing===card.dataset.listing);
    const same=focus.hasAttribute('data-service-request')?next?.querySelector('.svc-request'):
      [...(next||area).querySelectorAll('button')].find(btn=>btn.getAttribute('aria-label')===focus.getAttribute('aria-label'));
    (same||next?.querySelector('.tile')||area.querySelector('.tile')||input).focus({preventScroll:true});
  }
  const grouped=()=>!popular&&service==='all'&&!input.value.trim()&&(!mobile||kind==='all');
  let fingerprint;
  async function load(quiet=false,libraryChanged=false){
    cancelLoad();
    fetching=new AbortController();
    const {signal}=fetching;
    const current=++version;
    const active=()=>section.isConnected&&version===current;
    const showRows=grouped();
    if(!quiet){
      paintFilters();
      if(mobile)filters.hidden=showRows;
      panel.classList.toggle('filtered',!showRows);
      status.textContent='Loading titles…';
      note.hidden=false;
      rows.setAttribute('aria-busy','true');
    }
    try{
      const page=showRows&&!mobile?await groupedPages(signal):await paged(signal);
      if(!active()||quiet&&pending.size)return;
      const signature=JSON.stringify(page);
      if(quiet&&!libraryChanged&&signature===fingerprint)return;
      if(showRows&&mobile){
        const picks=mobilePicks(page.results,recommendations(),limit);
        status.replaceChildren(picks.length?el('h2',{},'Recommended TV Shows & Movies'):'No recommendations yet.');
        replaceRows([box('mobile-search-list',picks.map(item=>makeCard(item)))],quiet);
        source.textContent='';
      }else if(showRows){
        const lists=serviceRows(page.batches);
        if(page.popular?.results.length)lists.unshift(carousel('all',page.popular.results,page.popular.total,
          makeCard,seeAll,{heading:kind==='movie'?'Popular movies':kind==='series'?'Popular shows':'Popular movies & shows'}));
        if(kind==='all'&&onHome)onHome(homePicks(page.batches),{
          card:(item,portrait)=>makeCard({...item,requested:requests.get(item.id)},false,portrait),
          stage:(item,portrait)=>stage(item,api,portrait),
          request:item=>action(item,'full'),details
        });
        replaceRows(lists,quiet);
        status.textContent=page.missing.length?'Couldn’t load '+page.missing.join(', ')+'.':lists.length?'':'No matching titles.';
        source.textContent='';
      }else{
        if(!page.results.length&&offset>0){offset=0;return load();}
        const {local,items}=pageItems(page);
        const total=page.total+local.length;
        const start=offset?offset+local.length:0;
        const count=total===1?'1 title':total?(start+1)+'–'+(start+items.length)+' of '+total.toLocaleString()+' titles':
          service==='mine'?'No matching requests.':'No matching titles.';
        if(page.newAndTrending&&total){
          const label='New & trending'+(page.chartRegion==='US'?' (US)':'');
          status.replaceChildren(el('strong',{},label),el('span',{},count));
        }else status.textContent=count;
        replaceRows([box(mobile?'mobile-search-list':'grid svc-grid',items.map(item=>makeCard(item,service==='mine'))),pages(page.total)],quiet);
        source.textContent=service==='mine'?'Requests stay here until you remove them.':'';
      }
      fingerprint=signature;
    }catch(error){
      if(active()&&!quiet){
        status.textContent=error.message;
        onHome?.(null);
        const local=mobile&&showRows?mobilePicks([],recommendations(),limit):[];
        rows.replaceChildren(btn('Retry loading titles',()=>load(),'secondary svc-retry','Try again'));
        if(local.length)rows.append(box('mobile-search-list',local.map(item=>makeCard(item))));
      }
    }finally{
      if(active()){
        fetching=null;
        pruneArtwork();
        if(!quiet){note.hidden=true;rows.removeAttribute('aria-busy');}
      }
    }
  }
  function cancelLoad(){
    clearTimeout(timer);
    fetching?.abort();
    fetching=null;
  }
  function search(event){
    popular=false;
    version++;offset=0;cancelLoad();
    if(!event.isComposing)timer=setTimeout(()=>{if(section.isConnected)load();},190);
  }
  input.addEventListener('input',search);
  input.addEventListener('compositionend',search);
  paintFilters();
  requestAnimationFrame(()=>{if(section.isConnected&&!version)load();});
  const ranked=box('service-shelves charts');
  const panel=box('service-panel'+(mobile?' mobile-search':''),section,ranked);
  panel.stop=()=>{version++;cancelLoad();};
  let last;
  panel.updateCharts=(entries,refreshListings=false,libraryChanged=false)=>{
    const revision=JSON.stringify(entries);
    if(refreshListings&&section.isConnected&&!rows.hasAttribute('aria-busy')&&!pending.size){
      for(const picture of panel.querySelectorAll('.svc-scene'))picture.refresh?.();
      // Retry the feeds without clearing the viewer's current results. If
      // ranks changed, restore both the row positions and remote focus.
      load(true,libraryChanged);
    }
    if(searchPage||revision===last&&!libraryChanged)return;
    const target=document.activeElement?.closest('.svc-card');
    const restore=target&&ranked.contains(target);
    if(!restore&&ranked.contains(document.activeElement))return;
    last=revision;
    const shelves=[];
    for(const kind of ['series','movie']){
      if(category!=='all'&&category!==kind)continue;
      const items=entries.filter(t=>t.kind===kind);
      if(items.length)shelves.push(carousel(kind,items,items.length,makeCard,null,{week:items[0].week}));
    }
    ranked.replaceChildren(...shelves);
    if(ranked.isConnected)pruneArtwork();
    ranked.hidden=!shelves.length;
    if(restore){
      const next=[...ranked.querySelectorAll('.svc-card')].find(card=>card.dataset.listing===target.dataset.listing);
      (next?.querySelector('.tile')||ranked.querySelector('.tile')||input).focus({preventScroll:true});
    }
  };
  panel.updateCharts(charts);
  return panel;
}
export function focusServices(query=''){
  const input=document.querySelector('#provider-search');
  if(!input)return;
  if(input.value!==query){
    input.value=query;
    input.dispatchEvent(new Event('input'));
  }
  input.focus({preventScroll:true});
  document.getElementById('services').scrollIntoView({block:'start'});
}
