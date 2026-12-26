import {randomUUID} from 'node:crypto';
import {DEVICE_LIMIT,fail} from './store.mjs';
import {emailAddress} from './notifications.mjs';
import {composeAddress,message} from './email.mjs';

// This list contains only explicit owner grants. A contact email supplied
// during normal PIN registration is never used to find or grant a household.
export function guestAccess(store){
  const {all,get,run}=store;
  function list(){
    const guests=all(`SELECT a.household AS id,a.email,
      EXISTS(SELECT 1 FROM account_email e WHERE e.household=a.household) AS active,
      EXISTS(SELECT 1 FROM google_accounts g WHERE g.household=a.household) AS linked,
      (SELECT count(*) FROM devices d WHERE d.household=a.household AND d.expiry>?) AS devices
      FROM email_access a JOIN households h ON h.id=a.household
      WHERE h.name <> 'Owner' ORDER BY a.created DESC,a.rowid DESC`,Date.now());
    return {guests:guests.map(g=>({...g,active:!!g.active,linked:!!g.linked}))};
  }
  function transaction(fn){
    run('BEGIN IMMEDIATE');
    try{const result=fn();run('COMMIT');return result;}
    catch(error){run('ROLLBACK');throw error;}
  }
  function grant(value){
    const email=emailAddress(value).toLowerCase();
    return transaction(()=>{
      if(get('SELECT 1 FROM email_access WHERE email=?',email)||
        get('SELECT 1 FROM google_accounts g JOIN account_email e ON e.household=g.household WHERE lower(e.email)=?',email))
        fail(409,'That email already has access.');
      // Give each invitation a separate account. Never join guests to an
      // existing household based on an email, even after revocation.
      const id=randomUUID();
      run('INSERT INTO households(id,name) VALUES(?,?)',id,'Guest '+id.slice(0,12));
      run('INSERT INTO email_access(household,email,created) VALUES(?,?,?)',id,email,Date.now());
      return list();
    });
  }
  function find(id){
    if(typeof id!=='string'||id.length!==36)fail(400,'Select a guest.');
    const guest=get(`SELECT a.email,h.name FROM email_access a JOIN households h ON h.id=a.household
      WHERE a.household=? AND h.name <> 'Owner'`,id);
    if(!guest)fail(404,'This guest no longer has email access.');
    return guest;
  }
  function pin(id){
    return transaction(()=>{
      const {email}=find(id);
      if(get('SELECT count(*) n FROM devices WHERE household=? AND expiry>?',id,Date.now()).n>=DEVICE_LIMIT)
        fail(409,`All ${DEVICE_LIMIT} device slots are in use. Ask the guest to remove a device first.`);
      run('DELETE FROM invitations WHERE household=?',id);
      const code=store.issuePin(id);
      return {...code,email,compose:composeAddress(email),...message(code.pin)};
    });
  }
  function revoke(id,confirm){
    if(confirm!==true)fail(400,'Confirm the removal of email access.');
    store.revoke(find(id).name);
    return list();
  }
  return {list,grant,pin,revoke};
}
