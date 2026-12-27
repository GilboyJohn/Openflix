// Only inspect the path supplied by the owner’s scanner, never media bytes.
const bonusFolder = /^(?:extras|samples?|trailers?|featurettes?|bonus features|deleted scenes|behind the scenes)$/i;
const bonusFile = /(?:^|[-._] *)(?:samples?|trailers?|extras?|featurette|behind the scenes|deleted scenes?)(?:[ ._-]*\d+)?$/i;
const seasonFolder = /^(?:s(?:eason)?[ ._-]*(\d{1,3})|specials)$/i;
const episodeMarker = /(?:^|[ ._[(-])(?:s(?:eason)?[ ._-]*(\d{1,3})[ ._-]*e(?:pisode)?[ ._-]*(\d{1,4})|(\d{1,2})x(\d{1,3}))(?=$|[ ._()[\]-])/i;
const shortMarker = /^(?:e(?:p(?:isode)?)?[ ._-]*)?(\d{1,3})(?=$|[ ._-])/i;
const identifier = /[[{(](?:(?:imdb[ :=_-]*)?(tt\d{7,12})|(?:wikidata[ :=_-]*)?(q[1-9]\d{0,11})|tmdb[ :=_-]*([1-9]\d{0,8}))[\]})]/gi;
const release = /(?:^|[ ._[(-])(?:\d{3,4}(?:[pi]|x\d{3,4})|[248]k|uhd|hdr(?:10)?|web[ ._-]?(?:dl|rip)|blu[ ._-]?ray|b[rd]rip|dvdrip|hdtv|remux|[hx][ .]?26[45]|hevc|av1|aac|dts)\b.*/i;

function trim(value) {
  return value.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '');
}

function metadata(value) {
  const result = {};
  value = value.replace(identifier, (_, imdb, wikidata, tmdb) => {
    if (imdb) result.imdb = imdb.toLowerCase();
    if (wikidata) result.wikidata = wikidata.toUpperCase();
    if (tmdb) result.tmdbId = Number(tmdb);
    return ' ';
  });
  const clean = trim(value.replace(release, ''));
  // Only consume a final year when there is a title before it (e.g. 1917).
  const date = /(?: *[([]| )((?:18[89]|19\d|20\d)\d)[)\]]?$/.exec(clean);
  if (date && date.index > 0 && (Number(date[1]) < 2040 || /[([]/.test(date[0]))) {
    result.year = Number(date[1]);
    result.title = trim(clean.slice(0, date.index));
  } else result.title = clean;
  return result;
}

export function parseMedia(relativePath, rootBasename = '') {
  if (typeof relativePath !== 'string' || !relativePath || /^(?:[A-Za-z]:|[/\\])|[\x00-\x1f]/.test(relativePath)) return null;
  const parts = relativePath.normalize('NFC').split(/[/\\]+/);
  const stem = parts.pop().replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  if (!stem || parts.some(p => p === '..' || bonusFolder.test(trim(p)))) return null;
  // Check sidecar suffixes before stripping release tags (e.g. Film.1080p.preview.mp4).
  if (/([.]preview|-trailer)$/i.test(stem) || bonusFile.test(stem.replace(release, '').trim())) return null;

  const folder = parts.pop() || rootBasename;
  const season = seasonFolder.exec(folder);
  const parent = metadata(season ? parts.pop() || (folder === rootBasename ? '' : rootBasename) : folder);
  const marker = episodeMarker.exec(stem);
  const numbered = !marker && season && shortMarker.exec(stem);
  const token = marker || numbered;
  const named = metadata(token ? stem.slice(0, token.index) : stem);
  if (!named.title && !token) return null;
  // A matching parent can supply IDs or a year missing from the file name.
  const same = !named.title || named.title.toLowerCase() === parent.title.toLowerCase();
  const result = same ? { ...parent, ...named, title: named.title || parent.title } : named;
  if (!result.title) return null;
  if (!token) return result;

  result.season = Number(marker ? marker[1] ?? marker[3] : season[1] ?? 0);
  result.episode = Number(marker ? marker[2] ?? marker[4] : numbered[1]);
  const tail = stem.slice(token.index + token[0].length).replace(/^[)\]]/, '');
  const episodeTitle = trim(tail.replace(identifier, '').replace(release, ''));
  if (episodeTitle) result.episodeTitle = episodeTitle;
  return result;
}
