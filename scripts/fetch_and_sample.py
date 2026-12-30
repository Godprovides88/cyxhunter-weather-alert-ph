#!/usr/bin/python3
"""Download official ECMWF/NOAA GRIB2 forecasts and derive defensible daily samples.

Temperature extrema are extrema of the downloaded 6-hourly samples, not a claim
of hourly-resolution extrema. Accumulated precipitation is de-accumulated by
forecast step where GRIB metadata identifies cumulative-from-cycle-start fields.
"""
import concurrent.futures
import contextlib
import datetime as dt
import json
import math
import os
import sys
import tempfile
import time
import urllib.parse
import re
import signal
import subprocess
import urllib.request
import urllib.error
import warnings
import importlib
import faulthandler
from html.parser import HTMLParser
from pathlib import Path

# Emit Python fatal-error tracebacks to stderr if a native extension crashes.
faulthandler.enable(file=sys.stderr, all_threads=True)

# ecCodes is loaded lazily inside the guarded adapter flow. Importing it at
# module startup could terminate Python before main() emitted its JSON error.
_ECCODES = None
_ECCODES_WARNINGS = []

def load_eccodes():
    global _ECCODES
    if _ECCODES is not None:
        return _ECCODES
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            _ECCODES = importlib.import_module("eccodes")
        except Exception as exc:
            detail = "; ".join(str(item.message) for item in caught)
            suffix = f"; import warnings: {detail}" if detail else ""
            raise RuntimeError(f"ecCodes Python/native library initialization failed: {exc}{suffix}") from exc
        _ECCODES_WARNINGS.extend(str(item.message) for item in caught)
    for message in _ECCODES_WARNINGS:
        print(f"ecCodes warning: {message}", file=sys.stderr, flush=True)
    return _ECCODES

UA = os.environ.get('WEATHER_USER_AGENT', 'CYXHUNTER WEATHER ALERT PH (weather data client)')
UTC = dt.timezone.utc
MANILA = dt.timezone(dt.timedelta(hours=8))
# Prioritize a reliable five-day operational window; longer ranges can be
# enabled explicitly after the source pipeline is stable.
FORECAST_MAX_HOUR = max(24, min(120, int(os.environ.get('DIRECT_FORECAST_MAX_HOUR', '72'))))
FORECAST_HOURS = tuple(range(6, FORECAST_MAX_HOUR + 1, 6))
# DWD's global native grid is large. Start with a 48-hour operational slice;
# extend to 72 hours only after measured extraction performance is acceptable.
DWD_FORECAST_MAX_HOUR = 48  # Fixed eight-step operational window until longer-range performance is validated.


def http_grib(url, target, timeout=35, attempts=3):
    # Retry transient connection resets and server errors with bounded backoff.
    # Do not retry missing forecast files (404) or invalid GRIB payloads.
    last_error = None
    for attempt in range(1, max(1, int(attempts)) + 1):
        req = urllib.request.Request(url, headers={
            'User-Agent': UA,
            'Accept': 'application/octet-stream',
        })
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                data = response.read()
            if len(data) < 100 or b'GRIB' not in data[:32]:
                raise RuntimeError('Source did not return a valid GRIB message; the forecast file may not be published.')
            Path(target).write_bytes(data)
            return len(data)
        except urllib.error.HTTPError as exc:
            if exc.code in (404, 410):
                raise RuntimeError(f'Official source file is not published (HTTP {exc.code}).') from exc
            last_error = exc
            if exc.code not in (408, 425, 429, 500, 502, 503, 504) or attempt == max(1, int(attempts)):
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            last_error = exc
            if attempt == max(1, int(attempts)):
                raise RuntimeError(f'Transient source connection failed after {attempt} attempts: {type(exc).__name__}: {exc}') from exc
        time.sleep(1.5 * attempt)
    raise RuntimeError(f'Source download failed after retries: {last_error}')


def nearest(latitudes, longitudes, lat, lon):
    def distance(i):
        dlon = ((float(longitudes[i]) - lon + 180) % 360) - 180
        return (float(latitudes[i]) - lat) ** 2 + (math.cos(math.radians(lat)) * dlon) ** 2
    return min(range(len(latitudes)), key=distance)


def safe_get(gid, key, default=None):
    # Use the lazily loaded module, not a local variable from decode().
    # The previous implementation referenced an undefined global `codes_get`,
    # silently replacing every GRIB metadata field with its default.
    try:
        eccodes = load_eccodes()
        return eccodes.codes_get(gid, key)
    except Exception:
        return default


def sample_grib_point(gid, eccodes, lat, lon):
    """Sample the closest valid grid point, including ecCodes iterator grids.

    Regular-grid coordinate arrays are preferred. Native unstructured grids may
    not expose the computed `latitudes`/`longitudes` keys or nearest-neighbour
    API; the ecCodes iterator is the supported generic fallback for those grids.
    """
    try:
        lats = eccodes.codes_get_array(gid, 'latitudes')
        lons = eccodes.codes_get_array(gid, 'longitudes')
        values = eccodes.codes_get_array(gid, 'values')
        if len(values) and len(lats) == len(lons) == len(values):
            index = nearest(lats, lons, lat, lon)
            return float(values[index]), float(lats[index]), float(lons[index]), 'coordinate_arrays'
    except Exception:
        pass

    iterator_new = getattr(eccodes, 'codes_grib_iterator_new', None)
    iterator_next = getattr(eccodes, 'codes_grib_iterator_next', None)
    iterator_delete = getattr(eccodes, 'codes_grib_iterator_delete', None)
    if not (iterator_new and iterator_next and iterator_delete):
        raise RuntimeError('grid has no usable coordinate arrays and ecCodes iterator API is unavailable')
    iterator = iterator_new(gid, 0)
    best = None
    try:
        while True:
            item = iterator_next(iterator)
            if not item:
                break
            point_lat, point_lon, point_value = item
            if point_value is None:
                continue
            point_lat, point_lon, point_value = float(point_lat), float(point_lon), float(point_value)
            if not all(math.isfinite(v) for v in (point_lat, point_lon, point_value)) or abs(point_value) > 1e30:
                continue
            dlon = ((point_lon - lon + 180.0) % 360.0) - 180.0
            distance = (point_lat - lat) ** 2 + (math.cos(math.radians(lat)) * dlon) ** 2
            if best is None or distance < best[0]:
                best = (distance, point_value, point_lat, point_lon)
    finally:
        iterator_delete(iterator)
    if best is None:
        raise RuntimeError('ecCodes iterator returned no valid grid points')
    return best[1], best[2], best[3], 'iterator_nearest'


