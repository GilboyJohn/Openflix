import {readFileSync,lstatSync} from 'node:fs';
import {writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';

// Public channel syndication and oEmbed only. Never follow publisher URLs,
// evaluate returned markup or store videos. RSS entries without a strong
// scene match cannot become an automatic replacement for a reviewed clip.
const origin='https://www.youtube.com';
const feeds=new Map([
  ['movieclips','UC3gNmTGu-TTbFPpfSs5kNkg'],
  ['netflix','UCWOA1ZGywLbqmigxE4Qlvuw'],
  ['stillwatchingnetflix','UCGie8GMlUo3kBKIopdvumVQ'],
  ['netflixph','UCEnaoRpbxiSbAhBkuvODGpw'],
  ['netflixanime','UCBSs9x2KzSLhyyA9IKyt4YA'],
  ['strangerthings','UChmpTxQ0Gp8KEJKsqzeg9Lg'],
  ['primevideo','UCQJWtTnAHhEG5w4uN0udnUQ'],
  ['primevideouk','UCwSIJCMWZC5GDM59wj7pMsg'],
  ['rottentomatoestv','UCz1GPotHecuLngiLuY739QQ'],
  ['paramountplus','UCrRttZIypNTA1Mrfwo745Sg'],
  ['marvel','UCvC4D8onUfXzvjTOM-dBfEA'],
  ['disneyplus','UCIrgJInjLS2BhlHOMDW7v0g'],
  ['tnt','UC1DZpQ2DDExws9Zvl7UcSkg'],
  ['lionsgatemovies','UCJ6nMHaJPZvsJ-HmUmj1SeA']
]);
const approved=new Set([...feeds.keys(),'rottentomatoescomingsoon','warnerbrosentertainment',
  'tbs','thewalkingdead','007','sonypicturesindia','crunchyroll','peacock',
  'sptv','netflixfrance','thechosenseries','hbo','harrypotter','amazonmgmstudios',
  'housem.d.','abc','hbomax','netflixindiaofficial','searchlightpictures','crunchyrolldubs',
  'ign','disney']);
const hour=3600000,week=168*hour,limit=512*1024;
const idOK=value=>typeof value==='string'&&/^[\w-]{11}$/.test(value);
const titleKey=value=>typeof value==='string'&&/^t[ms][1-9]\d{0,11}$/.test(value);
const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=180&&
  !/[\x00-\x1f\x7f<>\u202a-\u202e\u2066-\u2069]/.test(s);
const reject=/\b(?:trailers?|teasers?|promos?|sneak peek|first look|featurettes?|behind (?:the )?(?:scenes?|story)|making of|bloopers?|breakdown|interviews?|recap|reviews?|reactions?|explained|compilation|deleted scenes?|best scenes|music video|official audio|soundtrack|lyrics?|fan edit|full movie|full episode|all clips|top \d+)\b/i;
const sceneTitle=s=>label(s)&&!reject.test(s);
const fold=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const bad=()=>{throw Error('Scene metadata unavailable.');};
const metadataURL=id=>origin+'/oembed?format=json&url='+encodeURIComponent(origin+'/watch?v='+id);
const feedURL=id=>origin+'/feeds/videos.xml?channel_id='+id;

async function fetchText(url,signal){
  const feed=url.startsWith(origin+'/feeds/'),cap=feed?limit:16384;
  const res=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),
    redirect:'error',credentials:'omit',headers:{accept:feed?'application/atom+xml, application/xml, text/xml':'application/json'}});
  if(!res.ok||Number(res.headers.get('content-length'))>cap||
    !(feed?/^(?:application\/(?:atom\+)?xml|text\/xml)\b/i:/^application\/json\b/i).test(res.headers.get('content-type')||'')){
    await res.body?.cancel();
    if(!feed&&[401,403,404,410].includes(res.status))return null;
    bad();
  }
  const chunks=[];
  let bytes=0;
  for await(const chunk of res.body){
    if((bytes+=chunk.length)>cap)bad();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,bytes).toString('utf8');
}

