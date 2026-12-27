const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

const cache = new Map();
const inFlight = new Map();
const cooldowns = new Map();
const USER_AGENT = 'CyxhunterWeatherAlertPH/1.0 (public weather dashboard)';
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
function validCoords(lat,lon) {
  return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180;
}
app.get('/api/health',(_req,res)=>res.json({
  ok:true,app:'CYXHUNTER WEATHER ALERT PH',version:'1.0.1',
  time:new Date().toISOString(),cacheEntries:cache.size,activeRequests:inFlight.size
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
  try {
    const lat=Number(req.query.lat),lon=Number(req.query.lon);
    if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
    const params=new URLSearchParams({
      latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',forecast_days:'16',
      current:'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,wind_speed_10m,wind_direction_10m',
      hourly:'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,showers,relative_humidity_2m,weather_code,wind_speed_10m',
      daily:'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,precipitation_sum,rain_sum,showers_sum,precipitation_probability_max,wind_speed_10m_max,et0_fao_evapotranspiration'
    });
    const data=await cachedFetch(`weather:${lat.toFixed(2)}:${lon.toFixed(2)}`,`https://api.open-meteo.com/v1/forecast?${params}`,'weather');
    res.set('X-Weather-Data-Status',data._meta?.stale?'stale-cache':'fresh');
    res.json(data);
  } catch(e) {
    const limited=/429|rate.limit|cooldown/i.test(e.message);
    res.status(limited?503:502).json({
      error:limited?'Weather provider is rate-limiting requests. Please try again shortly.':'Weather forecast is temporarily unavailable.',
      detail:e.message,retryable:true
    });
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
app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,()=>console.log(`CYXHUNTER WEATHER ALERT PH v1.0.1 running on port ${PORT}`));
