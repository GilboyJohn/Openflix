import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const names=new Map([
  ['netflix','Netflix'],['disney','Disney+'],['hbo','HBO / Max'],['amazon','Amazon Prime Video'],
  ['apple','Apple TV'],['paramount','Paramount+']
]);
const clean=(v,n)=>typeof v==='string'?v.normalize('NFC')
  .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,n):'';
export const fold=text=>text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const bad=()=>{throw Object.assign(Error('Choose a provider, type and page from the catalog.'),{status:400});};
const number=(x,lo,hi)=>{
  if(typeof x==='string'&&/^\d{1,7}$/.test(x))x=Number(x);
  return Number.isSafeInteger(x)&&x>=lo&&x<=hi?x:bad();
};
const key=/^(?:Q[1-9]\d{0,11}|tt\d{7,12}|jw-[ms]-[1-9]\d{0,11})$/;
export const maxSnapshotBytes=64*1024**2;

// Only title facts pass from the provider feed to the application. A catalog
// record cannot introduce a source, a playback URL, an image or a local path.
export function parseListing(input) {
  if(!input||typeof input.id!=='string'||!key.test(input.id)||!['movie','series'].includes(input.kind))return null;
  const title=clean(input.title,300);
  if(!title||!Array.isArray(input.providers))return null;
  const providers=[...new Set(input.providers.filter(id=>names.has(id)))];
  const year=String(input.year??'');
  if(!providers.length||year&&!/^(?:18|19|20)\d{2}$/.test(year))return null;
  return {id:input.id,title,kind:input.kind,year,description:clean(input.description,300),providers};
}

// Chart rank and date added belong to a specific service, even for titles
// listed on multiple services. Keep those signals off the shared title record.
function discovery(shelves,rows){
  const order=new Set();
  const lanes=shelves.map(s=>s.items.filter(item=>{
    const row=rows.get(item.id)?.row;
    return row&&row.kind===s.kind&&row.providers.includes(s.provider);
  }).sort((a,b)=>(s.sort==='latest'&&String(b.added).localeCompare(a.added))||a.rank-b.rank));
  // Give both movies and shows a place in the first few cards. Keep the
  // relative order of each chart when a title is also a new arrival.
  for(let i=0;lanes.some(list=>i<list.length);i++){
    for(const list of lanes){
      const entry=rows.get(list[i]?.id);
      if(entry)order.add(entry);
    }
  }
  return order;
}

