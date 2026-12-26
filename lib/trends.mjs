import {readFileSync,lstatSync} from 'node:fs';
import {writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {synopsisText} from './synopsis.mjs';

// Keep the combined chart Philippine. Paramount+ has dedicated US shelves
// only. Neither visitor input nor provider data can select an arbitrary URL.
const origin='https://www.justwatch.com';
const services=[
  ['netflix','netflix','nfx','PH'],['disney','disney-plus','dnp','PH'],
  ['hbo','hbo-max','mxx','PH'],['amazon','amazon-prime-video','prv','PH'],
  ['apple','apple-tv-plus','atp','PH'],['paramount','paramount-plus-premium','ppp','US']
];
const domestic=services.filter(s=>s[3]==='PH');
const packages=domestic.map(s=>s[2]).sort().join(',');
const base=region=>origin+'/'+region.toLowerCase()+'/';
const kinds=['movie','series'];
const feeds=kinds.flatMap(kind=>{
  const path=kind==='movie'?'movies':'tv-shows';
  return [{kind,sort:'top',region:'PH',source:base('PH')+path+'?providers='+packages},
    ...services.flatMap(([provider,slug,,region])=>['top','latest'].map(sort=>({
      provider,kind,sort,region,source:base(region)+'provider/'+slug+'/'+(sort==='top'?path:
        'new?content_type='+(kind==='movie'?'movie':'show'))
    })))];
});
const hour=3600000,week=168*hour,maxBytes=3*1024**2;
const key=/^(?:tt\d{7,12}|Q[1-9]\d{0,11}|jw-[ms]-[1-9]\d{0,11})$/;
const jpg=/^\/(poster|backdrop)\/[1-9]\d{0,11}\/(s332|s640)\/[a-zA-Z0-9_-]{1,200}\.jpg$/;
const safePath=(path,style)=>typeof path==='string'&&jpg.exec(path)?.[1]===style;
export function artURL(row,poster=false){
  const path=poster?row?.posterPath:row?.widePath;
  if(safePath(path,poster?'poster':'backdrop'))return 'https://images.justwatch.com'+path;
}
const clean=value=>typeof value==='string'?value.normalize('NFC').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,300):'';
const validDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const invalid=()=>{throw Error('Incomplete weekly catalog.');};
const validPath=({path,kind,region})=>typeof path==='string'&&
  path.startsWith('/'+region.toLowerCase()+'/'+(kind==='movie'?'movie':'tv-show')+'/')&&
  /^\/(?:ph|us)\/(?:movie|tv-show)\/[a-zA-Z0-9_-]{1,220}$/.test(path);
const contentKey=country=>'content('+JSON.stringify({country,language:'en'})+')';

