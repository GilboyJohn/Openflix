import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rename, statfs, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { transcode, ConversionError } from './transcode.mjs';

const GiB = 1024 ** 3;
const GB = 1_000_000_000;
const maxLimitGB = 100_000;
const validLimit = n => Number.isSafeInteger(n) && n >= 1 && n <= maxLimitGB;

const missing = { state: 'missing', bytes: 0, total: 0 };
const failed = error => ({ ...missing, state: 'error', error });
const unavailable = 'The video source is unavailable. Ask your administrator to check it.';
const full = 'There is not enough space on the server for this video.';
const invalid = 'The source did not provide a complete MP4 video.';
class CacheError extends Error {}

// The caller must resolve an authorized ID against the owner's private catalog.
// Never accept a source or filesystem path supplied by a viewer.
function identify({ id, source, root, version } = {}) {
  if (typeof id !== 'string' || !id || typeof source !== 'string' || !source) return null;
  if (isAbsolute(source)) {
    if (!/\.(?:mp4|m4v|mkv|avi|mov|webm)$/i.test(source) || source.includes('\0')) return null;
    if (root !== undefined && (typeof root !== 'string' || !isAbsolute(root) || !inside(root, source))) return null;
    if (version !== undefined && typeof version !== 'string') return null;
    if (process.platform === 'win32' && (/^[\\/]{2}[?.][\\/]/.test(source) ||
        source.replace(/^[A-Za-z]:/, '').includes(':'))) return null;
  } else {
    if (root !== undefined || version !== undefined) return null;
    if (!/^https:\/\//i.test(source) || !URL.canParse(source)) return null;
    const url = new URL(source);
    if (url.username || url.password || url.hash) return null;
  }
  const parts = root === undefined && version === undefined ? [id, source] : [id, source, root, version];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function inside(root, path) {
  const name = relative(root, path);
  return name !== '' && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name);
}

const unchanged=(before,after)=>after.isFile()&&after.nlink===1&&
  ['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k]);

async function savedLimit(path) {
  const file = await lstat(path).catch(err => {
    if (err.code !== 'ENOENT') throw err;
  });
  if (!file) return;
  // Never follow a link or silently raise an existing limit after a bad read.
  const invalid = new Error('Check the private Openflix storage limit.');
  if (!file.isFile() || file.nlink !== 1 || file.size < 1 || file.size > 6) throw invalid;
  const input = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!unchanged(file, await input.stat())) throw invalid;
    const text = await input.readFile('utf8');
    const value = Number(text);
    if (!validLimit(value) || String(value) !== text) throw invalid;
    return value * GB;
  } finally {
    await input.close();
  }
}

async function checkMedia(path,file,signal,scanFile){
  if(!scanFile)return;
  try{
    if(!file.isFile()||file.nlink!==1||await scanFile(path,signal)!==true||
        !unchanged(file,await lstat(path)))throw Error();
    signal.throwIfAborted();
  }catch{
    throw new CacheError('The video did not pass the server safety check. Ask your administrator to review it.');
  }
}

async function openSource({ source, root, version }, signal, maxFileBytes, scanFile) {
  if (isAbsolute(source)) {
    // A network share, junction or symlink can change since import. Resolve the
    // actual target only on a cache miss and keep both checks under the pinned root.
    if (!(await lstat(source)).isFile()) throw new CacheError(unavailable);
    const canonical = await realpath(source);
    if (root && (!inside(root, canonical) || relative(root, await realpath(root)) !== '' ||
        relative(source, canonical) !== '')) throw new CacheError(unavailable);
    const file = await lstat(canonical);
    if (!file.isFile() || file.nlink !== 1) throw new CacheError(unavailable);
    if (version !== undefined && version !== file.size + ':' + file.mtimeMs &&
        version !== file.size + ':' + Math.trunc(file.mtimeMs))
      throw new CacheError('This file has changed. Ask your administrator to refresh the library.');
    if (file.size > maxFileBytes) throw new CacheError('This video exceeds the server file limit.');
    signal.throwIfAborted();
    if (!/\.mp4$/i.test(source)) {
      await checkMedia(canonical,file,signal,scanFile);
      return { size: 0, stream: transcode(canonical, signal) };
    }
    return { size: file.size, stream: createReadStream(canonical, { signal }) };
  }
  const response = await fetch(source, {
    signal, redirect: 'error', headers: { 'Accept-Encoding': 'identity' }
  });
  const size = Number(response.headers.get('content-length'));
  if (response.status !== 200 || !response.body || !Number.isSafeInteger(size) || size < 0 ||
      !/^(identity)?$/i.test(response.headers.get('content-encoding') || '')) {
    await response.body?.cancel();
    throw new CacheError(unavailable);
  }
  return { size, stream: response.body };
}