export function openProviders(home){
  const file=join(home,'providers.json');
  let data;
  try{
    const stat=statSync(file);
    if(!stat.isFile()||stat.size>maxSnapshotBytes)throw Error('Invalid catalog size');
    data=JSON.parse(readFileSync(file,'utf8'));
    if(data?.version!==1||!Array.isArray(data.items)||typeof data.updated!=='string'||
      !Number.isFinite(Date.parse(data.updated)))throw Error('Invalid catalog data');
  }catch(e){
    if(e.code!=='ENOENT')console.warn('Provider listings unavailable. Check the private metadata snapshot.');
    data={items:[],updated:null};
  }
  const base=new Map();
  const rows=new Map();
  const byName=new Map();
  const indexes=new Map();
  const counts=new Map([...names.keys()].map(id=>[id,0]));
  for(const entry of data.items) {
    const row=parseListing(entry);
    if(row)base.set(row.id,base.get(row.id)||row);
  }
  // Weekly lists can contain new titles or additional platforms. Rebuild
  // from the original index so an older chart cannot leak into the next.
  function setTrends({shelves=[],clips=[],browse=[]}={}){
    rows.clear();byName.clear();
    for(const id of names.keys())counts.set(id,0);
    const listings=new Map(base);
    for(const item of [...shelves.flatMap(s=>s.items),...clips,...browse]){
      const fresh=parseListing(item);
      if(!fresh)continue;
      const old=listings.get(item.id);
      if(old&&old.kind!==item.kind)continue;
      const services=new Set([...(old?.providers||[]),...fresh.providers]);
      listings.set(item.id,{...fresh,id:item.id,year:fresh.year||old?.year||'',
        description:old?.description||fresh.description,providers:[...services]});
    }
    for(const row of listings.values()){
      for(const id of row.providers)counts.set(id,counts.get(id)+1);
      const normalized=fold(row.title);
      rows.set(row.id,{row,normalized});
      const name=row.kind+':'+normalized;
      if(!byName.has(name))byName.set(name,[]);
      byName.get(name).push(row);
    }
    // Build once per weekly snapshot, before filtering and pagination.
    // For the uncharted tail use release year, leaving undated and future
    // titles at the end and preserving the source's order within a year.
    const year=new Date().getUTCFullYear();
    const released=({row})=>Number(row.year)<=year?Number(row.year):0;
    const archive=[...rows.values()].sort((a,b)=>released(b)-released(a));
    const lanes=[];
    for(const id of names.keys()){
      const charts=shelves.filter(s=>s.provider===id);
      charts.sort((a,b)=>Number(a.sort==='top')-Number(b.sort==='top')||
        Number(a.kind==='series')-Number(b.kind==='series'));
      const featured=discovery(charts,rows);
      const entries=[...featured,...archive.filter(e=>e.row.providers.includes(id)&&!featured.has(e))];
      indexes.set(id,{entries,charts});
      lanes.push(...charts);
    }
    const featured=discovery(lanes,rows);
    indexes.set('all',{entries:featured.size?[...featured,...archive.filter(e=>!featured.has(e))]:[...rows.values()]});
  }
  setTrends();
  const updated=data.updated?new Date(data.updated).toISOString():null;
  const source='Openflix';
  const list=()=>[...names].map(([id,name])=>({id,name,count:counts.get(id),updated,source}));
  const get=id=>rows.get(id)?.row??null;
  function search(options={},supplement=[]){
    if(!options||typeof options!=='object'||Array.isArray(options))bad();
    const {provider='all',kind='all',q=''}=options;
    const offset=number(options.offset??0,0,9000000),limit=number(options.limit??40,1,100);
    if(provider!=='all'&&!names.has(provider)||!['all','movie','series'].includes(kind)||
        typeof q!=='string'||q.length>100)bad();
    const term=fold(q);
    const index=indexes.get(provider),{entries,charts}=index;
    const mixed=!term&&!offset&&charts&&['top','latest'].every(sort=>
      charts.some(s=>s.sort===sort&&(kind==='all'||s.kind===kind)&&s.items.length));
    const priority=mixed?{newAndTrending:true,chartRegion:charts[0].region}:{};
    if(!term&&!supplement.length){
      // Keep each kind in the existing chart order, rebuilt on the next snapshot.
      const lane=kind==='all'?entries:index[kind]??=entries.filter(e=>e.row.kind===kind);
      return {results:lane.slice(offset,offset+limit).map(e=>e.row),total:lane.length,offset,limit,...priority};
    }
    const exact=[],prefix=[],rest=[];
    let total=0;
    const extra=new Map();
    for(const row of supplement){
      if(!rows.has(row.id)&&!extra.has(row.id))
        extra.set(row.id,{row,normalized:fold(row.title)});
    }
    for(const group of [extra,entries])for(const {row,normalized} of group.values()){
      if(provider!=='all'&&!row.providers.includes(provider)||kind!=='all'&&kind!==row.kind)continue;
      if(term&&!normalized.includes(term)&&row.year!==term&&row.id.toLowerCase()!==term)continue;
      total++;
      const bucket=term&&normalized===term?exact:term&&normalized.startsWith(term)?prefix:rest;
      if(bucket.length<offset+limit)bucket.push(row);
    }
    return {results:exact.concat(prefix,rest).slice(offset,offset+limit),total,offset,limit,...priority};
  }
  // Match privately. Never send a drive filename or a user's query upstream.
  function identify(title){
    const candidates=byName.get(title.kind+':'+fold(title.title))||[];
    const matches=title.year?candidates.filter(row=>row.year===String(title.year)):candidates;
    if(matches.length===1)return matches[0];
  }
  return {list,get,search,identify,setTrends,*listings(){for(const {row} of rows.values())yield row;},close(){base.clear();rows.clear();byName.clear();indexes.clear();}};
}
