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

# Native unstructured-grid fallback: when ecCodes cannot expose computed
# coordinate arrays, sample the nearest point through its generic iterator.
class FakeIteratorEcCodes:
    def codes_get_array(self, gid, key):
        raise RuntimeError('Key/value not found')
    def codes_grib_iterator_new(self, gid, flags):
        assert flags == 0
        return iter([(14.0, 121.0, 10.0), (14.6, 121.0, 22.5), (15.0, 121.0, 30.0)])
    def codes_grib_iterator_next(self, iterator):
        try:
            return next(iterator)
        except StopIteration:
            return None
    def codes_grib_iterator_delete(self, iterator):
        pass

value, sample_lat, sample_lon, method = m.sample_grib_point(
    object(), FakeIteratorEcCodes(), 14.5995, 120.9842
)
assert value == 22.5
assert sample_lat == 14.6
assert sample_lon == 121.0
assert method == 'iterator_nearest'

# ECMWF failover defaults to multiple official mirrors, with bounded per-mirror time.
assert m.ecmwf_sources() == ['aws', 'google', 'azure', 'ecmwf']
assert 20 <= m.ecmwf_source_timeout_seconds() <= 38
print('PASS: DWD unstructured-grid iterator sampling fallback and bounded ECMWF mirror list.')