def decode(path, lat, lon):
    eccodes = load_eccodes()
    codes_grib_new_from_file = eccodes.codes_grib_new_from_file
    codes_release = eccodes.codes_release
    decoded = []
    with open(path, 'rb') as stream:
        while True:
            gid = codes_grib_new_from_file(stream)
            if gid is None:
                break
            try:
                value, point_lat, point_lon, sampling_method = sample_grib_point(gid, eccodes, lat, lon)
                if not math.isfinite(value) or abs(value) > 1e30:
                    value = None
                decoded.append({
                    'shortName': safe_get(gid, 'shortName'),
                    'paramId': safe_get(gid, 'paramId'),
                    'units': safe_get(gid, 'units'),
                    'value': value,
                    'sampleLatitude': point_lat,
                    'sampleLongitude': point_lon,
                    'samplingMethod': sampling_method,
                    'validityDate': safe_get(gid, 'validityDate'),
                    'validityTime': safe_get(gid, 'validityTime', 0),
                    'startStep': safe_get(gid, 'startStep'),
                    'endStep': safe_get(gid, 'endStep'),
                    'stepType': safe_get(gid, 'stepType'),
                    'stepRange': safe_get(gid, 'stepRange'),
                    'typeOfLevel': safe_get(gid, 'typeOfLevel'),
                    'level': safe_get(gid, 'level'),
                })
            finally:
                codes_release(gid)
    return decoded


def decode_coordinate_values(path):
    """Read the native ICON cell-centre coordinates from a CLAT or CLON GRIB."""
    eccodes = load_eccodes()
    result = None
    with open(path, 'rb') as stream:
        while True:
            gid = eccodes.codes_grib_new_from_file(stream)
            if gid is None:
                break
            try:
                values = eccodes.codes_get_array(gid, 'values')
                if values is not None and len(values):
                    result = [float(value) for value in values]
                    break
            finally:
                eccodes.codes_release(gid)
    if not result:
        raise RuntimeError(f'No coordinate values found in DWD grid file: {Path(path).name}')
    if not all(math.isfinite(value) for value in result):
        raise RuntimeError(f'DWD grid coordinate file contains non-finite values: {Path(path).name}')
    return result


def nearest_grid_index(latitudes, longitudes, lat, lon):
    if not latitudes or len(latitudes) != len(longitudes):
        raise RuntimeError('DWD CLAT/CLON arrays are empty or have different lengths')
    return nearest(latitudes, longitudes, lat, lon)


def decode_dwd_with_grid(path, lat, lon, grid_latitudes, grid_longitudes, grid_index=None):
    """Read only the selected native ICON cell, avoiding Python-sized global arrays.

    DWD's CLAT/CLON arrays define the native cell order. ecCodes exposes
    codes_get_double_element(), which retrieves one value by zero-based index;
    this avoids allocating and copying a ~2.9-million-element NumPy array into
    Python for every forecast field. The GRIB field size is checked first.
    """
    eccodes = load_eccodes()
    index = grid_index if grid_index is not None else nearest_grid_index(
        grid_latitudes, grid_longitudes, lat, lon
    )
    decoded = []
    get_size = getattr(eccodes, 'codes_get_size', None)
    get_element = getattr(eccodes, 'codes_get_double_element', None)
    if not callable(get_size) or not callable(get_element):
        raise RuntimeError('ecCodes single-value accessors codes_get_size/codes_get_double_element are unavailable')
    with open(path, 'rb') as stream:
        while True:
            gid = eccodes.codes_grib_new_from_file(stream)
            if gid is None:
                break
            try:
                value_count = int(get_size(gid, 'values'))
                if value_count != len(grid_latitudes):
                    raise RuntimeError(
                        f'ICON grid size mismatch: field has {value_count} values; '
                        f'CLAT/CLON have {len(grid_latitudes)} cells'
                    )
                value = float(get_element(gid, 'values', index))
                if not math.isfinite(value) or abs(value) > 1e30:
                    value = None
                decoded.append({
                    'shortName': safe_get(gid, 'shortName'),
                    'paramId': safe_get(gid, 'paramId'),
                    'units': safe_get(gid, 'units'),
                    'value': value,
                    'sampleLatitude': float(grid_latitudes[index]),
                    'sampleLongitude': float(grid_longitudes[index]),
                    'samplingMethod': 'dwd_clat_clon_index_single_value',
                    'gridValueCount': value_count,
                    'validityDate': safe_get(gid, 'validityDate'),
                    'validityTime': safe_get(gid, 'validityTime', 0),
                    'startStep': safe_get(gid, 'startStep'),
                    'endStep': safe_get(gid, 'endStep'),
                    'stepType': safe_get(gid, 'stepType'),
                    'stepRange': safe_get(gid, 'stepRange'),
                    'typeOfLevel': safe_get(gid, 'typeOfLevel'),
                    'level': safe_get(gid, 'level'),
                })
            finally:
                eccodes.codes_release(gid)
    return decoded


