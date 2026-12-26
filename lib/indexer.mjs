import { createReadStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { defaultHome } from './store.mjs';

const fileName = 'titles.sqlite';
const header = 'tconst titleType primaryTitle originalTitle isAdult startYear endYear runtimeMinutes genres'.split(' ').join('\t');
const formats = new Map([
  ['movie', 'Film'], ['short', 'Short film'], ['tvMovie', 'TV movie'], ['tvShort', 'TV short'],
  ['tvSeries', 'TV series'], ['tvMiniSeries', 'Miniseries']
]);

// Decode complete UTF-8 lines without loading the compressed or expanded dataset into memory.
async function* lines(chunks) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '';
  for await (const chunk of chunks) {
    const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = parts.pop();
    if (pending.length > 65536) throw new Error('Oversized metadata row.');
    for (const line of parts) yield line.replace(/\r$/, '');
  }
  pending += decoder.decode();
  if (pending) yield pending.replace(/\r$/, '');
}

function parse(line) {
  const cells = line.split('\t');
  if (cells.length !== 9) return;
  const [id, type, title, original, adult, year, , minutes, genres] = cells;
  if (adult !== '0' || !formats.has(type) || !/^tt[0-9]{1,16}$/.test(id)) return;
  if (!title.trim() || title === '\\N' || title.length > 2000 || original.length > 2000) return;
  if (cells.some(value => /[\u0000-\u001f]/.test(value))) return;
  const kind = type === 'tvSeries' || type === 'tvMiniSeries' ? 'series' : 'movie';
  const label = formats.get(type);
  const description = /^[1-9]\d{0,4}$/.test(minutes) ? label + ' · ' + minutes + ' min' : label;
  return [id, title.trim(), original === title || original === '\\N' ? '' : original,
    /^\d{4}$/.test(year) ? year : '', genres === '\\N' ? '' : genres.replaceAll(',', ', '), kind, description];
}

export async function buildIndex(source, home = defaultHome) {
  if (!(await stat(source)).isFile()) throw new Error('A local title.basics.tsv.gz file is required.');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const scratch = await mkdtemp(join(home, 'index-'));
  const temporary = join(scratch, fileName);
  let db, count = 0;
  try {
    db = new DatabaseSync(temporary);
    db.exec("CREATE VIRTUAL TABLE titles USING fts5(id UNINDEXED, title, original, year UNINDEXED, " +
      "genre UNINDEXED, kind UNINDEXED, description UNINDEXED, tokenize='unicode61 remove_diacritics 2', prefix='2 3')");
    const insert = db.prepare('INSERT INTO titles VALUES (?, ?, ?, ?, ?, ?, ?)');
    db.exec('BEGIN');
    await pipeline(createReadStream(source), createGunzip(), lines, async rows => {
      let first = true;
      for await (const line of rows) {
        if (first) {
          if (line !== header) throw new Error('Unexpected title.basics header.');
          first = false;
          continue;
        }
        const values = parse(line);
        if (!values) continue;
        insert.run(...values);
        if (++count % 25000 === 0) db.exec('COMMIT; BEGIN');
      }
    });
    if (!count) throw new Error('No eligible movies or series found.');
    db.exec('COMMIT');
    db.close();
    db = null;
    // A corrupt archive cannot replace an existing working catalog.
    await rename(temporary, join(home, fileName));
    return count;
  } finally {
    db?.close();
    await rm(temporary, { force: true });
    await rmdir(scratch);
  }
}

export function openIndex(home = defaultHome) {
  const path = join(home, fileName);
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    // Bound candidates before ranking so common words never require sorting the entire dataset.
    const find = db.prepare('SELECT id, title, year, genre, kind, description FROM titles WHERE titles MATCH ? LIMIT 120');
    function search(q) {
      if (typeof q !== 'string' || q.length > 160) return [];
      const words = q.normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu);
      if (!words || words.length > 20) return [];
      // Query parameters protect SQL. Quoted tokens separately neutralize the FTS5 query grammar.
      const prefix = words.at(-1).length >= 2 ? '*' : '';
      const phrase = '^ "' + words.join(' ') + '"' + prefix;
      const terms = words.map(word => '"' + word + '"').join(' AND ') + prefix;
      const found = new Map();
      const normalized = q.trim().toLowerCase();
      for (const query of [phrase, terms]) {
        const rows = find.all(query);
        rows.sort((a, b) => Number(b.title.toLowerCase() === normalized) - Number(a.title.toLowerCase() === normalized)
          || a.title.length - b.title.length || b.year.localeCompare(a.year));
        for (const result of rows) {
          found.set(result.id, { ...result });
          if (found.size === 30) break;
        }
        if (found.size === 30) break;
      }
      return [...found.values()];
    }
    return { search, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3) {
    console.error('Usage: node lib/indexer.mjs <path-to-title.basics.tsv.gz>');
    process.exitCode = 1;
  } else {
    try {
      const count = await buildIndex(process.argv[2]);
      console.log('Indexed ' + count + ' movies and series. Restart Openflix to use the new index.');
    } catch (error) {
      console.error('Indexing failed. ' + (error.code || error.message));
      process.exitCode = 1;
    }
  }
}