// Resolve only the specific indexes needed from public server-rendered JSON.
// No scripts, evaluation, remote links, HTML or arbitrary fields are retained.
function page(html){
  const match=/<script [^>]{0,512}\bid="__NUXT_DATA__"[^>]{0,128}>([\s\S]*?)<\/script>/.exec(html);
  if(!match)invalid();
  const data=JSON.parse(match[1]);
  if(!Array.isArray(data)||data.length>80000)invalid();
  const refs=data.find(x=>Number.isInteger(x?.ROOT_QUERY));
  if(!refs)invalid();
  const at=i=>Number.isInteger(i)&&i>=0?data[i]:undefined;
  const ref=i=>at(refs[at(at(i)?.__ref)]);
  return {at,ref,refs,query:at(refs.ROOT_QUERY)};
}
function artwork(content,at){
  const art={};
  const poster=at(content.posterUrl),wide=at(at(at(content.backdrops)?.[0])?.backdropUrl);
  for(const [raw,style,size,field] of [[poster,'poster','s332','posterPath'],[wide,'backdrop','s640','widePath']]){
    if(typeof raw!=='string')continue;
    const path=raw.replace('{profile}',size).replace('{format}','jpg');
    if(safePath(path,style))art[field]=path;
  }
  return art;
}
function listings(html,{provider,kind,sort,region},offset=0){
  const {at,ref,query}=page(html),latest=sort==='latest';
  const rows=[],codes=provider?services.find(([id])=>provider===id)[2]:packages;
  for(const [key,index] of Object.entries(query)){
    if(!key.startsWith(latest?'newTitles(':'popularTitles('))continue;
    const p=JSON.parse(key.slice(key.indexOf('(')+1,-1));
    if(p.country!==region||p.filter?.packages?.slice().sort().join(',')!==codes||
       p.filter.objectTypes?.join(',')!==(kind==='movie'?'MOVIE':latest?'SHOW_SEASON':'SHOW')||
       (latest?!validDate(p.date):p.sortBy!=='POPULAR'||(p.offset??0)!==offset))continue;
    const edges=at(at(index)?.edges);
    if(!Array.isArray(edges)||edges.length>100)invalid();
    for(const edge of edges){
      const node=ref(at(edge)?.node);
      const title=node?.show?ref(node.show):node;
      const content=at(title?.[contentKey(region)]),jw=at(title?.id);
      if(!content||!/^t[ms][1-9]\d{0,11}$/.test(jw)||jw[1]!==kind[0]||!clean(at(content.title)))invalid();
      const row={jw,title:clean(at(content.title)),kind,region,year:String(at(content.originalReleaseYear)??''),
        ...artwork(content,at),path:at(content.fullPath)};
      const description=synopsisText(at(content.shortDescription));
      if(description)row.description=description;
      if(latest)row.added=p.date;
      if(provider)row.providers=[provider];
      else{
        const offerKey=Object.keys(title).find(s=>s.startsWith('watchNowOffer('));
        const offer=ref(title[offerKey]),code=at(ref(offer?.package)?.shortName);
        row.providers=domestic.filter(s=>s[2]===code).map(s=>s[0]);
        if(!row.providers.length)invalid();
      }
      rows.push(row);
      if(rows.length>200)invalid();
    }
  }
  if(latest)rows.sort((a,b)=>b.added.localeCompare(a.added));
  const seen=new Set(),unique=rows.filter(row=>!seen.has(row.jw)&&seen.add(row.jw));
  if(!provider&&unique.length!==100||provider&&!offset&&unique.length<(latest?1:10))invalid();
  return unique;
}
function detail(html,row){
  const {at,refs}=page(html);
  const node=at(refs[(row.kind==='movie'?'Movie:':'Show:')+row.jw]);
  const c=at(node?.[contentKey(row.region)]);
  if(!c||at(c.fullPath)!==row.path||at(node.id)!==row.jw)invalid();
  const result=artwork(c,at),external=at(c.externalIds);
  const description=synopsisText(at(c.shortDescription));
  if(description)result.description=description;
  const imdb=at(external?.imdbId),q=at(external?.wikidataId);
  if(typeof imdb==='string'&&/^tt\d{7,12}$/.test(imdb))result.imdb=imdb;
  if(typeof q==='string'&&/^Q[1-9]\d{0,11}$/.test(q))result.q=q;
  const year=at(c.originalReleaseYear);
  if(Number.isInteger(year)&&year>=1800&&year<=2099)result.year=String(year);
  const videos=[];
  for(const [key,i] of Object.entries(c)){
    if(!key.startsWith('clips(')||key.includes('providers')||!Array.isArray(at(i)))continue;
    for(const item of at(i).slice(0,4)){
      const clip=at(item),id=at(clip?.externalId),name=clean(at(clip?.name));
      if(at(clip?.provider)==='YOUTUBE'&&typeof id==='string'&&/^[\w-]{11}$/.test(id)&&
        !/music video|soundtrack|song|lyrics|official audio/i.test(name))videos.push({id,name});
    }
  }
  const best=videos.find(v=>/\b(?:official )?(?:trailer|teaser)\b/i.test(v.name))||videos[0];
  if(best)result.youtube=best.id;
  return result;
}

