import {sourcePanel} from './sources.js';
import {appearancePanel} from './appearance.js';
import {box,el,btn,icon,modal,tv,loadingNote,announce} from './ui.js';
import {purgeOffline,downloadsButton} from './offline.js';
import {googleButton,installButton} from './signin.js';
import {updateControls} from './updates.js';
import {activityPanel} from './activity.js';

function deviceControls(dialog,api,logout,updateCount){
  const status=el('p',{role:'status',cls:'account-caption'});
  const list=el('ul',{cls:'device-list'});
  const panel=el('div',{id:dialog.getAttribute('aria-labelledby')+'-devices',hidden:true},status,list);
  const toggle=btn('Manage devices',expand,'preference-row device-toggle',el('strong',{},'Manage devices'),icon('down'));
  toggle.setAttribute('aria-controls',panel.id);
  toggle.setAttribute('aria-expanded','false');
  let revision=0;
  async function expand(){
    const request=++revision;
    panel.hidden=!panel.hidden;
    toggle.setAttribute('aria-expanded',String(!panel.hidden));
    if(panel.hidden)return;
    list.replaceChildren();
    status.textContent='Checking linked devices…';
    try{
      const data=await api('devices');
      if(request!==revision||!dialog.open)return;
      show(data);
      if(panel.offsetHeight+toggle.offsetHeight<dialog.clientHeight)
        panel.scrollIntoView({block:'nearest'});
    }catch(e){
      if(request===revision&&dialog.open)
        status.textContent=e.message+' Close and reopen Manage devices to retry.';
    }
  }
  function show({devices},message=''){
    updateCount(devices.length);
    status.textContent=message;
    const rows=devices.map(device=>{
      const linked=new Date(device.paired);
      const when=el('time',{datetime:linked.toISOString()},linked.toLocaleString(undefined,{
        month:'short',day:'numeric',hour:'numeric',minute:'2-digit'
      }));
      const label=device.label+' · '+device.id.slice(-4).toUpperCase();
      const detail=el('small',{},device.current?'This device · ':'','Linked ',when);
      const name=box('setting-copy',el('strong',{},label),detail);
      const action=device.current?btn('Sign out of this device',logout,'text-link','Sign out'):
        device.protected?el('small',{},'Admin only'):
        btn('Remove '+label,()=>confirmRemoval(device.id,label),'text-link','Remove');
      return el('li',{cls:'stored-title'},name,action);
    });
    list.replaceChildren(...rows);
  }
  function confirmRemoval(id,label){
    const ask=modal('Remove device?');
    const description=el('p',{id:ask.getAttribute('aria-labelledby')+'-detail'},
      el('strong',{},label),' will be signed out, freeing one slot. Offline downloads may still play until it reconnects or access expires. Your profiles and history stay saved.');
    ask.setAttribute('aria-describedby',description.id);
    const error=el('p',{role:'alert'});
    const cancel=btn('Cancel',()=>ask.close(),'subtle');
    const remove=btn('Remove device',async()=>{
      remove.disabled=true;
      error.textContent='';
      try{
        const result=await api('devices/remove',{id,confirm:true});
        if(!dialog.open)return;
        ++revision;
        const open=ask.open;
        if(open)ask.close();
        show(result,label+' removed.');
        if(open)toggle.focus();
      }catch(e){
        if(dialog.open)(ask.open?error:status).textContent=e.message;
        remove.disabled=false;
      }
    },'action');
    ask.append(description,error,remove,cancel);
    cancel.focus();
  }
  return [toggle,panel];
}

async function copyInvitation({text,html}){
  if(window.ClipboardItem&&navigator.clipboard?.write){
    try{
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain':new Blob([text],{type:'text/plain'}),
        'text/html':new Blob([html],{type:'text/html'})
      })]);
      return;
    }catch{/* Some browsers allow only plain text. */}
  }
  await navigator.clipboard.writeText(text);
}

