#!/usr/bin/env python3
"""Offline tests for ECMWF mirror order and DWD listing normalization."""
import importlib.util
import os
import tempfile
import time
from pathlib import Path

p = Path(__file__).with_name('fetch_and_sample.py')
spec = importlib.util.spec_from_file_location('fetch_and_sample_adapters', p)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

# ECMWF defaults to bounded failover across official mirrors.
old_sources = os.environ.pop('ECMWF_SOURCES', None)
assert m.ecmwf_sources() == ['aws', 'google', 'azure', 'ecmwf']
assert m.ecmwf_source_timeout_seconds() == 12
assert m.ecmwf_total_timeout_seconds() == 65
os.environ['ECMWF_SOURCES'] = 'ecmwf,aws,ecmwf,invalid'
assert m.ecmwf_sources() == ['ecmwf', 'aws']
os.environ['ECMWF_SOURCES'] = 'invalid'
try:
    m.ecmwf_sources()
    raise AssertionError('Unsupported-only ECMWF source list should fail closed.')
except RuntimeError as exc:
    assert 'no supported source' in str(exc)
if old_sources is None:
    os.environ.pop('ECMWF_SOURCES', None)
else:
    os.environ['ECMWF_SOURCES'] = old_sources

# DWD parser handles URL-encoded cycle directories and absolute/relative file links.
original = m.dwd_listing
def fake_listing(url):
    if url.endswith('/s/'):
        return ['../', 'PT006H00M.grib2', '/weather/nwp/v1/m/icon/p/T_2M/r/2026-12-28T18%3A00/s/PT012H00M.grib2', 'PT120H00M.grib2', 'not-a-grib.txt']
    raise AssertionError(url)
m.dwd_listing = fake_listing
steps = m.dwd_steps('T_2M', '2026-12-28T18:00')
assert sorted(steps) == [6, 12, 120]
assert steps[6].endswith('/PT006H00M.grib2')
assert steps[12].endswith('/PT012H00M.grib2')
assert steps[120].endswith('/PT120H00M.grib2')
m.dwd_listing = original



# Exercise process-isolated ECMWF source failover: a stalled first mirror is
# killed at its hard deadline, then the next official mirror returns validated data.
import json
from types import SimpleNamespace
old_sources_env = os.environ.get('ECMWF_SOURCES')
os.environ['ECMWF_SOURCES'] = 'aws,ecmwf'
original_run = m.subprocess.run
worker_calls = []
def fake_worker(command, **kwargs):
    worker_calls.append((command, kwargs))
    if 'aws' in command:
        raise m.subprocess.TimeoutExpired(command, kwargs['timeout'])
    payload = {
        'sourceMirror': 'ecmwf',
        'daily': [{'date': '2026-12-29', 'temperature_2m_max': 28.0}],
        'downloads': [{'group': 'thermodynamics'}, {'group': 'wind'}],
    }
    return SimpleNamespace(returncode=0, stdout=json.dumps(payload) + '\n', stderr='')
m.subprocess.run = fake_worker
with tempfile.TemporaryDirectory() as tmp:
    result = m.ecmwf(14.6, 121.0, tmp)
    assert result['sourceMirror'] == 'ecmwf'
    assert result['sourceFallbacksAttempted'] == ['aws']
    assert len(result['downloads']) == 2
    assert worker_calls[0][1]['timeout'] == 12
    assert worker_calls[1][1]['timeout'] == 12
m.subprocess.run = original_run
if old_sources_env is None:
    os.environ.pop('ECMWF_SOURCES', None)
else:
    os.environ['ECMWF_SOURCES'] = old_sources_env

# Exercise DWD orchestration with separate CLAT/CLON coordinate fields.
params = ['T_2M', 'TOT_PREC', 'U_10M', 'V_10M']
run = '2026-12-28T18:00'
original_run_dirs, original_steps = m.dwd_run_dirs, m.dwd_steps
original_http = m.http_grib
original_grid_decode, original_field_decode, original_aggregate = m.decode_coordinate_values, m.decode_dwd_with_grid, m.aggregate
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
    assert result['daily'][0]['date'] == '2026-12-29'
m.dwd_run_dirs, m.dwd_steps = original_run_dirs, original_steps
m.http_grib, m.decode_coordinate_values, m.decode_dwd_with_grid, m.aggregate = original_http, original_grid_decode, original_field_decode, original_aggregate

print('PASS: ECMWF isolated mirror failover and DWD CLAT/CLON coordinate-aware forecast acquisition.')