async function readFeed(url,signal){
  const response=await fetch(url,{credentials:'omit',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
    headers:{'User-Agent':'Openflix/1.0 (private catalog metadata)','Accept':'text/html'}});
  if(!response.ok||!response.headers.get('content-type')?.startsWith('text/html')||
      Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    throw Object.assign(Error('Catalog source unavailable.'),{status:response.status});
  }
  let size=0;
  const chunks=[];
  for await(const chunk of response.body){
    if((size+=chunk.length)>maxBytes)invalid();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size).toString('utf8');
}

// Expand search beyond the visible shelves without a detail request per title.
// Some territories return page one again. Only accept a matching result offset.
async function moreListings(pages,read,signal,pause){
  const extra=[];
  for(const [feed,first] of pages){
    extra.push(...first.slice(20));
    let rows=first;
    for(let page=2;rows.length===40&&page<=30;page++){
      signal.throwIfAborted();
      if(pause)await wait(pause,undefined,{signal});
      try{
        rows=listings(await read(feed.source+'?page='+page,signal),feed,(page-1)*40);
        extra.push(...rows);
      }catch(error){
        signal.throwIfAborted();
        if([403,429].includes(error.status))return extra;
        break;
      }
    }
  }
  return extra;
}

async function collect(providers,read,signal,pause,now,teaser,previous){
  const items=new Map(),lists=[],pages=[];
  for(const feed of feeds){
    signal.throwIfAborted();
    const html=await read(feed.source,signal);
    let rows;
    try{rows=listings(html,feed);}
    catch(cause){throw Error('Incomplete chart for '+(feed.provider||'PH')+' '+feed.kind+' '+feed.sort,{cause});}
    if(['apple','paramount'].includes(feed.provider)&&feed.sort==='top')pages.push([feed,rows]);
    if(feed.provider)rows=rows.slice(0,20);
    lists.push({...feed,items:rows});
    for(const row of rows){
      const old=items.get(row.jw);
      items.set(row.jw,{...row,...old,year:old?.year||row.year,
        providers:[...new Set([...(old?.providers||[]),...row.providers])]});
    }
    if(pause)await wait(pause,undefined,{signal});
  }
  const [movies,series]=lists.filter(s=>!s.provider);
  const ranked=movies.items.flatMap((movie,i)=>[movie,series.items[i]]);
  // Fetch detail once per title. The weekly popularity lists come first,
  // followed by shelf-only entries (the addition dates are not release years).
  // Retain today's metadata if the process has to repeat a successful import.
  const recent=now()-Date.parse(previous.updated)<24*hour?
    new Map([...previous.clips,...previous.shelves.flatMap(s=>s.items)].map(r=>[r.jw,r])):new Map();
  let consecutiveErrors=0;
  for(const jw of new Set([...ranked.map(r=>r.jw),...items.keys()])){
    const row=items.get(jw);
    if(!validPath(row))continue;
    signal.throwIfAborted();
    const prior=recent.get(jw);
    if(prior?.widePath&&prior.year&&prior.title===row.title&&(!row.year||row.year===prior.year)){
      for(const field of ['year','widePath','imdb','youtube','description'])if(prior[field])row[field]=prior[field];
      if(prior.id.startsWith('Q'))row.q=prior.id;
      continue;
    }
    try{
      Object.assign(row,detail(await read(origin+row.path,signal),row));
      consecutiveErrors=0;
    }catch(error){
      signal.throwIfAborted();
      if([403,429].includes(error.status)||++consecutiveErrors>=6)break;
    }
    if(pause)await wait(pause,undefined,{signal});
  }
  const browse=[];
  for(const row of await moreListings(pages,read,signal,pause)){
    if(!validPath(row)||row.year&&!/^(?:18|19|20)\d{2}$/.test(row.year))continue;
    const prior=items.get(row.jw);
    if(prior){
      prior.providers=[...new Set([...prior.providers,...row.providers])];
      continue;
    }
    items.set(row.jw,row);
    browse.push(row);
  }
  const used=new Set();
  for(const row of items.values()){
    const exact=[row.imdb,row.q].filter(Boolean).map(id=>providers?.get?.(id)).find(r=>r?.kind===row.kind);
    const known=exact||(row.year&&providers?.identify?.(row));
    const candidate=known?.id||row.imdb||row.q;
    row.id=candidate&&key.test(candidate)&&!used.has(candidate)?candidate:'jw-'+row.jw[1]+'-'+row.jw.slice(2);
    used.add(row.id);
    delete row.path;delete row.region;delete row.q;delete row.added;
  }
  // Some public pages only identify the movie. Reuse the server's bounded
  // trailer resolver. It returns a video identifier, never video bytes.
  if(teaser){
    let attempts=0;
    for(const {jw} of ranked){
      signal.throwIfAborted();
      const row=items.get(jw);
      if(row.youtube||!row.imdb)continue;
      if(++attempts>32)break;
      try{
        const id=await teaser({...row});
        if(typeof id==='string'&&/^[\w-]{11}$/.test(id))row.youtube=id;
      }catch{signal.throwIfAborted();}
      if(pause)await wait(pause,undefined,{signal});
    }
  }
  const map=({jw,added},rank)=>({...items.get(jw),rank:rank+1,...(added?{added}:{})});
  return {version:2,region:'PH',updated:new Date(now()).toISOString(),browse,
    shelves:lists.filter(x=>x.provider).map(s=>({...s,items:s.items.map(map)})),
    clips:ranked.map((row,i)=>map(row,Math.floor(i/2)))};
}

