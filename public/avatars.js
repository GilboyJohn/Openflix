import {el,box,btn,tv,icon,modal,wordmark} from './ui.js';
import {collections,starter,isPortrait,portraitPath} from './portrait-catalog.js';

export function displayPortrait(id){
  return isPortrait(id)?id:starter[0];
}
const labels=new Map([starter]);
for(const [title,entries] of collections){
  entries.forEach(([id,name],i)=>{
    const generic=name==='Profile Avatar';
    const repeated=entries.some(([other,label])=>other!==id&&label===name);
    labels.set(id,generic||repeated?(generic?title:name)+' · '+(i+1):name);
  });
}

export function avatar(value,observe){
  if(typeof value==='string'&&value.startsWith('data:image/jpeg;base64,')){
    return el('img',{src:value,alt:'',cls:'avatar photo'});
  }
  const id=displayPortrait(value);
  if(!isPortrait(id))return box('avatar a0',box('eyes'),box('mouth'));
  const img=el('img',{cls:'avatar profile-icon portrait-'+id,width:160,height:160,alt:'',decoding:'async',draggable:'false'});
  if(observe){
    img.dataset.portrait=id;
    observe.observe(img);
  }else img.src=portraitPath(id);
  return img;
}

function loadPortrait(img){
  if(!img?.dataset.portrait)return;
  img.src=portraitPath(Number(img.dataset.portrait));
  delete img.dataset.portrait;
}

async function squarePhoto(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024)
    throw Error('Choose a JPG, PNG or WebP photo up to 8 MB.');
  const photo=new Image();
  photo.src=URL.createObjectURL(file);
  try{
    await photo.decode();
    const {naturalWidth:w,naturalHeight:h}=photo;
    if(!w||!h||w*h>40000000)throw Error('Choose a smaller photo.');
    const canvas=document.createElement('canvas');
    canvas.height=canvas.width=192;
    const side=Math.min(w,h);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#16161b';ctx.fillRect(0,0,192,192);
    ctx.drawImage(photo,(w-side)/2,(h-side)/2,side,side,0,0,192,192);
    return canvas.toDataURL('image/jpeg',.84);
  }finally{URL.revokeObjectURL(photo.src);}
}

function confirmPortrait(current,value,save,picker){
  const d=modal('Change profile icon?','portrait-confirm');
  const feedback=el('p',{role:'alert'});
  const confirm=btn('Save picture',async()=>{
    confirm.disabled=true;
    try{await save(value);d.close();picker.close();}
    catch(error){feedback.textContent=error.message;}
    finally{confirm.disabled=false;}
  },'save-portrait');
  const preview=(id,caption)=>box('portrait-preview',avatar(id),el('span',{},caption));
  d.append(box('portrait-comparison',preview(current,'Current'),icon('arrow'),preview(value,labels.get(value)||'Your photo')),
    feedback,box('picture-actions',confirm,btn('Cancel',()=>d.close(),'cancel-portrait')));
  confirm.focus();
}

function portraitRow(title,ids,select,current,observer){
  const track=box('portrait-track');
  const recent=title==='History';
  for(const id of ids){
    const b=btn(labels.get(id),()=>select(id),'portrait-option',avatar(id,observer));
    if(current===id)b.setAttribute('aria-current','true');
    if(track.childElementCount)b.tabIndex=-1;
    track.append(b);
  }
  function page(direction){
    const step=track.children[1].offsetLeft-track.firstChild.offsetLeft;
    const count=Math.max(1,Math.floor(track.clientWidth/step)-1);
    track.scrollBy({left:direction*count*step});
  }
  const prev=btn('Previous in '+title,()=>page(-1),'portrait-prev',icon('left'));
  const next=btn('Next in '+title,()=>page(1),'portrait-next',icon('right'));
  const section=el('section',{cls:'portrait-row'+(recent?' portrait-history':''),'aria-label':title},
    el('h3',{},title),box('portrait-rail',track,prev,next));
  function update(){
    prev.hidden=track.scrollLeft<=1;
    next.hidden=track.scrollWidth-track.clientWidth-track.scrollLeft<=1;
  }
  track.addEventListener('scroll',update,{passive:true});
  track.addEventListener('focusin',event=>{
    loadPortrait(event.target.querySelector('img'));
    const previous=track.querySelector('.portrait-option:not([tabindex])');
    if(previous!==event.target){
      if(previous)previous.tabIndex=-1;
      event.target.removeAttribute('tabindex');
    }
  });
  return {section,track,update};
}

