import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { link, mkdtemp, mkdir, readdir, readFile, realpath, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { createCache } from '../lib/cache.mjs';

const fixture = Buffer.from('0000ftypisom0000abcdef0123456789');
const days = n => n * 86400_000;
const remote = { id: 'movie', source: 'https://video.invalid/film.mp4?signature=private' };

async function setup(t, config = {}) {
  // Windows runners can return an 8.3 alias for TEMP. The scanner receives
  // the canonical media path, so build the fixture from its real root.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openflix-cache-')));
  const ctx = {
    dir: join(root, 'cache'),
    item: { id: 's01e01', source: join(root, 'synthetic.mp4') },
    clock: Date.now(),
    async restart() {
      await ctx.cache?.close();
      ctx.cache = await createCache({ dir: ctx.dir, now: () => ctx.clock, ...config });
    }
  };
  t.after(async () => {
    await ctx.cache?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await writeFile(ctx.item.source, fixture);
  await ctx.restart();
  return ctx;
}

async function finish(cache, item) {
  for (let tries = 0; tries < 500; tries++) {
    const info = await cache.status(item);
    if (info.state !== 'loading') return info;
    await delay(10);
  }
  assert.fail('Cache transfer did not finish');
}

async function listen(cache, item) {
  const server = createServer((req, res) => cache.serve(item, req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    get: options => fetch('http://127.0.0.1:' + server.address().port + '/video', options),
    close() {
      server.closeAllConnections();
      server.close();
    }
  };
}

test('new video stays private until the scanner accepts it and replay reuses the approved file',async t=>{
  const scanned=Promise.withResolvers(),approve=Promise.withResolvers();
  let calls=0;
  const {cache,item}=await setup(t,{scanFile:async path=>{
    calls++;
    scanned.resolve(path);
    return approve.promise;
  }});
  assert.equal((await cache.status(item)).state,'missing');
  assert.equal(calls,0);
  await cache.start(item);
  assert.match(await scanned.promise,/\.part$/);
  const viewer=await listen(cache,item);
  t.after(()=>viewer.close());
  try{
    assert.equal((await viewer.get()).status,404);
    assert.equal((await cache.status(item)).state,'loading');
  }finally{approve.resolve(true);}
  assert.equal((await finish(cache,item)).state,'ready');
  assert.equal((await viewer.get()).status,200);
  assert.equal((await cache.start(item)).state,'ready');
  assert.equal(calls,1);
});

test('scanner errors, denials, linked media and changes during scanning cannot publish files',async t=>{
  for(const scanFile of [async()=>false,async()=>{throw Error('private detail');},
    async path=>{await writeFile(path,Buffer.alloc(fixture.length+1));return true;}]){
    const {cache,item,dir}=await setup(t,{scanFile});
    await cache.start(item);
    const result=await finish(cache,item);
    assert.equal(result.state,'error');
    assert.match(result.error,/safety check/);
    assert.doesNotMatch(result.error,/private detail/);
    assert.deepEqual(await readdir(dir),[]);
    assert.deepEqual(await readFile(item.source),fixture);
  }
  const ctx=await setup(t);
  await link(ctx.item.source,ctx.item.source+'.alias');
  await ctx.cache.start(ctx.item);
  assert.equal((await finish(ctx.cache,ctx.item)).state,'error');
});

test('conversion is denied before decoding an unapproved original',async t=>{
  let target;
  const {cache,item,dir}=await setup(t,{scanFile:async path=>{target=path;return false;}});
  item.source+='.mkv';
  await writeFile(item.source,fixture);
  await cache.start(item);
  assert.match((await finish(cache,item)).error,/safety check/);
  assert.equal(target,item.source);
  assert.deepEqual(await readdir(dir),[]);
});

test('only Play acquires a file, coalescing simultaneous requests and enforcing fixed expiry across restarts', async t => {
  const ctx = await setup(t);
  const { item, dir } = ctx;
  assert.deepEqual(await ctx.cache.status(item), { state: 'missing', bytes: 0, total: 0 });
  assert.deepEqual(await readdir(dir), []);
  const calls = await Promise.all(Array.from({ length: 16 }, () => ctx.cache.start(item)));
  assert.ok(calls.every(result => ['ready', 'loading'].includes(result.state)));
  const info = await finish(ctx.cache, item);
  assert.deepEqual(info, { state: 'ready', bytes: fixture.length, total: fixture.length, expiresAt: ctx.clock + days(90) });
  assert.equal((await readdir(dir)).length, 1);
  ctx.clock += days(89);
  await ctx.restart();
  assert.deepEqual(await ctx.cache.start(item), info);
  assert.equal((await ctx.cache.status({ ...item, id: 's01e02' })).state, 'missing');
  assert.equal((await ctx.cache.status({ ...item, source: remote.source })).state, 'missing');
  ctx.clock += days(1);
  await ctx.cache.sweep();
  assert.deepEqual(await readdir(dir), []);
  assert.equal((await ctx.cache.status(item)).state, 'missing');
  assert.equal((await ctx.cache.start(item)).state, 'loading');
  assert.equal((await finish(ctx.cache, item)).expiresAt, ctx.clock + days(90));
  ctx.clock += days(91);
  await ctx.restart();
  assert.deepEqual(await readdir(dir), []);
});

test('HTTP media is ready-only, no-store and supports open, bounded and suffix ranges', async t => {
  const { cache, item } = await setup(t);
  const server = await listen(cache, item);
  try {
    assert.equal((await server.get()).status, 404);
    assert.equal((await cache.status(item)).state, 'missing');
    await cache.start(item);
    assert.equal((await finish(cache, item)).state, 'ready');
    const head = await server.get({ method: 'HEAD' });
    assert.equal(head.headers.get('content-length'), String(fixture.length));
    assert.equal(head.headers.get('content-type'), 'video/mp4');
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    assert.match(head.headers.get('cache-control'), /no-store/);
    assert.equal(await head.text(), '');
    assert.equal((await server.get({ method: 'POST' })).status, 405);
    assert.equal(await (await server.get()).text(), fixture.toString());
    for (const [range, start, end] of [['4-7', 4, 7], ['12-', 12, 31], ['-5', 27, 31], ['30-51', 30, 31]]) {
      const result = await server.get({ headers: { Range: 'bytes=' + range } });
      assert.equal(result.status, 206);
      assert.equal(result.headers.get('content-range'), 'bytes ' + start + '-' + end + '/32');
      assert.equal(await result.text(), fixture.subarray(start, end + 1).toString());
    }
    for (const range of ['36-', '8-7', '-0', '-', '0-2,10-20', 'x']) {
      const result = await server.get({ headers: { Range: 'bytes=' + range } });
      assert.equal(result.status, 416);
      assert.equal(result.headers.get('content-range'), 'bytes */32');
    }
  } finally {
    server.close();
  }
});

test('active playback holds the file until the last stream completes', async t => {
  const ctx = await setup(t);
  const { item, cache, dir } = ctx;
  const bytes = 12 * 1024 ** 2;
  await truncate(item.source, bytes);
  await cache.start(item);
  assert.equal((await finish(cache, item)).state, 'ready');
  const server = await listen(cache, item);
  try {
    const response = await server.get();
    ctx.clock += days(91);
    await cache.sweep();
    assert.equal((await readdir(dir)).length, 1);
    assert.equal((await response.arrayBuffer()).byteLength, bytes);
    for (let i = 0; i < 100 && (await readdir(dir)).length; i++) await delay(10);
    assert.deepEqual(await readdir(dir), []);
    assert.equal((await server.get()).status, 404);
  } finally {
    server.close();
  }
});

test('disk limits reject oversized videos and leave other videos intact', async t => {
  const { cache, item, dir } = await setup(t, { maxBytes: 32, maxFileBytes: 36 });
  await cache.start(item);
  assert.equal((await finish(cache, item)).state, 'ready');
  const next = { ...item, id: 's01e02' };
  await cache.start(next);
  assert.match((await finish(cache, next)).error, /space/);
  assert.equal((await cache.status(item)).state, 'ready');
  await truncate(next.source, 60);
  await cache.start(next);
  assert.match((await finish(cache, next)).error, /limit/);
  assert.equal((await readdir(dir)).length, 1);
});

test('the cache limit defaults to decimal 500 GB and owner changes survive restarts and expiry',async t=>{
  const ctx=await setup(t);
  assert.deepEqual(ctx.cache.storage(),{limitGB:500,usedBytes:0});
  for(const invalid of [null,'30',0,-1,1.25,NaN,Infinity,100001])
    await assert.rejects(ctx.cache.setStorageLimit(invalid),{status:400});
  assert.deepEqual(await readdir(ctx.dir),[]);
  await ctx.cache.start(ctx.item);
  assert.equal((await finish(ctx.cache,ctx.item)).state,'ready');
  const pending=[100000,120,340].map(n=>ctx.cache.setStorageLimit(n));
  assert.deepEqual((await Promise.all(pending)).map(s=>s.limitGB),[100000,120,340]);
  await ctx.restart();
  assert.deepEqual(ctx.cache.storage(),{limitGB:340,usedBytes:fixture.length});
  assert.equal((await ctx.cache.status(ctx.item)).state,'ready');
  ctx.clock+=days(91);
  await ctx.cache.sweep();
  assert.deepEqual(ctx.cache.storage(),{limitGB:340,usedBytes:0});
  assert.deepEqual(await readFile(ctx.item.source),fixture);
});

test('in-flight reservations block reductions, release on failure, and count against subsequent Play',async t=>{
  const {cache,item}=await setup(t,{minFreeBytes:0});
  const size=1_000_000_001;
  let source;
  // Advertise the full length but never write more than the short fixture.
  t.mock.method(globalThis,'fetch',async()=>new Response(new ReadableStream({
    start(controller){source=controller;controller.enqueue(fixture);}
  }),{headers:{'Content-Length':String(size)}}));
  await cache.start(remote);
  for(let i=0;i<200&&!cache.storage().usedBytes;i++)await delay(10);
  assert.deepEqual(cache.storage(),{limitGB:500,usedBytes:size});
  await assert.rejects(cache.setStorageLimit(1),{status:409,code:'storage_in_use'});
  assert.equal(cache.storage().limitGB,500);
  source.close();
  assert.equal((await finish(cache,remote)).state,'error');
  assert.deepEqual(await cache.setStorageLimit(1),{limitGB:1,usedBytes:0});
  await cache.start(remote);
  assert.match((await finish(cache,remote)).error,/space/);
  assert.deepEqual(cache.storage(),{limitGB:1,usedBytes:0});
  await cache.start(item);
  assert.equal((await finish(cache,item)).state,'ready');
  assert.deepEqual(cache.storage(),{limitGB:1,usedBytes:fixture.length});
});

test('a failed settings write cannot raise the current limit, and bad settings fail closed',async t=>{
  const ctx=await setup(t);
  const path=join(ctx.dir,'.openflix-limit-gb');
  await mkdir(path);
  await assert.rejects(ctx.cache.setStorageLimit(800),{status:503});
  assert.equal(ctx.cache.storage().limitGB,500);
  assert.deepEqual(await readdir(ctx.dir),['.openflix-limit-gb']);
  await assert.rejects(ctx.restart(),/private Openflix storage limit/);
  const fixed=await setup(t,{maxBytes:32});
  await assert.rejects(fixed.cache.setStorageLimit(1),{status:400});
});

test('no source disclosure, redirected, partial, malformed and missing sources are rejected, retry succeeds', async t => {
  const { cache, item, dir } = await setup(t);
  for (const source of ['http://video.invalid/film.mp4', '../film.mp4', 'file:///etc/secret.mp4', 'https://name:pw@video.invalid']) {
    assert.equal((await cache.start({ ...item, source })).state, 'error');
  }
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    switch (++attempts) {
      case 1: throw new Error(url);
      case 2: return new Response('', { status: 302 });
      case 3: return new Response(fixture, { status: 206 });
      case 4: return new Response('<html>no video</html>');
      case 5: return new Response(fixture, { headers: { 'Content-Length': '100' } });
      default: return new Response(fixture);
    }
  });
  for (let i = 0; i < 5; i++) {
    await cache.start(remote);
    const info = await finish(cache, remote);
    assert.equal(info.state, 'error');
    assert.doesNotMatch(JSON.stringify(info), /private|https|invalid/);
    assert.deepEqual(await readdir(dir), []);
  }
  await Promise.all([cache.start(remote), cache.start(remote)]);
  assert.equal((await finish(cache, remote)).state, 'ready');
  assert.equal(attempts, 6);
  assert.doesNotMatch((await readdir(dir)).join(''), /private|https|movie/);
});

test('restart removes orphaned and truncated files only within the cache namespace', async t => {
  const ctx = await setup(t);
  await ctx.cache.start(ctx.item);
  assert.equal((await finish(ctx.cache, ctx.item)).state, 'ready');
  const [name] = await readdir(ctx.dir);
  await truncate(join(ctx.dir, name), 4);
  await writeFile(join(ctx.dir, 'a'.repeat(64) + '.part'), fixture);
  await writeFile(join(ctx.dir, 'unrelated.mp4'), fixture);
  await mkdir(join(ctx.dir, 'other'));
  await ctx.restart();
  assert.deepEqual((await readdir(ctx.dir)).sort(), ['other', 'unrelated.mp4']);
  assert.equal((await ctx.cache.status(ctx.item)).state, 'missing');
});

test('concurrency is bounded and closing aborts a pending transfer', async t => {
  const { cache, item, dir } = await setup(t, { maxConcurrent: 1 });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    await delay(10000, null, { signal });
  });
  await cache.start(remote);
  assert.equal((await cache.start(remote)).state, 'loading');
  assert.equal((await cache.start(item)).state, 'error');
  await cache.close();
  assert.deepEqual(await readdir(dir), []);
});

