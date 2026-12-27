import {chromium,webkit} from 'playwright';

export function launchBrowser(){
  const channel=process.env.OPENFLIX_TEST_CHANNEL;
  return channel==='webkit'?webkit.launch():chromium.launch({channel:channel||undefined,args:['--disable-gpu']});
}

export async function pair(page,app,url){
  const pin=app.store.setup();
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('input[name=pin]').fill(pin);
  await page.locator('form .action').click();
  await page.locator('.viewer.add').click();
  await page.locator('#profile-name').fill('Alex');
  await page.locator('dialog [name=pin]').fill('9027');
  await page.locator('dialog .action').click();
  await page.locator('.cinema').waitFor();
}
