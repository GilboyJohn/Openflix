import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {lstatSync,renameSync,unlinkSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGunzip} from 'node:zlib';
import {Worker,workerData,parentPort} from 'node:worker_threads';
import {fold} from './providers.mjs';
import {readCatalogIds} from './title-ids.mjs';

const day=86400000;
const stamp=now=>new Date(now-8*3600000).toISOString().slice(0,10);
const validId=id=>Number.isSafeInteger(id)&&id>0&&id<=999999999;
const codeOf=(kind,id)=>kind==='movie'?id:-id;
const keyOf=code=>(code>0?'db-m-':'db-s-')+Math.abs(code);
const key=/^db-([ms])-([1-9]\d{0,8})$/;
const tables=['movie','tv_series'];
const bounds=[800000,100000];

// Neither the user's query nor a drive filename leaves the machine.
// Use the two public, non-adult daily exports. Positive keys are movies,
// negative keys are TV series, even if the two namespaces share a number.
async function* exportLines(kind,date,signal){
  const [year,month,d]=date.split('-');
  const url='https://files.tmdb.org/p/exports/'+kind+'_ids_'+[month,d,year].join('_')+'.json.gz';
  const response=await fetch(url,{redirect:'error',credentials:'omit',
    signal:AbortSignal.any([signal,AbortSignal.timeout(300000)])});
  if(!response.ok||!response.body){
    await response.body?.cancel();
    throw Error('Export unavailable');
  }
  let compressed=0,bytes=0,tail='';
  const guard=new Transform({transform(chunk,enc,next){
    compressed+=chunk.length;
    if(compressed>96*1024**2)return next(Error('Export too large'));
    next(null,chunk);
  }});
  const gzip=createGunzip();
  gzip.setEncoding('utf8');
  const transfer=pipeline(Readable.fromWeb(response.body),guard,gzip,{signal});
  transfer.catch(()=>{});
  try{
    for await(const chunk of gzip){
      bytes+=chunk.length;
      if(bytes>450*1024**2)throw Error('Invalid export size');
      const lines=(tail+chunk).split('\n');
      tail=lines.pop();
      if(tail.length>32768)throw Error('Invalid export record');
      for(const line of lines)if(line)yield JSON.parse(line);
    }
    await transfer;
    if(tail.trim())yield JSON.parse(tail);
  }finally{gzip.destroy();}
}

// Keep the existing service scope. Use only explicit property values, never
// an IMDb number, chart ID, or a fuzzy title match as a TMDB identifier.
async function crosswalk(signal){
  const records=JSON.parse(await readCatalogIds(signal))?.results?.bindings;
  if(!Array.isArray(records)||!records.length||records.length>=150000)throw Error('Invalid mapping');
  return records;
}

function references(db,records){
  const mappings=new Map();
  for(const row of records){
    const q=/^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d{0,11})$/.exec(row?.item?.value)?.[1];
    const imdb=row?.imdb?.value;
    if(!q||typeof imdb!=='string'||!/^tt\d{7,12}$/.test(imdb))continue;
    for(const type of ['m','s']){
      const id=row[type]?.value;
      if(typeof id!=='string'||!/^[1-9]\d{0,8}$/.test(id))continue;
      const code=type==='m'?Number(id):-Number(id);
      for(const tag of [q,imdb]){
        const k=type+tag;
        mappings.set(k,mappings.has(k)&&mappings.get(k)!==code?null:code);
      }
    }
  }
  const insert=db.prepare('INSERT INTO refs SELECT ?, code FROM titles WHERE code=?');
  let count=0;
  for(const [tag,code] of mappings)if(code)count+=insert.run(tag,code).changes;
  return count;
}

