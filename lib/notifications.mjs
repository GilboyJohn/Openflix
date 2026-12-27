import {randomUUID} from 'node:crypto';
import {fail,DAY} from './store.mjs';

// Reject delimiter characters, controls and malformed domains before an address
// reaches SQLite, the owner screen or the clipboard. A syntactically valid
// address still needs the server owner's review before it is used for email.
export function emailAddress(value){
  const bad=()=>fail(400,'Enter an email address such as name@example.com.');
  if(typeof value!=='string'||/[\x00-\x1f\x7f]/.test(value))bad();
  const email=value.trim();
  const [local,domain,...more]=email.split('@');
  if(!local||!domain||more.length||email.length>254||local.length>64||
    !/^[A-Za-z0-9_+.-]+$/.test(local)||local.startsWith('.')||local.endsWith('.')||local.includes('..')||
    !/\.[a-z]{2,63}$/i.test(domain)||domain.split('.').some(part=>!/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part)))bad();
  return local+'@'+domain.toLowerCase();
}

function announcement(title,body){
  const valid=(s,max)=>typeof s==='string'&&s.trim()&&s.length<=max&&!/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s);
  if(!valid(title,90)||/[\n\u2028\u2029]/.test(title)||!valid(body,1200))
    fail(400,'Enter a title up to 90 characters and a message up to 1,200 characters.');
  return {title:title.trim(),body:body.trim()};
}

