const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

const cache = new Map();
const inFlight = new Map();
const cooldowns = new Map();
const USER_AGENT = process.env.WEATHER_USER_AGENT || 'CYXHUNTER WEATHER ALERT PH/1.1.1 (public weather dashboard; contact: configure-WEATHER_USER_AGENT)';
const TTL = { weather: 15*60*1000, geocode: 24*60*60*1000, seasonal: 6*60*60*1000, enso: 12*60*60*1000 };
const STALE = { weather: 6*60*60*1000, geocode: 7*24*60*60*1000, seasonal: 3*24*60*60*1000, enso: 7*24*60*60*1000 };

function withMeta(data, meta) { return { ...data, _meta: meta }; }
function retryDelay(response) {
  const h = response.headers.get('retry-after');
  if (!h) return 60000;
  const seconds = Number(h);
  if (Number.isFinite(seconds)) return Math.max(1000, seconds*1000);
  const date = Date.parse(h);
  return Number.isFinite(date) ? Math.max(1000, date-Date.now()) : 60000;
}
async function cachedFetch(key, url, kind='weather') {
  const now = Date.now(), ttl = TTL[kind], staleMax = STALE[kind];
  const hit = cache.get(key);
  if (hit && now-hit.time < ttl) {
    return withMeta(hit.data, { stale:false, cached:true, fetchedAt:new Date(hit.time).toISOString() });
  }
  const waitUntil = cooldowns.get(key) || 0;
  if (waitUntil > now) {
    if (hit && now-hit.time < staleMax) {
      return withMeta(hit.data, { stale:true, cached:true, reason:'upstream_cooldown', fetchedAt:new Date(hit.time).toISOString() });
    }
    throw new Error(`Upstream rate-limit cooldown. Retry in ${Math.ceil((waitUntil-now)/1000)} seconds.`);
  }
  if (inFlight.has(key)) return inFlight.get(key);
  const task = (async () => {
    try {
      const response = await fetch(url, {
        headers:{'User-Agent':USER_AGENT,'Accept':'application/json'},
        signal:AbortSignal.timeout(15000)
      });
      if (response.status === 429) {
        cooldowns.set(key, Date.now()+retryDelay(response));
        if (hit && Date.now()-hit.time < staleMax) {
          return withMeta(hit.data,{stale:true,cached:true,reason:'upstream_rate_limited',fetchedAt:new Date(hit.time).toISOString()});
        }
        throw new Error('Upstream source rate limit reached (HTTP 429); no cached result is available yet.');
      }
      if (!response.ok) throw new Error(`Upstream source returned ${response.status}`);
      const data = await response.json();
      cache.set(key,{time:Date.now(),data});
      cooldowns.delete(key);
      return withMeta(data,{stale:false,cached:false,fetchedAt:new Date().toISOString()});
    } catch (error) {
      if (hit && Date.now()-hit.time < staleMax) {
        return withMeta(hit.data,{stale:true,cached:true,reason:error.message,fetchedAt:new Date(hit.time).toISOString()});
      }
      throw error;
    } finally { inFlight.delete(key); }
  })();
  inFlight.set(key,task);
  return task;
}
// MET Norway Locationforecast is an independent fallback to Open-Meteo.
// Its API requires a descriptive User-Agent; set WEATHER_USER_AGENT to include a real contact.
function metSymbolToWmo(symbol='') {
  const s=symbol.toLowerCase();
  if(s.includes('thunder')) return 95;
  if(s.includes('snow') || s.includes('sleet')) return 71;
  if(s.includes('fog')) return 45;
  if(s.includes('rain') || s.includes('shower')) return 61;
  if(s.includes('drizzle')) return 51;
  if(s.includes('clearsky') || s.includes('clear')) return 0;
  if(s.includes('partlycloudy')) return 2;
  if(s.includes('cloudy')) return 3;
  return 2;
}
function metLocalDate(iso) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));
}
function normalizeMetNorway(payload) {
  const series=payload?.properties?.timeseries||[];
  if(!series.length) throw new Error('MET Norway returned no forecast time series.');
  const hourly={time:[],temperature_2m:[],apparent_temperature:[],precipitation_probability:[],precipitation:[],rain:[],showers:[],relative_humidity_2m:[],weather_code:[],wind_speed_10m:[]};
  const dayMap=new Map();
  for(const item of series) {
    const instant=item.data?.instant?.details||{};
    const next=item.data?.next_1_hours||item.data?.next_6_hours||item.data?.next_12_hours||{};
    const details=next.details||{};
    const date=metLocalDate(item.time);
    const temp=Number(instant.air_temperature);
    const precip=Number(details.precipitation_amount)||0;
    const symbol=next.summary?.symbol_code||item.data?.next_6_hours?.summary?.symbol_code||'';
    const code=metSymbolToWmo(symbol);
    hourly.time.push(item.time.slice(0,16));
    hourly.temperature_2m.push(Number.isFinite(temp)?temp:null);
    hourly.apparent_temperature.push(Number.isFinite(Number(instant.air_temperature))?Number(instant.air_temperature):null);
    hourly.precipitation_probability.push(null);
    hourly.precipitation.push(precip);hourly.rain.push(precip);hourly.showers.push(0);
    hourly.relative_humidity_2m.push(Number.isFinite(Number(instant.relative_humidity))?Number(instant.relative_humidity):null);
    hourly.weather_code.push(code);
    hourly.wind_speed_10m.push(Number.isFinite(Number(instant.wind_speed))?Number(instant.wind_speed)*3.6:null);
    if(!dayMap.has(date)) dayMap.set(date,{temps:[],rain:0,codes:[],wind:[],humidity:[]});
    const d=dayMap.get(date);if(Number.isFinite(temp))d.temps.push(temp);d.rain+=precip;d.codes.push(code);
    if(Number.isFinite(Number(instant.wind_speed)))d.wind.push(Number(instant.wind_speed)*3.6);
    if(Number.isFinite(Number(instant.relative_humidity)))d.humidity.push(Number(instant.relative_humidity));
  }
  const days=[...dayMap.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  const daily={time:days.map(x=>x[0]),weather_code:[],temperature_2m_max:[],temperature_2m_min:[],apparent_temperature_max:[],apparent_temperature_min:[],sunrise:[],sunset:[],precipitation_sum:[],rain_sum:[],showers_sum:[],precipitation_probability_max:[],wind_speed_10m_max:[],et0_fao_evapotranspiration:[]};
  for(const [,d] of days){daily.weather_code.push(d.codes[0]??2);daily.temperature_2m_max.push(d.temps.length?Math.max(...d.temps):null);daily.temperature_2m_min.push(d.temps.length?Math.min(...d.temps):null);daily.apparent_temperature_max.push(d.temps.length?Math.max(...d.temps):null);daily.apparent_temperature_min.push(d.temps.length?Math.min(...d.temps):null);daily.sunrise.push(null);daily.sunset.push(null);daily.precipitation_sum.push(Number(d.rain.toFixed(2)));daily.rain_sum.push(Number(d.rain.toFixed(2)));daily.showers_sum.push(0);daily.precipitation_probability_max.push(null);daily.wind_speed_10m_max.push(d.wind.length?Math.max(...d.wind):null);daily.et0_fao_evapotranspiration.push(null);}
  const now=Date.now();let ci=0,best=Infinity;
  hourly.time.forEach((t,i)=>{const delta=Math.abs(new Date(t).getTime()-now);if(delta<best){best=delta;ci=i;}});
  const current={time:hourly.time[ci],temperature_2m:hourly.temperature_2m[ci],relative_humidity_2m:hourly.relative_humidity_2m[ci],apparent_temperature:hourly.apparent_temperature[ci],is_day:null,precipitation:hourly.precipitation[ci],rain:hourly.rain[ci],showers:0,weather_code:hourly.weather_code[ci],wind_speed_10m:hourly.wind_speed_10m[ci],wind_direction_10m:null};
  return {latitude:payload.geometry?.coordinates?.[1],longitude:payload.geometry?.coordinates?.[0],timezone:'Asia/Manila',current,hourly,daily};
}
async function fetchMetNorway(lat,lon) {
  const key=`met-weather:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const hit=cache.get(key),now=Date.now();
  if(hit&&now-hit.time<TTL.weather)return withMeta(hit.data,{stale:false,cached:true,provider:'MET Norway',fetchedAt:new Date(hit.time).toISOString()});
  if(inFlight.has(key))return inFlight.get(key);
  const task=(async()=>{
    try {
      const url=`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
      const response=await fetch(url,{headers:{'User-Agent':USER_AGENT,'Accept':'application/json'},signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new Error(`MET Norway returned ${response.status}`);
      const normalized=normalizeMetNorway(await response.json());
      cache.set(key,{time:Date.now(),data:normalized});
      return withMeta(normalized,{stale:false,cached:false,provider:'MET Norway',fetchedAt:new Date().toISOString()});
    } catch(error) {
      if(hit&&Date.now()-hit.time<STALE.weather)return withMeta(hit.data,{stale:true,cached:true,provider:'MET Norway',reason:error.message,fetchedAt:new Date(hit.time).toISOString()});
      throw error;
    } finally {inFlight.delete(key);}
  })();inFlight.set(key,task);return task;
}
function validCoords(lat,lon) {
  return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180;
}
app.get('/api/health',(_req,res)=>res.json({
  ok:true,app:'CYXHUNTER WEATHER ALERT PH',version:'1.1.1',
  time:new Date().toISOString(),cacheEntries:cache.size,activeRequests:inFlight.size,weatherProviders:['Open-Meteo','MET Norway'],consensusModels:['ECMWF IFS','NOAA GFS','DWD ICON','JMA GSM']
}));

