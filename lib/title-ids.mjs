import {randomUUID} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';
import {mkdir,rename,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const wikidata=/^Q[1-9]\d{0,11}$/;
const imdb=/^tt\d{7,12}$/;
const maxRows=150000, maxCacheBytes=6*1024**2;
const hour=3600000, week=7*24*hour;

// Same public provider scopes as tools/providers.mjs. This is one fixed
// request per refresh, independent of users, queries, titles and file paths.
const properties=['P7595','P7596','P13902','P8298','P8055','P14440','P14462','P1874','P13147'];
const networks=['Q54958752','Q23633','Q65359104','Q4740856','Q907311','Q116452644','Q62446736','Q27903045'];
const terms=properties.map(id=>'?item wdt:'+id+' ?ref');
for(const id of networks)for(const prop of ['P449','P750'])terms.push('?item wdt:'+prop+' wd:'+id);
function idFeed(extra=false){
  const query='SELECT DISTINCT ?item ?imdb '+(extra?'?m ?s ':'')+'WHERE { { SELECT DISTINCT ?item WHERE { { '+
    terms.join(' } UNION { ')+' } } } ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb,"tt")) '+
    (extra?'OPTIONAL { ?item wdt:P4947 ?m. } OPTIONAL { ?item wdt:P4983 ?s. } ':'')+'} LIMIT '+maxRows;
  return 'https://query-next.wikidata.org/sparql?'+new URLSearchParams({format:'json',query});
}
const endpoint=idFeed();
export const readCatalogIds=signal=>readIds(idFeed(true),signal);

async function readIds(url,signal){
  const response=await fetch(url,{
    signal:AbortSignal.any([signal,AbortSignal.timeout(90000)]),redirect:'error',
    headers:{Accept:'application/sparql-results+json',
      'User-Agent':'Openflix/0.1 (+https://github.com/GilboyJohn/Openflix)'}
  });
  if(!response.ok){
    await response.body?.cancel();
    throw Error('Title ID feed returned HTTP '+response.status);
  }
  const chunks=[];
  let bytes=0;
  for await(const chunk of response.body){
    if((bytes+=chunk.length)>32*1024**2)throw Error('Title ID feed too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parse(text){
  const rows=JSON.parse(text)?.results?.bindings;
  if(!Array.isArray(rows)||!rows.length||rows.length>=maxRows)throw Error('Incomplete title ID feed');
  const ids=new Map();
  for(const row of rows){
    const uri=row?.item?.value, id=row?.imdb?.value;
    if(typeof uri!=='string'||typeof id!=='string'||!imdb.test(id))continue;
    const q=/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d{0,11})$/.exec(uri)?.[1];
    if(!q)continue;
    // Keep ambiguous records unresolved, regardless of feed order.
    ids.set(q,ids.has(q)&&ids.get(q)!==id?null:id);
  }
  for(const [q,id] of ids)if(!id)ids.delete(q);
  return ids;
}

function cached(file,now){
  try{
    const info=lstatSync(file);
    if(!info.isFile()||info.nlink!==1||info.size>maxCacheBytes)return;
    const data=JSON.parse(readFileSync(file,'utf8'));
    if(data?.version!==1||!Number.isSafeInteger(data.updated)||data.updated<0||data.updated>now||
       !Array.isArray(data.items)||!data.items.length||data.items.length>=maxRows)return;
    const ids=new Map();
    for(const pair of data.items){
      if(!Array.isArray(pair)||pair.length!==2)return;
      const [q,id]=pair;
      if(typeof q!=='string'||!wikidata.test(q)||typeof id!=='string'||!imdb.test(id)||ids.has(q))return;
      ids.set(q,id);
    }
    return {ids,updated:data.updated};
  }catch{/* Missing or unreadable metadata can be fetched again. */}
}

export function titleIds(home,{read=readIds,now=Date.now,auto=true}={}){
  const file=join(home,'title-ids.json'),controller=new AbortController();
  const {signal}=controller;
  let {ids,updated}=cached(file,now())??{ids:new Map()};
  let running,timer;
  function schedule(delay){
    clearTimeout(timer);
    if(!auto||signal.aborted)return;
    timer=setTimeout(()=>refresh().catch(()=>{
      if(!signal.aborted)console.warn('Could not refresh title IDs. Retrying later.');
    }),delay);
    timer.unref();
  }
  async function update(){
    const next=parse(await read(endpoint,signal));
    signal.throwIfAborted();
    // A truncated feed must not wipe working mappings.
    if(!next.size||next.size<ids.size*.8)throw Error('Incomplete title ID mappings');
    const payload=JSON.stringify({version:1,updated:now(),items:[...next]});
    if(Buffer.byteLength(payload)>maxCacheBytes)throw Error('Title ID cache too large');
    await mkdir(home,{recursive:true,mode:0o700});
    const temp=join(home,'title-ids-'+randomUUID()+'.tmp');
    try{
      await writeFile(temp,payload,{flag:'wx',mode:0o600,signal});
      signal.throwIfAborted();
      await rename(temp,file);
    }finally{
      await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});
    }
    ids=next;
    return ids.size;
  }
  function refresh(){
    if(signal.aborted)return Promise.reject(signal.reason);
    if(!running){
      clearTimeout(timer);
      running=update().then(count=>{schedule(week);return count;},error=>{
        schedule(hour);throw error;
      }).finally(()=>{running=undefined;});
    }
    return running;
  }
  schedule(updated===undefined?0:Math.max(0,updated+week-now()));
  return {
    get(id){return typeof id==='string'?(imdb.test(id)?id:ids.get(id)):undefined;},
    refresh,
    close(){clearTimeout(timer);controller.abort();}
  };
}
