const $ = (id) => document.getElementById(id);
const state = { lat:14.5995, lon:120.9842, place:'Metro Manila, Philippines', weather:null, rainDays:7, map:null, marker:null, ncrMap:null, ncrRainLayer:null, tropicalMap:null, tropicalTrackLayer:null, charts:{}, rainRankLayer:null, loadGeneration:0 };

// Keep every visible version label synchronized with the deployed server version.
async function syncAppVersion(){
  const labels=document.querySelectorAll('.app-version');
  try{
    const response=await fetch('/api/health',{cache:'no-store',headers:{'Accept':'application/json'}});
    if(!response.ok)throw new Error(`Health endpoint returned ${response.status}`);
    const health=await response.json();
    if(!health.ok||!health.version)throw new Error('Deployed version is not available');
    const version=`v${health.version}`;
    labels.forEach(label=>{label.textContent=version;label.setAttribute('aria-label',`Application version ${version}`)});
    document.title=`CYXHUNTER WEATHER ALERT PH ${version}`;
  }catch(error){
    // Keep the neutral placeholder rather than displaying a stale hard-coded version.
    labels.forEach(label=>{label.textContent='version unavailable';label.title='Unable to verify the deployed application version'});
  }
}
const fmt = (v, digits=0) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) ? '--' : Number(v).toFixed(digits);
const sum = (arr, n) => (arr || []).slice(0,n).reduce((a,b)=>a+(Number.isFinite(Number(b))?Number(b):0),0);
function estimateHeatIndexC(tempC, humidity){
  const t=Number(tempC), rh=Number(humidity); if(!Number.isFinite(t)||!Number.isFinite(rh)||t<26.7||rh<40)return null;
  const f=t*9/5+32;
  let hi=-42.379+2.04901523*f+10.14333127*rh-0.22475541*f*rh-0.00683783*f*f-0.05481717*rh*rh+0.00122874*f*f*rh+0.00085282*f*rh*rh-0.00000199*f*f*rh*rh;
  if(rh<13&&f>=80&&f<=112)hi-=((13-rh)/4)*Math.sqrt((17-Math.abs(f-95))/17);
  else if(rh>85&&f>=80&&f<=87)hi+=((rh-85)/10)*((87-f)/5);
  return (hi-32)*5/9;
}
const dateLabel = (s, options={month:'short',day:'numeric'}) => new Date(`${s}T12:00:00`).toLocaleDateString('en-PH', options);
const weatherText = code => ({0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Depositing rime fog',51:'Light drizzle',53:'Moderate drizzle',55:'Dense drizzle',61:'Slight rain',63:'Moderate rain',65:'Heavy rain',71:'Slight snow',73:'Moderate snow',75:'Heavy snow',80:'Rain showers',81:'Moderate rain showers',82:'Violent rain showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Thunderstorm with heavy hail'}[code] || 'Variable conditions');
const weatherIcon = code => code===0?'☀':([1,2].includes(code)?'🌤':code===3?'☁':([45,48].includes(code)?'🌫':([51,53,55,61,63,65,80,81,82].includes(code)?'🌧':([95,96,99].includes(code)?'⛈':'🌦'))));
function toast(message){const el=$('toast');el.textContent=message;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),3200)}
async function getJSON(url, options={}){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),options.timeoutMs||270000);
  try{
    const r=await fetch(url,{signal:controller.signal});
    const data=await r.json();
    if(!r.ok)throw new Error([data.error,data.detail].filter(Boolean).join(' — ')||'Data source unavailable');
    return data;
  }catch(error){
    if(error.name==='AbortError')throw new Error('Model comparison timed out while waiting for official forecast sources. Refresh to try again; the regular weather forecast remains available.');
    throw error;
  }finally{clearTimeout(timeout);}
}
function setPlace(name,lat,lon){state.loadGeneration++;state.place=name;state.lat=lat;state.lon=lon;$('placeName').textContent=name;$('coordsLabel').textContent=`${Math.abs(lat).toFixed(4)}° ${lat>=0?'N':'S'} · ${Math.abs(lon).toFixed(4)}° ${lon>=0?'E':'W'}`;if(state.marker)state.marker.setLatLng([lat,lon]);if(state.map)state.map.setView([lat,lon],8);loadAll()}
async function loadAll(){
  const generation=++state.loadGeneration;
  const requestLat=state.lat,requestLon=state.lon,requestPlace=state.place;
  $('refreshBtn').disabled=true;$('refreshBtn').innerHTML='↻ <span>Loading…</span>';$('updatedAt').textContent='Updating…';
  try{
    const [weatherResult,ensoResult]=await Promise.allSettled([
      getJSON(`/api/weather?lat=${requestLat}&lon=${requestLon}`),
      getJSON('/api/enso')
    ]);
    if(generation!==state.loadGeneration)return;
    if(weatherResult.status==='fulfilled'){
      const weather=weatherResult.value;state.weather=weather;renderWeather(weather);renderShareGraphic();
      if(weather._meta?.stale){
        $('updatedAt').textContent='Showing cached weather · '+(weather._meta.provider||'Weather source')+' · '+new Date(weather._meta.fetchedAt).toLocaleString('en-PH');
        toast('Weather provider is temporarily limiting requests. Showing the last saved forecast.');
      }else{
        $('updatedAt').textContent='Updated '+new Date(weather._meta?.fetchedAt||Date.now()).toLocaleTimeString('en-PH',{hour:'2-digit',minute:'2-digit'})+' · '+(weather._meta?.provider||'Open-Meteo')+(weather._meta?.fallback?' (backup)':'')+(weather._meta?.cached?' · cached':'');
      }
    }else{
      toast(weatherResult.reason.message);$('updatedAt').textContent='Weather update unavailable';
      $('shareStatus').textContent='A share graphic needs a valid weather forecast. Try refreshing later.';
    }
    if(ensoResult.status==='fulfilled')renderEnso(ensoResult.value);
    else renderEnso({error:ensoResult.reason.message});
    loadSeasonal(generation,requestLat,requestLon,requestPlace);
    loadConsensus(generation,requestLat,requestLon);
  }catch(error){toast(error.message||'Weather dashboard update failed.');}
  finally{
    if(generation===state.loadGeneration){$('refreshBtn').disabled=false;$('refreshBtn').innerHTML='↻ <span>Refresh data</span>';}
  }
}

