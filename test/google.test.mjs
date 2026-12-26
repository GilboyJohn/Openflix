import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPair,SignJWT} from 'jose';
import {openStore} from '../lib/store.mjs';
import {googleAccess,googleConfig} from '../lib/google.mjs';
import {guestAccess} from '../lib/email-access.mjs';
import {notifications} from '../lib/notifications.mjs';
import {message} from '../lib/email.mjs';

// Synthetic identities and local keys only. No Google or email network calls.
const keys=generateKeyPair('RS256');
const origin='https://media.example.org';
const email='viewer@example.org';

async function fixture(t){
  const home=await mkdtemp(join(tmpdir(),'openflix-google-'));
  const store=openStore(home);
  t.after(async()=>{store.close();await rm(home,{recursive:true,force:true,maxRetries:4});});
  assert.equal(await googleConfig(home,origin),null);
  const {publicKey,privateKey}=await keys;
  const clientId='fixture.apps.googleusercontent.com';
  let claims;
  const google=googleAccess(store,origin,{
    clientId,clientSecret:randomBytes(24).toString('hex'),keySet:publicKey,
    requestToken:async()=>new SignJWT(claims)
      .setProtectedHeader({alg:'RS256'}).setAudience(clientId)
      .setIssuer('https://accounts.google.com').setIssuedAt().setExpirationTime('5m').sign(privateKey)
  });
  async function signIn(overrides={},session,action){
    const flow=google.start(session,action??(session?{mode:'link',viewer:session.active}:{mode:'login'}));
    const params=new URL(flow.url).searchParams;
    claims={sub:'viewer-a',email,email_verified:true,hd:'example.org',nonce:params.get('nonce'),...overrides};
    const data={state:params.get('state'),code:'test-only'};
    const result=await google.finish(flow.binding,data,()=>session);
    await assert.rejects(google.finish(flow.binding,data,()=>session),{status:403});
    return result;
  }
  const unlock=token=>{
    const session=store.session(token);
    const profile=store.state(session).profiles[0];
    const grant=store.openProfile(session,{name:'Viewer',pin:'4001',avatar:2,id:profile?.id},!profile);
    return store.session(token,grant);
  };
  return {store,google,guests:guestAccess(store),signIn,unlock};
}

test('email approval grants guest access only, and revocation invalidates all issued credentials',async t=>{
  const {store,google,guests,signIn,unlock}=await fixture(t);
  await assert.rejects(signIn(),{status:403});
  const guest=guests.grant(email).guests[0];
  assert.equal(guest.active,false);
  await assert.rejects(signIn({email_verified:false}),{status:403});
  await assert.rejects(signIn({nonce:'different'}),{status:403});
  await assert.rejects(signIn({hd:undefined}),{status:403});
  const {token}=await signIn();
  assert.equal(store.state(store.session(token)).step,'profiles');
  const s=unlock(token);
  assert.equal(store.isOwner(s),false);
  assert.deepEqual(google.describe(s),{linked:true,hasEmail:true});
  assert.equal(guests.list().guests[0].active,true);
  await assert.rejects(signIn({sub:'another-subject'}),{status:403});
  assert.throws(()=>guests.grant(email.toUpperCase()),{status:409});
  const pending=guests.pin(guest.id);
  assert.equal(pending.compose.startsWith('mailto:'+email+'?'),true);
  assert.equal(pending.compose.includes(pending.pin),false);
  assert.throws(()=>guests.revoke(guest.id,false),{status:400});
  guests.revoke(guest.id,true);
  assert.equal(store.session(token),undefined);
  assert.throws(()=>store.verify(pending.pin,'test'),{status:403});
  await assert.rejects(signIn(),{status:403});
});

test('a contact address alone cannot admit users or turn a guest into the owner',async t=>{
  const {store,google,guests,signIn,unlock}=await fixture(t);
  const owner=unlock(store.verify(store.setup(),'test'));
  const mail=notifications(store);
  mail.register(owner,email);
  await assert.rejects(signIn({},owner),{status:403});
  await assert.rejects(signIn(),{status:403});
  assert.throws(()=>guests.pin(owner.household),{status:404});
  const grant=guests.grant(email).guests[0];
  const guest=unlock(store.verify(guests.pin(grant.id).pin,'test'));
  assert.notEqual(guest.household,owner.household);
  assert.equal(google.describe(guest).hasEmail,true);
  await assert.rejects(signIn({email:'another@example.org'},guest),{status:403});
  assert.deepEqual(await signIn({hd:undefined},guest),{linked:true});
  const device=google.deviceStart(null,{mode:'login'});
  assert.deepEqual(await signIn({},null,{mode:'device',code:device.code}),{appApproved:true});
  assert.throws(()=>google.deviceAction('wrong',{id:device.id,confirm:true}),{status:410});
  const result=google.deviceAction(device.binding,{id:device.id,confirm:true});
  const paired=unlock(result.token);
  assert.equal(paired.household,guest.household);
  assert.equal(store.isOwner(paired),false);
  assert.throws(()=>google.deviceAction(device.binding,{id:device.id,confirm:true}),{status:410});
});

test('invitation messages retain leading zeros and reject email delimiters',async t=>{
  const {guests}=await fixture(t);
  const pin='00123456';
  const {text,html,subject}=message(pin);
  assert.equal(subject.includes(pin),false);
  assert.equal(text.split('\n').filter(line=>line===pin).length,1);
  assert.equal(html.split('>'+pin+'<').length,2);
  for(const value of ['new%0a@example.org','a,b@example.org','a\r\nb@example.org','a?cc=user@example.org'])
    assert.throws(()=>guests.grant(value),{status:400});
});
