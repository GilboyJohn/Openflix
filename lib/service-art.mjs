import {constants} from 'node:fs';
import {open,readdir,realpath} from 'node:fs/promises';
import {join,relative} from 'node:path';
import {findPreview,servePreview} from './previews.mjs';

const code=/^(?:Q[1-9]\d{0,11}|tt\d{7,12}|jw-[ms]-[1-9]\d{0,11})$/;
const ext=new Map([['jpg','image/jpeg'],['webp','image/webp'],['png','image/png']]);
const limit=4*1024**2;
const directory=dir=>readdir(dir,{withFileTypes:true}).catch(()=>[]);
const noFilm={
  async status(){return {state:'missing'};},
  async serve(_item,_req,res){res.writeHead(404).end();}
};

// Called after the server has authenticated a profile. Never accept a path,
// source, art URL or clip URL from a catalog entry or a client.
export function serviceAssets(home,providers){
  const base=join(home,'service-art');
  let names,expiry=0;
  function scan(){
    if(expiry<=Date.now()){
      expiry=Date.now()+15000;
      names=Promise.all([directory(base),directory(join(home,'previews'))]).then(([pictures,trailers])=>({
        pictures:new Set(pictures.filter(f=>f.isFile()).map(f=>f.name)),
        trailers:new Set(trailers.filter(f=>f.isFile()).map(f=>f.name))
      }));
    }
    return names;
  }
  async function decorate(rows){
    if(!rows.length)return [];
    const {pictures,trailers}=await scan();
    return rows.map(row=>{
      if(!code.test(row.id))return row;
      const out={...row},clip='service-'+row.id.toLowerCase();
      for(const type of ext.keys()) {
        const name=row.id+'.'+type;
        if(pictures.has(name)){out.serviceArt='/service-art/'+name;break;}
      }
      if(trailers.has(clip+'.mp4'))out.previewId=clip;
      return out;
    });
  }
  // Match only catalog IDs to the server's indexed clips. Never probe the
  // video origin or claim a movie in the viewer's cache to populate Home.
  async function libraryPreviews(titles,media){
    const {trailers}=await scan();
    return Promise.all(titles.map(async title=>{
      for(const item of title.episodes||[title]){
        if(trailers.has(item.id+'.mp4')&&await findPreview(home,media.get(item.id),noFilm)==='clip')
          return {...title,previewId:item.id};
      }
      return title;
    }));
  }
  async function serve(path,req,res){
    const miss=()=>res.writeHead(404).end();
    if(!['GET','HEAD'].includes(req.method))return miss();
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const clip=/^\/preview\/service-(q[1-9]\d{0,11}|tt\d{7,12}|jw-[ms]-[1-9]\d{0,11})$/.exec(path);
    if(clip){
      if(!providers.get(clip[1].replace(/^q/,'Q')))return miss();
      // Reuse the existing restricted local trailer reader. Deliberately
      // provide no movie source and no media cache to this listing path.
      return servePreview(home,{id:'service-'+clip[1],source:'listing'},noFilm,req,res);
    }
    const art=/^\/service-art\/(Q[1-9]\d{0,11}|tt\d{7,12}|jw-[ms]-[1-9]\d{0,11})\.(jpg|webp|png)$/.exec(path);
    if(!art||!providers.get(art[1]))return miss();
    const file=join(base,art[1]+'.'+art[2]);
    let handle;
    try{
      if(relative(file,await realpath(file))!=='')return miss();
      handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const stat=await handle.stat();
      if(!stat.isFile()||stat.nlink!==1||stat.size<12||stat.size>limit||relative(file,await realpath(file))!=='')return miss();
      const data=Buffer.alloc(stat.size);
      const {bytesRead}=await handle.read(data,0,data.length,0);
      if(bytesRead!==stat.size)return miss();
      const type=art[2];
      if(type==='jpg'&&data.readUIntBE(0,3)!==0xffd8ff||
         type==='webp'&&(data.toString('latin1',0,4)!=='RIFF'||data.toString('latin1',8,12)!=='WEBP')||
         type==='png'&&data.toString('hex',0,8)!=='89504e470d0a1a0a')return miss();
      res.writeHead(200,{'Content-Type':ext.get(type),'Content-Length':stat.size});
      res.end(req.method==='HEAD'?undefined:data);
    }catch{return miss();}
    finally{await handle?.close();}
  }
  return {decorate,libraryPreviews,serve};
}
