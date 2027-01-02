const express = require('express');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const path = require('path');
const fsSync = require('fs');
const app = express();
const PORT = process.env.PORT || 3000;
const APP_VERSION = require('./package.json').version;
// Prefer the interpreter provisioned and smoke-tested by the Docker image.
// A stale Render environment variable must not silently route adapters back
// to the system Python, which may not contain ECMWF/eccodes dependencies.
const VENV_PYTHON = '/opt/venv/bin/python';
const PYTHON_BIN = fsSync.existsSync(VENV_PYTHON) ? VENV_PYTHON : (process.env.PYTHON_BIN || '/usr/bin/python3');
const { parseRoni, parseMeiV2, parseOni, classifyRoni } = require('./lib/enso');
const { PAGE_SOURCES, extractPageText } = require('./lib/pagasa');
const { normalizeGdacs, parsePagasaThreatPage, parseThreatForecastText, parseGdacsRss, relevantLines, classifyGdacsEvents } = require('./lib/tropical');
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

// Lightweight in-memory API throttling. This protects public endpoints from
// accidental refresh loops without adding a paid dependency. Render restarts
// reset counters; use an external shared store only if horizontal scaling is added.
const apiRateWindows = new Map();
function rateLimit({windowMs=60_000,max=90,message='Too many requests. Please wait before retrying.'}={}) {
  return (req,res,next)=>{
    const now=Date.now(),key=`${req.ip||req.socket.remoteAddress}:${req.path}`;
    let entry=apiRateWindows.get(key);
    if(!entry||now-entry.startedAt>=windowMs){entry={startedAt:now,count:0};apiRateWindows.set(key,entry);}
    entry.count++;
    if(entry.count>max){const retry=Math.max(1,Math.ceil((windowMs-(now-entry.startedAt))/1000));res.set('Retry-After',String(retry));return res.status(429).json({error:message,retryAfterSeconds:retry});}
    if(apiRateWindows.size>5000){for(const [k,v] of apiRateWindows)if(now-v.startedAt>windowMs*2)apiRateWindows.delete(k);}
    next();
  };
}
app.set('trust proxy',1);
app.use('/api',rateLimit({windowMs:60_000,max:120}));


const cache = new Map();
const inFlight = new Map();
const cooldowns = new Map();
const providerFailures = new Map();
const USER_AGENT = process.env.WEATHER_USER_AGENT || `CYXHUNTER WEATHER ALERT PH/${APP_VERSION} (public weather dashboard; configure WEATHER_USER_AGENT with a real contact)`;
const TTL = { weather: 15*60*1000, rainfall:30*60*1000, geocode: 24*60*60*1000, seasonal: 6*60*60*1000, enso: 12*60*60*1000 };
const STALE = { weather: 6*60*60*1000, rainfall:6*60*60*1000, geocode: 7*24*60*60*1000, seasonal: 3*24*60*60*1000, enso: 45*24*60*60*1000 };

function withMeta(data, meta) { return { ...data, _meta: meta }; }
function retryDelay(response, key='') {
  const h = response?.headers?.get?.('retry-after');
  if (h) {
    const seconds = Number(h);
    if (Number.isFinite(seconds)) return Math.min(6*60*60*1000, Math.max(1000, seconds*1000));
    const date = Date.parse(h);
    if (Number.isFinite(date)) return Math.min(6*60*60*1000, Math.max(1000, date-Date.now()));
  }
  const failures = Math.min(8, (providerFailures.get(key) || 0) + 1);
  providerFailures.set(key, failures);
  const base = Math.min(30*60*1000, 15000 * (2 ** (failures-1)));
  return Math.round(base * (0.8 + Math.random()*0.4));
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
        cooldowns.set(key, Date.now()+retryDelay(response, key));
        if (hit && Date.now()-hit.time < staleMax) {
          return withMeta(hit.data,{stale:true,cached:true,reason:'upstream_rate_limited',fetchedAt:new Date(hit.time).toISOString()});
        }
        throw new Error('Upstream source rate limit reached (HTTP 429); no cached result is available yet.');
      }
      if (!response.ok) throw new Error(`Upstream source returned ${response.status}`);
      const data = await response.json();
      cache.set(key,{time:Date.now(),data});
      cooldowns.delete(key);
      providerFailures.delete(key);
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
function metLocalDateTime(iso) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso));
  const values=Object.fromEntries(parts.filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}
