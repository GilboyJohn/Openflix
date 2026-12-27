// An isolated local screening room. No account, network share or downloads required.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const scenes = [
  ['Stillwater', 'A silver moon rises over a lake in the high country.', '092447 32a7ac ffe0a1 287485 061827'],
  ['Ember Coast', 'The last light of summer catches the cliffs above the bay.', '49194d f96248 fff2b7 96304e 170f2c'],
  ['Midnight Sound', 'Stars come out above a quiet inlet in the north.', '071333 405ab1 c0f7ff 363e80 0d1431'],
  ['Sage Valley', 'Morning mist settles between forested slopes.', '075062 b0e2ab fffad1 39897c 082837'],
  ['Violet Hour', 'A line of islands drifts into shadow at dusk.', '361366 f694a6 ffeada 824893 210f3d'],
  ['Sandstone', 'Desert ridges surround a mirror of still water.', '353579 ffb654 fff6c2 ce6145 3b1633'],
  ['First Frost', 'Pale light returns to the mountains after the first freeze.', '244277 a3ceea fffcff 738ba6 101b38']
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

// Paint an original panorama in RGB. The camera travels one pixel per frame.
// The same frame supplies both the cover and the opening shot of the film.
function panorama(palette,seed){
  const [sky,light,sun,far,near]=palette.split(' ').map(hex=>Buffer.from(hex,'hex'));
  const width=1520,height=720,horizon=462;
  const frame=Buffer.alloc(width*height*3);
  const blend=(a,b,t)=>a.map((c,i)=>c*(1-t)+b[i]*t);
  const pos=(x,y)=>3*(y*width+x);
  const cx=845+(seed*173)%310, cy=168+(seed*47)%83, r=74+(seed*29)%41;
  for(let y=0;y<horizon;y++){
    const color=blend(sky,light,y/horizon);
    frame.fill(color,pos(0,y),pos(0,y+1));
    if(Math.abs(y-cy)<=r){
      const d=Math.round(Math.sqrt(r*r-(y-cy)**2));
      frame.fill(sun,pos(cx-d,y),pos(cx+d+1,y));
    }
  }
  for(let i=1;i<200;i++){
    const x=(i*347+seed)%width,y=(i*i*17+seed*i)%220;
    if((x-cx)**2+(y-cy)**2>r*r)frame.set(blend(sky,sun,0.4+(i%5)/10),pos(x,y));
  }
  for(let layer=0;layer<5;layer++){
    const color=blend(far,near,layer/4);
    const phase=seed+layer*2;
    const wave=x=>Math.sin(x+phase);
    for(let x=0;x<width;x++){
      const ridge=306+layer*34+60*wave(x/175)+33*wave(x/69)+17*wave(x/29)+6*wave(x/7)+2*wave(x/2);
      for(let y=Math.floor(ridge);y<horizon;y++)frame.set(color,pos(x,y));
    }
  }
  // Mirror the peaks and break up the reflection in progressively wider ripples.
  for(let y=horizon;y<height;y++){
    const depth=y-horizon;
    const offset=Math.round(12*Math.sin(y*3)+depth*0.15*Math.sin(y*0.51));
    const row=Math.round(horizon-1-depth*1.56);
    const tint=0.72-depth/610;
    for(let x=0;x<width;x++){
      const start=pos((width+x+offset)%width,row),end=pos(x,y);
      for(let c=0;c<3;c++)frame[end+c]=frame[start+c]*tint+near[c]*(1-tint);
    }
  }
  return Buffer.concat([Buffer.from('P6\n'+width+' '+height+'\n255\n'),frame]);
}

async function films(home,tool,signal){
  const art=join(home,'art'), previews=join(home,'previews');
  await mkdir(art);
  await mkdir(previews);
  const input=join(home,'frame.ppm');
  const env={};
  for(const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR'])if(process.env[key])env[key]=process.env[key];
  const titles=[];
  for(const [i,[title,description,palette]] of scenes.entries()){
    signal?.throwIfAborted();
    const id='landscape-'+i, source=join(home,id+'.mp4');
    await writeFile(input,panorama(palette,i));
    await run(tool,[
      '-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file',
      '-filter_threads','2','-framerate','20','-i',input,
      '-vf','crop=1280:720:0:0','-frames:v','1','-threads','1','-update','1',join(art,id+'.jpg'),
      '-vf','format=yuv420p,loop=loop=239:size=1:start=0,crop=1280:720:n:0:exact=1',
      '-frames:v','240','-an','-c:v','libx264',
      '-preset','ultrafast','-crf','20','-threads','2','-movflags','+faststart',source
    ],{env,signal,cwd:dirname(tool),windowsHide:true,timeout:60000});
    await copyFile(source,join(previews,id+'.mp4'));
    titles.push({id,title,description,year:2026,genre:'Animation',art:'/art/'+id+'.jpg',height:720,source});
  }
  for(const film of titles)film.collection='Landscapes';
  const episodes=titles.splice(-2).map((film,i)=>({...film,season:1,episode:i+1}));
  titles.push({id:'horizons',title:'Horizons',description:'Two episodes, from desert gold to winter blue.',
    year:2026,genre:'Animation',art:episodes[0].art,limitedSeries:true,episodes});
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
    const library=await films(home,tool,signal);
    app=await createApp({home,library,origin:null});
    await new Promise((resolve,reject)=>{
      app.server.once('error',reject);
      app.server.listen(0,'127.0.0.1',resolve);
    });
    signal?.throwIfAborted();
    return {app,url:'http://127.0.0.1:'+app.server.address().port,close};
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
      console.log('Drawing seven silent landscapes with FFmpeg…');
      demo=await startDemo(stop.signal);
      console.log('\nOpen '+demo.url+'\nOne-time owner PIN (valid for 15 minutes)\n\n  '+demo.app.store.setup()+
        '\n\nCreate a profile to start watching. Ctrl+C stops the demo and clears its temporary server data.');
      await new Promise(resolve=>stop.signal.addEventListener('abort',resolve,{once:true}));
    }catch(error){
      if(!stop.signal.aborted){
        console.error(error.stderr?'FFmpeg could not render the demo. Check support for libx264 and MJPEG.':error.message);
        process.exitCode=1;
      }
    }finally{await demo?.close();}
  }
}
