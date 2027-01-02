'use strict';
function decodeEntities(value='') {
  return String(value).replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&')
    .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
}
function cleanMarkup(value='') { return decodeEntities(String(value).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()); }
function extractLinks(html='',base='https://www.pagasa.dost.gov.ph'){
  const links=[],re=/<a\b([^>]*)>([\s\S]*?)<\/a>/gi;let m;
  while((m=re.exec(String(html)))){
    const href=m[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    const title=cleanMarkup(m[2]); if(!href)continue;
    try{links.push({title,url:new URL(href,base).toString()});}catch{}
  }
  return links;
}
function relevantLines(text=''){
  return String(text).split(/\r?\n/).map(x=>x.trim())
    .filter(x=>x&&/(low pressure|\bLPA\b|tropical depression|tropical storm|typhoon|severe tropical|\bTCLV\b|TC.?threat|formation|cyclone)/i.test(x)).slice(0,60);
}
function parseThreatForecastText(text='') {
  const value=String(text).replace(/\r/g,'\n').replace(/[ \t]+/g,' ');
  const first=(re)=>value.match(re)?.[1]?.replace(/\s+/g,' ').trim()||null;
  const period=first(/(?:Date\s*:\s*|forecast period\s*:\s*)([^\n]{5,100})/i);
  const issued=first(/Date Issued\s*:\s*([^\n]{5,80})/i);
  const initialization=first(/Initialization\s*:\s*([^\n]{5,100})/i);
  const w1=value.match(/Week\s*[- ]?1\s*\(([^)]{5,100})\)\s*([\s\S]{0,700}?)(?=Week\s*[- ]?2|TC.?THREAT POTENTIAL|$)/i);
  const w2=value.match(/Week\s*[- ]?2\s*\(([^)]{5,100})\)\s*([\s\S]{0,700}?)(?=TC.?THREAT POTENTIAL|$)/i);
  const week1=w1?`${w1[1]} ${w1[2]}`.trim():null;
  let week2=w2?`${w2[1]} ${w2[2]}`.trim():null;
  // Correct PAGASA Week-2 January start dates when a PDF repeats the prior year.
  const periodEndYear=(period||'').match(/[-–—].*?\b(20\d{2})\b/)?.[1]
    || (period||'').match(/\b(20\d{2})\s*$/)?.[1];
  if(week2&&periodEndYear){
    week2=week2.replace(/(January\s+\d{1,2},\s*)(20\d{2})(\s*[-–—])/i,
      (match,before,year,after)=>Number(year)<Number(periodEndYear)?`${before}${periodEndYear}${after}`:match);
  }
  const overall=first(/TC.?THREAT POTENTIAL\s*(?:IS|:)\s*([A-Z]+)/i);
  const summaryLines=value.split(/\n/).map(x=>x.trim()).filter(x=>/TCLV|formation|TC.?THREAT POTENTIAL|Week\s*[- ]?[12]/i.test(x)).slice(0,18);
  return {forecastPeriod:period,issuedDate:issued,initialization,
    week1Summary:week1?week1.trim():null,week2Summary:week2?week2.trim():null,
    overallThreat:overall?overall.toLowerCase().trim():null,summaryLines,
    sourceText:value.slice(0,7000)};
}
function parsePagasaThreatPage(html='',pageUrl='https://www.pagasa.dost.gov.ph/tropical-cyclone/tc-threat-potential-forecast',textExtractor=x=>String(x)){
  const text=textExtractor(html,30000),links=extractLinks(html,pageUrl);
  const pdf=links.find(x=>/TC.?Threat Potential Forecast PDF/i.test(x.title))||links.find(x=>/\.pdf(?:$|\?)/i.test(x.url))||null;
  const textData=parseThreatForecastText(text);
  const image=(String(html).match(/<img\b[^>]*(?:src|data-src)\s*=\s*["']([^"']+)["'][^>]*>/i)||[])[1];
  let imageUrl=null;try{if(image)imageUrl=new URL(image,pageUrl).toString();}catch{}
  return {available:Boolean(/TC.?Threat Potential Forecast/i.test(text)&&(textData.forecastPeriod||pdf)),pageUrl,pdfUrl:pdf?.url||null,pdfTitle:pdf?.title||null,imageUrl,...textData,
    relevantLines:relevantLines(text)};
}
function parseCoordinateText(value='') {
  const nums=String(value).trim().split(/[ ,]+/).map(Number).filter(Number.isFinite);
  const coords=[];for(let i=0;i+1<nums.length;i+=2){let a=nums[i],b=nums[i+1];
    // GeoRSS point/line values are latitude longitude; convert to GeoJSON longitude latitude.
    if(Math.abs(a)<=90&&Math.abs(b)<=180)coords.push([b,a]);
    else if(Math.abs(a)<=180&&Math.abs(b)<=90)coords.push([a,b]);
  }return coords;
}
function normalizeGdacs(payload){
  let features=Array.isArray(payload?.features)?payload.features:Array.isArray(payload)?payload:Array.isArray(payload?.data?.features)?payload.data.features:[];
  return features.map(feature=>{
    const p=feature?.properties||feature?.attributes||feature||{},g=feature?.geometry||p.geometry||{};
    let track=[],geometryType=g.type||null,geometryRole='track';
    if(g.type==='Point'&&Array.isArray(g.coordinates))track=[g.coordinates];
    else if(g.type==='LineString'&&Array.isArray(g.coordinates))track=g.coordinates;
    else if(g.type==='MultiLineString'&&Array.isArray(g.coordinates))track=g.coordinates.flat();
    else if(g.type==='MultiPoint'&&Array.isArray(g.coordinates))track=g.coordinates;
    else if(g.type==='Polygon'&&Array.isArray(g.coordinates)){track=g.coordinates[0]||[];geometryRole='area';}
    else if(g.type==='MultiPolygon'&&Array.isArray(g.coordinates)){track=g.coordinates[0]?.[0]||[];geometryRole='area';}
    if(!track.length){const lon=Number(p.longitude??p.lon??p.lng),lat=Number(p.latitude??p.lat);if(Number.isFinite(lat)&&Number.isFinite(lon))track=[[lon,lat]];}
    track=track.filter(c=>Array.isArray(c)&&Number.isFinite(Number(c[0]))&&Number.isFinite(Number(c[1]))&&Math.abs(Number(c[1]))<=90&&Math.abs(Number(c[0]))<=180).map(c=>[Number(c[0]),Number(c[1])]);
    return {id:String(p.eventid??p.eventId??p.id??''),name:String(p.name??p.eventname??p.eventName??'Unnamed tropical cyclone'),
      alertLevel:String(p.alertlevel??p.alertLevel??p.alert??'unknown').toLowerCase(),fromDate:p.fromdate??p.fromDate??null,
      toDate:p.todate??p.toDate??null,country:String(p.country??p.iso3??''),severity:p.severity??null,
      url:p.htmlurl??p.url??p.link??null,geometryType,geometryRole,track};
  }).filter(x=>x.track.length);
}
function parseGdacsRss(xml=''){
  const items=[],itemRe=/<item\b[^>]*>([\s\S]*?)<\/item>/gi;let m;
  const get=(body,tag)=>{const re=new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,'i');return cleanMarkup(body.match(re)?.[1]||'');};
  while((m=itemRe.exec(String(xml)))){
    const b=m[1],title=get(b,'title')||'Unnamed tropical cyclone',description=get(b,'description'),link=get(b,'link');
    const point=(b.match(/<(?:georss:point|geo:point)\b[^>]*>([\s\S]*?)<\/(?:georss:point|geo:point)>/i)||[])[1];
    const line=(b.match(/<georss:line\b[^>]*>([\s\S]*?)<\/georss:line>/i)||[])[1];
    const polygon=(b.match(/<georss:polygon\b[^>]*>([\s\S]*?)<\/georss:polygon>/i)||[])[1];
    let track=parseCoordinateText(line||polygon||point||'');
    const url=link||null;let id='';try{id=new URL(url).searchParams.get('eventid')||'';}catch{}
    const level=(description.match(/(?:alert\s*level|alertlevel)\s*[:=]\s*(red|orange|green)/i)||[])[1]||'unknown';
    const country=(description.match(/(?:country|affected area)\s*[:=]\s*([^.;<]+)/i)||[])[1]||'';
    items.push({id,name:title,alertLevel:level.toLowerCase(),fromDate:null,toDate:null,publishedAt:get(b,'pubDate')||null,country:country.trim(),url,
      geometryType:line?'LineString':polygon?'Polygon':point?'Point':null,geometryRole:polygon?'area':'track',track,description});
  }
  return items;
}
function classifyGdacsEvent(event, now = Date.now()) {
  const parse = value => { if (!value) return null; const time = Date.parse(value); return Number.isFinite(time) ? time : null; };
  const start = parse(event?.fromDate || event?.publishedAt), end = parse(event?.toDate);
  const explicit = String(event?.status || event?.eventStatus || '').toLowerCase();
  if (/(active|ongoing|in progress|current)/.test(explicit)) return 'active';
  if (/(closed|ended|dissipated|cancelled|canceled)/.test(explicit)) return 'historical';
  if (end !== null && end >= now) return 'active';
  if (end !== null && end < now) return now - end <= 30 * 86400000 ? 'recent' : 'historical';
  if (start !== null) {
    if (start > now) return 'active';
    const age = now - start;
    if (age <= 7 * 86400000) return 'active';
    if (age <= 30 * 86400000) return 'recent';
    return 'historical';
  }
  return 'undated';
}
function classifyGdacsEvents(events = [], now = Date.now()) {
  return events.map(event => ({...event, lifecycle: classifyGdacsEvent(event, now)}));
}
module.exports={extractLinks,relevantLines,normalizeGdacs,parsePagasaThreatPage,parseThreatForecastText,parseGdacsRss,parseCoordinateText,classifyGdacsEvent,classifyGdacsEvents};