// Re-validate the persisted snapshot, including when moving a prepared feed
// from staging to the server. Never restore an arbitrary URL or source field.
function checked(data,now){
  // Read a complete four-platform snapshot while the upgraded server refreshes.
  // A broken or partial six-platform response must never pass as an old one.
  const legacy=data?.version===1;
  const shelves=feeds.filter(s=>s.provider&&(!legacy||!['apple','paramount'].includes(s.provider)));
  if(![1,2].includes(data?.version)||data.region!=='PH'||typeof data.updated!=='string'||
    !Number.isFinite(Date.parse(data.updated))||Date.parse(data.updated)>now+300000||
    !Array.isArray(data.shelves)||data.shelves.length!==shelves.length||
    !Array.isArray(data.clips)||data.clips.length!==200)invalid();
  const keys=new Map();
  function entry(row,kind,rank,provider,latest){
    if(!row||row.kind!==kind||row.rank!==rank||!clean(row.title)||typeof row.id!=='string'||!key.test(row.id)||
      typeof row.jw!=='string'||!/^t[ms][1-9]\d{0,11}$/.test(row.jw)||row.jw[1]!==kind[0]||
      typeof row.year!=='string'||row.year&&!/^(?:18|19|20)\d{2}$/.test(row.year)||
      !Array.isArray(row.providers)||!row.providers.length||row.providers.length>services.length||
      new Set(row.providers).size!==row.providers.length||
      !row.providers.every(p=>services.some(([id])=>id===p))||provider&&!row.providers.includes(provider)||
      latest&&!validDate(row.added)||keys.has(row.id)&&keys.get(row.id)!==row.jw)invalid();
    keys.set(row.id,row.jw);
    const description=synopsisText(row.description);
    return {id:row.id,jw:row.jw,kind,title:clean(row.title),year:row.year,providers:row.providers,rank,
      ...(description?{description}:{}),
      ...(latest?{added:row.added}:{}),
      ...(safePath(row.posterPath,'poster')?{posterPath:row.posterPath}:{}),
      ...(safePath(row.widePath,'backdrop')?{widePath:row.widePath}:{}),
      ...(typeof row.imdb==='string'&&/^tt\d{7,12}$/.test(row.imdb)?{imdb:row.imdb}:{}),
      ...(typeof row.youtube==='string'&&/^[\w-]{11}$/.test(row.youtube)?{youtube:row.youtube}:{})};
  }
  const clips=data.clips.map((r,i)=>entry(r,kinds[i%2],Math.floor(i/2)+1));
  if(new Set(clips.map(r=>r.jw)).size!==200)invalid();
  const extra=legacy?[]:data.browse??[];
  if(!Array.isArray(extra)||extra.length>4800)invalid();
  const browse=extra.map(row=>{
    if(!kinds.includes(row?.kind)||!row.providers?.some?.(p=>p==='apple'||p==='paramount'))invalid();
    return entry(row,row.kind,undefined);
  });
  if(new Set(browse.map(r=>r.jw)).size!==browse.length)invalid();
  return {version:data.version,region:'PH',updated:new Date(data.updated).toISOString(),clips,browse,
    shelves:shelves.map((s,i)=>{
      const row=data.shelves[i];
      if(s.provider!==row.provider||s.kind!==row.kind||s.sort!==row.sort||(!legacy&&row.region!==s.region)||
        !Array.isArray(row.items)||row.items.length<(s.sort==='top'?10:1)||row.items.length>20)invalid();
      const items=row.items.map((r,j)=>entry(r,s.kind,j+1,s.provider,s.sort==='latest'));
      if(new Set(items.map(r=>r.jw)).size!==items.length)invalid();
      return {...s,items};
    })};
}

