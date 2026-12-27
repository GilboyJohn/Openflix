import {el,box,btn,icon,pic,modal,shareTitle} from './ui.js';
import {bellIcon} from './notifications.js';
import {downloadButton,episodeDownload,seasonDownload} from './offline.js';

function duration(minutes){
  if(!minutes)return '';
  return [minutes>=60?Math.floor(minutes/60)+'h':'',minutes%60?minutes%60+'m':''].filter(Boolean).join(' ');
}

function facts(t,item,series){
  const n=new Set(t.episodes?.map(e=>e.season)).size;
  const length=series?(t.limitedSeries?'Limited Series':n?n+(n===1?' Season':' Seasons'):'Series'):duration(t.minutes);
  const quality=item.height>=2160?'4K':item.height>=720?'HD':'';
  const subs=icon('series');
  subs.firstChild.setAttribute('d','M2 3h20v14h-3v4l-5-4H2ZM6 9h5m3 0h4M6 13h2m3 0h7');
  return box('title-facts',t.year?el('span',{},t.year):null,t.maturity?el('span',{cls:'title-age'},t.maturity):null,
    length?el('span',{},length):null,quality?el('span',{cls:'title-hd'},quality):null,
    item.dolbyVision?el('strong',{},'Dolby Vision'):null,item.spatialAudio?el('strong',{},'Spatial Audio'):null,
    item.audioDescription?el('abbr',{title:'Audio description'},'AD'):null,
    item.captions||item.subtitles?.length?el('span',{role:'img','aria-label':'Subtitles available'},subs):null);
}

function credits(t){
  const section=box('title-credits');
  const people=(label,all)=>{
    if(!all?.length)return;
    const line=el('p',{},label,all.slice(0,3).join(', '));
    if(all.length>3){
      const expand=btn('Show all '+label.trim().toLowerCase().replace(/:$/,''),()=>{
        line.replaceChildren(label,all.join(', '));
      },'more-names','more');
      line.append('… ',expand);
    }
    section.append(line);
  };
  people('Starring: ',t.cast);
  people('Creators: ',t.creators);
  people(t.directors?.length===1?'Director: ':'Directors: ',t.directors);
  return section.childElementCount?section:null;
}

function actions(t,{save,rate,rating,reminder,reminded}){
  const strip=box('title-tools');
  const status=el('p',{cls:'title-feedback',role:'status'});
  if(reminder){
    const toggle=btn('Set Reminders',async()=>{
      toggle.disabled=true;
      try{
        reminded=await reminder(!reminded);
        paint();
        status.textContent=reminded?'We’ll notify you when new episodes arrive.':'Episode reminders off.';
      }catch(e){status.textContent=e.message;}
      finally{toggle.disabled=false;}
    },'title-reminder');
    function paint(){
      toggle.setAttribute('aria-pressed',String(reminded));
      toggle.replaceChildren(reminded?icon('check'):bellIcon(),reminded?'Reminders On':'Set Reminders');
    }
    paint();strip.append(toggle);
  }
  if(save)strip.append(save);
  if(rate&&save){
    const button=btn('Rate',()=>{
      const d=modal('Rate '+t.title,'title-rate');
      const warning=el('p',{role:'alert',cls:'error'});
      const choices=box('title-ratings');
      for(const [value,label] of [['dislike','Not for me'],['like','I like this'],['love','Love this']]){
        const option=btn(label,async()=>{
          if(choices.hasAttribute('aria-busy'))return;
          choices.setAttribute('aria-busy','true');
          try{
            await rate(rating()===value?'none':value);
            d.close();
          }catch(e){warning.textContent=e.message;}
          finally{choices.removeAttribute('aria-busy');}
        },'rating-'+value,box('rating-icon',icon('like'),value==='love'?icon('like'):null),label);
        option.setAttribute('aria-pressed',String(rating()===value));
        choices.append(option);
      }
      d.append(choices,warning);
      (choices.querySelector('[aria-pressed=true]')||choices.firstChild).focus();
    },'title-rate-button',icon('like'),'Rate');
    button.setAttribute('aria-haspopup','dialog');
    button.dataset.rateTitle=save.dataset.saveTitle;
    button.setAttribute('aria-pressed',String(rating()!=='none'));
    strip.append(button);
  }
  strip.append(btn('Share',()=>shareTitle(t),'title-share',icon('networkShare'),'Share'));
  return [strip,status];
}