function roundedRect(ctx,x,y,w,h,r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
function wrapCanvasText(ctx,text,x,y,maxWidth,lineHeight,maxLines=3){
  const words=String(text||'').split(/\s+/);let line='',lines=0;
  for(const word of words){const test=line?line+' '+word:word;if(ctx.measureText(test).width>maxWidth&&line){ctx.fillText(line,x,y+lines*lineHeight);line=word;lines++;if(lines>=maxLines)return;}else line=test;}
  if(line&&lines<maxLines)ctx.fillText(line,x,y+lines*lineHeight);
}
function finiteNumber(value){return value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));}
function forecastTotal(values,count){if(!Array.isArray(values))return null;const selected=values.slice(0,count).filter(finiteNumber);return selected.length?selected.reduce((total,value)=>total+Number(value),0):null;}
function displayMetric(value,digits=0,suffix=''){return finiteNumber(value)?`${Number(value).toFixed(digits)}${suffix}`:'Unavailable';}
function buildWeatherCaption(){
 const d=state.weather,c=d?.current,day=d?.daily;if(!c||!day)return '';
 const place=state.place||'Selected Philippine location',condition=weatherText(c.weather_code),temp=finiteNumber(c.temperature_2m)?`${Math.round(Number(c.temperature_2m))}°C`:'temperature unavailable';
 const rain24=forecastTotal(day.precipitation_sum,1),rain72=forecastTotal(day.precipitation_sum,3),rain7=forecastTotal(day.precipitation_sum,7),high=day.temperature_2m_max?.[0],low=day.temperature_2m_min?.[0];
 const provider=d._meta?.provider||'weather provider',fetched=d._meta?.fetchedAt?new Date(d._meta.fetchedAt):new Date(),updated=fetched.toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'});
 const rainLine=(label,value)=>`${label}: ${finiteNumber(value)?`${Number(value).toFixed(1)} mm`:'unavailable'}`;
 return `🌦️ WEATHER UPDATE: ${place}\n\nCurrent condition: ${condition}, ${temp}.\n${finiteNumber(high)&&finiteNumber(low)?`Today's forecast range: ${Math.round(Number(low))}°C–${Math.round(Number(high))}°C.`:'Today’s temperature range is unavailable.'}\n${rainLine('Rainfall next 24 hours',rain24)} · ${rainLine('next 72 hours',rain72)} · ${rainLine('next 7 days',rain7)}.\n\nSource: ${provider}\nUpdated: ${updated} Philippine Time\n\nThis is an informational model-based forecast, not an official warning. Check PAGASA for official weather advisories and follow local authorities.\n\n#CYXHUNTERWeather #WeatherUpdate #Philippines`;
}
function renderShareGraphic(){
 const canvas=$('weatherShareCanvas'),d=state.weather;if(!canvas||!d?.current||!d?.daily)return;
 const ctx=canvas.getContext('2d'),c=d.current,day=d.daily,rain24=forecastTotal(day.precipitation_sum,1),rain72=forecastTotal(day.precipitation_sum,3),rain7=forecastTotal(day.precipitation_sum,7),hi=day.temperature_2m_max?.[0],lo=day.temperature_2m_min?.[0];
 const place=state.place||'Selected Philippine location',provider=d._meta?.provider||'Weather provider',fetched=d._meta?.fetchedAt?new Date(d._meta.fetchedAt):new Date(),dateText=fetched.toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}),heatIndex=estimateHeatIndexC(c.temperature_2m,c.relative_humidity_2m);
 const feelsLike=finiteNumber(c.apparent_temperature)?{label:'FEELS LIKE',value:`${Math.round(Number(c.apparent_temperature))}°C`}:(heatIndex!==null?{label:'EST. HEAT INDEX',value:`${Math.round(heatIndex)}°C`}:null);
 const stats=[['HUMIDITY',displayMetric(c.relative_humidity_2m,0,'%')],['WIND',displayMetric(c.wind_speed_10m,0,' km/h')],['WIND GUST',displayMetric(c.wind_gusts_10m,0,' km/h')],['PRESSURE',displayMetric(c.surface_pressure,0,' hPa')]].filter(item=>item[1]!=='Unavailable');
 const gradient=ctx.createLinearGradient(0,0,1080,1920);gradient.addColorStop(0,'#071426');gradient.addColorStop(.55,'#103b5d');gradient.addColorStop(1,'#071426');ctx.fillStyle=gradient;ctx.fillRect(0,0,1080,1920);
 ctx.fillStyle='rgba(91,204,245,.12)';ctx.beginPath();ctx.arc(930,230,270,0,Math.PI*2);ctx.fill();ctx.fillStyle='rgba(91,204,245,.08)';ctx.beginPath();ctx.arc(80,1640,340,0,Math.PI*2);ctx.fill();
 ctx.fillStyle='#77dcff';ctx.font='700 34px Arial';ctx.fillText('CYXHUNTER WEATHER PULSE',72,105);ctx.fillStyle='#a9c8dd';ctx.font='500 22px Arial';ctx.fillText('PHILIPPINES WEATHER INTELLIGENCE',72,148);
 ctx.fillStyle='#fff';ctx.font='700 54px Arial';wrapCanvasText(ctx,place,72,260,900,65,2);ctx.fillStyle='#b8d5e8';ctx.font='500 25px Arial';ctx.fillText('LOCAL WEATHER UPDATE',72,370);
 roundedRect(ctx,64,420,952,490,34);ctx.fillStyle='rgba(255,255,255,.09)';ctx.fill();ctx.strokeStyle='rgba(143,218,247,.25)';ctx.lineWidth=2;ctx.stroke();ctx.fillStyle='#fff';ctx.font='700 142px Arial';ctx.fillText(finiteNumber(c.temperature_2m)?`${Math.round(Number(c.temperature_2m))}°`:'N/A',105,610);ctx.fillStyle='#8de0ff';ctx.font='600 34px Arial';ctx.fillText(weatherText(c.weather_code).toUpperCase(),110,675);
 if(feelsLike){ctx.fillStyle='#d4e8f5';ctx.font='500 25px Arial';ctx.fillText(`${feelsLike.label}: ${feelsLike.value}`,110,730);}const statStart=feelsLike?800:760;
 stats.forEach((item,i)=>{const x=110+(i%2)*440,y=statStart+Math.floor(i/2)*62;ctx.fillStyle='#9bbbd0';ctx.font='600 17px Arial';ctx.fillText(item[0],x,y);ctx.fillStyle='#fff';ctx.font='700 26px Arial';ctx.fillText(item[1],x,y+31);});
 ctx.fillStyle='#fff';ctx.font='700 34px Arial';ctx.fillText('RAINFALL OUTLOOK',72,1010);
 [['NEXT 24 HOURS',rain24],['NEXT 72 HOURS',rain72],['NEXT 7 DAYS',rain7]].forEach((item,i)=>{const x=64+i*324;roundedRect(ctx,x,1050,300,190,22);ctx.fillStyle='rgba(255,255,255,.09)';ctx.fill();ctx.fillStyle='#9ecce4';ctx.font='600 17px Arial';ctx.fillText(item[0],x+22,1095);ctx.fillStyle='#fff';ctx.font='700 42px Arial';ctx.fillText(finiteNumber(item[1])?`${Number(item[1]).toFixed(1)} mm`:'N/A',x+22,1165);});
 const forecastDate=day.time?.[0]?dateLabel(day.time[0],{month:'short',day:'numeric',year:'numeric'}):'FORECAST DATE UNAVAILABLE';ctx.fillStyle='#fff';ctx.font='700 32px Arial';ctx.fillText(`TEMPERATURE · ${forecastDate.toUpperCase()}`,72,1345);ctx.fillStyle='#ffbd82';ctx.font='700 52px Arial';ctx.fillText(`HIGH ${finiteNumber(hi)?`${Math.round(Number(hi))}°C`:'N/A'}`,72,1425);ctx.fillStyle='#8bd9ff';ctx.fillText(`LOW ${finiteNumber(lo)?`${Math.round(Number(lo))}°C`:'N/A'}`,550,1425);
 ctx.fillStyle='#b8d5e8';ctx.font='500 22px Arial';ctx.fillText(`Source: ${provider}`,72,1585);ctx.fillText(`Updated: ${dateText} · Philippine Time`,72,1625);ctx.fillStyle='#fff';ctx.font='700 25px Arial';ctx.fillText('Know the weather. Prepare ahead. Share responsibly.',72,1740);ctx.fillStyle='#91aec3';ctx.font='500 18px Arial';wrapCanvasText(ctx,'Informational model-based forecast, not an official warning. Check PAGASA for official advisories.',72,1800,900,28,2);ctx.fillStyle='#67c9ef';ctx.font='700 20px Arial';ctx.fillText('CYXHUNTER WEATHER ALERT PH',72,1880);
 const caption=buildWeatherCaption();if($('weatherCaption')){const captionField=$('weatherCaption');captionField.value=caption;captionField.style.height='auto';captionField.style.height=`${Math.min(captionField.scrollHeight,260)}px`;captionField.scrollTop=0;captionField.setSelectionRange(0,0);}if($('copyWeatherCaptionBtn'))$('copyWeatherCaptionBtn').disabled=!caption;$('shareStatus').textContent=`Graphic and caption ready · ${provider} · ${dateText}`;$('generateShareBtn').disabled=false;$('shareWeatherBtn').disabled=false;$('downloadWeatherBtn').disabled=false;
}
async function copyWeatherCaption(){const caption=$('weatherCaption')?.value;if(!caption)return toast('Generate a weather report first.');try{await navigator.clipboard.writeText(caption);toast('Facebook caption copied.');}catch(error){const field=$('weatherCaption');field.focus();field.scrollTop=0;field.setSelectionRange(0,field.value.length);toast('Select and copy the caption manually.');}}
function downloadShareGraphic(){const canvas=$('weatherShareCanvas');if(!canvas||!state.weather)return;const link=document.createElement('a');link.download=`cyxhunter-weather-${(state.place||'philippines').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}.png`;link.href=canvas.toDataURL('image/png');link.click();}
async function shareWeatherGraphic(){const canvas=$('weatherShareCanvas');if(!canvas||!state.weather)return;canvas.toBlob(async blob=>{if(!blob)return toast('Could not create the weather graphic.');const file=new File([blob],'cyxhunter-weather-update.png',{type:'image/png'});try{if(navigator.canShare?.({files:[file]})&&navigator.share){await navigator.share({title:`Weather update: ${state.place}`,text:'Local weather outlook from CYXHUNTER WEATHER ALERT PH.',files:[file]});}else{downloadShareGraphic();toast('Image downloaded. You can attach it to your Facebook post.');}}catch(error){if(error.name!=='AbortError')toast('Sharing is unavailable. Download the PNG instead.');}},'image/png');}

function escapeHtml(value=''){
  return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function solarEvent(dateStr,lat,lon,isSunrise){
  const date=new Date(`${dateStr}T12:00:00Z`);if(!Number.isFinite(date.getTime()))return null;
  const n=Math.floor((Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())-Date.UTC(date.getUTCFullYear(),0,0))/86400000);
  const lngHour=lon/15,t=n+((isSunrise?6:18)-lngHour)/24;
  const M=(0.9856*t)-3.289;
  let L=M+(1.916*Math.sin(M*Math.PI/180))+(0.020*Math.sin(2*M*Math.PI/180))+282.634;L=(L+360)%360;
  let RA=Math.atan(0.91764*Math.tan(L*Math.PI/180))*180/Math.PI;RA=(RA+360)%360;RA+=(Math.floor(L/90)*90-Math.floor(RA/90)*90);RA/=15;
  const sinDec=0.39782*Math.sin(L*Math.PI/180),cosDec=Math.cos(Math.asin(sinDec));
  const cosH=(Math.cos(90.833*Math.PI/180)-(sinDec*Math.sin(lat*Math.PI/180)))/(cosDec*Math.cos(lat*Math.PI/180));
  if(cosH>1||cosH< -1)return null;
  const H=(isSunrise?360-Math.acos(cosH)*180/Math.PI:Math.acos(cosH)*180/Math.PI)/15;
  const localMean=H+RA-(0.06571*t)-6.622;let utcHours=(localMean-lngHour+24)%24;
  const out=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())+utcHours*3600000);
  return out;
}
function moonInfo(dateStr,provided){
  let phase=Number(provided);
  if(!Number.isFinite(phase)||phase<0||phase>1){
    const d=new Date(`${dateStr}T12:00:00Z`);const synodic=29.530588853;const epoch=Date.UTC(2000,0,6,18,14);phase=(((d.getTime()-epoch)/86400000)%synodic+synodic)%synodic/synodic;
  }
  const illumination=(1-Math.cos(2*Math.PI*phase))/2;
  const names=['New Moon','Waxing Crescent','First Quarter','Waxing Gibbous','Full Moon','Waning Gibbous','Last Quarter','Waning Crescent'];
  const index=Math.floor((phase*8+0.5)%8);const icons=['🌑','🌒','🌓','🌔','🌕','🌖','🌗','🌘'];
  return {phase,name:names[index],icon:icons[index],illumination};
}