export async function buildIndex(file,date,{source=exportLines,links=crosswalk,minimum=bounds,previous}={}){
  const handle=await open(file,'wx',0o600);
  await handle.close();
  const db=new DatabaseSync(file),controller=new AbortController();
  const {signal}=controller;
  try{
    // Only the unpublished staging file is writable. The serving process
    // always retains the previous complete pair until this worker succeeds.
    db.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-32768; PRAGMA max_page_count=262144; BEGIN; "+
      "CREATE TABLE titles(code INTEGER PRIMARY KEY,title TEXT,term TEXT,pop REAL);"+
      "CREATE TABLE refs(tag TEXT PRIMARY KEY,code INTEGER) WITHOUT ROWID;"+
      "CREATE TABLE inventory(date TEXT,movies INTEGER,shows INTEGER,links INTEGER);");
    const insert=db.prepare('INSERT INTO titles VALUES(?,?,?,?)');
    const counts=[];
    for(const [i,kind] of tables.entries()){
      let count=0;
      for await(const row of source(kind,date,signal)){
        if(row?.adult===true)continue;
        const label=i?row?.original_name:row?.original_title;
        if(!validId(row?.id)||typeof label!=='string')throw Error('Malformed title export');
        const title=label.normalize('NFC').replace(/[\p{Cc}\p{Bidi_Control}]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,300).toWellFormed();
        if(!title)continue;
        insert.run(i?-row.id:row.id,title,fold(title),Number.isFinite(row.popularity)?row.popularity:0);
        if(++count>4000000)throw Error('Too many titles');
      }
      const last=i?previous?.shows:previous?.movies;
      if(count<Math.max(minimum[i],(last||0)*.9))throw Error('Incomplete title export');
      counts.push(count);
    }
    const records=await links(signal).catch(()=>[]);
    const matched=references(db,records);
    if(previous?.links&&matched<previous.links*.8)throw Error('Incomplete title mapping');
    db.prepare('INSERT INTO inventory VALUES(?,?,?,?)').run(date,...counts,matched);
    db.exec("CREATE INDEX refs_code ON refs(code); CREATE INDEX titles_pop ON titles(pop DESC,code);"+
      "CREATE INDEX titles_term ON titles(term,pop DESC);"+
      "CREATE VIRTUAL TABLE words USING fts5(term,content=titles,content_rowid=code,detail=none,columnsize=0);"+
      "INSERT INTO words(words) VALUES('rebuild'); COMMIT;");
    return {date,movies:counts[0],shows:counts[1],links:matched};
  }finally{controller.abort();db.close();}
}

if(workerData?.openflixTitles===true){
  const {file,date,previous}=workerData;
  parentPort.postMessage(await buildIndex(file,date,{previous}));
}