function invitation(mail){
  const compose=new URL(mail.compose);
  if(compose.protocol!=='mailto:'||compose.pathname!==mail.email||
    compose.searchParams.has('body')||compose.hash||compose.href.includes(mail.pin)||
    !/^\d{8}$/.test(mail.pin)||!Number.isFinite(mail.expires))throw Error('Could not prepare the invitation. Try again.');
  const code=el('strong',{cls:'invite-code'},mail.pin);
  const status=el('p',{role:'status'});
  const dialog=modal('One-time PIN','invite-pin',()=>{
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',expired);
    dialog.replaceChildren();
  });
  function expired(){
    if(!dialog.open||!code.isConnected)return true;
    if(Date.now()<mail.expires)return false;
    contents.remove();
    status.textContent='This PIN has expired. Create a new PIN to try again.';
    done.focus();
    return true;
  }
  const copy=btn('Copy email',async()=>{
    if(expired())return;
    try{
      await copyInvitation(mail);
      if(!expired())status.textContent='Email copied.';
    }catch{
      if(!expired())status.textContent='Couldn’t copy the email. Select the PIN above and copy it manually.';
    }
  },'primary');
  const open=el('a',{href:compose.href,target:'_blank',rel:'noopener noreferrer',cls:'secondary',
    onclick:event=>{if(expired())event.preventDefault();}},'Open email app');
  const contents=box('invite-contents',code,
    el('p',{},'Copy the email, open your email app, then paste the message and send it.'),box('invite-actions',copy,open));
  const done=btn('Done',()=>dialog.close(),'subtle');
  const when=new Date(mail.expires).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  dialog.append(el('p',{},mail.email,' · Expires at ',when),contents,status,done);
  const timer=setTimeout(expired,Math.max(0,mail.expires-Date.now()));
  document.addEventListener('visibilitychange',expired);
  if(!expired())copy.focus();
}

function emailAccess(api){
  const dialog=modal('Email access','email-access');
  const input=el('input',{type:'email',name:'email',required:true,maxlength:254,autocomplete:'off',
    autocapitalize:'none',spellcheck:'false',id:dialog.getAttribute('aria-labelledby')+'-email'});
  const grant=el('button',{type:'submit',cls:'action'},'Grant access');
  const status=el('p',{role:'status'},'Loading guests…');
  const error=el('p',{role:'alert',cls:'error'});
  const list=el('ul',{cls:'invite-list','aria-label':'Guests'});
  const form=el('form',{method:'post',onsubmit:event=>{
    event.preventDefault();
    const email=input.value.trim();
    request('/grant',{email},data=>{
      form.reset();
      show(data,'Access granted to '+email+'.');
      input.focus();
    });
  }},el('label',{for:input.id},'Email address'),box('invite-actions',input,grant));
  dialog.append(el('p',{},'Approve an address, then create a PIN and send it privately. Only the latest PIN works. If Google sign-in is configured, guests can also use a matching Google account.'),
    form,error,status,list);
  input.focus();
  request('',undefined,show);

  async function request(path,body,success,ask){
    if(grant.disabled)return;
    grant.disabled=true;
    input.readOnly=path==='/grant';
    list.setAttribute('aria-busy','true');
    error.textContent='';
    if(body)status.textContent='';
    try{
      const data=await api('email-access'+path,body);
      input.readOnly=false;
      if(dialog.open)success(data);
    }catch(e){
      if(!dialog.open)return;
      status.textContent='';
      const target=ask?.open?ask.querySelector('[role=alert]'):error;
      target.textContent=e.message+(body?'':' Reopen Email access to retry.');
      target.scrollIntoView({block:'nearest'});
    }finally{
      input.readOnly=false;
      grant.disabled=false;
      list.removeAttribute('aria-busy');
    }
  }
  function show({guests},message=''){
    status.textContent=message||(!guests.length?'No guests yet.':'');
    list.replaceChildren(...guests.map(({id,email,active,devices})=>{
      const detail=(active?'Active':'Pending')+' · '+devices+' linked devices';
      const pin=btn('Create PIN for '+email,()=>request('/pin',{id},invitation),'secondary','Create PIN');
      const revoke=btn('Revoke access for '+email,()=>{if(!grant.disabled)confirmRevoke(id,email);},'text-link','Revoke');
      return el('li',{cls:'stored-title'},box('setting-copy',el('strong',{},email),el('small',{},detail)),
        box('invite-actions',pin,revoke));
    }));
  }
  function confirmRevoke(id,email){
    const ask=modal('Revoke access?','invite-revoke');
    const detail=el('p',{id:ask.getAttribute('aria-labelledby')+'-detail'},
      el('strong',{},email),' will be signed out on all devices. Unused PINs will stop working. Profiles stay saved. Offline downloads may still play until the device reconnects or access expires.');
    ask.setAttribute('aria-describedby',detail.id);
    const cancel=btn('Cancel',()=>ask.close(),'subtle');
    const revoke=btn('Revoke access',async()=>{
      revoke.disabled=true;
      await request('/revoke',{id,confirm:true},data=>{
        if(ask.open)ask.close();
        show(data,'Access revoked for '+email+'.');
        input.focus();
      },ask);
      revoke.disabled=false;
    },'action');
    ask.append(detail,el('p',{role:'alert',cls:'error'}),revoke,cancel);
    cancel.focus();
  }
}