// Lightweight lunar ephemeris: geocentric lunar coordinates with local horizon crossing search.
const RAD=Math.PI/180, DAY=86400000, SYNODIC=29.530588853, NEW_MOON_EPOCH=Date.UTC(2000,0,6,18,14);
function lunarPhaseAt(date){return (((date.getTime()-NEW_MOON_EPOCH)/DAY%SYNODIC)+SYNODIC)%SYNODIC/SYNODIC;}
function moonAlt(date,lat,lon){
  const days=(date.getTime()-Date.UTC(2000,0,1,12))/DAY;
  const L=(218.316+13.176396*days)*RAD,M=(134.963+13.064993*days)*RAD,F=(93.272+13.229350*days)*RAD,e=23.4397*RAD;
  const l=L+6.289*RAD*Math.sin(M),b=5.128*RAD*Math.sin(F);
  const ra=Math.atan2(Math.sin(l)*Math.cos(e)-Math.tan(b)*Math.sin(e),Math.cos(l));
  const dec=Math.asin(Math.sin(b)*Math.cos(e)+Math.cos(b)*Math.sin(e)*Math.sin(l));
  const jd=date.getTime()/DAY+2440587.5,T=(jd-2451545)/36525;
  let gmst=280.46061837+360.98564736629*(jd-2451545)+0.000387933*T*T-T*T*T/38710000;gmst=((gmst%360)+360)%360;
  const H=((gmst+lon)*RAD-ra+Math.PI*3)%(2*Math.PI)-Math.PI;
  return Math.asin(Math.sin(lat*RAD)*Math.sin(dec)+Math.cos(lat*RAD)*Math.cos(dec)*Math.cos(H))/RAD;
}
function moonRiseSet(dateStr,lat,lon){
  const start=new Date(`${dateStr}T00:00:00+08:00`),end=new Date(start.getTime()+DAY),step=5*60000;let prevT=start,prev=moonAlt(start,lat,lon)-0.125,rise=null,set=null;
  for(let t=start.getTime()+step;t<=end.getTime();t+=step){const curT=new Date(t),cur=moonAlt(curT,lat,lon)-0.125;if((prev<=0&&cur>0)||(prev>=0&&cur<0)){let lo=prevT.getTime(),hi=t;for(let i=0;i<18;i++){const mid=(lo+hi)/2,v=moonAlt(new Date(mid),lat,lon)-0.125;if((prev<=0&&v>0)||(prev>=0&&v<0))hi=mid;else lo=mid;}const event=new Date((lo+hi)/2);if(cur>prev&&!rise)rise=event;else if(cur<prev&&!set)set=event;}prev=cur;prevT=curT;}return {rise,set};
}
function fmtLocalTime(d){return d?new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hour12:true}).format(d):'No horizon crossing';}
async function loadAuthoritativeLunar(date,lat,lon){
  const url=`/api/astronomy?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&date=${encodeURIComponent(date)}`;
  const data=await getJSON(url,{timeoutMs:20000});
  if(!data.ok)throw new Error(data.error||'Astronomical source unavailable');
  const parseLocal=(value)=>{
    if(!value||String(value).toLowerCase()==='null')return null;
    const match=String(value).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);if(!match)return null;
    let hour=Number(match[1]);const minute=Number(match[2]),ampm=match[3]?.toUpperCase();
    if(ampm){if(hour===12)hour=0;if(ampm==='PM')hour+=12;}
    if(hour>23||minute>59)return null;
    const dt=new Date(`${date}T00:00:00+08:00`);dt.setHours(hour,minute,0,0);return dt;
  };
  const phaseIcons={'New Moon':'🌑','First Quarter':'🌓','Full Moon':'🌕','Last Quarter':'🌗'};
  const phaseDates=(data.phases||[]).map(x=>({name:x.name,icon:phaseIcons[x.name]||'🌙',date:new Date(`${x.date}T${x.timeUTC||'00:00'}:00Z`)}));
  return {...data,rise:parseLocal(data.moonrise),set:parseLocal(data.moonset),phaseDates};
}
function nextLunarEvents(){
 const labels=[['New Moon',0,'🌑'],['First Quarter',.25,'🌓'],['Full Moon',.5,'🌕'],['Last Quarter',.75,'🌗']],now=new Date(),out=[];
 for(let h=0;h<36*24&&out.length<4;h++){const d=new Date(now.getTime()+h*3600000),p=lunarPhaseAt(d);for(const [name,target,icon] of labels){const prev=lunarPhaseAt(new Date(d.getTime()-3600000));if(Math.abs(((p-target+.5+1)%1)-.5)<(1/SYNODIC/24*1.2)&&Math.abs(((prev-target+.5+1)%1)-.5)>(1/SYNODIC/24*1.2)){out.push({name,icon,date:d});}}}
 return out;
}

