import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import { delimiter, dirname, extname, isAbsolute, join, relative } from 'node:path';

export class ConversionError extends Error {}
const demuxers = new Map([
  ['.mov', 'mov'], ['.m4v', 'mov'], ['.mkv', 'matroska'],
  ['.webm', 'matroska'], ['.avi', 'avi']
]);

// Resolve the binary without invoking a shell, probing any media or searching
// the current working directory. A bad explicit override fails closed.
async function executable() {
  const configured = process.env.OPENFLIX_FFMPEG;
  const binary = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = configured ? [configured] : (process.env.PATH || '').split(delimiter)
    .filter(dir => isAbsolute(dir)).map(dir => join(dir, binary));

  for (const path of candidates) {
    if (!isAbsolute(path) || (process.platform === 'win32' && !/\.exe$/i.test(path))) continue;
    try {
      await access(path, constants.X_OK);
      const program = await realpath(path);
      if (online && (relative(path, program) || !/^[A-Za-z]:\\/.test(program))) continue;
      if ((await lstat(program)).isFile()) return program;
    } catch { /* Unavailable PATH entry. */ }
  }
}

export async function ffmpegAvailable() {
  return Boolean(await executable());
}

// Only called after the cache has validated the owner's canonical file path.
// No source URLs, decoder flags, output paths or environment from the viewer.
export async function* transcode(source, signal) {
  const demuxer = demuxers.get(extname(source).toLowerCase());
  if (!demuxer || !isAbsolute(source)) throw new ConversionError('Unsupported video format.');
  const program = await executable();
  if (!program) throw new ConversionError('This video needs FFmpeg. Ask your administrator to configure it on the server.');
  signal.throwIfAborted();
  const args = [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror',
    '-protocol_whitelist', 'file', '-f', demuxer,
    ...(demuxer === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
    '-threads', '2', '-i', source, '-map', '0:V:0', '-map', '0:a:0?',
    '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '21',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-g', '60',
    '-c:a', 'aac', '-ac', '2', '-b:a', '160k',
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'
  ];
  // The encoder needs no credentials, shell path, or inherited debug options.
  const env = {};
  for (const key of ['SystemRoot','WINDIR','TEMP','TMP','TMPDIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(program, args, {
    shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env, cwd: dirname(program)
  });
  let failed = false;
  const done = new Promise(resolve => {
    child.on('error', () => { failed = true; });
    child.once('close', code => resolve(code === 0 && !failed));
  });
  function stop() {
    if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill('SIGKILL');
  }
  signal.addEventListener('abort', stop, { once: true });
  try {
    // Route every output byte through the normal size, disk and MP4 checks.
    // Even structurally valid fragments must never survive a failed encode.
    yield* child.stdout;
    if (!(await done)) throw new ConversionError('Could not convert this file. Check its format and the server’s FFmpeg codecs.');
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    await done;
  }
}
