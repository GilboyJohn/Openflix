// Only a checked catalog record may enter this module. No client-supplied
// titles, URL input, viewer credentials or paths are sent to media providers.
import {artURL} from './trends.mjs';
import {openArtStore,validImage} from './art-store.mjs';
import {synopsisText} from './synopsis.mjs';
const tt=/^tt[0-9]{7,12}$/;
const video=/^[\w-]{11}$/;
const hours=3600000;
const key=text=>String(text??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const headers={'User-Agent':'Openflix/0.1 (+https://github.com/GilboyJohn/Openflix)'};
const alternates=new Map([
  ['images.metahub.space','https://live.metahub.space'],
  ['v3-cinemeta.strem.io','https://cinemeta-live.strem.io']
]);

export function matchTitle(row,metas){
  if(!Array.isArray(metas)||!key(row.title)||row.ambiguous)return;
  const candidates=metas.filter(m=>m&&m.type===row.kind&&typeof m.id==='string'&&tt.test(m.id)
    &&key(m.name)===key(row.title)&&(!row.year||String(m.releaseInfo??m.year).slice(0,4)===String(row.year)));
  if(candidates.length===1)return candidates[0].id;
}

export function trailerId(meta,imdb,kind){
  if(meta?.id!==imdb||meta.type!==kind)return;
  const clips=Array.isArray(meta.trailers)?meta.trailers:[];
  for(const type of ['teaser','trailer']){
    const entry=clips.find(t=>t?.type?.toLowerCase?.()===type&&typeof t.source==='string'&&video.test(t.source));
    if(entry)return entry.source;
  }
  if(Array.isArray(meta.trailerStreams)){
    return meta.trailerStreams.find(t=>typeof t?.ytId==='string'&&video.test(t.ytId))?.ytId;
  }
}

// Bound concurrent remote work and retained bytes independently of the movie
// cache. Failed lookups expire early. Concurrent viewers share a single read.
export function catalogMedia(ids,{read=fetch,now=Date.now,home}={}){
  const entries=new Map(),pending=new Map(),queue=[];
  const disk=home&&openArtStore(home,{now}),pictures=new Map();
  const controller=new AbortController();
  let total=0,running=0;
  const cooldown=new Map();
  function pump(){
    while(queue.length&&running<6){
      const task=queue.shift();
      running++;
      task().finally(()=>{running--;pump();});
    }
  }
  function remember(k,ttl,load){
    const saved=entries.get(k);
    if(saved&&saved.until>now()){
      entries.delete(k);entries.set(k,saved);
      return Promise.resolve(saved.value);
    }
    if(pending.has(k))return pending.get(k);
    if(controller.signal.aborted||queue.length>=110)return Promise.resolve();
    const promise=new Promise(resolve=>queue.push(async()=>{
      let value,failed=false;
      try{if(!controller.signal.aborted)value=await load();}
      catch{failed=true;}
      if(!value&&saved?.value&&now()<saved.expire){value=saved.value;failed=true;}
      if(saved&&entries.delete(k))total-=saved.size;
      const size=value?.data?.length??(256+2*(value?.description?.length||0)),until=now()+(failed?60000:value?ttl:3*hours);
      if(!controller.signal.aborted){
        entries.set(k,{size,value,until,expire:failed&&saved?saved.expire:until+24*hours});
        total+=size;
        while(total>48*1024**2||entries.size>2000){
          const first=entries.keys().next().value;
          total-=entries.get(first).size;
          entries.delete(first);
        }
      }
      pending.delete(k);
      resolve(value);
    }));
    pending.set(k,promise);pump();
    return promise;
  }
  async function bytes(url,cap,accept){
    const host=new URL(url).hostname;
    if(cooldown.get(host)>now())throw Error('Service paused');
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(9000)]);
    const alternate=alternates.get(host);
    const response=await read(url,{headers:{...headers,Accept:accept},signal,redirect:alternate?'manual':'error',credentials:'omit'});
    // Some titles live on the provider's secondary origin. Rebuild the one
    // permissible destination ourselves and refuse further redirects.
    if(alternate&&response.status===307){
      await response.body?.cancel();
      const target=alternate+new URL(url).pathname;
      if(response.headers.get('location')!==target)throw Error('Unexpected media destination');
      return bytes(target,cap,accept);
    }
    if(response.status===429){
      const delay=Number(response.headers.get('retry-after'))||60;
      cooldown.set(host,now()+Math.max(60,delay)*1000);
    }
    if(!response.ok||Number(response.headers.get('content-length'))>cap){
      await response.body?.cancel();
      if(response.status===404)return;
      throw Error('Unavailable');
    }
    const chunks=[];let n=0;
    for await (const chunk of response.body){
      n+=chunk.length;
      if(n>cap)throw Error('Response too large');
      chunks.push(chunk);
    }
    return {data:Buffer.concat(chunks,n),type:response.headers.get('content-type')?.split(';')[0]};
  }
  async function json(path){
    const body=await bytes('https://v3-cinemeta.strem.io/'+path+'.json',4*1024**2,'application/json');
    if(body?.type==='application/json')return JSON.parse(body.data.toString('utf8'));
  }
  function knownId(row){
    const exact=typeof row.imdb==='string'&&tt.test(row.imdb)?row.imdb:ids.get(row.id);
    if(typeof exact==='string'&&tt.test(exact))return exact;
  }
  async function resolve(row){
    if(!row||!['movie','series'].includes(row.kind))return;
    const exact=knownId(row);
    if(exact)return exact;
    if(!row.title||row.title.length>120||row.ambiguous)return;
    return remember('match:'+row.id,24*hours,async()=>{
      const res=await json('catalog/'+row.kind+'/top/search='+encodeURIComponent(row.title));
      return matchTitle(row,res?.metas);
    });
  }
  async function image(url){
    const file=await bytes(url,1250000,'image/jpeg,image/webp,image/png');
    if(validImage(file))return file;
  }
  async function fetchPicture(row,portrait,url){
    if(url){
      const actual=await remember(url,24*hours,()=>image(url));
      if(actual)return actual;
    }
    const path=row?.chartArt;
    if(typeof path==='string'&&/^\/api\/v6\/[\w-]{1,80}\/[\w-]{1,512}\.jpg(?:\?r=[\da-f]{1,16})?$/.test(path)){
      const actual=await remember('chart:'+path,6*hours,()=>image('https://dnm.nflximg.net'+path));
      if(actual)return actual;
    }
    const imdb=await resolve(row);
    if(!imdb)return;
    for(const style of portrait?['poster','background']:['background','poster']){
      const result=await remember(style+':'+imdb,24*hours,()=>
        image('https://images.metahub.space/'+style+'/small/'+imdb+'/img'));
      if(result)return result;
    }
  }
  async function picture(row,portrait=false){
    if(!row||controller.signal.aborted)return;
    const url=artURL(row,portrait)||artURL(row,!portrait);
    if(!disk)return fetchPicture(row,portrait,url);
    // Resolve the disk key before any external title lookup. A changed
    // provider image path must immediately select the new artwork.
    const k=url||JSON.stringify([row.id,row.kind,portrait,row.chartArt,knownId(row),row.title,row.year,row.ambiguous]);
    const saved=disk.get(k);
    if(saved?.fresh)return {data:saved.data,type:saved.type};
    let job=pictures.get(k);
    if(!job&&pictures.size<120){
      job=fetchPicture(row,portrait,url).then(file=>{
        if(file&&!controller.signal.aborted)disk.put(k,file);
        return file;
      }).catch(()=>undefined).finally(()=>pictures.delete(k));
      pictures.set(k,job);
    }
    // During revalidation keep the last good copy available to every viewer.
    return saved?{data:saved.data,type:saved.type}:job;
  }
  // Teaser and synopsis requests often coincide on a focused title. Share
  // the lookup and retain only the checked text and video ID, never the feed.
  async function details(row){
    const imdb=await resolve(row);
    if(!imdb)return;
    return remember(row.kind+':'+imdb,12*hours,async()=>{
      const meta=(await json('meta/'+row.kind+'/'+imdb))?.meta;
      if(meta?.id!==imdb||meta.type!==row.kind)return;
      const youtube=trailerId(meta,imdb,row.kind),description=synopsisText(meta.description);
      if(youtube||description)return {youtube,description};
    });
  }
  async function teaser(row){
    if(typeof row?.youtube==='string'&&video.test(row.youtube))return row.youtube;
    return (await details(row))?.youtube;
  }
  async function synopsis(row){return (await details(row))?.description;}
  function cachedSynopsis(row){
    const imdb=knownId(row)??entries.get('match:'+row.id)?.value;
    if(!imdb)return;
    const cached=entries.get(row.kind+':'+imdb);
    if(cached?.until>now())return cached.value?.description;
  }
  return {picture,teaser,synopsis,cachedSynopsis,close(){controller.abort();ids.close();disk?.close();entries.clear();}};
}
