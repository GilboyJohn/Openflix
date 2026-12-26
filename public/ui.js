const agent=navigator.userAgent;
const tvFlag=new URLSearchParams(location.search).get('tv');
export const tv=tvFlag==='1'||(tvFlag!=='0'&&(
  /smart[-_ ]?tv|smart[ -]?hub|hbbtv|web0s|webos[. /-]?tv|android[ /-]?tv|googletv|google tv|netcast|viera|bravia|\baft[a-z0-9]+\b|\bcrkey\b|\bappletv\b|\btv;|\btv\)/i.test(agent)||
  (/Tizen/i.test(agent)&&!/mobile|wearable/i.test(agent))||
  navigator.userAgentData?.formFactors?.includes('TV')===true));
document.documentElement.classList.toggle('tv',tv);
const coarse=matchMedia('(pointer: coarse)');
const hover=matchMedia('(hover: hover)');
function deviceLayout(){
  const html=document.documentElement;
  const tablet=/iPad|Tablet|PlayBook|Kindle|Silk\//i.test(agent)||
    (/Macintosh/i.test(agent)&&(navigator.maxTouchPoints>1||coarse.matches));
  const mobile=/iPhone|iPod|Android.+Mobile/i.test(agent);
  const touch=tablet||mobile||navigator.userAgentData?.mobile===true||coarse.matches||(!hover.matches&&navigator.maxTouchPoints>0);
  const short=Math.min(innerWidth,innerHeight);
  const kind=tv?'tv':tablet?'tablet':mobile?'phone':touch?(short>=600?'tablet':'phone'):'desktop';
  if(html.dataset.device!==kind)html.dataset.device=kind;
  html.classList.toggle('touch-ui',!tv&&touch);
  html.classList.toggle('can-hover',!tv&&hover.matches&&!coarse.matches);
}
deviceLayout();
for(const query of [coarse,hover]){
  if(query.addEventListener)query.addEventListener('change',deviceLayout);
  else query.addListener?.(deviceLayout);
}
window.addEventListener('resize',deviceLayout,{passive:true});
// A phone keyboard can shrink just the visual viewport. Keep PIN actions in
// the visible area without overriding browser zoom or resizing other screens.
if(!tv&&window.visualViewport){
  const viewport=window.visualViewport;
  function fitPin(){
    const surface=document.querySelector('.profile-lock[open],.gate .digits-8')?.closest('.gate,.profile-lock');
    if(!surface)return;
    if(viewport.scale===1&&viewport.height>0&&viewport.height<innerHeight-1){
      surface.style.setProperty('--pin-height',Math.floor(viewport.height)+'px');
      surface.style.setProperty('--pin-top',Math.max(0,viewport.offsetTop)+'px');
    }else{
      surface.style.removeProperty('--pin-height');
      surface.style.removeProperty('--pin-top');
    }
  }
  viewport.addEventListener('resize',fitPin);
  viewport.addEventListener('scroll',fitPin);
  document.addEventListener('focusin',e=>{if(e.target.matches('.digits input'))fitPin();});
}
export const root=document.querySelector('#root');
// Restore this browser's appearance before mounting any screen. Only known
// choices reach CSS. A custom name is text, never markup or a resource URL.
const appearanceKey='openflix.appearance.v1';
function normalizeAppearance(data){
  const pick=(key,choices)=>choices.includes(data?.[key])?data[key]:choices[0];
  return {
    name:typeof data?.name==='string'?data.name.trim().replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,24):'',
    accent:pick('accent',['lagoon','amber','orchid','sky']),
    density:pick('density',['standard','compact','large']),
    motion:pick('motion',['system','reduce']),
    opening:pick('opening',['show','skip']),
    backdrop:pick('backdrop',['peaks','plain'])
  };
}
function installationDefaults(){
  const meta=document.querySelector('meta[name="openflix-defaults"]');
  try{return normalizeAppearance(JSON.parse(meta?.content||'{}'));}
  catch{return normalizeAppearance({});}
}
const defaults=installationDefaults();
function readAppearance(){
  try{return normalizeAppearance(JSON.parse(localStorage.getItem(appearanceKey))??defaults);}
  catch{return defaults;}
}
export let appearance=readAppearance();
function renderBrand(container){
  const name=appearance.name;
  container.classList.toggle('custom-name',!!name);
  container.textContent=name||'Openflix';
  container.setAttribute('dir','auto');
}
function renderAppearance(){
  const {accent,density,motion,opening,backdrop}=appearance;
  Object.assign(document.documentElement.dataset,{accent,density,motion,opening,backdrop});
  for(const name of document.querySelectorAll('.brand .wordmark'))renderBrand(name);
}
export function saveAppearance(options){
  const clean=options?normalizeAppearance(options):defaults;
  if(options)localStorage.setItem(appearanceKey,JSON.stringify(clean));
  else localStorage.removeItem(appearanceKey);
  appearance=clean;
  renderAppearance();
}
renderAppearance();
window.addEventListener('storage',event=>{
  if(event.key!==appearanceKey&&event.key!==null)return;
  appearance=readAppearance();
  renderAppearance();
});
// The stylesheet starts the intro before the modules load. Wait only for
// its remaining time, never for the spinner or a second startup timer.
export async function finishIntro(){
  const intro=root.querySelector('.studio-intro');
  const film=intro?.getAnimations?.()[0];
  if(!film?.finished)return;
  let timer;
  function skip(){
    for(const animation of intro.parentElement?.getAnimations({subtree:true})||[]){
      if(animation.animationName?.startsWith('studio-'))animation.finish();
    }
  }
  if(document.hidden||location.pathname==='/auth/google/callback'){skip();return;}
  // Reopening the same tab or a shell update should never hold a ready
  // picker behind the intro. This flag contains no account information.
  try{
    if(sessionStorage.getItem('openflix.intro.seen')==='1'){skip();intro.remove();return;}
    sessionStorage.setItem('openflix.intro.seen','1');
  }catch{/* Preserve the first-visit experience when storage is disabled. */}
  try{
    document.addEventListener('pointerdown',skip);
    document.addEventListener('keydown',skip);
    document.addEventListener('visibilitychange',skip);
    await Promise.race([film.finished,new Promise(resolve=>{timer=setTimeout(resolve,1600);})]);
  }catch{/* Changing the system motion preference cancels the animation. */}
  finally{
    clearTimeout(timer);
    document.removeEventListener('pointerdown',skip);
    document.removeEventListener('keydown',skip);
    document.removeEventListener('visibilitychange',skip);
    intro.remove();
  }
}
export const disconnected='The media server is offline. Try again when it reconnects.';
export const noInternet='No internet connection';
export const siteUnavailable='Can’t reach Openflix. Check your connection and try again.';
export function failureText(error){
  if(navigator.onLine===false)return noInternet;
  if(error?.name==='TypeError'||!error)return siteUnavailable;
  return error.message||String(error);
}
export function connectionMessage(target,text){
  const symbol=text===noInternet?'noSignal':text===disconnected?'laptop':null;
  target.classList.toggle('connection-message',!!symbol);
  if(symbol)target.replaceChildren(icon(symbol),el('span',{},text));
  else target.textContent=text;
}
export const loadingNote=()=>el('span',{cls:'sr','aria-hidden':'true'});
export const announce=text=>{document.querySelector('#status').textContent=text;};
export function el(tag,props={},...children){
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(props)) {
    if(value==null||value===false) continue;
    if(key.startsWith('on')) node.addEventListener(key.slice(2),value);
    else node.setAttribute(key==='cls'?'class':key,value===true?'':value);
  }
  node.append(...children.flat().filter(v=>v!=null && v!==false));
  return node;
}
export const box=(cls,...children)=>el('div',{cls},...children);
export const btn=(label,fn,cls='',...children)=>el('button',{type:'button',cls,'aria-label':label,onclick:fn},...(children.length?children:[label]));
// Share the recommendation only. Never send playback links, viewer information,
// a device pairing, or the query parameters of an authentication callback.
export async function shareTitle(item){
  const title=String(item.title||'Openflix');
  const url=location.origin+'/';
  const text=title+' on Openflix';
  if(typeof navigator.share==='function'){
    try{await navigator.share({title,text,url});return;}
    catch(error){if(error.name==='AbortError')return;}
  }
  const dialog=modal('Share title','share-title');
  const field=el('textarea',{readonly:true,rows:3,'aria-label':'Recommendation'},text+'\n'+url);
  const status=el('p',{role:'status'});
  const copy=btn('Copy recommendation',async()=>{
    try{
      await navigator.clipboard.writeText(field.value);
      status.textContent='Copied.';
    }catch{
      field.focus();field.select();
      status.textContent='Use the Copy option on the selected text.';
    }
  },'primary');
  dialog.append(field,copy,status);
  copy.focus();
}
const paths={
  networkShare:'M8 11l8-5M8 13l8 5M8.5 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21.5 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21.5 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  saveDown:'M12 3v12m-5-5 5 5 5-5M2 20.5q10-1.6 20 0',
  dockHome:'M2 12q0-2.5 2-4l5.2-4a4.6 4.6 0 0 1 5.6 0L20 8q2 1.5 2 4v5a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4ZM9 16.4h6',
  dockClips:'M7 2h6q3 0 3 3v12q0 3-3 3H7q-3 0-3-3V5q0-3 3-3Zm9 5h2q3 0 3 3v9q0 3-3 3h-6M9 8l4 3-4 3Z',
  noSignal:'M2 2l20 20M2 9c.6-.6 1.3-1.1 2-1.5M8 5.6A16 16 0 0 1 22 9M5.5 12.5a10 10 0 0 1 3-1.8M13 10a10 10 0 0 1 5.5 2.5M9 16a5 5 0 0 1 4.4-1.1M12 20h.01',
  laptop:'M3 17V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11M1 17h22l-2 3H3zM10 8l4 4m-4 0 4-4',
  share:'M12 15V2m-4 4 4-4 4 4M7 10H4v12h16V10h-3',
  mute:'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6m0-6-6 6',
  sound:'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8m3-11q7 7 0 14',
  pause:'M8 4v16M16 4v16',replay:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  like:'M7 10H3v11h4Zm0 0 5-8c2 0 3 1 3 3l-1 4h5q3 0 2.5 3l-2 7q-.5 2-3 2H7',
  clips:'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM10 8l5 4-5 4Z',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1-1.5 2.4M12 17h.01',
  series:'M2 4h20v14H2ZM8 21h8',movie:'M3 8h18v13H3ZM3 8l-1-4 19-3 1 4ZM6 4l3 3m3-4 3 3m3-4 3 3',
  lock:'M7 10V7a5 5 0 0 1 10 0v3M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1M12 14v3',
  pencil:'M15 5l4 4M3 17L17 3a1.5 1.5 0 0 1 2 0l2 2a1.5 1.5 0 0 1 0 2L7 21H3v-4ZM3 17l4 4',
  arrow:'M4 12h16m-7-7 7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',
  play:'M5 3Q5 1 7 2L22 11Q23 12 22 13L7 22Q5 23 5 21Z',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7h.01',
  plus:'M4 12h16M12 4v16',close:'M5 5l14 14M5 19 19 5',check:'M3 12l6 6L21 6',
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0m-2 6 6 6',
  left:'M15 4l-8 8 8 8',right:'M9 4l8 8-8 8',down:'M5 9l7 7 7-7',
  home:'M3 10l9-8 9 8v11h-6v-7H9v7H3Z',list:'M5 3h14v18l-7-5-7 5Z',
  delete:'M2 12l7-8h13v16H9ZM12 9l6 6m-6 0 6-6',user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 6 0 0 1 16 0'
};
export function icon(id) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const p=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  p.setAttribute('d',paths[id]);
  if(id==='play') p.setAttribute('fill','currentColor');
  if(id==='pause')p.setAttribute('stroke-width','4');
  svg.append(p);return svg;
}
export function wordmark(){
  const label=el('span',{cls:'wordmark'});
  renderBrand(label);
  return el('span',{cls:'brand'},label);
}
// Native lazy loading can start dozens of images several rows and slides
// away. Let one observer narrow that window without hiding focus targets.
const pendingArt=new Map();
const artObserver=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting&&target.isConnected)continue;
    const src=pendingArt.get(target);
    pendingArt.delete(target);
    artObserver.unobserve(target);
    if(src&&target.isConnected)target.src=src;
  }
},{rootMargin:'420px 0px',scrollMargin:'0px 240px'}):null;
export function pruneArtwork(){
  for(const image of pendingArt.keys()){
    if(image.isConnected)continue;
    artObserver.unobserve(image);
    pendingArt.delete(image);
  }
}
export function loadArtwork(image,src,thumbnail){
  if(thumbnail&&src&&artObserver){
    pendingArt.set(image,src);
    artObserver.observe(image);
  }else if(src)image.src=src;
  return image;
}
export const pic=(item,lazy=false,thumbnail=false)=>loadArtwork(
  el('img',{alt:'',loading:lazy?'lazy':'eager',decoding:'async',width:1280,height:720}),item.art,thumbnail);