function byteRange(header, size) {
  if (header === undefined) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? [start, end] : null;
}

export async function createCache({
  dir, maxBytes, maxFileBytes = 32 * GiB, minFreeBytes = 2 * GiB,
  maxConcurrent = 3, now = Date.now, scanFile, retentionDays = 90
}) {
  if(!Number.isInteger(retentionDays)||retentionDays<1||retentionDays>3650)throw Error('Invalid retention period.');
  const lifetime=retentionDays * 86400_000;
  const ceiling = maxBytes === undefined ? maxLimitGB * GB : maxBytes;
  if (!isAbsolute(dir) || ![ceiling, maxFileBytes, maxConcurrent].every(n => Number.isSafeInteger(n) && n > 0)
      || !Number.isSafeInteger(minFreeBytes) || minFreeBytes < 0) throw new Error('Invalid cache settings');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory()) throw new Error('Expected a private cache directory');
  const setting = join(dir, '.openflix-limit-gb');
  let limitBytes = Math.min(ceiling, (await savedLimit(setting)) ?? maxBytes ?? 500 * GB);
  let pendingLimit = ceiling;
  const records = new Map();
  const tasks = new Set();
  let used = 0;
  let closed = false;

  // Serialize index lookups and deletion, never transfers or playback.
  let idle = Promise.resolve();
  function locked(operation) {
    const result = idle.then(operation);
    idle = result.catch(() => {});
    return result;
  }

  async function remove(path) {
    try {
      await unlink(path);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  // Used space includes known-length transfers reserved before the first write.
  const storage = () => ({ limitGB: limitBytes / GB, usedBytes: used });
  function setStorageLimit(limitGB) {
    return locked(async () => {
      if (closed) throw Object.assign(new Error('Storage is unavailable.'), { status: 503 });
      if (!validLimit(limitGB) || limitGB * GB > ceiling)
        throw Object.assign(new Error('Choose a valid storage limit in whole GB.'), { status: 400 });
      const bytes = limitGB * GB;
      if (bytes < used) throw Object.assign(new Error('The limit must cover cached videos and ongoing transfers.'),
        { status: 409, code: 'storage_in_use' });
      if (bytes === limitBytes) return storage();
      const temp = setting + '.' + randomUUID() + '.tmp';
      // Active transfers run outside the index lock. Apply reductions before
      // awaiting I/O and delay increases until the new setting is durable.
      pendingLimit = bytes;
      try {
        // Reject a directory or link before replacing the setting on Windows.
        await savedLimit(setting);
        const output = await open(temp, 'wx', 0o600);
        try {
          await output.writeFile(String(limitGB));
          await output.sync();
        } finally {
          await output.close();
        }
        await rename(temp, setting);
        limitBytes = bytes;
        return storage();
      } catch {
        await remove(temp).catch(() => {});
        throw Object.assign(new Error('The storage limit could not be saved.'), { status: 503 });
      } finally {
        pendingLimit = ceiling;
      }
    });
  }

  // A single rename records both size and absolute expiry without a sidecar.
  // Only touch files with Openflix's exact naming scheme in this private directory.
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    if (/^[a-f0-9]{64}\.part$/.test(name)) {
      await remove(path);
      continue;
    }
    const match = /^([a-f0-9]{64})\.(\d+)\.(\d+)\.mp4$/.exec(name);
    if (!match) continue;
    const key = match[1], expiresAt = Number(match[2]), bytes = Number(match[3]);
    const file = await lstat(path);
    if (!file.isFile() || file.nlink !== 1 || file.size !== bytes || bytes < 12 ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= now() || records.has(key)) {
      await remove(path);
      continue;
    }
    records.set(key, { path, file, readers: 0, info: { state: 'ready', bytes, total: bytes, expiresAt } });
    used += bytes;
  }

  async function lookup(key) {
    const entry = records.get(key);
    if (entry?.info.state !== 'ready' || entry.readers) return entry;
    if (!entry.retired && entry.info.expiresAt > now()) {
      const file = await lstat(entry.path).catch(err => {
        if (err.code !== 'ENOENT') throw err;
      });
      if (file && unchanged(entry.file,file)) return entry;
    }
    await remove(entry.path);
    used -= entry.info.bytes;
    records.delete(key);
  }

  // Private quota bookkeeping only. Never accept a cache key from the client.
  // Reading these in-memory records avoids one filesystem stat per episode
  // when collecting the account's distinct series and movies.
  function snapshot(key) {
    const entry = records.get(key);
    if (!entry || entry.retired || entry.info.expiresAt <= now()) return { ...missing };
    return { ...entry.info };
  }

  function discard(key, unclaimed) {
    return locked(async () => {
      const entry = records.get(key);
      if (entry?.info.state !== 'ready' || !unclaimed()) return;
      entry.retired = true;
      await lookup(key); // An existing response keeps its file until the last byte.
    });
  }

  function sweep() {
    return locked(async () => {
      for (const [key, entry] of records) {
        if (entry.retired || entry.info.expiresAt <= now()) await lookup(key);
        if (entry.info.state === 'error' && entry.failedAt + 3600_000 <= now()) records.delete(key);
      }
    });
  }
  const timer = setInterval(() => sweep().catch(() => console.warn('Openflix cache cleanup needs attention.')), 3600_000);
  timer.unref();

  async function download(key, item, entry) {
    const part = join(dir, key + '.part');
    const info = entry.info;
    const signal = AbortSignal.any([entry.abort.signal, AbortSignal.timeout(2 * 3600_000)]);
    let reserved = 0;
    try {
      const { size, stream } = await openSource(item, signal, maxFileBytes, scanFile);
      info.total = size;
      let nextCheck = 0;
      let prefix = Buffer.alloc(0);
      async function* limit(chunks) {
        for await (const chunk of chunks) {
          const bytes = info.bytes + chunk.length;
          if (size && bytes > size) throw new CacheError(invalid);
          if (Math.max(size, bytes) > maxFileBytes) throw new CacheError('This video exceeds the server file limit.');
          if (info.bytes >= nextCheck) {
            const fs = await statfs(dir);
            if (fs.bavail * fs.bsize < minFreeBytes + Math.max(chunk.length, size - info.bytes)) {
              throw new CacheError(full);
            }
            nextCheck = bytes + 4 * 1024 ** 2;
          }
          // Reserve the entire known length up front. Unknown lengths grow by chunk.
          const additional = Math.max(size, bytes) - reserved;
          if (used + additional > Math.min(limitBytes, pendingLimit)) throw new CacheError(full);
          reserved += additional;
          used += additional;
          if (prefix.length < 8) {
            prefix = Buffer.concat([prefix, chunk.subarray(0, 8 - prefix.length)]);
            if (prefix.length === 8 && prefix.toString('latin1', 4) !== 'ftyp') throw new CacheError(invalid);
          }
          info.bytes = bytes;
          yield chunk;
        }
      }
      const output = createWriteStream(part, { flags: 'wx', mode: 0o600 });
      const outputClosed = new Promise(resolve => output.once('close', resolve));
      try {
        await pipeline(stream, limit, output, { signal });
      } finally {
        // A missing encoder can reject before the asynchronous .part open.
        // Wait for the descriptor to close before deletion or atomic rename.
        output.destroy();
        await outputClosed;
      }
      if (info.bytes < 12 || (size && size !== info.bytes)) throw new CacheError(invalid);
      // The partial file remains inaccessible to both Play and previews during the scan.
      const staged=await lstat(part);
      if(!staged.isFile()||staged.nlink!==1||staged.size!==info.bytes)throw new CacheError(invalid);
      await checkMedia(part,staged,signal,scanFile);
      signal.throwIfAborted();
      const expiresAt = now() + lifetime;
      const path = join(dir, [key, expiresAt, info.bytes, 'mp4'].join('.'));
      await rename(part, path);
      Object.assign(entry, { path, file:await lstat(path), readers: 0 });
      Object.assign(info, { state: 'ready', total: info.bytes, expiresAt });
    } catch (err) {
      try {
        await remove(part);
        used -= reserved;
      } catch {
        console.warn('Openflix could not remove an incomplete transfer. Check cache permissions.');
      }
      entry.failedAt = now();
      entry.info = failed(err instanceof CacheError || err instanceof ConversionError
        ? err.message : err.code === 'ENOSPC' ? full : unavailable);
    } finally {
      delete entry.abort;
    }
  }

  function inspect(item, start, reserve) {
    return locked(async () => {
      const key = identify(item);
      if (!key || closed) return failed(unavailable);
      const entry = await lookup(key);
      if (entry?.retired || entry?.info.expiresAt <= now())
        return start ? failed('A previous stream is finishing. Try again shortly.') : { ...missing };
      if (!start) return { ...(entry?.info ?? missing) };
      if (entry && entry.info.state !== 'error') {
        reserve?.(key, false);
        return { ...entry.info };
      }
      if (tasks.size >= maxConcurrent) return failed('All downloads are busy. Try again shortly.');
      reserve?.(key, true);
      const job = { abort: new AbortController(), info: { ...missing, state: 'loading' } };
      records.set(key, job);
      const done=new AbortController();
      job.finished=done.signal;
      const task = download(key, item, job).finally(() => {tasks.delete(task);delete job.finished;done.abort();});
      tasks.add(task);
      return { ...job.info };
    });
  }

  async function serve(item, req, res, permitted) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const key = identify(item);
    const entry = await locked(async () => {
      const current = await lookup(key);
      if (!closed && current?.info.state === 'ready' && !current.retired && current.info.expiresAt > now() &&
          (!permitted || permitted())) {
        current.readers++;
        return current;
      }
    });
    if (!entry) {
      res.writeHead(404).end();
      return;
    }
    try {
      const size = entry.info.bytes;
      const range = byteRange(req.headers.range, size);
      res.setHeader('Accept-Ranges', 'bytes');
      if (!range) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
        return;
      }
      const [start, end] = range;
      if (req.headers.range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
      res.writeHead(req.headers.range ? 206 : 200, {
        'Content-Type': 'video/mp4', 'Content-Length': end - start + 1
      });
      if (req.method === 'HEAD') res.end();
      else await pipeline(createReadStream(entry.path, { start, end }), res);
    } catch {
      // Browsers cancel range requests routinely when seeking or closing the player.
      res.destroy();
    } finally {
      entry.readers--;
      if (!entry.readers && (entry.retired || entry.info.expiresAt <= now())) await locked(() => lookup(key));
    }
  }

  async function close() {
    closed = true;
    clearInterval(timer);
    await idle;
    for (const entry of records.values()) entry.abort?.abort();
    await Promise.allSettled(tasks);
  }
  // A bounded Play response can wake on publication without polling the disk.
  const completion=item=>records.get(identify(item))?.finished;
  return { start: (item,reserve) => inspect(item, true, reserve), status: item => inspect(item, false), completion, serve, sweep, close,
    keyOf:identify, snapshot, discard, storage, setStorageLimit };
}
