import { titleIndex } from './lib/tmdb.mjs';
import {serverSettings} from './lib/config.mjs';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, defaultHome, fail } from './lib/store.mjs';
import {createActivity} from './lib/activity.mjs';
import { createCache } from './lib/cache.mjs';
import {createSources} from './lib/sources.mjs';
import { loadLibrary } from './lib/library.mjs';
import { createTrends } from './lib/trends.mjs';
import { createScenes } from './lib/scenes.mjs';
import { scanFolders } from './lib/folders.mjs';
import { findPreview, servePreview, serveScene, rankedSceneIds, serveRankedScene } from './lib/previews.mjs';
import { createQuota } from './lib/quota.mjs';
import { openProviders,fold } from './lib/providers.mjs';
import { createHighlights } from './lib/highlights.mjs';
import { notifications } from './lib/notifications.mjs';
import { guestAccess } from './lib/email-access.mjs';
import { scanFile } from './lib/defender.mjs';
import { serviceAssets } from './lib/service-art.mjs';
import { titleIds } from './lib/title-ids.mjs';
import { catalogMedia } from './lib/catalog-media.mjs';
import { artWarmer } from './lib/art-warm.mjs';
import { describeTitle,synopsisText } from './lib/synopsis.mjs';
import { preferences } from './lib/preferences.mjs';
import { googleAccess, googleCallback, googleConfig } from './lib/google.mjs';
import { moduleType,webRelease } from './lib/web-release.mjs';

const root = fileURLToPath(new URL('.',import.meta.url));
const assets=new Set(['index.html','robots.txt','tokens.css','style.css','app.js','remote.js','player.js','ui.js','signin.js','brand.svg','appearance.js','sources.js','sources.css','library.css',
  'mobile-title.css','mobile-title.js','player.css','moments.js','moments.css','services.js','services.css','avatars.css','avatars.js','portrait-catalog.js','notifications.js','notifications.css',
  'offline.js','offline.html','offline.css','account.js','account.css','activity.js','updates.js','mobile.css','my-openflix.js','my-openflix.css',
  'previews.js','clips.js','clips.css','manifest.webmanifest','sw.js','icon-192.png','icon-512.png','filmwall.svg','fonts/display.woff2','fonts/sans.woff2']);
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.woff2':'font/woff2',
  '.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webmanifest':'application/manifest+json',
  '.md':'text/plain; charset=utf-8','.txt':'text/plain; charset=utf-8','.vtt':'text/vtt'};
const robots='noindex, nofollow, nosnippet, noimageindex, noarchive';
const contentPolicy="default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src https://www.youtube-nocookie.com/embed/; object-src 'none'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self'; worker-src 'self'; require-trusted-types-for 'script'; trusted-types openflix-worker";
// Automatic catalog, preview and inbox refreshes must not extend a profile grant.
const interactions=new Set(['play','progress','list','like','search','request','reminder','settings','devices/remove','portrait','notifications/read','release'].map(action=>'POST /api/'+action));
const send=(res,body,status=200)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));
const readCookie=(req,name)=>req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(name+'='))?.slice(name.length+1)||'';
// Waiting is optional and bounded. Do not hold a cache lock while the file
// is being prepared, or expose any bytes before the normal scan and rename.
function waitForMedia(res,ms,finished){
  return new Promise(resolve=>{
    const timer=setTimeout(done,ms);
    function done(){
      clearTimeout(timer);
      res.off('close',done);
      finished?.removeEventListener('abort',done);
      resolve();
    }
    if(res.destroyed||finished?.aborted)return done();
    res.once('close',done);
    finished?.addEventListener('abort',done,{once:true});
  });
}
async function body(req) {
  if (req.headers['content-type']?.split(';')[0]!=='application/json') fail(415,'Send JSON.');
  let text='';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    text+=chunk;
    if (text.length>(['/api/portrait','/api/profiles','/api/owner/announce'].includes(req.url)?65536:4096)) fail(413,'Request too large.');
  }
  try {
    const value=JSON.parse(text);
    if (value && typeof value==='object' && !Array.isArray(value)) return value;
  } catch {}
  fail(400,'Invalid request.');
}
async function file(req,res,path,snapshot,contentType) {
  let bytes=snapshot??await readFile(path).catch(()=>fail(404,'File not found.'));
  const ext=extname(typeof path==='string'?path:path.pathname);
  if(ext==='.html'){
    const nonce=randomBytes(18).toString('base64');
    // The module preload and its entry script share this response's nonce.
    bytes=Buffer.from(bytes.toString('utf8').replaceAll('__ENTRY_NONCE__',nonce));
    res.setHeader('Content-Security-Policy',res.openflixPolicy+"; script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic'");
  }
  res.writeHead(200,{'Content-Type':contentType??types[ext],'Content-Length':bytes.length}).end(req.method==='HEAD'?null:bytes);
}