function renderSky(day){
  const date=(day.time||[])[0]||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const suppliedRise=day.sunrise?.[0],suppliedSet=day.sunset?.[0];
  const rise=suppliedRise?new Date(suppliedRise):solarEvent(date,state.lat,state.lon,true);
  const set=suppliedSet?new Date(suppliedSet):solarEvent(date,state.lat,state.lon,false);
  const timeOpts={timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hour12:true};
  $('sunriseTime').textContent=rise&&!Number.isNaN(rise.getTime())?new Intl.DateTimeFormat('en-PH',timeOpts).format(rise):'Unavailable';
  $('sunsetTime').textContent=set&&!Number.isNaN(set.getTime())?new Intl.DateTimeFormat('en-PH',timeOpts).format(set):'Unavailable';
  const dateText=new Date(`${date}T12:00:00`).toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric'});
  $('sunriseDate').textContent=dateText;$('sunsetDate').textContent=dateText;
  const moon=moonInfo(date,day.moon_phase?.[0]);$('moonVisual').textContent=moon.icon;$('moonPhaseName').textContent=moon.name;$('moonIllumination').textContent=`${Math.round(moon.illumination*100)}% illuminated · estimated`;
  $('moonriseTime').textContent='Checking USNO…';$('moonsetTime').textContent='Checking USNO…';$('moonriseDate').textContent=dateText+' · PST';$('moonsetDate').textContent=dateText+' · PST';
  const requestLat=state.lat,requestLon=state.lon,requestPlace=state.place;
  loadAuthoritativeLunar(date,requestLat,requestLon).then(authority=>{
    if(requestLat!==state.lat||requestLon!==state.lon)return;
    $('moonriseTime').textContent=fmtLocalTime(authority.rise);$('moonsetTime').textContent=fmtLocalTime(authority.set);
    if(authority.moonPhase){$('moonPhaseName').textContent=authority.moonPhase;$('moonVisual').textContent=({'New Moon':'🌑','Waxing Crescent':'🌒','First Quarter':'🌓','Waxing Gibbous':'🌔','Full Moon':'🌕','Waning Gibbous':'🌖','Last Quarter':'🌗','Waning Crescent':'🌘'}[authority.moonPhase]||'🌙');}
    if(Number.isFinite(authority.illuminationFraction))$('moonIllumination').textContent=`${(authority.illuminationFraction*100).toFixed(1)}% illuminated at local noon`;
    const events=authority.phaseDates||[];$('lunarEvents').innerHTML=events.length?events.map(x=>`<div class="lunar-event"><span class="phase-icon">${x.icon}</span><b>${x.name}</b><small>${new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(x.date)}</small></div>`).join(''):'<span>Upcoming phase dates unavailable.</span>';
    $('skyNote').textContent=`SOURCE: US Naval Observatory · API verified ${authority._meta?.retrievedAt?new Date(authority._meta.retrievedAt).toLocaleString('en-PH'):''}. Astronomical data for ${dateText} at ${requestPlace}. Illumination is stated at local noon; rise/set can vary with local terrain and atmospheric conditions. Times shown in Philippine Standard Time.`;
  }).catch(error=>{
    if(requestLat!==state.lat||requestLon!==state.lon)return;
    const lunar=moonRiseSet(date,requestLat,requestLon);$('moonriseTime').textContent=fmtLocalTime(lunar.rise)+' · estimated';$('moonsetTime').textContent=fmtLocalTime(lunar.set)+' · estimated';
    $('moonIllumination').textContent=`${Math.round(moon.illumination*100)}% illuminated · estimated`;
    const events=nextLunarEvents();$('lunarEvents').innerHTML=events.length?events.map(x=>`<div class="lunar-event"><span class="phase-icon">${x.icon}</span><b>${x.name}</b><small>${new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(x.date)}</small></div>`).join(''):'<span>Upcoming phase dates unavailable.</span>';
    $('skyNote').textContent=`SOURCE: LOCAL ESTIMATE · USNO API unavailable (${error.message}). Moonrise, moonset, illumination and lunar phases are estimated; do not treat these values as authoritative.`;
  });
  if(rise&&set&&!Number.isNaN(rise.getTime())&&!Number.isNaN(set.getTime())){let mins=Math.round((set-rise)/60000);if(mins<0)mins+=1440;$('daylightDuration').textContent=`${Math.floor(mins/60)} h ${mins%60} m`;}else $('daylightDuration').textContent='Unavailable';
  const events=nextLunarEvents();$('lunarEvents').innerHTML=events.length?events.map(x=>`<div class="lunar-event"><span class="phase-icon">${x.icon}</span><b>${x.name}</b><small>${new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(x.date)}</small></div>`).join(''):'<span>Upcoming phase dates unavailable.</span>';
  $('skyNote').textContent=`Astronomical estimates for ${dateText} at ${state.place}. Sunrise/sunset ${suppliedRise&&suppliedSet?'from forecast provider':'calculated from coordinates'}; moon phase calculated from the lunar cycle. Moonrise/moonset are estimated using lunar position and a local horizon search; local terrain and atmospheric refraction can shift observed times. All times shown in Philippine Standard Time.`;
}
function windCompass(degrees){const directions=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];return directions[Math.round((((degrees%360)+360)%360)/22.5)%16]}
function renderWeather(d){const c=d.current||{},day=d.daily||{};renderSky(day);const t=day.time||[],p=day.precipitation_sum||[],max=day.temperature_2m_max||[],min=day.temperature_2m_min||[],feel=day.apparent_temperature_max||[];const rain24=sum(p,1),rain72=sum(p,3),rain7=sum(p,7),rain15=sum(p,15);const hi=estimateHeatIndexC(c.temperature_2m,c.relative_humidity_2m);$('heatIndex').textContent=hi===null?(Number(c.temperature_2m)<26.7?'Not applicable':'Unavailable'):fmt(hi,1)+'°C';$('forecastCoverage').textContent=`${t.length}-day forecast available · ${d._meta?.provider||'Weather provider'}${d._meta?.fallback?' backup':''}${d._meta?.stale?' · cached/stale':''}`;$('tempChartTitle').textContent=`${t.length}-day temperature trend`;$('currentTemp').textContent=fmt(c.temperature_2m);$('feelsLike').textContent=fmt(c.apparent_temperature)+'°C';$('humidity').textContent=fmt(c.relative_humidity_2m)+'%';$('wind').textContent=fmt(c.wind_speed_10m)+' km/h';$('pressureNow').textContent=fmt(c.surface_pressure,1)+' hPa';$('windDirectionNow').textContent=Number.isFinite(Number(c.wind_direction_10m))?`${Math.round(Number(c.wind_direction_10m))}° ${windCompass(Number(c.wind_direction_10m))}`:'Unavailable';$('windGustNow').textContent=fmt(c.wind_gusts_10m)+' km/h';$('rainNow').textContent=fmt(c.precipitation,1)+' mm';$('weatherIcon').textContent=weatherIcon(c.weather_code);$('currentCondition').textContent=weatherText(c.weather_code);$('currentDate').textContent=new Date(c.time||Date.now()).toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric'});$('todayMax').textContent=fmt(max[0])+'°';$('todayMin').textContent=fmt(min[0])+'°';$('todayFeels').textContent=fmt(feel[0])+'°C';$('rainChance').textContent=fmt((day.precipitation_probability_max||[])[0])+'%';$('et0').textContent=fmt((day.et0_fao_evapotranspiration||[])[0],1)+' mm';$('rain24').textContent=fmt(rain24,1)+' mm';$('rain72').textContent=fmt(rain72,1)+' mm';$('rain7').textContent=fmt(rain7,1);$('rain15').textContent=fmt(rain15,1)+' mm';$('rainProgress').style.width=Math.min(100,rain7/200*100)+'%';renderAccum(p);renderRainChart(t,p);renderTempChart(t,max,min);if(state.marker)state.marker.bindPopup(`<b>${state.place}</b><br>${fmt(c.temperature_2m)}°C · ${weatherText(c.weather_code)}<br>7-day rainfall: ${fmt(rain7,1)} mm`);}
function renderAccum(p){const labels=[['24 hours',1],['72 hours',3],['5 days',5],['7 days',7],['10 days',10],['15 days',15]];const values=labels.map(([label,n])=>({label,n,value:p.length>=n?sum(p,n):null}));const max=Math.max(1,...values.map(x=>x.value??0));$('accumRows').innerHTML=values.map(({label,value})=>`<div class="accum-item"><span>${label}</span><div class="bar-track"><i style="width:${value===null?0:Math.max(0,value/max*100)}%"></i></div><b>${value===null?'Unavailable':fmt(value,1)+' mm'}</b></div>`).join('')}
function chartBase(){return {responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:'#9bb1c9',font:{size:10},usePointStyle:true,boxWidth:7}},tooltip:{backgroundColor:'#07182a',borderColor:'#315575',borderWidth:1,titleColor:'#fff',bodyColor:'#d8e8f7'}},scales:{x:{ticks:{color:'#829bb5',font:{size:9},maxRotation:0},grid:{display:false}},y:{ticks:{color:'#829bb5',font:{size:9}},grid:{color:'rgba(140,170,200,.10)'}}}}}
function setChart(id,config){if(state.charts[id])state.charts[id].destroy();state.charts[id]=new Chart($(id),config)}
function renderRainChart(dates,vals){const n=state.rainDays;const cfg=chartBase();cfg.plugins.legend.display=false;cfg.scales.y.beginAtZero=true;cfg.scales.y.title={display:true,text:'Rainfall (mm)',color:'#91a7c0',font:{size:9}};setChart('rainChart',{type:'bar',data:{labels:dates.slice(0,n).map(dateLabel),datasets:[{label:'Daily precipitation',data:vals.slice(0,n),backgroundColor:'rgba(62,177,235,.72)',borderColor:'#56c8f3',borderWidth:1,borderRadius:5,maxBarThickness:30}]},options:cfg})}
function renderTempChart(dates,high,low){const cfg=chartBase();cfg.scales.y.title={display:true,text:'Temperature (°C)',color:'#91a7c0',font:{size:9}};setChart('tempChart',{type:'line',data:{labels:dates.map(dateLabel),datasets:[{label:'Daily high',data:high,borderColor:'#ffad63',backgroundColor:'rgba(255,173,99,.1)',tension:.32,pointRadius:2,fill:false},{label:'Daily low',data:low,borderColor:'#54bce9',backgroundColor:'rgba(84,188,233,.1)',tension:.32,pointRadius:2,fill:false}]},options:cfg})}
function renderEnso(d){if(d.error){$('ensoSignal').textContent='ENSO data unavailable';$('oniValue').textContent='--';$('oniPeriod').textContent='No verified RONI season';$('ensoSupporting').textContent='Supporting indicators unavailable.';$('ensoNote').textContent=d.error;return}const v=d.latest?.value;$('ensoSignal').textContent=Number.isFinite(v)?(d.signal||'ENSO signal unavailable'):'ENSO data unavailable';$('oniValue').textContent=Number.isFinite(v)?(v>0?'+':'')+v.toFixed(2):'--';$('oniPeriod').textContent=d.latest?`${d.latest.period} · ${d.latest.year} (latest NOAA RONI season)`:'No verified RONI season available';const mei=d.supporting?.mei_v2?.latest,oni=d.supporting?.legacy_oni?.latest;const fmtIndex=x=>x&&Number.isFinite(x.value)?`${x.index} ${x.period} ${x.year}: ${x.value>0?'+':''}${x.value.toFixed(2)}`:'unavailable';$('ensoSupporting').textContent=`Supporting indicators · ${fmtIndex(mei)} · Legacy ${fmtIndex(oni)}. These indices are not averaged.`;$('ensoNote').textContent=(d.caveat||'')+(d.fetchedAt?` Retrieved: ${new Date(d.fetchedAt).toLocaleString('en-PH')}.`:'')+(d.stale?' Showing previously validated cached RONI data.':'')+(d.quality?.warnings?.length?` Quality warning: ${d.quality.warnings.join('; ')}`:'')}
async function loadSeasonal(generation=state.loadGeneration,requestLat=state.lat,requestLon=state.lon,requestPlace=state.place){
  const note=$('seasonNote');
  try{
    const d=await getJSON(`/api/seasonal?lat=${requestLat}&lon=${requestLon}`);
    if(generation!==state.loadGeneration)return;
    const m=d.monthly||{},times=Array.isArray(m.time)?m.time:[];
    const rain=Array.isArray(m.precipitation_mean)?m.precipitation_mean:[];
    const rainAnom=Array.isArray(m.precipitation_anomaly)?m.precipitation_anomaly:[];
    const temps=Array.isArray(m.temperature_2m_mean)?m.temperature_2m_mean:[];
    const tempAnom=Array.isArray(m.temperature_2m_anomaly)?m.temperature_2m_anomaly:[];
    if(!times.length)throw new Error('No monthly forecast dates were returned.');
    const valid=(v)=>v!==null&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
    const rows=times.map((date,i)=>{
      const r=valid(rain[i]),ra=valid(rainAnom[i]),t=valid(temps[i]),ta=valid(tempAnom[i]);
      return {date,rain:r,rainAnom:ra,rainNormal:r!==null&&ra!==null?r-ra:null,temp:t,tempAnom:ta,tempNormal:t!==null&&ta!==null?t-ta:null};
    });
    const labels=rows.map(x=>new Date(x.date+'T12:00:00').toLocaleDateString('en-PH',{month:'short',year:'2-digit'}));
    const cfg=chartBase();cfg.scales.y.title={display:true,text:'Monthly precipitation (mm)',color:'#91a7c0',font:{size:9}};
    setChart('seasonChart',{type:'bar',data:{labels,datasets:[
      {type:'bar',label:'Forecast rainfall (mm)',data:rows.map(x=>x.rain),backgroundColor:'rgba(57,161,222,.55)',borderColor:'#39a1de',borderWidth:1,borderRadius:4,yAxisID:'y'},
      {type:'line',label:'Model climatology (mm)',data:rows.map(x=>x.rainNormal),borderColor:'#a9c4df',backgroundColor:'#a9c4df',borderDash:[5,4],tension:.2,pointRadius:2,yAxisID:'y'},
      {type:'line',label:'Mean temperature (°C)',data:rows.map(x=>x.temp),borderColor:'#ffb56e',backgroundColor:'#ffb56e',tension:.3,pointRadius:2,yAxisID:'y1'}
    ]},options:{...cfg,scales:{...cfg.scales,y:{...cfg.scales.y,position:'left',beginAtZero:true},y1:{position:'right',grid:{drawOnChartArea:false},ticks:{color:'#ffbd87',font:{size:9}},title:{display:true,text:'Temperature (°C)',color:'#ffbd87',font:{size:9}}}}}});
    const signed=(v,digits=1)=>v===null?'—':`${v>0?'+':''}${v.toFixed(digits)}`;
    const rowsHtml=rows.map(x=>`<tr><td>${new Date(x.date+'T12:00:00').toLocaleDateString('en-PH',{month:'long',year:'numeric'})}</td><td>${x.rain===null?'—':x.rain.toFixed(1)}</td><td>${signed(x.rainAnom)}${x.rainAnom===null?'':' mm'}</td><td>${x.rainNormal===null?'—':x.rainNormal.toFixed(1)}</td><td>${x.temp===null?'—':x.temp.toFixed(1)}</td><td>${signed(x.tempAnom)}${x.tempAnom===null?'':' °C'}</td></tr>`).join('');
    const table=$('seasonTable');
    if(table)table.innerHTML=`<div class="season-table-wrap"><table class="season-table"><thead><tr><th>Month</th><th>Forecast rain (mm)</th><th>Rain anomaly (mm)</th><th>Model normal (mm)</th><th>Mean temp (°C)</th><th>Temp anomaly (°C)</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
    const q=d.quality||{},warnings=Array.isArray(q.warnings)?q.warnings:[];
    const fetched=d._meta?.fetchedAt?new Date(d._meta.fetchedAt).toLocaleString('en-PH'):'not reported';
    const loc=d.location||{};
    const requested=`${Number(loc.requestedLatitude??requestLat).toFixed(4)}° N, ${Number(loc.requestedLongitude??requestLon).toFixed(4)}° E`;
    const grid=Number.isFinite(Number(loc.gridLatitude))&&Number.isFinite(Number(loc.gridLongitude))?`${Number(loc.gridLatitude).toFixed(4)}°, ${Number(loc.gridLongitude).toFixed(4)}°`: 'not reported';
    const validMonths=rows.length;
    note.textContent=`${d.model||'ECMWF SEAS5'} · ${d.resolutionKm||36} km grid · ${requestPlace}. Requested point: ${requested}; sampled model grid point: ${grid}. Showing ${validMonths} month(s) returned by the API; no extra months are generated. Model normal is estimated as forecast minus anomaly. Retrieved: ${fetched}. Data quality: ${q.status||'not reported'}${warnings.length?` · ${warnings.join(' ')}`:''}. Seasonal guidance is not bias-corrected or a precise local forecast; anomalies use the model's own climatology.`;
  }catch(e){
    if(generation!==state.loadGeneration)return;
    const table=$('seasonTable');if(table)table.innerHTML='';
    note.textContent='Seasonal outlook unavailable or failed validation. No estimated or zero-filled values are displayed. '+e.message+' Check official PAGASA seasonal outlooks.';
  }
}