async function ownerPanel(api,compose){
  const dialog=modal(compose?'Send notification':'Title requests','owner-panel');
  const status=el('p',{role:'status'},compose?'Loading accounts…':'Loading requests…');
  dialog.append(status);
  let data;
  try{data=await api('owner/audience');}
  catch(e){status.textContent=e.message;return;}
  if(!dialog.open)return;
  const {accounts,requests}=data;
  if(!compose){
    status.textContent=requests.length?'Most requested titles first.':'No titles requested yet.';
    dialog.append(el('ol',{cls:'device-list'},requests.map(item=>
      el('li',{cls:'stored-title'},box('setting-copy',el('strong',{},item.title),
        el('small',{},[item.kind==='series'?'Show':'Movie',item.year].filter(Boolean).join(' · '))),
        el('small',{},item.requests+(item.requests===1?' request':' requests'))))));
    return;
  }
  if(!accounts.length){status.textContent='No accounts have a linked device yet.';return;}
  status.textContent='Every profile on a selected account will see this in the Openflix bell. No email is sent.';
  const title=el('input',{required:true,maxlength:90,autocomplete:'off'});
  const body=el('textarea',{required:true,maxlength:1200,rows:4});
  // Keep cursor navigation in the draft when the remote handler is active.
  body.addEventListener('keydown',event=>{if(event.key.startsWith('Arrow'))event.stopPropagation();});
  const group=el('fieldset',{},el('legend',{},'Accounts'));
  const boxes=accounts.map(({name,email})=>{
    const check=el('input',{type:'checkbox'});
    group.append(el('label',{cls:'owner-recipient'},check,
      box('setting-copy',el('strong',{},email||name),el('small',{},email?name:''))));
    return check;
  });
  const error=el('p',{cls:'error',role:'alert'});
  const review=el('button',{type:'submit',cls:'action'},'Review notification');
  const form=el('form',{method:'post','aria-labelledby':dialog.getAttribute('aria-labelledby'),onsubmit:preview},
    el('label',{},'Title',title),el('label',{},'Message',body),group,error,review);
  form.addEventListener('input',()=>{error.textContent='';});
  dialog.append(form);
  title.focus();
  function preview(event){
    event.preventDefault();
    if(review.disabled)return;
    error.textContent='';
    const chosen=accounts.filter((_,i)=>boxes[i].checked);
    if(!title.value.trim()||!body.value.trim()){
      error.textContent='Enter a title and a message.';
      (title.value.trim()?body:title).focus();
      return;
    }
    if(!chosen.length||chosen.length>75){
      error.textContent='Select between 1 and 75 accounts.';
      boxes[0].focus();
      return;
    }
    const payload={title:title.value.trim(),body:body.value.trim(),recipients:chosen.map(a=>a.id),confirm:true};
    const ask=modal('Review notification','owner-panel');
    const back=btn('Edit',()=>ask.close(),'subtle');
    const result=el('p',{role:'status'});
    const send=btn('Send in Openflix',async()=>{
      if(send.disabled)return;
      send.disabled=review.disabled=back.disabled=true;
      result.textContent='Sending…';
      try{
        const {sent}=await api('owner/announce',payload);
        if(ask.open)ask.close();
        if(!dialog.open)return;
        form.remove();
        status.textContent='Sent in Openflix to '+sent+(sent===1?' account.':' accounts.');
        const done=btn('Done',()=>dialog.close(),'primary');
        dialog.append(done);
        done.focus();
      }catch(e){
        send.disabled=review.disabled=back.disabled=false;
        if(ask.open)result.textContent=e.message;
        else if(dialog.open)error.textContent=e.message;
      }
    },'action');
    ask.append(el('h3',{},payload.title),el('p',{cls:'owner-body'},payload.body),
      el('h3',{},'Recipients ('+chosen.length+')'),
      el('ul',{},chosen.map(a=>el('li',{},a.email?a.email+' · '+a.name:a.name))),result,send,back);
    back.focus({preventScroll:true});
    ask.scrollTop=0;
  }
}

