import {fail} from './store.mjs';

const lifetime=45_000;
const players=new Set(['playing','paused','buffering']);

// Only accept a catalog key and position from the player. Resolve names, device
// labels and titles on the server, never from a client-supplied display string.
function readReport({state,id,seconds,duration},lib){
  if(state==='browsing'||state==='clips')return {state};
  if(!players.has(state)||typeof id!=='string'||!lib.media.has(id))
    fail(400,'Invalid activity.');
  if(!Number.isInteger(seconds)||!Number.isInteger(duration)||seconds<0||
     duration<1||seconds>duration||duration>604800)fail(400,'Invalid playback position.');
  return {state,id:lib.media.get(id).original||id,seconds,duration};
}

function playback(report,lib){
  const {state,id,seconds,duration}=report;
  if(!id)return {state};
  const parent=lib.parents.get(id);
  const item=lib.catalog.find(t=>t.id===parent);
  const episode=item?.episodes?.find(e=>e.id===id);
  const suffix=episode?` · S${episode.season} E${episode.episode}`:'';
  return {state,title:item?item.title+suffix:'Unavailable title',seconds,duration};
}

export function createActivity(store,now=Date.now){
  // One short-lived entry per device, including when multiple tabs are open.
  // No activity log, IP addresses, searches, URLs or additional database writes.
  const live=new Map();
  function forget(token){
    clearTimeout(live.get(token)?.timer);
    live.delete(token);
  }
  function report(session,data,lib){
    const info=readReport(data,lib);
    const {token,grantHash}=session;
    forget(token);
    const timer=setTimeout(()=>live.delete(token),lifetime).unref();
    live.set(token,{info,grantHash,updated:now(),timer});
  }
  function snapshot(owner,lib){
    const at=now(),profiles=new Set(),sessions=[];
    // Revalidate on every read so locking, switching profiles or removing a
    // device takes effect even if the client disappears without a final ping.
    const devices=store.all(`SELECT d.token,d.grantHash,p.id,p.name,l.label
      FROM devices d JOIN profiles p ON p.id=d.active AND p.household=d.household
      LEFT JOIN device_labels l ON l.token=d.token
      WHERE d.accepted=1 AND d.expiry>? AND d.idle>? ORDER BY d.rowid`,at,at);
    for(const device of devices){
      const entry=live.get(device.token);
      if(!entry||entry.grantHash!==device.grantHash||at-entry.updated>=lifetime)continue;
      profiles.add(device.id);
      sessions.push({profile:device.name,device:device.label||'Browser',self:device.token===owner.token,
        ...playback(entry.info,lib)});
    }
    const day=at-86400000;
    const {newGuests,requests}=store.get(`SELECT
      (SELECT COUNT(*) FROM owner_joins WHERE joined>?) AS newGuests,
      (SELECT COUNT(*) FROM title_requests WHERE added>?) AS requests`,day,day);
    return {at,profiles:profiles.size,playing:sessions.filter(row=>row.state==='playing').length,
      sessions,newGuests,requests};
  }
  return {report,snapshot,close(){for(const token of live.keys())forget(token);}};
}
