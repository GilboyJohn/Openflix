// Validate operator choices before opening the database or starting timers.
export function serverSettings(env=process.env){
  function integer(name,standard,max,min=1){
    const raw=env['OPENFLIX_'+name];
    if(raw===undefined)return standard;
    if(!/^\d+$/.test(raw)||Number(raw)<min||Number(raw)>max)
      throw Error('OPENFLIX_'+name+' must be a whole number between '+min+' and '+max+'.');
    return Number(raw);
  }
  const GiB=2**30;
  return {
    scanSeconds:integer('SCAN_SECONDS',60,86400,15),
    cacheOptions:{
      retentionDays:integer('CACHE_DAYS',90,3650),
      maxFileBytes:integer('MAX_FILE_GIB',32,10000)*GiB,
      minFreeBytes:integer('RESERVE_GIB',2,10000,0)*GiB,
      maxConcurrent:integer('TRANSFERS',3,16)
    }
  };
}

// Public presentation only. Never interpolate arbitrary environment values,
// upload paths, CSS or HTML into the installation's public documents.
export function presentation(env=process.env){
  const values={
    accent:['lagoon','amber','orchid','sky'],
    density:['standard','compact','large'],
    backdrop:['peaks','plain'],
    motion:['system','reduce'],
    opening:['show','skip']
  };
  const name=env.OPENFLIX_NAME?.trim()||'';
  if(name.length>24||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name))
    throw Error('Use a short, single-line OPENFLIX_NAME of up to 24 characters.');
  const settings={name};
  for(const [key,choices] of Object.entries(values)){
    const variable='OPENFLIX_'+key.toUpperCase();
    const value=env[variable]??choices[0];
    if(!choices.includes(value))throw Error('Invalid '+variable+'. Choose '+choices.join(', ')+'.');
    settings[key]=value;
  }
  return settings;
}
