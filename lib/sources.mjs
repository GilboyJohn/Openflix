import {randomUUID} from 'node:crypto';
import {sourceRecords,saveSource} from './folders.mjs';

function reject(status,message){
  throw Object.assign(new Error(message),{status});
}

// The server checks owner identity, profile grants and origin before dispatch.
// Keep private paths, mount credentials and even path hashes out of responses.
export function createSources(home,refresh){
  const handles=new Map();
  let queue=Promise.resolve();
  async function records(){
    const rows=await sourceRecords(home);
    for(const key of handles.keys())if(!rows.some(row=>row.id===key))handles.delete(key);
    const labels=new Set();
    for(const row of rows){
      if(!handles.has(row.id))handles.set(row.id,randomUUID());
      // Two mounts may both end in "Movies". Distinguish them in approval
      // order without exposing parent directories or network addresses.
      const base=row.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\/]/gu,' ').trim()||'Folder';
      let suffix=2;
      row.name=base;
      while(labels.has(row.name.toLowerCase()))row.name=base+' ('+(suffix++)+')';
      labels.add(row.name.toLowerCase());
    }
    return rows;
  }
  async function list(){
    const rows=await records();
    return {sources:rows.map(({id,name,state,files})=>({id:handles.get(id),name,state,files}))};
  }
  async function change(data){
    const {action,id,name}=data??{};
    const valid=['scan','add','rename','disable','enable','remove'];
    const fields=['action','viewer'];
    if(action!=='scan')fields.push('id');
    if(action==='rename'||action==='add')fields.push('name');
    if(!valid.includes(action)||Object.keys(data).some(k=>!fields.includes(k)))
      reject(400,'Choose a media source action.');
    if(action==='scan'){
      await refresh();
      return list();
    }
    const rows=await records();
    const record=rows.find(row=>handles.get(row.id)===id);
    if(!record)reject(404,'This folder is no longer approved. Reopen Media sources.');
    if(action==='add'&&record.mode!=='available')reject(409,'This folder is already in the library.');
    if(action!=='add'&&record.mode==='available')reject(409,'Add this folder before editing it.');
    const next={...record};
    if(action==='rename'||name!==undefined){
      if(typeof name!=='string'||!name.trim()||name.length>60||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\/]/u.test(name))
        reject(400,'Choose a name up to 60 characters without slashes.');
      next.name=name.trim();
      if(rows.some(row=>row!==record&&row.name.toLowerCase()===next.name.toLowerCase()))
        reject(409,'Choose a different name for this folder.');
    }
    if(action==='remove')next.mode='available';
    if(action==='enable'||action==='add')next.mode='enabled';
    if(action==='disable')next.mode='disabled';
    await saveSource(home,next);
    if(next.mode!==record.mode){
      try{await refresh();}
      catch(error){
        await saveSource(home,record);
        throw error;
      }
    }
    return list();
  }
  function update(data){
    // Serialize read/modify/write across owner sessions. A rejected request
    // must not poison subsequent settings changes.
    const result=queue.then(()=>change(data));
    queue=result.catch(()=>{});
    return result;
  }
  return {list,update};
}