def valid_datetime(field):
    try:
        stamp = dt.datetime.strptime(
            str(field['validityDate']) + f"{int(field.get('validityTime') or 0):04d}",
            '%Y%m%d%H%M'
        ).replace(tzinfo=UTC)
        return stamp
    except (ValueError, TypeError, KeyError):
        return None


def local_date(field):
    stamp = valid_datetime(field)
    return stamp.astimezone(MANILA).date().isoformat() if stamp else None


def normalize_temperature(field):
    value = field['value']
    unit = (field.get('units') or '').lower()
    return value - 273.15 if unit in ('k', 'kelvin') else value


def normalize_precipitation(field):
    value = field['value']
    unit = (field.get('units') or '').lower().replace(' ', '')
    if unit in ('m', 'metre', 'metres', 'meter', 'meters'):
        return value * 1000.0
    # kg m-2 is numerically equivalent to mm liquid-water depth.
    if unit in ('kgm**-2', 'kgm-2', 'kg/m^2', 'mm') or 'kg' in unit:
        return value
    return value


def is_level(field, expected):
    level = field.get('level')
    return level is None or int(level) == expected


def aggregate(fields):
    buckets = {}
    valid_fields = [f for f in fields if f.get('value') is not None and local_date(f)]
    valid_fields.sort(key=lambda f: (int(f.get('endStep') or 0), valid_datetime(f) or dt.datetime.min.replace(tzinfo=UTC)))
    precipitation_fields = []

    for field in valid_fields:
        date = local_date(field)
        bucket = buckets.setdefault(date, {'temps': [], 'precip': [], 'precipSignatures': {}, 'precipModes': {}, 'u': {}, 'v': {}, 'fieldCount': 0})
        bucket['fieldCount'] += 1
        name = str(field.get('shortName') or '').lower()
        value = field['value']
        level = field.get('level')
        if name in ('2t', 't2m') and is_level(field, 2):
            bucket['temps'].append(normalize_temperature(field))
        elif name in ('tp', 'apcp', 'prate', 'tot_prec'):
            precip = normalize_precipitation(field)
            start_step, end_step = field.get('startStep'), field.get('endStep')
            step_type = str(field.get('stepType') or '').lower()
            signature = '|'.join(str(field.get(k) if field.get(k) is not None else 'na') for k in ('shortName','units','stepType','startStep','endStep','stepRange'))
            bucket['precipSignatures'][signature] = bucket['precipSignatures'].get(signature, 0) + 1
            if step_type == 'accum' and start_step is not None and end_step is not None:
                precipitation_fields.append((field, precip, int(start_step), int(end_step)))
        elif name in ('10u', 'u10', 'ugrd') and (level is None or int(level) == 10):
            stamp = valid_datetime(field)
            key = stamp.isoformat() if stamp else str(field.get('validityDate')) + str(field.get('validityTime'))
            bucket['u'][key] = value
        elif name in ('10v', 'v10', 'vgrd') and (level is None or int(level) == 10):
            stamp = valid_datetime(field)
            key = stamp.isoformat() if stamp else str(field.get('validityDate')) + str(field.get('validityTime'))
            bucket['v'][key] = value

    # NOAA may publish both cumulative-from-cycle-start totals (0..N hours)
    # and rolling six-hour interval totals (N-6..N) for the same valid time.
    # Never add both representations. Prefer the exact six-hour interval; use
    # a de-accumulated cumulative value only when that interval is absent.
    by_end = {}
    for field, amount, start_step, end_step in precipitation_fields:
        by_end.setdefault(end_step, []).append((field, amount, start_step, end_step))

    previous_cumulative = None
    selected_precip = []
    for end_step in sorted(by_end):
        candidates = by_end[end_step]
        interval = [x for x in candidates if x[2] > 0 and x[3] - x[2] == 6]
        cumulative = [x for x in candidates if x[2] == 0]
        chosen = None
        if interval:
            chosen = sorted(interval, key=lambda x: (str(x[0].get('shortName')), str(x[0].get('units'))))[0]
        elif cumulative:
            current = sorted(cumulative, key=lambda x: (str(x[0].get('shortName')), str(x[0].get('units'))))[0]
            increment = current[1] if previous_cumulative is None else current[1] - previous_cumulative
            previous_cumulative = current[1]
            if increment < -1e-6:
                increment = current[1]
            chosen = (current[0], increment, current[2], current[3])
        if chosen:
            field, amount, _, _ = chosen
            selected_precip.append((local_date(field), amount, 'interval' if chosen[2] > 0 else 'cumulative_deaccumulated'))
        # Keep the cumulative baseline current even when an interval was preferred.
        if cumulative:
            previous_cumulative = sorted(cumulative, key=lambda x: (str(x[0].get('shortName')), str(x[0].get('units'))))[0][1]

    for date, amount, mode in selected_precip:
        if date not in buckets:
            buckets[date] = {'temps': [], 'precip': [], 'precipSignatures': {}, 'precipModes': {}, 'u': {}, 'v': {}, 'fieldCount': 0}
        bucket = buckets[date]
        if amount >= 0:
            bucket['precip'].append(amount)
            bucket['precipModes'][mode] = bucket['precipModes'].get(mode, 0) + 1

    daily = []
    for date, bucket in sorted(buckets.items()):
        paired_wind = [math.hypot(u, bucket['v'][key]) * 3.6
                       for key, u in bucket['u'].items() if key in bucket['v']]
        row = {
            'date': date,
            'temperature_2m_max': round(max(bucket['temps']), 2) if bucket['temps'] else None,
            'temperature_2m_min': round(min(bucket['temps']), 2) if bucket['temps'] else None,
            'precipitation_sum': round(sum(bucket['precip']), 2) if bucket['precip'] else None,
            'wind_speed_10m_max': round(max(paired_wind), 2) if paired_wind else None,
            'temperature_sample_count': len(bucket['temps']),
            'precipitation_interval_count': len(bucket['precip']),
            'precipitation_metadata_signatures': [
                {'signature': key, 'count': count} for key, count in sorted(bucket['precipSignatures'].items())
            ],
            'precipitation_selected_modes': bucket['precipModes'],
            'wind_sample_count': len(paired_wind),
            'sampling_interval_hours': 6,
        }
        if any(row[key] is not None for key in ('temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'wind_speed_10m_max')):
            daily.append(row)
    return daily


def ecmwf_sources():
    """Return configured official ECMWF Open Data mirrors in fallback order."""
    raw = os.environ.get('ECMWF_SOURCES', 'aws,google,azure,ecmwf')
    allowed = {'aws', 'ecmwf', 'google', 'azure'}
    sources = []
    for item in raw.split(','):
        source = item.strip().lower()
        if source in allowed and source not in sources:
            sources.append(source)
    if not sources:
        raise RuntimeError('ECMWF_SOURCES contains no supported source. Use aws,google,azure,ecmwf.')
    return sources


def ecmwf_source_timeout_seconds():
    """Bound each mirror attempt while leaving time for later mirrors."""
    try:
        configured = int(os.environ.get('ECMWF_SOURCE_TIMEOUT_SECONDS', '12'))
    except (TypeError, ValueError):
        configured = 12
    return max(8, min(20, configured))


def ecmwf_total_timeout_seconds():
    """Bound the complete sequential mirror failover window."""
    try:
        configured = int(os.environ.get('ECMWF_TOTAL_TIMEOUT_SECONDS', '65'))
    except (TypeError, ValueError):
        configured = 65
    return max(30, min(90, configured))


@contextlib.contextmanager
def interrupt_after(seconds, label):
    """Interrupt a blocking mirror retrieval on Linux before the parent deadline."""
    if not hasattr(signal, 'setitimer') or not hasattr(signal, 'SIGALRM'):
        yield
        return
    previous_handler = signal.getsignal(signal.SIGALRM)
    previous_timer = signal.getitimer(signal.ITIMER_REAL)
    def expired(_signum, _frame):
        raise TimeoutError(f'{label} exceeded its {seconds}s acquisition budget')
    signal.signal(signal.SIGALRM, expired)
    signal.setitimer(signal.ITIMER_REAL, float(seconds))
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, *previous_timer)
        signal.signal(signal.SIGALRM, previous_handler)


def adapter_log(message):
    print(f'[adapter-progress] {message}', file=sys.stderr, flush=True)


def ecmwf_source_attempt(source, lat, lon, tmp):
    """Run one ECMWF mirror in an isolated worker process."""
    groups = [
        ("thermodynamics", ["2t", "tp"]),
        ("wind", ["10u", "10v"]),
    ]
    os.environ["TQDM_DISABLE"] = "1"
    try:
        from ecmwf.opendata import Client
    except Exception as exc:
        raise RuntimeError(f"ECMWF client import failed: {type(exc).__name__}: {exc}") from exc

    client = Client(source=source)
    all_fields, downloads, timings = [], [], {}
    total_bytes = 0
    source_started = time.monotonic()
    for group_name, params in groups:
        adapter_log(f'ECMWF mirror={source} stage=download group={group_name}')
        target = str(Path(tmp) / f"ecmwf-{source}-{group_name}.grib2")
        log_path = Path(tmp) / f"ecmwf-{source}-{group_name}.log"
        started = time.monotonic()
        try:
            with open(log_path, "w", encoding="utf-8") as log_stream:
                with contextlib.redirect_stdout(log_stream), contextlib.redirect_stderr(log_stream):
                    client.retrieve(
                        type="fc", stream="oper", resol="0p25",
                        param=params, step=list(FORECAST_HOURS), target=target
                    )
            file_path = Path(target)
            if not file_path.exists():
                raise RuntimeError("retrieval returned without creating a GRIB2 file")
            file_size = file_path.stat().st_size
            if file_size < 100:
                raise RuntimeError(f"downloaded file is too small ({file_size} bytes)")
            fields = decode(target, lat, lon)
            if not fields:
                raise RuntimeError(f"GRIB2 file ({file_size} bytes) contained no decodable messages")
            all_fields.extend(fields)
            total_bytes += file_size
            downloads.append({"group": group_name, "parameters": params,
                              "downloadBytes": file_size, "decodedFields": len(fields),
                              "source": source})
        except Exception as exc:
            log_tail = log_path.read_text(encoding="utf-8", errors="replace")[-900:] if log_path.exists() else ""
            raise RuntimeError(
                f"{source}/{group_name}: {type(exc).__name__}: {exc}" +
                ((" | client log: " + log_tail) if log_tail else "")
            ) from exc
        finally:
            timings[group_name] = round(time.monotonic() - started, 2)

    daily = aggregate(all_fields)
    if not daily:
        raise RuntimeError(f"{source}: decoded {len(all_fields)} fields but no supported daily values were extracted")
    return {
        "run": "Latest available ECMWF Open Data operational cycle",
        "daily": daily,
        "fieldCount": len(all_fields),
        "downloadBytes": total_bytes,
        "downloads": downloads,
        "downloadTimingsSeconds": timings,
        "totalAcquisitionSeconds": round(time.monotonic() - source_started, 2),
        "samplingIntervalHours": 6,
        "sourceMirror": source,
    }


def ecmwf(lat, lon, tmp):
    """Try isolated mirrors with per-source and whole-acquisition deadlines."""
    source_errors = []
    source_budget = ecmwf_source_timeout_seconds()
    total_budget = ecmwf_total_timeout_seconds()
    acquisition_started = time.monotonic()
    for source in ecmwf_sources():
        elapsed_before = time.monotonic() - acquisition_started
        remaining = total_budget - elapsed_before
        if remaining < 5:
            source_errors.append(f'{source}: skipped; total ECMWF acquisition budget exhausted')
            adapter_log(f'ECMWF mirror={source} stage=skipped reason=total-budget-exhausted')
            break
        attempt_budget = max(5, min(source_budget, int(remaining)))
        adapter_log(f'ECMWF mirror={source} stage=started hardBudgetSeconds={attempt_budget} totalRemainingSeconds={remaining:.1f}')
        command = [sys.executable, str(Path(__file__).resolve()),
                   '_ecmwf_source_worker', source, str(lat), str(lon), str(tmp)]
        started = time.monotonic()
        try:
            completed = subprocess.run(
                command, capture_output=True, text=True, timeout=attempt_budget,
                check=False, env={**os.environ, 'TQDM_DISABLE':'1', 'PYTHONUNBUFFERED':'1'}
            )
            stderr = completed.stderr[-1800:]
            if completed.returncode != 0:
                detail = stderr.strip() or completed.stdout.strip() or f'worker exit code {completed.returncode}'
                source_errors.append(f'{source}: {detail}')
                adapter_log(f'ECMWF mirror={source} stage=finished failed=True elapsedSeconds={time.monotonic()-started:.1f}')
                continue
            lines = [line.strip() for line in completed.stdout.splitlines() if line.strip()]
            result = json.loads(lines[-1]) if lines else None
            if not isinstance(result, dict) or not result.get('daily'):
                source_errors.append(f'{source}: worker returned no validated daily data')
                continue
            result['sourceFallbacksAttempted'] = [x.split(':', 1)[0] for x in source_errors]
            adapter_log(f'ECMWF mirror={source} stage=finished failed=False elapsedSeconds={time.monotonic()-started:.1f}')
            return result
        except subprocess.TimeoutExpired:
            source_errors.append(f'{source}: hard timeout after {attempt_budget}s; worker terminated before failover')
            adapter_log(f'ECMWF mirror={source} stage=hard-timeout budgetSeconds={attempt_budget} elapsedSeconds={time.monotonic()-started:.1f}')
        except Exception as exc:
            source_errors.append(f'{source}: worker error: {type(exc).__name__}: {exc}')
            adapter_log(f'ECMWF mirror={source} stage=finished failed=True elapsedSeconds={time.monotonic()-started:.1f}')
    detail = ' || '.join(source_errors[-4:]) or 'No configured ECMWF mirror could be used.'
    raise RuntimeError(f"ECMWF Open Data acquisition failed within {total_budget}s total budget across configured mirrors ({', '.join(ecmwf_sources())}): {detail}")

def noaa_url(day, cycle, forecast_hour, lat, lon):
    filename = f'gfs.t{cycle:02d}z.pgrb2.0p25.f{forecast_hour:03d}'
    query = {
        'file': filename,
        'lev_2_m_above_ground': 'on',
        'lev_10_m_above_ground': 'on',
        'lev_surface': 'on',
        'var_TMP': 'on', 'var_APCP': 'on',
        'var_UGRD': 'on', 'var_VGRD': 'on',
        'subregion': '',
        'leftlon': str(max(0, lon - 0.5)),
        'rightlon': str(min(360, lon + 0.5)),
        'toplat': str(min(90, lat + 0.5)),
        'bottomlat': str(max(-90, lat - 0.5)),
        'dir': f'/gfs.{day}/{cycle:02d}/atmos',
    }
    return 'https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl?' + urllib.parse.urlencode(query)


def noaa(lat, lon, tmp):
    now = dt.datetime.now(UTC)
    attempts = []
    candidates = []
    for offset in (0, 1):
        day = (now - dt.timedelta(days=offset)).strftime('%Y%m%d')
        for cycle in (18, 12, 6, 0):
            if offset == 0 and cycle > now.hour - 2:
                continue
            candidates.append((day, cycle))

    for day, cycle in candidates:
        jobs = [(fh, str(Path(tmp) / f'noaa-{day}-{cycle:02d}-f{fh:03d}.grib2')) for fh in FORECAST_HOURS]
        def fetch_one(job):
            fh, target = job
            url = noaa_url(day, cycle, fh, lat, lon)
            try:
                size = http_grib(url, target)
                return fh, decode(target, lat, lon), size, None
            except Exception as exc:
                return fh, [], 0, str(exc)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(fetch_one, jobs))
        fields = []
        downloaded = 0
        for fh, decoded, size, error in results:
            if error:
                attempts.append(f'f{fh:03d}: {error}')
            else:
                fields.extend(decoded)
                downloaded += 1
        # Require a meaningful multi-step run, not a single isolated lead.
        missing_hours = [fh for fh, decoded, size, error in results if error]
        if downloaded >= 4 and fields:
            daily = aggregate(fields)
            if daily:
                return {
                    'run': f'{day} {cycle:02d}Z', 'daily': daily,
                    'fieldCount': len(fields), 'downloadedForecastFiles': downloaded,
                    'requestedForecastFiles': len(jobs),
                    'missingForecastHours': missing_hours,
                    'coverageComplete': downloaded == len(jobs),
                    'samplingIntervalHours': 6,
                }
            attempts.append(
                f'{day} {cycle:02d}Z: downloaded {downloaded}/{len(jobs)} files, '
                f'decoded {len(fields)} GRIB fields, but no supported daily fields were extracted.'
            )
            continue
        attempts.append(f'{day} {cycle:02d}Z: downloaded {downloaded}/{len(jobs)} forecast files; at least 4 are required.')

    detail = attempts[-1] if attempts else 'No recent forecast cycle available.'
    raise RuntimeError('NOAA NOMADS GFS acquisition failed: ' + detail)