function renderProviderComparison(){
  const meta=$('providerComparisonMeta'),body=$('providerComparisonRows');
  if(!meta||!body)return;
  const weather=state.weather,daily=weather?.daily,provider=weather?._meta?.provider||'Active dashboard provider';
  if(!daily||!Array.isArray(daily.time)||!daily.time.length){
    meta.textContent='No validated provider daily forecast is currently available for this location.';
    body.innerHTML='<tr><td colspan="5">Provider forecast unavailable. Direct model results are unaffected.</td></tr>';
    return;
  }
  const fields=['temperature_2m_max','temperature_2m_min','precipitation_sum','wind_speed_10m_max'];
  const rows=daily.time.map((date,i)=>({date,values:fields.map(k=>Array.isArray(daily[k])?daily[k][i]:null)}));
  meta.textContent=`${provider} · ${rows.length} forecast day(s) · location ${Number(state.lat).toFixed(3)}, ${Number(state.lon).toFixed(3)} · retrieved with the dashboard weather forecast`;
  body.innerHTML=rows.map(r=>`<tr><td><b>${dateLabel(r.date,{weekday:'short',month:'short',day:'numeric'})}</b></td>${r.values.map(v=>`<td>${v===null||v===undefined||!Number.isFinite(Number(v))?'—':`<b>${fmt(v,1)}</b>`}</td>`).join('')}</tr>`).join('');
}

function consensusCell(x,unit=''){
  if(!x||!Number(x.count))return '—';
  if(Number(x.count)===1){
    const source=x.models?.[0];
    const value=source?.value;
    if(!Number.isFinite(Number(value)))return '—';
    return `<b>${fmt(value,1)}${unit}</b><small>Single model · ${source.model||'source unavailable'}</small>`;
  }
  if(!Number.isFinite(Number(x.mean)))return '—';
  const spread=`${fmt(x.min,1)}–${fmt(x.max,1)}`;
  return `<b>${fmt(x.mean,1)}${unit}</b><small>Mean · range ${spread}</small>`;
}
let unifiedModelData=null;
function renderUnifiedSources(modelData=null){
  if(modelData)unifiedModelData=modelData;
  modelData=unifiedModelData;
  const box=$('unifiedSourceCards');if(!box)return;
  const models=(modelData?.models||[]);
  const cards=[
    ...models.map(m=>({name:m.name,detail:m.status==='available'?'Validated numerical forecast available':(m.error||'Unavailable'),ok:m.status==='available',type:'Numerical model'})),
    {name:'Open-Meteo',detail:state.weather?`Dashboard weather provider · ${state.weather._meta?.provider==='Open-Meteo'?'active source':'not confirmed as active'}`:'Dashboard weather provider status pending',ok:Boolean(state.weather&&state.weather._meta?.provider==='Open-Meteo'),type:'Weather provider'},
    {name:'MET Norway',detail:state.weather?`Fallback provider · ${state.weather._meta?.provider==='MET Norway'?'active source':'available as fallback'}`:'Fallback weather provider',ok:Boolean(state.weather&&state.weather._meta?.provider==='MET Norway'),type:'Weather provider'},
    {name:'PAGASA-WRF 12 km',detail:'Public rendered forecast maps found; machine-readable numerical grid feed not verified, excluded from consensus',ok:false,type:'PAGASA numerical model'},
    {name:'PAGASA-WRF 3 km',detail:'Public rendered forecast maps found; machine-readable numerical grid feed not verified, excluded from consensus',ok:false,type:'PAGASA numerical model'},
    {name:'PAGASA Global Spectral Model',detail:'Machine-readable numerical feed not verified; excluded from consensus',ok:false,type:'PAGASA numerical model'}
  ];
  box.innerHTML=cards.map(c=>`<div class="unified-source-card"><span class="${c.ok?'ok':''}"></span><div><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.type)} · ${escapeHtml(c.detail)}</small></div></div>`).join('');
  const available=cards.filter(c=>c.ok).length;
  const status=$('unifiedSourceStatus');
  if(status)status.textContent=`${available} of ${cards.length} sources currently reporting usable data or validated forecast output. Numerical consensus uses only compatible independent model families with validated data. PAGASA WRF rendered map products are linked for reference only; no raster values are treated as numerical grid data. PAGASA models remain excluded until a machine-readable numerical feed is connected and validated.`;
}