app.get('/api/geocode',async(req,res)=>{
  try {
    const q=String(req.query.q||'').trim();
    if(q.length<2||q.length>100)return res.status(400).json({error:'Enter a place name with 2–100 characters.'});
    const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search=new URLSearchParams({name:q,count:'8',language:'en',format:'json'});
    res.json(await cachedFetch(`geo:${q.toLowerCase()}`,url,'geocode'));
  } catch(e) { res.status(502).json({error:'Location search is temporarily unavailable.',detail:e.message}); }
});

app.get('/api/weather',async(req,res)=>{
  const lat=Number(req.query.lat),lon=Number(req.query.lon);
  if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
  const key=`weather:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  try {
    const params=new URLSearchParams({
      latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',forecast_days:'16',
      current:'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,wind_speed_10m,wind_direction_10m',
      hourly:'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,showers,relative_humidity_2m,weather_code,wind_speed_10m',
      daily:'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,precipitation_sum,rain_sum,showers_sum,precipitation_probability_max,wind_speed_10m_max,et0_fao_evapotranspiration'
    });
    const primaryUrl=`https://api.open-meteo.com/v1/forecast?${params}`;
    try {
      const data=await cachedFetch(key,primaryUrl,'weather');
      data._meta={...(data._meta||{}),provider:'Open-Meteo'};
      res.set('X-Weather-Provider','Open-Meteo');
      return res.json(data);
    } catch(primaryError) {
      console.warn(`[weather] Open-Meteo failed for ${lat},${lon}: ${primaryError.message}; trying MET Norway fallback.`);
      try {
        const backup=await fetchMetNorway(lat,lon);
        backup._meta={...(backup._meta||{}),fallback:true,primaryProvider:'Open-Meteo',primaryError:primaryError.message};
        res.set('X-Weather-Provider','MET Norway');
        return res.json(backup);
      } catch(backupError) {
        console.error(`[weather] Both providers failed. Open-Meteo: ${primaryError.message}; MET Norway: ${backupError.message}`);
        return res.status(503).json({error:'Weather data is temporarily unavailable from both weather providers.',detail:`Open-Meteo: ${primaryError.message}; MET Norway: ${backupError.message}`,retryable:true,providers:['Open-Meteo','MET Norway']});
      }
    }
  } catch(e) {
    console.error('[weather] Unexpected route error:',e);
    res.status(502).json({error:'Weather forecast is temporarily unavailable.',detail:e.message,retryable:true});
  }
});