function openIndex(file){
  const stat=lstatSync(file);
  if(!stat.isFile()||stat.nlink!==1||stat.size>1024**3)throw Error('Invalid catalog file');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const info=db.prepare('SELECT * FROM inventory').get();
    if(!info||!/^\d{4}-\d\d-\d\d$/.test(info.date)||!info.movies||!info.shows)throw Error('Invalid index');
    const lookup=db.prepare('SELECT code,title FROM titles WHERE code=?');
    const namesake=db.prepare('SELECT 1 FROM titles WHERE term=? AND code<>? AND (code>0)=? LIMIT 1');
    // Requests and search pages can show only one of several same-name films.
    function ambiguous(item){
      const match=key.exec(item.id);
      if(!match)return false;
      const movie=match[1]==='m';
      return !!namesake.get(fold(item.title),movie?+match[2]:-match[2],Number(movie));
    }
    const byTag=new Map();
    if(!workerData?.searchTitles)for(const {tag,code} of db.prepare('SELECT tag,code FROM refs').iterate())byTag.set(tag,code);
    const tags=db.prepare('SELECT tag FROM refs WHERE code=?');
    const map=new Map();
    function mapped(row){
      const existing=map.get(codeOf(row.kind,row.tmdbId));
      return existing?{...existing,tmdbId:row.tmdbId}:row;
    }
    db.exec('CREATE TEMP TABLE linked(code INTEGER PRIMARY KEY,label TEXT)');
    const hide=db.prepare('INSERT OR IGNORE INTO linked VALUES(?,?)');
    function identify(item,extra){
      if(!item)return;
      const type=item.kind==='movie'?'m':'s';
      const exact=key.exec(item.id);
      if(exact&&type===exact[1])return Number(exact[2]);
      if(validId(item.tmdbId))return lookup.get(codeOf(item.kind,item.tmdbId))?item.tmdbId:undefined;
      const codes=new Set();
      for(const id of [item.id,extra?.imdb,extra?.q]){
        if(typeof id!=='string'||!/^(Q[1-9]\d{0,11}|tt\d{7,12})$/.test(id))continue;
        const code=byTag.get(type+id);
        if(code)codes.add(code);
      }
      if(codes.size===1)return Math.abs([...codes][0]);
    }
    function link(items,metadata){
      map.clear();
      const links=[];
      for(const item of items){
        const id=identify(item,metadata(item.id));
        if(!id)continue;
        const code=codeOf(item.kind,id);
        if(map.has(code))continue;
        map.set(code,item);
        links.push([code,fold(item.title)]);
      }
      return links;
    }
    function hideLinked(links){
      db.exec('DELETE FROM linked; BEGIN');
      try{
        for(const [code,term] of links)hide.run(code,term);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
    function details({code,title}){
      const ids=tags.all(code).map(r=>r.tag.slice(1)).filter(s=>s.startsWith('tt'));
      return {id:keyOf(code),tmdbId:Math.abs(code),kind:code>0?'movie':'series',title,year:'',providers:[],
        ...(ids.length===1?{imdb:ids[0]}:{})};
    }
    function get(id){
      const match=typeof id==='string'&&key.exec(id);
      if(!match)return;
      const row=lookup.get((match[1]==='m'?1:-1)*Number(match[2]));
      if(row)return details(row);
    }
    function page(kind,term,offset,limit,mode){
      const conditions=[],params=[];
      let from='titles';
      if(kind!=='all')conditions.push(kind==='movie'?'code>0':'code<0');
      const numeric=/^[1-9]\d{0,8}$/.test(term);
      if(mode!=='popular'){
        // Retain translated aliases when a service's local title would not
        // match the search. A direct numeric lookup always includes both kinds.
        if(term){
          conditions.push('NOT EXISTS (SELECT 1 FROM linked WHERE linked.code=titles.code AND instr(label,?)>0'+
            (numeric?' AND linked.code NOT IN (?,?)':'')+')');
          params.push(term);
          if(numeric)params.push(+term,-term);
        }else conditions.push('code NOT IN (SELECT code FROM linked)');
      }
      if(mode==='exact'){
        if(numeric){
          conditions.push('(term=? OR code IN (?,?))');params.push(term,+term,-term);
        }else{conditions.push('term=?');params.push(term);}
      }else if(term){
        if(term.length<=2){
          conditions.push('term GLOB ?');params.push(term+'*');
        }else{
          from='words JOIN titles ON titles.code=words.rowid';
          conditions.push('words MATCH ?');params.push(term.split(' ').map(part=>'"'+part+'"*').join(' '));
        }
        conditions.push('titles.term<>?');params.push(term);
        if(numeric){conditions.push('code NOT IN (?,?)');params.push(+term,-term);}
      }
      const where=' FROM '+from+(conditions.length?' WHERE '+conditions.join(' AND '):'');
      const count=kind==='movie'?info.movies:kind==='series'?info.shows:info.movies+info.shows;
      const omitted=term||mode==='popular'?0:db.prepare('SELECT count(*) AS n FROM linked'+
        (kind==='all'?'':kind==='movie'?' WHERE code>0':' WHERE code<0')).get().n;
      const total=term?db.prepare('SELECT count(*) AS n'+where).get(...params).n:count-omitted;
      const rows=limit&&offset<total?db.prepare('SELECT code,title'+where+' ORDER BY pop DESC,code LIMIT ? OFFSET ?').all(...params,limit,offset):[];
      const results=rows.map(details);
      return {total,results:mode==='popular'?results.map(mapped):results};
    }
    return {info,identify,ambiguous,get,link,page,hideLinked,mapped,close:()=>db.close()};
  }catch(error){db.close();throw error;}
}

// A broad prefix can touch hundreds of thousands of rows. Run these reads
// outside the HTTP event loop too, with a bounded queue per installation.
if(workerData?.searchTitles){
  const reader=openIndex(workerData.file);
  parentPort.on('message',({links,seq,args})=>{
    if(links)return reader.hideLinked(links);
    try{parentPort.postMessage({seq,page:reader.page(...args)});}
    catch{parentPort.postMessage({seq});}
  });
}
function searchWorker(file){
  const reader=new Worker(new URL(import.meta.url),{workerData:{searchTitles:true,file},execArgv:[]});
  let seq=0,closed=false;
  const calls=new Map();
  const unavailable=()=>Object.assign(Error('Search is busy. Try again in a moment.'),{status:503});
  reader.on('message',({seq,page})=>{
    const job=calls.get(seq);
    calls.delete(seq);
    if(!calls.size)reader.unref();
    if(page)job?.resolve(page);else job?.reject(unavailable());
  });
  reader.on('error',()=>{});
  reader.on('exit',()=>{
    closed=true;
    for(const job of calls.values())job.reject(unavailable());
    calls.clear();
  });
  reader.unref();
  return {
    link:links=>reader.postMessage({links}),
    page(...args){
      if(closed||calls.size>=24)return Promise.reject(unavailable());
      return new Promise((resolve,reject)=>{
        reader.ref();
        calls.set(++seq,{resolve,reject});
        reader.postMessage({seq,args});
      });
    },
    close(){closed=true;return reader.terminate();}
  };
}

// Index refresh runs outside the HTTP event loop. Never let a damaged or
// truncated feed remove the last complete set of movie and show IDs.
export function titleIndex(home,{onUpdate=()=>{}}={}){
  const file=join(home,'tmdb.sqlite');
  let index,timer,worker,reader,links=[],closed=false;
  try{index=openIndex(file);}catch(e){if(e.code!=='ENOENT')console.warn('Could not load the title index.');}
  function schedule(delay){
    if(!closed){timer=setTimeout(refresh,delay);timer.unref();}
  }
  function refresh(){
    if(closed||worker)return;
    const date=stamp(Date.now());
    if(index?.info.date===date)return schedule(day-(Date.now()-8*3600000)%day+300000);
    const temp=file+'.'+randomUUID()+'.part';
    worker=new Worker(new URL(import.meta.url),{workerData:{openflixTitles:true,file:temp,date,previous:index?.info},execArgv:[]});
    worker.on('error',()=>{});
    let ready=false;
    worker.on('message',()=>{ready=true;});
    worker.once('exit',async code=>{
      try{
        if(closed||code||!ready)throw Error('Failed import');
        openIndex(temp).close();
        await reader?.close();
        reader=null;
        if(closed)throw Error('Closed');
        index?.close();index=undefined;
        try{renameSync(temp,file);}finally{index=openIndex(file);}
        Promise.resolve(onUpdate()).catch(()=>console.warn('Title catalog refresh pending.'));
        schedule(1000);
      }catch{
        try{unlinkSync(temp);}catch{}
        if(!closed)console.warn('Title index refresh failed. Will retry in one hour.');
        schedule(3600000);
      }finally{worker=null;}
    });
    worker.unref();
  }
  return {
    start:()=>schedule(0),
    get info(){return index?.info;},
    get:id=>index?.get(id),
    identify:(item,extra)=>index?.identify(item,extra),
    ambiguous:item=>index?.ambiguous(item),
    link(items,metadata){
      links=index?.link(items,metadata)??[];
      reader?.link(links);
    },
    popular:(kind,limit)=>index?.page(kind,'',0,limit,'popular'),
    // Combine exact matches, existing service results and further matches
    // without pulling millions of objects into the application heap.
    async search(options,servicePage,lookup){
      if(!index||(options.provider??'all')!=='all')return servicePage;
      if(!reader){reader=searchWorker(file);reader.link(links);}
      const term=fold(options.q??''),kind=options.kind??'all';
      const {offset,limit}=servicePage;
      if(!term&&options.popular===true){
        const page=await reader.page(kind,'',offset,limit,'popular');
        return {...page,offset,limit,results:page.results.map(index.mapped)};
      }
      const exact=term?await reader.page(kind,term,offset,limit,'exact'):{total:0,results:[]};
      const skip=Math.max(0,offset-exact.total);
      const base=skip>=servicePage.total?[]:(skip===offset?servicePage:lookup(skip)).results;
      const tail=await reader.page(kind,term,Math.max(0,skip-servicePage.total),
        Math.max(0,limit-exact.results.length-base.length),'rest');
      return {...servicePage,total:exact.total+servicePage.total+tail.total,
        results:[...exact.results,...base,...tail.results].slice(0,limit)};
    },
    close(){closed=true;clearTimeout(timer);index?.close();return Promise.all([worker?.terminate(),reader?.close()]);}
  };
}
