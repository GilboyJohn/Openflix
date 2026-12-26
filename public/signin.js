import {btn,box,el,icon,modal,tv,root,wordmark} from './ui.js';

export const androidWebView=/\bAndroid\b[^)]*;\s*wv\b/i.test(navigator.userAgent);

function mobilePlatform(){
  if(tv||androidWebView||navigator.standalone||matchMedia('(display-mode: standalone)').matches)return;
  const ua=navigator.userAgent;
  if(/\bAndroid\b/i.test(ua)||navigator.userAgentData?.platform==='Android')return 'android';
  // iPadOS can identify itself as desktop Safari.
  if(/iPad/i.test(ua)||(/Macintosh/i.test(ua)&&(navigator.maxTouchPoints>1||/Mobile\//i.test(ua))))return 'ipad';
  if(/iPhone|iPod/i.test(ua))return 'iphone';
}

export function installButton(settings){
  const platform=mobilePlatform();
  if(!platform)return null;
  const title='Install Openflix';
  return btn(title,()=>{
    const dialog=modal(title,'install-guide');
    dialog.append(el('p',{},platform==='android'?
      'Open your browser menu and choose Install app or Add to Home screen.':
      'Open this site in Safari. Tap Share, then Add to Home Screen. Choose Open as Web App if prompted.'),
      el('p',{},'For installation and offline downloads, use the secure address provided by your library administrator.'),
      btn('Done',()=>dialog.close(),'primary'));
  },settings?'preference-row':'text-link install-iphone',icon('share'),title);
}

function deviceDialog(api,{id,code}){
  let timer,busy=false,done=false,ready=false;
  const status=el('p',{role:'status'},'This code expires in 5 minutes.');
  const d=modal('Connect device','google-device',()=>{
    clearTimeout(timer);
    document.removeEventListener('visibilitychange',resume);
    window.removeEventListener('focus',resume);
    if(!done)api('google/device/check',{id,cancel:true},true).catch(()=>{});
  });
  const confirm=btn('Confirm account',()=>check(true),'action');
  confirm.hidden=true;
  const open=!tv&&/ Openflix\//.test(navigator.userAgent)?el('a',{href:'/connect',cls:'action'},'Open browser'):null;
  const instructions=box('device-steps',
    el('p',{},'In your browser, go to ',el('strong',{},location.host+'/connect'),' and enter this code.'),
    el('strong',{cls:'device-code',dir:'ltr'},code),open,
    el('p',{},'Choose your Google account, then return here to confirm.'));
  d.append(instructions,status,confirm,btn('Cancel',()=>d.close(),'subtle'));
  function resume(){if(!document.hidden&&!ready)check(false);}
  async function check(accept){
    if(busy||!d.open||done)return;
    busy=true;
    clearTimeout(timer);
    confirm.disabled=true;
    try{
      const result=await api('google/device/check',{id,confirm:accept});
      if(!d.open)return;
      if(result.pending){
        timer=setTimeout(resume,2500);
        return;
      }
      if(result.account){
        ready=true;
        instructions.remove();
        status.textContent='Use '+result.account+' on this device?';
        confirm.hidden=false;
        confirm.disabled=false;
        confirm.focus();
        return;
      }
      done=true;
      d.close();
      if(result.confirmReplacement)replacementDialog(api);
      else location.reload();
    }catch(error){
      if(!d.open)return;
      status.textContent=error.message;
      if(error.connection){
        if(ready)confirm.disabled=false;
        else timer=setTimeout(resume,4500);
      }else{
        done=true;
        instructions.remove();
        confirm.hidden=true;
      }
    }finally{busy=false;}
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('focus',resume);
  timer=setTimeout(resume,2500);
}

export function connectPage(api,result){
  document.title='Connect your device · Openflix';
  const panel=box('connect-panel');
  root.replaceChildren(box('gate',el('header',{cls:'top'},wordmark()),el('main',{cls:'center'},panel)));
  if(result?.appApproved){
    panel.append(el('h1',{},'Return to Openflix'),el('p',{},'Confirm your account in the app to finish signing in. You can close this tab.'));
  }else if(tv||androidWebView){
    panel.append(el('h1',{},'Use a web browser'),el('p',{},'Open '+location.host+'/connect in your phone’s browser to enter the code.'));
  }else{
    const input=el('input',{id:'app-code',type:'text',inputmode:'numeric',pattern:'[0-9]{8}',required:true,
      maxlength:8,autocomplete:'one-time-code',dir:'ltr'});
    const choice=googleButton(api,'device',false,input);
    panel.append(el('h1',{},'Connect your device'),
      el('p',{},'Only authorize your own device. Never use a code someone sent you. Approving a replacement can sign out your oldest device.'),
      result?.appError?el('p',{role:'alert'},result.appError):'',
      el('label',{for:'app-code'},'8-digit app code'),input,choice);
    input.addEventListener('keydown',e=>{if(e.key==='Enter')choice.querySelector('button').click();});
  }
}

export function googleButton(api,mode='login',replaceOldest=false,input){
  const error=el('p',{role:'alert',cls:'error'});
  const label=mode==='link'?'Link Google account':'Sign in with Google';
  const control=btn(label,async()=>{
    if(control.disabled)return;
    control.disabled=true;
    error.textContent='';
    try{
      if(androidWebView||tv){
        const challenge=await api('google/device/start',{mode,replaceOldest});
        if(control.isConnected)deviceDialog(api,challenge);
        control.disabled=false;
        return;
      }
      if(input&&!input.reportValidity()){control.disabled=false;return;}
      const {url}=await api('google/start',{mode,replaceOldest,code:input?.value});
      const target=new URL(url);
      if(target.origin!=='https://accounts.google.com'||target.pathname!=='/o/oauth2/v2/auth')
        throw Error('Google sign-in is unavailable.');
      location.assign(target.href);
    }catch(e){
      error.textContent=e.message;
      control.disabled=false;
    }
  },'google-button',el('span',{},label));
  return box('google-choice',control,error);
}

// Keep the one-time redirect code out of bookmarks, app history and client storage.
export async function googleReturn(api){
  const query=new URLSearchParams(location.search);
  const state=query.getAll('state'),code=query.getAll('code');
  const app=state[0]?.startsWith('app-');
  history.replaceState(null,'',app?'/connect':'/');
  if(state.length!==1||code.length>1)throw Error('Start Google sign-in again.');
  try{return await api('google/finish',{state:state[0],code:query.has('error')?null:code[0]});}
  catch(error){if(app)return {appError:error.message};throw error;}
}
export function replacementDialog(api){
  const d=modal('Device limit reached');
  d.append(el('p',{},'To use this device, first remove an old device from Settings on a linked device.'),
    btn('Close',()=>d.close(),'subtle'));
}
