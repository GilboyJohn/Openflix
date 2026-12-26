import {setTimeout as wait} from 'node:timers/promises';
import {artURL} from './trends.mjs';

// Start with the first visible cards of every Home shelf, then the rest
// of each row, the numbered posters, Clips and search-only chart entries.
export function artworkPlan({shelves=[],clips=[],browse=[]}={},charts=[]){
  const jobs=new Map();
  function add(row,portrait=false){
    if(!row)return;
    const key=artURL(row,portrait)||artURL(row,!portrait)||row.id+':'+portrait;
    if(!jobs.has(key))jobs.set(key,{row,portrait});
  }
  for(const row of charts)add(row,true);
  for(let rank=0;rank<14;rank++){
    for(const shelf of shelves)add(shelf.items[rank]);
    for(const shelf of shelves)if(shelf.sort==='top')add(shelf.items[rank],true);
  }
  for(const row of clips)add(row);
  for(const shelf of shelves)for(const row of shelf.items)add(row);
  for(const row of browse)if(artURL(row)||artURL(row,true))add(row);
  return [...jobs.values()];
}

// Use at most two of the six outbound slots. Chart refreshes replace the
// previous plan and never turn a viewer request into a catalog-wide scan.
export function artWarmer(media,{pause=65}={}){
  const controller=new AbortController();
  const {signal}=controller;
  let jobs=[],running;
  async function worker(){
    while(jobs.length&&!signal.aborted){
      const {row,portrait}=jobs.shift();
      try{await media.picture(row,portrait);}catch{/* A failed image can be retried on demand. */}
      if(pause&&!signal.aborted)await wait(pause,undefined,{signal,ref:false}).catch(()=>{});
    }
  }
  function run(){
    return running??=Promise.all([worker(),worker()]).then(()=>{
      running=null;
      if(jobs.length&&!signal.aborted)return run();
    });
  }
  function refresh(snapshot){
    if(signal.aborted)return;
    jobs=artworkPlan(snapshot);
    return run();
  }
  function charts(rows){
    if(signal.aborted)return;
    jobs.unshift(...artworkPlan({},rows));
    return run();
  }
  function close(){jobs=[];controller.abort();}
  return {refresh,charts,close};
}
