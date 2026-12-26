import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,writeFile,readFile,rename,rm,symlink} from 'node:fs/promises';
import {join,parse} from 'node:path';
import {tmpdir} from 'node:os';
import {scanFolders,setFolder} from '../lib/folders.mjs';
import {createSources} from '../lib/sources.mjs';

async function setup(t){
  delete process.env.OPENFLIX_MEDIA_ROOTS;
  const base=await realpath(await mkdtemp(join(tmpdir(),'openflix-sources-')));
  const home=join(base,'private');
  const roots=['Portable','Archive','Kids'].map(dir=>join(base,dir));
  t.after(async()=>{
    delete process.env.OPENFLIX_MEDIA_ROOTS;
    await rm(base,{recursive:true,force:true,maxRetries:4});
  });
  for(const dir of [home,...roots])await mkdir(dir);
  for(const [i,root] of roots.entries())await writeFile(join(root,'Feature '+i+'.mp4'),Buffer.alloc(36,i));
  const refresh=()=>scanFolders(home,{persist:true});
  return {home,base,roots,refresh,manager:createSources(home,refresh)};
}

test('host registration and owner selection share one index, with no path in API results',async t=>{
  const {home,base,roots,refresh,manager}=await setup(t);
  await setFolder(home,roots[0]);
  process.env.OPENFLIX_MEDIA_ROOTS=JSON.stringify(roots.slice(1));
  assert.equal((await refresh()).titles.length,1);
  const {sources}=await manager.list();
  assert.deepEqual(sources.map(s=>s.state),['enabled','available','available']);
  assert.equal(JSON.stringify(sources).includes('openflix-sources-'),false);
  const [first,second,third]=sources;
  const add=(id,name)=>manager.update({action:'add',id,name,viewer:'profile'});
  await Promise.all([add(second.id,'Family'),add(third.id,'Kids')]);
  assert.equal((await refresh()).titles.length,3);
  await manager.update({action:'rename',id:first.id,name:'  Pocket cinema  '});
  assert.deepEqual((await manager.list()).sources.map(row=>row.name),['Pocket cinema','Family','Kids']);
  await manager.update({action:'disable',id:first.id});
  assert.equal((await refresh()).titles.length,2);
  await rename(roots[1],join(base,'unmounted'));
  const result=await manager.update({action:'scan'});
  assert.deepEqual(result.sources.map(s=>s.state),['disabled','offline','enabled']);
  assert.equal(result.sources[1].files,1);
  assert.equal((await refresh()).titles.length,2,'offline share keeps its own metadata');
  await manager.update({action:'remove',id:second.id});
  assert.equal((await refresh()).titles.length,1);
  await rename(join(base,'unmounted'),roots[1]);
  await manager.update({action:'enable',id:first.id});
  const restarted=createSources(home,refresh);
  assert.deepEqual((await restarted.list()).sources.map(s=>s.state),['enabled','available','enabled']);
  assert.equal((await restarted.list()).sources[0].name,'Pocket cinema');
  assert.equal((await readFile(join(roots[1],'Feature 1.mp4'))).length,36);
  await setFolder(home,roots[0],false);
  await assert.rejects(manager.update({action:'enable',id:first.id}),{status:404});
});

test('browser actions cannot authorize paths, use stale handles or add unapproved sources',async t=>{
  const {roots,home,manager,refresh}=await setup(t);
  process.env.OPENFLIX_MEDIA_ROOTS=JSON.stringify([roots[0]]);
  const [{id}]=(await manager.list()).sources;
  for(const invalid of [
    {action:'add',id,path:roots[2]}, {action:'enable',id,root:roots[1]}, {action:'scan',id},
    {action:'add',id,name:'../other'}, {action:'add',id,name:'a'.repeat(61)}, {action:'delete',id},
    {action:'add',id,name:'  '}, {action:'add',id,name:4}, {action:'add',id,name:'TV\u202e'},null
  ])await assert.rejects(manager.update(invalid),{status:400});
  await assert.rejects(manager.update({action:'add',id:roots[2]}),{status:404});
  await assert.rejects(createSources(home,refresh).update({action:'add',id}),{status:404});
  assert.equal((await refresh()).titles.length,0);
  await manager.update({action:'add',id});
  await assert.rejects(manager.update({action:'add',id}),{status:409});
  assert.equal((await refresh()).titles.length,1);
  delete process.env.OPENFLIX_MEDIA_ROOTS;
  assert.equal((await refresh()).titles.length,0);
  await assert.rejects(manager.update({action:'enable',id}),{status:404});
});

test('invalid or overlapping approvals fail closed, links cannot expose an outside directory',async t=>{
  const {home,roots,refresh,base}=await setup(t);
  for(const list of [42,['relative'],[parse(base).root],[home],[base],[roots[0],roots[0]],[roots[0],join(roots[0],'sub')]]){
    process.env.OPENFLIX_MEDIA_ROOTS=JSON.stringify(list);
    await assert.rejects(refresh());
  }
  const alias=join(base,'alias');
  await symlink(roots[2],alias,process.platform==='win32'?'junction':'dir');
  process.env.OPENFLIX_MEDIA_ROOTS=JSON.stringify([alias,roots[1]]);
  const manager=createSources(home,refresh);
  for(const item of (await manager.list()).sources)await manager.update({action:'add',id:item.id});
  const {counts,titles}=await refresh();
  assert.equal(counts.offline,1);
  assert.equal(titles.length,1);
  assert.equal(titles[0].root,roots[1]);
  await assert.rejects(setFolder(home,roots[1]),/separate folder/);
});

test('failed catalog updates restore the previous selection',async t=>{
  const {roots,home,manager}=await setup(t);
  await setFolder(home,roots[0]);
  const failed=createSources(home,async()=>{throw Error('Scan unavailable');});
  const [{id}]=(await failed.list()).sources;
  await assert.rejects(failed.update({action:'remove',id}),/Scan unavailable/);
  assert.equal((await manager.list()).sources[0].state,'enabled');
});

test('matching folder names from two drives remain distinguishable without disclosing their parents',async t=>{
  const {roots,manager}=await setup(t);
  const paths=roots.slice(0,2).map(root=>join(root,'Movies'));
  for(const path of paths)await mkdir(path);
  process.env.OPENFLIX_MEDIA_ROOTS=JSON.stringify(paths);
  const result=await manager.list();
  assert.deepEqual(result.sources.map(s=>s.name),['Movies','Movies (2)']);
  assert.doesNotMatch(JSON.stringify(result),/Portable|Archive/);
  const id=result.sources[1].id;
  await assert.rejects(manager.update({action:'add',id,name:'movies'}),{status:409});
  const added=await manager.update({action:'add',id,name:'Cinema'});
  assert.equal(added.sources[1].name,'Cinema');
});
