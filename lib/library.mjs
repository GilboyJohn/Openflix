import { readFileSync, existsSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { fail } from './store.mjs';
import { releaseTime } from './highlights.mjs';

import { synopsisText } from './synopsis.mjs';

const parse = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const bundled = new URL('../library/catalog.json',import.meta.url);
function label(value,limit){
  const text=synopsisText(value);
  return text.length<=limit&&!/[\\/]|\b[a-z][a-z\d+.-]*:\S/i.test(text)?text:'';
}
function details(card,row){
  for(const key of ['cast','directors','creators']){
    const raw=row[key]??(key==='cast'?undefined:row[key.slice(0,-1)]);
    if(!raw)continue;
    const names=(Array.isArray(raw)?raw.slice(0,24):[raw]).map(name=>label(name,100)).filter(Boolean);
    if(names.length)card[key]=[...new Set(names)];
  }
  const maturity=label(row.maturity,16),collection=label(row.collection,140);
  if(maturity)card.maturity=maturity;
  if(collection)card.collection=collection;
  if(row.episodes&&row.limitedSeries===true)card.limitedSeries=true;
}
export function loadLibrary(home, input, scanned=[],remoteKeys) {
  const privateCatalog=join(home,'catalog.json');
  const titles=[...(input ?? [...(existsSync(privateCatalog) ? parse(privateCatalog):[]),...parse(bundled)]),...scanned];
  const ids=new Set(), media=new Map(), assets=new Map(), parents=new Map();
  function add(id) {
    if (typeof id!=='string'|| !/^[a-z0-9][a-z0-9-]{0,95}$/.test(id) || ids.has(id))
      throw Error('Duplicate or invalid catalog ID');
    ids.add(id);
  }
  function artwork(path) {
    if (!path||path==='/filmwall.svg') return '/filmwall.svg';
    if (!/^\/(library|art)\/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(path)) throw Error('Artwork must use /library or /art');
    assets.set(path,path.startsWith('/art/')?join(home,path.slice(1)):new URL('..'+path,import.meta.url));
    return path;
  }
  function stream(row,parent,original) {
    if(remoteKeys){
      const fingerprint=remoteKeys.get(row.id);
      if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))throw Error('Invalid video fingerprint.');
      media.set(row.id,{id:row.id,source:'origin:'+row.id,fingerprint,...(original?{original}:{})});
      parents.set(row.id,parent);
      return;
    }
    if (typeof row.source!=='string'||!(isAbsolute(row.source) && /\.(?:mp4|m4v|mkv|avi|mov|webm)$/i.test(row.source) ||
      /^https:\/\//.test(row.source) && URL.canParse(row.source) && !new URL(row.source).username && !new URL(row.source).password))
      throw Error('Expected a supported video path or direct HTTPS MP4 URL for '+row.id);
    media.set(row.id,{id:row.id,source:row.source,root:row.root,version:row.version,...(original?{original}:{})});
    parents.set(row.id,parent);
  }
  function track(src) {
    if (typeof src!=='string'||!/^\/art\/[a-z0-9_-]+\.vtt$/.test(src)) throw Error('Expected /art/name.vtt');
    assets.set(src,join(home,src.slice(1)));
    return src;
  }
  const validHeight=h=>Number.isInteger(h)&&h>0&&h<=16384;
  function playable(row,parent) {
    stream(row,parent);
    const info={minutes:row.minutes,captions:row.captions};
    for(const flag of ['dolbyVision','spatialAudio','audioDescription']){
      if(row[flag]===true)info[flag]=true;
    }
    if(row.captions)track(row.captions);
    if(row.subtitles!==undefined){
      if(!Array.isArray(row.subtitles)||row.subtitles.length>40)throw Error('Expected a list of subtitle tracks.');
      const languages=new Set(row.captions?['en']:[]);
      info.subtitles=row.subtitles.map(({language,label,src})=>{
        if(typeof language!=='string'||!/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(language)||
          languages.has(language.toLowerCase())||typeof label!=='string'||!label.trim()||label.length>48)
          throw Error('Expected distinct subtitle languages with a display name.');
        languages.add(language.toLowerCase());
        return {language,label:label.trim(),src:track(src)};
      });
    }
    if(row.height!==undefined){
      if(!validHeight(row.height))throw Error('Invalid source height.');
      info.height=row.height;
    }
    if(row.qualities!==undefined){
      if(!info.height||!Array.isArray(row.qualities)||row.qualities.length>12)
        throw Error('Provide the original height and a list of lower resolutions.');
      // Each rendition has a private source and its own cache entry. Clients
      // receive opaque media IDs. The original is always the default playback.
      info.qualities=row.qualities.map(({height,source})=>{
        if(!validHeight(height)||height>=info.height||(!remoteKeys&&source===row.source))
          throw Error('Each rendition needs a lower height and a different source.');
        const id=row.id+'--'+height+'p';
        add(id);
        stream({source,id},parent,row.id);
        return {id,height};
      }).sort((a,b)=>b.height-a.height);
    }
    return info;
  }
  const catalog=titles.map(t=>{
    add(t.id);
    const {id,title,year,genre,description,credit}=t;
    if (!title || typeof title!=='string') throw Error('Title required for '+id);
    const card={id,title,year,genre,description,credit,art:artwork(t.art),fromFolder:t.fromFolder===true};
    details(card,t);
    if(Number.isSafeInteger(t.tmdbId)&&t.tmdbId>0&&t.tmdbId<=999999999)card.tmdbId=t.tmdbId;
    if (!t.episodes) return {...card,kind:'movie',...playable(t,id)};
    if (!Array.isArray(t.episodes)||!t.episodes.length) throw Error('Include one or more episodes');
    return {...card,kind:'series',episodes:t.episodes.map(e=>{
      add(e.id);
      const episode={id:e.id,title:e.title,season:e.season,episode:e.episode,...playable(e,id)};
      const description=label(e.description,900);
      if(description)episode.description=description;
      if(typeof e.art==='string'&&e.art)episode.art=artwork(e.art);
      if('releasedAt' in e||'releaseDate' in e)episode.releaseTime=releaseTime(e.releasedAt??e.releaseDate);
      return episode;
    })};
  });
  const normalize=value=>String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
  const records=titles.map((t,i)=>({
    id:t.id,kind:catalog[i].kind,year:t.year,name:normalize(t.title),imdb:t.imdb,wikidata:t.wikidata,
    tmdb:catalog[i].tmdbId?(catalog[i].kind==='movie'?'db-m-':'db-s-')+catalog[i].tmdbId:undefined
  }));
  // Explicit metadata tags help find a listing even when the local title
  // differs. Keep the tags themselves off the viewer-facing catalog.
  const tagged=new Map();
  const byTag=new Map(),byName=new Map();
  const indexRecord=(index,key,r)=>{
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(r);
  };
  for(const r of records){
    indexRecord(byName,r.kind+':'+r.name,r);
    for(const field of ['wikidata','imdb'])if(r[field])indexRecord(byTag,r.kind+':'+field+':'+r[field],r);
    const keys=[r.wikidata,r.imdb].filter(id=>typeof id==='string'&&/^(?:Q[1-9]\d{0,11}|tt\d{7,12})$/.test(id));
    if(keys.length)tagged.set(r.id,keys);
  }
  // Rebuild this small reverse index when the library or daily ID links change.
  // The same number can represent two unrelated works in the movie and TV feeds.
  const byTmdb=new Map();
  let identify,ambiguous;
  function bindCatalog(resolve,duplicate){
    identify=resolve;
    ambiguous=duplicate;
    byTmdb.clear();
    for(const r of records){
      const ids=new Set((tagged.get(r.id)??[]).map(id=>resolve?.({kind:r.kind,id})).filter(Boolean));
      r.key=r.tmdb||(ids.size===1?(r.kind==='movie'?'db-m-':'db-s-')+[...ids][0]:undefined);
      if(r.key)indexRecord(byTmdb,r.key,r);
    }
  }
  bindCatalog();
  function matchResults(results){
    const hits=new Map();
    const custom=new Map();
    const exact=new Map();
    for(const row of results) {
      // Chart-only requests can lack a catalog ID.
      // Require an unambiguous title and format, respecting any known year.
      if(/^(?:ph-\d{1,15})$/.test(row.id)){
        const names=byName.get(row.kind+':'+normalize(row.title))?.filter(t=>
          !row.year||!t.year||String(row.year)===String(t.year));
        if(!row.ambiguous&&names?.length===1)custom.set(row,names[0].id);
        continue;
      }
      // Stored requests retain the namespaced ID, not the original index row.
      const tmdb=/^db-([ms])-[1-9]\d{0,8}$/.exec(row.id);
      if(tmdb&&row.kind!==(tmdb[1]==='m'?'movie':'series'))continue;
      const field=/^tt\d+$/.test(row.id)?'imdb':/^Q\d+$/.test(row.id)?'wikidata':null;
      if(!tmdb&&!field&&!/^jw-[ms]-[1-9]\d{0,11}$/.test(row.id))continue;
      const linked=tmdb?null:identify?.(row)??(Number.isSafeInteger(row.tmdbId)&&row.tmdbId>0&&row.tmdbId<=999999999?row.tmdbId:undefined);
      const key=tmdb?row.id:linked?(row.kind==='movie'?'db-m-':'db-s-')+linked:undefined;
      const mapped=byTmdb.get(key);
      const taggedRows=field?byTag.get(row.kind+':'+field+':'+row.id):null;
      if(mapped||taggedRows){
        const candidates=mapped||taggedRows;
        if(candidates.length===1){
          const record=candidates[0];
          if(key&&record.key&&key!==record.key)continue;
          exact.set(row,record.id);
        }
        continue;
      }
      const name=normalize(row.title);
      const candidates=byName.get(row.kind+':'+name);
      if(!name||!candidates||tmdb&&(row.ambiguous||ambiguous?.(row)))continue;
      const matches=candidates.filter(r=>{
        if(r.year&&row.year&&String(r.year)!==String(row.year))return false;
        if(r.key)return false;
        if(tmdb)return !r.imdb&&!r.wikidata;
        return field?!r[field]:!r.imdb&&!r.wikidata;
      });
      const sameYear=matches.filter(r=>r.year&&String(r.year)===String(row.year));
      const selected=sameYear.length?sameYear:matches;
      if(selected.length===1)hits.set(row,selected[0].id);
    }
    // An untagged local file must never satisfy multiple versions of a movie.
    const counts=new Map();
    for(const id of hits.values())counts.set(id,(counts.get(id)||0)+1);
    const claimed=new Set(exact.values());
    return results.map(r=>{
      if(exact.has(r))return {...r,playableId:exact.get(r)};
      if(custom.has(r))return {...r,playableId:custom.get(r)};
      const playableId=hits.get(r);
      if(!playableId)return r;
      const certain=!claimed.has(playableId)&&counts.get(playableId)===1;
      return certain?{...r,playableId}:r;
    });
  }
  return {catalog,media,assets,parents,titles:new Set(catalog.map(t=>t.id)),matchResults,tagged,bindCatalog};
}

// Wikidata descriptions and labels are CC0. No third-party markup or playback URLs.
export async function discover(q,request=fetch) {
  const params=new URLSearchParams({action:'wbsearchentities',format:'json',language:'en',uselang:'en',search:q,limit:'50'});
  try {
    const res=await request('https://www.wikidata.org/w/api.php?'+params,{
      headers:{'User-Agent':'Openflix/0.1 (private film catalog; Node.js)'},redirect:'error',signal:AbortSignal.timeout(8000)});
    if (!res.ok) throw Error();
    const {search}=await res.json();
    return search.flatMap(({id,label,description=''})=>{
      if (!/^Q\d+$/.test(id)||!label||!/\b(film|movie|series|miniseries|television show|TV show|anime)\b/i.test(description)||
          /\b(actor|director|company|novel|game|franchise|producer|studio|character|pornographic|soundtrack|song|actress|writer|album|episode|book|award|festival)\b/i.test(description)) return [];
      return [{id,title:label,description,year:description.match(/\b(18|19|20)\d\d\b/)?.[0],
        kind:/series|television show|TV show/i.test(description)?'series':'movie'}];
    });
  } catch {fail(502,'Wikidata is unavailable. Your server library is still searchable.');}
}
