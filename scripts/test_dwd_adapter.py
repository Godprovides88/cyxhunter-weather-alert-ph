#!/usr/bin/env python3
"""Offline tests for DWD v1 directory discovery and URL parsing."""
import importlib.util
from pathlib import Path
p = Path(__file__).with_name("fetch_and_sample.py")
spec = importlib.util.spec_from_file_location("fetch_and_sample", p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

# Simulate the percent-encoded run directory names returned by Apache indexes.
original = m.dwd_listing
def fake_listing(url):
    if url.endswith("/p/T_2M/r/"):
        return ["../", "2026-12-27T18%3A00/", "2026-12-28T00%3A00/"]
    if url.endswith("/p/TOT_PREC/r/"):
        return ["../", "2026-12-27T18%3A00/", "2026-12-28T00%3A00/"]
    if url.endswith("/p/U_10M/r/") or url.endswith("/p/V_10M/r/"):
        return ["../", "2026-12-27T18%3A00/"]
    if url.endswith("/s/"):
        return ["../", "PT006H00M.grib2", "PT012H00M.grib2", "PT018H00M.grib2"]
    raise AssertionError(url)
m.dwd_listing = fake_listing
assert m.dwd_run_dirs("T_2M") == ["2026-12-28T00:00", "2026-12-27T18:00"]
assert m.dwd_run_dirs("U_10M") == ["2026-12-27T18:00"]
assert m.dwd_steps("T_2M", "2026-12-27T18:00") == {
    6: m.DWD_ROOT + "/p/T_2M/r/2026-12-27T18%3A00/s/PT006H00M.grib2",
    12: m.DWD_ROOT + "/p/T_2M/r/2026-12-27T18%3A00/s/PT012H00M.grib2",
    18: m.DWD_ROOT + "/p/T_2M/r/2026-12-27T18%3A00/s/PT018H00M.grib2",
}
m.dwd_listing = original
print("PASS: DWD v1 run discovery, percent-encoded run URLs and forecast-step parsing.")
