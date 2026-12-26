import {createHash} from 'node:crypto';
import {chmodSync,closeSync,lstatSync,openSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const day=86400000, freshFor=30*day, retainFor=90*day;
const digest=key=>createHash('sha256').update(key).digest();
const empty=()=>({count:0,bytes:0});

// The same format checks apply before saving and after reading from disk.
export function validImage(file){
  const {type,data}=file??{};
  if(!Buffer.isBuffer(data)||data.length<12||data.length>1250000)return false;
  return type==='image/jpeg'&&data.readUIntBE(0,3)===0xffd8ff||
    type==='image/png'&&data.toString('hex',0,8)==='89504e470d0a1a0a'||
    type==='image/webp'&&data.toString('latin1',0,4)==='RIFF'&&data.toString('latin1',8,12)==='WEBP';
}

// The application creates the private data directory before opening this
// disposable database. Neither provider URLs nor viewer information go on disk.
export function openArtStore(home,{now=Date.now,maxBytes=512*1024**2}={}){
  let db,lookup,touch,remove,save,expiry,totals,oldest,clock;
  function close(){
    try{db?.close();}catch{/* Cache failure must not prevent shutdown. */}
    db=undefined;
  }
  function prune(time){
    expiry.run(time-retainFor);
    let {bytes,count}=totals.get();
    while(bytes>maxBytes||count>50000){
      const row=oldest.get();
      remove.run(row.id);
      bytes-=row.size;count--;
    }
  }
  try{
    if(!Number.isSafeInteger(maxBytes)||maxBytes<12||!lstatSync(home).isDirectory())throw Error('Cache unavailable');
    const path=join(home,'artwork.sqlite');
    for(const suffix of ['','-wal','-shm','-journal']){
      const stat=lstatSync(path+suffix,{throwIfNoEntry:false});
      if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error('Unsafe cache path');
      if(!stat&&!suffix)closeSync(openSync(path,'wx',0o600));
      if(stat&&process.platform!=='win32'&&(stat.mode&0o077))chmodSync(path+suffix,0o600);
    }
    db=new DatabaseSync(path);
    db.exec(`
      PRAGMA trusted_schema=OFF;
      PRAGMA busy_timeout=100;
      PRAGMA auto_vacuum=FULL;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS images(
        id BLOB PRIMARY KEY, type TEXT NOT NULL, saved INTEGER NOT NULL,
        used INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL,
        CHECK(size=length(data) AND size BETWEEN 12 AND 1250000)) STRICT;
      CREATE INDEX IF NOT EXISTS art_age ON images(saved);
      CREATE INDEX IF NOT EXISTS art_usage ON images(used,size);
    `);
    lookup=db.prepare('SELECT saved,type,data FROM images WHERE id=? AND length(data) BETWEEN 12 AND 1250000');
    touch=db.prepare('UPDATE images SET used=? WHERE id=?');
    remove=db.prepare('DELETE FROM images WHERE id=?');
    save=db.prepare('INSERT OR REPLACE INTO images(id,type,saved,used,size,data) VALUES (?,?,?,?,?,?)');
    expiry=db.prepare('DELETE FROM images WHERE saved<=?');
    // The usage index covers the byte count without reading the image blobs.
    totals=db.prepare('SELECT COUNT(*) AS count,COALESCE(SUM(size),0) AS bytes FROM images INDEXED BY art_usage');
    oldest=db.prepare('SELECT id,size FROM images ORDER BY used LIMIT 1');
    prune(now());
    clock=db.prepare('SELECT COALESCE(MAX(used),0) AS last FROM images').get().last;
  }catch{close();}

  function get(key){
    if(!db)return;
    try{
      const id=digest(key),row=lookup.get(id);
      if(!row)return;
      const age=now()-row.saved;
      const file={type:row.type,data:Buffer.from(row.data.buffer,row.data.byteOffset,row.data.byteLength),fresh:age<freshFor};
      if(age<0||age>=retainFor||!validImage(file)){remove.run(id);return;}
      // A busy writer must not turn an otherwise valid disk hit into a fetch.
      try{touch.run(++clock,id);}catch{/* Eviction order is best effort. */}
      return file;
    }catch{return undefined;}
  }
  function put(key,file){
    if(!db||!validImage(file)||file.data.length>maxBytes)return false;
    try{
      const time=now(),id=digest(key);
      db.exec('BEGIN IMMEDIATE');
      save.run(id,file.type,time,++clock,file.data.length,file.data);
      prune(time);
      db.exec('COMMIT');
      return true;
    }catch{
      try{if(db.isTransaction)db.exec('ROLLBACK');}catch{close();}
      return false;
    }
  }
  function stats(){
    if(!db)return empty();
    try{
      expiry.run(now()-retainFor);
      const {count,bytes}=totals.get();
      return {count,bytes};
    }catch{return empty();}
  }
  return {get,put,stats,close};
}