function validate(row){
  if(!titleKey(row?.jw)||!idOK(row.youtube)||!approved.has(row.handle)||
     !sceneTitle(row.sceneTitle)||!label(row.channel)||typeof row.vertical!=='boolean')bad();
  const {jw,youtube,sceneTitle:name,channel,handle,vertical}=row;
  return {jw,youtube,sceneTitle:name,channel,handle,vertical};
}
function checked(snapshot,now){
  const updated=Date.parse(snapshot?.updated);
  if(snapshot?.version!==1||!(updated>0&&updated<=now+300000)||!Array.isArray(snapshot.clips)||
     !snapshot.clips.length||snapshot.clips.length>200)bad();
  const clips=snapshot.clips.map(validate);
  for(const field of ['jw','youtube'])if(new Set(clips.map(c=>c[field])).size!==clips.length)bad();
  return {version:1,updated:new Date(updated).toISOString(),clips};
}
function load(path){
  const file=lstatSync(path);
  if(!file.isFile()||file.size>limit)bad();
  return JSON.parse(readFileSync(path,'utf8'));
}
function matches(row,name){
  const title=fold(row.title);
  if(title.length<5||!sceneTitle(name)||!/\b(?:scene|clip|movieclips)\b/i.test(name))return false;
  // Exact title segment only. Avoid matching unrelated titles in the same
  // franchise, e.g. "Dune" against "Dune: Part Two".
  return name.split(/\s+[|–—-]\s+/).some(segment=>{
    const year=/\(((?:19|20)\d\d)\)/.exec(segment)?.[1];
    if(year&&year!==row.year)return false;
    return fold(segment.replace(/\s*\((?:19|20)\d\d\)(?: 4K)?$/i,''))===title;
  });
}
const entities=Object.freeze({amp:'&',apos:"'",quot:'"',lt:'<',gt:'>'});
// Read the five predefined XML entities in one pass. A literal entity name
// in the title must stay literal even when its ampersand was escaped.
export function decodeSceneTitle(value){
  return value?.replace(/&(amp|apos|quot|lt|gt);/g,(_,name)=>entities[name]);
}
function candidates(xml,handle,rows){
  if(typeof xml!=='string'||xml.length>limit||!xml.includes('<feed ')||!xml.includes('</feed>'))bad();
  const hits=[];
  for(const entry of xml.split('<entry>').slice(1,21)){
    const channelId=/<yt:channelId>([\w-]{24})<\/yt:channelId>/.exec(entry)?.[1];
    const youtube=/<yt:videoId>([\w-]{11})<\/yt:videoId>/.exec(entry)?.[1];
    const name=decodeSceneTitle(/<title>([^<]{1,300})<\/title>/.exec(entry)?.[1]);
    if(handle===undefined||channelId!==feeds.get(handle)||!idOK(youtube)||!sceneTitle(name))continue;
    // Only automatic additions known to be Shorts qualify. Curated standard
    // excerpts are also accepted in the separately reviewed seed.
    if(!entry.includes('href="'+origin+'/shorts/'+youtube+'"'))continue;
    const found=rows.filter(row=>row.youtube!==youtube&&matches(row,name));
    if(found.length!==1)continue;
    const views=Number(/<media:statistics views="(\d{1,14})"/.exec(entry)?.[1]||0);
    hits.push({jw:found[0].jw,youtube,handle,vertical:true,views});
  }
  return hits;
}
async function verify(record,read,signal){
  const raw=await read(metadataURL(record.youtube),signal);
  if(raw===null)return;
  const info=JSON.parse(raw);
  // The iframe markup is checked for the expected ID and discarded. Never
  // copy HTML, URLs, tracking parameters or unrecognized metadata to clients.
  if(info?.type!=='video'||info.provider_name!=='YouTube'||typeof info.author_url!=='string'||
     info.author_url.toLowerCase()!==origin+'/@'+record.handle||!label(info.author_name)||
     !sceneTitle(info.title)||typeof info.html!=='string')return;
  const src=/\bsrc="([^"]{1,512})"/.exec(info.html)?.[1];
  if(src?.split('?')[0]!==origin+'/embed/'+record.youtube)return;
  return validate({...record,channel:info.author_name,sceneTitle:info.title});
}

export function createScenes(home,trends,{now=Date.now,read=fetchText,pause=read===fetchText?400:0,seed}={}){
  const file=join(home,'scenes.json'),controller=new AbortController(),{signal}=controller;
  let data,pending,timer,running=false;
  try{data=checked(load(file),now());}catch{}
  if(!data)try{data=checked(seed??load(new URL('../library/scenes.json',import.meta.url)),now());}catch{}
  const chart=()=>trends.snapshot().clips.filter(row=>titleKey(row.jw)&&row.id&&row.title);
  function snapshot(){
    const lookup=new Map(data?.clips.map(row=>[row.jw,row]));
    const clips=[];
    for(const {jw,id,rank,youtube:trailer} of chart()){
      const row=lookup.get(jw);
      if(!row||row.youtube===trailer)continue;
      const {youtube,sceneTitle,channel,vertical}=row;
      clips.push({id,rank,youtube,sceneTitle,channel,vertical});
    }
    return {updated:data?.updated??null,clips};
  }
  async function refreshData(){
    const rows=chart();
    if(!rows.length)bad();
    const check=async url=>{
      signal.throwIfAborted();
      if(pause)await wait(pause,undefined,{signal});
      return read(url,signal);
    };
    const discoveries=[];
    let feedsOK=0;
    for(const [handle,channel] of feeds){
      try{
        discoveries.push(...candidates(await check(feedURL(channel)),handle,rows));
        feedsOK++;
      }catch{signal.throwIfAborted();}
    }
    if(!feedsOK)bad();
    discoveries.sort((a,b)=>b.views-a.views);
    const clips=[],used=new Set();
    for(const row of rows){
      const prior=data?.clips.find(c=>c.jw===row.jw);
      const options=discoveries.filter(c=>c.jw===row.jw).slice(0,2);
      if(prior)options.push(prior);
      for(const source of options){
        if(used.has(source.youtube)||source.youtube===row.youtube)continue;
        try{
          const fresh=await verify(source,check,signal);
          if(!fresh||(source===prior?fresh.sceneTitle!==prior.sceneTitle:!matches(row,fresh.sceneTitle)))continue;
          clips.push(fresh);used.add(fresh.youtube);break;
        }catch{
          signal.throwIfAborted();
          if(source===prior){clips.push(prior);used.add(prior.youtube);}
        }
      }
    }
    const next=checked({version:1,updated:new Date(now()).toISOString(),clips},now());
    const temp=file+'.'+randomUUID()+'.tmp';
    try{
      await writeFile(temp,JSON.stringify(next),{signal,flag:'wx',mode:0o600});
      signal.throwIfAborted();
      await rename(temp,file);
    }finally{await rm(temp,{force:true});}
    data=next;
    return snapshot();
  }
  function refresh(){
    pending??=refreshData().finally(()=>{pending=undefined;});
    return pending;
  }
  function start(){
    if(running||signal.aborted)return;
    running=true;
    const due=()=>{
      if(!data||Date.parse(data.updated)+week<=now()||
        Date.parse(trends.snapshot().updated)>Date.parse(data.updated))refresh().catch(()=>{});
    };
    timer=setInterval(due,hour);
    timer.unref();
    due();
  }
  function close(){clearInterval(timer);controller.abort();}
  return {snapshot,start,refresh,close};
}
