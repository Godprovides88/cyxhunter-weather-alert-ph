
'use strict';
function decodeEntities(value='') {
  return String(value).replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&')
    .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>');
}
function extractLinks(html='',base='https://bagong.pagasa.dost.gov.ph'){
  const links=[],re=/<a\b([^>]*)>([\s\S]*?)<\/a>/gi;let m;
  while((m=re.exec(String(html)))){
    const href=m[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    const title=decodeEntities(m[2].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
    if(!href)continue;
    try{links.push({title,url:new URL(href,base).toString()});}catch{}
  }
  return links;
}
function relevantLines(text=''){
  return String(text).split(/\r?\n/).map(x=>x.trim())
    .filter(x=>x&&/(low pressure|\bLPA\b|tropical depression|tropical storm|typhoon|\bPAR\b|formation|cyclone)/i.test(x)).slice(0,30);
}
function normalizeGdacs(payload){
  const features=Array.isArray(payload?.features)?payload.features:[];
  return features.map(feature=>{
    const p=feature?.properties||{},g=feature?.geometry||{};
    let track=[];
    if(g.type==='Point'&&Array.isArray(g.coordinates))track=[g.coordinates];
    else if(g.type==='LineString'&&Array.isArray(g.coordinates))track=g.coordinates;
    else if(g.type==='MultiLineString'&&Array.isArray(g.coordinates))track=g.coordinates.flat();
    else if(g.type==='MultiPoint'&&Array.isArray(g.coordinates))track=g.coordinates;
    if(!track.length){
      const lon=Number(p.longitude??p.lon??p.lng),lat=Number(p.latitude??p.lat);
      if(Number.isFinite(lat)&&Number.isFinite(lon))track=[[lon,lat]];
    }
    track=track.filter(c=>Array.isArray(c)&&Number.isFinite(Number(c[0]))&&Number.isFinite(Number(c[1]))&&Math.abs(Number(c[1]))<=90&&Math.abs(Number(c[0]))<=180).map(c=>[Number(c[0]),Number(c[1])]);
    return {id:String(p.eventid??p.eventId??p.id??''),name:String(p.name??p.eventname??p.eventName??'Unnamed tropical cyclone'),
      alertLevel:String(p.alertlevel??p.alertLevel??p.alert??'unknown').toLowerCase(),
      fromDate:p.fromdate??p.fromDate??null,toDate:p.todate??p.toDate??null,
      country:String(p.country??p.iso3??''),severity:p.severity??null,url:p.htmlurl??p.url??null,
      geometryType:g.type||null,track};
  }).filter(x=>x.track.length);
}
function parsePagasaThreatPage(html='',pageUrl='https://www.pagasa.dost.gov.ph/tropical-cyclone/tc-threat-potential-forecast',textExtractor=x=>String(x)){
  const text=textExtractor(html),links=extractLinks(html);
  const pdf=links.find(x=>/TC.?Threat Potential Forecast PDF/i.test(x.title))||links.find(x=>/\.pdf(?:$|\?)/i.test(x.url))||null;
  const dateMatch=text.match(/Date\s*:\s*([^\n]+)/i);
  return {available:Boolean(text||pdf),pageUrl,pdfUrl:pdf?.url||null,pdfTitle:pdf?.title||null,
    forecastPeriod:dateMatch?.[1]?.trim()||null,text:text.slice(0,4500),relevantLines:relevantLines(text)};
}
module.exports={extractLinks,relevantLines,normalizeGdacs,parsePagasaThreatPage};