async function loadConsensus(generation=state.loadGeneration,requestLat=state.lat,requestLon=state.lon){
  const status=$('consensusStatus');if(status)status.textContent='Fetching official model data…';
  $('consensusMeta').textContent='Checking independent forecast sources. ECMWF may be unavailable; available model data will be shown when the request completes.';
  $('consensusRows').innerHTML='<tr><td colspan="5">Retrieving model forecasts…</td></tr>';
  const refresh=$('consensusRefresh');if(refresh){refresh.disabled=true;refresh.textContent='Loading…';}
  const requestStarted=Date.now();
  const progressTimer=setInterval(()=>{const seconds=Math.floor((Date.now()-requestStarted)/1000);if(generation===state.loadGeneration&&seconds>=15){$('consensusMeta').textContent=`Independent model sources are still responding · ${seconds}s elapsed. Each source has its own timeout; the regular weather forecast remains available.`;}},1000);
  try{
    const d=await getJSON(`/api/consensus?lat=${requestLat}&lon=${requestLon}`,{timeoutMs:450000});
    if(generation!==state.loadGeneration)return;
    $('consensusCount').textContent=`${d.summary.availableModels}/${d.summary.requestedModels}`;
    status.textContent=d.summary.consensusLabel;
    $('consensusMeta').textContent=`${d.summary.availableModels} independent model(s) available · acquisition ${(Number(d.acquisitionElapsedMs||0)/1000).toFixed(1)}s · ${d._meta?.cached?'cached comparison':'retrieved '+new Date(d.generatedAt).toLocaleString('en-PH')}`;
    renderUnifiedSources(d,null);
    renderProviderComparison();
    $('modelStatusList').innerHTML=d.models.map(m=>{const x=m.diagnostics||{};const duration=Number.isFinite(Number(x.elapsedMs))?` · ${(x.elapsedMs/1000).toFixed(1)}s`:'';const coverage=x.requestedFiles!=null?` · files ${x.decodedFiles??0}/${x.requestedFiles}`:'';const missing=Array.isArray(x.missingForecastHours)&&x.missingForecastHours.length?` · ${x.missingForecastHours.length} missing forecast steps`:'';const detail=m.status==='available'?`${m.stale?'Stale cached data · ':m.cacheStatus==='fresh_cache'?'Cached · ':'Live · '}${m.family}${duration}${coverage}${missing}${x.coverageComplete===false?' · incomplete file coverage':''}`:`${m.error||'Unavailable'}${duration}${x.timedOut?' · timeout':''}`;return `<div class="model-status"><span class="${m.status==='available'?'status-ok':'status-off'}"></span><div><b>${m.name}</b><small>${detail}</small></div></div>`}).join('');
    const rows=d.daily||[];
    const incompleteKeys=new Set((d.quality?.incompleteDays||[]).map(x=>`${x.model}|${x.date}`));
    $('consensusRows').innerHTML=rows.length?rows.map(r=>{const affected=(d.models||[]).filter(m=>m.status==='available'&&incompleteKeys.has(`${m.name}|${r.date}`));const partial=affected.length>0;return `<tr><td><b>${dateLabel(r.date,{weekday:'short',month:'short',day:'numeric'})}</b>${partial?'<small class="partial-day-label">PARTIAL / INCOMPLETE SAMPLES</small>':''}</td><td>${consensusCell(r.temperature_2m_max,'°')}</td><td>${consensusCell(r.temperature_2m_min,'°')}</td><td>${consensusCell(r.precipitation_sum,'')}</td><td>${consensusCell(r.wind_speed_10m_max,'')}</td></tr>`}).join(''):'<tr><td colspan="5">No matching forecast dates were returned by available models.</td></tr>';
    const quality=d.quality||{};
    const rainFlags=(quality.flags||[]).filter(x=>x.variable==='precipitation_sum').length;
    const incomplete=(quality.incompleteDays||[]).length;
    $('consensusNote').textContent=d.summary.availableModels>=2?
      `Each table cell uses the existing algorithm: mean and range when at least two models provide that variable; otherwise the available single-model value is shown and identified. QA: ${quality.status||'not reported'}. ${rainFlags?`${rainFlags} rainfall disagreement flag(s): review individual model totals before relying on the rainfall mean. `:''}${incomplete?`${incomplete} incomplete model-day sample(s) are flagged. `:''}Production readiness: ${d.summary.productionReady?'passed current screening':'not yet cleared by quality screening'}.`:
      d.summary.availableModels===1?'Single-model values are populated from the available forecast and labelled by source. No multi-model mean or median is calculated; production readiness remains subject to QA.':
      'No direct GRIB2 model data is currently available. The regular dashboard forecast remains separate and operational.';
  }catch(e){
    if(generation!==state.loadGeneration)return;
    $('consensusStatus').textContent='Model comparison unavailable';
    $('consensusCount').textContent='—/3';
    $('consensusMeta').textContent=e.message+' The server applies independent model time limits; retrying does not affect the regular weather forecast.';
    $('consensusRows').innerHTML='<tr><td colspan="5">Model comparison could not be loaded.</td></tr>';
    $('modelStatusList').innerHTML='<span>Model status unavailable. '+e.message+'</span>';
  }finally{
    clearInterval(progressTimer);
    if(generation===state.loadGeneration&&refresh){refresh.disabled=false;refresh.textContent='↻ Refresh models';}
  }
}


