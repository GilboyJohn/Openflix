import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {presentation} from './config.mjs';

// Match the JavaScript type compressed by the hosted HTTP proxy. Keep
// modulepreload and the corresponding strict-MIME responses in sync.
export const moduleType='application/javascript';

export function sourceVersion(files){
  const hash=createHash('sha256');
  for(const [name,bytes] of files)hash.update(JSON.stringify([name,bytes.length])).update(bytes);
  return hash.digest('hex').slice(0,20);
}

// Only the public allowlist participates. Sign-in data, library changes and
// per-request script nonces never cause a device to reload.
export async function webRelease(folder,assets){
  const files=new Map(await Promise.all([...assets].sort().map(async name=>
    [name,await readFile(join(folder,name))])));
  applyPresentation(files,presentation());
  const version=sourceVersion(files);
  for(const name of ['index.html','sw.js']){
    const source=files.get(name).toString('utf8');
    if(!source.includes('__OPENFLIX_BUILD__'))throw Error('Missing release marker in '+name);
    files.set(name,Buffer.from(source.replace('__OPENFLIX_BUILD__',version)));
  }
  return {files,version};
}

export function applyPresentation(files,options){
  const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const name=options.name||'Openflix';
  const meta='<meta name="openflix-defaults" content="'+escape(JSON.stringify(options))+'">';
  for(const file of ['index.html','offline.html']){
    const html=files.get(file).toString('utf8')
      .replace('name="apple-mobile-web-app-title" content="Openflix"',()=> 'name="apple-mobile-web-app-title" content="'+escape(name)+'"')
      .replace('Openflix</title>',()=>escape(name)+'</title>')
      .replace('</head>',()=>meta+'\n</head>');
    files.set(file,Buffer.from(html));
  }
  const manifest=JSON.parse(files.get('manifest.webmanifest').toString('utf8'));
  manifest.name=manifest.short_name=name;
  files.set('manifest.webmanifest',Buffer.from(JSON.stringify(manifest)));
}
