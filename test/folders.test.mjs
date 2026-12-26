import assert from 'node:assert/strict';
import test from 'node:test';
import { link as hardLink, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { folders, organize, scanFolders, setFolder } from '../lib/folders.mjs';
import { loadLibrary } from '../lib/library.mjs';

// Do not index a real mount if this suite runs inside a configured server.
delete process.env.OPENFLIX_MEDIA_ROOTS;

async function sandbox(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'openflix-folders-')));
  t.after(() => rm(base, {recursive:true, force:true, maxRetries:3}));
  const home = join(base, 'private');
  const media = join(base, 'library');
  const share = join(base, 'share');
  for (const dir of [home, media, share]) await mkdir(dir);
  const snapshot = async () => JSON.parse(await readFile(join(home, 'folder-index.json'), 'utf8'));
  return {base, home, media, share, snapshot};
}

async function fixture(root, file, length=20) {
  const path = join(root, file);
  await mkdir(dirname(path), {recursive:true});
  // Intentionally invalid MP4. The scanner must work using metadata alone.
  await writeFile(path, Buffer.alloc(length, 0x7f));
  return path;
}

test('folder registration excludes overlapping storage and linked directories never escape the library', async t => {
  const {base, home, media, share} = await sandbox(t);
  await fixture(share, 'Outside.mp4');
  await fixture(media, 'Children/Inside.mp4');
  await hardLink(join(share,'Outside.mp4'),join(media,'Linked.mp4'));
  await mkdir(join(home,'cache'));
  const link = join(media, 'Alias');
  await symlink(share, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(setFolder(home, link), /links/);
  for (const folder of [base, home, join(home,'cache')])
    await assert.rejects(setFolder(home, folder), /separate folder/);
  await assert.rejects(setFolder(home, 'relative'), /full path/);
  await setFolder(home, media);
  for (const folder of [media, join(media, 'Children')])
    await assert.rejects(setFolder(home, folder), /separate folder/);
  assert.deepEqual(await folders(home), [media]);
  assert.deepEqual((await scanFolders(home)).titles.map(t => t.title), ['Inside']);
  const names = [join('..', 'share', 'Outside.mp4'), join(share, 'Outside.mp4')];
  assert.deepEqual(organize([{root:media, files:names.map(name=>({name}))}],false).titles, []);
});

test('a missing share reuses only its own snapshot, while removing a folder revokes its entries', async t => {
  const {base, home, media, share, snapshot} = await sandbox(t);
  const first = await fixture(media, 'Local.mp4');
  await fixture(share, 'Network.mp4');
  await setFolder(home, media);
  await setFolder(home, share);
  const before = await scanFolders(home, {persist:true});
  const network = before.titles.find(row=>row.title==='Network');
  await rename(share, join(base,'disconnected'));
  await unlink(first);
  const after = await scanFolders(home, {persist:true});
  assert.equal(after.counts.offline, 1);
  assert.deepEqual(after.titles, [network]);
  await setFolder(home, share, false);
  const final = await scanFolders(home, {persist:true});
  assert.equal(final.counts.offline, 0);
  assert.deepEqual(final.titles, []);
  assert.deepEqual(await snapshot(), [{root:media,files:[]}]);
  await assert.rejects(setFolder(home, share, false), /not in the library/);
});

test('replacing a file keeps its public ID and changes only the private source version', async t => {
  const {home, media, snapshot} = await sandbox(t);
  const name = 'Tide (2020) [imdb-tt1234567].mp4';
  const path = await fixture(media, name);
  await setFolder(home, media);
  const scan = async () => loadLibrary(home, [], (await scanFolders(home, {persist:true})).titles);
  const first = await scan();
  const original = (await snapshot())[0].files[0];
  const id = first.catalog[0].id;
  assert.equal(first.media.get(id).source, path);
  assert.equal(first.media.get(id).version, original.version);
  assert.doesNotMatch(JSON.stringify(first.catalog), /"source"|"version"|"root"|tt1234567|\.mp4/);
  await fixture(media, name, 45);
  const second = await scan();
  assert.deepEqual(second.catalog, first.catalog);
  const changed = (await snapshot())[0].files[0];
  assert.notEqual(changed.version, original.version);
  assert.equal(second.media.get(id).version, changed.version);
  assert.deepEqual((await readdir(home)).sort(), ['folder-index.json','folders.json']);
});

test('episodes sort numerically, specials come first and duplicates are counted once', async t => {
  const {home, media} = await sandbox(t);
  for (const file of ['Season 10/01 - Finale.mp4','Season 02/10 - Sky.mp4','Season 02/02 - Hill.mp4',
    'Specials/01 - Prelude.mp4','Season 02/02 - Hill Again.mp4','Extras/Interview.mp4',
    'Sample.mp4','~partial.mp4','.hidden.mp4','notes.txt']) await fixture(media, 'Voyage (2019)/'+file);
  await fixture(media, 'Truncated.mp4', 3);
  await setFolder(home, media);
  const {titles,counts} = await scanFolders(home);
  assert.equal(counts.series,1);
  assert.equal(counts.episodes,4);
  assert.equal(counts.duplicates,1);
  assert.equal(counts.movies,0);
  const lib = loadLibrary(home, [], titles);
  const [show] = lib.catalog;
  assert.equal(show.title, 'Voyage');
  assert.deepEqual(show.episodes.map(e => [e.season,e.episode]), [[0,1],[2,2],[2,10],[10,1]]);
  assert.equal(lib.media.size,4);
  for (const ep of show.episodes) assert.equal(lib.parents.get(ep.id),show.id);
});

test('exact external IDs can resolve translated titles, with wrong kinds and duplicate IDs excluded', async t => {
  const {home,media} = await sandbox(t);
  await fixture(media,'Bright Sun (1999) [imdb-tt1234567].mp4');
  await fixture(media,'Waves [wikidata-Q42]/Season 01/01.mp4');
  await fixture(media,'First [imdb-tt2222222].mp4');
  await fixture(media,'Second [imdb-tt2222222].mp4');
  await setFolder(home, media);
  const lib = loadLibrary(home, [], (await scanFolders(home)).titles);
  const matches = lib.matchResults([
    {kind:'movie', title:'Sol', id:'tt1234567'},
    {kind:'series', title:'Olas', id:'Q42'},
    {kind:'movie', title:'Waves', id:'Q42'},
    {kind:'movie', title:'First', id:'tt2222222'},
    {kind:'movie', title:'Bright Sun', id:'tt8888888',year:1999},
    {kind:'movie', title:'Bright Sun', id:'not-an-id'}
  ]);
  const idFor = title => lib.catalog.find(t=>t.title===title).id;
  assert.deepEqual(matches.map(r=>r.playableId),[idFor('Bright Sun'),idFor('Waves'),undefined,undefined,undefined,undefined]);
});

test('title fallback requires an unambiguous local copy and result, and respects release year', async t => {
  const {home,media} = await sandbox(t);
  for (const name of ['Moon-Rise (1994).mp4','Moon Rise (2020).mp4','Twilight.mp4','a/Coast.mp4','b/Coast.mp4'])
    await fixture(media,name);
  await setFolder(home,media);
  const lib = loadLibrary(home, [], (await scanFolders(home)).titles);
  const movie = (id,title,year) => ({id,kind:'movie',title,year});
  const matches = lib.matchResults([
    movie('Q1','Moon Rise','1994'), movie('Q2','Moon Rise',2000), movie('Q3','Moon Rise'),
    movie('Q4','Twilight',1990), movie('Q5','Twilight',2018), movie('Q6','Coast')
  ]);
  const first = lib.catalog.find(t=>t.year===1994);
  assert.equal(matches[0].playableId,first.id);
  assert.ok(matches.slice(1).every(r=>!r.playableId));
});
