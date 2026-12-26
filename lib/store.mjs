import { DatabaseSync } from 'node:sqlite';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID, createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { isPortrait } from '../public/portrait-catalog.js';

export const defaultHome = resolve(process.env.OPENFLIX_HOME ||
  join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Openflix'));
export const DAY = 86400000;
function configuredLimit(name, fallback, max) {
  const value=process.env[name];
  if (value===undefined) return fallback;
  if (!/^[1-9][0-9]*$/.test(value) || Number(value)>max)
    throw Error(`${name} must be a whole number from 1 to ${max}.`);
  return Number(value);
}
export const DEVICE_LIMIT = configuredLimit('OPENFLIX_DEVICE_LIMIT',3,100);
export const PROFILE_LIMIT = configuredLimit('OPENFLIX_PROFILE_LIMIT',3,100);
export const limits = Object.freeze({
  devices:DEVICE_LIMIT, profiles:PROFILE_LIMIT,
  movies:configuredLimit('OPENFLIX_MOVIE_LIMIT',5,10000),
  shows:configuredLimit('OPENFLIX_SERIES_LIMIT',5,10000)
});
const PAIRING_LIFETIME = 30*DAY;
const digest = token => createHash('sha256').update(token).digest('hex');
const rnd = () => randomBytes(32).toString('hex');
export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function openStore(dir = defaultHome) {
  mkdirSync(dir, {recursive:true, mode:0o700});
  if (!lstatSync(dir).isDirectory()) throw Error('Choose a private data directory.');
  const keyFile = join(dir, 'invitation-key');
  try { writeFileSync(keyFile, randomBytes(32), {flag:'wx', mode:0o600}); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  const keyInfo=lstatSync(keyFile);
  if (!keyInfo.isFile() || keyInfo.nlink!==1 || keyInfo.size!==32 ||
      (process.platform!=='win32' && (keyInfo.mode&0o077)))
    throw Error('Check the private invitation key and its permissions.');
  const key = readFileSync(keyFile);
  if (key.length !== 32) throw Error('Invalid invitation key');
  const codeHash = pin => createHmac('sha256',key).update(pin).digest('hex');
  // Stable owner-facing labels are distinct from cookies and stored token hashes.
  const deviceId = hash => createHmac('sha256',key).update('device:'+hash).digest('hex').slice(0,16);
  const database=join(dir,'viewers.sqlite');
  try { writeFileSync(database,'',{flag:'wx',mode:0o600}); }
  catch(e){if(e.code!=='EEXIST')throw e;}
  const info=lstatSync(database);
  if(!info.isFile()||info.nlink!==1||(process.platform!=='win32'&&(info.mode&0o077)))
    throw Error('Check the private account database and its permissions.');
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS households(
      id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL);
    CREATE TABLE IF NOT EXISTS invitations(
      code TEXT PRIMARY KEY, household TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE, expiry INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS setup_pins(
      code TEXT PRIMARY KEY REFERENCES invitations(code) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS email_access(
      household TEXT PRIMARY KEY REFERENCES households(id) ON DELETE CASCADE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_email(
      household TEXT PRIMARY KEY REFERENCES households(id) ON DELETE CASCADE,
      email TEXT NOT NULL, added INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles(
      id TEXT PRIMARY KEY, household TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      name TEXT COLLATE NOCASE NOT NULL, avatar INTEGER NOT NULL, salt TEXT NOT NULL, pin BLOB NOT NULL,
      UNIQUE(household,name));
    CREATE TABLE IF NOT EXISTS portrait_history(
      seq INTEGER PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      avatar INTEGER NOT NULL CHECK(typeof(avatar)='integer' AND avatar>=0), UNIQUE(profile,avatar));
    CREATE TRIGGER IF NOT EXISTS remember_portrait AFTER UPDATE OF avatar ON profiles
      WHEN OLD.avatar<>NEW.avatar BEGIN
        INSERT OR REPLACE INTO portrait_history(profile,avatar)
          SELECT OLD.id,OLD.avatar WHERE typeof(OLD.avatar)='integer';
        INSERT OR REPLACE INTO portrait_history(profile,avatar)
          SELECT NEW.id,NEW.avatar WHERE typeof(NEW.avatar)='integer';
        DELETE FROM portrait_history WHERE seq IN (
          SELECT seq FROM portrait_history WHERE profile=NEW.id ORDER BY seq DESC LIMIT -1 OFFSET 12
        );
      END;
    CREATE TABLE IF NOT EXISTS devices(
      token TEXT PRIMARY KEY, household TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      expiry INTEGER NOT NULL, accepted INTEGER DEFAULT 0, active TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      grantHash TEXT, idle INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS invitations_owner ON invitations(household);
    CREATE INDEX IF NOT EXISTS devices_owner ON devices(household);
    CREATE INDEX IF NOT EXISTS devices_active ON devices(active);
    CREATE TABLE IF NOT EXISTS google_accounts(
      subject TEXT PRIMARY KEY, household TEXT NOT NULL UNIQUE REFERENCES households(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS owner_devices(
      token TEXT PRIMARY KEY REFERENCES devices(token) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS device_labels(
      token TEXT PRIMARY KEY REFERENCES devices(token) ON DELETE CASCADE,
      label TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cache_claims(
      household TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      key TEXT NOT NULL, item TEXT NOT NULL, title TEXT NOT NULL,
      PRIMARY KEY(household,key));
    CREATE INDEX IF NOT EXISTS cache_by_file ON cache_claims(key);
    CREATE TABLE IF NOT EXISTS saved(
      profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(profile,title));
    CREATE TABLE IF NOT EXISTS likes(
      profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(profile,title));
    CREATE TABLE IF NOT EXISTS player_ratings(
      profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL, rating TEXT NOT NULL CHECK(rating IN ('dislike','love')),
      PRIMARY KEY(profile,title));
    CREATE TABLE IF NOT EXISTS progress(
      profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      item TEXT NOT NULL, seconds REAL NOT NULL, duration REAL NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY(profile,item));
    CREATE TABLE IF NOT EXISTS attempts(
      label TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
  `);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const all = (sql,...args) => db.prepare(sql).all(...args);
  // One-time, additive upgrade. The old account table stays usable on rollback.
  // A shared row is only a candidate for recovering an existing offline copy.
  // Only a sole profile has an unambiguous claim on an old account's cache.
  db.exec('BEGIN IMMEDIATE');
  try {
    if(!get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='profile_cache_claims'")){
      db.exec(`
        CREATE TABLE profile_cache_claims(
          profile TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          key TEXT NOT NULL, item TEXT NOT NULL, title TEXT NOT NULL,
          origin TEXT NOT NULL DEFAULT 'claimed' CHECK(origin IN ('claimed','shared','sole')),
          PRIMARY KEY(profile,key));
        CREATE INDEX profile_cache_by_file ON profile_cache_claims(key);
        INSERT INTO profile_cache_claims(profile,key,item,title,origin)
          SELECT p.id,c.key,c.item,c.title,
            CASE WHEN (SELECT COUNT(*) FROM profiles WHERE household=c.household)=1
              THEN 'sole' ELSE 'shared' END
          FROM cache_claims c JOIN profiles p ON p.household=c.household ORDER BY c.rowid;
      `);
    }
    db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
  function prune() {
    const now = Date.now();
    run('DELETE FROM invitations WHERE expiry<=?',now);
    run('DELETE FROM devices WHERE expiry<=?',now);
    run('DELETE FROM attempts WHERE until<=?',now);
  }
  prune();
  // Lowering the limit blocks new devices without silently removing a pairing.
  function paired(name) {
    if (typeof name!=='string' || !name.trim()) throw Error('Enter the household name.');
    const house = get('SELECT id FROM households WHERE name=?',name.trim());
    if (!house) throw Error('Unknown household.');
    return all(`SELECT token, household, expiry FROM devices WHERE household=? AND expiry>?
      ORDER BY expiry DESC, rowid DESC`,house.id,Date.now());
  }
  function devices(name) {
    return paired(name).map(({token,expiry})=>({
      id:deviceId(token), paired:new Date(expiry-PAIRING_LIFETIME).toISOString(), expires:new Date(expiry).toISOString()
    }));
  }
  function deviceCount(household,now=Date.now()) {
    return get('SELECT count(*) AS count FROM devices WHERE household=? AND expiry>?',household,now).count;
  }
  function unlink(name,id) {
    const row = paired(name).find(item=>deviceId(item.token)===id);
    if (!row || !run('DELETE FROM devices WHERE household=? AND token=?',row.household,row.token).changes)
      throw Error('No matching device in this household. Check the device ID.');
  }
  // These coarse labels are for display only. The cookie, never the label or
  // short ID, establishes which household is allowed to manage a pairing.
  function labelDevice(s,agent='',tv=false){
    const label=/Tizen/i.test(agent)?'Samsung TV':
      /Android TV/i.test(agent)||(tv&&/Android/i.test(agent))?'Android TV':
      tv||/Smart-TV|Web0S|webOS/i.test(agent)?'Smart TV':
      /iPad/i.test(agent)?'iPad':/iPhone/i.test(agent)?'iPhone':
      /Android/i.test(agent)?'Android':/Windows/i.test(agent)?'Windows':
      /Macintosh/i.test(agent)?'Mac':/CrOS/i.test(agent)?'Chromebook':
      /Linux/i.test(agent)?'Linux':'Browser';
    run('INSERT OR IGNORE INTO device_labels(token,label) VALUES(?,?)',s.token,label);
  }
  function deviceRows(s){
    return all(`SELECT d.token, d.expiry, l.label, a.token IS NOT NULL AS admin
      FROM devices d LEFT JOIN device_labels l ON l.token=d.token
      LEFT JOIN owner_devices a ON a.token=d.token
      WHERE d.household=? AND d.expiry>? ORDER BY d.token=? DESC, d.expiry DESC, d.rowid DESC`,
      s.household,Date.now(),s.token);
  }
  function accountDevices(s){
    const rows=deviceRows(s);
    const admin=rows.some(row=>row.token===s.token&&row.admin);
    const devices=rows.map(row=>({
      id:deviceId(row.token),label:row.label||'Linked device',paired:row.expiry-PAIRING_LIFETIME,
      current:row.token===s.token,protected:!!row.admin&&!admin
    }));
    return {devices,limit:DEVICE_LIMIT};
  }
  function removeDevice(s,id){
    limit('unlink-'+s.household,12,60000);
    const target=deviceRows(s).find(row=>deviceId(row.token)===id);
    if(target?.token===s.token)fail(409,'Use Sign out to remove this device.');
    // Check both admin roles at deletion, including an admin upgrade made
    // while the list was open. Never trust a permission flag from the client.
    if(!target||!run(`DELETE FROM devices WHERE household=? AND token=? AND expiry>?
      AND (NOT EXISTS(SELECT 1 FROM owner_devices WHERE token=?)
        OR EXISTS(SELECT 1 FROM owner_devices WHERE token=?))`,
      s.household,target.token,Date.now(),target.token,s.token).changes)
      fail(404,'This device is no longer available to remove. Reopen Manage devices.');
    return accountDevices(s);
  }
  function limit(label,max,ms=600000) {
    const now = Date.now();
    const row = get(`INSERT INTO attempts VALUES(?,1,?)
      ON CONFLICT(label) DO UPDATE SET
        count=CASE WHEN until<=? THEN 1 ELSE count+1 END,
        until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING count`,label,now+ms,now,now);
    if (row.count>max) fail(429,'Too many attempts. Please try again later.');
  }
  function invite(name) {
    if (typeof name !== 'string' || !/^[\p{L}\p{N} _.-]{1,48}$/u.test(name) || !name.trim()) throw Error('Choose a household name of 1–48 letters or digits.');
    name = name.trim();
    if(name.toLowerCase()==='owner')throw Error('Owner is reserved. Run node owner.mjs setup on the host.');
    run('INSERT OR IGNORE INTO households VALUES(?,?)',randomUUID(),name);
    const h = get('SELECT id FROM households WHERE name=?',name);
    return issuePin(h.id).pin;
  }
  function issuePin(household) {
    if(!get("SELECT 1 FROM households WHERE id=? AND name<>'Owner'",household))
      fail(403,'Choose a guest account.');
    return generatePin(household);
  }
  // A host operator can pair another owner device. Reissuing a setup code
  // invalidates the last unused code without affecting existing sessions.
  function setup(){
    db.exec('BEGIN IMMEDIATE');
    try{
      run("INSERT OR IGNORE INTO households(id,name) VALUES(?,'Owner')",randomUUID());
      const {id}=get("SELECT id FROM households WHERE name='Owner'");
      if(deviceCount(id)>=DEVICE_LIMIT)fail(409,'Remove a device in Settings or run node owner.mjs devices Owner and unlink one first.');
      run('DELETE FROM invitations WHERE household=?',id);
      const {pin}=generatePin(id);
      run('INSERT INTO setup_pins(code) VALUES(?)',codeHash(pin));
      db.exec('COMMIT');
      return pin;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function generatePin(household) {
    const expires=Date.now()+15*60000;
    for(let attempt=0;attempt<3;attempt++){
      const pin=String(randomInt(100000000)).padStart(8,'0');
      if(run('INSERT OR IGNORE INTO invitations VALUES(?,?,?)',codeHash(pin),household,expires).changes)
        return {pin,expires};
    }
    fail(503,'Could not create a PIN. Please try again.');
  }
  function revoke(name,erase=false) {
    const house = get('SELECT id FROM households WHERE name=?',name);
    if (!house) throw Error('Unknown household.');
    db.exec('BEGIN IMMEDIATE');
    try {
      run('DELETE FROM invitations WHERE household=?',house.id);
      run('DELETE FROM email_access WHERE household=?',house.id);
      run('DELETE FROM devices WHERE household=?',house.id);
      run('DELETE FROM google_accounts WHERE household=?',house.id);
      if (erase) run('DELETE FROM households WHERE id=?',house.id);
      db.exec('COMMIT');
    } catch(e) {db.exec('ROLLBACK'); throw e;}
  }
  // Both admission paths hold an immediate transaction across this check and the insert.
  function pairDevice(household,now=Date.now()) {
    if(!get("SELECT 1 FROM households WHERE id=? AND name<>'Owner'",household))
      fail(403,'Use a guest invitation.');
    return pair(household,now);
  }
  function pair(household,now) {
    if (deviceCount(household,now)>=DEVICE_LIMIT)
      fail(409,`All ${DEVICE_LIMIT} devices are linked. On a linked device, choose Manage devices in Settings to free a slot, then retry this PIN before it expires.`);
    const token=rnd();
    run('INSERT INTO devices(token,household,expiry,accepted) VALUES(?,?,?,1)',digest(token),household,now+PAIRING_LIFETIME);
    // Only a successful first pairing registers a pre-approved guest.
    // Approving an address is not a registration.
    const grant=get('SELECT email FROM email_access WHERE household=?',household);
    if(grant)run('INSERT OR IGNORE INTO account_email(household,email,added) VALUES(?,?,?)',household,grant.email,now);
    return token;
  }
  function verify(pin,ip) {
    limit('all-admissions',120);
    limit('device-'+digest(ip),10);
    const bad = () => fail(403,'That PIN is invalid, expired or already used. Ask the server owner for a new one.');
    if (typeof pin!=='string'||!/^\d{8}$/.test(pin)) bad();
    let token;
    db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      const code=codeHash(pin);
      const ownerPin=get('SELECT 1 FROM setup_pins WHERE code=?',code);
      const invite = get('DELETE FROM invitations WHERE code=? AND expiry>? RETURNING household',code,now);
      if (!invite) bad();
      // Count and pair under the same write lock. Failure rolls back the PIN too.
      if(ownerPin){
        if(!get("SELECT 1 FROM households WHERE id=? AND name='Owner'",invite.household))bad();
        token=pair(invite.household,now);
        run('INSERT INTO owner_devices(token) VALUES(?)',digest(token));
      }else token=pairDevice(invite.household,now);
      db.exec('COMMIT');
    } catch (e) {db.exec('ROLLBACK');throw e;}
    run('UPDATE attempts SET count=max(0,count-1) WHERE label IN (?,?)','device-'+digest(ip),'all-admissions');
    return token;
  }
  function session(token,grant,touch=true) {
    const s = get('SELECT * FROM devices WHERE token=? AND expiry>?',digest(token),Date.now());
    if (s && (!grant || s.grantHash !== digest(grant) || s.idle<=Date.now())) s.active=null;
    if(touch&&s?.active)touchProfile(s);
    return s;
  }
  // The setup PIN grants a device. Owner actions also require a live,
  // unlocked profile and the current grant for that specific device.
  function isOwner(s){
    if(!s?.active||!s.grantHash)return false;
    const now=Date.now();
    return !!get(`SELECT 1 FROM owner_devices o JOIN devices d ON d.token=o.token
      JOIN households h ON h.id=d.household
      WHERE d.token=? AND d.household=? AND h.name='Owner' AND d.active=? AND d.grantHash=?
      AND d.expiry>? AND d.idle>?`,s.token,s.household,s.active,s.grantHash,now,now);
  }
  function touchProfile(s){
    const now=Date.now();
    if(s.active&&s.idle<now+3*3600000)
      run('UPDATE devices SET idle=? WHERE token=? AND active=? AND grantHash=? AND idle>?',now+4*3600000,s.token,s.active,s.grantHash,now);
  }
  // Keep ordinary likes in the original table, including the positive half
  // of a love. Only the two extra reactions need a separate record.
  function rate(profile,title,liked,rating=liked?'like':'none'){
    if(typeof liked!=='boolean'||!(liked?['like','love']:['dislike','none']).includes(rating))
      fail(400,'Choose a valid rating.');
    db.exec('BEGIN IMMEDIATE');
    try{
      if(liked)run('INSERT OR REPLACE INTO likes VALUES(?,?,?)',profile,title,Date.now());
      else run('DELETE FROM likes WHERE profile=? AND title=?',profile,title);
      if(rating==='love'||rating==='dislike')
        run('INSERT OR REPLACE INTO player_ratings VALUES(?,?,?)',profile,title,rating);
      else run('DELETE FROM player_ratings WHERE profile=? AND title=?',profile,title);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  function state(s) {
    if (!s) return {step:'verify'};
    const profiles = all('SELECT id,name,avatar FROM profiles WHERE household=? ORDER BY rowid',s.household);
    const active=profiles.find(profile=>profile.id===s.active);
    if (!active) return {step:'profiles',profiles,owner:false,limits,
      canCreateProfile:profiles.length<PROFILE_LIMIT&&(!profiles.length||!get('SELECT 1 FROM owner_devices WHERE token=?',s.token))};
    const portraitHistory=all('SELECT avatar FROM portrait_history WHERE profile=? ORDER BY seq DESC',active.id).map(r=>r.avatar);
    // Include the original icon for new and pre-upgrade profiles until their first change.
    if(!portraitHistory.length&&Number.isInteger(active.avatar))portraitHistory.push(active.avatar);
    const likes=all('SELECT title FROM likes WHERE profile=? ORDER BY at DESC',s.active).map(r=>r.title);
    const ratings=Object.fromEntries(likes.map(title=>[title,'like']));
    for(const {title,rating} of all('SELECT title,rating FROM player_ratings WHERE profile=?',s.active)){
      // An older server can still write the original table during rollback.
      if(Object.hasOwn(ratings,title)===(rating==='love'))ratings[title]=rating;
    }
    return {step:'home',profiles,owner:isOwner(s),limits,active:s.active,portraitHistory,deviceCount:deviceCount(s.household),
      accountId:s.household,deviceId:deviceId(s.token),pairedUntil:s.expiry,
      list:all('SELECT title FROM saved WHERE profile=? ORDER BY at DESC',s.active).map(r=>r.title),
      likes,ratings,
      progress:all('SELECT item,seconds,duration FROM progress WHERE profile=? ORDER BY at DESC',s.active)};
  }
  // Keep previous numeric selections. Only allow a small, square, browser-reencoded
  // JPEG for custom portraits. External URLs and user-controlled markup are never used.
  function normalizedAvatar(value){
    if(Number.isInteger(value))return isPortrait(value)?value:null;
    if(typeof value!=='string'||value.length>60000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return null;
    const bytes=Buffer.from(value.slice(23),'base64');
    if(bytes.length<80||bytes.readUInt16BE(0)!==0xffd8||bytes.readUInt16BE(bytes.length-2)!==0xffd9)return null;
    let size=false,scan=false,icc;
    for(let i=2;i+1<bytes.length;){
      if(bytes[i]!==0xff)return null;
      const marker=bytes[i+1];
      if(marker===0xd9){
        if(!scan||i+2!==bytes.length)return null;
        const clean=icc?Buffer.concat([bytes.subarray(0,icc.start),bytes.subarray(icc.end)]):bytes;
        return 'data:image/jpeg;base64,'+clean.toString('base64');
      }
      if(i+4>bytes.length)return null;
      const n=bytes.readUInt16BE(i+2),end=i+n+2;
      if(n<2||end>=bytes.length)return null;
      if(marker===0xe2){
        // Chromium canvas JPEGs include a single sRGB ICC profile. Strip it
        // before persistence and refuse other APP2 data or split profiles.
        if(icc||size||n<144||n>8192||bytes.toString('latin1',i+4,i+18)!=='ICC_PROFILE\0\x01\x01'||
           bytes.readUInt32BE(i+18)!==n-16||bytes.toString('latin1',i+54,i+58)!=='acsp')return null;
        icc={start:i,end};
      }else if(marker===0xda){
        if(!size||n<8||n!==6+2*bytes[i+4])return null;
        scan=true;
        i=end;
        // Skip compressed bytes, stuffed FF markers and restart markers.
        while(i<bytes.length-1){
          if(bytes[i]!==0xff)i++;
          else if(bytes[i+1]===0||bytes[i+1]>=0xd0&&bytes[i+1]<=0xd7)i+=2;
          else break;
        }
        if(i===end)return null;
        continue;
      }else if(marker===0xc0||marker===0xc2){
        if(size||n<11||bytes[i+4]!==8||n!==8+3*bytes[i+9]||
           bytes.readUInt16BE(i+5)!==192||bytes.readUInt16BE(i+7)!==192)return null;
        size=true;
      }else if(marker===0xe0){
        if(size||n!==16||bytes.toString('latin1',i+4,i+9)!=='JFIF\0')return null;
      }else if(![0xc4,0xdb,0xdd].includes(marker))return null;
      i=end;
    }
    return null;
  }
  function picture(s,avatar){
    avatar=normalizedAvatar(avatar);
    if(!s.active||avatar===null)fail(400,'Choose a character or a different picture.');
    limit('portrait-'+s.active,30,60000);
    run('UPDATE profiles SET avatar=? WHERE id=? AND household=?',avatar,s.active,s.household);
  }
  function openProfile(s,body,create=false) {
    const {pin,name,id} = body;
    if (typeof pin!=='string'||!/^\d{4}$/.test(pin)) fail(400,'Enter four digits.');
    let profile;
    if (create) {
      limit('create-'+s.household,12);
      // A locked owner device must never bypass the existing profile PIN
      // by adding a new administrator profile. Bootstrap only the first one.
      const bootstrap=get('SELECT 1 FROM owner_devices WHERE token=?',s.token)&&!isOwner(s);
      if(bootstrap&&get('SELECT 1 FROM profiles WHERE household=?',s.household))
        fail(403,'Unlock an existing owner profile first.');
      const avatar=normalizedAvatar(body.avatar);
      if (typeof name!=='string' || !name.trim() || name.length>24 || /[\x00-\x1f\x7f]/.test(name)
        || avatar===null) fail(400,'Choose an avatar and a name up to 24 characters.');
      const salt=rnd();
      profile=randomUUID();
      // Count and insert in the same SQLite statement, even for simultaneous devices.
      if (!run(`INSERT OR IGNORE INTO profiles SELECT ?,?,?,?,?,?
        WHERE (SELECT COUNT(*) FROM profiles WHERE household=?)<?`,
        profile,s.household,name.trim(),avatar,salt,scryptSync(pin,salt,32),s.household,bootstrap?1:PROFILE_LIMIT).changes){
        if(get('SELECT COUNT(*) n FROM profiles WHERE household=?',s.household).n>=PROFILE_LIMIT)
          fail(409,`This account has reached its ${PROFILE_LIMIT}-profile limit. Choose an existing profile.`);
        fail(409,'That profile name is taken.');
      }
    } else {
      limit('profile-'+s.household,12);
      const row = get('SELECT * FROM profiles WHERE household=? AND id=?',s.household,typeof id==='string'?id:'');
      if (!row || !timingSafeEqual(scryptSync(pin,row.salt,32),row.pin)) fail(403,'Check your profile PIN and try again.');
      run('UPDATE attempts SET count=max(0,count-1) WHERE label=?','profile-'+s.household);
      profile=row.id;
    }
    const grant=rnd();
    run('UPDATE devices SET active=?,grantHash=?,idle=? WHERE token=?',profile,digest(grant),Date.now()+4*3600000,s.token);
    return grant;
  }
  return {run,get,all,limit,prune,setup,isOwner,invite,issuePin,revoke,devices,unlink,labelDevice,accountDevices,removeDevice,
    verify,pairDevice,session,touch:touchProfile,state,rate,openProfile,picture,close:()=>db.close()};
}