function normalizeMetNorway(payload) {
  const series=payload?.properties?.timeseries||[];
  if(!series.length) throw new Error('MET Norway returned no forecast time series.');
  const hourly={time:[],temperature_2m:[],apparent_temperature:[],precipitation_probability:[],precipitation:[],rain:[],showers:[],relative_humidity_2m:[],surface_pressure:[],weather_code:[],wind_speed_10m:[],wind_direction_10m:[],wind_gusts_10m:[]};
  const dayMap=new Map(), intervals=[];
  const points=series.map(item=>{
    const instant=item.data?.instant?.details||{}, start=Date.parse(item.time);
    const temp=Number(instant.air_temperature), wind=Number(instant.wind_speed), humidity=Number(instant.relative_humidity);
    const pressure=Number(instant.air_pressure_at_sea_level), windDirection=Number(instant.wind_from_direction), windGust=Number(instant.wind_speed_of_gust);
    const candidates=[
      {hours:1,data:item.data?.next_1_hours},
      {hours:6,data:item.data?.next_6_hours},
      {hours:12,data:item.data?.next_12_hours}
    ].filter(x=>x.data?.details && Number.isFinite(Number(x.data.details.precipitation_amount)));
    const selected=candidates[0]||null;
    const symbol=selected?.data?.summary?.symbol_code||item.data?.next_6_hours?.summary?.symbol_code||'';
    return {item,start,temp,wind,humidity,pressure,windDirection,windGust,selected,symbol};
  }).filter(x=>Number.isFinite(x.start)).sort((a,b)=>a.start-b.start);

  // Select the shortest available precipitation interval and reject overlaps.
  let acceptedUntil=-Infinity;
  const acceptedByStart=new Map();
  for(const point of points){
    if(!point.selected)continue;
    const end=point.start+point.selected.hours*3600000;
    if(point.start<acceptedUntil)continue;
    const amount=Number(point.selected.data.details.precipitation_amount);
    if(!Number.isFinite(amount)||amount<0)continue;
    const interval={start:point.start,end,amount};
    intervals.push(interval);acceptedByStart.set(point.start,interval);acceptedUntil=end;
  }

  // Allocate interval totals to Manila calendar days by proportional overlap.
  const dateTotals=new Map();
  for(const interval of intervals){
    let cursor=interval.start;
    while(cursor<interval.end){
      const date=metLocalDate(new Date(cursor).toISOString());
      const nextDateStart=Date.parse(`${date}T00:00:00+08:00`)+24*3600000;
      const segmentEnd=Math.min(interval.end,nextDateStart);
      const fraction=(segmentEnd-cursor)/(interval.end-interval.start);
      dateTotals.set(date,(dateTotals.get(date)||0)+interval.amount*fraction);
      cursor=segmentEnd;
    }
  }

  for(const point of points){
    const date=metLocalDate(point.item.time), code=metSymbolToWmo(point.symbol);
    const interval=acceptedByStart.get(point.start);
    const hourlyAmount=interval?Number((interval.amount/((interval.end-interval.start)/3600000)).toFixed(3)):null;
    hourly.time.push(metLocalDateTime(point.item.time));
    hourly.temperature_2m.push(Number.isFinite(point.temp)?point.temp:null);
    hourly.apparent_temperature.push(null);
    hourly.precipitation_probability.push(null);
    hourly.precipitation.push(hourlyAmount);hourly.rain.push(hourlyAmount);hourly.showers.push(null);
    hourly.relative_humidity_2m.push(Number.isFinite(point.humidity)?point.humidity:null);
    hourly.surface_pressure.push(Number.isFinite(point.pressure)?point.pressure:null);
    hourly.weather_code.push(code);
    hourly.wind_speed_10m.push(Number.isFinite(point.wind)?point.wind*3.6:null);
    hourly.wind_direction_10m.push(Number.isFinite(point.windDirection)?point.windDirection:null);
    hourly.wind_gusts_10m.push(Number.isFinite(point.windGust)?point.windGust*3.6:null);
    if(!dayMap.has(date))dayMap.set(date,{temps:[],codes:[],wind:[],gust:[]});
    const d=dayMap.get(date);
    if(Number.isFinite(point.temp))d.temps.push(point.temp);
    d.codes.push(code);
    if(Number.isFinite(point.wind))d.wind.push(point.wind*3.6);
    if(Number.isFinite(point.windGust))d.gust.push(point.windGust*3.6);
  }
  const days=[...dayMap.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  const daily={time:days.map(x=>x[0]),weather_code:[],temperature_2m_max:[],temperature_2m_min:[],apparent_temperature_max:[],apparent_temperature_min:[],sunrise:[],sunset:[],precipitation_sum:[],rain_sum:[],showers_sum:[],precipitation_probability_max:[],wind_speed_10m_max:[],wind_gusts_10m_max:[],et0_fao_evapotranspiration:[]};
  for(const [date,d] of days){
    const rain=dateTotals.get(date);
    daily.weather_code.push(d.codes[0]??2);
    daily.temperature_2m_max.push(d.temps.length?Math.max(...d.temps):null);
    daily.temperature_2m_min.push(d.temps.length?Math.min(...d.temps):null);
    daily.apparent_temperature_max.push(null);daily.apparent_temperature_min.push(null);
    daily.sunrise.push(null);daily.sunset.push(null);
    daily.precipitation_sum.push(rain===undefined?null:Number(rain.toFixed(2)));
    daily.rain_sum.push(rain===undefined?null:Number(rain.toFixed(2)));
    daily.showers_sum.push(null);daily.precipitation_probability_max.push(null);
    daily.wind_speed_10m_max.push(d.wind.length?Math.max(...d.wind):null);
    daily.wind_gusts_10m_max.push(d.gust.length?Math.max(...d.gust):null);
    daily.et0_fao_evapotranspiration.push(null);
  }
  const now=Date.now();let ci=0,best=Infinity;
  hourly.time.forEach((t,i)=>{const delta=Math.abs(Date.parse(`${t}:00+08:00`)-now);if(delta<best){best=delta;ci=i;}});
  const current={time:hourly.time[ci],temperature_2m:hourly.temperature_2m[ci],relative_humidity_2m:hourly.relative_humidity_2m[ci],apparent_temperature:null,is_day:null,precipitation:hourly.precipitation[ci],rain:hourly.rain[ci],showers:null,weather_code:hourly.weather_code[ci],wind_speed_10m:hourly.wind_speed_10m[ci],wind_direction_10m:hourly.wind_direction_10m[ci],wind_gusts_10m:hourly.wind_gusts_10m[ci],surface_pressure:hourly.surface_pressure[ci]};
  return {latitude:payload.geometry?.coordinates?.[1],longitude:payload.geometry?.coordinates?.[0],timezone:'Asia/Manila',current,hourly,daily,_quality:{precipitationIntervals:intervals.length,precipitationMethod:'non-overlapping interval totals allocated by local-day overlap',apparentTemperature:'not supplied; omitted rather than copied from air temperature'}};
}
async function fetchMetNorway(lat,lon) {
  const key=`met-weather:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const hit=cache.get(key),now=Date.now();
  if(hit&&now-hit.time<TTL.weather)return withMeta(hit.data,{stale:false,cached:true,provider:'MET Norway',fetchedAt:new Date(hit.time).toISOString()});
  const waitUntil=cooldowns.get(key)||0;
  if(waitUntil>now){
    if(hit&&now-hit.time<STALE.weather)return withMeta(hit.data,{stale:true,cached:true,provider:'MET Norway',reason:'upstream_cooldown',fetchedAt:new Date(hit.time).toISOString()});
    throw new Error(`MET Norway cooldown active. Retry in ${Math.ceil((waitUntil-now)/1000)} seconds.`);
  }
  if(inFlight.has(key))return inFlight.get(key);
  const task=(async()=>{
    try {
      const url=`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
      const response=await fetch(url,{headers:{'User-Agent':USER_AGENT,'Accept':'application/json'},signal:AbortSignal.timeout(15000)});
      if(response.status===429){cooldowns.set(key,Date.now()+retryDelay(response,key));throw new Error('MET Norway rate limit reached (HTTP 429).');}
      if(!response.ok)throw new Error(`MET Norway returned ${response.status}`);
      const normalized=normalizeMetNorway(await response.json());
      cache.set(key,{time:Date.now(),data:normalized});
      cooldowns.delete(key);providerFailures.delete(key);
      return withMeta(normalized,{stale:false,cached:false,provider:'MET Norway',fetchedAt:new Date().toISOString()});
    } catch(error) {
      if(hit&&Date.now()-hit.time<STALE.weather)return withMeta(hit.data,{stale:true,cached:true,provider:'MET Norway',reason:error.message,fetchedAt:new Date(hit.time).toISOString()});
      if(!cooldowns.has(key))cooldowns.set(key,Date.now()+retryDelay(null,key));
      throw error;
    } finally {inFlight.delete(key);}
  })();inFlight.set(key,task);return task;
}
function validCoords(lat,lon) {
  return Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=-90&&lat<=90&&lon>=-180&&lon<=180;
}
app.get('/api/health',(_req,res)=>res.json({
  ok:true,app:'CYXHUNTER WEATHER ALERT PH',version:APP_VERSION,runtime:'docker',decoder:'ecCodes',
  time:new Date().toISOString(),pythonExecutable:PYTHON_BIN,cacheEntries:cache.size,activeRequests:inFlight.size,weatherProviders:['Open-Meteo','MET Norway'],pagasaNumericalModels:[{name:'PAGASA-WRF 12 km',status:'visual_products_available_numerical_feed_unverified',source:'PAGASA public WRF D01 products'},{name:'PAGASA-WRF 3 km',status:'visual_products_available_numerical_feed_unverified',source:'PAGASA public WRF D02 products'},{name:'PAGASA Global Spectral Model',status:'numerical_feed_not_verified'}],consensusModels:['ECMWF IFS','NOAA GFS','DWD ICON'],consensusMode:'direct-grib2-adapters'
}));



app.get('/api/decoder-health',async(_req,res)=>{
  try{const {stdout}=await execFileAsync('grib_ls',['-V'],{timeout:5000});res.json({ok:true,decoder:'ecCodes',version:stdout.trim(),python:PYTHON_BIN,grib2:true});}
  catch(e){res.status(503).json({ok:false,decoder:'ecCodes',error:e.message});}
});

// Run each native-library import in its own Python process so a segmentation
// fault in one optional module cannot prevent the remaining checks.
app.get('/api/diagnostics/ecmwf',async(_req,res)=>{
  const env={...process.env,PYTHONUNBUFFERED:'1',PYTHONFAULTHANDLER:'1',TQDM_DISABLE:'1'};
  const probes=[
    {name:'python_runtime',code:"import sys,platform; print('python='+sys.version.split()[0]); print('executable='+sys.executable); print('machine='+platform.machine())"},
    {name:'eccodes_module',code:"import eccodes; print('module='+str(eccodes.__file__)); print('version='+str(eccodes.codes_get_api_version()))"},
    {name:'ecmwflibs_module',code:"import ecmwflibs; print('module='+str(ecmwflibs.__file__))"},
    {name:'ecmwf_opendata_client',code:"from ecmwf.opendata import Client; print('client_import=ok'); print('client='+str(Client))"},
    {name:'grib_sample_api',code:"import eccodes; print('new_from_file='+str(callable(eccodes.codes_grib_new_from_file))); print('get_array='+str(callable(eccodes.codes_get_array)))"}
  ];
  const results=[];
  for(const probe of probes){
    try{const out=await execFileAsync(PYTHON_BIN,['-X','faulthandler','-c',probe.code],{timeout:20000,maxBuffer:256*1024,env});
      results.push({name:probe.name,ok:true,exitCode:0,signal:null,stdout:String(out.stdout||'').trim(),stderr:String(out.stderr||'').trim()});
    }catch(e){results.push({name:probe.name,ok:false,exitCode:Number.isInteger(e.code)?e.code:null,signal:e.signal||null,stdout:String(e.stdout||'').trim(),stderr:String(e.stderr||e.message||'').trim()});}
  }
  let linker={ok:false,output:'ldconfig unavailable',libraryPath:null};
  try{
    const cache=await execFileAsync('ldconfig',['-p'],{timeout:10000,maxBuffer:256*1024,env});
    const matches=String(cache.stdout||'').split(/\r?\n/).map(line=>line.match(/libeccodes\.so\.0\s+\([^)]*\)\s+=>\s+(\S+)/)).filter(Boolean);
    if(!matches.length){linker={ok:false,output:'libeccodes.so.0 was not found in the dynamic linker cache.',libraryPath:null};}
    else{
      const libraryPath=matches[0][1];
      const out=await execFileAsync('ldd',[libraryPath],{timeout:10000,maxBuffer:256*1024,env});
      linker={ok:true,libraryPath,output:String(out.stdout||'').trim(),stderr:String(out.stderr||'').trim()};
    }
  }catch(e){linker={ok:false,exitCode:Number.isInteger(e.code)?e.code:null,signal:e.signal||null,libraryPath:null,output:String(e.stdout||'').trim(),stderr:String(e.stderr||e.message||'').trim()};}
  const allOk=results.every(x=>x.ok)&&linker.ok&&!/not found/i.test(linker.output);
  res.status(200).json({ok:allOk,appVersion:APP_VERSION,diagnostic:'ECMWF native-library and Python import checks',runtime:'docker',pythonExecutable:PYTHON_BIN,pythonProbes:results,nativeLibrary:{name:'libeccodes.so.0',linker},note:'Each import runs in an isolated process. The diagnostic selects the Docker virtual environment when present and discovers the native ecCodes library through the dynamic linker cache.'});
});

