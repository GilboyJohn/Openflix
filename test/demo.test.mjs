import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dirname,join} from 'node:path';
import {readFile,stat} from 'node:fs/promises';
import {startDemo} from '../tools/demo.mjs';

const ids=['spring','wing-it','coffee-run','singularity','glass-half','llama-drama','gran-dillama'];
const art=id=>id+(ids.indexOf(id)<5?'.webp':'.png');
const asset=name=>new URL('../tools/demo-stills/'+name,import.meta.url);

test('the open movie demo ships local artwork and individual license notices',async()=>{
  const credits=await readFile(asset('README.md'),'utf8');
  for(const id of ids){
    const name=art(id);
    assert.ok(credits.includes(']('+name+')'),name);
    const data=await readFile(asset(name));
    if(name.endsWith('.png'))assert.equal(data.readUInt32BE(0),0x89504e47);
    else assert.equal(data.subarray(8,12).toString(),'WEBP');
  }
});

const tool=process.env.OPENFLIX_FFMPEG;
test('the isolated demo renders seven playable, silent stills and cleans up',{
  skip:!tool&&'Set OPENFLIX_FFMPEG to test local video encoding',timeout:180000
},async()=>{
  const run=promisify(execFile);
  const roots=process.env.OPENFLIX_MEDIA_ROOTS;
  const demo=await startDemo();
  const {library}=demo;
  const home=dirname(library[0].source);
  try{
    assert.match(demo.url,/^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(library.length,6);
    const series=library.at(-1);
    assert.equal(series.title,'Caminandes');
    assert.deepEqual(series.episodes.map(t=>t.title),['Llama Drama','Gran Dillama']);
    const samples=library.flatMap(t=>t.episodes??[t]);
    assert.deepEqual(samples.map(t=>t.id),ids);
    for(const row of samples){
      const name=art(row.id);
      assert.match(row.description,/12-second silent still/);
      assert.match(row.credit,/https:\/\/creativecommons\.org\/licenses\/by\/[34]\.0\//);
      assert.equal(row.art,'/art/'+name);
      assert.ok((await readFile(join(home,row.art))).equals(await readFile(asset(name))));
      const preview=join(home,'previews',row.id+'.mp4');
      assert.ok((await readFile(preview)).equals(await readFile(row.source)));
      const {stderr}=await run(tool,['-nostdin','-hide_banner','-xerror','-protocol_whitelist','file',
        '-i',row.source,'-map','0:v:0','-f','null','-'],{windowsHide:true,timeout:15000});
      assert.match(stderr,/Duration: 00:00:12\.00/);
      assert.match(stderr,/Video: h264.*1280x720/);
      assert.doesNotMatch(stderr,/Audio:/);
      assert.ok(stderr.includes(row.title+' (silent still sample)'));
      assert.ok(stderr.includes(row.credit));
    }
  }finally{
    await demo.close();
  }
  assert.equal(process.env.OPENFLIX_MEDIA_ROOTS,roots);
  await assert.rejects(stat(home),{code:'ENOENT'});
});
