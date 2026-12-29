#!/usr/bin/env python3
"""Non-invasive compatibility audit for ECCC GDPS and NOAA AIGFS.
Downloads only a small number of real GRIB2 forecast files and samples Manila.
This script does NOT add either source to operational consensus.
"""
import datetime as dt
import html.parser
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

UA = os.environ.get("WEATHER_USER_AGENT", "CYXHUNTER WEATHER ALERT PH (open data audit)")
LAT, LON = 14.5995, 120.9842
MAX_BYTES = 80 * 1024 * 1024

class Links(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.items = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() == "a":
            href = dict(attrs).get("href")
            if href:
                self.items.append(href)

def request_bytes(url, limit=MAX_BYTES, timeout=22):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        status = getattr(r, "status", 200)
        content_type = r.headers.get("Content-Type", "")
        data = r.read(limit + 1)
    if len(data) > limit:
        raise RuntimeError(f"file exceeds audit cap ({limit} bytes)")
    return data, status, content_type

def listing(url):
    data, status, ctype = request_bytes(url, limit=2_000_000, timeout=18)
    parser = Links()
    parser.feed(data.decode("utf-8", "replace"))
    return [urllib.parse.urljoin(url, x) for x in parser.items], status, ctype

def inspect_grib(path, source):
    try:
        import eccodes
    except Exception as exc:
        return {"ok": False, "error": f"ecCodes unavailable: {type(exc).__name__}: {exc}",
                "pythonExecutable": sys.executable, "pythonVersion": sys.version,
                "sysPath": sys.path, "eccodesModuleCandidates": [
                    "/usr/lib/python3/dist-packages/eccodes",
                    "/opt/venv/lib/python3.11/site-packages/eccodes"
                ]}
    messages = []
    with open(path, "rb") as f:
        while len(messages) < 100:
            gid = eccodes.codes_grib_new_from_file(f)
            if gid is None:
                break
            try:
                def get(k):
                    try: return eccodes.codes_get(gid, k)
                    except Exception: return None
                try:
                    lats = eccodes.codes_get_array(gid, "latitudes")
                    lons = eccodes.codes_get_array(gid, "longitudes")
                    vals = eccodes.codes_get_array(gid, "values")
                    if len(vals) and len(lats) == len(lons) == len(vals):
                        def dist(i):
                            dx = ((float(lons[i])-LON+180)%360)-180
                            return (float(lats[i])-LAT)**2 + (0.97*dx)**2
                        ix = min(range(len(vals)), key=dist)
                        sample = {"latitude": float(lats[ix]), "longitude": float(lons[ix]),
                                  "value": float(vals[ix])}
                    else:
                        sample = {"error": "coordinate/value arrays have incompatible sizes"}
                except Exception as e:
                    sample = {"error": f"point sampling failed: {type(e).__name__}: {e}"}
                messages.append({
                    "shortName": get("shortName"), "name": get("name"), "units": get("units"),
                    "typeOfLevel": get("typeOfLevel"), "level": get("level"),
                    "stepType": get("stepType"), "stepRange": get("stepRange"),
                    "gridType": get("gridType"), "Ni": get("Ni"), "Nj": get("Nj"),
                    "numberOfPoints": get("numberOfPoints"), "sample": sample
                })
            finally:
                eccodes.codes_release(gid)
    return {"ok": bool(messages), "messageCount": len(messages), "messages": messages,
            "source": source, "fileBytes": os.path.getsize(path)}

def audit_gdps():
    errors = []
    now = dt.datetime.now(dt.timezone.utc)
    for hour in (12, 0):
        base = f"https://dd.weather.gc.ca/today/model_gdps/15km/{hour:02d}/006/"
        try:
            urls, status, ctype = listing(base)
            gribs = [u for u in urls if u.lower().endswith(".grib2")]
            # Surface temperature is the first target; inspect any matching actual file.
            candidates = [u for u in gribs if re.search(r"(AirTemp|TMP|Temperature)", u, re.I)]
            if not candidates:
                candidates = [u for u in gribs if re.search(r"(UGRD|VGRD|Precip)", u, re.I)]
            if not candidates:
                raise RuntimeError(f"directory returned {len(gribs)} GRIB2 files but no recognized surface sample")
            target = candidates[0]
            data, _, ct = request_bytes(target)
            if not data.startswith(b"GRIB"):
                raise RuntimeError("downloaded payload does not begin with GRIB magic")
            with tempfile.NamedTemporaryFile(suffix=".grib2", delete=False) as tmp:
                tmp.write(data); path = tmp.name
            try:
                decoded = inspect_grib(path, target)
            finally:
                os.unlink(path)
            return {"status": "sampled" if decoded.get("ok") else "downloaded_decode_failed",
                    "source": "Environment and Climate Change Canada GDPS",
                    "directory": base, "directoryHttpStatus": status,
                    "availableGribFiles": len(gribs), "sampleUrl": target,
                    "sample": decoded, "contentType": ct}
        except Exception as exc:
            errors.append(f"{hour:02d}Z: {type(exc).__name__}: {exc}")
    return {"status": "unavailable", "source": "Environment and Climate Change Canada GDPS",
            "errors": errors}

def audit_aigfs():
    errors = []
    today = dt.datetime.now(dt.timezone.utc).date()
    for day_offset in range(0, 3):
        day = today - dt.timedelta(days=day_offset)
        for cycle in (18, 12, 6, 0):
            token = f"{day:%Y%m%d}"
            base = f"https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/prod/aigfs.{token}/{cycle:02d}/model/atmos/grib2/"
            try:
                urls, status, ctype = listing(base)
                target_name = f"aigfs.t{cycle:02d}z.sfc.f006.grib2"
                matches = [u for u in urls if u.rstrip("/").endswith(target_name)]
                if not matches:
                    raise RuntimeError(f"directory reachable but {target_name} not listed")
                target = matches[0]
                data, _, ct = request_bytes(target)
                if not data.startswith(b"GRIB"):
                    raise RuntimeError("downloaded payload does not begin with GRIB magic")
                with tempfile.NamedTemporaryFile(suffix=".grib2", delete=False) as tmp:
                    tmp.write(data); path = tmp.name
                try:
                    decoded = inspect_grib(path, target)
                finally:
                    os.unlink(path)
                return {"status": "sampled" if decoded.get("ok") else "downloaded_decode_failed",
                        "source": "NOAA AIGFS",
                        "directory": base, "directoryHttpStatus": status,
                        "sampleUrl": target, "sample": decoded, "contentType": ct}
            except Exception as exc:
                errors.append(f"{token}/{cycle:02d}Z: {type(exc).__name__}: {exc}")
    return {"status": "unavailable", "source": "NOAA AIGFS", "errors": errors[-8:]}

def main():
    started = time.monotonic()
    runtime = {"pythonExecutable": sys.executable, "pythonVersion": sys.version.split()[0]}
    try:
        import eccodes
        runtime["eccodesVersion"] = str(eccodes.codes_get_api_version())
        runtime["eccodesModulePath"] = str(eccodes.__file__)
    except Exception as exc:
        runtime["eccodesImportError"] = f"{type(exc).__name__}: {exc}"
    result = {
        "ok": True, "auditOnly": True, "runtime": runtime,
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "location": {"latitude": LAT, "longitude": LON, "label": "Manila test point"},
        "sources": [audit_gdps(), audit_aigfs()],
        "consensusImpact": "none; candidate sources are not registered or counted in consensus",
        "limits": {"maxSampleFileBytes": MAX_BYTES, "samplePoint": "nearest grid point to Manila",
                   "purpose": "availability, GRIB2 decoding, metadata and point-sampling validation"},
        "elapsedSeconds": round(time.monotonic()-started, 2)
    }
    print(json.dumps(result, separators=(",", ":"), default=str))

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        sys.exit(1)
