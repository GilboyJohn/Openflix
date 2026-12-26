// Only explicitly public resources belong in Cache Storage. No API responses,
// viewing history, server video, session information or private artwork.
const build='__OPENFLIX_BUILD__';
const cacheName='openflix-shell-'+build;
const shell=/* offline assets */['/offline.html','/offline.js','/offline.css','/ui.js','/tokens.css','/brand.svg','/filmwall.svg','/appearance.js',
  '/mobile.css','/my-openflix.js','/my-openflix.css',
  '/player.js','/player.css','/moments.js','/moments.css','/avatars.js','/avatars.css','/portrait-catalog.js',
  '/style.css','/fonts/display.woff2','/fonts/sans.woff2','/icon-192.png','/icon-512.png','/manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll(shell.map(path=>new Request(path,{cache:path.startsWith('/static/')?'default':'reload',credentials:'omit',redirect:'error',
    headers:{'X-Openflix-Shell':build}})));
  // Let existing controlled pages finish their offline video streams.
  // A replacement worker activates once those pages have gone away.
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('openflix-shell-')&&name!==cacheName)await caches.delete(name);
  await self.clients.claim();
})()));

async function publicFile(request,navigation){
  const packed=new URL(request.url).pathname.startsWith('/static/');
  if(packed||self.navigator.onLine===false){
    const stored=await caches.match(navigation?'/offline.html':request,{cacheName,ignoreVary:true});
    if(stored)return stored;
  }
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),navigation?8000:4500);
  try{
    const response=await fetch(request,{signal:controller.signal});
    if(response.status<500)return response;
  }catch{/* Network unavailable. */}
  finally{clearTimeout(timeout);}
  const cache=await caches.open(cacheName);
  return await cache.match(navigation?'/offline.html':request,{ignoreVary:true})||Response.error();
}

// Ask only the requesting page. The unlocked key never leaves that page.
// Each pull requests at most one encrypted chunk's worth of plaintext.
function ask(client,copy,offset,track){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    const timeout=setTimeout(()=>{port1.close();reject(Error('Offline player unavailable'));},15000);
    port1.onmessage=({data})=>{
      clearTimeout(timeout);
      port1.close();
      if(!data)reject(Error('Locked download'));else resolve(data);
    };
    client.postMessage({type:'openflix-read',copy,offset,track},[port2]);
  });
}
function rangeFor(value,bytes){
  if(!value)return [0,bytes-1];
  const parts=/^bytes=(\d*)-(\d*)$/i.exec(value);
  if(!parts||(!parts[1]&&!parts[2]))return;
  const first=parts[1]?Number(parts[1]):Math.max(0,bytes-Number(parts[2]));
  const last=parts[1]&&parts[2]?Math.min(Number(parts[2]),bytes-1):bytes-1;
  if(Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first<=last)return [first,last];
}
async function offlineVideo(event,copy,track){
  const {request,clientId}=event;
  const client=clientId&&await self.clients.get(clientId);
  const denied=()=>new Response(null,{status:403,headers:{'Cache-Control':'no-store'}});
  if(!client||client.type!=='window')return denied();
  if(track!==undefined){
    if(request.destination!=='track')return denied();
    const bytes=await ask(client,copy,undefined,track).catch(()=>null);
    if(!(bytes instanceof ArrayBuffer))return denied();
    return new Response(bytes,{headers:{'Content-Type':'text/vtt; charset=utf-8','Cache-Control':'private, no-store',
      'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}});
  }
  if(request.destination!=='video')return denied();
  const bytes=await ask(client,copy,null).catch(()=>0);
  if(!Number.isSafeInteger(bytes)||bytes<1)return denied();
  const header=request.headers.get('Range');
  const range=rangeFor(header,bytes);
  const headers={'Cache-Control':'private, no-store','Content-Type':'video/mp4',
    'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'};
  if(!range)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+bytes}});
  let [offset,last]=range;
  headers['Content-Length']=String(last-offset+1);
  if(header)headers['Content-Range']='bytes '+offset+'-'+last+'/'+bytes;
  let cancelled=false;
  const stream=new ReadableStream({
    async pull(controller){
      const data=await ask(client,copy,offset);
      if(cancelled)return;
      const length=Math.min(data.byteLength,last-offset+1);
      if(!length)throw Error('Incomplete download');
      controller.enqueue(new Uint8Array(data,0,length));
      offset+=length;
      if(offset>last)controller.close();
    },
    cancel(){cancelled=true;}
  });
  return new Response(stream,{status:header?206:200,headers});
}
self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==location.origin)return;
  const movie=/^\/offline-video\/([a-f0-9]{32})$/.exec(url.pathname);
  const track=/^\/offline-track\/([a-f0-9]{32})\/(\d{1,2})\.vtt$/.exec(url.pathname);
  if(movie)event.respondWith(offlineVideo(event,movie[1]));
  else if(track)event.respondWith(offlineVideo(event,track[1],Number(track[2])));
  else if(request.mode==='navigate'&&(url.pathname==='/'||url.pathname==='/offline.html'))
    event.respondWith(publicFile(request,true));
  else if(shell.includes(url.pathname)&&!url.search)
    event.respondWith(publicFile(request,false));
});
