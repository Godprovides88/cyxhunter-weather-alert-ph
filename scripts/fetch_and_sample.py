#!/usr/bin/python3
"""Fetch a small official-source GRIB2 subset and sample it with ecCodes.
Only ECMWF Open Data and NOAA NOMADS are enabled in this release.
"""
import json, math, os, sys, tempfile, datetime, urllib.request, urllib.parse, subprocess
from pathlib import Path
from eccodes import codes_grib_new_from_file, codes_get, codes_get_array, codes_release

UA=os.environ.get('WEATHER_USER_AGENT','CYXHUNTER WEATHER ALERT PH (weather data client)')

def http(url, target):
    req=urllib.request.Request(url,headers={'User-Agent':UA,'Accept':'application/octet-stream'})
    with urllib.request.urlopen(req,timeout=60) as r:
        data=r.read()
    if len(data)<100 or not (data.startswith(b'GRIB') or b'GRIB' in data[:16]):
        raise RuntimeError('Official source did not return a GRIB2 file (possibly not yet published).')
    Path(target).write_bytes(data)

def nearest(latitudes,longitudes,lat,lon):
    def d(i):
        dl=((float(longitudes[i])-lon+180)%360)-180
        return (float(latitudes[i])-lat)**2+(math.cos(math.radians(lat))*dl)**2
    return min(range(len(latitudes)),key=d)

def decode(path,lat,lon):
    out=[]
    with open(path,'rb') as f:
        while True:
            gid=codes_grib_new_from_file(f)
            if gid is None: break
            try:
                lats=codes_get_array(gid,'latitudes'); lons=codes_get_array(gid,'longitudes'); vals=codes_get_array(gid,'values')
                if not len(vals): continue
                i=nearest(lats,lons,lat,lon); v=float(vals[i])
                if not math.isfinite(v) or abs(v)>1e30: v=None
                def get(k):
                    try:return codes_get(gid,k)
                    except:return None
                out.append({'shortName':get('shortName'),'units':get('units'),'value':v,'validityDate':get('validityDate'),'validityTime':get('validityTime'),'stepRange':get('stepRange')})
            finally: codes_release(gid)
    return out

def date_from_grib(f):
    try:return datetime.datetime.strptime(str(f['validityDate'])+f'{int(f["validityTime"]):04d}','%Y%m%d%H%M').date().isoformat()
    except:return None

def aggregate(fields):
    buckets={}
    for f in fields:
        d=date_from_grib(f)
        if not d or f['value'] is None: continue
        b=buckets.setdefault(d,{'t':[],'tp':[],'wind':[]})
        sn=f['shortName']; v=f['value']; unit=f['units'] or ''
        if sn in ('2t','t2m'):
            b['t'].append(v-273.15 if unit.lower() in ('k','kelvin') else v)
        elif sn in ('tp','apcp'):
            # ECMWF tp is metres accumulated over the forecast step; NOAA APCP is kg m-2 ~= mm.
            b['tp'].append(v*1000 if unit.lower() in ('m','metres','meter') else v)
        elif sn in ('10u','10v','u10','v10'):
            b['wind'].append(v)
    daily=[]
    for d,b in sorted(buckets.items()):
        row={'date':d,'temperature_2m_max':max(b['t']) if b['t'] else None,'temperature_2m_min':min(b['t']) if b['t'] else None,'precipitation_sum':sum(b['tp']) if b['tp'] else None,'wind_speed_10m_max':None}
        if len(b['wind'])>=2:
            # wind components are paired in field order in each forecast file; use maximum component magnitude.
            row['wind_speed_10m_max']=max(abs(x) for x in b['wind'])*3.6
        if any(row[k] is not None for k in ('temperature_2m_max','temperature_2m_min','precipitation_sum','wind_speed_10m_max')): daily.append(row)
    return daily

def ecmwf(lat,lon,tmp):
    try: from ecmwf.opendata import Client
    except Exception as e: raise RuntimeError('ECMWF client unavailable in container: '+str(e))
    client=Client(source='ecmwf')
    fields=[]; run=None
    # Request a compact set of surface fields at 24-hour steps. Public open-data availability is rolling.
    for step in (24,48,72,96,120):
        target=str(Path(tmp)/f'ecmwf-{step}.grib2')
        try:
            client.retrieve(type='fc',stream='oper',resol='0p25',param=['2t','tp','10u','10v'],step=step,target=target)
            fields.extend(decode(target,lat,lon))
        except Exception as e:
            if not fields: raise RuntimeError('ECMWF Open Data retrieval failed: '+str(e))
            break
    return {'run':'Latest available ECMWF Open Data operational cycle','daily':aggregate(fields),'fieldCount':len(fields)}

def noaa(lat,lon,tmp):
    now=datetime.datetime.now(datetime.timezone.utc)
    # NOMADS production cycles are four times daily. Try newest cycle first, then prior cycles.
    errors=[]; fields=[]; chosen=None
    for day_offset in (0,1):
      day=(now-datetime.timedelta(days=day_offset)).strftime('%Y%m%d')
      for cycle in (18,12,6,0):
        if day_offset==0 and cycle>now.hour-2: continue
        base=f'https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl'
        for fh in (24,48,72,96,120):
          filename=f'gfs.t{cycle:02d}z.pgrb2.0p25.f{fh:03d}'
          q={'file':filename,'lev_2_m_above_ground':'on','lev_surface':'on','var_TMP':'on','var_APCP':'on','var_UGRD':'on','var_VGRD':'on','subregion':'','leftlon':str(max(0,lon-0.5)),'rightlon':str(min(360,lon+0.5)),'toplat':str(min(90,lat+0.5)),'bottomlat':str(max(-90,lat-0.5)),'dir':f'/gfs.{day}/{cycle:02d}/atmos'}
          url=base+'?'+urllib.parse.urlencode(q)
          target=str(Path(tmp)/f'noaa-{fh}.grib2')
          try:
            http(url,target); fields.extend(decode(target,lat,lon)); chosen=f'{day} {cycle:02d}Z';
          except Exception as e:
            errors.append(str(e));
          if chosen and len(fields): break
        if chosen: break
      if chosen: break
    if not fields: raise RuntimeError('NOAA NOMADS GFS download failed: '+(errors[-1] if errors else 'No recent cycle available.'))
    return {'run':chosen,'daily':aggregate(fields),'fieldCount':len(fields)}

def main():
    if len(sys.argv)!=4: raise SystemExit('usage: fetch_and_sample.py MODEL LAT LON')
    model,lat,lon=sys.argv[1],float(sys.argv[2]),float(sys.argv[3])
    with tempfile.TemporaryDirectory(prefix='cyx-grib-') as tmp:
        if model=='ecmwf_ifs': result=ecmwf(lat,lon,tmp)
        elif model=='noaa_gfs': result=noaa(lat,lon,tmp)
        else: raise RuntimeError('This model adapter is not enabled.')
        if not result['daily']: raise RuntimeError('GRIB2 files downloaded but no supported daily fields could be decoded at this coordinate.')
        print(json.dumps({'ok':True,'model':model,'decoder':'ecCodes','run':result['run'],'fieldCount':result['fieldCount'],'daily':result['daily']}))

if __name__=='__main__':
    try: main()
    except Exception as e: print(json.dumps({'ok':False,'error':str(e)})); sys.exit(1)
