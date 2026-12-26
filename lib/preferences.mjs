import {fail} from './store.mjs';

export function preferences(store){
  const {run,all,get}=store;
  run(`CREATE TABLE IF NOT EXISTS profile_preferences(
    profile TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    previews INTEGER NOT NULL,captions INTEGER NOT NULL,resume INTEGER NOT NULL)`);
  // Separate opt-in keeps old clients and rollback builds compatible.
  run(`CREATE TABLE IF NOT EXISTS library_only_profiles(
    profile TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE)`);
  run(`CREATE TABLE IF NOT EXISTS embedded_clip_profiles(
    profile TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE)`);
  run(`CREATE TABLE IF NOT EXISTS title_requests(
    profile TEXT REFERENCES profiles(id) ON DELETE CASCADE, id TEXT, title TEXT NOT NULL,
    year TEXT, kind TEXT NOT NULL, added INTEGER NOT NULL, PRIMARY KEY(profile,id))`);
  function state(current){
    if(current.step!=='home')return current;
    const row=get(`SELECT previews,captions,resume,EXISTS(
      SELECT 1 FROM library_only_profiles WHERE profile=?
    ) AS libraryOnly,EXISTS(SELECT 1 FROM embedded_clip_profiles WHERE profile=?) AS rankedEmbeds
    FROM profile_preferences WHERE profile=?`,current.active,current.active,current.active);
    return {...current,settings:{previews:row?.previews!==0,captions:!!row?.captions,resume:row?.resume!==0,
      libraryOnly:!!row?.libraryOnly,rankedEmbeds:!!row?.rankedEmbeds&&!row.libraryOnly}};
  }
  function save(profile,data){
    const fields=['previews','captions','resume'];
    const includesSource=data&&Object.hasOwn(data,'libraryOnly');
    const includesEmbeds=data&&Object.hasOwn(data,'rankedEmbeds');
    if(!data||Object.keys(data).length!==fields.length+Number(includesSource)+Number(includesEmbeds)||
      !fields.every(k=>typeof data[k]==='boolean')||(includesSource&&typeof data.libraryOnly!=='boolean')||
      (includesEmbeds&&typeof data.rankedEmbeds!=='boolean'))
      fail(400,'Check your playback settings.');
    run('SAVEPOINT playback_settings');
    try{
      run('INSERT OR REPLACE INTO profile_preferences VALUES(?,?,?,?)',profile,...fields.map(k=>Number(data[k])));
      if(includesSource)run(data.libraryOnly?'INSERT OR IGNORE INTO library_only_profiles VALUES(?)':
        'DELETE FROM library_only_profiles WHERE profile=?',profile);
      if(includesEmbeds||data.libraryOnly)run(data.rankedEmbeds&&!data.libraryOnly?
        'INSERT OR IGNORE INTO embedded_clip_profiles VALUES(?)':'DELETE FROM embedded_clip_profiles WHERE profile=?',profile);
      run('RELEASE playback_settings');
    }catch(error){
      run('ROLLBACK TO playback_settings');run('RELEASE playback_settings');throw error;
    }
  }
  const requests=profile=>new Set(all('SELECT id FROM title_requests WHERE profile=? ORDER BY added DESC',profile).map(t=>t.id));
  function request(profile,item,want){
    if(!want){run('DELETE FROM title_requests WHERE profile=? AND id=?',profile,item.id);return;}
    const ids=requests(profile);
    if(ids.size>=100&&!ids.has(item.id))fail(409,'Remove a request before adding another.');
    return run('INSERT OR IGNORE INTO title_requests VALUES(?,?,?,?,?,?)',profile,item.id,item.title,item.year,item.kind,Date.now()).changes>0;
  }
  const queue=()=>all(`SELECT r.id,r.title,r.year,r.kind,COUNT(*) AS requests
    FROM title_requests r GROUP BY r.id ORDER BY COUNT(*) DESC, MIN(r.added)`);
  return {state,save,request,requests,queue};
}