// US Naval Observatory public API: location-specific rise/set and noon illumination,
// plus authoritative instants for the four primary lunar phases.
app.get('/api/astronomy',async(req,res)=>{
  try{
    const lat=Number(req.query.lat),lon=Number(req.query.lon),date=String(req.query.date||'');
    if(!validCoords(lat,lon)||!/^\d{4}-\d{2}-\d{2}$/.test(date))return res.status(400).json({ok:false,error:'Valid latitude, longitude and YYYY-MM-DD date are required.'});
    const [y,m,d]=date.split('-').map(Number);
    const check=new Date(Date.UTC(y,m-1,d));
    if(check.getUTCFullYear()!==y||check.getUTCMonth()!==m-1||check.getUTCDate()!==d)return res.status(400).json({ok:false,error:'Invalid calendar date.'});
    const coords=`${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    const dayUrl=new URL('https://aa.usno.navy.mil/api/rstt/oneday');
    dayUrl.search=new URLSearchParams({date:`${y}-${m}-${d}`,coords,tz:'8'});
    const phaseUrl=new URL('https://aa.usno.navy.mil/api/moon/phases/date');
    phaseUrl.search=new URLSearchParams({date:`${y}-${m}-${d}`,nump:'4'});
    const headers={'User-Agent':USER_AGENT,'Accept':'application/json'};
    const [dayResponse,phaseResponse]=await Promise.all([
      fetch(dayUrl,{headers,signal:AbortSignal.timeout(12000)}),
      fetch(phaseUrl,{headers,signal:AbortSignal.timeout(12000)})
    ]);
    if(!dayResponse.ok||!phaseResponse.ok)throw new Error(`USNO API response: daily ${dayResponse.status}, phases ${phaseResponse.status}`);
    const [daily,phases]=await Promise.all([dayResponse.json(),phaseResponse.json()]);
    if(daily.error||phases.error)throw new Error(daily.error||phases.error);
    const props=daily.properties?.data||daily.properties||{};
    const moondata=props.moondata||[],sundata=props.sundata||[];
    const pick=(arr,name)=>arr.find(x=>String(x.phen||'').toLowerCase()===name.toLowerCase())?.time??null;
    const fraction=Number(props.fracillum);
    const phaseRows=(phases.phasedata||[]).map(x=>({
      name:x.phase,date:`${x.year}-${String(x.month).padStart(2,'0')}-${String(x.day).padStart(2,'0')}`,
      timeUTC:x.time||null
    })).filter(x=>x.date>=date).slice(0,4);
    res.json({ok:true,source:'US Naval Observatory',date,timezone:'Asia/Manila',
      moonrise:pick(moondata,'Rise'),moonset:pick(moondata,'Set'),
      moonPhase:props.curphase||null,illuminationFraction:Number.isFinite(fraction)?fraction:null,
      illuminationTimestamp:`${date}T12:00:00+08:00`,
      sunrise:pick(sundata,'Rise'),sunset:pick(sundata,'Set'),
      phases:phaseRows,_meta:{retrievedAt:new Date().toISOString(),definition:'USNO rise/set convention including lunar semidiameter, horizontal parallax and standard atmospheric refraction.'}
    });
  }catch(e){res.status(502).json({ok:false,error:'Authoritative astronomical data is temporarily unavailable.',detail:e.message});}
});

app.get('/api/geocode',async(req,res)=>{
  try {
    const q=String(req.query.q||'').trim();
    if(q.length<2||q.length>100)return res.status(400).json({error:'Enter a place name with 2–100 characters.'});
    const url=new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search=new URLSearchParams({name:q,count:'8',language:'en',format:'json'});
    res.json(await cachedFetch(`geo:${q.toLowerCase()}`,url,'geocode'));
  } catch(e) { res.status(502).json({error:'Location search is temporarily unavailable.',detail:e.message}); }
});


// One multi-coordinate Open-Meteo request supplies a cached provincial/city
// rainfall snapshot. Values are forecast guidance, not observed rainfall.
const PH_RAINFALL_LOCATIONS = [
  {name:'Laoag',province:'Ilocos Norte',lat:18.1978,lon:120.5957,region:'Ilocos Region'},
  {name:'Vigan',province:'Ilocos Sur',lat:17.5747,lon:120.3869,region:'Ilocos Region'},
  {name:'Baguio',province:'Benguet',lat:16.4023,lon:120.5960,region:'Cordillera'},
  {name:'Dagupan',province:'Pangasinan',lat:16.0430,lon:120.3333,region:'Ilocos Region'},
  {name:'Tuguegarao',province:'Cagayan',lat:17.6132,lon:121.7270,region:'Cagayan Valley'},
  {name:'Baler',province:'Aurora',lat:15.7589,lon:121.5607,region:'Central Luzon'},
  {name:'Olongapo',province:'Zambales',lat:14.8292,lon:120.2828,region:'Central Luzon'},
  {name:'Clark',province:'Pampanga',lat:15.1859,lon:120.5600,region:'Central Luzon'},
  {name:'Manila',province:'Metro Manila',lat:14.5995,lon:120.9842,region:'NCR'},
  {name:'Quezon City',province:'Metro Manila',lat:14.6760,lon:121.0437,region:'NCR'},
  {name:'Makati',province:'Metro Manila',lat:14.5547,lon:121.0244,region:'NCR'},
  {name:'Pasig',province:'Metro Manila',lat:14.5764,lon:121.0851,region:'NCR'},
  {name:'Taguig',province:'Metro Manila',lat:14.5176,lon:121.0509,region:'NCR'},
  {name:'Caloocan',province:'Metro Manila',lat:14.6488,lon:120.9830,region:'NCR'},
  {name:'Parañaque',province:'Metro Manila',lat:14.4793,lon:121.0198,region:'NCR'},
  {name:'Marikina',province:'Metro Manila',lat:14.6507,lon:121.1029,region:'NCR'},
  {name:'Batangas City',province:'Batangas',lat:13.7565,lon:121.0583,region:'CALABARZON'},
  {name:'Lucena',province:'Quezon',lat:13.9411,lon:121.6234,region:'CALABARZON'},
  {name:'Legazpi',province:'Albay',lat:13.1391,lon:123.7438,region:'Bicol Region'},
  {name:'Naga',province:'Camarines Sur',lat:13.6218,lon:123.1948,region:'Bicol Region'},
  {name:'Puerto Princesa',province:'Palawan',lat:9.7392,lon:118.7353,region:'MIMAROPA'},
  {name:'Iloilo City',province:'Iloilo',lat:10.7202,lon:122.5621,region:'Western Visayas'},
  {name:'Bacolod',province:'Negros Occidental',lat:10.6765,lon:122.9509,region:'Western Visayas'},
  {name:'Cebu City',province:'Cebu',lat:10.3157,lon:123.8854,region:'Central Visayas'},
  {name:'Tacloban',province:'Leyte',lat:11.2543,lon:124.9617,region:'Eastern Visayas'},
  {name:'Catbalogan',province:'Samar',lat:11.7753,lon:124.8861,region:'Eastern Visayas'},
  {name:'Surigao City',province:'Surigao del Norte',lat:9.7840,lon:125.4888,region:'Caraga'},
  {name:'Butuan',province:'Agusan del Norte',lat:8.9475,lon:125.5406,region:'Caraga'},
  {name:'Cagayan de Oro',province:'Misamis Oriental',lat:8.4542,lon:124.6319,region:'Northern Mindanao'},
  {name:'Cotabato City',province:'Maguindanao del Norte',lat:7.2047,lon:124.2310,region:'BARMM'},
  {name:'Davao City',province:'Davao del Sur',lat:7.1907,lon:125.4553,region:'Davao Region'},
  {name:'General Santos',province:'South Cotabato',lat:6.1164,lon:125.1716,region:'SOCCSKSARGEN'},
  {name:'Zamboanga City',province:'Zamboanga del Sur',lat:6.9214,lon:122.0790,region:'Zamboanga Peninsula'},
  {name:'Dipolog',province:'Zamboanga del Norte',lat:8.5880,lon:123.3409,region:'Zamboanga Peninsula'},
  {name:'Jolo',province:'Sulu',lat:6.0522,lon:121.0022,region:'BARMM'}
]
let rainfallRankingSnapshot=null;
let rainfallRankingUpdatedAt=0;
let rainfallRankingInFlight=null;
function extractMultiLocationResponses(raw){
  if(Array.isArray(raw))return raw;
  return Object.keys(raw||{}).filter(k=>/^\d+$/.test(k)).sort((a,b)=>Number(a)-Number(b)).map(k=>raw[k]);
}
function sumRain(values,count){
  const selected=(Array.isArray(values)?values:[]).slice(0,count);
  if(selected.length<count||selected.some(v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))))return null;
  return Number(selected.reduce((total,value)=>total+Number(value),0).toFixed(1));
}
function buildRainfallRows(locations){
  return PH_RAINFALL_LOCATIONS.map((place,index)=>{
    const days=locations[index]?.daily?.precipitation_sum||[];
    const rain24=sumRain(days,1),rain48=sumRain(days,2),rain72=sumRain(days,3),rain7=sumRain(days,7);
    if(rain24===null&&rain48===null&&rain72===null&&rain7===null)return null;
    return {...place,rain24,rain48,rain72,rain7,daily:days.slice(0,7).map(v=>Number.isFinite(Number(v))?Number(v):null),forecastDays:days.length};
  }).filter(Boolean);
}
function buildRainfallRowForPlace(place,raw,provider){
  const days=raw?.daily?.precipitation_sum||[];
  const rain24=sumRain(days,1),rain48=sumRain(days,2),rain72=sumRain(days,3),rain7=sumRain(days,7);
  if(rain24===null&&rain48===null&&rain72===null&&rain7===null)return null;
  return {...place,rain24,rain48,rain72,rain7,daily:days.slice(0,7).map(v=>Number.isFinite(Number(v))?Number(v):null),forecastDays:days.length,pointProvider:provider||raw?._meta?.provider||'Open-Meteo'};
}
async function fetchMetNorwayRainfallFallback(){
  const results=new Array(PH_RAINFALL_LOCATIONS.length);
  let next=0;
  async function worker(){
    while(true){
      const index=next++;
      if(index>=PH_RAINFALL_LOCATIONS.length)return;
      const place=PH_RAINFALL_LOCATIONS[index];
      try{results[index]=await fetchMetNorway(place.lat,place.lon);}
      catch(error){results[index]={_error:error.message};}
    }
  }
  await Promise.all(Array.from({length:3},()=>worker()));
  const rows=buildRainfallRows(results);
  if(rows.length<6)throw new Error(`MET Norway fallback returned only ${rows.length} usable locations; at least 6 are required for a meaningful ranking.`);
  return {rows,source:'MET Norway',partial:rows.length<PH_RAINFALL_LOCATIONS.length};
}
app.get('/api/rainfall-ranking',async(_req,res)=>{
  if(rainfallRankingInFlight)return rainfallRankingInFlight.then(data=>res.json(data)).catch(error=>res.status(503).json({ok:false,error:'Provincial rainfall ranking is temporarily unavailable.',detail:error.message}));
  const now=Date.now();
  if(rainfallRankingSnapshot&&now-rainfallRankingUpdatedAt<30*60*1000){
    return res.json({...rainfallRankingSnapshot,cached:true,stale:false});
  }
  rainfallRankingInFlight=(async()=>{
    let source='Open-Meteo',rows=null,primaryError=null;
    const latitudes=PH_RAINFALL_LOCATIONS.map(x=>x.lat).join(',');
    const longitudes=PH_RAINFALL_LOCATIONS.map(x=>x.lon).join(',');
    const params=new URLSearchParams({latitude:latitudes,longitude:longitudes,timezone:'Asia/Manila',forecast_days:'7',daily:'precipitation_sum'});
    const url=`https://api.open-meteo.com/v1/forecast?${params}`;
    try{
      const raw=await cachedFetch('rainfall-ranking-ph',url,'rainfall');
      rows=buildRainfallRows(extractMultiLocationResponses(raw));
    }catch(error){
      primaryError=error.message;
      console.warn(`[rainfall-ranking] Open-Meteo unavailable: ${primaryError}; using MET Norway fallback.`);
    }
    if(!rows||rows.length<6){
      const fallback=await fetchMetNorwayRainfallFallback();
      rows=fallback.rows;source=fallback.source;
    } else if(rows.length<PH_RAINFALL_LOCATIONS.length) {
      // Retry only missing points, bounded to three concurrent requests.
      // This helps transient grid/coordinate omissions without re-fetching the full national batch.
      const found=new Set(rows.map(x=>x.name));
      const missing=PH_RAINFALL_LOCATIONS.filter(x=>!found.has(x.name));
      let cursor=0;
      async function retryWorker(){
        while(cursor<missing.length){
          const place=missing[cursor++];
          try{
            const q=new URLSearchParams({latitude:String(place.lat),longitude:String(place.lon),timezone:'Asia/Manila',forecast_days:'7',daily:'precipitation_sum'});
            const raw=await cachedFetch(`rainfall-retry:${place.name}`,`https://api.open-meteo.com/v1/forecast?${q}`,'rainfall');
            const recovered=buildRainfallRowForPlace(place,raw,'Open-Meteo targeted retry');
            if(recovered){rows.push(recovered);continue;}
          }catch(error){console.warn(`[rainfall-ranking] targeted Open-Meteo retry failed for ${place.name}: ${error.message}`);}
          try{
            const raw=await fetchMetNorway(place.lat,place.lon);
            const recovered=buildRainfallRowForPlace(place,raw,'MET Norway targeted retry');
            if(recovered)rows.push(recovered);
          }catch(error){console.warn(`[rainfall-ranking] targeted MET Norway retry failed for ${place.name}: ${error.message}`);}
        }
      }
      await Promise.all(Array.from({length:Math.min(3,missing.length)},()=>retryWorker()));
    }
    if(!rows.length)throw new Error('No valid rainfall forecast values were returned by available providers.');
    rows.sort((a,b)=>(b.rain72??-1)-(a.rain72??-1));
    const availableByName=new Map(rows.map(row=>[row.name,row]));
    const missingLocations=PH_RAINFALL_LOCATIONS.filter(place=>!availableByName.has(place.name)).map(place=>({name:place.name,province:place.province,region:place.region,reason:'No valid daily precipitation forecast returned by the available provider.'}));
    const ncrLocations=PH_RAINFALL_LOCATIONS.filter(place=>place.region==='NCR').map(place=>{
      const row=availableByName.get(place.name);
      return row?{...row,available:true,status:'available'}:{...place,available:false,status:'unavailable',reason:'No valid forecast returned by the available provider.'};
    });
    const result={ok:true,source,basis:'24h, 48h, 72h and 7-day forecast daily precipitation accumulation',updatedAt:new Date().toISOString(),stale:false,configuredCount:PH_RAINFALL_LOCATIONS.length,availableCount:rows.length,unavailableCount:missingLocations.length,missingLocations,ncrLocations,partial:rows.length<PH_RAINFALL_LOCATIONS.length,primaryProviderError:primaryError,locations:rows};
    rainfallRankingSnapshot=result;rainfallRankingUpdatedAt=Date.now();
    return result;
  })();
  try{res.json(await rainfallRankingInFlight);}
  catch(error){
    if(rainfallRankingSnapshot){
      return res.json({...rainfallRankingSnapshot,stale:true,warning:`Live refresh failed: ${error.message}`});
    }
    res.status(503).json({ok:false,error:'Provincial rainfall ranking is temporarily unavailable.',detail:error.message,source:'Open-Meteo / MET Norway'});
  }finally{rainfallRankingInFlight=null;}
});