function sections(id,entries){
  const bar=el('div',{cls:'title-tabs',role:'tablist','aria-label':'Explore title'});
  const panes=entries.map(([name,draw],i)=>{
    const tab=btn(name,()=>activate(i),'title-tab');
    tab.id=id+'-tab-'+i;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',id+'-panel-'+i);
    bar.append(tab);
    const pane=el('section',{id:id+'-panel-'+i,role:'tabpanel','aria-labelledby':tab.id,hidden:true});
    return {tab,pane,draw};
  });
  function activate(index){
    for(const [i,{tab,pane,draw}] of panes.entries()){
      const current=i===index;
      tab.setAttribute('aria-selected',String(current));
      tab.tabIndex=current?0:-1;
      pane.hidden=!current;
      if(current&&!pane.childElementCount){
        pane.append(draw());
        if(!pane.querySelector('button,select'))pane.tabIndex=0;
      }
    }
    const active=panes[index].tab;
    if(active.offsetLeft<bar.scrollLeft)bar.scrollLeft=active.offsetLeft;
    else if(active.offsetLeft+active.offsetWidth>bar.scrollLeft+bar.clientWidth)
      bar.scrollLeft=active.offsetLeft+active.offsetWidth-bar.clientWidth;
  }
  bar.onkeydown=e=>{
    const i=panes.findIndex(p=>p.tab===e.target),n=panes.length;
    const next={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1}[e.key];
    if(!Number.isInteger(next))return;
    e.preventDefault();
    e.stopPropagation();
    activate(next);
    panes[next].tab.focus({preventScroll:true});
  };
  activate(0);
  return [bar,...panes.map(p=>p.pane)];
}

function episodeList(t,{current,play,api,poster,progress}){
  const seasons=new Map();
  for(const e of t.episodes){
    if(!seasons.has(e.season))seasons.set(e.season,[]);
    seasons.get(e.season).push(e);
  }
  const holder=box('title-episodes'),header=box('title-season'),list=box('episode-list');
  const select=el('select',{'aria-label':'Choose season'},[...seasons.keys()].map(n=>
    el('option',{value:n,selected:n===current().season},'Season '+n)));
  const title=seasons.size>1?select:el('strong',{},t.limitedSeries?'Limited Series':'Season '+current().season);
  const info=btn('About this series',()=>{
    const about=modal(t.title);
    about.append(el('p',{},[t.genre,t.episodes.length+(t.episodes.length===1?' episode':' episodes')].filter(Boolean).join(' · ')),
      el('p',{},t.description||''),...([credits(t)].filter(Boolean)));
  },'title-about',icon('info'));
  header.append(title,info);
  function change(){
    const episodes=seasons.get(Number(select.value))||seasons.get(select.value)||seasons.values().next().value;
    header.querySelector('.season-download')?.remove();
    if(episodes.length>1)header.append(seasonDownload(t,episodes,api));
    list.replaceChildren();
    let next=0;
    const more=btn('Show more episodes',append,'text-link');
    function append(){
      more.remove();
      const end=Math.min(next+24,episodes.length);
      for(;next<end;next++){
        const e=episodes[next];
        const image=e.art?pic(e,true,true):poster(t,false,true);
        const art=box('episode-image',image,box('episode-go',icon('play')),progress(e));
        const caption=e.episode+'. '+e.title;
        const open=btn('Play '+e.title,()=>play(e),'episode',art,
          box('episode-label',el('strong',{},caption),el('small',{},duration(e.minutes))));
        open.dataset.episode=e.id;
        list.append(box('title-episode',box('episode-line',open,episodeDownload(t,e,api,true)),
          e.description?el('p',{},e.description):null));
      }
      if(next<episodes.length)list.append(more);
    }
    append();
  }
  select.onchange=change;
  change();
  holder.append(header,list);
  return holder;
}

