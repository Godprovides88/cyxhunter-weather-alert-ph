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

# ECMWF defaults to the public AWS replica, then official portal fallback.
old_sources = os.environ.pop('ECMWF_SOURCES', None)
assert m.ecmwf_sources() == ['aws', 'ecmwf']
assert m.ecmwf_source_timeout_seconds() == 65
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



# Exercise ECMWF source failover: the first mirror fails, the official portal
# succeeds, and the result identifies the mirror that supplied the GRIB fields.
import sys
import types
class FakeClient:
    def __init__(self, source):
        self.source = source
    def retrieve(self, **kwargs):
        if self.source == 'aws':
            time.sleep(0.08)
        Path(kwargs['target']).write_bytes(b'GRIB' + b'1' * 120)
package = types.ModuleType('ecmwf')
package.__path__ = []
submodule = types.ModuleType('ecmwf.opendata')
submodule.Client = FakeClient
sys.modules['ecmwf'] = package
sys.modules['ecmwf.opendata'] = submodule
old_sources_env = os.environ.get('ECMWF_SOURCES')
os.environ['ECMWF_SOURCES'] = 'aws,ecmwf'
original_decode, original_aggregate = m.decode, m.aggregate
original_interrupt_after = m.interrupt_after
from contextlib import contextmanager
@contextmanager
def short_deadline(seconds, label):
    with original_interrupt_after(0.02, label):
        yield
m.interrupt_after = short_deadline
m.decode = lambda path, lat, lon: [{'shortName': 'mock', 'value': 1.0}]
m.aggregate = lambda fields: [{'date': '2026-12-29', 'temperature_2m_max': 28.0, 'temperature_2m_min': 25.0, 'precipitation_sum': 1.0, 'wind_speed_10m_max': 12.0}]
with tempfile.TemporaryDirectory() as tmp:
    result = m.ecmwf(14.6, 121.0, tmp)
    assert result['sourceMirror'] == 'ecmwf'
    assert result['sourceFallbacksAttempted'] == ['aws/thermodynamics']
    assert len(result['downloads']) == 2
    assert result['sourceFallbacksAttempted'] == ['aws/thermodynamics']
m.decode, m.aggregate = original_decode, original_aggregate
m.interrupt_after = original_interrupt_after
if old_sources_env is None:
    os.environ.pop('ECMWF_SOURCES', None)
else:
    os.environ['ECMWF_SOURCES'] = old_sources_env
sys.modules.pop('ecmwf.opendata', None)
sys.modules.pop('ecmwf', None)

# Exercise DWD orchestration without network or ecCodes: all four parameters,
# twenty six-hour forecast steps, bounded downloads, sequential decode.
params = ['T_2M', 'TOT_PREC', 'U_10M', 'V_10M']
run = '2026-12-28T18:00'
original_run_dirs, original_steps = m.dwd_run_dirs, m.dwd_steps
original_http, original_decode, original_aggregate = m.http_grib, m.decode, m.aggregate
m.dwd_run_dirs = lambda param: [run]
m.dwd_steps = lambda param, selected_run: {h: f'https://example.invalid/{param}/{h}.grib2' for h in range(6, 121, 6)}
def fake_http(url, target, timeout=35, attempts=3):
    Path(target).write_bytes(b'GRIB' + b'0' * 120)
    return 124
def fake_decode(path, lat, lon):
    return [{'shortName': 'mock', 'value': 1.0}]
m.http_grib = fake_http
m.decode = fake_decode
m.aggregate = lambda fields: [{'date': '2026-12-29', 'temperature_2m_max': 28.0, 'temperature_2m_min': 25.0, 'precipitation_sum': 1.0, 'wind_speed_10m_max': 12.0, 'temperature_sample_count': 4, 'wind_sample_count': 4}]
with tempfile.TemporaryDirectory() as tmp:
    result = m.dwd(14.6, 121.0, tmp)
    assert result['requestedForecastFiles'] == 80
    assert result['downloadedForecastFiles'] == 80
    assert result['decodedForecastFiles'] == 80
    assert result['coverageComplete'] is True
    assert result['downloadConcurrency'] == 6
    assert result['downloadBytes'] == 80 * 124
    assert result['downloadSeconds'] >= 0
    assert result['decodeSeconds'] >= 0
    assert result['daily'][0]['date'] == '2026-12-29'
m.dwd_run_dirs, m.dwd_steps = original_run_dirs, original_steps
m.http_grib, m.decode, m.aggregate = original_http, original_decode, original_aggregate

print('PASS: ECMWF timed-out mirror failover, DWD GRIB step URL parsing, and 80-file bounded acquisition orchestration.')