app.get('/api/seasonal',async(req,res)=>{
  try {
    const lat=Number(req.query.lat),lon=Number(req.query.lon);
    if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
    const params=new URLSearchParams({
      latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',
      daily:'temperature_2m_mean,precipitation_sum',models:'ecmwf_seas5',forecast_days:'215'
    });
    res.json(await cachedFetch(`seasonal:${lat.toFixed(2)}:${lon.toFixed(2)}`,`https://seasonal-api.open-meteo.com/v1/seasonal?${params}`,'seasonal'));
  } catch(e) {
    res.status(502).json({error:'Seasonal model data is unavailable for this location or date.',detail:e.message,
      note:'Seasonal forecast availability varies. Use official PAGASA climate outlooks for authoritative guidance.'});
  }
});

// NOAA ONI is plain text. Cache its parsed result and share simultaneous requests.
let ensoCache=null, ensoInFlight=null;
async function getEnso() {
  if(ensoCache && Date.now()-ensoCache.time<TTL.enso)return ensoCache.data;
  if(ensoInFlight)return ensoInFlight;
  ensoInFlight=(async()=>{
    try {
      const response=await fetch('https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt',{
        headers:{'User-Agent':USER_AGENT},signal:AbortSignal.timeout(15000)
      });
      if(!response.ok)throw new Error(`NOAA CPC returned ${response.status}`);
      const text=await response.text();
      const rows=text.split(/\r?\n/).map(line=>line.trim().split(/\s+/))
        .filter(parts=>parts.length>=9&&/^\d{4}$/.test(parts[0]));
      const names=['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ'];
      const all=rows.flatMap(parts=>names.map((period,i)=>({year:Number(parts[0]),period,value:Number(parts[i+1])})).filter(x=>Number.isFinite(x.value)));
      const recent=all.slice(-5),latest=all.at(-1)||null;
      let signal='Neutral ENSO signal';
      if(recent.length&&recent.every(x=>x.value>=0.5))signal='Sustained warm (El Niño) signal';
      else if(recent.length&&recent.every(x=>x.value<=-0.5))signal='Sustained cold (La Niña) signal';
      else if(latest?.value>=0.5)signal='Warm ENSO conditions';
      else if(latest?.value<=-0.5)signal='Cool ENSO conditions';
      const data={source:'NOAA Climate Prediction Center Oceanic Niño Index (ONI)',latest,recent,signal,
        fetchedAt:new Date().toISOString(),
        caveat:'This ONI screening is an informational indicator, not an official PAGASA ENSO advisory. Official episode declarations consider sustained overlapping-season thresholds and other atmospheric evidence.'};
      ensoCache={time:Date.now(),data};return data;
    } catch(e) {
      if(ensoCache)return {...ensoCache.data,stale:true};
      throw e;
    } finally {ensoInFlight=null;}
  })();
  return ensoInFlight;
}
app.get('/api/enso',async(_req,res)=>{
  try {res.json(await getEnso());}
  catch(e){res.status(502).json({error:'NOAA ENSO index could not be retrieved.',detail:e.message});}
});