let pagasaBulletinCache={time:0,data:null};
app.get('/api/typhoon-monitor',async(_req,res)=>{
  const now=Date.now();
  if(pagasaBulletinCache.data&&now-pagasaBulletinCache.time<30*60*1000)return res.json({...pagasaBulletinCache.data,cached:true});
  const results=await Promise.allSettled(PAGE_SOURCES.map(async source=>{
    const response=await fetch(source.url,{headers:{'User-Agent':USER_AGENT,'Accept':'text/html'},signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const html=await response.text();
    return {...source,text:extractPageText(html)};
  }));
  const bulletins=results.map((result,index)=>result.status==='fulfilled'?result.value:{...PAGE_SOURCES[index],error:result.reason?.message||'Unavailable',text:''});
  const available=bulletins.filter(x=>x.text);
  const data={ok:available.length>0,authority:'PAGASA',checkedAt:new Date().toISOString(),bulletins,notice:available.length?'Official PAGASA bulletin page text retrieved. Review the linked bulletin for current cyclone details.':'PAGASA bulletin pages could not be retrieved. Check PAGASA directly for current warnings.'};
  if(available.length){pagasaBulletinCache={time:now,data};}
  res.status(available.length?200:503).json(data);
});


let tropicalIntelCache={time:0,data:null},tropicalIntelInFlight=null;
const TROPICAL_SOURCES={
  pagasaThreat:'https://www.pagasa.dost.gov.ph/tropical-cyclone/tc-threat-potential-forecast',
  gdacs:'https://www.gdacs.org/gdacsapi/api/Events/geteventlist/SEARCH',
  gdacsRss7d:'https://www.gdacs.org/xml/rss_tc_7d.xml',
  gdacsRss3m:'https://www.gdacs.org/xml/rss_tc_3m.xml',
  ecmwfOpenData:'https://www.ecmwf.int/en/forecasts/datasets/open-data',
  noaaNomads:'https://nomads.ncep.noaa.gov/',
  ibtracs:'https://www.ncei.noaa.gov/products/international-best-track-archive'
};
async function fetchTropicalSource(url,accept='text/html'){
  const response=await fetch(url,{headers:{'User-Agent':USER_AGENT,'Accept':accept},signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  return response;
}
async function fetchGdacsTropicalEvents(fromDate,toDate){
  const errors=[];
  const apiUrl=new URL(TROPICAL_SOURCES.gdacs);
  apiUrl.search=new URLSearchParams({eventlist:'TC',fromdate:fromDate,todate:toDate}).toString();
  try{
    const response=await fetchTropicalSource(apiUrl.toString(),'application/geo+json,application/json');
    const payload=await response.json();
    const events=normalizeGdacs(payload);
    if(events.length)return {available:true,events,provider:'GDACS API GeoJSON',url:apiUrl.toString(),errors};
    errors.push('GDACS API returned a valid response but no mappable cyclone geometry.');
  }catch(error){errors.push(`GDACS API: ${error.message}`);}
  let emptyFeed=null;
  for(const feed of [TROPICAL_SOURCES.gdacsRss7d,TROPICAL_SOURCES.gdacsRss3m]){
    try{
      const response=await fetchTropicalSource(feed,'application/rss+xml,application/xml,text/xml');
      const xml=await response.text(),events=parseGdacsRss(xml);
      if(events.length)return {available:true,events,provider:feed.includes('7d')?'GDACS RSS (7 days)':'GDACS RSS (3 months)',url:feed,errors};
      emptyFeed={available:true,events:[],provider:feed.includes('7d')?'GDACS RSS (7 days)':'GDACS RSS (3 months)',url:feed,errors};
    }catch(error){errors.push(`${feed}: ${error.message}`);}
  }
  if(emptyFeed)return emptyFeed;
  return {available:false,events:[],provider:null,url:apiUrl.toString(),errors};
}
app.get('/api/tropical-intelligence',async(_req,res)=>{
  const now=Date.now();
  if(tropicalIntelCache.data&&now-tropicalIntelCache.time<6*60*1000)
    return res.json({...tropicalIntelCache.data,cached:true});
  if(tropicalIntelInFlight)return tropicalIntelInFlight.then(data=>res.json(data)).catch(error=>res.status(503).json({ok:false,error:error.message}));
  tropicalIntelInFlight=(async()=>{
    const today=new Date(),from=new Date(today.getTime()-90*86400000);
    const dateOnly=d=>d.toISOString().slice(0,10);
    const [threatResult,bulletinResults,gdacsResult]=await Promise.allSettled([
      (async()=>{
        const response=await fetchTropicalSource(TROPICAL_SOURCES.pagasaThreat);
        const html=await response.text();
        const parsed=parsePagasaThreatPage(html,TROPICAL_SOURCES.pagasaThreat,extractPageText);
        if(parsed.pdfUrl){
          try{
            const pdfResponse=await fetchTropicalSource(parsed.pdfUrl,'application/pdf');
            const bytes=Buffer.from(await pdfResponse.arrayBuffer());
            if(bytes.length>0&&bytes.length<12*1024*1024){
              const tempPath=path.join('/tmp',`pagasa-tc-threat-${process.pid}.pdf`);
              fsSync.writeFileSync(tempPath,bytes);
              try{
                const {stdout}=await execFileAsync(PYTHON_BIN,[path.join(__dirname,'scripts/extract_pdf_text.py'),tempPath],{timeout:20000,maxBuffer:1024*1024});
                parsed.pdfText=stdout.slice(0,12000);
                parsed.pdfForecast=parseThreatForecastText(stdout);
                parsed.pdfAvailable=Boolean(stdout.trim());
              }finally{try{fsSync.unlinkSync(tempPath);}catch{}}
            }else parsed.pdfError='PAGASA PDF exceeded the 12 MB safety limit or was empty.';
          }catch(error){parsed.pdfError=`PAGASA PDF text extraction: ${error.message}`;}
        }
        const sourceText=parsed.pdfText||parsed.sourceText||'';
        const forecast=parseThreatForecastText(sourceText);
        return {...parsed,...(parsed.pdfForecast||{}),forecastPeriod:parsed.forecastPeriod||forecast.forecastPeriod,
          issuedDate:forecast.issuedDate||parsed.issuedDate,initialization:forecast.initialization||parsed.initialization,
          overallThreat:forecast.overallThreat||parsed.overallThreat,
          summaryLines:forecast.summaryLines?.length?forecast.summaryLines:parsed.summaryLines,
          pdfUrl:parsed.pdfUrl||null};
      })(),
      Promise.allSettled(PAGE_SOURCES.map(async source=>{
        const response=await fetchTropicalSource(source.url);
        const html=await response.text();
        return {...source,text:extractPageText(html,30000),sourceUrl:response.url||source.url};
      })),
      fetchGdacsTropicalEvents(dateOnly(from),dateOnly(today))
    ]);
    const threat=threatResult.status==='fulfilled'?threatResult.value:{available:false,pageUrl:TROPICAL_SOURCES.pagasaThreat,error:String(threatResult.reason?.message||threatResult.reason)};
    const bulletinSettled=bulletinResults.status==='fulfilled'?bulletinResults.value:[];
    const bulletins=bulletinSettled.map((r,i)=>r.status==='fulfilled'?r.value:{...PAGE_SOURCES[i],text:'',error:String(r.reason?.message||r.reason)});
    const bulletinText=bulletins.map(x=>x.text||'').join('\n');
    const lpaLines=relevantLines(bulletinText).filter(line=>/low pressure|\bLPA\b/i.test(line));
    const cycloneLines=relevantLines(bulletinText).filter(line=>/tropical depression|tropical storm|typhoon|severe tropical/i.test(line));
    const gdacs=gdacsResult.status==='fulfilled'?gdacsResult.value:{available:false,events:[],provider:null,url:null,errors:[String(gdacsResult.reason?.message||gdacsResult.reason)]};
    const classifiedEvents=classifyGdacsEvents(gdacs.events||[],Date.now());
    const lifecycleCounts=classifiedEvents.reduce((counts,event)=>{counts[event.lifecycle]=(counts[event.lifecycle]||0)+1;return counts;},{active:0,recent:0,historical:0,undated:0});
    const data={
      ok:Boolean(threat.available||bulletins.some(x=>x.text)||gdacs.available),checkedAt:new Date().toISOString(),
      lpa:{status:lpaLines.length?'mentioned_in_official_bulletin':'no_lpa_mention_found_in_retrieved_bulletins',lines:lpaLines,
        bulletinSources:bulletins.filter(x=>x.text).map(x=>({title:x.title,url:x.url})),
        interpretation:lpaLines.length?'PAGASA bulletin text contains an LPA reference. Open the official bulletin to confirm its current status.':'No LPA reference was found in the retrieved official bulletin/advisory text. This is not proof that no disturbance exists.'},
      formationOutlook:{...threat,authority:'PAGASA',horizon:'Up to 2 weeks',basis:'PAGASA TC Threat Potential Forecast, based on NCEP-GEFS guidance and the CWB TC-tracking algorithm.'},
      officialCycloneBulletins:{available:bulletins.some(x=>x.text),lines:cycloneLines,bulletins},
      observedOrReportedTracks:{provider:gdacs.provider||'GDACS',available:gdacs.available,events:classifiedEvents,lifecycleCounts,sourceUrl:gdacs.url,error:gdacs.errors?.join(' | ')||null,
        note:'GDACS geometry is reported event geometry where supplied; it is not automatically a forecast track.'},
      modelGuidance:{availableModels:['ECMWF IFS','NOAA GFS','DWD ICON'],note:'Existing direct-GRIB adapters sample requested points. This release does not mislabel point samples as basin-wide circulation detection.'},
      sources:[
        {name:'PAGASA TC Threat Potential Forecast',url:TROPICAL_SOURCES.pagasaThreat,status:threat.available?'available':'unavailable'},
        {name:'PAGASA Tropical Cyclone Bulletins and Advisory',url:'https://www.pagasa.dost.gov.ph/tropical-cyclone-advisory-iframe',status:bulletins.some(x=>x.text)?'available':'unavailable'},
        {name:'GDACS tropical cyclone events',url:gdacs.url||TROPICAL_SOURCES.gdacs,status:gdacs.available?`available · ${gdacs.provider}`:'unavailable'},
        {name:'ECMWF Open Data tropical cyclone trajectories',url:TROPICAL_SOURCES.ecmwfOpenData,status:'documentation'},
        {name:'NOAA NOMADS GFS/GEFS',url:TROPICAL_SOURCES.noaaNomads,status:'documentation'},
        {name:'NOAA IBTrACS historical/provisional tracks',url:TROPICAL_SOURCES.ibtracs,status:'historical_reference'}
      ],
      limitations:['PAGASA bulletins and TC Threat Potential Forecast remain the authoritative Philippine guidance.','GDACS RSS/API geometry is reported event data, not necessarily a forecast track.','Basin-wide low-center/vorticity detection requires gridded model fields and is not claimed by the current point-sampled adapters.']
    };
    return data;
  })();
  try{const data=await tropicalIntelInFlight;tropicalIntelCache={time:Date.now(),data};res.json(data);}
  catch(error){res.status(503).json({ok:false,error:'Tropical disturbance intelligence sources are temporarily unavailable.',detail:error.message});}
  finally{tropicalIntelInFlight=null;}
});

app.get('/api/weather',async(req,res)=>{
  const lat=Number(req.query.lat),lon=Number(req.query.lon);
  if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
  const key=`weather:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  try {
    const params=new URLSearchParams({
      latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',forecast_days:'16',
      current:'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure',
      hourly:'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,showers,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure',
      daily:'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,moon_phase,precipitation_sum,rain_sum,showers_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,et0_fao_evapotranspiration'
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

function validateSeasonalPayload(raw,lat,lon){
  const m=raw?.monthly;
  if(!m||!Array.isArray(m.time)||!m.time.length)throw new Error('The seasonal API did not return a monthly time series.');
  const fields=['precipitation_mean','precipitation_anomaly','temperature_2m_mean','temperature_2m_anomaly'];
  const quality={validMonths:m.time.length,fields:{},warnings:[]};
  for(const field of fields){
    const values=m[field];
    if(!Array.isArray(values)){
      quality.fields[field]={present:false,validCount:0};
      quality.warnings.push(`Missing monthly field: ${field}`);
      continue;
    }
    const validCount=values.filter(v=>v!==null&&v!==''&&Number.isFinite(Number(v))).length;
    quality.fields[field]={present:true,validCount,arrayLength:values.length};
    if(values.length!==m.time.length)quality.warnings.push(`${field} length does not match monthly dates.`);
    if(validCount===0)quality.warnings.push(`${field} contains no valid numeric values.`);
  }
  if(!fields.some(f=>quality.fields[f]?.validCount>0))throw new Error('The seasonal response contains no usable monthly forecast values.');
  return {...raw,quality:{...quality,status:quality.warnings.length?'partial':'validated'},location:{requestedLatitude:lat,requestedLongitude:lon,gridLatitude:Number.isFinite(Number(raw.latitude))?Number(raw.latitude):null,gridLongitude:Number.isFinite(Number(raw.longitude))?Number(raw.longitude):null,timezone:raw.timezone||'Asia/Manila'},model:'ECMWF SEAS5',resolutionKm:36,interpretation:'Area-scale seasonal guidance; not bias-corrected or a precise local forecast.'};
}

app.get('/api/seasonal',async(req,res)=>{
  try {
    const lat=Number(req.query.lat),lon=Number(req.query.lon);
    if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
    // Use native monthly SEAS5 fields. Do not sum daily values or convert missing values to zero.
    const params=new URLSearchParams({
      latitude:String(lat),longitude:String(lon),timezone:'Asia/Manila',
      monthly:'precipitation_mean,precipitation_anomaly,temperature_2m_mean,temperature_2m_anomaly',
      models:'ecmwf_seas5',forecast_days:'215'
    });
    const raw=await cachedFetch(`seasonal:${lat.toFixed(2)}:${lon.toFixed(2)}`,`https://seasonal-api.open-meteo.com/v1/seasonal?${params}`,'seasonal');
    res.json(validateSeasonalPayload(raw,lat,lon));
  } catch(e) {
    res.status(502).json({error:'Seasonal model data is unavailable or failed validation.',detail:e.message,
      note:'No substitute values are generated. Check official PAGASA seasonal outlooks for authoritative guidance.'});
  }
});

// NOAA RONI is the primary ENSO monitoring index. MEI v2 and legacy ONI
// are retrieved independently as supporting/historical context; they are not averaged.
let ensoCache=null, ensoInFlight=null;
const ENSO_SOURCES = {
  roni: 'https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt',
  meiV2: 'https://psl.noaa.gov/data/correlation/meiv2.data',
  oni: 'https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt'
};
async function fetchEnsoText(url) {
  const response=await fetch(url,{headers:{'User-Agent':USER_AGENT,'Accept':'text/plain,*/*'},signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error(`HTTP ${response.status}`);
  const text=await response.text();
  if(text.length>2_000_000)throw new Error('Source response exceeded the 2 MB safety limit.');
  return text;
}
async function getEnso() {
  if(ensoCache && Date.now()-ensoCache.time<TTL.enso)return ensoCache.data;
  if(ensoInFlight)return ensoInFlight;
  ensoInFlight=(async()=>{
    const specs=[
      ['roni',ENSO_SOURCES.roni,parseRoni],
      ['meiV2',ENSO_SOURCES.meiV2,parseMeiV2],
      ['oni',ENSO_SOURCES.oni,parseOni]
    ];
    const settled=await Promise.allSettled(specs.map(async([key,url,parser])=>({key,url,records:parser(await fetchEnsoText(url))})));
    const results={};
    settled.forEach((result,i)=>{
      const [key,url]=specs[i];
      results[key]=result.status==='fulfilled'
        ? {ok:true,url,records:result.value.records,error:null}
        : {ok:false,url,records:[],error:String(result.reason?.message||result.reason||'Unknown source error')};
    });
    const roni=results.roni.ok?results.roni.records:[];
    const mei=results.meiV2.ok?results.meiV2.records:[];
    const oni=results.oni.ok?results.oni.records:[];
    const primary=classifyRoni(roni);
    const now=new Date().toISOString();
    const data={
      source:'NOAA Climate Prediction Center Relative Oceanic Niño Index (RONI)',
      latest:primary.latest||null,
      recent:primary.recent||[],
      signal:primary.signal,
      status:primary.status,
      classification:primary.classification,
      supporting:{
        mei_v2:{source:'NOAA Physical Sciences Laboratory',latest:mei.at(-1)||null,recent:mei.slice(-6),status:results.meiV2.ok?'available':'unavailable',error:results.meiV2.error},
        legacy_oni:{source:'NOAA Climate Prediction Center legacy Oceanic Niño Index',latest:oni.at(-1)||null,recent:oni.slice(-6),status:results.oni.ok?'available':'unavailable',error:results.oni.error}
      },
      sources:Object.entries(results).map(([key,value])=>({id:key,url:value.url,status:value.ok?'available':'unavailable',records:value.records.length,error:value.error})),
      quality:{status:results.roni.ok?'validated':'unavailable',primarySource:'RONI',warnings:results.roni.ok?[]:[`Primary RONI retrieval or validation failed: ${results.roni.error}`]},
      fetchedAt:now,
      caveat:'RONI is NOAA CPC’s official ENSO monitoring index. A warm/cool signal is not by itself an official episode declaration: the index threshold must persist for five consecutive overlapping 3-month seasons. MEI v2 and legacy ONI are supporting context only and are not averaged. This is informational monitoring, not an official PAGASA ENSO advisory.'
    };
    if(results.roni.ok){ensoCache={time:Date.now(),data};return data;}
    if(ensoCache && Date.now()-ensoCache.time<STALE.enso){
      return {...ensoCache.data,stale:true,quality:{...ensoCache.data.quality,status:'stale',warnings:[...ensoCache.data.quality.warnings,'Latest RONI retrieval failed; serving previously validated cached data.']},sourceErrors:data.sources,fetchedAt:ensoCache.data.fetchedAt};
    }
    // Return a useful diagnostic payload rather than an opaque 502 or fabricated neutral state.
    return data;
  })().finally(()=>{ensoInFlight=null;});
  return ensoInFlight;
}
app.get('/api/enso',async(_req,res)=>{
  try {res.json(await getEnso());}
  catch(e){res.status(502).json({error:'ENSO data sources could not be processed.',detail:e.message});}
});

// Direct-source GRIB2 acquisition and point sampling. A model is counted only
// when its official adapter downloads and decodes actual forecast fields.
const os = require('os');
const fs = require('fs/promises');
const crypto = require('crypto');
const GRIB_CACHE = new Map();
const GRIB_TTL = 30 * 60 * 1000;
const CONSENSUS_INFLIGHT = new Map();
const MODEL_TIMEOUT_DEFAULTS = {ecmwf_ifs:180000,noaa_gfs:180000,dwd_icon:300000};
const MODEL_DIAGNOSTIC_VERSION = APP_VERSION;
const DIRECT_MODELS = [
  {id:'ecmwf_ifs',name:'ECMWF IFS',family:'ECMWF',source:'ECMWF Open Data',enabled:true},
  {id:'noaa_gfs',name:'NOAA GFS',family:'NOAA/NCEP',source:'NOAA NOMADS',enabled:true},
  {id:'dwd_icon',name:'DWD ICON Global',family:'DWD',source:'DWD Open Data',enabled:true},
  {id:'jma_gsm',name:'JMA GSM (external; not PAGASA)',family:'JMA',source:'JMA official data service',enabled:false}
];
async function runGribAdapter(model, lat, lon) {
  const key=`grib:${model.id}:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  const hit=GRIB_CACHE.get(key);
  if(hit && Date.now()-hit.time<GRIB_TTL) return {...hit.data,cache:{cached:true,fetchedAt:new Date(hit.time).toISOString()}};
  let stdout='',stderr='';
  const startedAt=Date.now();
  const timeoutEnv=model.id==='ecmwf_ifs'?'ECMWF_ADAPTER_TIMEOUT_MS':model.id==='dwd_icon'?'DWD_ADAPTER_TIMEOUT_MS':'NOAA_ADAPTER_TIMEOUT_MS';
  const timeoutCap=model.id==='dwd_icon'?300000:300000;
  const timeoutMs=Math.max(30000,Math.min(timeoutCap,Number(process.env[timeoutEnv]||MODEL_TIMEOUT_DEFAULTS[model.id]||120000)));
  try {
    ({stdout,stderr}=await execFileAsync(PYTHON_BIN,[
      path.join(__dirname,'scripts','fetch_and_sample.py'),model.id,String(lat),String(lon)
    ],{
      // Keep the dashboard responsive when an upstream model is rate-limited.
      // DWD requires additional time after its multi-file download for native-grid
      // ecCodes extraction; the 300-second cap is bounded and exposed in diagnostics.
      timeout:timeoutMs,
      maxBuffer:4*1024*1024,
      env:{...process.env,TQDM_DISABLE:'1',PYTHONUNBUFFERED:'1',PYTHONFAULTHANDLER:'1'}
    }));
  } catch(error) {
    stdout=error.stdout||''; stderr=error.stderr||error.message||'';
    const processDetail={exitCode:Number.isInteger(error.code)?error.code:null,signal:error.signal||null,killed:Boolean(error.killed),timedOut:Boolean(error.killed&&error.signal==='SIGTERM')};
    stderr=[String(stderr),`[adapter-process] ${JSON.stringify(processDetail)}`].filter(Boolean).join('\n');
  }
  const lines=String(stdout).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  let data=null;
  for(let i=lines.length-1;i>=0;i--) {
    try { data=JSON.parse(lines[i]); break; } catch {}
  }
  if(!data) {
    const detail=[String(stderr).trim(),String(stdout).trim()].filter(Boolean).join(' | ').slice(0,1600);
    const elapsedMs=Date.now()-startedAt;
    const timedOut=Boolean(/timedOut\":true/.test(String(stderr)) || elapsedMs>=timeoutMs-1000);
    const err=new Error(`${model.name} ${timedOut?'timed out':'failed'} after ${(elapsedMs/1000).toFixed(1)}s${detail?`: ${detail}`:''}`);
    err.adapterDiagnostics={elapsedMs,timeoutMs,timedOut};
    throw err;
  }
  if(!data.ok) {const progress=String(stderr||'').trim().slice(-1800);const err=new Error([data.error||'Source adapter failed.',progress].filter(Boolean).join(' | '));err.adapterDiagnostics={elapsedMs:Date.now()-startedAt,timeoutMs,timedOut:false};throw err;}
  if(!Array.isArray(data.daily)||!data.daily.length) {const err=new Error('Source returned no validated daily fields.');err.adapterDiagnostics={elapsedMs:Date.now()-startedAt,timeoutMs,timedOut:false};throw err;}
  const elapsedMs=Date.now()-startedAt;
  GRIB_CACHE.set(key,{time:Date.now(),data});
  return {...data,adapterDiagnostics:{elapsedMs,timeoutMs,timedOut:false},cache:{cached:false,fetchedAt:new Date().toISOString()}};
}
function buildConsensus(results) {
  const byDate=new Map();
  for(const r of results) for(const d of r.daily||[]) {
    if(!byDate.has(d.date)) byDate.set(d.date,{});
    const row=byDate.get(d.date);
    for(const variable of ['temperature_2m_max','temperature_2m_min','precipitation_sum','wind_speed_10m_max']) {
      const v=d[variable];
      if(Number.isFinite(v)) (row[variable]??=[]).push({
        model:r.name,value:v,
        sampleCount:d[variable==='temperature_2m_max'||variable==='temperature_2m_min'?'temperature_sample_count':variable==='precipitation_sum'?'precipitation_interval_count':'wind_sample_count']??null,
        samplingIntervalHours:d.sampling_interval_hours??r.samplingIntervalHours??null
      });
    }
  }
  let sharedVariableCount=0;
  const daily=[...byDate.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,vars])=>{
    const out={date};
    for(const [key,items] of Object.entries(vars)) {
      const values=items.map(x=>x.value).sort((a,b)=>a-b);
      const result={count:values.length,models:items};
      if(values.length>=2) {
        const mean=values.reduce((a,b)=>a+b,0)/values.length;
        result.mean=Number(mean.toFixed(2));
        result.median=Number((values.length%2?values[(values.length-1)/2]:(values[values.length/2-1]+values[values.length/2])/2).toFixed(2));
        result.min=values[0]; result.max=values.at(-1); result.spread=Number((values.at(-1)-values[0]).toFixed(2));
        sharedVariableCount++;
      } else {
        result.consensus=null;
        result.note='Only one model supplied this variable; no consensus calculated.';
      }
      out[key]=result;
    }
    return out;
  });
  return {daily,sharedVariableCount};
}

function assessConsensusQuality(models, daily) {
  const flags=[];
  const perDate=[];
  const thresholds={
    temperature_2m_max:{absolute:2,ratio:Infinity,label:'daily high temperature'},
    temperature_2m_min:{absolute:2,ratio:Infinity,label:'daily low temperature'},
    precipitation_sum:{absolute:5,ratio:2,label:'daily precipitation'},
    wind_speed_10m_max:{absolute:10,ratio:1.75,label:'maximum wind speed'}
  };
  for(const day of daily) {
    const dayFlags=[];
    for(const [key,rule] of Object.entries(thresholds)) {
      const item=day[key];
      if(!item || item.count<2) continue;
      const spread=Number(item.spread)||0;
      const low=Math.max(0,Number(item.min)||0), high=Math.max(0,Number(item.max)||0);
      const ratio=low>0?high/low:(high>0?Infinity:1);
      if(spread>rule.absolute && ratio>rule.ratio) {
        const flag={date:day.date,variable:key,label:rule.label,spread:Number(spread.toFixed(2)),modelRange:[item.min,item.max],severity:key==='precipitation_sum'?'review':'watch'};
        dayFlags.push(flag); flags.push(flag);
      }
    }
    if(dayFlags.length) perDate.push({date:day.date,flags:dayFlags});
  }
  const incompleteDays=[];
  for(const model of models.filter(m=>m.status==='available')) {
    for(const d of model.daily||[]) {
      const temp=Number(d.temperature_sample_count)||0;
      const wind=Number(d.wind_sample_count)||0;
      const rain=Number(d.precipitation_interval_count)||0;
      if(temp<4 || wind<4) incompleteDays.push({model:model.name,date:d.date,temperatureSamples:temp,windSamples:wind,precipitationIntervals:rain,expectedTemperatureAndWindSamples:4});
    }
  }
  const rainSampling=[];
  for(const model of models.filter(m=>m.status==='available')) {
    for(const d of model.daily||[]) {
      rainSampling.push({model:model.name,date:d.date,intervalCount:Number(d.precipitation_interval_count)||0,selectedModes:d.precipitation_selected_modes||{},metadataSignatures:d.precipitation_metadata_signatures||[]});
    }
  }
  const precipitationReview=flags.some(f=>f.variable==='precipitation_sum'&&f.severity==='review');
  const multiModel= daily.some(d=>Object.values(d).some(v=>v&&typeof v==='object'&&v.count>=2));
  const insufficientModelData=!multiModel;
  const hasIncompleteDays=incompleteDays.length>0;
  const qualityStatus=insufficientModelData?'insufficient_model_data':precipitationReview?'review_required':hasIncompleteDays?'incomplete_data':flags.length?'watch':'no_major_disagreement_detected';
  return {
    status:qualityStatus,
    productionReady:multiModel&&!precipitationReview&&!hasIncompleteDays,
    flags, perDate, incompleteDays, precipitationSampling:rainSampling,
    thresholds:{temperatureSpreadC:2,precipitationSpreadMm:5,precipitationModelRatio:2,windSpreadKmh:10,windModelRatio:1.75},
    notes:[
      'Quality flags are screening thresholds, not calibrated forecast-error probabilities.',
      'Precipitation metadata signatures and interval counts are exposed for audit; raw model totals are retained and not silently adjusted.',
      'A large rainfall disagreement requires review before the combined rainfall mean is treated as operational guidance.',
      'Forecast days with fewer than four six-hourly temperature or wind samples are marked incomplete.',
      'Insufficient model data is reported separately; it must not be interpreted as model agreement.',
      'Precipitation aggregation selects one accumulation representation per forecast end step, preferring a six-hour interval over an overlapping cumulative total.'
    ]
  };
}

async function buildConsensusResponse(lat,lon){
  const acquisitionStartedAt=Date.now();
  const acquireOne=async m=>{
    try {const data=await runGribAdapter(m,lat,lon);return {...m,status:'available',daily:data.daily,adapterDiagnostics:data.adapterDiagnostics,run:data.run,decoder:data.decoder,fieldCount:data.fieldCount,samplingIntervalHours:data.samplingIntervalHours,downloadedForecastFiles:data.downloadedForecastFiles,decodedForecastFiles:data.decodedForecastFiles,requestedForecastFiles:data.requestedForecastFiles,missingForecastHours:data.missingForecastHours,coverageComplete:data.coverageComplete,sourceGrid:data.sourceGrid,sourceMirror:data.sourceMirror,sourceFallbacksAttempted:data.sourceFallbacksAttempted,downloadConcurrency:data.downloadConcurrency,downloadFailures:data.downloadFailures,downloadBytes:data.downloadBytes,downloads:data.downloads,downloadTimingsSeconds:data.downloadTimingsSeconds,totalAcquisitionSeconds:data.totalAcquisitionSeconds,runDiscoverySeconds:data.runDiscoverySeconds,stepDiscoverySeconds:data.stepDiscoverySeconds,downloadSeconds:data.downloadSeconds,decodeSeconds:data.decodeSeconds,cache:data.cache};}
    catch(e){return {...m,status:'unavailable',daily:null,error:e.message,adapterDiagnostics:e.adapterDiagnostics||null};}
  };
  // NOAA and ECMWF are acquired first. DWD's many full-grid files are deferred
  // until these smaller adapters finish, preventing DWD network/CPU load from
  // starving the NOAA download process on constrained containers.
  const firstStage=Date.now();
  const fastModels=DIRECT_MODELS.filter(m=>m.enabled&&m.id!=='dwd_icon');
  const fastResults=await Promise.all(fastModels.map(acquireOne));
  const firstStageElapsedMs=Date.now()-firstStage;
  const dwdModel=DIRECT_MODELS.find(m=>m.id==='dwd_icon'&&m.enabled);
  const dwdStarted=Date.now();
  const dwdResult=dwdModel?await acquireOne(dwdModel):null;
  const dwdElapsedMs=Date.now()-dwdStarted;
  const resultById=new Map(fastResults.map(m=>[m.id,m]));
  if(dwdResult)resultById.set(dwdResult.id,dwdResult);
  const models=DIRECT_MODELS.map(m=>{
    const result=m.enabled?(resultById.get(m.id)||{...m,status:'unavailable',daily:null,error:'Model acquisition was not completed.'}):{...m,status:'disabled',daily:null,error:'JMA public GRIB2 access, Philippine coverage and reuse terms are not yet verified.'};
    const daily=Array.isArray(result.daily)?result.daily:[];
    const sampleCounts=daily.map(d=>({date:d.date,temperature:Number(d.temperature_sample_count)||0,wind:Number(d.wind_sample_count)||0,precipitationIntervals:Number(d.precipitation_interval_count)||0}));
    return {...result,diagnostics:{version:MODEL_DIAGNOSTIC_VERSION,checkedAt:new Date().toISOString(),retrievalStatus:result.status,elapsedMs:result.adapterDiagnostics?.elapsedMs??null,timeoutMs:result.adapterDiagnostics?.timeoutMs??null,timedOut:Boolean(result.adapterDiagnostics?.timedOut),run:result.run||null,sourceMirror:result.sourceMirror||null,downloadedFiles:result.downloadedForecastFiles??null,decodedFiles:result.decodedForecastFiles??null,requestedFiles:result.requestedForecastFiles??null,missingForecastHours:result.missingForecastHours??null,coverageComplete:result.coverageComplete??null,fieldCount:result.fieldCount??null,sampleCounts,error:result.status==='available'?null:(result.error||'No additional error detail returned.') }};
  });
  const available=models.filter(m=>m.status==='available');
  const consensus=buildConsensus(available);
  const quality=assessConsensusQuality(models,consensus.daily);
  const enough=consensus.sharedVariableCount>0;
  const productionReady=enough&&quality.productionReady;
  const consensusLabel=!enough?(available.length===1?'Single-model forecast; no consensus':'No validated direct model data'):quality.status==='review_required'?'Multi-model consensus · QA review required':quality.status==='insufficient_model_data'?'Insufficient model data':quality.status==='incomplete_data'?'Multi-model consensus · incomplete data':quality.status==='watch'?'Multi-model consensus · quality watch':'Multi-model consensus';
  return {location:{latitude:lat,longitude:lon,timezone:'Asia/Manila'},acquisitionElapsedMs:Date.now()-acquisitionStartedAt,acquisitionSchedule:{stages:[{name:'ECMWF IFS + NOAA GFS',elapsedMs:firstStageElapsedMs},{name:'DWD ICON',elapsedMs:dwdElapsedMs}],note:'DWD full-grid acquisition starts after ECMWF and NOAA finish to reduce resource contention.'},generatedAt:new Date().toISOString(),gateway:'Direct official-source GRIB2 acquisition; no Open-Meteo consensus gateway',decoder:'ECMWF ecCodes',methodology:'Only downloaded and decoded official-source GRIB2 fields are included. Forecast fields are grouped by Asia/Manila valid date. Temperature extrema are based on six-hourly samples, not hourly-resolution extrema. Precipitation accumulations are de-accumulated by forecast step when GRIB metadata identifies cumulative-from-cycle-start fields. Wind speed is calculated from paired 10 m U/V components. Equal-weight mean and median are emitted only when at least two independent models provide the same variable for the same date.',models,daily:consensus.daily,quality,summary:{requestedModels:models.filter(m=>m.enabled).length,configuredModels:models.length,availableModels:available.length,sharedConsensusVariables:consensus.sharedVariableCount,consensusLabel,minimumModelsForConsensus:2,productionReady,notes:['ECMWF and NOAA adapters use direct official-source GRIB2 acquisition and ecCodes point sampling.','Temperature daily extrema are sampled at six-hour forecast intervals; they are not hourly extrema.','A single model may provide a forecast, but no mean/median consensus is shown unless a second independent model supplies the same date and variable.','Rainfall disagreement is screened and flagged; overlapping cumulative and interval accumulations are not added together.','DWD ICON Global is attempted from the DWD v1 Open Data tree on its native unstructured grid; only successfully downloaded and decoded point samples are included. Per-model diagnostics expose retrieval duration, file coverage, missing forecast hours, sample counts and failure details.','JMA remains disabled pending public-access, coverage and reuse verification.','Open-Meteo → MET Norway remains separate for the primary dashboard.']},attribution:'ECMWF Open Data: CC BY 4.0 attribution required. NOAA NOMADS source attribution and applicable terms apply. JMA remains disabled pending public-access, coverage and reuse verification. DWD source attribution is required under CC BY 4.0.'};
}

app.get('/api/consensus',rateLimit({windowMs:60_000,max:5,message:'Model comparison is resource-intensive. Please wait before requesting another run.'}),async(req,res)=>{
  const lat=Number(req.query.lat),lon=Number(req.query.lon);
  if(!validCoords(lat,lon))return res.status(400).json({error:'Valid latitude and longitude are required.'});
  const key=`${lat.toFixed(2)}:${lon.toFixed(2)}`;
  try {
    let pending=CONSENSUS_INFLIGHT.get(key);
    if(!pending){pending=buildConsensusResponse(lat,lon).finally(()=>CONSENSUS_INFLIGHT.delete(key));CONSENSUS_INFLIGHT.set(key,pending);}
    const payload=await pending;
    res.set('Cache-Control','no-store');
    res.json(payload);
  } catch(error) {
    res.status(500).json({error:'Direct model comparison failed unexpectedly.',detail:String(error.message||error).slice(0,500)});
  }
});

app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,()=>console.log(`CYXHUNTER WEATHER ALERT PH v${APP_VERSION} running on port ${PORT}`));
