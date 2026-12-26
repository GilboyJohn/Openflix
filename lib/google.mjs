import {createHash, randomBytes, randomInt} from 'node:crypto';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {createRemoteJWKSet, jwtVerify} from 'jose';
import {fail} from './store.mjs';

export const googleCallback='/auth/google/callback';
const lifetime=600_000;
const random=()=>randomBytes(32).toString('base64url');
const sha256=value=>createHash('sha256').update(value).digest('base64url');
const unavailable=()=>fail(403,'Google sign-in could not be verified. Please try again.');
const unlinked=()=>fail(403,'Ask the server owner to approve your email address or send you an access PIN.');
const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'),{timeoutDuration:5000});

// Accept Google's downloaded Web application client file. Never take endpoints
// or redirects from the file, browser, forwarded headers or query parameters.
export async function googleConfig(home,origin){
  if(!origin||!origin.startsWith('https://'))return null;
  try{
    const path=join(home,'google-oauth.json');
    const stat=await lstat(path);
    if(!stat.isFile()||stat.nlink!==1||stat.size>65536||relative(path,await realpath(path)))throw Error();
    const {web}=JSON.parse(await readFile(path,'utf8'));
    if(!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(web?.client_id)||
       typeof web?.client_secret!=='string'||!web.client_secret.trim()||
       !Array.isArray(web.redirect_uris)||!web.redirect_uris.includes(origin+googleCallback))throw Error();
    return {clientId:web.client_id,clientSecret:web.client_secret};
  }catch(e){
    if(e.code!=='ENOENT')console.warn('Check the private Google web client file and Openflix callback. PIN sign-in remains available.');
    return null;
  }
}

async function exchange(fields){
  const response=await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',body:new URLSearchParams(fields),redirect:'error',signal:AbortSignal.timeout(8000)
  });
  if(!response.ok)throw Error();
  return (await response.json()).id_token;
}