DWD_ROOT = 'https://opendata.dwd.de/weather/nwp/v1/m/icon'

class Hrefs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.values = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() == 'a':
            href = dict(attrs).get('href')
            if href:
                self.values.append(href)

def dwd_listing(url):
    last_error = None
    for attempt in range(1, 3):
        req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,*/*'})
        try:
            with urllib.request.urlopen(req, timeout=12) as response:
                html = response.read(2_000_000).decode('utf-8', 'replace')
            parser = Hrefs()
            parser.feed(html)
            return parser.values
        except Exception as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(attempt)
    raise RuntimeError(f'DWD directory listing failed for {url}: {type(last_error).__name__}: {last_error}')

def dwd_run_dirs(param):
    url = f'{DWD_ROOT}/p/{param}/r/'
    hrefs = dwd_listing(url)
    runs = []
    for href in hrefs:
        href_decoded = urllib.parse.unquote(href)
        match = re.fullmatch(r'(20\d{2}-\d{2}-\d{2}T\d{2}:00)/?', href_decoded)
        if match:
            runs.append(match.group(1))
    return sorted(set(runs), reverse=True)

def dwd_steps(param, run):
    run_token = urllib.parse.quote(run, safe='-T')
    url = f'{DWD_ROOT}/p/{param}/r/{run_token}/s/'
    hrefs = dwd_listing(url)
    steps = {}
    for href in hrefs:
        filename = urllib.parse.unquote(href.rstrip('/').split('/')[-1])
        match = re.fullmatch(r'PT(\d{3})H(\d{2})M\.grib2', filename)
        if match:
            hour = int(match.group(1)) + int(match.group(2)) / 60
            if hour.is_integer():
                steps[int(hour)] = urllib.parse.urljoin(url, href)
    return steps

def dwd(lat, lon, tmp):
    started = time.monotonic()
    adapter_log('DWD stage=run-directory-discovery started')
    params = {'T_2M':'temperature', 'TOT_PREC':'precipitation', 'U_10M':'u_wind', 'V_10M':'v_wind'}
    # Directory listings are independent; fetch them concurrently to avoid
    # serially spending the network timeout on four index pages.
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        run_lists = list(pool.map(dwd_run_dirs, params))
    run_discovery_seconds = round(time.monotonic() - started, 2)
    adapter_log(f'DWD stage=run-directory-discovery finished elapsedSeconds={run_discovery_seconds} runCounts=' + json.dumps({p: len(v) for p, v in zip(params, run_lists)}))
    run_sets = {param:set(runs) for param, runs in zip(params, run_lists)}
    common = set.intersection(*run_sets.values()) if run_sets else set()
    if not common:
        available = {p: sorted(v, reverse=True)[:2] for p, v in run_sets.items()}
        raise RuntimeError(f'DWD ICON Global: no common published cycle across required variables. Latest directories: {available}')
    run = sorted(common, reverse=True)[0]

    # DWD's ICON native grid publishes cell-centre coordinates as separate
    # CLAT and CLON GRIB parameters. Use the selected forecast cycle when
    # available; otherwise use the newest common coordinate cycle because
    # these coordinates describe the static model grid.
    coordinate_runs = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        coord_run_lists = list(pool.map(dwd_run_dirs, ('CLAT', 'CLON')))
    for param, runs in zip(('CLAT', 'CLON'), coord_run_lists):
        coordinate_runs[param] = runs
    coord_common = set(coordinate_runs['CLAT']).intersection(coordinate_runs['CLON'])
    if not coord_common:
        raise RuntimeError(f'DWD ICON Global: CLAT/CLON coordinate cycles are unavailable. Latest directories: {coordinate_runs}')
    coord_run = run if run in coord_common else sorted(coord_common, reverse=True)[0]

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        step_lists = list(pool.map(lambda param: dwd_steps(param, run), params))
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        coord_step_lists = list(pool.map(lambda param: dwd_steps(param, coord_run), ('CLAT', 'CLON')))
    coord_step_maps = {param: steps for param, steps in zip(('CLAT', 'CLON'), coord_step_lists)}
    if not coord_step_maps['CLAT'] or not coord_step_maps['CLON']:
        raise RuntimeError(f'DWD ICON Global: CLAT/CLON coordinate GRIB files are not published for cycle {coord_run}.')
    coord_common_steps = set(coord_step_maps['CLAT']).intersection(coord_step_maps['CLON'])
    if not coord_common_steps:
        raise RuntimeError(f'DWD ICON Global: CLAT/CLON have no matching forecast step for coordinate cycle {coord_run}.')
    coord_step = 0 if 0 in coord_common_steps else min(coord_common_steps)
    step_discovery_seconds = round(time.monotonic() - started, 2) - run_discovery_seconds
    adapter_log(f'DWD stage=forecast-step-discovery finished elapsedSeconds={step_discovery_seconds} stepCounts=' + json.dumps({p: len(v) for p, v in zip(params, step_lists)}) + f' selectedDwdHours={DWD_FORECAST_MAX_HOUR}')
    step_maps = {param: steps for param, steps in zip(params, step_lists)}
    wanted = [hour for hour in FORECAST_HOURS if hour <= DWD_FORECAST_MAX_HOUR]
    common_steps = [h for h in wanted if all(h in step_maps[p] for p in params)]
    if len(common_steps) < 8:
        coverage = {p: sorted(set(wanted).intersection(steps)) for p, steps in step_maps.items()}
        raise RuntimeError(f'DWD ICON Global: only {len(common_steps)} common six-hour steps are published for run {run}; coverage={coverage}')

    coordinate_jobs = [
        ('CLAT', coord_step, coord_step_maps['CLAT'][coord_step]),
        ('CLON', coord_step, coord_step_maps['CLON'][coord_step]),
    ]
    jobs = [(param, hour, step_maps[param][hour]) for param in params for hour in common_steps]
    workers = max(4, min(8, int(os.environ.get('DWD_DOWNLOAD_WORKERS', '8'))))
    downloaded, failures = [], []
    download_started = time.monotonic()
    adapter_log(f'DWD stage=download started requestedFiles={len(jobs)} workers={workers} commonSteps={len(common_steps)} forecastWindowHours={DWD_FORECAST_MAX_HOUR} perFileTimeoutSeconds=15 retries=1')

    def fetch_one(job):
        param, hour, url = job
        target = Path(tmp) / f'dwd_{param}_{hour:03d}.grib2'
        size = http_grib(url, target, timeout=15, attempts=1)
        return param, hour, str(target), size

    # Download concurrently, but decode sequentially. DWD ICON Global files
    # contain large native-grid fields; sequential decoding limits peak RAM on
    # small Render instances while still reducing network wall time.
    completed = 0
    all_jobs = coordinate_jobs + jobs
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(fetch_one, job): job for job in all_jobs}
        for future in concurrent.futures.as_completed(futures):
            job = futures[future]
            try:
                downloaded.append(future.result())
            except Exception as exc:
                failures.append(f'{job[0]} +{job[1]}h: {type(exc).__name__}: {exc}')
            completed += 1
            if completed % 8 == 0 or completed == len(all_jobs):
                adapter_log(f'DWD stage=download progress completed={completed}/{len(all_jobs)} succeeded={len(downloaded)} failed={len(failures)}')

    download_seconds = round(time.monotonic() - download_started, 2)
    byte_total = sum(item[3] for item in downloaded)
    adapter_log(f'DWD stage=download finished elapsedSeconds={download_seconds} downloadedFiles={len(downloaded)} failedFiles={len(failures)} bytes={byte_total}')
    decode_started = time.monotonic()
    downloaded_by_param = {param: (target, size) for param, hour, target, size in downloaded if param in ('CLAT', 'CLON')}
    if 'CLAT' not in downloaded_by_param or 'CLON' not in downloaded_by_param:
        raise RuntimeError('DWD ICON Global: failed to download both CLAT and CLON grid-coordinate fields; native-grid sampling cannot be validated.')
    grid_latitudes = decode_coordinate_values(downloaded_by_param['CLAT'][0])
    grid_longitudes = decode_coordinate_values(downloaded_by_param['CLON'][0])
    if len(grid_latitudes) != len(grid_longitudes):
        raise RuntimeError(f'DWD ICON Global: CLAT/CLON grid size mismatch ({len(grid_latitudes)} vs {len(grid_longitudes)}).')
    grid_index = nearest_grid_index(grid_latitudes, grid_longitudes, lat, lon)
    adapter_log(f'DWD stage=grid-coordinates finished cells={len(grid_latitudes)} sampleIndex={grid_index} sampleLatitude={grid_latitudes[grid_index]:.5f} sampleLongitude={grid_longitudes[grid_index]:.5f} coordinateRun={coord_run} coordinateStep={coord_step}')
    fields = []
    decode_failures = 0
    forecast_downloaded = [item for item in downloaded if item[0] not in ('CLAT', 'CLON')]
    for param, hour, target, size in sorted(forecast_downloaded, key=lambda item: (item[0], item[1])):
        try:
            field_decode_started = time.monotonic()
            decoded = decode_dwd_with_grid(target, lat, lon, grid_latitudes, grid_longitudes, grid_index=grid_index)
            adapter_log(f'DWD stage=single-cell-extraction param={param} hour={hour} elapsedSeconds={time.monotonic()-field_decode_started:.2f} decodedMessages={len(decoded)}')
            if not decoded:
                raise RuntimeError('downloaded GRIB2 file contained no decodable point fields')
            for field in decoded:
                # DWD v1 parameter directory is authoritative; normalize its
                # local aliases before shared aggregation.
                if param == 'T_2M':
                    field['shortName'] = '2t'
                    field['units'] = field.get('units') or 'K'
                    field['level'] = 2
                elif param == 'TOT_PREC':
                    field['shortName'] = 'tot_prec'
                    field['units'] = field.get('units') or 'kg m-2'
                elif param == 'U_10M':
                    field['shortName'] = '10u'
                    field['units'] = field.get('units') or 'm s-1'
                    field['level'] = 10
                elif param == 'V_10M':
                    field['shortName'] = '10v'
                    field['units'] = field.get('units') or 'm s-1'
                    field['level'] = 10
                fields.append(field)
        except Exception as exc:
            decode_failures += 1
            failures.append(f'{param} +{hour}h decode: {type(exc).__name__}: {exc}')

    decode_seconds = round(time.monotonic() - decode_started, 2)
    adapter_log(f'DWD stage=decode finished elapsedSeconds={decode_seconds} decodedFiles={len(forecast_downloaded)-decode_failures} decodeFailures={decode_failures} fields={len(fields)}')
    daily = aggregate(fields)
    if not daily:
        detail = '; '.join(failures[:5])
        raise RuntimeError('DWD ICON Global files were retrieved but no valid daily point forecast could be formed.' + (f' {detail}' if detail else ''))
    missing_hours = sorted({int(match.group(1)) for item in failures if (match := re.search(r'\+(\d+)h', item))})
    return {
        'run': run.replace('T', ' ') + 'Z',
        'daily': daily,
        'fieldCount': len(fields),
        'downloadedForecastFiles': len(forecast_downloaded),
        'decodedForecastFiles': len(forecast_downloaded) - decode_failures,
        'gridCoordinateFiles': len(downloaded_by_param),
        'gridCellCount': len(grid_latitudes),
        'nearestGridIndex': grid_index,
        'requestedForecastFiles': len(jobs),
        'missingForecastHours': missing_hours,
        'coverageComplete': not failures and len(common_steps) == len(wanted),
        'samplingIntervalHours': 6,
        'downloadBytes': byte_total,
        'totalAcquisitionSeconds': round(time.monotonic() - started, 2),
        'runDiscoverySeconds': run_discovery_seconds,
        'stepDiscoverySeconds': step_discovery_seconds,
        'downloadSeconds': download_seconds,
        'decodeSeconds': decode_seconds,
        'averageDecodeSecondsPerFile': round(decode_seconds / max(1, len(forecast_downloaded)), 2),
        'downloadConcurrency': workers,
        'sourceGrid': 'DWD ICON Global native unstructured grid; nearest cell selected from separate official CLAT/CLON GRIB fields',
        'forecastWindowHours': min(FORECAST_MAX_HOUR, DWD_FORECAST_MAX_HOUR),
        'dwdSamplingMode': 'single_native_grid_cell_value',
        'dwdForecastMaxHour': DWD_FORECAST_MAX_HOUR,
        'dwdDownloadWorkers': workers,
        'dwdPerFileTimeoutSeconds': 15,
        'pointSamplingMethods': sorted({field.get('samplingMethod', 'dwd_clat_clon_index') for field in fields}),
        'downloadFailures': failures[:12],
    }


def main():
    if len(sys.argv) == 6 and sys.argv[1] == '_ecmwf_source_worker':
        _, source, lat_arg, lon_arg, tmp = sys.argv[1:]
        result = ecmwf_source_attempt(source, float(lat_arg), float(lon_arg), tmp)
        print(json.dumps(result, allow_nan=False))
        return
    if len(sys.argv) != 4:
        raise RuntimeError('usage: fetch_and_sample.py MODEL LAT LON')
    model, lat, lon = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise RuntimeError('Latitude or longitude is outside valid bounds.')
    with tempfile.TemporaryDirectory(prefix='cyx-grib-') as tmp:
        if model == 'ecmwf_ifs':
            result = ecmwf(lat, lon, tmp)
        elif model == 'noaa_gfs':
            result = noaa(lat, lon, tmp)
        elif model == 'dwd_icon':
            result = dwd(lat, lon, tmp)
        else:
            raise RuntimeError('This model adapter is not enabled.')
        if not result['daily']:
            raise RuntimeError('GRIB2 files decoded, but no supported daily forecast fields were found at this coordinate.')
        print(json.dumps({
            'ok': True, 'model': model, 'decoder': 'ecCodes',
            'run': result['run'], 'fieldCount': result['fieldCount'],
            'samplingIntervalHours': result['samplingIntervalHours'],
            'downloadedForecastFiles': result.get('downloadedForecastFiles'),
            'requestedForecastFiles': result.get('requestedForecastFiles'),
            'missingForecastHours': result.get('missingForecastHours'),
            'coverageComplete': result.get('coverageComplete'),
            'sourceGrid': result.get('sourceGrid'),
            'downloadBytes': result.get('downloadBytes'),
            'downloads': result.get('downloads'),
            'downloadTimingsSeconds': result.get('downloadTimingsSeconds'),
            'totalAcquisitionSeconds': result.get('totalAcquisitionSeconds'),
            'runDiscoverySeconds': result.get('runDiscoverySeconds'),
            'stepDiscoverySeconds': result.get('stepDiscoverySeconds'),
            'downloadSeconds': result.get('downloadSeconds'),
            'decodeSeconds': result.get('decodeSeconds'),
            'downloadConcurrency': result.get('downloadConcurrency'),
            'downloadFailures': result.get('downloadFailures'),
            'gridCoordinateFiles': result.get('gridCoordinateFiles'),
            'gridCellCount': result.get('gridCellCount'),
            'nearestGridIndex': result.get('nearestGridIndex'),
            'pointSamplingMethods': result.get('pointSamplingMethods'),
            'sourceMirror': result.get('sourceMirror'),
            'sourceFallbacksAttempted': result.get('sourceFallbacksAttempted'),
            'daily': result['daily'],
        }, allow_nan=False))


if __name__ == '__main__':
    try:
        main()
    except BaseException as exc:
        # Also serialize SystemExit-style failures. Native process signals (for
        # example SIGSEGV) are reported by the Node parent with exit code/signal.
        print(json.dumps({'ok': False, 'error': f'{type(exc).__name__}: {exc}'}, allow_nan=False), flush=True)
        print(f'[adapter-error] {type(exc).__name__}: {exc}', file=sys.stderr, flush=True)
        # stdout is reserved for exactly one JSON response; diagnostics go to stderr.
