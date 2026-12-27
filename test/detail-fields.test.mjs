import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {loadLibrary} from '../lib/library.mjs';

const movie={id:'coast',title:'The Coast',source:'https://media.example/private.mp4'};
const episode={...movie,id:'tide-1',title:'Dawn',season:1,episode:1};
const series={id:'tide',title:'Tides',episodes:[episode]};
const library=(...rows)=>loadLibrary(tmpdir(),rows);

test('mobile details keep supplied credits, formats and protected episode stills through both projections',()=>{
  const {catalog}=library(
    {...movie,cast:['Sam Lee','  Uma  Cruz ','Sam Lee'],director:'A. Field',collection:'Coast films',
      maturity:'PG-13',height:1080,dolbyVision:true,audioDescription:true,spatialAudio:true},
    {...series,creators:['Alex Noor'],limitedSeries:true,episodes:[
      {...episode,description:'A storm approaches the harbor.',art:'/art/dawn.webp',height:720,spatialAudio:true},
      {...episode,id:'tide-2',episode:2}
    ]});
  const hosted=loadLibrary(tmpdir(),JSON.parse(JSON.stringify(catalog)),[],
    new Map([['coast','a'.repeat(64)],['tide-1','b'.repeat(64)],['tide-2','c'.repeat(64)]]));
  assert.deepEqual(hosted.catalog,catalog);
  const [film,show]=hosted.catalog;
  assert.deepEqual(film.cast,['Sam Lee','Uma Cruz']);
  assert.deepEqual(film.directors,['A. Field']);
  assert.equal(film.collection,'Coast films');
  assert.equal(film.maturity,'PG-13');
  assert.ok(film.dolbyVision&&film.spatialAudio&&film.audioDescription);
  assert.deepEqual(show.creators,['Alex Noor']);
  assert.equal(show.limitedSeries,true);
  const [a,b]=show.episodes;
  assert.equal(a.description,'A storm approaches the harbor.');
  assert.equal(a.art,'/art/dawn.webp');
  assert.ok(hosted.assets.has(a.art));
  assert.equal(a.spatialAudio,true);
  for(const key of ['art','description','dolbyVision','spatialAudio','audioDescription'])assert.ok(!(key in b));
  assert.ok(!JSON.stringify(catalog).includes('private.mp4'));
});

test('private paths, markup, nested source objects and unconfirmed formats stay out of optional details',()=>{
  const {catalog:[show]}=library({...series,cast:[{source:movie.source},'X'.repeat(101),'/srv/private'],
    creators:['<script>','C:\\Home\\private',movie.source],maturity:'unknown',limitedSeries:'false',
    collection:{source:movie.source},episodes:[{...episode,description:movie.source,dolbyVision:'true',spatialAudio:1}]});
  assert.deepEqual(show,library(series).catalog[0]);
  for(const art of ['https://media.example/image.jpg','/art/../private.jpg','/art/content.svg']){
    assert.throws(()=>library({...series,episodes:[{...episode,art}]}),/Artwork/);
  }
});