export function notifications(store){
  const {run,get,all}=store;
  run(`CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL)`);
  run(`CREATE TABLE IF NOT EXISTS deliveries (
    household TEXT REFERENCES households(id) ON DELETE CASCADE,
    announcement TEXT REFERENCES announcements(id) ON DELETE CASCADE, PRIMARY KEY(household,announcement))`);
  run(`CREATE TABLE IF NOT EXISTS announcement_reads (
    profile TEXT REFERENCES profiles(id) ON DELETE CASCADE,
    announcement TEXT REFERENCES announcements(id) ON DELETE CASCADE, PRIMARY KEY(profile,announcement))`);
  // Request updates belong to one profile, unlike account-wide announcements.
  // Withdrawing a request removes both updates and permits a fresh request.
  run(`CREATE TABLE IF NOT EXISTS title_requests(
    profile TEXT REFERENCES profiles(id) ON DELETE CASCADE, id TEXT, title TEXT NOT NULL,
    year TEXT, kind TEXT NOT NULL, added INTEGER NOT NULL, PRIMARY KEY(profile,id))`);
  run(`CREATE TABLE IF NOT EXISTS request_updates (
    id TEXT PRIMARY KEY, profile TEXT NOT NULL, listing TEXT NOT NULL, kind TEXT NOT NULL,
    created INTEGER NOT NULL, playableId TEXT, unread INTEGER NOT NULL DEFAULT 1,
    UNIQUE(profile,listing,kind), CHECK(kind IN ('request','ready')),
    FOREIGN KEY(profile,listing) REFERENCES title_requests(profile,id) ON DELETE CASCADE)`);
  run(`CREATE TRIGGER IF NOT EXISTS receipt_for_request AFTER INSERT ON title_requests
    BEGIN
      INSERT INTO request_updates(id,profile,listing,kind,created)
      VALUES(lower(hex(randomblob(16))),NEW.profile,NEW.id,'request',NEW.added);
    END`);
  run(`CREATE TABLE IF NOT EXISTS owner_update_reads(
    updateId TEXT PRIMARY KEY REFERENCES request_updates(id) ON DELETE CASCADE)`);
  run(`CREATE TABLE IF NOT EXISTS series_reminders (
    profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    series TEXT NOT NULL, seen TEXT NOT NULL, PRIMARY KEY(profile,series))`);
  run(`CREATE TABLE IF NOT EXISTS episode_updates (
    id TEXT PRIMARY KEY, profile TEXT NOT NULL, series TEXT NOT NULL,
    title TEXT NOT NULL, added INTEGER NOT NULL, created INTEGER NOT NULL, unread INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(profile,series) REFERENCES series_reminders(profile,series) ON DELETE CASCADE)`);
  run('CREATE INDEX IF NOT EXISTS episode_inbox ON episode_updates(profile,created DESC)');
  const reminders=profile=>all('SELECT series FROM series_reminders WHERE profile=? ORDER BY series',profile).map(r=>r.series);
  function reminder(s,{id,enabled},byId){
    requireViewer(s);
    if(typeof id!=='string'||typeof enabled!=='boolean')fail(400,'Choose a series and a reminder setting.');
    const show=byId.get(id);
    if(!show?.episodes?.length&&!(enabled===false&&get('SELECT 1 FROM series_reminders WHERE profile=? AND series=?',s.active,id)))
      fail(400,'Choose a series in the library.');
    if(enabled){
      // Repeated taps must not reset the list of previously available episodes.
      run('INSERT OR IGNORE INTO series_reminders VALUES(?,?,?)',s.active,id,JSON.stringify(show.episodes.map(e=>e.id)));
    }else run('DELETE FROM series_reminders WHERE profile=? AND series=?',s.active,id);
    return {enabled};
  }
  function reconcileReminders(byId){
    const now=Date.now();
    run('DELETE FROM episode_updates WHERE created<=?',now-90*DAY);
    for(const row of all('SELECT profile,series,seen FROM series_reminders')){
      const show=byId.get(row.series);
      if(!show?.episodes?.length)continue;
      // A disconnected drive or reorder must never reannounce the same IDs.
      const seen=new Set(JSON.parse(row.seen)),before=seen.size;
      for(const episode of show.episodes)seen.add(episode.id);
      if(seen.size===before)continue;
      run('BEGIN IMMEDIATE');
      try{
        const updated=run('UPDATE series_reminders SET seen=? WHERE profile=? AND series=? AND seen=?',
          JSON.stringify([...seen]),row.profile,row.series,row.seen);
        if(updated.changes)run(`INSERT INTO episode_updates(id,profile,series,title,added,created)
          VALUES(?,?,?,?,?,?)`,randomUUID(),row.profile,row.series,show.title,seen.size-before,now);
        run('COMMIT');
      }catch(e){run('ROLLBACK');throw e;}
    }
  }
  function reconcileRequests(library){
    // Match each profile's complete request list just like My requests. Two
    // profiles asking for the same listing must not make the match ambiguous.
    const rows=all(`SELECT r.profile,r.id,r.title,r.kind,r.year,u.id AS notified
      FROM title_requests r LEFT JOIN request_updates u
      ON u.profile=r.profile AND u.listing=r.id AND u.kind='ready'`);
    for(const group of Object.values(Object.groupBy(rows,row=>row.profile))){
      if(group.every(row=>row.notified))continue;
      for(const row of library.matchResults(group)){
        if(row.notified||!row.playableId)continue;
        run(`INSERT OR IGNORE INTO request_updates(id,profile,listing,kind,created,playableId)
          VALUES(?,?,?,'ready',?,?)`,randomUUID(),row.profile,row.id,Date.now(),row.playableId);
      }
    }
  }
  function register(s,value){
    requireViewer(s);
    store.limit('email-'+s.household,12);
    const address=emailAddress(value);
    // The first paired device sets the address. Other devices cannot replace
    // it or discover an existing address by submitting guesses.
    run('BEGIN IMMEDIATE');
    try{
      if(!run('INSERT OR IGNORE INTO account_email VALUES(?,?,?)',s.household,address,Date.now()).changes)
        fail(409,'This account already has an email. Ask the server owner to change it.');
      run('COMMIT');
    }catch(e){run('ROLLBACK');throw e;}
  }
  function requireViewer(s){
    if(!s?.active||!s.accepted||
      !get('SELECT 1 FROM profiles WHERE household=? AND id=?',s.household,s.active))
      fail(403,'Unlock a profile first.');
  }
  function inbox(s,owner=false){
    requireViewer(s);
    const since=Date.now()-90*DAY;
    const items=all(`SELECT a.id,a.title,a.body,a.created,r.profile IS NULL AS unread
      FROM deliveries d JOIN announcements a ON a.id=d.announcement
      LEFT JOIN announcement_reads r ON r.announcement=a.id AND r.profile=?
      WHERE d.household=? AND a.created>?
      ORDER BY a.created DESC,a.rowid DESC LIMIT 50`,s.active,s.household,since);
    const episodes=all(`SELECT id,series,title,added,created,unread FROM episode_updates
      WHERE profile=? AND created>? ORDER BY created DESC,rowid DESC LIMIT 50`,s.active,since);
    for(const {id,series,title,added,created,unread} of episodes){
      const name=title.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,' ').trim();
      items.push({id,kind:'episode',created,unread,playableId:series,
        title:added===1?'New episode':added+' new episodes',
        body:added===1?'A new episode of “'+name+'” is ready to watch.':added+' new episodes of “'+name+'” are ready to watch.'});
    }
    const updates=all(`SELECT u.id,u.kind,u.created,u.unread,u.playableId,r.title
      FROM request_updates u JOIN title_requests r ON r.profile=u.profile AND r.id=u.listing
      WHERE u.profile=? AND u.created>? ORDER BY u.created DESC,u.rowid DESC LIMIT 50`,s.active,since);
    for(const {id,kind,created,unread,playableId,title} of updates){
      const name=title.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,' ').trim();
      items.push({id,kind,created,unread,...(kind==='ready'?
        {title:'Ready to watch',body:'“'+name+'” is now in the library.',playableId}:
        {title:'Request received',body:'You requested “'+name+'”. You’ll be notified when a matching copy is available.'})});
    }
    // A household name, profile PIN or typed address alone never grants this
    // view. Only the verified owner device can see incoming guest requests.
    if(owner&&store.isOwner(s)){
      const incoming=all(`SELECT u.id,u.created,r.title,r.kind,o.updateId IS NULL AS unread
        FROM request_updates u JOIN profiles p ON p.id=u.profile
        JOIN title_requests r ON r.profile=u.profile AND r.id=u.listing
        LEFT JOIN owner_update_reads o ON o.updateId=u.id
        WHERE u.kind='request' AND p.household<>? AND u.created>?
        ORDER BY u.created DESC,u.rowid DESC LIMIT 50`,s.household,since);
      for(const entry of incoming)items.push({id:'owner-'+entry.id,kind:'incoming',
        title:entry.kind==='movie'?'New movie request':'New series request',
        body:'“'+entry.title+'” was requested. Review it in the owner panel.',
        created:entry.created,unread:entry.unread});
    }
    items.sort((a,b)=>b.created-a.created);
    return {viewer:s.active,items:items.slice(0,50).map(a=>({...a,unread:!!a.unread}))};
  }
  function read(s,id,owner=false){
    const {items}=inbox(s,owner);
    const item=items.find(a=>a.id===id);
    if(!item)fail(404,'Notification unavailable.');
    if(item.unread){
      if(item.kind==='incoming')run('INSERT OR IGNORE INTO owner_update_reads VALUES(?)',id.slice(6));
      else if(item.kind==='episode')run('UPDATE episode_updates SET unread=0 WHERE profile=? AND id=?',s.active,id);
      else if(item.kind)run('UPDATE request_updates SET unread=0 WHERE profile=? AND id=?',s.active,id);
      else run('INSERT OR IGNORE INTO announcement_reads VALUES(?,?)',s.active,id);
    }
    item.unread=false;
    return {viewer:s.active,items};
  }

  // Only the owner tool and verified admin routes may read this roster
  // or publish. Resolve recipients again inside the write transaction.
  function audience(){
    return all(`SELECT h.id,h.name,coalesce(e.email,'') AS email FROM households h LEFT JOIN account_email e ON e.household=h.id
      WHERE EXISTS(SELECT 1 FROM devices d WHERE d.household=h.id AND d.expiry>?) ORDER BY h.name`,Date.now());
  }
  function publish(title,body,recipients){
    const note=announcement(title,body);
    if(!Array.isArray(recipients)||!recipients.length)fail(400,'Choose at least one account.');
    const targets=new Set(recipients);
    run('BEGIN IMMEDIATE');
    try{
      const chosen=audience().filter(h=>targets.has(h.id));
      if(chosen.length!==targets.size)fail(409,'The recipient list changed. Reopen the owner tool.');
      const id=randomUUID(),created=Date.now();
      run('DELETE FROM announcements WHERE created<=?',created-90*DAY);
      run('INSERT INTO announcements VALUES(?,?,?,?)',id,note.title,note.body,created);
      for(const h of chosen)run('INSERT INTO deliveries VALUES(?,?)',h.id,id);
      run('COMMIT');
      return {...note,id,created};
    }catch(e){run('ROLLBACK');throw e;}
  }
  function resetEmail(household){
    run('BEGIN IMMEDIATE');
    try{
      if(!run('DELETE FROM account_email WHERE household=?',household).changes)fail(404,'Email not found.');
      if(run('DELETE FROM email_access WHERE household=?',household).changes)
        run('DELETE FROM invitations WHERE household=?',household);
      run('DELETE FROM google_accounts WHERE household=?',household);
      run('UPDATE devices SET active=NULL,grantHash=NULL WHERE household=?',household);
      run('COMMIT');
    }catch(e){run('ROLLBACK');throw e;}
  }
  return {register,inbox,read,audience,publish,resetEmail,reconcileRequests,reminder,reminders,reconcileReminders};
}