export {avatar} from './avatars.js';
export function modal(title,cls='',after) {
  const heading=el('h2',{id:'d'+(++modal.n)},title);
  const d=el('dialog',{cls,'aria-labelledby':heading.id,closedby:'any'});
  const close=btn('Close',()=>d.close(),'circle dismiss',icon('close'));
  d.append(close,heading);
  document.body.append(d);
  d.addEventListener('close',()=>{d.remove();after?.();},{once:true});
  d.addEventListener('click',e=>{
    const r=d.getBoundingClientRect();
    if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close();
  });
  d.showModal();return d;
}
modal.n=0;
export function pinField(len,label) {
  const slots=Array.from({length:len},()=>el('span'));
  const input=el('input',{type:'password',name:'pin',inputmode:'numeric',maxlength:len,pattern:'[0-9]{'+len+'}',
    autocomplete:len===8?'one-time-code':'off',required:true,'aria-label':label,'aria-describedby':'pin-error'});
  const row=box('digits digits-'+len,box('slots',slots),input);
  row.firstChild.setAttribute('aria-hidden','true');
  const error=el('p',{cls:'error',role:'alert',id:'pin-error'});
  const update=()=>{
    input.value=input.value.replace(/\D/g,'').slice(0,len);
    slots.forEach((s,i)=>{s.textContent=i<input.value.length?'•':'';s.classList.toggle('next',i===input.value.length);});
    error.textContent='';input.removeAttribute('aria-invalid');
  };
  input.addEventListener('input',update);
  input.addEventListener('click',()=>input.setSelectionRange(input.value.length,input.value.length));
  input.addEventListener('paste',e=>{
    const v=e.clipboardData.getData('text').replace(/[\s-]/g,'');
    if(/^\d+$/.test(v)){e.preventDefault();input.value=v;update();}
  });
  update();
  const pad=tv?box('pad',...[1,2,3,4,5,6,7,8,9,'Clear',0,'Erase'].map(n=>btn(String(n),()=>{
    input.value=n==='Erase'?input.value.slice(0,-1):n==='Clear'?'':input.value+n;update();
  },'key',n==='Erase'?icon('delete'):String(n)))):null;
  if(tv){input.readOnly=true;input.tabIndex=-1;}
  return {row,input,error,pad,update};
}
export function pinForm(len,label,action,submit,extra=[],cancel) {
  const {row,input,error,pad,update}=pinField(len,label);
  const go=el('button',{type:'submit',cls:'action'},action,icon('arrow'));
  const form=el('form',{novalidate:true,method:'post'},extra,row,pad,error,go,cancel);
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(go.disabled)return;
    if(input.value.length!==len){
      error.textContent='Enter all '+len+' digits.';input.setAttribute('aria-invalid','true');input.focus();return;
    }
    go.disabled=true;
    try {await submit(input.value);}
    catch(err){
      input.value='';update();input.setAttribute('aria-invalid','true');error.textContent=err.message;
      if(!tv)input.focus();
    } finally {go.disabled=false;}
  });
  return form;
}