// Horizontal arrows stay in a collection. Vertical arrows use the nearest
// on-screen column even after the two rows have scrolled independently.
function pickerKeys(d,back,rows){
  d.addEventListener('keydown',event=>{
    const key=({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown'})[event.keyCode]||event.key;
    if(!/^Arrow/.test(key)||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const b=event.target,track=b.closest('.portrait-rail')?.querySelector('.portrait-track');
    if(!track&&key!=='ArrowDown')return;
    event.preventDefault();
    event.stopPropagation();
    let target;
    if(key==='ArrowLeft'||key==='ArrowRight'){
      if(track.contains(b))target=key==='ArrowLeft'?b.previousElementSibling:b.nextElementSibling;
      else target=track.querySelector('.portrait-option:not([tabindex])');
    }else{
      const i=rows.findIndex(row=>row.track===track)+(key==='ArrowUp'?-1:1);
      if(i<0)target=back;
      else if(rows[i]){
        const other=rows[i].track;
        const step=other.children.length>1?other.children[1].offsetLeft-other.firstChild.offsetLeft:1;
        const left=track?b.getBoundingClientRect().left-track.getBoundingClientRect().left:0;
        const index=Math.round((left+other.scrollLeft)/step);
        target=other.children[Math.max(0,Math.min(index,other.children.length-1))];
      }
    }
    if(target){
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  });
}

export function choosePortrait(current,save,{name,history=[]}={}){
  const d=modal('Choose a profile icon','portrait-picker');
  const heading=d.querySelector('h2');
  const back=btn('Back',()=>d.close(),'portrait-back',icon('back'));
  const tools=box('portrait-tools',back);
  const feedback=el('p',{role:'alert'});
  const select=value=>confirmPortrait(current,value,save,d);
  if(!tv){
    const photo=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp',hidden:true,'aria-label':'Profile photo'});
    const upload=btn('Upload a photo',()=>photo.click(),'portrait-upload',icon('plus'),'Upload a photo');
    photo.onchange=async()=>{
      if(!photo.files.length)return;
      feedback.textContent='';
      upload.disabled=true;
      try{const data=await squarePhoto(photo.files[0]);if(d.open)select(data);}
      catch{feedback.textContent='Choose a JPG, PNG or WebP photo up to 8 MB.';}
      finally{photo.value='';upload.disabled=false;}
    };
    tools.append(photo,upload);
  }
  // A full catalog is over 14 MB. Request only icons near the visible area
  // and disconnect immediately when the user leaves the picker.
  const observer='IntersectionObserver' in window?new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting||!d.open)continue;
      observer.unobserve(target);
      loadPortrait(target);
    }
  },{root:d,rootMargin:'180px 0px'}):null;
  current=displayPortrait(current);
  const groups=collections.map(([title,entries])=>[title,entries.map(([id])=>id)]);
  const recent=[...new Set([current,...history.map(displayPortrait)].filter(isPortrait))].slice(0,12);
  if(recent.length)groups.unshift(['History',recent]);
  const rows=groups.map(([title,ids])=>portraitRow(title,ids,select,current,observer));
  const identity=box('portrait-identity',el('span',{},'For '+(name||'your new profile')),avatar(current));
  d.replaceChildren(box('portrait-bar',wordmark()),box('portrait-intro',tools,heading,identity,feedback),
    box('portrait-collections',rows.map(row=>row.section)));
  const update=()=>rows.forEach(row=>row.update());
  update();
  window.addEventListener('resize',update);
  d.addEventListener('close',()=>{observer?.disconnect();window.removeEventListener('resize',update);},{once:true});
  pickerKeys(d,back,rows);
  back.focus({preventScroll:true});
  return d;
}
