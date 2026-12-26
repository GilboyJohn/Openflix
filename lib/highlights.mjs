import {createHash} from 'node:crypto';

const day=86400000;
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const key=t=>t.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const feeds={
  series:'https://www.netflix.com/tudum/top10/philippines/tv',
  movie:'https://www.netflix.com/tudum/top10/philippines'
};

// Dates without a time are Philippine calendar dates. Timed releases must
// carry an offset so changing the machine time zone never shifts the badge.
export function releaseTime(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value))return null;
  const date=value.slice(0,10),midnight=Date.parse(date+'T00:00:00Z');
  if(!Number.isFinite(midnight)||iso(midnight)!==date)return null;
  const time=value.length===10?midnight-8*3600000:Date.parse(value);
  return Number.isFinite(time)?time:null;
}

function decodeTitle(text){
  const named={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '};
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-fA-F]{1,6});/g,(_,code)=>
    named[code]??String.fromCodePoint(Number(code.slice(1).replace(/^x/,'0x'))))
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
}

// Read only the selected week and the visible ranked table. Discard the
// entire update if the publisher changes format or returns an incomplete list.
export function parseChart(html,kind){
  const date=/data-uia="top10-filters-week-select-selected"[^>]*>\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*[-–]\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})</.exec(html);
  if(!date)throw Error('Missing chart week');
  const week=[date[3].length===2?'20'+date[3]:date[3],date[1].padStart(2,'0'),date[2].padStart(2,'0')].join('-');
  if(releaseTime(week)===null||new Date(week).getUTCDay()!==0)throw Error('Invalid chart week');
  const entries=[];
  const pattern=/<td[^>]*data-uia="top10-table-row-title"[^>]*>\s*<span class="rank">(\d+)<\/span>[\s\S]{0,2000}?<button[^>]*>([^<]{1,500})<\/button>/g;
  for(const [cell,position,raw] of html.matchAll(pattern)){
    const chartLabel=decodeTitle(raw);
    if(!chartLabel||chartLabel.length>300||Number(position)!==entries.length+1)throw Error('Invalid chart row');
    const suffix=kind==='series'&&/:\s*(?:Season (\d+)|Limited Series|Miniseries|Part \d+)$/i.exec(chartLabel);
    const title=suffix?chartLabel.slice(0,suffix.index).trim():chartLabel;
    if(!title)throw Error('Missing title');
    // The public table carries a title-specific still even for brand-new
    // entries with no identifier in the other catalog yet. Retain only its
    // relative image path, never arbitrary markup or an external origin.
    const path=/<img\b[^>]*\ssrc="https:\/\/dnm\.nflximg\.net(\/api\/v6\/[\w-]{1,80}\/[\w-]{1,512}\.jpg(?:\?r=[\da-f]{1,16})?)"/.exec(cell)?.[1];
    entries.push({kind,week,chartLabel,title,rank:Number(position),season:Number(suffix?.[1])||undefined,
      ...(path?{chartArt:path}:{})});
  }
  if(entries.length!==10||new Set(entries.map(t=>t.chartLabel)).size!==10)throw Error('Incomplete chart');
  return entries;
}

