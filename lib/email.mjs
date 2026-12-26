import {emailWordmark} from './wordmark.mjs';

// Owner-side only. Never put the invitation in a URL, subject or log.
export const subject='Your Openflix verification code';
export function message(pin){
  if(typeof pin!=='string'||!/^\d{8}$/.test(pin))throw Error('Expected an eight-digit code.');
  const heading='Enter this code to sign in';
  const body='Use this one-time code on the device you want to link to Openflix. It expires in fifteen minutes.';
  const warning='Keep your code private. If you didn’t request access, you can ignore this message.';
  const footer='Sent by your Openflix library administrator.';
  const text=['OPENFLIX',heading,pin,body,warning,footer].join('\n\n');
  const html=`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background-color:#e5e5e5;color:#232323;font-family:Arial,Helvetica,sans-serif"><tr><td align="center" style="padding:24px 8px">
  <table role="presentation" width="500" cellspacing="0" cellpadding="0" style="width:100%;max-width:500px;background-color:white;text-align:left">
  <tr><td style="padding:32px 40px 10px">${emailWordmark}</td></tr>
  <tr><td style="padding:20px 40px 0;font:700 36px/41px Arial,Helvetica,sans-serif;color:#232323">${heading}</td></tr>
  <tr><td style="padding:20px 40px 0;font:400 28px/36px Arial,Helvetica,sans-serif;color:#232323;white-space:nowrap;user-select:all">${pin}</td></tr>
  <tr><td style="padding:20px 40px 0;font:16px/24px Arial,Helvetica,sans-serif;color:#232323">${body}</td></tr>
  <tr><td style="padding:16px 40px 0;font:16px/24px Arial,Helvetica,sans-serif;color:#232323">${warning}</td></tr>
  <tr><td style="padding:22px 40px 36px;font:700 16px/24px Arial,Helvetica,sans-serif;color:#232323">Library owner</td></tr>
  <tr><td style="padding:22px 40px;background-color:#f5f5f5;color:#555;font:13px/19px Arial,Helvetica,sans-serif">${footer}</td></tr>
  </table></td></tr></table>`;
  return {subject,text,html};
}
export function composeAddress(to){
  if(!/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(to)||to.length>254)throw Error('Enter a single email address.');
  return 'mailto:'+to+'?subject='+encodeURIComponent(subject);
}
