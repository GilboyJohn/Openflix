import {avatar,box,btn,el,icon,modal,shareTitle} from './ui.js';
import {cardBadges} from './services.js';

// The profile, preferences and progress all come from the unlocked viewer.
// Keep the header in place when a title closes so its bell stays subscribed.
export function myOpenflix({state,titles,me,account,downloadsButton,notificationButton,
  api,unit,pos,details,startFilm,preference,navigate,poster}){
  const viewer=state.active;
  const profile=btn('Viewer menu for '+me.name,account,'profile-link my-profile',
    avatar(me.avatar),el('span',{},me.name),icon('down'));
  profile.setAttribute('aria-haspopup','dialog');
  const shortcut=downloadsButton();
  shortcut.className='my-download-shortcut';
  shortcut.setAttribute('aria-label','Open downloads');
  shortcut.replaceChildren(icon('saveDown'));
  const header=el('header',{cls:'my-header'},el('h1',{},profile),shortcut,notificationButton(api,viewer));
  const downloads=downloadsButton();
  downloads.className='my-downloads';
  downloads.replaceChildren(icon('saveDown'),el('strong',{},'Downloads'),icon('right'),
    el('span',{id:'my-downloads-description'},'Find your downloaded movies and shows here.'));
  downloads.setAttribute('aria-describedby','my-downloads-description');
  for(const b of [downloads,shortcut])b.setAttribute('aria-haspopup','dialog');
  const rows=box('my-rows');
  const page=box('my-openflix',header,downloads,rows);

  function more(t){
    const d=modal(t.title,'my-options',()=>{
      if(page.isConnected)page.refreshRows(state,titles);
    });
    d.append(box('my-preferences',preference(t,false,false),preference(t,true)),
      btn('Share '+t.title,()=>shareTitle(t),'my-share',icon('networkShare'),'Share'));
  }

  function entry(t,kind,index,total){
    const resume=kind==='resume';
    const cover=btn((resume?'Resume ':'')+t.title,
      ()=>resume?startFilm(t):details(t),'my-cover',poster(t),
      el('span',{cls:'my-title'},el('span',{},t.title)));
    if(t.mediaId)cover.classList.add('my-poster');
    cardBadges(cover,t);
    const tile=el('div',{cls:'my-item','data-title-id':t.id,role:'group',
      'aria-roledescription':'slide','aria-label':(index+1)+' of '+total},cover);
    if(resume){
      const current=unit(t),watched=pos(current.id);
      cover.append(el('span',{cls:'my-resume'},icon('play')));
      if(watched)tile.append(el('progress',{max:watched.duration,value:watched.seconds,
        'aria-label':'Watched '+current.title}));
      const options=btn('More options for '+t.title,()=>more(t),'my-more',el('span',{'aria-hidden':'true'}));
      options.setAttribute('aria-haspopup','dialog');
      tile.append(box('my-controls',btn('More info for '+t.title,()=>details(t),'my-info',icon('info')),options));
    }else if(kind==='liked'){
      tile.append(btn('Share '+t.title,()=>shareTitle(t),'my-share',icon('networkShare'),'Share'));
    }
    return tile;
  }

  const previous=new Map();
  function row(kind,label,items,empty){
    const old=previous.get(kind);
    const stamp=items.map(t=>kind==='resume'?pos(unit(t).id):undefined);
    // Preserve the current poster, focus and scroll position of untouched rows.
    if(old&&items.length===old.items.length&&items.every((t,i)=>t===old.items[i]&&stamp[i]===old.stamp[i]))return;
    const heading=box('my-heading',el('h2',{},label));
    if(kind==='saved'&&items.length)heading.append(
      btn('See All in My List',()=>navigate('My List'),'my-all','See All',icon('right')));
    const track=box('my-track',items.map((t,i)=>entry(t,kind,i,items.length)));
    const section=el('section',{'aria-label':label,'aria-roledescription':items.length?'carousel':null},
      heading,items.length?track:el('p',{cls:'my-hint'},empty));
    if(old){
      const left=old.track.scrollLeft;
      old.section.replaceWith(section);
      track.scrollLeft=left;
    }else rows.append(section);
    previous.set(kind,{section,track,items,stamp});
  }

  page.refreshRows=(next,library)=>{
    if(next.active!==viewer)return;
    state=next;titles=library;
    const byId=new Map(titles.map(t=>[t.id,t]));
    const saved=ids=>ids.map(id=>byId.get(id)).filter(Boolean);
    const resume=[];
    if(state.settings?.resume!==false&&state.progress.length){
      const byEpisode=new Map();
      for(const t of titles)for(const e of t.episodes||[])byEpisode.set(e.id,t);
      const seen=new Set();
      for(const {item} of state.progress){
        const t=byId.get(item)||byEpisode.get(item);
        if(t&&!seen.has(t)){seen.add(t);resume.push(t);}
      }
    }
    row('resume','Continue Watching',resume,state.settings?.resume===false?
      'Turn on resume playback in Settings to pick up where you left off.':
      'Pause a movie or episode to pick it up here.');
    row('liked','TV Shows & Movies You’ve Liked',saved(state.likes),'Tap Like or Love on a title to find it here.');
    row('saved','My List',saved(state.list),'Save a title with the + button to watch it later.');
  };
  page.refreshRows(state,titles);
  return page;
}
