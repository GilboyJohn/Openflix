import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, realpath, readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { parseMedia } from './filenames.mjs';
import { ffmpegAvailable } from './transcode.mjs';

const formats = new Set(['.mp4','.mkv','.avi','.webm','.mov','.m4v']);
const key = (...parts) => 'drive-'+createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,28);
const same = (a,b) => relative(a,b)==='';
const contains = (root,file) => {
  const rel=relative(root,file);
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep);
};
const configPath=home=>join(home,'folders.json');
const snapshotPath=home=>join(home,'folder-index.json');
const choicesPath=home=>join(home,'source-settings.json');
const scans=new Map();
const states=new Map();

function checkRoot(home,path,others){
  if(typeof path!=='string'||!isAbsolute(path)||path.includes('\0')||
      (process.platform==='win32'&&(/^\\\\[?.]\\/.test(path)||/^\\\\[^\\]*@/.test(path))))
    throw Error('Use the full path to a dedicated media folder.');
  const root=resolve(path);
  if(same(root,parse(root).root))throw Error('Choose a dedicated folder, without shortcuts or links.');
  if(contains(root,home)||contains(home,root)||others.some(r=>contains(root,r)||contains(r,root)))
    throw Error('Choose a separate folder outside the server data and existing library folders.');
  return root;
}

async function json(path,fallback) {
  try {return JSON.parse(await readFile(path,'utf8'));}
  catch(err){if(err.code==='ENOENT')return fallback;throw err;}
}
async function atomic(path,data) {
  const tmp=path+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'});
    await rename(tmp,path);
  } finally {await unlink(tmp).catch(()=>{});}
}

export async function folders(home){
  const paths=await json(configPath(home),[]);
  if(!Array.isArray(paths))throw Error('Invalid private library folder list.');
  return paths.map((path,i)=>checkRoot(home,path,paths.slice(0,i)));
}

// Only the operator at the host can grant access to a directory. Browser
// settings can select a subset and store a display name, never a new path.
function approved(home,registered){
  let paths;
  try{paths=JSON.parse(process.env.OPENFLIX_MEDIA_ROOTS||'[]');}catch{}
  if(!Array.isArray(paths))throw Error('OPENFLIX_MEDIA_ROOTS must be a JSON array of absolute folder paths.');
  const roots=[...registered];
  for(const path of paths)roots.push(checkRoot(home,path,roots));
  return roots;
}
export async function sourceRecords(home){
  const registered=await folders(home);
  const settings=await json(choicesPath(home),{});
  return approved(home,registered).map((root,i)=>{
    const id=key(root);
    const saved=settings[id];
    const mode=saved?.mode??(i<registered.length?'enabled':'available');
    const last=states.get(home)?.get(root);
    return {root,id,mode,name:saved?.name||basename(root),files:last?.files??0,
      state:mode==='enabled'&&last?.offline?'offline':mode};
  });
}
export async function saveSource(home,record){
  const settings=await json(choicesPath(home),{});
  settings[record.id]={mode:record.mode,name:record.name};
  await mkdir(home,{recursive:true,mode:0o700});
  await atomic(choicesPath(home),settings);
}
export async function setFolder(home,path,add=true) {
  if(typeof path!=='string'||!isAbsolute(path))throw Error('Use the full path to a dedicated media folder.');
  const roots=await folders(home);
  if(add){
    const root=checkRoot(home,path,approved(home,roots));
    const p=await realpath(root);
    if(!(await lstat(p)).isDirectory() || !same(root,p))
      throw Error('Choose a dedicated folder, without shortcuts or links.');
    roots.push(p);
  } else {
    const i=roots.findIndex(r=>same(r,path));
    if(i<0)throw Error('That folder is not in the library.');
    roots.splice(i,1);
  }
  await mkdir(home,{recursive:true,mode:0o700});
  if(add){
    const settings=await json(choicesPath(home),{});
    const id=key(roots.at(-1));
    if(settings[id]){delete settings[id];await atomic(choicesPath(home),settings);}
  }
  await atomic(configPath(home),roots);
  return roots;
}

