import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { folders } from './folders.mjs';

const maxClipBytes = 32 * 1024 ** 2;
const validItem = item => typeof item?.id === 'string' && /^[a-z0-9][a-z0-9-]{0,95}$/.test(item.id)
  && typeof item.source === 'string' && item.source.length > 0;

// Called with a server-owned media record, never a request path. Only the
// sidecar's metadata is needed to decide whether to offer an inline preview.
async function inspect(path) {
  try {
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile() || stat.nlink > 1 || stat.size < 12 || stat.size > maxClipBytes ||
        relative(path, await realpath(path)) !== '') return null;
    return { path, stat };
  } catch {
    // A clip may be missing or its share offline. Playback is independent.
    return null;
  }
}

async function hostedClip(home, { id, source }) {
  const path = join(home, 'previews', id + '.mp4');
  if (isAbsolute(source) && relative(path, source) === '') return null;
  return inspect(path);
}

async function findClip(home, item) {
  const candidate = await hostedClip(home, item);
  if (candidate) return candidate;
  const { root, source } = item;
  if (typeof root !== 'string' || !isAbsolute(root) || !isAbsolute(source) ||
      !/\.(?:mp4|mkv|m4v|webm|mov|avi)$/i.test(source)) return null;
  const name = relative(root, source);
  if (!name || isAbsolute(name) || name === '..' || name.startsWith('..' + sep) ||
      name.includes(':') || source.split(/[\\/]/).includes('..')) return null;
  const registered = await folders(home).catch(() => []);
  if (!registered.includes(root)) return null;
  const stem = source.slice(0, -extname(source).length);
  return await inspect(stem + '.preview.mp4') ?? await inspect(stem + '-trailer.mp4');
}

export async function findPreview(home, item, cache, bridge) {
  if (!validItem(item)) return null;
  if (await findClip(home, item)) return 'clip';
  if (bridge && await bridge.hasClip(item)) return 'clip';
  return (await cache.status(item)).state === 'ready' ? 'cached' : null;
}

function byteRange(header, size) {
  if (header === undefined) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || !match[1] && !match[2]) return null;
  const from = Number(match[1]), to = Number(match[2]);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return null;
  const start = match[1] ? from : Math.max(size - to, 0);
  const end = match[1] && match[2] ? Math.min(size - 1, to) : size - 1;
  return start <= end ? [start, end] : null;
}

// A catalog scene can disappear between discovery and playback. Only the
// private MP4 is eligible, even if the full film is already cached.
export async function serveScene(home, item, req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  if (!validItem(item) || item.original) return res.writeHead(404).end();
  const clip = await hostedClip(home, item);
  if (!clip) return res.writeHead(404).end();
  return sendClip(clip, req, res);
}

// Private, owner-supplied footage is keyed by the exact selected scene ID.
// Never derive filenames from a title, a chart position or a browser URL.
// Membership is case sensitive even on Windows. A new ranking needs no file
// copy and an old file is unreachable once its scene leaves the chart.
async function rankedFiles(home, clips) {
  const dir=join(home,'previews','ranked'), files=new Map();
  if(!clips.length)return files;
  try{
    if(relative(dir,await realpath(dir))!=='')return files;
    const entries=await readdir(dir,{withFileTypes:true});
    const names=new Set(entries.filter(e=>e.isFile()).map(e=>e.name));
    for(const {youtube:id} of clips){
      if(typeof id!=='string'||!/^[\w-]{11}$/.test(id)||!names.has(id+'.mp4'))continue;
      files.set(id,join(dir,id+'.mp4'));
    }
  }catch{/* No private clip folder yet, or the volume is unavailable. */}
  return files;
}

export async function rankedSceneIds(home, clips) {
  const files=[...await rankedFiles(home,clips)], ids=new Map();
  // Bound descriptor use when a complete chart arrives at once. Check only
  // the container header, then reopen and revalidate at playback time.
  for(let i=0;i<files.length;i+=6){
    await Promise.all(files.slice(i,i+6).map(async ([id,path])=>{
      const clip=await inspect(path);
      if(!clip)return;
      const file=await openClip(clip);
      if(!file)return;
      await file.close();
      ids.set(id,'ranked.'+id);
    }));
  }
  return ids;
}

export async function serveRankedScene(home, selected, req, res) {
  if(!['GET','HEAD'].includes(req.method))return res.writeHead(405,{Allow:'GET, HEAD'}).end();
  const files=selected&&await rankedFiles(home,[selected]);
  const path=files?.get(selected.youtube);
  const clip=path&&await inspect(path);
  if(!clip)return res.writeHead(404).end();
  return sendClip(clip,req,res);
}

// The server authenticates and unlocks a profile before resolving the media ID.
// A miss may use an already cached movie. This path never invokes cache.start.
export async function servePreview(home, item, cache, req, res, bridge) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  if (!validItem(item)) return res.writeHead(404).end();
  const clip = await findClip(home, item);
  if (!clip) {
    if (bridge && await bridge.hasClip(item)) return bridge.clip(item,req,res);
    return cache.serve(item, req, res);
  }
  return sendClip(clip, req, res);
}

async function openClip(clip) {
  let file;
  try {
    // Recheck the opened object for both HEAD and GET. Stream from this
    // descriptor only, even if the directory changes after discovery.
    file = await open(clip.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat({ bigint: true });
    if (stat.isFile() && stat.nlink === 1n && stat.dev === clip.stat.dev && stat.ino === clip.stat.ino &&
        stat.size === clip.stat.size && relative(clip.path, await realpath(clip.path)) === '') {
      const header = Buffer.alloc(4);
      await file.read(header, 0, 4, 4);
      if (header.toString('latin1') === 'ftyp') return file;
    }
  } catch { /* A changed or unreadable file is not a playable clip. */ }
  await file?.close();
  return null;
}

async function sendClip(clip, req, res) {
  const size = Number(clip.stat.size);
  const range = byteRange(req.headers.range, size);
  res.setHeader('Accept-Ranges', 'bytes');
  if (!range) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
  const [start, end] = range;
  const file=await openClip(clip);
  if(!file)return res.writeHead(404).end();
  try {
    if (req.headers.range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    res.writeHead(req.headers.range ? 206 : 200, { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ start, end }), res);
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(404).end();
  } finally {
    await file?.close();
  }
}