// Keep public schedule calls independent of searches, filenames and viewers.
async function readFeed(url,signal){
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
    headers:{'User-Agent':'Openflix/0.1 (private catalog metadata)'}});
  if(!res.ok)throw Error('Unavailable feed');
  const parts=[];
  let bytes=0;
  for await(const part of res.body){
    if((bytes+=part.length)>8*1024*1024)throw Error('Oversized feed');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

function schedule(json){
  const events=[];
  for(const episode of JSON.parse(json)){
    const show=episode?._embedded?.show??episode?.show;
    const at=releaseTime(episode?.airstamp);
    if(!show?.id||typeof show.name!=='string'||episode.type!=='regular'||at===null||
       !Number.isInteger(episode.season)||episode.season<1||!Number.isInteger(episode.number)||episode.number<1)continue;
    events.push({name:key(show.name),id:show.id,year:show.premiered?.slice(0,4),imdb:show.externals?.imdb,
      season:episode.season,episode:episode.number,at});
  }
  return events;
}

function resolveEntry(entry,providers){
  const {kind,title}=entry;
  const matches=title.length<=100?providers.search({provider:'netflix',kind,q:title,limit:100})
    .results.filter(t=>key(t.title)===key(title)):[];
  const id='ph-'+createHash('sha256').update(kind+':'+key(title)).digest().readUIntBE(0,6);
  const record=matches.length===1?matches[0]:{id,title,kind,year:'',providers:['netflix']};
  return {...record,...entry,ambiguous:matches.length>1};
}

export function createHighlights(providers,{read=readFeed,now=Date.now,onCharts}={}){
  const charts=new Map(),days=new Map(),controller=new AbortController();
  let events=new Map(),running,timer;
  async function update(){
    const time=now();
    const chartJobs=Object.entries(feeds).map(async ([kind,url])=>{
      const rows=parseChart(await read(url,controller.signal),kind);
      if(rows[0].week>iso(time+8*3600000)||rows[0].week<(charts.get(kind)?.[0].week||''))return;
      charts.set(kind,rows.map(row=>resolveEntry(row,providers)));
    });
    // Reuse settled schedule days. Refresh both sides of midnight to cover
    // releases in other time zones, including episodes scheduled later today.
    const dates=Array.from({length:10},(_,i)=>iso(time+(1-i)*day));
    for(const date of days.keys())if(!dates.includes(date))days.delete(date);
    async function schedules(){
      for(const date of dates){
        if(controller.signal.aborted)return;
        if(date<iso(time-day)&&days.has(date))continue;
        try{
          const body=await read('https://api.tvmaze.com/schedule/web?date='+date,controller.signal);
          days.set(date,schedule(body));
        }catch{/* Keep a previous successful day and retry missing dates. */}
      }
      const next=new Map();
      for(const list of days.values())for(const e of list){
        if(!next.has(e.name))next.set(e.name,[]);
        next.get(e.name).push(e);
      }
      events=next;
    }
    await Promise.allSettled([...chartJobs,schedules()]);
    if(!controller.signal.aborted)onCharts?.(current());
  }
  function refresh(){
    return running??=update().finally(()=>{running=null;});
  }
  function start(){
    if(timer)return;
    refresh();
    timer=setInterval(refresh,3600000);
    timer.unref();
  }
  function close(){clearInterval(timer);controller.abort();}
  function current(){
    const cutoff=iso(now()+8*3600000-14*day);
    return [...charts.values()].flat().filter(t=>t.week>cutoff);
  }
  function latest(item,time){
    if(item.kind!=='series')return;
    const recent=at=>Number.isFinite(at)&&at<=time&&time-at<7*day;
    const imdb=item.imdb||(/^tt\d+$/.test(item.id)?item.id:null);
    const candidates=(events.get(key(item.title))||[]).filter(e=>
      imdb&&e.imdb?imdb===e.imdb:!item.year||String(item.year)===e.year);
    const releases=new Map();
    if(new Set(candidates.map(e=>e.id)).size===1){
      for(const e of candidates)if(recent(e.at)&&(!item.season||e.season===item.season))
        releases.set(e.season+'-'+e.episode,e.at);
    }
    if(!item.episodes)return Math.max(0,...releases.values())||undefined;
    let newest;
    for(const e of item.episodes){
      if(item.season&&item.season!==e.season)continue;
      const at=e.releaseTime!==undefined?e.releaseTime:releases.get(e.season+'-'+e.episode);
      if(recent(at)&&(!newest||at>newest))newest=at;
    }
    return newest;
  }
  function decorate(rows){
    const active=current(),time=now();
    return rows.map(item=>{
      const top=active.find(t=>t.kind===item.kind&&(!t.season||!item.episodes||item.episodes.some(e=>e.season===t.season))&&(t.id===item.id||
        (!t.ambiguous&&key(t.title)===key(item.title)&&(!t.year||!item.year||String(t.year)===String(item.year)))));
      const at=latest(item,time);
      return {...item,...(top?{rank:top.rank,week:top.week}:{}),...(at?{newEpisode:at}:{})};
    });
  }
  function ranked(lib,requested){
    const active=current();
    const unique=[...new Map(active.map(t=>[t.id,t])).values()];
    const matches=new Map(lib.matchResults(unique).map(t=>[t.id,t.playableId]));
    return active.map(row=>{
      const {ambiguous,chartArt,...item}=row;
      const available=lib.catalog.filter(t=>t.kind===item.kind&&
        (matches.get(item.id)===t.id||(!ambiguous&&item.id.startsWith('ph-')&&key(t.title)===key(item.title))));
      const local=available.length===1?available[0]:null;
      const playable=local&&(!item.season||local.episodes.some(e=>e.season===item.season));
      const at=latest(playable?{...local,season:item.season}:item,now());
      return {...item,requested:requested.has(item.id),...(playable?{playableId:local.id}:{}),...(at?{newEpisode:at}:{})};
    });
  }
  return {start,refresh,close,decorate,ranked,get:id=>current().find(t=>t.id===id),get pending(){return !!running;}};
}