export function createTrends(home,providers,{read=readFeed,now=Date.now,onUpdate,teaser,pause=read===readFeed?300:0}={}){
  const file=join(home,'trends.json'),controller=new AbortController();
  const {signal}=controller;
  let data={region:'PH',updated:null,shelves:[],clips:[]},byId=new Map(),pending,running=false,timer;
  function publish(next){
    byId=new Map([...next.browse,...next.shelves.flatMap(s=>s.items),...next.clips].map(item=>[item.id,item]));
    data=next;
  }
  try{
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>maxBytes)invalid();
    publish(checked(JSON.parse(readFileSync(file,'utf8')),now()));
  }catch(error){
    if(error.code!=='ENOENT')console.warn('Ignoring invalid weekly catalog snapshot.');
  }
  async function replace(){
    const next=checked(await collect(providers,read,signal,pause,now,teaser,data),now());
    // A temporary detail-page outage must not wipe a working clip feed.
    // Keep the old week and retry in an hour if most trailers disappeared.
    if(data.clips.filter(r=>r.youtube).length>=150&&next.clips.filter(r=>r.youtube).length<150)invalid();
    const temp=file+'.'+randomUUID()+'.tmp';
    try{
      const bytes=JSON.stringify(next);
      if(Buffer.byteLength(bytes)>maxBytes)invalid();
      await writeFile(temp,bytes,{mode:0o600,flag:'wx',signal});
      signal.throwIfAborted();
      await rename(temp,file);
    }finally{await rm(temp,{force:true});}
    publish(next);
    await onUpdate?.(data);
    return data;
  }
  function schedule(delay){
    if(!running||signal.aborted)return;
    clearTimeout(timer);
    timer=setTimeout(()=>refresh().catch(()=>{}),Math.max(0,delay));
    timer.unref();
  }
  function refresh(){
    if(!pending)pending=replace().then(result=>{schedule(week);return result;},err=>{
      if(!signal.aborted)console.warn('Weekly catalog refresh failed. Retaining the previous snapshot.');
      schedule(hour);throw err;
    }).finally(()=>{pending=undefined;});
    return pending;
  }
  function start(){
    if(running||signal.aborted)return;
    running=true;
    schedule(data.version===2?Date.parse(data.updated)+week-now():0);
  }
  function close(){running=false;clearTimeout(timer);controller.abort();}
  return {start,refresh,close,get:id=>byId.get(id),snapshot:()=>data};
}