export function googleAccess(store,origin,{clientId,clientSecret,keySet=keys,requestToken=exchange}){
  const {get,run}=store;
  const redirect=origin+googleCallback;
  const flows=new Map();
  function describe(s){
    return {
      linked:!!(s?.active&&get('SELECT 1 FROM google_accounts WHERE household=?',s.household)),
      hasEmail:!!(s?.active&&get('SELECT 1 FROM account_email WHERE household=?',s.household))
    };
  }
  function intent(s,data){
    const link=data.mode==='link';
    if(link){
      if(!s?.accepted||!s.active||data.viewer!==s.active)fail(403,'Unlock a profile before linking Google.');
      if(store.isOwner(s))fail(403,'Owner devices must be paired on the host.');
      if(!get('SELECT 1 FROM account_email WHERE household=?',s.household))fail(403,'Add your notification email first.');
      if(describe(s).linked)fail(409,'This account is already linked.');
    }else if(s||data.mode!=='login')fail(409,'Sign out before using another account.');
    return {link,token:s?.token,grant:s?.grantHash,active:s?.active};
  }
  // A code lets a browser approve one pending login. Only the originating
  // app holds the independent random HttpOnly cookie needed to claim it.
  const apps=new Map();
  const forget=binding=>{clearTimeout(apps.get(binding)?.timer);apps.delete(binding);};
  const expired=()=>fail(410,'This sign-in code is no longer active. Start again in Openflix.');
  function deviceStart(s,data,previous){
    const action=intent(s,data);
    store.limit('google-app',40,60000);
    forget(previous);
    if(apps.size>=128)fail(429,'Please wait before trying Google again.');
    const binding=random(),id=random();
    let code;
    do{code=String(randomInt(100000000)).padStart(8,'0');}
    while([...apps.values()].some(a=>a.code===code));
    const timer=setTimeout(()=>forget(binding),300000).unref();
    apps.set(binding,{action,id,code,timer,until:Date.now()+300000});
    return {binding,id,code};
  }
  function device(binding,id){
    const app=apps.get(binding);
    if(!app||app.until<=Date.now()||app.id!==id)expired();
    return app;
  }
  function deviceAction(binding,data,s){
    const app=device(binding,data.id);
    if(data.cancel===true){forget(binding);return {cancelled:true};}
    if(app.cancelled){forget(binding);fail(400,'Google sign-in was cancelled.');}
    if(!app.user)return {pending:true};
    if(data.confirm!==true)return {account:app.user.email.replace(/^(.).*@/u,'$1…@')};
    forget(binding);
    return commit(app.user,app.action,s);
  }
  function start(s,data,previous){
    const now=Date.now();
    for(const [binding,f] of flows)if(f.until<=now)flows.delete(binding);
    flows.delete(previous);
    if(flows.size>=256)fail(429,'Please wait before trying Google again.');
    let action;
    if(data.mode==='device'){
      store.limit('google-device-code',20,60000);
      if(typeof data.code!=='string'||!/^\d{8}$/.test(data.code))expired();
      const match=[...apps].find(([,a])=>!a.started&&a.until>now&&a.code===data.code);
      if(!match)expired();
      const [key,app]=match;
      app.started=true;
      action={app:key,id:app.id};
    }else action=intent(s,data);
    const binding=random(),state=(action.app?'app-':'')+random(),nonce=random(),verifier=random();
    flows.set(binding,{state,nonce,verifier,until:now+lifetime,...action});
    const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search=new URLSearchParams({client_id:clientId,response_type:'code',scope:'openid email',
      redirect_uri:redirect,prompt:'select_account',state,nonce,
      code_challenge:sha256(verifier),code_challenge_method:'S256'});
    return {binding,url:url.href};
  }
  async function identity(code,flow){
    try{
      const jwt=await requestToken({client_id:clientId,client_secret:clientSecret,
        code,code_verifier:flow.verifier,redirect_uri:redirect,grant_type:'authorization_code'});
      const {payload:p}=await jwtVerify(jwt,keySet,{
        algorithms:['RS256'],issuer:['accounts.google.com','https://accounts.google.com'],
        audience:clientId,requiredClaims:['sub','iat','exp','nonce','email','email_verified'],
        maxTokenAge:'10m',clockTolerance:5
      });
      if(p.aud!==clientId||(p.azp!==undefined&&p.azp!==clientId)||p.nonce!==flow.nonce||
        typeof p.sub!=='string'||!p.sub||p.sub.length>255||typeof p.email!=='string'||p.email_verified!==true)
        throw Error();
      // Google is authoritative for Gmail and hosted Workspace addresses.
      // Other addresses require the owner's separate PIN before linking.
      const email=p.email.toLowerCase();
      const hosted=email.endsWith('@gmail.com')||(typeof p.hd==='string'&&p.hd.trim().length>0);
      return {subject:p.sub,email,hosted};
    }catch{unavailable();}
  }
  function attach(subject,household){
    const prior=get('SELECT * FROM google_accounts WHERE subject=? OR household=?',subject,household);
    if(prior&&(prior.subject!==subject||prior.household!==household))fail(409,'This Google account cannot be linked here.');
    if(!prior)run('INSERT INTO google_accounts(subject,household) VALUES(?,?)',subject,household);
  }
  function admit({subject,email,hosted},flow,session){
    let household;
    if(flow.link){
      if(!session?.accepted||!session.active||session.token!==flow.token||
         session.grantHash!==flow.grant||session.active!==flow.active)unavailable();
      household=session.household;
      const account=get('SELECT h.name,e.email FROM households h JOIN account_email e ON e.household=h.id WHERE h.id=?',household);
      if(!account||account.name.toLowerCase()==='owner'||account.email.toLowerCase()!==email)
        fail(403,'Choose the Google account that matches your Openflix notification email.');
      attach(subject,household);
      return {linked:true};
    }
    if(session)fail(409,'This device is already linked. Reopen Openflix.');
    // A verified identity is a guest credential. Only an existing subject
    // link or explicit grant from the host qualifies for admission.
    const linked=get(`SELECT a.household,e.email FROM google_accounts a
      JOIN account_email e ON e.household=a.household JOIN households h ON h.id=a.household
      WHERE a.subject=? AND h.name <> 'Owner'`,subject);
    if(linked){
      if(linked.email.toLowerCase()!==email)unlinked();
      household=linked.household;
    }else{
      if(!hosted)unlinked();
      const grant=get(`SELECT a.household FROM email_access a JOIN households h ON h.id=a.household
        WHERE a.email=? AND h.name <> 'Owner'
        AND NOT EXISTS(SELECT 1 FROM google_accounts g WHERE g.household=a.household OR g.subject=?)
        AND NOT EXISTS(SELECT 1 FROM account_email e WHERE e.household=a.household AND lower(e.email)<>?)`,email,subject,email);
      if(!grant)unlinked();
      household=grant.household;
      attach(subject,household);
    }
    return {token:store.pairDevice(household)};
  }
  async function finish(binding,data,currentSession){
    const f=flows.get(binding);
    if(!f||f.until<=Date.now()||f.state!==data.state)unavailable();
    flows.delete(binding);
    const app=f.app&&device(f.app,f.id);
    try{
      if(!data.code)fail(400,'Google sign-in was cancelled.');
      if(typeof data.code!=='string'||data.code.length>2048)unavailable();
      const user=await identity(data.code,f);
      if(f.until<=Date.now())unavailable();
      if(app){
        device(f.app,f.id).user=user;
        return {appApproved:true};
      }
      return commit(user,f,currentSession());
    }catch(error){if(app)app.cancelled=true;throw error;}
  }
  function commit(user,f,s){
    run('BEGIN IMMEDIATE');
    try{
      const result=admit(user,f,s);
      run('COMMIT');
      return result;
    }catch(error){run('ROLLBACK');throw error;}
  }
  return {describe,start,finish,deviceStart,deviceAction};
}