function cacheStorage(api){
  const dialog=modal('Cache storage','owner-panel laptop-storage');
  const heading=dialog.getAttribute('aria-labelledby');
  const status=el('p',{role:'status'});
  const error=el('p',{role:'alert',cls:'error',id:heading+'-error'});
  const retry=btn('Try again',()=>load(),'primary');
  const note=loadingNote();
  const usage=el('strong');
  const meter=el('meter',{min:0,'aria-label':'Server video cache'});
  const hint=el('small',{id:heading+'-hint'},'Enter a whole number from 1 to 100,000.');
  const input=el('input',{id:heading+'-limit',name:'limitGB',type:'number',min:1,max:100000,step:1,
    required:true,inputmode:'numeric',enterkeyhint:'done',autocomplete:'off','aria-describedby':hint.id});
  const save=el('button',{type:'submit',cls:'primary'},'Save limit');
  const form=el('form',{'aria-labelledby':heading,method:'post',onsubmit:submit,hidden:true},
    usage,meter,
    el('p',{},'Includes video space reserved for all profiles. Your original files and offline downloads are separate.'),
    el('label',{for:input.id},'Cache limit (GB)'),hint,box('limit-controls',input,save));
  dialog.append(form,status,error,note,retry);
  const number=new Intl.NumberFormat('en',{maximumFractionDigits:2});
  function show({limitGB,usedBytes}){
    const used=usedBytes/1e9;
    const amount=used>0&&used<.01?'Less than 0.01':number.format(used);
    usage.textContent=amount+' GB of '+number.format(limitGB)+' GB used';
    meter.max=limitGB;
    meter.value=used;
    meter.setAttribute('aria-valuetext',usage.textContent);
    input.value=limitGB;
    form.hidden=false;
  }
  async function load(){
    status.textContent='Checking cache storage…';
    error.textContent='';
    retry.hidden=true;
    note.hidden=false;
    try{
      const data=await api('owner/storage');
      if(!dialog.open)return;
      show(data);
      input.focus({preventScroll:true});
    }catch(e){
      if(!dialog.open)return;
      error.textContent=e.message;
      retry.hidden=false;
      retry.focus();
    }finally{status.textContent='';note.hidden=true;}
  }
  input.addEventListener('input',()=>{
    error.textContent=status.textContent='';
    input.removeAttribute('aria-invalid');
    input.setAttribute('aria-describedby',hint.id);
  });
  async function submit(event){
    event.preventDefault();
    if(save.disabled)return;
    const limitGB=input.valueAsNumber;
    if(!Number.isInteger(limitGB)||limitGB<1||limitGB>100000){
      error.textContent=hint.textContent;
      input.setAttribute('aria-invalid','true');
      input.focus();
      return;
    }
    const fromSave=document.activeElement===save;
    error.textContent='';
    status.textContent='Saving…';
    input.readOnly=save.disabled=true;
    try{
      const data=await api('owner/storage',{limitGB});
      if(!dialog.open)return;
      show(data);
      status.textContent='Limit saved at '+number.format(data.limitGB)+' GB.';
    }catch(e){
      status.textContent='';
      error.textContent=e.message;
      input.setAttribute('aria-describedby',hint.id+' '+error.id);
    }finally{
      input.readOnly=save.disabled=false;
      if(dialog.open){
        if(error.textContent)input.focus();
        else if(fromSave&&document.activeElement===document.body)save.focus();
      }
    }
  }
  load();
}

