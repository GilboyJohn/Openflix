import {tv} from './ui.js';
export function enableRemote(back) {
  window.openflixBack=()=>{
    const d=[...document.querySelectorAll('dialog[open]')].pop();
    if (d) {d.close();return true;}
    return back();
  };
  document.addEventListener('keydown',e=>{
    const active=document.activeElement;
    const layer=[...document.querySelectorAll('dialog[open]')].pop()||document.querySelector('#root');
    const video=layer.querySelector('video[controls]');
    const key=({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',10009:'Back',13:'Enter'})[e.keyCode]||e.key;
    if(key==='Escape'&&layer.matches('dialog[open]')&&!tv)return;
    if(key==='Back'||key==='Escape'){
      if(document.fullscreenElement)return;
      if(window.openflixBack())e.preventDefault();
      return;
    }
    if(tv&&/^\d$/.test(key)&&layer.querySelector('.pad')&&!active.matches('input[type=text]')){
      const pin=layer.querySelector('[name=pin]');
      pin.value+=key;pin.dispatchEvent(new Event('input'));e.preventDefault();return;
    }
    if(video && (tv||!active.matches('button'))){
      if(['MediaPlayPause','MediaPlay','MediaPause',' ','Enter'].includes(key)&&!active.matches('button')) {
        e.preventDefault();
        if(key==='MediaPlay'||(key!=='MediaPause'&&video.paused)) video.play().catch(()=>{});else video.pause();
        return;
      }
      if(['ArrowLeft','ArrowRight'].includes(key)&&!active.matches('button')&&Number.isFinite(video.duration)){
        e.preventDefault();video.currentTime=Math.min(video.duration,Math.max(0,video.currentTime+(key==='ArrowLeft'?-10:10)));return;
      }
    }
    if(!/^Arrow/.test(key)||e.metaKey||e.altKey||e.ctrlKey||e.shiftKey)return;
    const horiz=key==='ArrowLeft'||key==='ArrowRight';
    if(active.matches('input:not([readonly])')&&horiz)return;
    // Large differences in TV control sizes make pure distance scoring skip
    // the menu or land on a preview control instead of the next row.
    if(tv&&layer.id==='root'){
      const entry=active.closest('.tv-entry');
      const header=active.closest('.browse'),feature=layer.querySelector('.home .hero');
      let next;
      if(entry){
        if(active.matches('.help')&&key==='ArrowDown')next=entry.querySelector('.google-button');
        if(active.matches('.google-button')&&key==='ArrowUp')next=entry.querySelector('.help');
        if(active.matches('.google-button')&&key==='ArrowLeft')next=entry.querySelector('.action');
        if(active.matches('.help')&&key==='ArrowLeft')next=entry.querySelector('.key:nth-child(6)');
        if(key==='ArrowRight'&&active.matches('.key:nth-child(3n),.action'))next=entry.querySelector('.help');
        if(key==='ArrowDown'&&active.matches('.key:nth-child(n+10)'))next=entry.querySelector('.action');
        if(key==='ArrowUp'&&active.matches('.action'))next=entry.querySelector('.key:nth-child(11)');
      }else if(header&&horiz){
        const buttons=[...header.querySelectorAll('button')].filter(b=>b.getClientRects().length);
        next=buttons[buttons.indexOf(active)+(key==='ArrowLeft'?-1:1)];
        if(!next)return;
      }else if(feature){
        const firstRow=layer.querySelector('.home .shelves .shelf');
        if(header&&key==='ArrowDown')next=feature.querySelector('.primary');
        if(active.closest('.hero .actions')&&key==='ArrowUp')next=layer.querySelector('.browse [aria-current]');
        if(active.closest('.hero .actions')&&key==='ArrowDown')next=firstRow?.querySelector('.tile');
        if(key==='ArrowUp'&&firstRow?.contains(active))next=feature.querySelector('.primary');
        if(active.matches('.hero .secondary')&&key==='ArrowRight')next=feature.querySelector('.preview-buttons button');
        if(active.closest('.hero .preview-buttons')&&key==='ArrowDown')next=feature.querySelector('.secondary');
      }
      if(next){
        e.preventDefault();
        next.focus({preventScroll:true});
        if(next.closest('.hero,.browse'))window.scrollTo(0,0);
        else next.scrollIntoView({block:'nearest',inline:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
        return;
      }
    }
    const choices=[...layer.querySelectorAll('button:not(:disabled),a[href],input:not([readonly]),video[controls]')]
      .filter(n=>n.getClientRects().length);
    if(!choices.length)return;
    const origin=active.getBoundingClientRect();
    const dir=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
    let best,score=Infinity;
    if(!choices.includes(active)) best=choices[0];
    else for(const n of choices){
      if(n===active)continue;
      const r=n.getBoundingClientRect();
      if(!horiz && (r.right<0||r.left>innerWidth))continue;
      const dx=r.left+r.width/2-origin.left-origin.width/2,dy=r.top+r.height/2-origin.top-origin.height/2;
      const forward=dir*(horiz?dx:dy),cross=Math.abs(horiz?dy:dx);
      if(forward<4)continue;
      const cost=forward+cross*2.6;
      if(cost<score){best=n;score=cost;}
    }
    if(best) {
      e.preventDefault();best.focus({preventScroll:true});
      best.scrollIntoView({inline:'nearest',block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }
  });
}
