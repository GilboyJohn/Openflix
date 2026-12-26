import { spawn } from 'node:child_process';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, relative } from 'node:path';

// Only use Windows-managed installations. Never search PATH, the working
// directory, Openflix's data directory, or the viewer's media share for tools.
async function defender() {
  const root = parse(process.env.SystemRoot || '').root;
  if (!/^[a-z]:\\$/i.test(root)) throw Error('Windows Defender is unavailable.');
  const platform = join(root, 'ProgramData', 'Microsoft', 'Windows Defender', 'Platform');
  const versions = (await readdir(platform).catch(() => []))
    .filter(name => /^\d+(?:\.\d+){3}-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  const dirs = versions.map(name => join(platform, name));
  dirs.push(join(root, 'Program Files', 'Windows Defender'));
  for (const dir of dirs) {
    const candidate = join(dir, 'MpCmdRun.exe');
    try {
      if ((await lstat(candidate)).isFile() && !relative(candidate, await realpath(candidate))) return candidate;
    } catch { /* A platform update can remove an old version between lookups. */ }
  }
  throw Error('Windows Defender is unavailable.');
}

// A custom scan with remediation disabled leaves the owner's source alone.
// No command output, filenames, or diagnostic details are returned to viewers.
export async function scanFile(path, signal) {
  if (process.platform !== 'win32' || !isAbsolute(path)) throw Error('Invalid scan location.');
  signal?.throwIfAborted();
  const program = await defender();
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1 || relative(path, await realpath(path)))
    throw Error('The file cannot be scanned.');
  const stop = AbortSignal.any([AbortSignal.timeout(15 * 60_000), ...(signal ? [signal] : [])]);
  stop.throwIfAborted();
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'ProgramData', 'ProgramFiles', 'TEMP', 'TMP']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(program, ['-Scan', '-ScanType', '3', '-File', path, '-DisableRemediation'], {
      env, cwd: dirname(program), shell: false, windowsHide: true, stdio: 'ignore', signal: stop
    });
    let failed = false;
    child.once('error', () => { failed = true; });
    child.once('close', code => {
      if (failed || code !== 0 || stop.aborted) reject(Error('Windows Defender did not clear this file.'));
      else resolve(true);
    });
  });
}