function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function rainfallBand(mm){return mm>=100?'Very high':mm>=50?'High':mm>=20?'Moderate':'Lower';}
function rainfallColor(mm){return mm>=100?'#d94f59':mm>=50?'#ed9145':mm>=20?'#e6c45a':'#45b8d4';}
let rainfallRankingData=null;
let rainfallMapPeriod='rain72';
function currentRainfallPeriod(){return $('rainPeriod')?.value||'rain72';}
function initNcrRainfallMap(){
  const container=$('ncrWeatherMap');
  if(!container||!window.L||state.ncrMap)return;
  state.ncrMap=L.map(container,{scrollWheelZoom:false}).setView([14.58,121.03],10);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; OpenStreetMap contributors'}).addTo(state.ncrMap);
}
function renderNcrRainfallMap(){
  if(!state.ncrMap||!rainfallRankingData)return;
  const period=$('ncrMapPeriod')?.value||'rain72';
  if(state.ncrRainLayer)state.ncrMap.removeLayer(state.ncrRainLayer);
  const locations=(rainfallRankingData.ncrLocations||[]);
  const points=locations.filter(x=>x.available&&Number.isFinite(Number(x.lat))&&Number.isFinite(Number(x.lon))&&x[period]!==null&&x[period]!==undefined&&x[period]!==''&&Number.isFinite(Number(x[period])));
  state.ncrRainLayer=L.layerGroup(points.map(x=>{
    const value=Number(x[period]),color=rainfallColor(value);
    const label=period==='rain7'?'7-day':period==='rain24'?'24-hour':period==='rain48'?'48-hour':'72-hour';
    const popup=`<div class="ncr-map-popup"><b>${escapeHtml(x.name)}</b><br><span>${label} rainfall forecast: <strong>${value.toFixed(1)} mm</strong></span><hr><span>24h: ${Number(x.rain24??0).toFixed(1)} mm</span><br><span>48h: ${Number(x.rain48??0).toFixed(1)} mm</span><br><span>72h: ${Number(x.rain72??0).toFixed(1)} mm</span><br><span>7-day: ${Number(x.rain7??0).toFixed(1)} mm</span><br><small>${escapeHtml(rainfallRankingData.source||'Forecast provider')} · model forecast</small></div>`;
    return L.circleMarker([Number(x.lat),Number(x.lon)],{radius:9,weight:2,color:'#eaf6ff',fillColor:color,fillOpacity:.95})
      .bindTooltip(escapeHtml(x.name),{direction:'top',offset:[0,-8],sticky:true})
      .bindPopup(popup,{maxWidth:260});
  })).addTo(state.ncrMap);
  if(points.length){
    const bounds=L.latLngBounds(points.map(x=>[Number(x.lat),Number(x.lon)]));
    state.ncrMap.fitBounds(bounds,{padding:[35,35],maxZoom:11});
  }else{
    state.ncrMap.setView([14.58,121.03],10);
  }
}
function renderRainfallCoverage(data){
  const coverage=$('rainCoverageDiagnostics');
  const ncrGrid=$('ncrRainfallGrid');
  const ncr=Array.isArray(data?.ncrLocations)?data.ncrLocations:[];
  const configured=Number(data?.configuredCount)||35;
  const available=Number(data?.availableCount??data?.locations?.length)||0;
  const unavailable=Number(data?.unavailableCount??Math.max(0,configured-available));
  if(coverage){
    const missing=(data?.missingLocations||[]).map(x=>x.name).join(', ');
    coverage.innerHTML=`<b>Forecast coverage: ${available} of ${configured} locations available.</b> <span>${unavailable} unavailable.</span>${missing?`<small>Missing locations: ${missing}</small>`:''}`;
    coverage.classList.toggle('has-gaps',unavailable>0);
  }
  if($('ncrCoverageBadge'))$('ncrCoverageBadge').textContent=`${ncr.filter(x=>x.available).length} / 8 available`;
  if(ncrGrid){
    ncrGrid.innerHTML=ncr.map(x=>{
      const ok=x.available&&Number.isFinite(Number(x.rain72));
      return `<article class="ncr-rain-card ${ok?'is-available':'is-unavailable'}"><div class="ncr-rain-card-head"><b>${escapeHtml(x.name)}</b><span class="ncr-status">${ok?'Forecast available':'Unavailable'}</span></div><small>Metro Manila · NCR</small><div class="ncr-rain-values">${ok?`<strong>${Number(x.rain24).toFixed(1)} <small>mm / 24h</small></strong><strong>${Number(x.rain72).toFixed(1)} <small>mm / 72h</small></strong>`:'<strong>—</strong><strong>Forecast unavailable</strong>'}</div>${!ok?`<p>${escapeHtml(x.reason||'No valid forecast returned.')}</p>`:''}</article>`;
    }).join('')||'<p class="muted">NCR location diagnostics were not supplied by the server.</p>';
  }
  renderNcrRainfallMap();
}
function renderRainfallRanking(data){
  const list=$('rainRankList');if(!list)return;
  if(!data?.locations?.length){renderRainfallCoverage(data||{});list.innerHTML='<p class="muted">No rainfall forecast is currently available.</p>';return;}
  rainfallRankingData=data;
  renderRainfallCoverage(data);
  const period=currentRainfallPeriod(),label={rain24:'24-hour',rain48:'48-hour',rain72:'72-hour',rain7:'7-day'}[period];
  const rows=data.locations.filter(x=>x[period]!==null&&x[period]!==undefined&&x[period]!==''&&Number.isFinite(Number(x[period]))).slice().sort((a,b)=>Number(b[period])-Number(a[period]));
  const max=Math.max(1,...rows.map(x=>Number(x[period])));
  list.innerHTML=rows.slice(0,10).map((x,i)=>{const value=Number(x[period]);return `<div class="rain-rank-item"><div class="rain-rank-place"><b><span class="rank-number">${i+1}</span>${escapeHtml(x.name)}</b><small>${escapeHtml(x.province)} · ${escapeHtml(x.region||'Philippines')}</small></div><div class="rain-rank-bar-wrap"><div class="rain-rank-bar"><i style="width:${Math.max(0,Math.min(100,value/max*100))}%;background:${rainfallColor(value)}"></i></div><small>${rainfallBand(value)} · ${Number(x.rain24??0).toFixed(1)} mm / 24h</small></div><strong>${value.toFixed(1)} <small>mm / ${label}</small></strong></div>`;}).join('');
  const hot=rows.filter(x=>Number(x[period])>=20);
  $('rainLocationCount').textContent=rows.length;
  $('rainHotspotCount').textContent=hot.length;
  $('rainHighestValue').textContent=rows.length?`${Number(rows[0][period]).toFixed(1)} mm`:'—';
  $('rainHotspotNotes').innerHTML=hot.length?`<b>${hot.length} screening hotspot${hot.length===1?'':'s'}:</b> ${hot.slice(0,6).map(x=>`${escapeHtml(x.name)} (${Number(x[period]).toFixed(1)} mm)`).join(' · ')}`:'No locations reached the 20 mm screening threshold for this period.';
  $('rainRankUpdated').textContent=`${data.source}${data.stale?' · Cached forecast':''}${data.partial?' · Partial coverage':''} · Updated ${new Date(data.updatedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})} PHT`;
  renderRainfallMapOverlay();
}
function renderRainfallMapOverlay(){
  if(!state.map||!rainfallRankingData)return;
  const period=$('rainMapPeriod')?.value||'rain72';rainfallMapPeriod=period;
  if(state.rainRankLayer)state.map.removeLayer(state.rainRankLayer);
  state.rainRankLayer=L.layerGroup(rainfallRankingData.locations.filter(x=>x[period]!==null&&x[period]!==undefined&&x[period]!==''&&Number.isFinite(Number(x[period]))).map(x=>{
    const value=Number(x[period]),color=rainfallColor(value);
    return L.circleMarker([x.lat,x.lon],{radius:value>=100?11:value>=50?9:value>=20?8:6,weight:2,color,fillColor:color,fillOpacity:.78})
      .bindPopup(`<b>${escapeHtml(x.name)}, ${escapeHtml(x.province)}</b><br>${period==='rain7'?'7-day':period.slice(4)+'-hour'} forecast: ${value.toFixed(1)} mm<br>24-hour: ${Number(x.rain24??0).toFixed(1)} mm<br>48-hour: ${Number(x.rain48??0).toFixed(1)} mm<br>72-hour: ${Number(x.rain72??0).toFixed(1)} mm<br>7-day: ${Number(x.rain7??0).toFixed(1)} mm<br><small>${escapeHtml(rainfallRankingData.source)} forecast guidance</small>`);
  })).addTo(state.map);
}
function generateRainfallHotspotGraphic(){
  if(!rainfallRankingData?.locations?.length)return toast('Rainfall data is not ready yet.');
  const canvas=$('rainfallHotspotCanvas'),ctx=canvas.getContext('2d'),period=currentRainfallPeriod(),label={rain24:'24-HOUR TOTAL',rain48:'48-HOUR TOTAL',rain72:'72-HOUR TOTAL',rain7:'7-DAY TOTAL'}[period];
  const rows=rainfallRankingData.locations.filter(x=>x[period]!==null&&x[period]!==undefined&&x[period]!==''&&Number.isFinite(Number(x[period]))).sort((a,b)=>Number(b[period])-Number(a[period])).slice(0,10);
  const grad=ctx.createLinearGradient(0,0,1080,1350);grad.addColorStop(0,'#071426');grad.addColorStop(1,'#123c5b');ctx.fillStyle=grad;ctx.fillRect(0,0,1080,1350);
  ctx.fillStyle='#75d9ff';ctx.font='700 32px Arial';ctx.fillText('CYXHUNTER WEATHER PULSE',64,78);
  ctx.fillStyle='#fff';ctx.font='700 52px Arial';ctx.fillText('PHILIPPINE RAINFALL HOTSPOTS',64,160);
  ctx.fillStyle='#b7d2e4';ctx.font='500 27px Arial';ctx.fillText(label+' · FORECAST ACCUMULATION',64,215);
  const max=Math.max(1,...rows.map(x=>Number(x[period])));
  rows.forEach((x,i)=>{const y=310+i*82,v=Number(x[period]),w=Math.max(2,Math.min(650,v/max*650));ctx.fillStyle='#dceaf4';ctx.font='700 24px Arial';ctx.fillText(`${i+1}. ${x.name}`,64,y);ctx.fillStyle='#7893a8';ctx.fillRect(400,y-23,500,16);ctx.fillStyle=rainfallColor(v);ctx.fillRect(400,y-23,w,16);ctx.fillStyle='#fff';ctx.font='700 23px Arial';ctx.fillText(`${v.toFixed(1)} mm`,920,y);ctx.fillStyle='#9db9cd';ctx.font='500 16px Arial';ctx.fillText(x.province,64,y+23);});
  ctx.fillStyle='#a9c4d7';ctx.font='500 18px Arial';ctx.fillText(`Source: ${rainfallRankingData.source} · Updated ${new Date(rainfallRankingData.updatedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})} PHT`,64,1190);
  ctx.fillStyle='#fff';ctx.font='700 19px Arial';ctx.fillText('Know the weather. Prepare ahead. Share responsibly.',64,1250);
  ctx.fillStyle='#91aec3';ctx.font='500 14px Arial';ctx.fillText('Forecast screening at representative locations; not observed rainfall or an official warning.',64,1290);
  const link=document.createElement('a');link.download=`cyxhunter-rainfall-hotspots-${period}.png`;link.href=canvas.toDataURL('image/png');link.click();toast('Rainfall hotspot graphic downloaded.');
}
async function loadRainfallRanking(){
  const button=$('refreshRainRankBtn');if(button){button.disabled=true;button.textContent='↻ Loading…';}
  try{const data=await getJSON('/api/rainfall-ranking',{timeoutMs:30000});renderRainfallRanking(data);}
  catch(error){$('rainRankList').innerHTML=`<p class="muted">Rainfall ranking unavailable: ${escapeHtml(error.message)}</p>`;$('rainRankUpdated').textContent='Source unavailable';}
  finally{if(button){button.disabled=false;button.textContent='↻ Refresh ranking';}}
}
function initTropicalMap(){
  const el=$('tropicalTrackMap');
  if(!el||!window.L||state.tropicalMap)return;
  state.tropicalMap=L.map(el,{scrollWheelZoom:false}).setView([15,135],4);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:9,attribution:'&copy; OpenStreetMap contributors'}).addTo(state.tropicalMap);
  state.tropicalTrackLayer=L.layerGroup().addTo(state.tropicalMap);
}
function renderTropicalIntel(data){
  const status=$('tropicalIntelStatus');
  const lpa=data?.lpa||{},threat=data?.formationOutlook||{},tracks=data?.observedOrReportedTracks||{};
  if(status)status.textContent=`Checked ${data?.checkedAt?new Date(data.checkedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}):'time unavailable'} PHT · PAGASA ${threat.available?'available':'unavailable'} · GDACS ${tracks.available?'available':'unavailable'}${data?.cached?' · cached':''}${tracks.error?` · GDACS detail: ${String(tracks.error).slice(0,180)}`:''}`;
  $('lpaStatusTitle').textContent=lpa.status==='mentioned_in_official_bulletin'?'LPA reference found in PAGASA bulletin/advisory':'No LPA mention found in retrieved official bulletin/advisory text';
  $('lpaStatusText').textContent=lpa.interpretation||'Official LPA status is unavailable.';
  $('lpaBulletinLines').innerHTML=(lpa.lines||[]).map(x=>`<p>${escapeHtml(x)}</p>`).join('')||'<p class="muted">No LPA-specific line was extracted. Open the official bulletin to verify current status.</p>';
  $('tcThreatTitle').textContent=threat.available?'PAGASA formation guidance retrieved':'PAGASA formation guidance unavailable';
  $('tcThreatPeriod').textContent=threat.forecastPeriod?`Forecast period: ${threat.forecastPeriod}`:'Forecast period not extracted from the source page.';
  const threatSummary=(threat.summaryLines||[]).slice(0,8).join(' · ');
  $('tcThreatBasis').textContent=[threat.overallThreat?`Overall outlook: ${threat.overallThreat}`:null,threat.issuedDate?`Issued: ${threat.issuedDate}`:null,threatSummary||null,threat.pdfError||null,threat.basis||'PAGASA official guidance.'].filter(Boolean).join(' | ');
  $('tcThreatPdf').href=threat.pdfUrl||threat.pageUrl||'https://www.pagasa.dost.gov.ph/tropical-cyclone/tc-threat-potential-forecast';
  $('tcThreatPdf').textContent=threat.pdfUrl?'Open latest PAGASA forecast PDF ↗':'Open PAGASA forecast page ↗';
  const events=tracks.events||[];
  const lifecycle=e=>['active','recent','historical'].includes(e.lifecycle)?e.lifecycle:'undated';
  const activeEvents=events.filter(e=>lifecycle(e)==='active');
  const recentEvents=events.filter(e=>lifecycle(e)==='recent');
  const historicalEvents=events.filter(e=>lifecycle(e)==='historical');
  const undatedEvents=events.filter(e=>lifecycle(e)==='undated');
  const counts=tracks.lifecycleCounts||{active:activeEvents.length,recent:recentEvents.length,historical:historicalEvents.length,undated:undatedEvents.length};
  $('tropicalTrackCount').textContent=`${counts.active||0} active · ${counts.recent||0} recent · ${counts.historical||0} historical`;
  const renderGroup=(title,items,kind)=>items.length?`<section class="tropical-event-group ${kind}"><h4>${title} (${items.length})</h4><div class="tropical-track-list">${items.map(e=>`<article class="tropical-track-card"><div><b>${escapeHtml(e.name)}</b><span class="chart-tag">${escapeHtml(e.alertLevel||'status unknown')}</span></div><small>${escapeHtml(e.country||'Location not specified')} · ${e.track?.length||0} mapped point(s)</small><small class="tropical-lifecycle">${kind.toUpperCase()}</small>${e.fromDate?`<small>From ${escapeHtml(e.fromDate)}</small>`:''}${e.toDate?`<small>To ${escapeHtml(e.toDate)}</small>`:''}${e.publishedAt?`<small>Published ${escapeHtml(e.publishedAt)}</small>`:''}${e.url?`<a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">Event details ↗</a>`:''}</article>`).join('')}</div></section>`:'';
  $('tropicalTrackList').innerHTML=
    renderGroup('Active cyclones',activeEvents,'active')+
    renderGroup('Recently ended events',recentEvents,'recent')+
    renderGroup('Historical cyclone records',historicalEvents,'historical')+
    renderGroup('Events with unknown dates',undatedEvents,'undated')||
    '<p class="muted">No GDACS tropical cyclone events were returned. This does not establish that no LPA or developing disturbance exists.</p>';
  if(state.tropicalMap&&state.tropicalTrackLayer){
    state.tropicalTrackLayer.clearLayers();
    const bounds=[];
    // Keep the operational map focused on active and recent events. Historical
    // tracks remain available in the grouped list and cannot masquerade as live.
    [...activeEvents,...recentEvents].forEach(e=>{
      const coords=(e.track||[]).map(c=>[Number(c[1]),Number(c[0])]).filter(c=>Number.isFinite(c[0])&&Number.isFinite(c[1]));
      if(!coords.length)return;
      const color=e.alertLevel==='red'?'#e34e5d':e.alertLevel==='orange'?'#f39b43':'#45b9d4';
      if(e.geometryRole==='area'&&coords.length>2)L.polygon(coords,{color,weight:2,opacity:.85,fillColor:color,fillOpacity:.12}).addTo(state.tropicalTrackLayer);
      else if(coords.length>1)L.polyline(coords,{color,weight:3,opacity:.9}).addTo(state.tropicalTrackLayer);
      const last=coords[coords.length-1];
      L.circleMarker(last,{radius:7,color:'#fff',weight:2,fillColor:color,fillOpacity:.95})
        .bindPopup(`<b>${escapeHtml(e.name)}</b><br>GDACS reported ${e.geometryRole==='area'?'event area':'event geometry'}<br>Lifecycle: ${escapeHtml(lifecycle(e))}<br>Alert level: ${escapeHtml(e.alertLevel)}<br><small>Reported geometry, not necessarily a forecast track.</small>`).addTo(state.tropicalTrackLayer);
      bounds.push(...coords);
    });
    if(bounds.length)state.tropicalMap.fitBounds(bounds,{padding:[25,25],maxZoom:6});
    else state.tropicalMap.setView([12.5,123],4);
  }
  $('tropicalSourceList').innerHTML=(data?.sources||[]).map(s=>`<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener"><b>${escapeHtml(s.name)}</b><small>${escapeHtml(s.status)}</small></a>`).join('');
}
async function loadTropicalIntel(){
  const button=$('refreshTropicalIntelBtn');
  if(button){button.disabled=true;button.textContent='↻ Checking…';}
  try{renderTropicalIntel(await getJSON('/api/tropical-intelligence',{timeoutMs:45000}));}
  catch(error){$('tropicalIntelStatus').textContent=`Tropical intelligence refresh failed: ${error.message}`;}
  finally{if(button){button.disabled=false;button.textContent='↻ Refresh tropical data';}}
}
function renderTyphoonMonitor(data){
  $('typhoonStatus').textContent=data?.ok?'PAGASA bulletin pages retrieved':'PAGASA bulletin unavailable';
  $('typhoonStatus').className=`pill ${data?.ok?'live-pill':'warning-pill'}`;
  $('typhoonCheckedAt').textContent=data?.checkedAt?`Checked ${new Date(data.checkedAt).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})} PHT`:'Check time unavailable';
  $('typhoonNotice').textContent=data?.notice||'No bulletin status available.';
  $('typhoonBulletins').innerHTML=(data?.bulletins||[]).map(item=>`<article class="typhoon-bulletin"><div><b>${escapeHtml(item.title)}</b><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Open official PAGASA page ↗</a></div><p>${item.text?escapeHtml(item.text.slice(0,1700)):(`Page unavailable: ${escapeHtml(item.error||'No bulletin text retrieved')}`)}</p></article>`).join('')||'<p class="muted">No PAGASA bulletin content returned.</p>';
}
async function loadTyphoonMonitor(){
  const button=$('refreshTyphoonBtn');if(button){button.disabled=true;button.textContent='↻ Checking…';}
  try{renderTyphoonMonitor(await getJSON('/api/typhoon-monitor',{timeoutMs:30000}));}
  catch(error){renderTyphoonMonitor({ok:false,notice:`PAGASA bulletin retrieval failed: ${error.message}. Please open the official PAGASA pages directly.`,bulletins:[]});}
  finally{if(button){button.disabled=false;button.textContent='↻ Refresh bulletin';}}
}
async function loadSituationCenter(){await Promise.allSettled([loadRainfallRanking(),loadTyphoonMonitor(),loadTropicalIntel()]);}
async function searchPlace(q){try{const d=await getJSON('/api/geocode?q='+encodeURIComponent(q));if(!d.results?.length)throw new Error('No matching place found.');const x=d.results[0];setPlace([x.name,x.admin1,x.country].filter(Boolean).join(', '),x.latitude,x.longitude);}catch(e){toast(e.message)}}
function initMap(){state.map=L.map('weatherMap',{scrollWheelZoom:false}).setView([state.lat,state.lon],6);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; OpenStreetMap contributors'}).addTo(state.map);state.marker=L.marker([state.lat,state.lon]).addTo(state.map).bindPopup('Selected forecast location');state.map.on('click',e=>{setPlace(`${e.latlng.lat.toFixed(3)}, ${e.latlng.lng.toFixed(3)}`,e.latlng.lat,e.latlng.lng)});}
$('searchForm').addEventListener('submit',e=>{e.preventDefault();const q=$('placeSearch').value.trim();if(q)searchPlace(q)});$('locateBtn').addEventListener('click',()=>{if(!navigator.geolocation)return toast('Location services are not supported by this browser.');navigator.geolocation.getCurrentPosition(p=>setPlace('Your current location',p.coords.latitude,p.coords.longitude),()=>toast('Location permission was not granted. You can search for a city instead.'),{enableHighAccuracy:false,timeout:10000})});$('refreshBtn').addEventListener('click',()=>{loadAll();loadSituationCenter();});$('generateShareBtn').addEventListener('click',()=>{if(!state.weather)return toast('Weather data is not ready yet.');renderShareGraphic();toast('Weather graphic generated.');});$('downloadWeatherBtn').addEventListener('click',downloadShareGraphic);$('shareWeatherBtn').addEventListener('click',shareWeatherGraphic);$('copyWeatherCaptionBtn').addEventListener('click',copyWeatherCaption);
$('mobileNavBtn').addEventListener('click',()=>{const nav=$('sideNav'),open=nav.classList.toggle('mobile-open');$('mobileNavBtn').setAttribute('aria-expanded',String(open));$('mobileNavBtn').textContent=open?'✕':'☰';});$('consensusRefresh').addEventListener('click',loadConsensus);$('refreshTyphoonBtn').addEventListener('click',()=>{loadTyphoonMonitor();loadTropicalIntel();});$('refreshTropicalIntelBtn').addEventListener('click',loadTropicalIntel);$('refreshRainRankBtn').addEventListener('click',loadRainfallRanking);$('rainPeriod').addEventListener('change',()=>{if(rainfallRankingData)renderRainfallRanking(rainfallRankingData);});$('rainMapPeriod').addEventListener('change',renderRainfallMapOverlay);$('ncrMapPeriod').addEventListener('change',renderNcrRainfallMap);$('downloadRainfallGraphicBtn').addEventListener('click',generateRainfallHotspotGraphic);$('rainRange').addEventListener('click',e=>{const b=e.target.closest('button[data-days]');if(!b)return;state.rainDays=Number(b.dataset.days);document.querySelectorAll('#rainRange button').forEach(x=>x.classList.toggle('selected',x===b));if(state.weather)renderRainChart(state.weather.daily.time,state.weather.daily.precipitation_sum)});$('themeBtn').addEventListener('click',()=>document.body.classList.toggle('light'));
$('sideNav').addEventListener('click',e=>{const a=e.target.closest('a');if(!a)return;document.querySelectorAll('#sideNav a').forEach(x=>x.classList.toggle('active',x===a));$('sideNav').classList.remove('mobile-open');$('mobileNavBtn').setAttribute('aria-expanded','false');$('mobileNavBtn').textContent='☰'});
function tick(){ $('clock').textContent=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(new Date())}setInterval(tick,1000);tick();syncAppVersion();initMap();initNcrRainfallMap();initTropicalMap();loadAll();loadSituationCenter();