test('chunked transfers are not served while incomplete and enforce the byte ceiling without Content-Length', async t => {
  const { cache, dir } = await setup(t, { maxFileBytes: fixture.length });
  let source;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) {
      source = controller;
      controller.enqueue(fixture.subarray(0, 5));
      controller.enqueue(fixture.subarray(5));
    }
  })));
  await cache.start(remote);
  for (let i = 0; i < 100 && !(await cache.status(remote)).bytes; i++) await delay(10);
  assert.deepEqual(await cache.status(remote), { state: 'loading', bytes: fixture.length, total: 0 });
  const server = await listen(cache, remote);
  try {
    // Use the original HTTP client for the loopback probe, not the source mock.
    globalThis.fetch.mock.restore();
    assert.equal((await server.get()).status, 404);
    source.enqueue(Buffer.of(1));
    assert.match((await finish(cache, remote)).error, /limit/);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    server.close();
  }
});

test('the free-space floor rejects a copy and keeps the original outside the cache', async t => {
  const { cache, item, dir } = await setup(t, { minFreeBytes: Number.MAX_SAFE_INTEGER });
  await cache.start(item);
  assert.match((await finish(cache, item)).error, /space/);
  assert.deepEqual(await readdir(dir), []);
  assert.deepEqual(await readFile(item.source), fixture);
});
