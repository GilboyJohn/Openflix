// An isolated local screening room. No account, network share or downloads required.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
// Keep the artwork and credits with the source. All paths below are fixed
// package assets. See demo-stills/README.md for sources and license links.
const studio='(CC) Blender Foundation | studio.blender.org';
const films=[
  {id:'spring',title:'Spring',year:2019,director:'Andy Goralczyk',
    description:'A shepherd and her dog wake ancient spirits in a frozen valley.',
    credit:'© Blender Foundation | cloud.blender.org/spring',license:'4.0'},
  {id:'wing-it',title:'Wing It!',year:2023,director:'Rik Schutte',
    description:'An engineer and a would-be pilot take an accidental trip into space.',credit:studio,license:'4.0'},
  {id:'coffee-run',title:'Coffee Run',year:2020,director:'Hjalti Hjálmarsson',
    description:'A cup of coffee sends a woman racing through memories of a past relationship.',credit:studio,license:'4.0'},
  {id:'singularity',title:'Singularity',year:2026,director:'Andy Goralczyk',
    description:'A tiny creature loses its icy home and finds shelter among glowing strangers.',credit:studio,license:'4.0'},
  {id:'glass-half',title:'Glass Half',year:2015,director:'Beorn Leonard',
    description:'Two art critics see the same exhibits in very different ways.',credit:studio,license:'3.0'}
];
const episodes=[
  {id:'llama-drama',title:'Llama Drama',episode:1,
    description:'Koro the llama tries to cross a busy road.',
    credit:'Pablo Vazquez, Beorn Leonard, Francesco Siddi',license:'3.0'},
  {id:'gran-dillama',title:'Gran Dillama',episode:2,
    description:'Koro spots greener grass on the other side of a fence.',
    credit:'Francesco Siddi, Pablo Vazquez',license:'3.0'}
];

async function ffmpeg(){
  const binary = process.platform==='win32'?'ffmpeg.exe':'ffmpeg';
  const configured = process.env.OPENFLIX_FFMPEG;
  const paths = configured ? [configured] : (process.env.PATH||'').split(delimiter)
    .filter(isAbsolute).map(dir=>join(dir,binary));
  for(const path of paths){
    if(!isAbsolute(path)||(process.platform==='win32'&&!/\.exe$/i.test(path)))continue;
    try{
      const tool=await realpath(path);
      await access(tool,constants.X_OK);
      if((await stat(tool)).isFile())return tool;
    }catch{ /* Skip unavailable directories in PATH. */ }
  }
  throw Error('Install FFmpeg with libx264 on your PATH or set OPENFLIX_FFMPEG to its absolute executable path.');
}

// These are 12-second still cards. Keep both playback and preview silent.
// Copy each original so the media server only reads its temporary library.
async function samples(home,tool,signal){
  const art=join(home,'art'),previews=join(home,'previews');
  await mkdir(art);
  await mkdir(previews);
  const env={};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR'])if(process.env[key])env[key]=process.env[key];
  async function sample(item){
    signal?.throwIfAborted();
    const {id,title,description,credit,license,...details}=item;
    const name=id+(item.episode?'.png':'.webp');
    const input=join(art,name),source=join(home,id+'.mp4');
    await copyFile(new URL('./demo-stills/'+name,import.meta.url),input);
    const attribution=credit+' | CC BY '+license+' | https://creativecommons.org/licenses/by/'+license+'/';
    await run(tool,[
      '-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file',
      '-filter_threads','2','-f','image2','-pattern_type','none','-framerate','20','-i',input,
      '-map','0:v:0','-map_metadata','-1','-an',
      '-vf','scale=1280:720,format=yuv420p,loop=loop=239:size=1:start=0',
      '-frames:v','240','-c:v','libx264','-preset','ultrafast','-crf','20','-threads','2',
      '-metadata','title='+title+' (silent still sample)','-metadata','copyright='+attribution,
      '-movflags','+faststart',source
    ],{env,signal,cwd:dirname(tool),windowsHide:true,timeout:60000});
    await copyFile(source,join(previews,id+'.mp4'));
    return {id,title,...details,description:description+' Play a 12-second silent still.',
      credit:attribution,genre:'Animation',art:'/art/'+name,height:720,source};
  }
  const titles=[],season=[];
  for(const film of films)titles.push({...await sample(film),collection:'Blender Open Movies'});
  for(const episode of episodes)season.push({...await sample(episode),season:1});
  titles.push({id:'caminandes',title:'Caminandes',year:2013,genre:'Animation',
    description:'Follow Koro across Patagonia. Each of the first two episodes is a 12-second silent still sample.',
    creators:['Pablo Vazquez','Beorn Leonard','Francesco Siddi'],
    art:season[1].art,credit:season[1].credit,episodes:season});
  return titles;
}
export async function startDemo(signal){
  const tool=await ffmpeg();
  const home=await realpath(await mkdtemp(join(tmpdir(),'openflix-demo-')));
  // Source approvals come from the process environment on every rescan.
  // Keep the demo in its own process, even when scripting a local preview.
  const roots=process.env.OPENFLIX_MEDIA_ROOTS;
  delete process.env.OPENFLIX_MEDIA_ROOTS;
  let app,closing;
  function close(){
    return closing??=(async()=>{
      try{await app?.close();}
      finally{
        if(roots!==undefined)process.env.OPENFLIX_MEDIA_ROOTS=roots;
        await rm(home,{recursive:true,force:true,maxRetries:4});
      }
    })();
  }
  try{
    const {createApp}=await import('../server.mjs');
    const library=await samples(home,tool,signal);
    app=await createApp({home,library,origin:null});
    await new Promise((resolve,reject)=>{
      app.server.once('error',reject);
      app.server.listen(0,'127.0.0.1',resolve);
    });
    signal?.throwIfAborted();
    return {app,library,url:'http://127.0.0.1:'+app.server.address().port,close};
  }catch(error){
    await close();
    throw error;
  }
}

if(import.meta.main){
  if(!process.stdin.isTTY||!process.stdout.isTTY){
    console.error('Run npm run demo in an interactive terminal to display the private PIN.');
    process.exitCode=1;
  }else{
    const stop=new AbortController();
    for(const event of ['SIGINT','SIGTERM','SIGHUP'])process.once(event,()=>stop.abort());
    let demo;
    try{
      console.log('Preparing seven silent still samples with FFmpeg. Credits and licenses in tools/demo-stills/README.md.');
      demo=await startDemo(stop.signal);
      console.log('\nOpen '+demo.url+'\nOne-time owner PIN (valid for 15 minutes)\n\n  '+demo.app.store.setup()+
        '\n\nCreate a profile to start watching. Ctrl+C stops the demo and clears its temporary server data.');
      await new Promise(resolve=>stop.signal.addEventListener('abort',resolve,{once:true}));
    }catch(error){
      if(!stop.signal.aborted){
        console.error(error.stderr?'FFmpeg could not render the demo. Check support for libx264, WebP and PNG.':error.message);
        process.exitCode=1;
      }
    }finally{await demo?.close();}
  }
}
