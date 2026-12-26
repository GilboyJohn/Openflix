import {el,box,btn,icon,modal} from './ui.js';

function stamp(seconds){
  const h=Math.floor(seconds/3600);
  const pad=n=>String(n).padStart(2,'0');
  return (h?h+':':'')+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
}

// Keep the original player and its selected track. No second media request,
// server-side copy, access to the offline store or microphone is needed.
export function openMoment(player,video,name,note){
  if(!player.open||video.hasAttribute('data-moment-position'))return;
  const total=Math.floor(video.duration);
  if(!Number.isFinite(total)||total<1||video.error){
    note('Play the video before choosing a clip.');return;
  }
  const position=video.currentTime,rate=video.playbackRate,resume=!video.paused;
  const source=video.currentSrc;
  const canSave=!player.classList.contains('download-player')&&!video.mediaKeys&&
    source.startsWith(location.origin+'/media/')&&typeof video.captureStream==='function'&&
    typeof MediaRecorder==='function'&&'download' in HTMLAnchorElement.prototype&&
    !/\bAndroid\b[^)]*;\s*wv\b/i.test(navigator.userAgent);
  video.dataset.momentPosition=String(position);
  video.pause();
  const dialog=modal('Clip','moment',dismiss);
  const status=el('div',{cls:'moment-status',role:'status'});
  const replay=btn('Replay clip',()=>run(false),'primary',icon('play'),'Replay');
  const save=btn('Record clip',()=>run(true),'secondary');
  save.hidden=!canSave;
  const download=el('a',{cls:'primary',hidden:true},'Download clip');
  const stop=btn('Stop',()=>finish(false),'secondary');
  const progress=el('progress',{'aria-label':'Clip playback'});
  const bar=box('moment-bar',progress,stop);
  bar.hidden=true;
  let running=false,frame=0,recorder,stream,file,deadline,attempt=0;
  const length=Math.min(total,15);
  const at=Math.min(total-length,Math.max(0,Math.floor(position-length/2)));
  const start=field('Start',0,total-1,at);
  const duration=field('Length',1,Math.min(60,total-at),length);
  const edit=box('moment-edit',start.row,duration.row,box('moment-actions',replay,save,download),status);
  dialog.append(edit,bar);
  update();

  function field(label,min,max,value){
    const display=el('span');
    const range=el('input',{type:'range',min,max,step:1,value,'aria-label':label,oninput:update});
    const adjust=delta=>{range.valueAsNumber+=delta;update();};
    const minus=btn(label+' minus one second',()=>adjust(-1),'','−');
    const plus=btn(label+' plus one second',()=>adjust(1),'','+');
    const row=box('moment-field',box('moment-value',label,display),minus,range,plus);
    function sync(){
      const time=range.valueAsNumber;
      display.textContent=stamp(time);
      range.setAttribute('aria-valuetext',display.textContent);
      minus.disabled=time<=min;
      plus.disabled=time>=Number(range.max);
      range.disabled=min===Number(range.max);
    }
    return {row,range,sync};
  }
  function discard(){
    if(file)URL.revokeObjectURL(file);
    file=null;download.hidden=true;download.removeAttribute('href');
  }
  function update(){
    discard();
    duration.range.max=String(Math.min(60,total-start.range.valueAsNumber));
    start.sync();duration.sync();
    save.hidden=!canSave;
    status.textContent='';
  }
  function record(){
    stream=video.captureStream();
    if(!stream.getVideoTracks().length)throw Error();
    const writer=new MediaRecorder(stream,{videoBitsPerSecond:3000000});
    const chunks=[];
    recorder=writer;
    writer.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    writer.onerror=()=>fail();
    writer.onstop=()=>{
      if(!dialog.open||recorder!==writer)return;
      recorder=null;
      if(!chunks.length){fail();return;}
      const type=chunks[0].type||writer.mimeType;
      const ext=type.startsWith('video/mp4')?'mp4':'webm';
      const title=name.replace(/[^\p{L}\p{N} _-]+/gu,'').trim().slice(0,70)||'Openflix';
      file=URL.createObjectURL(new Blob(chunks,{type}));
      download.href=file;
      download.download=title+'-'+start.range.value+'s.'+ext;
      download.hidden=false;
      status.textContent='Clip ready.';
      finish(false);
      download.focus({preventScroll:true});
    };
    writer.start();
  }
  function run(exporting){
    if(running||!dialog.open)return;
    if(source!==video.currentSrc){dialog.close();return;}
    running=true;
    status.textContent='';
    edit.hidden=true;bar.hidden=false;
    dialog.classList.add('moment-playing');
    player.classList.add('moment-open');
    stop.focus({preventScroll:true});
    const from=start.range.valueAsNumber,id=++attempt;
    progress.max=duration.range.valueAsNumber;progress.value=0;
    function tick(){
      if(!running||attempt!==id)return;
      if(!video.seeking)progress.value=video.currentTime-from;
      if(progress.value>=progress.max){finish(true);return;}
      frame=requestAnimationFrame(tick);
    }
    function begin(){
      if(!dialog.open||!running||attempt!==id)return;
      try{if(exporting)record();}catch{fail();return;}
      tick();
    }
    try{
      video.playbackRate=1;
      video.currentTime=from;
      deadline=setTimeout(fail,90000);
      video.play().then(begin,()=>{if(attempt===id)fail();});
    }catch{fail();}
  }
  function fail(){
    if(!running)return;
    const capturing=!!stream;
    finish(false);
    status.textContent=capturing?'This browser couldn’t record the clip.':'Couldn’t play this clip. Try again.';
    if(capturing)save.hidden=true;
  }
  function finish(complete){
    if(!running)return;
    cancelAnimationFrame(frame);clearTimeout(deadline);
    if(recorder&&complete){
      if(recorder.state!=='inactive')recorder.stop();
      video.pause();
      deadline=setTimeout(fail,5000);
      return;
    }
    running=false;
    if(recorder){
      recorder.onstop=recorder.ondataavailable=recorder.onerror=null;
      if(recorder.state!=='inactive')recorder.stop();
      recorder=null;
    }
    stream?.getTracks().forEach(track=>track.stop());stream=null;
    if(player.open)video.pause();
    dialog.classList.remove('moment-playing');
    player.classList.remove('moment-open');
    bar.hidden=true;edit.hidden=false;
    if(dialog.open)replay.focus({preventScroll:true});
  }
  function ended(e){
    if(running){e.stopImmediatePropagation();finish(true);}
  }
  function close(){if(dialog.open)dialog.close();}
  function background(){if(document.hidden)finish(false);}
  function dismiss(){
    finish(false);discard();
    player.removeEventListener('close',close);
    document.removeEventListener('visibilitychange',background);
    video.removeEventListener('emptied',close);
    video.removeEventListener('error',close);
    video.removeEventListener('ended',ended,true);
    delete video.dataset.momentPosition;
    if(!player.open||video.currentSrc!==source||video.error)return;
    video.playbackRate=rate;
    if(video.currentTime!==position)video.currentTime=position;
    if(resume&&!document.hidden)video.play().catch(()=>note('Press Play to continue.'));
  }
  player.addEventListener('close',close);
  document.addEventListener('visibilitychange',background);
  video.addEventListener('emptied',close);
  video.addEventListener('error',close);
  video.addEventListener('ended',ended,true);
}