// Enumerate names and filesystem metadata. Never read a movie header, run
// ffprobe, copy a video or generate a thumbnail while indexing cloud files.
async function enumerate(root) {
  if(!same(root,await realpath(root))||!(await lstat(root)).isDirectory())throw Error('Media folder is no longer available.');
  const files=[];
  const pending=[root];
  while(pending.length){
    const dir=pending.pop();
    if(!same(dir,await realpath(dir))||!contains(root,dir))continue;
    const entries=await readdir(dir,{withFileTypes:true});
    for(const entry of entries){
      if(entry.name.startsWith('.')||entry.name.startsWith('~')||entry.isSymbolicLink())continue;
      const path=join(dir,entry.name);
      if(entry.isDirectory()){pending.push(path);continue;}
      if(!entry.isFile()||!formats.has(extname(path).toLowerCase()))continue;
      const name=relative(root,path);
      const file=await lstat(path);
      if(!file.isFile()||file.nlink!==1||file.size<12)continue;
      files.push({name,version:file.size+':'+file.mtimeMs});
    }
  }
  return files.sort((a,b)=>a.name.localeCompare(b.name));
}

export function organize(snapshots,convert) {
  const shows=new Map(), titles=[];
  const counts={movies:0,series:0,episodes:0,skipped:0,needsConverter:0,duplicates:0};
  for(const {root,files} of snapshots){
    for(const {name,version} of files){
      if(typeof name!=='string'||isAbsolute(name)||!contains(root,resolve(root,name)))continue;
      if(!convert && extname(name).toLowerCase()!=='.mp4'){counts.needsConverter++;continue;}
      const parsed=parseMedia(name,basename(root));
      if(!parsed){counts.skipped++;continue;}
      const {title,year,season,episode,episodeTitle,imdb,wikidata,tmdbId}=parsed;
      const media={id:key(root,name),source:join(root,name),root,version};
      const card={title,year,imdb,wikidata,tmdbId,genre:'',description:'',fromFolder:true};
      if(season===undefined){
        titles.push({...card,...media});counts.movies++;continue;
      }
      const id=key('show',imdb||wikidata||(tmdbId?'db-s-'+tmdbId:[title.toLowerCase(),year||null]));
      if(!shows.has(id)){
        const show={...card,id,episodes:[]};
        shows.set(id,show);titles.push(show);counts.series++;
      }
      const show=shows.get(id);
      if(show.episodes.some(e=>e.season===season && e.episode===episode)){counts.duplicates++;continue;}
      show.episodes.push({...media,season,episode,title:episodeTitle||'Episode '+episode});counts.episodes++;
    }
  }
  for(const show of shows.values())show.episodes.sort((a,b)=>a.season-b.season||a.episode-b.episode);
  return {titles,counts};
}

// A sleeping NAS must not hold the other folders hostage. Keep just one
// outstanding enumeration per root and collect a late result on the next scan.
async function scanRoot(root){
  let work=scans.get(root);
  if(!work){
    work=enumerate(root).catch(()=>null);
    scans.set(root,work);
  }
  let timeout;
  const deadline=new Promise(resolve=>{timeout=setTimeout(()=>resolve(undefined),8000);});
  const result=await Promise.race([work,deadline]);
  clearTimeout(timeout);
  if(result!==undefined&&work===scans.get(root))scans.delete(root);
  return result;
}

export async function scanFolders(home,{persist=false}={}) {
  const roots=(await sourceRecords(home)).filter(r=>r.mode==='enabled').map(r=>r.root);
  const previous=await json(snapshotPath(home),[]);
  const status=new Map();
  let offline=0;
  const snapshots=(await Promise.all(roots.map(async root=>{
    const files=await scanRoot(root);
    const item=files?{root,files}:previous.find(r=>r.root===root);
    status.set(root,{offline:!files,files:item?.files.length??0});
    if(!files)offline++;
    return item;
  }))).filter(Boolean);
  states.set(home,status);
  const changed=JSON.stringify(snapshots)!==JSON.stringify(previous);
  if(persist&&changed)await atomic(snapshotPath(home),snapshots);
  const convert=snapshots.some(r=>r.files.some(f=>extname(f.name).toLowerCase()!=='.mp4')) && await ffmpegAvailable();
  const {titles,counts}=organize(snapshots,convert);
  return {titles,counts:{...counts,folders:roots.length,offline}};
}
