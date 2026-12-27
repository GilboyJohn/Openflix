import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildIndex,titleIndex} from '../lib/tmdb.mjs';
import {openProviders} from '../lib/providers.mjs';
import {parseMedia} from '../lib/filenames.mjs';
import {loadLibrary} from '../lib/library.mjs';

const date='2026-12-24';
const options={
  minimum:[1,1],
  source:kind=>kind==='movie'?
    [{id:42,original_title:'Night Voyage',popularity:55},{id:45,original_title:'Night Voyage',popularity:9},
     {id:65,original_title:'À la mer',popularity:32},{id:96,original_title:'Ignored',adult:true}]:
    [{id:42,original_name:'Harbor Walk',popularity:27},{id:43,original_name:'After Night',popularity:8}],
  links:async()=>[42,45].map((id,i)=>({item:{value:'http://www.wikidata.org/entity/Q'+id},
    imdb:{value:'tt0000001'},m:{value:String(id)},...(i?{}:{s:{value:'42'}})}))
};
async function fixture(t){
  const home=await mkdtemp(join(tmpdir(),'openflix-titles-'));
  let index,providers;
  t.after(async()=>{
    providers?.close();await index?.close();
    await rm(home,{recursive:true,force:true,maxRetries:3});
  });
  await writeFile(join(home,'providers.json'),JSON.stringify({version:1,updated:date,items:[
    {id:'Q42',kind:'movie',title:'Night Voyage',year:'2001',providers:['disney']},
    {id:'Q3',kind:'series',title:'Another Night',providers:['netflix']}
  ]}));
  await buildIndex(join(home,'tmdb.sqlite'),date,options);
  index=titleIndex(home);providers=openProviders(home);
  index.link(providers.listings(),()=>null);
  const search=(q,opts={})=>{
    const args={q,...opts};
    return index.search(args,providers.search(args),offset=>providers.search({...args,offset}));
  };
  return {index,search,home};
}

test('the two ID namespaces, ambiguous links, non-adult exports and literal numeric tags stay separate',async t=>{
  const {index,search}=await fixture(t);
  assert.equal(index.info.movies,3);
  assert.equal(index.info.shows,2);
  assert.equal(index.get('db-m-42').title,'Night Voyage');
  assert.equal(index.get('db-s-42').title,'Harbor Walk');
  assert.equal(index.identify({kind:'movie',id:'Q42'}),42);
  assert.equal(index.identify({kind:'movie',id:'tt0000001'}),undefined);
  for(const id of ['db-m-96','db-m-42?url=x','db-s-0','db-s--42','db-m-042',['db-m-42']])assert.equal(index.get(id),undefined);
  assert.deepEqual((await search('42')).results.map(row=>row.id),['db-m-42','db-s-42']);
  assert.deepEqual((await search('42',{kind:'series'})).results.map(row=>row.id),['db-s-42']);
  assert.equal(parseMedia('North [tmdb-42].mp4').tmdbId,42);
  assert.equal(parseMedia('South [tmdb-0].mp4').tmdbId,undefined);
  assert.equal(parseMedia('River [tmdb-81]/Season 1/S01E02 - Day.mp4').tmdbId,81);
});

test('linked titles resolve tagged copies even when translated, and namesakes cannot claim a file on another page',async t=>{
  const {index,home,search}=await fixture(t);
  const local=(id,title,extra)=>({id,title,source:join(home,id+'.mp4'),...extra});
  const untagged=loadLibrary(home,[local('first','Night Voyage')]);
  untagged.bindCatalog(index.identify,index.ambiguous);
  const first=(await search('42',{kind:'movie',limit:1})).results;
  assert.equal(untagged.matchResults(first)[0].playableId,undefined);
  const tagged=loadLibrary(home,[local('film','Localized',{wikidata:'Q42'}),
    local('other','Night Voyage',{tmdbId:65})]);
  tagged.bindCatalog(index.identify,index.ambiguous);
  assert.equal(tagged.matchResults(first)[0].playableId,'film');
  assert.equal(tagged.matchResults([index.get('db-m-45')])[0].playableId,undefined);
  const alternate=loadLibrary(home,[local('second','Localized',{tmdbId:42})]);
  alternate.bindCatalog(index.identify,index.ambiguous);
  const result=alternate.matchResults([index.get('db-m-42'),{kind:'movie',title:'Translation',id:'Q42'}]);
  assert.deepEqual(result.map(r=>r.playableId),['second','second']);
  const conflict=loadLibrary(home,[local('copy','Night Voyage',{tmdbId:65,wikidata:'Q42'})]);
  conflict.bindCatalog(index.identify,index.ambiguous);
  assert.equal(conflict.matchResults([{kind:'movie',title:'Night Voyage',id:'Q42'}])[0].playableId,undefined);
});

test('provider-free results paginate without duplicating mapped titles or polluting service filters',async t=>{
  const {index,search}=await fixture(t);
  const result=await search('Night');
  assert.equal(result.total,4);
  assert.equal(result.results.filter(r=>r.id==='db-m-42').length,0);
  assert.equal((await search('Night',{provider:'disney'})).total,1);
  assert.equal((await search('a la mer')).results[0].title,'À la mer');
  assert.equal((await search('harbor')).results[0].providers.length,0);
  assert.equal((await search('harbor',{provider:'netflix'})).total,0);
  assert.equal((await search('')).total,6);
  assert.equal(index.popular('series',1).results[0].title,'Harbor Walk');
  assert.equal((await search('',{popular:true,limit:1})).results[0].id,'Q42');
  assert.equal((await search('',{popular:true,limit:1,offset:1})).results[0].id,'db-m-65');
  for(const term of ['Night','Night Voyage','42','']){
    const whole=await search(term);
    const paged=[];
    for(let offset=0;offset<whole.total;offset++){
      const page=await search(term,{offset,limit:1});
      assert.equal(page.total,whole.total);
      paged.push(page.results[0].id);
    }
    assert.deepEqual(paged,whole.results.map(r=>r.id));
  }
});

test('reject a partial new catalog while preserving the prior complete pair',async t=>{
  const {index,home}=await fixture(t);
  await assert.rejects(buildIndex(join(home,'temp.sqlite'),date,{...options,minimum:[1,3]}),/Incomplete/);
  await assert.rejects(buildIndex(join(home,'duplicate.sqlite'),date,{...options,source:()=>[
    {id:12,original_title:'One'},{id:12,original_title:'Two'}]}),/UNIQUE/);
  assert.equal(index.get('db-m-42').title,'Night Voyage');
  assert.equal(index.get('db-s-42').title,'Harbor Walk');
});
