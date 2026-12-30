#!/usr/bin/env python3
"""Offline tests for DWD v1 directory discovery and URL parsing."""
import importlib.util
import tempfile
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

# DWD field extraction must use ecCodes single-value access, not materialize the
# full ~2.9-million-cell values array for every forecast file.
class FakeSingleValueEcCodes:
    def __init__(self):
        self.read = False
    def codes_grib_new_from_file(self, stream):
        if self.read:
            return None
        self.read = True
        return object()
    def codes_get_size(self, gid, key):
        assert key == 'values'
        return 3
    def codes_get_double_element(self, gid, key, index):
        assert key == 'values'
        assert index == 1
        return 27.25
    def codes_get_array(self, gid, key):
        raise AssertionError('DWD field decode must not allocate the full values array')
    def codes_get(self, gid, key):
        return {'shortName': '2t', 'paramId': 167, 'units': 'K'}.get(key)
    def codes_release(self, gid):
        pass

original_eccodes = m._ECCODES
m._ECCODES = FakeSingleValueEcCodes()
with tempfile.NamedTemporaryFile() as sample:
    sample.write(b'GRIB' + b'0' * 120)
    sample.flush()
    point = m.decode_dwd_with_grid(sample.name, 14.6, 121.0,
                                   [14.0, 14.6, 15.0], [121.0, 121.0, 121.0],
                                   grid_index=1)
    assert point[0]['value'] == 27.25
    assert point[0]['gridValueCount'] == 3
    assert point[0]['samplingMethod'] == 'dwd_clat_clon_index_single_value'
m._ECCODES = original_eccodes
print('PASS: DWD selected-cell extraction uses ecCodes single-value accessor without materializing full values arrays.')

# ECMWF failover defaults to multiple official mirrors, with bounded per-mirror time.
assert m.ecmwf_sources() == ['aws', 'google', 'azure', 'ecmwf']
assert 20 <= m.ecmwf_source_timeout_seconds() <= 38
print('PASS: DWD unstructured-grid iterator sampling fallback and bounded ECMWF mirror list.')


# DWD ICON uses separate official CLAT/CLON fields for native unstructured-grid sampling.
assert m.nearest_grid_index([14.0, 14.6, 15.0], [121.0, 121.0, 121.0], 14.5995, 120.9842) == 1
try:
    m.nearest_grid_index([14.0], [121.0, 122.0], 14.6, 121.0)
    raise AssertionError('Mismatched CLAT/CLON arrays must fail closed')
except RuntimeError as exc:
    assert 'different lengths' in str(exc)

# Exercise DWD orchestration offline: 48 forecast files plus two grid-coordinate files.
original_run_dirs, original_steps = m.dwd_run_dirs, m.dwd_steps
original_http = m.http_grib
original_grid_decode, original_field_decode, original_aggregate = m.decode_coordinate_values, m.decode_dwd_with_grid, m.aggregate
run = '2026-12-28T18:00'
m.dwd_run_dirs = lambda param: [run]
m.dwd_steps = lambda param, selected_run: {h: f'https://example.invalid/{param}/{h}.grib2' for h in range(6, 121, 6)}
def fake_http(url, target, timeout=35, attempts=3):
    Path(target).write_bytes(b'GRIB' + b'0' * 120)
    return 124
m.http_grib = fake_http
m.decode_coordinate_values = lambda path: [14.0, 14.6, 15.0] if '_CLAT_' in path else [121.0, 121.0, 121.0]
m.decode_dwd_with_grid = lambda path, lat, lon, grid_lats, grid_lons, grid_index=None: [{
    'shortName': 'mock', 'value': 1.0, 'sampleLatitude': grid_lats[1],
    'sampleLongitude': grid_lons[1], 'samplingMethod': 'dwd_clat_clon_index'
}]
m.aggregate = lambda fields: [{'date': '2026-12-29', 'temperature_2m_max': 28.0, 'temperature_2m_min': 25.0, 'precipitation_sum': 1.0, 'wind_speed_10m_max': 12.0, 'temperature_sample_count': 4, 'wind_sample_count': 4}]
with tempfile.TemporaryDirectory() as tmp:
    result = m.dwd(14.6, 121.0, tmp)
    assert result['requestedForecastFiles'] == 32
    assert result['downloadedForecastFiles'] == 32
    assert result['decodedForecastFiles'] == 32
    assert result['gridCoordinateFiles'] == 2
    assert result['gridCellCount'] == 3
    assert result['nearestGridIndex'] == 1
    assert result['coverageComplete'] is True
    assert result['downloadConcurrency'] == 8
    assert result['downloadBytes'] == 34 * 124
    assert result['forecastWindowHours'] == 48
    assert result['dwdForecastMaxHour'] == 48
    assert result['dwdDownloadWorkers'] == 8
    assert result['dwdPerFileTimeoutSeconds'] == 15
    assert result['dwdSamplingMode'] == 'single_native_grid_cell_value'
    assert result['daily'][0]['date'] == '2026-12-29'
m.dwd_run_dirs, m.dwd_steps, m.http_grib = original_run_dirs, original_steps, original_http
m.decode_coordinate_values, m.decode_dwd_with_grid, m.aggregate = original_grid_decode, original_field_decode, original_aggregate
print('PASS: DWD CLAT/CLON nearest-cell sampling and coordinate-aware 48-file acquisition orchestration.')
