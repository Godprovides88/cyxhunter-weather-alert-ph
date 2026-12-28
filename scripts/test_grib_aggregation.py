#!/usr/bin/python3
"""Offline unit checks for GRIB daily aggregation; no network or GRIB file required."""
import importlib.util
import sys
import types
from pathlib import Path

# Aggregation tests do not need the native decoder; provide a tiny import stub.
eccodes = types.ModuleType('eccodes')
eccodes.codes_grib_new_from_file = lambda *_: None
eccodes.codes_get = lambda *_: None
eccodes.codes_get_array = lambda *_: []
eccodes.codes_release = lambda *_: None
sys.modules.setdefault('eccodes', eccodes)

SCRIPT = Path(__file__).with_name('fetch_and_sample.py')
spec = importlib.util.spec_from_file_location('fetch_and_sample', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def field(name, value, hour, *, units='', level=0, start=0, end=0, step_type='instant'):
    return {
        'shortName': name, 'value': value, 'units': units,
        'validityDate': 20261228, 'validityTime': hour,
        'startStep': start, 'endStep': end, 'stepType': step_type,
        'typeOfLevel': 'heightAboveGround' if level else 'surface',
        'level': level,
    }


def run():
    fields = [
        field('2t', 299.15, 0, units='K', level=2),
        field('2t', 302.15, 600, units='K', level=2),
        field('2t', 298.15, 1200, units='K', level=2),
        field('apcp', 1, 600, units='kg m-2', start=0, end=6, step_type='accum'),
        field('apcp', 3, 1200, units='kg m-2', start=0, end=12, step_type='accum'),
        # This lead verifies that increments are assigned to Manila valid dates.
        field('apcp', 5, 1800, units='kg m-2', start=0, end=18, step_type='accum'),
        field('10u', 3, 0, units='m s-1', level=10),
        field('10v', 4, 0, units='m s-1', level=10),
        field('10u', 6, 600, units='m s-1', level=10),
        field('10v', 8, 600, units='m s-1', level=10),
    ]
    daily = module.aggregate(fields)
    assert daily[0]['temperature_2m_max'] == 29.0
    assert daily[0]['temperature_2m_min'] == 25.0
    assert sum(row['precipitation_sum'] or 0 for row in daily) == 5.0
    assert daily[0]['wind_speed_10m_max'] == 36.0
    assert daily[0]['temperature_sample_count'] == 3
    assert daily[0]['wind_sample_count'] == 2
    assert daily[0]['precipitation_metadata_signatures']
    assert daily[0]['precipitation_metadata_signatures'][0]['signature'].startswith('apcp|kg m-2|accum|')

    # Mixed NOAA-style cumulative + rolling six-hour fields must not be added
    # together. Duplicate first-step cumulative messages are deduplicated too.
    mixed = [
        field('apcp', 1.0, 600, units='kg m-2', start=0, end=6, step_type='accum'),
        field('apcp', 1.0, 600, units='kg m-2', start=0, end=6, step_type='accum'),
        field('apcp', 3.0, 1200, units='kg m-2', start=0, end=12, step_type='accum'),
        field('apcp', 2.0, 1200, units='kg m-2', start=6, end=12, step_type='accum'),
        field('apcp', 5.0, 1800, units='kg m-2', start=0, end=18, step_type='accum'),
        field('apcp', 2.0, 1800, units='kg m-2', start=12, end=18, step_type='accum'),
    ]
    mixed_daily = module.aggregate(mixed)
    assert sum(row['precipitation_sum'] or 0 for row in mixed_daily) == 5.0, mixed_daily
    assert sum(row['precipitation_interval_count'] for row in mixed_daily) == 3, mixed_daily
    selected_modes = {}
    for row in mixed_daily:
        for mode, count in row['precipitation_selected_modes'].items():
            selected_modes[mode] = selected_modes.get(mode, 0) + count
    assert selected_modes == {'cumulative_deaccumulated': 1, 'interval': 2}, mixed_daily
    print('PASS: temperature conversion/extrema, cumulative de-accumulation, overlapping interval/cumulative deduplication, metadata audit, Manila date grouping, and paired U/V wind vector.')


if __name__ == '__main__':
    run()
