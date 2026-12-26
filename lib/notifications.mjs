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
  function inbox(s){
    requireViewer(s);
    const items=all(`SELECT a.id,a.title,a.body,a.created,r.profile IS NULL AS unread
      FROM deliveries d JOIN announcements a ON a.id=d.announcement
      LEFT JOIN announcement_reads r ON r.announcement=a.id AND r.profile=?
      WHERE d.household=? AND a.created>?
      ORDER BY a.created DESC,a.rowid DESC LIMIT 50`,s.active,s.household,Date.now()-90*DAY);
    return {viewer:s.active,items:items.map(a=>({...a,unread:!!a.unread}))};
  }
  function read(s,id){
    const {items}=inbox(s);
    const item=items.find(a=>a.id===id);
    if(!item)fail(404,'Notification unavailable.');
    if(item.unread)run('INSERT OR IGNORE INTO announcement_reads VALUES(?,?)',s.active,id);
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
  return {register,inbox,read,audience,publish,resetEmail};
}
