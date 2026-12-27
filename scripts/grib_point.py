#!/usr/bin/python3
"""Sample decoded GRIB2 fields at the nearest grid point.
Usage: grib_point.py FILE.grib2 LAT LON
Outputs JSON; never downloads model data itself.
"""
import json, math, sys
try:
    from eccodes import (codes_grib_new_from_file, codes_get, codes_get_array, codes_release)
except Exception as exc:
    print(json.dumps({"ok": False, "error": "Python ecCodes binding unavailable", "detail": str(exc)}))
    sys.exit(2)

def distance2(a_lat, a_lon, lat, lon):
    dlon = ((a_lon - lon + 180.0) % 360.0) - 180.0
    return (a_lat - lat) ** 2 + (math.cos(math.radians(lat)) * dlon) ** 2

def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: grib_point.py FILE LAT LON")
    path, lat, lon = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    fields = []
    with open(path, "rb") as stream:
        while True:
            gid = codes_grib_new_from_file(stream)
            if gid is None:
                break
            try:
                lats = codes_get_array(gid, "latitudes")
                lons = codes_get_array(gid, "longitudes")
                vals = codes_get_array(gid, "values")
                if len(lats) != len(lons) or len(lats) != len(vals) or len(vals) == 0:
                    continue
                idx = min(range(len(vals)), key=lambda i: distance2(float(lats[i]), float(lons[i]), lat, lon))
                value = float(vals[idx])
                if not math.isfinite(value) or abs(value) > 1e30:
                    value = None
                def get(key):
                    try: return codes_get(gid, key)
                    except Exception: return None
                fields.append({"shortName": get("shortName"), "name": get("name"), "units": get("units"),
                    "stepRange": get("stepRange"), "validityDate": get("validityDate"), "validityTime": get("validityTime"),
                    "latitude": float(lats[idx]), "longitude": float(lons[idx]), "value": value})
            finally:
                codes_release(gid)
    print(json.dumps({"ok": True, "file": path, "requested": {"latitude": lat, "longitude": lon}, "fields": fields}))

if __name__ == "__main__":
    main()
