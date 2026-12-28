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

// A lazy image may be complete before the observer sets its source. Wait for
// visible art to decode and paint before capturing it, including large PNGs.
export async function readyForShot(page,selector){
  await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(async selector=>{
    const images=[...document.querySelectorAll(selector)].filter(img=>{
      const r=img.getBoundingClientRect();
      return r.width&&r.height&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0;
    });
    if(!images.length||!images.every(img=>img.complete&&img.naturalWidth>0))return false;
    await Promise.all(images.map(img=>img.decode()));
    return true;
  },selector);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}