export async function createApp({home=defaultHome,library,origin=process.env.OPENFLIX_ORIGIN,cacheOptions={},tls,localAccess=false,scanSeconds=60,
  highlightFeeds=false,googleClient,onlineMedia=false,weeklyFeeds=false,tmdb=false}={}) {
  if(tls && !origin) throw Error('Set OPENFLIX_ORIGIN for HTTPS.');
  if (origin && (new URL(origin).protocol!=='https:' || origin!==new URL(origin).origin)) throw Error('Set OPENFLIX_ORIGIN to the exact HTTPS origin, without a trailing slash.');
  // Freeze the web release at startup so ongoing source edits cannot change a
  // public deployment before the next successful gate and deliberate restart.
  const release=await webRelease(join(root,'public'),assets);
  let lib=loadLibrary(home,library);
  const oauth=origin&&(googleClient??await googleConfig(home,origin));
  const store=openStore(home);
  const activity=createActivity(store);
  const google=oauth?googleAccess(store,origin,oauth):null;
  const guests=guestAccess(store);
  // Keep a separate SQLite transaction open for this process only. A second
  // launch must not sweep another server's unfinished .part files.
  const lock=new DatabaseSync(join(home,'instance.sqlite'));
  let index,trends,scenes,cache,refreshing,quota,providers,prefs,mail,serviceMedia,warmer;
  const sources=createSources(home,()=>refresh(true));
  async function refresh(again=false){
    if(refreshing)return again?refreshing.then(()=>refresh()):refreshing;
    const inventory=scanFolders(home,{persist:true}).then(({titles,counts})=>({next:loadLibrary(home,library,titles),counts}));
    refreshing=inventory.then(({next,counts})=>{
      if(index)next.bindCatalog(row=>index.identify(row,trends.get(row.id)),index.ambiguous);
      if(onlineMedia)for(const t of next.catalog){
        const tags=next.tagged.get(t.id);
        if(!t.fromFolder&&t.description&&!tags)continue;
        const explicit=tags?.map(id=>providers.get(id)).find(row=>row?.kind===t.kind);
        const item=explicit||providers.identify(t);
        if(item&&next.matchResults([item])[0].playableId===t.id)t.mediaId=item.id;
      }
      // Only unlocked viewers receive this revision. Hash public metadata,
      // never paths, file contents, or private viewing history.
      next.revision=createHash('sha256').update(JSON.stringify([next.catalog,trends.snapshot().updated,index?.info?.date])).digest('hex').slice(0,24);
      next.byId=new Map(next.catalog.map(t=>[t.id,t]));
      mail.reconcileRequests(next);
      mail.reconcileReminders(next.byId);
      lib=next;
      return counts;
    }).finally(()=>{refreshing=null;});
    return refreshing;
  }
  try {
    lock.exec('BEGIN EXCLUSIVE');
    prefs=preferences(store);
    mail=notifications(store);
    providers=openProviders(home);
    const linkIndex=()=>index?.link(providers.listings(),id=>trends.get(id));
    trends=createTrends(home,providers,{teaser:row=>promos?.teaser(row),onUpdate(snapshot){
      providers.setTrends(snapshot);
      linkIndex();
      warmer?.refresh(snapshot);
      return refresh();
    }});
    if(trends.snapshot().updated)providers.setTrends(trends.snapshot());
    if(tmdb){
      index=titleIndex(home,{onUpdate(){linkIndex();return refresh(true);}});
      linkIndex();
    }
    scenes=createScenes(home,trends);
    cache=await createCache({dir:join(home,'cache'),...cacheOptions,
      ...(import.meta.main&&process.platform==='win32'?{scanFile}:{})});
    await refresh();
    quota=createQuota(store,cache,()=>lib);
    serviceMedia=serviceAssets(home,providers);
  } catch(error) {
    scenes?.close();providers?.close();trends?.close();lock.close();store.close();
    await index?.close();
    await cache?.close();
    if(error.errcode===5)throw Error('Openflix is already running for this data directory.');
    throw error;
  }
  const highlights=createHighlights(providers,{...highlightFeeds,onCharts(rows){
    warmer?.charts(rows.map(row=>trends.get(row.id)??row));
  }});
  const promos=onlineMedia===true?catalogMedia(titleIds(home),{home}):onlineMedia;
  if(onlineMedia===true){
    warmer=artWarmer(promos);
    warmer.refresh(trends.snapshot());
  }
  // Do not make remote requests when browsing a shelf. Use the latest
  // weekly snapshot or a cached plot, otherwise return useful local facts.
  function describe(item,local){
    const source=local===item?providers.get(item.mediaId):item;
    const row=source&&trends.get(source.id);
    const plot=row?.description||(source&&promos?.cachedSynopsis?.(row||source));
    return describeTitle(item,{local,source,plot});
  }
  async function decorateMedia(rows){
    const items=await serviceMedia.decorate(rows);
    return items.map(item=>{
      const local=item.playableId&&lib.byId.get(item.playableId);
      return describe(promos&&!item.id.startsWith('db-')?{...item,mediaId:item.id}:item,local);
    });
  }
  if(highlightFeeds)highlights.start();
  if(weeklyFeeds){trends.start();scenes.start();index?.start();}
  function listed(rows,requested){
    return lib.matchResults(rows).map(r=>({...r,requested:requested.has(r.id)}));
  }
  // Keep dated additions and chart rank independent from the Netflix badge.
  // Home interleaves the two separately ranked lists when no type is chosen.
  async function shelf(provider,kind,sort,limit,requested){
    const lists=trends.snapshot().shelves.filter(s=>s.provider===provider&&s.sort===sort&&
      (!kind||kind==='all'||s.kind===kind));
    const rows=lists.flatMap(s=>s.items);
    rows.sort((a,b)=>sort==='latest'?b.added.localeCompare(a.added):a.rank-b.rank);
    // The shared search index omits trailers. Reuse the validated weekly
    // metadata for each chart title without making per-card teaser requests.
    const items=rows.slice(0,limit).map(row=>{
      const item=providers.get(row.id);
      if(!item||item.kind!==row.kind)return;
      const youtube=trends.get(row.id)?.youtube;
      return youtube?{...item,youtube}:item;
    }).filter(Boolean);
    return decorateMedia(highlights.decorate(listed(items,requested)));
  }
  async function homeRows(kind,requested){
    // Fetch each chart once. Supply ordinary results only for services
    // without ranked rows. No other viewer's request flags are cached here.
    const revision=lib.revision,limit=14;
    const services=providers.list();
    const pages=await Promise.allSettled(services.map(async({id})=>{
      const {results,total}=providers.search({provider:id,kind,limit});
      const [top,latest]=await Promise.all(['top','latest'].map(sort=>shelf(id,kind,sort,limit,requested)));
      const fallback=top.length||latest.length?[]:await decorateMedia(highlights.decorate(listed(results,requested)));
      const chartRegion=trends.snapshot().shelves.find(s=>s.provider===id)?.region;
      return [id,{total,top,latest,results:fallback,chartRegion}];
    }));
    const batches=[],missing=[];
    pages.forEach((p,i)=>p.status==='fulfilled'?batches.push(p.value):missing.push(services[i].id));
    if(!batches.length)fail(503,'Could not load the title rows. Try again.');
    const popular=index?.popular(kind,limit);
    if(popular)popular.results=await decorateMedia(listed(popular.results,requested));
    return {revision,batches,missing,popular};
  }
  function libraryMatches({provider='all',kind='all',q=''}){
    const term=fold(q);
    if(provider!=='all'||!term)return [];
    return lib.catalog.filter(t=>{
      if(kind!=='all'&&t.kind!==kind)return false;
      const matches=label=>label&&fold(String(label)).includes(term);
      if(String(t.tmdbId??'')===term)return true;
      if(![t.title,t.year,t.genre].some(matches)&&!t.episodes?.some(e=>matches(e.title)))return false;
      const entry=providers.identify(t);
      return !(entry&&(matches(entry.title)||String(entry.year)===term)&&lib.matchResults([entry])[0].playableId===t.id);
    }).map(t=>t.id);
  }
  function listing(profile,id){
    if(typeof id!=='string'||id.length>40)return;
    const item=providers.get(id)??index?.get(id)??highlights.get(id);
    if(item||typeof id!=='string'||!/^(?:db-[ms]-[1-9]\d{0,8}|ph-\d{1,15}|jw-[ms]-\d{1,12}|tt\d{7,12}|Q\d{1,12})$/.test(id))return item;
    // A saved request can outlive the chart. Only its owner may retrieve it.
    const saved=store.get('SELECT id,title,year,kind FROM title_requests WHERE profile=? AND id=?',profile,id);
    return saved&&{...saved,providers:id.startsWith('ph-')?['netflix']:[]};
  }
  const scanner=setInterval(()=>refresh().catch(()=>console.warn('Openflix could not refresh the library. Check your media folders.')),scanSeconds*1000);
  scanner.unref();
  const cleanup=setInterval(()=>store.prune(),3600000);
  cleanup.unref();
  async function handle(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.openflixPolicy=(onlineMedia||weeklyFeeds)?contentPolicy:contentPolicy.replace("frame-src https://www.youtube-nocookie.com/embed/","frame-src 'none'");
    res.setHeader('Content-Security-Policy',res.openflixPolicy+"; script-src 'self'");
    res.setHeader('X-Robots-Tag',robots);
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Vary','Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Permissions-Policy','geolocation=(), camera=(), microphone=(), payment=(), usb=(), serial=(), hid=(), display-capture=(), fullscreen=(self)');
    const {port}=server.address();
    const local=['http://127.0.0.1:'+port,'http://localhost:'+port];
    const secure=origin&&'https://'+req.headers.host===origin;
    const requestOrigin=secure?origin:'http://'+req.headers.host;
    if(!secure&&((origin&&(!localAccess||tls))||!local.includes(requestOrigin)||req.socket.remoteAddress!=='127.0.0.1'))
      fail(403,'Invalid origin.');
    if(secure)res.setHeader('Strict-Transport-Security','max-age=604800');
    const prefix=secure?'__Host-':'';
    const cookie=(key,value,maxAge)=>prefix+key+'='+value+'; Path=/; HttpOnly; SameSite=Strict'+
      (secure?'; Secure':'')+(maxAge===undefined?'':'; Max-Age='+maxAge);
    const grantCookie=value=>cookie('viewer',value,value?undefined:0);
    if (req.method==='GET'&&req.url==='/healthz') {
      res.setHeader('Access-Control-Allow-Origin','*');
      res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
      return res.writeHead(204).end();
    }
    if (req.headers.origin && req.headers.origin!==requestOrigin) fail(403,'Invalid origin.');
    const path=req.url.split('?')[0], post=req.method==='POST';
    const googleReturn=secure&&google&&(path===googleCallback||path==='/connect')&&req.method==='GET';
    const site=req.headers['sec-fetch-site'];
    const entrance=req.method==='GET' && (googleReturn||['/', '/index.html','/offline.html'].includes(path))
      && req.headers['sec-fetch-mode']==='navigate' && req.headers['sec-fetch-dest']==='document';
    if(site&&site!=='same-origin'&&site!=='none'&&!entrance)
      fail(403,'Open this page directly to continue.');
    if (!post && !['GET','HEAD'].includes(req.method)) fail(405,'Unsupported method.');
    // A public build ID never reads cookies or refreshes a device/profile grant.
    if (req.method==='GET' && req.url==='/api/version') return send(res,{version:release.version});
    // A redirected document only loads the shell. The same-origin POST below
    // consumes the code with the original browser's Strict, HttpOnly cookies.
    const asset=path==='/'||googleReturn?'index.html':path.slice(1);
    if (!post && release.files.has(asset)) {
      // A deployment halfway through an offline install must reject the
      // mixed shell. Cache.addAll then retains the previous complete copy.
      const expected=req.headers['x-openflix-shell'];
      if(expected!==undefined&&expected!==release.version)fail(409,'The app changed. Retry the update.');
      if (/\.(png|woff2|webp|svg)$/.test(asset))res.setHeader('Cache-Control','private, max-age=86400');
      return file(req,res,join(root,'public',asset),release.files.get(asset),asset.endsWith('.js')?moduleType:undefined);
    }
    if (post && (req.headers.origin!==requestOrigin || req.headers['x-openflix']!=='1')) fail(403,'Please use Openflix to make this request.');
    const data=post?await body(req):{};
    const route=req.method+' '+path;
    const token=readCookie(req,prefix+'device');
    const currentSession=()=>store.session(token,readCookie(req,prefix+'viewer'),false);
    const s=currentSession();
    const state=(session=s)=>{
      const result=prefs.state(store.state(session));
      result.discovery=!!(weeklyFeeds||onlineMedia||highlightFeeds||index);
      if(result.step==='home'){
        result.reminders=mail.reminders(result.active);
        result.titleIndex=!!index;
      }
      if(secure&&google)result.google=google.describe(session);
      return result;
    };
    if (route==='GET /api/state') return send(res,state());
    if (route==='POST /api/entry'){
      // Only retain a profile already authorized by both cookies. The ID in
      // the tab's history is a match check, never a way to grant access.
      if(s?.active&&data.resume!==s.active){
        store.run('UPDATE devices SET active=NULL,grantHash=NULL WHERE token=?',s.token);
        res.setHeader('Set-Cookie',grantCookie(''));
        s.active=null;
      }
      return send(res,state());
    }
    if (secure&&google&&route==='POST /api/google/start'){
      const flow=google.start(s,data,readCookie(req,prefix+'google'));
      res.setHeader('Set-Cookie',cookie('google',flow.binding,600));
      return send(res,{url:flow.url});
    }
    if (secure&&google&&route==='POST /api/google/device/start'){
      const {binding,id,code}=google.deviceStart(s,data,readCookie(req,prefix+'appGoogle'));
      res.setHeader('Set-Cookie',cookie('appGoogle',binding,300));
      return send(res,{id,code});
    }
    const deviceAction=route==='POST /api/google/device/check';
    if (secure&&google&&(deviceAction||route==='POST /api/google/finish')){
      const name=deviceAction?'appGoogle':'google';
      const binding=readCookie(req,prefix+name);
      const result=deviceAction?google.deviceAction(binding,data,s):await google.finish(binding,data,currentSession);
      if(result.pending||result.account)return send(res,result);
      const clear=cookie(name,'',0);
      res.setHeader('Set-Cookie',clear);
      if(!result.token)return send(res,result);
      res.setHeader('Set-Cookie',[clear,cookie('device',result.token,2592000),grantCookie('')]);
      const device=store.session(result.token);
      store.labelDevice(device,req.headers['user-agent'],data.tv===true);
      return send(res,state(device));
    }
    if (route==='POST /api/verify') {
      if (s) fail(409,'This device is already linked. Refresh to continue.');
      const value=store.verify(data.pin,req.socket.remoteAddress);
      res.setHeader('Set-Cookie',[cookie('device',value,2592000),grantCookie('')]);
      const device=store.session(value);
      store.labelDevice(device,req.headers['user-agent'],data.tv===true);
      return send(res,state(device));
    }
    if (!s) fail(401,'Sign in with a new access PIN.');
    if (route==='POST /api/logout') {
      store.run('DELETE FROM devices WHERE token=?',s.token);
      res.setHeader('Set-Cookie',[cookie('device','',0),grantCookie('')]);
      return send(res,state(null));
    }
    if (route==='POST /api/email'){
      mail.register(s,data.email);
      return send(res,state());
    }
    if (route==='POST /api/lock') {
      store.run('UPDATE devices SET active=NULL,grantHash=NULL WHERE token=?',s.token);
      res.setHeader('Set-Cookie',grantCookie(''));
      s.active=null;
      return send(res,state());
    }
    if (route==='POST /api/profiles'||route==='POST /api/unlock') {
      // Download reauthentication in a refreshed tab must never switch users.
      if(route==='POST /api/unlock'&&data.confirmViewer===true&&
        (!s.active||s.active!==data.id||store.state(s).deviceId!==data.deviceId))
        fail(409,'Your session changed. Refresh Openflix and try again.');
      const grant=store.openProfile(s,data,route.endsWith('profiles'));
      store.labelDevice(s,req.headers['user-agent'],data.tv===true);
      res.setHeader('Set-Cookie',grantCookie(grant));
      return send(res,state(store.session(token,grant)));
    }
    if (!s.active) fail(401,'Unlock a profile to continue.');
    if (path.startsWith('/scene/ranked.')) {
      const selected=scenes.snapshot().clips.find(c=>path==='/scene/ranked.'+c.youtube&&providers.get(c.id));
      return serveRankedScene(home,selected,req,res);
    }
    if (path.startsWith('/scene/')) return serveScene(home,lib.media.get(path.slice(7)),req,res);
    if (post && data.viewer!==s.active) fail(409,'The active profile has changed. Refresh to continue.');
    if(route==='POST /api/activity'){
      activity.report(s,data,lib);
      return send(res,{ok:true});
    }
    if(path==='/api/email-access'||path.startsWith('/api/email-access/')||path.startsWith('/api/owner/')){
      // A profile PIN or a typed email never confers owner permissions.
      if(!store.isOwner(s))fail(403,'This setting is reserved for the library owner.');
      if(route==='GET /api/owner/sources')return send(res,await sources.list());
      if(route==='POST /api/owner/sources'){
        store.limit('source-changes-'+s.household,30,60000);
        return send(res,await sources.update(data));
      }
      if(route==='GET /api/email-access')return send(res,guests.list());
      if(route==='GET /api/owner/activity')return send(res,activity.snapshot(s,lib));
      if(path==='/api/owner/storage'){
        if(post){
          if(!Number.isSafeInteger(data.limitGB)||data.limitGB<1||data.limitGB>100000||
              Object.keys(data).some(key=>key!=='viewer'&&key!=='limitGB'))
            fail(400,'Choose a whole number from 1 to 100,000 GB.');
          store.limit('storage-changes-'+s.household,12,60000);
        }else if(req.method!=='GET')fail(405,'Use Settings to manage cache storage.');
        const {limitGB,usedBytes}=await (post?cache.setStorageLimit(data.limitGB):cache.storage());
        return send(res,{limitGB,usedBytes});
      }
      if(route==='GET /api/owner/audience')return send(res,{accounts:mail.audience(),requests:prefs.queue()});
      if(route==='POST /api/owner/announce'){
        store.limit('announcements-'+s.household,10,60000);
        if(data.confirm!==true||!Array.isArray(data.recipients)||data.recipients.length>75||
          data.recipients.some(id=>typeof id!=='string'||id.length!==36))
          fail(400,'Review and confirm up to 75 recipients.');
        mail.publish(data.title,data.body,data.recipients);
        return send(res,{sent:new Set(data.recipients).size});
      }
      if(!post)fail(405,'Use the access controls in Settings.');
      store.limit('guest-changes-'+s.household,30,60000);
      if(route==='POST /api/email-access/grant')return send(res,guests.grant(data.email));
      if(route==='POST /api/email-access/pin')return send(res,guests.pin(data.id));
      if(route==='POST /api/email-access/revoke')return send(res,guests.revoke(data.id,data.confirm));
      fail(404,'Unknown access action.');
    }
    if(interactions.has(route))res.once('finish',()=>{
      if(res.statusCode<300)store.touch(s);
    });
    if (route==='GET /api/notifications') return send(res,mail.inbox(s,store.isOwner(s)));
    if (route==='GET /api/devices') return send(res,store.accountDevices(s));
    if (route==='POST /api/devices/remove') {
      if(data.confirm!==true||typeof data.id!=='string'||!/^[a-f0-9]{16}$/.test(data.id))
        fail(400,'Choose a device and confirm its removal.');
      return send(res,store.removeDevice(s,data.id));
    }
    if (route==='POST /api/notifications/read') return send(res,mail.read(s,data.id,store.isOwner(s)));
    if(route==='POST /api/reminder'){
      store.limit('reminder-'+s.active,60,60000);
      return send(res,mail.reminder(s,data,lib.byId));
    }
    if (route==='POST /api/portrait') {
      store.picture(s,data.avatar);
      return send(res,state());
    }
    if(route==='POST /api/synopsis'||promos&&route==='POST /api/teaser'){
      const synopsis=route==='POST /api/synopsis';
      store.limit((synopsis?'synopsis-':'teaser-')+s.household,180,60000);
      if(typeof data.id!=='string'||data.id.length>24)fail(400,'Choose a listing.');
      const item=listing(s.active,data.id);
      if(!item)fail(404,'Choose a listing.');
      const source=trends.get(item.id)??item;
      if(!synopsis)return send(res,{youtube:await promos.teaser(source)??null});
      const available=describe(item);
      if(available.hasSynopsis)return send(res,{description:available.description});
      // Keep the catalog's local facts intact on a miss. The next visit
      // may obtain a plot after the upstream failure cache expires.
      const plot=synopsisText(await promos?.synopsis?.(source));
      return send(res,{description:plot||null});
    }
    const still=!post&&promos&&/^\/service-art\/(wide|poster)\/(Q[1-9]\d{0,11}|tt\d{7,12}|ph-\d{1,15}|jw-[ms]-[1-9]\d{0,11})$/.exec(path);
    if(still){
      store.limit('stills-'+s.household,1000,60000);
      const item=trends.get(still[2])??highlights.get(still[2])??listing(s.active,still[2]);
      if(!item)fail(404,'Choose a listing.');
      const picture=await promos.picture(item,still[1]==='poster');
      if(!picture)return res.writeHead(204).end();
      res.writeHead(200,{'Content-Type':picture.type,'Content-Length':picture.data.length,
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
      return res.end(req.method==='HEAD'?undefined:picture.data);
    }
    if (!post && (path.startsWith('/service-art/')||path.startsWith('/preview/service-')))
      return serviceMedia.serve(path,req,res);
    const userCache=quota.forProfile(s.active);
    // Older clients purge every profile's downloads from the household list.
    // Require the viewer-bound protocol before sending inventory or removing a title.
    if(route==='GET /api/quota'||(route==='POST /api/release'&&data.scope!=='profile'))
      fail(409,'Update Openflix to manage storage for this profile.');
    if (route==='POST /api/quota') {
      if(data.offline!==undefined&&(!Array.isArray(data.offline)||data.offline.length>20||
        data.offline.some(id=>typeof id!=='string'||!id||id.length>96)))fail(400,'Check your download list.');
      return send(res,quota.list(s.active,data.offline));
    }
    if (route==='POST /api/release') return send(res,await quota.release(s.active,data.id));
    if (route==='POST /api/settings') {
      prefs.save(s.active,data.settings);
      return send(res,state());
    }
    if(route==='GET /api/clips'){
      store.limit('clips-'+s.household,60,60000);
      const {updated,clips}=scenes.snapshot();
      const playlist=clips.filter(clip=>providers.get(clip.id));
      const rows=playlist.map(({id})=>providers.get(id));
      const [results,available]=await Promise.all([
        decorateMedia(listed(rows,prefs.requests(s.active))),rankedSceneIds(home,playlist)
      ]);
      // Discovery artwork can also carry a trailer. Only emit the selected scene.
      return send(res,{updated,results:results.map((row,i)=>{
        const {rank,youtube,sceneTitle,channel,duration,vertical}=playlist[i];
        const sceneId=available.get(youtube);
        return {...row,rank,youtube,sceneTitle,channel,duration,vertical,...(sceneId?{sceneId}:{})};
      })});
    }
    if (route==='POST /api/providers'||route==='POST /api/search'){
      if(route==='POST /api/search'&&(typeof data.q!=='string'||!data.q.trim()))fail(400,'Enter a title.');
      store.limit('providers-'+s.household,180,60000);
      const requested=prefs.requests(s.active);
      if(route==='POST /api/providers'&&data.batch===true){
        if(data.shelves!==true||data.provider!=='all'||!['all','movie','series'].includes(data.kind)||
           data.limit!==14||data.q||data.offset)fail(400,'Choose a valid Home category.');
        return send(res,await homeRows(data.kind,requested));
      }
      const supplement=data.q?highlights.ranked(lib,requested):[];
      const base=providers.search(data,supplement);
      const page=index?await index.search(data,base,offset=>providers.search({...data,offset},supplement)):base;
      const results=listed(page.results,requested);
      const extra=data.shelves===true?{
        chartRegion:trends.snapshot().shelves.find(s=>s.provider===data.provider)?.region,
        top:await shelf(data.provider,data.kind,'top',page.limit,requested),
        latest:await shelf(data.provider,data.kind,'latest',page.limit,requested)
      }:{};
      return send(res,{...page,...extra,libraryIds:libraryMatches(data).filter(id=>!results.some(row=>row.playableId===id)),revision:lib.revision,
        results:await decorateMedia(highlights.decorate(results)),services:providers.list()});
    }
    if (route==='POST /api/request'){
      const item=listing(s.active,data.id);
      if(!item||typeof data.want!=='boolean')fail(400,'Choose a listing.');
      store.limit('request-'+s.household,30,60000);
      if(prefs.request(s.active,item,data.want))mail.reconcileRequests(lib);
      return send(res,{requested:data.want});
    }
    if(route==='GET /api/requests'){
      const rows=[...prefs.requests(s.active)].map(id=>listing(s.active,id)).filter(Boolean);
      return send(res,{revision:lib.revision,results:await decorateMedia(highlights.decorate(lib.matchResults(rows)))});
    }
    if (route==='POST /api/delete-profile') {
      store.run('DELETE FROM profiles WHERE id=? AND household=?',s.active,s.household);
      res.setHeader('Set-Cookie',grantCookie(''));
      s.active=null;
      return send(res,state());
    }
    if (route==='GET /api/catalog'){
      const snapshot=lib;
      const availability={};
      if(req.url==='/api/catalog?since='+snapshot.revision)return send(res,{unchanged:true,...availability});
      const charts=await decorateMedia(highlights.ranked(snapshot,prefs.requests(s.active)));
      const titles=highlights.decorate(snapshot.catalog).map(item=>describe(item,item));
      return send(res,{revision:snapshot.revision,titles:await serviceMedia.libraryPreviews(titles,snapshot.media),
        charts,highlightsPending:highlights.pending,...availability});
    }
    if (lib.assets.has(path)&&!post) return file(req,res,lib.assets.get(path));
    // A listing and a library file can have the same ID. Keep the two
    // namespaces separate, and never resolve a private free-text request as art.
    const catalogKey=id=>typeof id==='string'&&
      /^catalog:(?:db-[ms]-[1-9]\d{0,8}|ph-\d{1,15}|jw-[ms]-[1-9]\d{0,11}|tt\d{7,12}|Q[1-9]\d{0,11})$/.test(id);
    if (route==='POST /api/saved-listings') {
      if(!Array.isArray(data.ids)||!data.ids.length||data.ids.length>48||!data.ids.every(catalogKey))
        fail(400,'Choose up to 48 saved listings.');
      store.limit('saved-listings-'+s.household,180,60000);
      const ids=[...new Set(data.ids)];
      const slots=ids.map(()=>'?').join(',');
      const owned=new Set(store.all(`SELECT title FROM saved WHERE profile=? AND title IN (${slots})
        UNION SELECT title FROM likes WHERE profile=? AND title IN (${slots})`,
        s.active,...ids,s.active,...ids).map(row=>row.title));
      const rows=ids.filter(id=>owned.has(id)).map(id=>listing(s.active,id.slice(8))).filter(Boolean);
      const results=await decorateMedia(highlights.decorate(listed(rows,prefs.requests(s.active))));
      if(currentSession()?.active!==s.active)fail(401,'Unlock a profile to continue.');
      return send(res,{results});
    }
    if (route==='POST /api/like'||route==='POST /api/list') {
      const {id}=data;
      if(!lib.titles.has(id)&&!(catalogKey(id)&&listing(s.active,id.slice(8))))fail(400,'Choose a title.');
      if(route==='POST /api/like')store.rate(s.active,id,data.liked,data.rating);
      else{
        if(typeof data.saved!=='boolean')fail(400,'Choose a title.');
        if(data.saved)store.run('INSERT OR REPLACE INTO saved VALUES(?,?,?)',s.active,id,Date.now());
        else store.run('DELETE FROM saved WHERE profile=? AND title=?',s.active,id);
      }
      return send(res,state());
    }
    if (route==='POST /api/previews') {
      if (!Array.isArray(data.ids)||!data.ids.length||data.ids.length>12||data.ids.some(id=>!lib.media.has(id)))
        fail(400,'Choose up to 12 videos.');
      store.limit('preview-'+s.household,180,60000);
      const selected=[...new Set(data.ids)].map(id=>lib.media.get(id));
      const results=await Promise.all(selected.map(async item=>{
        const kind=await findPreview(home,item,userCache).catch(()=>null);
        return {id:item.id,kind};
      }));
      return send(res,{results});
    }
    if (path.startsWith('/preview/')&&!post) {
      const item=lib.media.get(path.slice(9));
      if (!item) fail(404,'Preview not found.');
      return servePreview(home,item,userCache,req,res);
    }
    if (path.startsWith('/media/')&&!post) {
      const item=lib.media.get(path.slice(7));
      if (!item) fail(404,'Video not found.');
      return userCache.serve(item,req,res);
    }
    if (['POST /api/play','POST /api/status','POST /api/progress'].includes(route)) {
      const item=lib.media.get(data.id);
      if (!item) fail(404,'This title has no video on the server.');
      if(route!=='POST /api/progress'){
        const start=route==='POST /api/play';
        if(start)store.limit('play-'+s.household,40,60000);
        const budget=Number.isSafeInteger(data.wait)?Math.min(1800,data.wait):0;
        const until=Date.now()+budget;
        let result=await (start?userCache.start(item):userCache.status(item));
        if(result.state==='loading'&&budget>0){
          const remaining=until-Date.now();
          const completed=cache.completion?.(item);
          if(remaining>0){
            if(completed)await waitForMedia(res,remaining,completed);
            if(res.destroyed)return;
            if(currentSession()?.active!==s.active)fail(401,'Unlock a profile to continue.');
            result=await userCache.status(item);
          }
          if(result.state==='loading')result={...result,waited:true};
        }
        return send(res,result);
      }
      const {seconds,duration}=data;
      if (![seconds,duration].every(Number.isFinite)||duration<=0||seconds<0||seconds>duration||duration>604800) fail(400,'Invalid playback position.');
      if (seconds/duration>0.97 || seconds<1) store.run('DELETE FROM progress WHERE profile=? AND item=?',s.active,item.id);
      else store.run('INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?)',s.active,item.id,seconds,duration,Date.now());
      return send(res,{ok:true});
    }
    fail(404,'Page not found.');
  }
  const network=tls?https:http;
  const server=network.createServer({...tls,requestTimeout:15000,headersTimeout:10000},(req,res)=>handle(req,res).catch(err=>{
    if (res.headersSent) return res.destroy();
    send(res,{error:err.status?err.message:'The server could not finish your request.'},err.status||500);
  }));
  return {store,server,cache,refresh,async close(){
    await index?.close();
    highlights.close();
    scenes.close();
    trends.close();
    warmer?.close();
    if(promos)promos.close();
    clearInterval(scanner);
    await refreshing?.catch(()=>{});
    clearInterval(cleanup);
    const closing=new Promise(resolve=>server.close(resolve));
    server.closeAllConnections();
    await closing;
    activity.close();
    await cache.close();
    providers.close();
    lock.close();
    store.close();
  }};
}
if (import.meta.main) {
  const {OPENFLIX_CERT:cert,OPENFLIX_KEY:key,OPENFLIX_ORIGIN:origin,OPENFLIX_BIND:bind='127.0.0.1'}=process.env;
  const port=Number(process.env.PORT||4880);
  if(!Number.isInteger(port)||port<=0||port>65535) throw Error('Invalid port.');
  if(!isIP(bind)||(!cert&&bind!=='127.0.0.1')||!!cert!==!!key)
    throw Error('Set OPENFLIX_CERT, OPENFLIX_KEY and OPENFLIX_ORIGIN before using an explicit network address.');
  const tls=cert?{cert:await readFile(cert),key:await readFile(key),minVersion:'TLSv1.2'}:undefined;
  const discovery=process.env.OPENFLIX_DISCOVERY==='1';
  process.umask(0o077);
  const app=await createApp({...serverSettings(),tls,tmdb:discovery&&process.env.OPENFLIX_TMDB==='1',onlineMedia:discovery,weeklyFeeds:discovery,highlightFeeds:discovery});
  app.server.once('error',err=>{
    console.error(err.code==='EADDRINUSE'?'This port is already in use. Check for a running Openflix server.':'Cannot start the listener. Check the host and port.');
    process.exitCode=1;app.close();
  });
  app.server.listen({port,host:bind},()=>{
    console.log('Openflix is listening at '+(origin||'http://127.0.0.1:'+port));
    console.log('Run npm run setup in a second terminal for an owner PIN.');
  });
  app.store.run('CREATE TABLE IF NOT EXISTS shutdown (id INTEGER PRIMARY KEY CHECK (id=1))');
  app.store.run('DELETE FROM shutdown');
  const monitor=setInterval(()=>{
    if(app.store.get('SELECT id FROM shutdown WHERE id=1'))shutdown();
  },2000);
  monitor.unref();
  let stopping=false;
  function shutdown(){
    if(stopping)return;
    stopping=true;
    clearInterval(monitor);
    app.close().catch(()=>{process.exitCode=1;});
  }
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
}
