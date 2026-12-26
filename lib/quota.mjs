import { fail, limits } from './store.mjs';

const titleLimits=Object.freeze({movies:limits.movies,shows:limits.shows});
const missing = { state:'missing', bytes:0, total:0 };

// The physical cache may be shared. Each profile claims individual files,
// but every episode of the same series belongs to a single title slot.
export function createQuota(store, cache, library) {
  let previous, titles;
  function catalog() {
    const current = library();
    if (current !== previous) {
      titles = new Map(current.catalog.map(t => [t.id,t]));
      previous = current;
    }
    return current;
  }

  function inventory(profile,offline) {
    const lib = catalog(), active = new Map(), episodes = new Set();
    const legacy = new Set();
    const priority = new Map(offline?.map((id,i)=>[id,i]));
    let movies = 0, shows = 0;
    const rows=store.all(`SELECT key,item,title,origin FROM profile_cache_claims
      WHERE profile=? ORDER BY rowid DESC`,profile);
    // Always count real reservations first. Prefer older offline copies that
    // this profile still holds, then the most recent unambiguous server titles.
    const order=row=>row.origin==='claimed'?-1:priority.get(row.title)??20;
    if(rows.some(row=>row.origin!=='claimed'))rows.sort((a,b)=>order(a)-order(b));
    for (const {key,item,title,origin} of rows) {
      const info = cache.snapshot(key), t = titles.get(title);
      if (!t || title !== lib.parents.get(item) || key !== cache.keyOf(lib.media.get(item)) ||
          !['ready','loading'].includes(info.state)) {
        store.run('DELETE FROM profile_cache_claims WHERE profile=? AND key=?',profile,key);
        continue;
      }
      if(origin!=='claimed'){
        if(origin==='shared'&&!priority.has(title))continue;
        if(!active.has(title)&&(t.kind==='movie'?movies>=limits.movies:shows>=limits.shows)){
          // Keep a pre-upgrade encrypted copy until expiry, without granting
          // streaming access or silently refilling a slot after a release.
          if(priority.has(title))legacy.add(title);
          if(origin==='sole')store.run("UPDATE profile_cache_claims SET origin='shared' WHERE profile=? AND key=?",profile,key);
          continue;
        }
        store.run("UPDATE profile_cache_claims SET origin='claimed' WHERE profile=? AND key=?",profile,key);
      }
      if (!active.has(title)) {
        active.set(title,{id:title,title:t.title,kind:t.kind,episodes:0,expiresAt:null,loading:false});
        if (t.kind === 'movie') movies++;
        else shows++;
      }
      const summary = active.get(title);
      const episode=lib.media.get(item).original||item;
      if (t.kind === 'series'&&!episodes.has(episode)) {
        episodes.add(episode);
        summary.episodes++;
      }
      if (info.state === 'loading') summary.loading = true;
      else summary.expiresAt = Math.max(summary.expiresAt ?? 0,info.expiresAt);
    }
    return {limits:titleLimits,movies,shows,items:[...active.values()],...(offline?{legacy:[...legacy]}:{})};
  }

  // Called synchronously under the single server's cache lock before either
  // a transfer or a shared cache hit is admitted. No asynchronous gap between
  // counting slots and inserting the reservation for the next request.
  function reserve(profile,item,key,fresh) {
    const lib = catalog(), parent = lib.parents.get(item.id), title = titles.get(parent);
    if (!title || key !== cache.keyOf(lib.media.get(item.id))) fail(404,'The video has changed. Refresh your library.');
    store.run('BEGIN IMMEDIATE');
    try {
      // A new transfer must not revive grants from a failed or expired copy.
      if (fresh) {
        store.run('DELETE FROM profile_cache_claims WHERE key=?',key);
        store.run('DELETE FROM cache_claims WHERE key=?',key);
      }
      const current = inventory(profile);
      const group = title.kind === 'movie' ? 'movies' : 'shows';
      if (current[group] >= titleLimits[group] && !current.items.some(t => t.id === parent))
        fail(409,'This profile has reached the '+(group==='movies'?'movie':'series')+' limit of '+titleLimits[group]+'. Remove a title in Settings → Server storage and try again.');
      store.run(`INSERT INTO profile_cache_claims(profile,key,item,title) VALUES(?,?,?,?)
        ON CONFLICT(profile,key) DO UPDATE SET origin='claimed'`,profile,key,item.id,parent);
      store.run('COMMIT');
    } catch (error) {
      store.run('ROLLBACK');
      throw error;
    }
  }

  function forProfile(profile) {
    function owns(item) {
      const key = cache.keyOf(item), lib = catalog();
      return !!key && key === cache.keyOf(lib.media.get(item.id)) &&
        !!store.get("SELECT 1 FROM profile_cache_claims WHERE profile=? AND key=? AND item=? AND title=? AND origin='claimed'",
          profile,key,item.id,lib.parents.get(item.id));
    }
    return {
      start: item => cache.start(item,(key,fresh) => reserve(profile,item,key,fresh)),
      status: async item => owns(item) ? cache.status(item) : {...missing},
      serve: async (item,req,res) => {
        if (!owns(item)) return res.writeHead(404,{'Cache-Control':'private, no-store'}).end();
        // Recheck after waiting for the file lock. Release, expiry or a
        // replacement transfer may have invalidated the original claim.
        return cache.serve(item,req,res,()=>owns(item));
      }
    };
  }

  async function release(profile,id) {
    const selected = inventory(profile).items.find(t => t.id === id);
    if (!selected) fail(404,'This title is not cached for your profile.');
    if (selected.loading) fail(409,'Wait for this download to finish before removing it.');
    store.run('DELETE FROM cache_claims WHERE household=(SELECT household FROM profiles WHERE id=?) AND title=?',profile,id);
    const removed = store.all('DELETE FROM profile_cache_claims WHERE profile=? AND title=? RETURNING key',profile,id);
    // Recheck under the cache lock. A simultaneous Play on a different
    // profile may have claimed this copy between deletion and cleanup.
    await Promise.all(removed.map(({key}) => cache.discard(key,
      () => !store.get('SELECT 1 FROM profile_cache_claims WHERE key=? LIMIT 1',key))));
    return inventory(profile);
  }

  return {forProfile,list:inventory,release};
}
