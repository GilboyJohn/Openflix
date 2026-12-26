import {el,box,btn,icon,modal,loadingNote,announce} from './ui.js';

let stop;
export function stopNotifications(){
  stop?.();
  stop=undefined;
}

function bellIcon(){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d','M5 10a7 7 0 0 1 14 0v2c0 3 2 4 2 6H3c0-2 2-3 2-6zM10 21q2 2 4 0M12 3V2');
  svg.append(path);
  return svg;
}

export function notificationButton(api,viewer){
  stopNotifications();
  let stopped=false,dialog,panel,status,items,busy=false,serial=0;
  const count=el('span',{cls:'notify-count','aria-hidden':'true',hidden:true});
  const button=btn('Notifications',open,'notify-bell',bellIcon(),count);
  button.setAttribute('aria-haspopup','dialog');
  const current=()=>!stopped&&button.isConnected;
  function apply(data){
    if(!current())return;
    if(data.viewer!==viewer){
      stopNotifications();
      return;
    }
    const unread=data.items.filter(i=>i.unread).length;
    const arrived=items&&data.items.some(i=>i.unread&&!items.some(previous=>previous.id===i.id));
    const changed=JSON.stringify(data.items)!==JSON.stringify(items);
    items=data.items;
    count.textContent=String(unread);
    count.hidden=!unread;
    button.setAttribute('aria-label',unread?'Notifications, '+unread+' unread':'Notifications');
    if(dialog?.open){
      status.textContent='';
      if(changed)render();
    }
    if(arrived)announce(unread+' unread '+(unread===1?'notification':'notifications')+' from your administrator.');
  }
  async function load(){
    if(!current()||document.hidden||busy)return;
    const seq=++serial;
    try{
      const data=await api('notifications');
      if(seq===serial)apply(data);
    }catch(e){
      if(seq===serial&&current()&&dialog?.open)problem(e.message);
    }
  }
  function problem(message){
    status.replaceChildren(el('span',{},message),btn('Try again',load,'text-link'));
    if(!items)panel.replaceChildren();
  }
  function open(){
    if(dialog?.open)return;
    dialog=modal('Notifications','notification-center');
    status=el('div',{role:'status',cls:'notify-status'});
    panel=box('notify-panel');
    dialog.append(status,panel);
    if(items)render();
    else panel.append(el('p',{},'Checking for messages…'),loadingNote());
    load();
  }
  function render(){
    const focused=document.activeElement?.dataset.note;
    const list=el('ul',{cls:'notify-list'});
    for(const item of items){
      const when=new Date(item.created);
      const stamp=el('time',{datetime:when.toISOString()},when.toLocaleString(undefined,{
        month:'short',day:'numeric',hour:'numeric',minute:'2-digit'
      }));
      const action=btn((item.unread?'Read message ':'Open message ')+item.title,()=>detail(item),'notify-entry',
        el('strong',{},item.title),box('notify-byline',stamp,item.unread?el('span',{},'Unread'):null),
        el('span',{cls:'notify-snippet'},item.body));
      action.dataset.note=item.id;
      list.append(el('li',{},action));
    }
    panel.replaceChildren(items.length?list:el('p',{},'No messages yet. Updates from your administrator will appear here.'));
    if(focused)([...list.querySelectorAll('button')].find(b=>b.dataset.note===focused)||dialog.querySelector('.dismiss')).focus({preventScroll:true});
  }
  async function detail(item){
    if(busy)return;
    const trigger=document.activeElement;
    const note=modal(item.title,'notification-message',()=>{
      // The dialog trigger may be replaced after a fresh read receipt.
      if(!trigger.isConnected&&dialog?.open){
        ([...panel.querySelectorAll('button')].find(b=>b.dataset.note===item.id)||dialog.querySelector('.dismiss')).focus();
      }
    });
    note.append(el('p',{cls:'notify-date'},'Library · '+new Date(item.created).toLocaleString()),
      el('p',{cls:'notify-body'},item.body),btn('Done',()=>note.close(),'primary'));
    if(!item.unread)return;
    busy=true;
    serial++;
    try{apply(await api('notifications/read',{id:item.id}));}
    catch(e){if(current()&&dialog?.open)problem(e.message);}
    finally{busy=false;}
  }
  const timer=setInterval(load,30000);
  window.addEventListener('online',load);
  document.addEventListener('visibilitychange',load);
  stop=()=>{
    stopped=true;
    clearInterval(timer);
    window.removeEventListener('online',load);
    document.removeEventListener('visibilitychange',load);
    dialog?.close();
    document.querySelector('.notification-message[open]')?.close();
  };
  queueMicrotask(load);
  return button;
}