function recommendations(t,{titles,art,open},collection){
  const genres=String(t.genre||'').split(/[,|·]/).map(g=>g.trim().toLowerCase()).filter(Boolean);
  // Bound both ranking and memory, even on a drive with thousands of episodes.
  const limit=12,group=[],ranked=[[],[],[],[]];
  for(const item of titles){
    if(item.id===t.id||item.title===t.title)continue;
    if(collection&&(item.episodes||item.kind==='series'))continue;
    if(collection&&t.collection&&item.collection===t.collection){
      group.push(item);
      if(group.length===limit)break;
      continue;
    }
    const sameGenre=genres.some(g=>item.genre?.toLowerCase().includes(g));
    const tier=ranked[(sameGenre?0:2)+(item.kind===t.kind?0:1)];
    if(tier.length<limit)tier.push(item);
    if(ranked[0].length===limit&&(!collection||!t.collection))break;
  }
  const candidates=group.length?group:ranked.flat().slice(0,limit);
  const part=box('title-collection');
  if(!candidates.length){
    part.append(el('p',{},collection?'No other movies in this collection yet.':'No similar titles available yet.'));
    return part;
  }
  if(collection)part.append(el('h3',{},group.length?t.collection:'More movies'));
  part.append(box('title-related',candidates.map(item=>
    btn('View '+item.title,()=>open(item),'related-cover',art(item),el('span',{cls:'related-name'},item.title)))));
  return part;
}

// The page stays in the native top layer, so player, download and PIN dialogs
// all return to the same title, tab, season and scroll position.
export function mobileTitle(d,t,options){
  const {stage,api,main,current,play,provider,description,supplement,related,dock,trailer}=options;
  const series=!!t.episodes||t.kind==='series';
  const heading=d.querySelector('h2'),back=d.querySelector('.dismiss');
  d.classList.add('mobile-detail',series?'series-page':'movie-page');
  back.classList.add('detail-back');
  back.title='Back';
  back.setAttribute('aria-label','Back');
  back.replaceChildren(icon('back'));
  const header=box('title-backbar',back);
  const body=box('detail-body',
    provider?el('div',{cls:'title-platform'},provider):null,
    heading,facts(t,current(),series));
  if(t.rank>0&&t.rank<=10){
    body.append(box('title-rank',el('b',{'aria-hidden':'true'},'TOP',el('br'),'10'),
      '#'+t.rank+' in '+(series?'Shows':'Movies')+(t.week?' this week':'')));
  }else if(series&&t.newEpisode&&play){
    body.append(box('title-promo','New episode'));
  }
  const primary=box('title-buttons',main);
  function refresh(){
    if(!play)return;
    const unit=current();
    primary.querySelector('.download-button')?.remove();
    main.after(series?episodeDownload(t,unit,api):downloadButton(t,unit,api));
    const episodes=new Map(t.episodes?.map(e=>[e.id,e]));
    for(const button of d.querySelectorAll('.episode[data-episode]')){
      const item=episodes.get(button.dataset.episode);
      const frame=button.querySelector('.episode-image');
      frame.querySelector('progress')?.remove();
      const watched=options.progress(item);
      if(watched)frame.append(watched);
    }
  }
  d.refreshMobile=refresh;
  refresh();
  body.append(primary,...supplement.filter(Boolean),description);
  const people=credits(t);
  if(people)body.append(people);
  body.append(...actions(t,options));
  const entries=[];
  if(series){
    if(t.episodes?.length)entries.push(['Episodes',()=>episodeList(t,options)]);
    entries.push(['Trailers & More',()=>trailer()]);
  }else entries.push(['Collection',()=>recommendations(t,related,true)]);
  entries.push(['More Like This',()=>recommendations(t,related,false)]);
  d.append(header,stage,body,...sections(heading.id,entries));
  if(!series&&dock)d.append(box('mobile-shell title-dock',dock));
  back.focus({preventScroll:true});
  d.scrollTop=0;
}