// Independent deterministic model comparison. Open-Meteo is used as a delivery
// gateway, but each request pins one named model. MET Norway is intentionally
// excluded from the consensus because its global forecast is ECMWF-derived.
const CONSENSUS_MODELS = [
  {id:'ecmwf_ifs025',name:'ECMWF IFS',family:'ECMWF'},
  {id:'ncep_gfs_global',name:'NOAA GFS',family:'NOAA/NCEP'},
  {id:'icon_global',name:'DWD ICON',family:'DWD'},
  {id:'jma_gsm',name:'JMA GSM',family:'JMA'}
];
const consensusCache = new Map();
const modelCache = new Map();
const modelCooldowns = new Map();
const CONSENSUS_TTL = 30 * 60 * 1000;
const MODEL_TTL = 30 * 60 * 1000;
const MODEL_STALE_TTL = 24 * 60 * 60 * 1000;
let consensusQueue = Promise.resolve();
const consensusInFlight = new Map();

function headerSnapshot(headers) {
  const names=['retry-after','x-ratelimit-limit','x-ratelimit-remaining','x-ratelimit-window','x-ratelimit-reset','x-ratelimit-cost'];
  return Object.fromEntries(names.map(name=>[name,headers.get(name)]).filter(([,value])=>value!==null));
}
function parseRetryAfter(headers) {
  const value=headers.get('retry-after');
  if(value){const seconds=Number(value);if(Number.isFinite(seconds))return Math.max(1000,seconds*1000);const date=Date.parse(value);if(Number.isFinite(date))return Math.max(1000,date-Date.now());}
  const reset=Number(headers.get('x-ratelimit-reset'));
  if(Number.isFinite(reset)&&reset>0)return Math.max(1000,reset*1000-Date.now());
  return 0;
}
function wait(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
function enqueueConsensus(task){
  const run=consensusQueue.then(task,task);
  consensusQueue=run.catch(()=>{});
  return run;
}
function numericOrNull(v) {
  return v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
}
function stats(values) {
  const v=values.map(numericOrNull).filter(x=>x!==null).sort((a,b)=>a-b);
  if(!v.length)return {mean:null,median:null,min:null,max:null,spread:null,count:0};
  const mid=Math.floor(v.length/2);
  const median=v.length%2?v[mid]:(v[mid-1]+v[mid])/2;
  const mean=v.reduce((a,b)=>a+b,0)/v.length;
  return {mean:Number(mean.toFixed(2)),median:Number(median.toFixed(2)),min:Number(v[0].toFixed(2)),max:Number(v.at(-1).toFixed(2)),spread:Number((v.at(-1)-v[0]).toFixed(2)),count:v.length};
}
async function fetchPinnedModel(model,lat,lon) {
  const key=`model:${model.id}:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const now=Date.now(),cached=modelCache.get(key);
  if(cached&&now-cached.time<MODEL_TTL)return {...cached.data,status:'available',cacheStatus:'fresh_cache',fetchedAt:new Date(cached.time).toISOString()};
  const cooldownUntil=modelCooldowns.get(key)||0;
  if(cooldownUntil>now){
    if(cached&&now-cached.time<MODEL_STALE_TTL)return {...cached.data,status:'available',cacheStatus:'stale_cache',stale:true,fetchedAt:new Date(cached.time).toISOString()};
    throw new Error(`Cooling down after upstream rate limit; retry in ${Math.ceil((cooldownUntil-now)/1000)} seconds.`);
  }
  const params=new URLSearchParams({
    latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',
    forecast_days:'10',models:model.id,
    daily:'temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max'
  });
  const url=`https://api.open-meteo.com/v1/forecast?${params}`;
  let lastError;
  for(let attempt=0;attempt<3;attempt++){
    try {
      const response=await fetch(url,{headers:{'User-Agent':USER_AGENT,'Accept':'application/json'},signal:AbortSignal.timeout(18000)});
      if(!response.ok){
        const body=(await response.text()).slice(0,500);
        const headers=headerSnapshot(response.headers);
        const detail=body.replace(/\s+/g,' ').trim();
        const error=new Error(`HTTP ${response.status}${detail?`: ${detail}`:''}`);
        error.status=response.status;error.headers=headers;error.retryAfterMs=parseRetryAfter(response.headers);
        const concurrency=/too many concurrent requests/i.test(detail);
        const quota=/rate limit|api request limit|quota/i.test(detail);
        if(response.status===429&&quota){
          const cooldown=error.retryAfterMs||60*60*1000;
          modelCooldowns.set(key,Date.now()+cooldown);
          error.message+=` (quota cooldown ${Math.ceil(cooldown/1000)}s)`;
          throw error;
        }
        if((response.status===429&&concurrency)||response.status===503){
          if(attempt<2){await wait(Math.min(8000,1000*(2**attempt)) + Math.floor(Math.random()*350));continue;}
        }
        error.message+=Object.keys(headers).length?` [headers: ${JSON.stringify(headers)}]`:'';
        throw error;
      }
      const data=await response.json();
      if(!Array.isArray(data.daily?.time)||!data.daily.time.length)throw new Error('No daily forecast returned');
      const result={id:model.id,name:model.name,family:model.family,status:'available',cacheStatus:'live',fetchedAt:new Date().toISOString(),timezone:data.timezone||'Asia/Manila',daily:data.daily};
      modelCache.set(key,{time:Date.now(),data:result});modelCooldowns.delete(key);
      return result;
    } catch(error){
      lastError=error;
      if(error.name==='TimeoutError'||error.name==='AbortError'){
        if(attempt<2){await wait(Math.min(8000,1000*(2**attempt)));continue;}
      }
      break;
    }
  }
  if(cached&&Date.now()-cached.time<MODEL_STALE_TTL)return {...cached.data,status:'available',cacheStatus:'stale_cache',stale:true,lastError:lastError?.message||'Refresh failed',fetchedAt:new Date(cached.time).toISOString()};
  throw lastError||new Error('Model request failed');
}
app.get('/api/consensus',async(req,res)=>{
  const lat=Number(req.query.lat),lon=Number(req.query.lon);
  if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
  const key=`consensus:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const hit=consensusCache.get(key);
  if(hit&&Date.now()-hit.time<CONSENSUS_TTL)return res.json({...hit.data,_meta:{cached:true,fetchedAt:new Date(hit.time).toISOString()}});
  if(consensusInFlight.has(key)){
    try{return res.json(await consensusInFlight.get(key));}catch(e){return res.status(503).json({error:'Consensus refresh failed.',detail:e.message});}
  }
  const task=enqueueConsensus(async()=>{
    const models=[];
    // The free Open-Meteo gateway is deliberately queried sequentially to avoid
    // filling its shared per-IP pending-request queue from a Render instance.
    for(const model of CONSENSUS_MODELS){
      try{models.push(await fetchPinnedModel(model,lat,lon));}
      catch(error){models.push({id:model.id,name:model.name,family:model.family,status:'unavailable',error:error.message,errorStatus:error.status||null,rateLimitHeaders:error.headers||{},daily:null});}
    }
    const available=models.filter(m=>m.status==='available');
    const dateSets=available.map(m=>new Set(m.daily.time));
    const dates=available.length?available[0].daily.time.filter(d=>dateSets.every(set=>set.has(d))):[];
    const fields=['temperature_2m_max','temperature_2m_min','precipitation_sum','wind_speed_10m_max'];
    const daily=dates.map(date=>{
      const row={date};
      for(const field of fields){
        const values=available.map(m=>{const i=m.daily.time.indexOf(date);return i<0?null:numericOrNull(m.daily[field]?.[i]);});
        const clean=values.filter(v=>v!==null);
        row[field]={...stats(clean),byModel:available.map((m,i)=>({model:m.id,name:m.name,value:values[i]}))};
      }
      return row;
    });
    const payload={
      location:{latitude:lat,longitude:lon,timezone:'Asia/Manila'},generatedAt:new Date().toISOString(),
      gateway:'Open-Meteo Forecast API; sequential individual named model selections',
      methodology:'Equal-weight arithmetic mean and median of available independent model values for the same local date and variable. Nulls are excluded. No value is inferred from missing data. Model requests are serialized and successful model responses are cached independently.',
      models,daily,
      summary:{requestedModels:CONSENSUS_MODELS.length,availableModels:available.length,
        consensusLabel:available.length>=2?'Multi-model consensus':available.length===1?'Single-model only':'No model consensus',
        minimumModelsForConsensus:2,
        requestStrategy:'Sequential model requests; per-model 30-minute cache; up to 3 attempts for transient concurrency/503 errors; upstream quota cooldown respected.',
        excludedFromConsensus:['MET Norway global Locationforecast: documented as ECMWF HRES-derived, so it is not an independent model vote.']},
      attribution:'Model names identify the underlying forecast systems. Data delivery via Open-Meteo; review Open-Meteo terms and each model provider terms before commercial redistribution.'
    };
    if(available.length)consensusCache.set(key,{time:Date.now(),data:payload});
    else if(hit&&Date.now()-hit.time<24*60*60*1000)return {...hit.data,_meta:{cached:true,stale:true,reason:'All model requests failed; serving last successful comparison.',lastAttempt:payload}};
    return {...payload,_meta:{cached:false,fetchedAt:payload.generatedAt}};
  });
  consensusInFlight.set(key,task);
  try{return res.json(await task);}
  catch(error){return res.status(503).json({error:'Consensus refresh failed.',detail:error.message,retryable:true});}
  finally{consensusInFlight.delete(key);}
});

app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,()=>console.log(`CYXHUNTER WEATHER ALERT PH v1.1.1 running on port ${PORT}`));