export function settingsPage(state,api,applyPreviews,logout,deviceCount){
  const dialog=modal('Settings','settings');
  const profile=state.active;
  const name=state.profiles.find(p=>p.id===profile).name;
  const status=el('p',{role:'status'});
  const toggles=box('preferences');
  const items=[
    ['previews','Autoplay previews','Start muted previews while browsing.'],
    ['resume','Resume playback','Start where you left off.'],
    ['captions','Show captions','Use English captions for movies and episodes when available.'],
    ['libraryOnly','Library clips only','Use only Openflix files for Clips and previews. Titles without a clip show artwork.'],
    ['rankedEmbeds','Include YouTube clips','Show additional ranked scenes in the YouTube player when Openflix has no file.']
  ];
  const render=()=>{
    for(const button of toggles.children){
      button.setAttribute('aria-checked',String(!!state.settings[button.dataset.key]));
      button.hidden=button.dataset.key==='rankedEmbeds'&&!!state.settings.libraryOnly;
    }
  };
  let saving=false;
  for(const [key,label,description] of items){
    if(!state.discovery&&['libraryOnly','rankedEmbeds'].includes(key))continue;
    const button=btn(label,async()=>{
      if(saving)return;
      saving=true;
      try{
        const result=await api('settings',{settings:{...state.settings,[key]:!state.settings[key]}});
        if(!dialog.open||result.active!==state.active)return;
        state.settings=result.settings;
        render();applyPreviews(result.settings.previews,result.settings.libraryOnly);status.textContent='Settings saved.';
      }catch(e){status.textContent=e.message;}
      finally{saving=false;}
    },'preference-row',box('setting-copy',el('strong',{},label),el('small',{},description)),el('span',{cls:'switch-track'}));
    button.dataset.key=key;button.setAttribute('role','switch');toggles.append(button);
  }
  render();
  const storage=box('quota-list',el('p',{role:'status'},'Checking storage…'),loadingNote());
  const caption=el('p',{cls:'account-caption'});
  const countText=n=>name+' · '+n+' of '+state.limits.devices+' devices linked';
  caption.textContent=countText(state.deviceCount);
  dialog.append(caption,btn('Appearance',appearancePanel,'preference-row',
    box('setting-copy',el('strong',{},'Appearance'),el('small',{},'Library name, colors, motion and title cards on this device.')),icon('right')));
  if(state.owner&&!tv){
    const ownerRow=(name,description,open)=>btn(name,open,'preference-row',
      box('setting-copy',el('strong',{},name),el('small',{},description)),icon('right'));
    dialog.append(ownerRow('Media sources','Manage your local drives and mounted network folders.',()=>sourcePanel(api)),
      ownerRow('Live activity','See who’s online and what’s playing now.',()=>activityPanel(api)),
      ownerRow('Cache storage','View usage and set the video cache limit for everyone.',()=>cacheStorage(api)),
      ownerRow('Email access','Grant access, create PINs or remove guests.',()=>emailAccess(api)),
      ownerRow('Send notification','Post an in-app update to selected accounts.',()=>ownerPanel(api,true)),
      ...(state.discovery?[ownerRow('Title requests','See which movies and shows viewers want.',()=>ownerPanel(api,false))]:[]));
  }
  dialog.append(toggles,status,...deviceControls(dialog,api,logout,count=>{
    caption.textContent=countText(count);
    deviceCount(count);
  }));
  if(!tv)dialog.append(downloadsButton());
  const install=installButton(state);
  if(install)dialog.append(install);
  if(state.google&&!state.owner){
    dialog.append(el('h3',{},'Google sign-in'));
    dialog.append(el('p',{cls:'account-caption'},
      state.google.linked?'Google is linked. Your profile PIN still protects your viewing history.':
      'Use the Google account that matches your notification email. You can then sign in without another access PIN.'));
    if(!state.google.linked)dialog.append(googleButton(api,'link'));
  }
  dialog.append(...updateControls(dialog,()=>saving));
  dialog.append(el('h3',{},'Server storage'),el('p',{cls:'account-caption'},'This profile can cache '+state.limits.movies+' movies and '+state.limits.shows+' series across all devices. All episodes of a series count as one.'),storage);
  function show(data){
    function meter(label,n){
      const max=label==='Movies'?data.limits.movies:data.limits.shows;
      return box('meter',el('strong',{},label),el('span',{},n+' of '+max),el('progress',{'aria-label':label,max,value:n}));
    }
    storage.replaceChildren(box('meters',meter('Movies',data.movies),meter('Series',data.shows)));
    for(const item of data.items){
      const label=item.loading?'Preparing…':item.expiresAt?'Expires '+new Date(item.expiresAt).toLocaleDateString():'';
      const remove=btn('Remove '+item.title,()=>{
        const ask=modal('Remove '+item.title+'?');
        const error=el('p',{role:'alert'});
        const yes=btn('Remove',async()=>{
          yes.disabled=true;
          try{
            const next=await api('release',{id:item.id,scope:'profile'});
            show(next);
            await purgeOffline(item.id,profile);
            ask.close();announce('Server storage updated.');
          }catch(e){error.textContent=e.message;yes.disabled=false;}
        },'action');
        ask.append(el('p',{},'This frees one slot for this profile and removes its downloads of this title. Other devices update when online. Other profiles and the original media files are unaffected.'),error,yes,btn('Cancel',()=>ask.close(),'subtle'));
      },'text-link','Remove');
      remove.disabled=item.loading;
      storage.append(box('stored-title',box('setting-copy',el('strong',{},item.title),
        el('small',{},(item.kind==='series'?item.episodes+(item.episodes===1?' episode · ':' episodes · '):'')+label)),remove));
    }
  }
  api('quota',{}).then(show).catch(e=>{storage.replaceChildren(el('p',{role:'alert'},e.message));});
  toggles.firstChild.focus({preventScroll:true});
}
