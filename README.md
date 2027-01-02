# CYXHUNTER WEATHER ALERT PH — v1.6.6

## v1.6.6 – Cyclone Lifecycle & Forecast Date Accuracy

- Corrects PAGASA Week-2 January date years when the PDF repeats the prior year.
- Classifies GDACS records as active, recent, historical or undated using available event dates/status.
- Separates historical cyclone records from active/recent monitoring in the dashboard.
- Keeps historical events out of the operational active/recent map while retaining them in the records list.
- Adds lifecycle counts and clearer event labels.
- Preserves PAGASA, GDACS, rainfall, ENSO and existing weather model integrations.
- Does not claim a reported GDACS geometry is an official forecast track or add unimplemented basin-wide LPA detection.

## v1.6.5 – PAGASA & GDACS Tropical Feed Reliability

- Fixed PAGASA TC Threat Potential page extraction by removing the 5,000-character truncation failure; parse full page text and forecast validity dates.
- Extracted the current PAGASA forecast PDF and added PDF text extraction through pypdf in the Docker Python environment.
- Added extraction of issue date, initialization, week-1/week-2 outlook statements and overall threat wording when present in the official PDF.
- Expanded official PAGASA bulletin/advisory retrieval and raised extraction limits to prevent navigation markup from hiding bulletin content.
- Corrected GDACS API path casing and added documented GDACS cyclone RSS fallbacks for 7-day and 3-month feeds.
- Added GeoRSS point, line and polygon parsing; distinguish reported event areas from tracks.
- Added explicit GDACS provider/error diagnostics and improved event geometry rendering.
- Added a six-minute tropical feed cache aligned with the GDACS feed refresh cadence.
- Preserved free-data-only architecture and existing rainfall, NCR, ENSO and weather model features.

## v1.6.4 – Tropical Disturbance & Typhoon Intelligence

- Added official PAGASA TC Threat Potential Forecast page/PDF discovery and forecast-period extraction.
- Added official PAGASA bulletin LPA and cyclone keyword screening with cautious status wording.
- Added GDACS free tropical-cyclone event API integration and normalized available event geometry for mapping.
- Added tropical disturbance map and reported-event track cards with source attribution.
- Added source availability diagnostics for PAGASA, GDACS, NOAA NOMADS, ECMWF Open Data and IBTrACS.
- Added targeted per-location Open-Meteo then MET Norway retry for missing rainfall points, bounded to three concurrent requests.
- Added explicit limitations: reported track geometry is not a forecast track; point-sampled model adapters are not a basin-wide low-pressure/vorticity tracker.
- Preserved existing free-data architecture, national/NCR rainfall monitoring, ENSO and model consensus features.

## v1.6.3 – Advanced NCR Weather Map

- Added a dedicated, zoomed-in interactive Metro Manila rainfall map separate from the national map.
- Added eight NCR city reference markers with city-name tooltips and clickable forecast popups.
- Added a selectable 24-hour, 48-hour, 72-hour and 7-day map overlay period.
- Colored NCR markers using the existing rainfall screening categories.
- Added an NCR map legend and mobile-responsive layout.
- Kept the national Philippines map and NCR rainfall cards unchanged.
- Map markers use reference-point model forecasts and are not barangay observations or official flood warnings.

## v1.6.2 – Dedicated NCR Rainfall Intelligence and Coverage Diagnostics

- Added a dedicated NCR panel that always lists Manila, Quezon City, Makati, Pasig, Taguig, Caloocan, Parañaque and Marikina.
- Added explicit available/unavailable status for each NCR reference location.
- Added national coverage diagnostics showing configured, available and unavailable location counts and names.
- Added NCR-specific 24-hour and 72-hour rainfall values independently of the national Top 10 ranking.
- Preserved missing forecast values as unavailable rather than displaying them as zero.
- Kept provider/source attribution, cached fallback and partial-coverage notices visible.

## v1.6.1 – NCR Rainfall Coverage

- Expanded rainfall screening from 28 to 35 reference locations.
- Added NCR city-level reference coordinates for Quezon City, Makati, Pasig, Taguig, Caloocan, Parañaque and Marikina, alongside Manila.
- NCR locations use the same 24-hour, 48-hour, 72-hour and 7-day rainfall accumulation pipeline, provider fallback, caching, hotspot ranking and map overlays.
- Clarified that NCR city points are reference-coordinate forecasts, not ward/barangay-level measurements or official flood warnings.

## v1.6.0 – Advanced Philippine Rainfall Intelligence

- Expanded rainfall screening from 12 to 28 representative Philippine city/town coordinates across major regions.
- Added 24-hour, 48-hour, 72-hour and 7-day accumulated daily forecast totals (daily forecast buckets, not rolling-hour estimates).
- Added selectable forecast periods for ranking and interactive map overlays.
- Added color-coded accumulation bands and a screening hotspot summary.
- Added downloadable vertical rainfall hotspot infographic.
- Clarified that the network is representative-point screening, not complete province-wide coverage or an official warning product.

## v1.5.1 – Rainfall Reliability Upgrade

- Added MET Norway fallback for the 12-location rainfall ranking when Open-Meteo is rate-limited or unavailable.
- Added bounded fallback concurrency (three locations at a time).
- Added shared in-flight request deduplication for rainfall ranking.
- Added a 30-minute successful-result snapshot cache and stale snapshot serving after refresh failures.
- Validated rainfall values without converting missing values to zero.
- Require at least six valid reference locations before returning a fallback ranking.
- Provider and partial-coverage status are returned to the dashboard.

## v1.5.0 – Philippine Weather Intelligence Center

- Added a PAGASA tropical cyclone bulletin monitor that retrieves public bulletin-page text and links directly to official PAGASA pages.
- Added a national rainfall screening for 28 selected Philippine reference locations using one multi-coordinate Open-Meteo forecast request.
- Added a ranked Top 10 rainfall outlook with 24-hour and 72-hour accumulation values, forecast-source attribution and update time.
- Added rainfall-screening markers to the existing interactive Philippine map, with per-location forecast details in map popups.
- Added explicit limitations: the city ranking is not a complete province-wide analysis, rainfall forecasts are not observations, and rainfall totals alone do not establish flood risk.
- Added independent refresh controls and server-side caching for the new monitoring endpoints.
- Preserved the existing weather dashboard, shareable infographic generator, Facebook caption workflow, ENSO monitoring and independent numerical model pipeline.
- No paid APIs, Windy integration or AI API dependencies were added.

## v1.4.2 – Caption Viewport Fix

- Improved missing-data handling in 9:16 weather graphics: unavailable gusts and other optional measurements are omitted rather than printed as placeholder values.
- Replaced unavailable apparent-temperature output with a clearly labeled estimated heat index when the available temperature and humidity support the calculation.
- Added a Facebook caption generator with forecast location, current conditions, rainfall accumulation, temperature range, provider, Philippine-time timestamp and official-warning disclaimer.
- Added one-click caption copying with a manual-copy fallback.
- Added tests for the updated infographic and caption controls.

## v1.4.0 – Viral Weather Intelligence Upgrade

- Added a shareable 9:16 weather report generator using the currently validated dashboard forecast.
- Added PNG download and native device sharing where supported; browsers without file sharing fall back to download.
- Share graphics include selected location, current conditions, rainfall accumulation, daily high/low, provider attribution, Philippine-time update timestamp, and an informational-not-official-warning disclaimer.
- Added mobile navigation for the monitoring sections.
- Added lightweight in-memory API throttling and a stricter request limit for resource-intensive direct model comparisons.
- Improved the main refresh lifecycle so the refresh control is restored after handled request/render errors.
- Synchronized package, visible application, and model diagnostic version reporting to v1.4.0 (updated to v1.4.2 in the current release).
- Retained the existing free-data providers and independent model acquisition pipeline. No Windy integration or paid AI API was added.


A standalone Philippine weather and climate monitoring website built with Node.js/Express, vanilla JavaScript, Leaflet and Chart.js. It uses free public data services and does not require a paid AI API.

## Included in v1.0.4

- Current conditions and 16-day daily weather forecast
- Daily rainfall forecast and calculated 24-hour, 72-hour, 5-, 7-, 10- and 15-day accumulation totals
- 7-, 10- and 15-day rainfall chart views
- 16-day daily high/low temperature trend and apparent temperature display
- ENSO monitoring using NOAA CPC Relative Oceanic Niño Index (RONI), with NOAA PSL MEI v2 and legacy ONI supporting data
- Seasonal model guidance through Open-Meteo Seasonal API (ECMWF SEAS5 where available), aggregated to monthly summaries (up to 7 months)
- Location search through Open-Meteo geocoding and browser geolocation
- Clickable OpenStreetMap map to select a forecast point
- Dark/light theme, responsive layout, source links and forecast limitations
- Express proxy/cache for upstream API calls
- v1.0.1: request deduplication, longer weather caching, stale-cache fallback during upstream errors/HTTP 429, provider cooldown handling, and cached NOAA ONI requests
- v1.0.4: automatic MET Norway Locationforecast fallback when Open-Meteo is unavailable or rate-limited; normalized fallback response for the existing dashboard; separate 15-minute fallback cache; provider metadata and source-aware health endpoint

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Deploy to Render (Docker)

1. Keep the current v1.1.1 deployment/repository state available for rollback.
2. Extract this ZIP and push the folder contents to the GitHub repository.
3. Render must deploy using the included Dockerfile / `render.yaml` (Docker runtime), not the old Node runtime.
4. Docker installs Node.js, Python 3, ecCodes command-line tools and Python bindings.
5. Keep `WEATHER_USER_AGENT` configured with a real contact address for MET Norway.
6. Verify `/api/health` and `/api/decoder-health` after deployment.

## Data services

- Weather forecast: Open-Meteo Forecast API — https://open-meteo.com/en/docs
- Seasonal model: Open-Meteo Seasonal API — https://open-meteo.com/en/docs/seasonal-forecast-api
- Geocoding: Open-Meteo Geocoding API — https://open-meteo.com/en/docs/geocoding-api
- ENSO primary: NOAA CPC RONI — https://www.cpc.ncep.noaa.gov/data/indices/RONI.ascii.txt
- ENSO supporting: NOAA PSL MEI v2 — https://psl.noaa.gov/data/correlation/meiv2.data
- ENSO historical: NOAA CPC legacy ONI — https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt
- Official Philippine advisories: PAGASA — https://www.pagasa.dost.gov.ph/
- Map tiles: OpenStreetMap — https://www.openstreetmap.org/copyright

## Forecast interpretation and limitations

- Rainfall accumulation is calculated by summing the model's daily precipitation forecast for the selected point. It is not a flood-depth estimate.
- Daily forecast data is short-range. The seasonal view is model guidance and is not an exact day-by-day forecast for 12 months. The chart displays available monthly aggregates only; fewer than 12 months may be returned.
- ONI is a climate indicator. The simple latest-season screening shown in the interface is not an official PAGASA ENSO declaration or advisory. Official ENSO assessments consider persistence and atmospheric indicators as well.
- Heat index is not identical to air temperature. Official PAGASA heat-index bulletins should be used for warnings.
- Always consult PAGASA and local government advisories for official warnings and decisions.

## Project structure

```text
cyxhunter-weather-alert-ph/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── server.js
├── package.json
├── render.yaml
├── .env.example
└── README.md
```

## Weather provider notes

- Primary weather provider: Open-Meteo Forecast API.
- Independent fallback: MET Norway Locationforecast 2.0 Compact API.
- MET Norway requires a descriptive User-Agent identifying the application and a contact address. Set `WEATHER_USER_AGENT` in Render environment variables to a real contact, for example `CYXHUNTER WEATHER ALERT PH/1.0.2 (contact: your-email@example.com)`.
- MET Norway fallback provides hourly and daily temperature, precipitation, humidity, wind, and weather-symbol-derived conditions for its available forecast period. Some fields not supplied by the fallback (such as precipitation probability, sunrise/sunset, and ET0) are returned as null. The current dashboard displays unavailable values as `--`.
- Always show the provider in API response `_meta.provider`; fallback responses also include `_meta.fallback: true`.


## v1.0.4 enhancements
- Adds an informational heat-index estimate from current air temperature and relative humidity when both are available.
- Displays active weather provider, backup status, cache status, and actual forecast-day coverage.
- Clarifies rainfall totals as sums of the active provider's available daily forecast values; shorter fallback horizons are not presented as full 15-day coverage.
- Preserves Open-Meteo primary, MET Norway fallback, NOAA ONI monitoring, and the existing dashboard layout.

Heat-index estimate is not an official PAGASA advisory. Follow PAGASA bulletins for official heat-index categories.


## v1.0.4 data accuracy fixes
- Null and missing numeric values remain unavailable; they are no longer silently formatted as zero.
- Rainfall accumulation periods longer than the returned daily forecast coverage display as unavailable instead of implying zero rainfall.
- Temperature trend title follows the actual number of daily forecast dates returned by the active provider.
- Heat-index estimate explicitly indicates when estimation is not applicable below the calculation threshold, rather than presenting a misleading blank value.
- ENSO panel displays the NOAA retrieval timestamp and indicates when cached/stale data is being shown.
- Preserves the v1.0.3 dashboard design, Open-Meteo primary provider, MET Norway fallback, rainfall calculations, seasonal forecast and NOAA ONI integration.

## Upgrade from v1.0.3
1. Back up the current repository/project ZIP.
2. Replace the repository project files with the contents of this release folder.
3. Keep existing Render environment variables, especially WEATHER_USER_AGENT if configured.
4. Commit and deploy the latest commit on Render.
5. Verify `/api/health` reports version `1.0.4`.
6. Test `/api/weather?lat=14.5995&lon=120.9842` and confirm null precipitation probability displays as unavailable in the dashboard.


## v1.1.1 — independent multi-model comparison

This release preserves the v1.0.4 dashboard, current-conditions endpoint, rainfall/temperature charts, seasonal guidance, NOAA ONI panel, location search, map, and the Open-Meteo → MET Norway fallback path.

### New model comparison

The new `/api/consensus?lat=14.5995&lon=120.9842` endpoint requests four explicitly pinned forecast models separately through the Open-Meteo Forecast API:

- ECMWF IFS (ecmwf_ifs025)
- NOAA/NCEP GFS (ncep_gfs_global)
- DWD ICON (icon_global)
- JMA GSM (jma_gsm)

It returns each model's daily forecast and a date-aligned comparison for daily maximum temperature, minimum temperature, precipitation sum, and maximum wind speed. For every date and variable it calculates arithmetic mean, median, minimum, maximum, spread, and the number of non-null values. Missing values are excluded, never converted to zero. The consensus label requires at least two available model forecasts. One available model is labelled single-model only.

### Independence and source caveats

The models are individually selected by model identifier, but all four are delivered through the Open-Meteo API. The model identity is not the same thing as four separate API vendors. MET Norway is not counted as a fifth vote: its documented global forecast source is ECMWF HRES, so counting it alongside ECMWF would risk double-counting the same underlying model family. MET Norway remains the existing fallback for the primary dashboard.

This first implementation uses equal weighting; it does not claim that all models are equally accurate for every Philippine region. It reports spread as disagreement, not as probability or confidence. The model table is daily and date-aligned; it does not combine satellite rainfall, station observations, or seasonal outlooks into future forecast values.

### Licensing and operations

Open-Meteo's hosted free API terms and each upstream model's terms must be checked for the intended deployment and use. "Free to access" does not automatically mean unrestricted commercial redistribution. The website displays model identities and delivery provenance; verify current terms and attribution requirements before commercial use. The current free hosted API may be subject to usage limits and rate limiting. No paid AI API, Windy API, Windy scraping, or Windy-derived data is used.

### New endpoint

- `GET /api/consensus?lat=<latitude>&lon=<longitude>` — independent model comparison and date-aligned statistics.
- Existing `/api/health`, `/api/weather`, `/api/geocode`, `/api/seasonal`, and `/api/enso` endpoints remain.

### Verification checklist

1. Confirm `/api/health` reports version `1.1.0`.
2. Open `/api/consensus?lat=14.5995&lon=120.9842`.
3. Confirm the `models` array reports individual `available` / `unavailable` status.
4. Confirm `daily[].<variable>.count` reflects only valid numeric model values.
5. Confirm the UI labels one available model as single-model only and does not call it a consensus.
6. Compare the main dashboard and existing location, map, ENSO, and seasonal features against v1.0.4.


## v1.1.1 consensus retrieval reliability

- Forecast model requests are serialized rather than launched concurrently.
- Successful model responses are cached independently for 30 minutes.
- Transient concurrency and HTTP 503 failures receive bounded exponential retries.
- HTTP 429 response text, Retry-After, rate-limit quota headers, and reset hints are retained in model diagnostics.
- Quota exhaustion triggers a per-model cooldown; the server does not hammer the upstream API with immediate retries.
- Last successful model data can be served as stale data for up to 24 hours and is labelled accordingly.
- Duplicate requests for the same location share one in-flight consensus refresh.

The free Open-Meteo API has shared-IP weighted request quotas and concurrency controls. Sequential requests, caching, and respectful retry handling reduce avoidable request bursts but cannot bypass an exhausted shared quota. See https://open-meteo.com/en/terms and https://github.com/open-meteo/open-meteo/blob/main/docs/api-rate-limiting.md.


## v1.2.0 — Docker and ecCodes GRIB2 foundation

This release changes the Render runtime to Docker and installs ECMWF ecCodes plus Python bindings. `scripts/grib_point.py` samples the nearest grid point from an already-downloaded GRIB2 file and returns field metadata, units, valid time and value. The `/api/decoder-health` endpoint verifies the installed decoder.

### Important implementation status

**This is an integration foundation, not a completed live multi-model forecast release.** The direct ECMWF IFS, NOAA GFS and DWD ICON download/selection adapters still require live acquisition tests and field mapping. JMA GSM access, Philippine coverage and reuse terms have not been verified, so JMA is explicitly disabled. `/api/consensus` does not call Open-Meteo and does not fabricate model values; it reports adapters unavailable until each direct source is validated. The existing dashboard weather path (Open-Meteo primary, MET Norway fallback), NOAA ONI and seasonal section are retained.

ECMWF Open Data is GRIB2 and is distributed under CC BY 4.0; the provider publishes data after its real-time dissemination schedule. DWD ICON fields also use GRIB2 and may require DWD-specific ecCodes definitions. NOAA NOMADS supports GRIB-filter/HTTPS workflows; OpenDAP is retired. See official references: ECMWF Open Data, DWD Open Data and NOAA NOMADS service notices.

### New validation endpoints

- `/api/health` — app version and runtime.
- `/api/decoder-health` — ecCodes installation check.
- `/api/consensus?lat=14.5995&lon=120.9842` — direct-source adapter status; no consensus until at least two validated independent model feeds return aligned data.

### Local development

Use Docker to reproduce the production decoder environment: `docker build -t cyxhunter-weather-alert-ph .` then `docker run -p 3000:3000 -e WEATHER_USER_AGENT="CYXHUNTER WEATHER ALERT PH (contact: your-email@example.com)" cyxhunter-weather-alert-ph`.

## v1.2.3 — Docker ecCodes runtime dependency fix

- Adds a live ECMWF Open Data adapter using the official `ecmwf-opendata` client. It requests selected surface fields at 24-hour forecast steps and decodes them with ecCodes.
- Adds a NOAA NOMADS GFS GRIB-filter adapter for a small Philippine-area subset and decodes downloaded GRIB2 fields with ecCodes.
- `/api/consensus` executes enabled source adapters and includes only successfully downloaded and decoded daily values. Successful responses are cached independently for 30 minutes.
- DWD ICON remains explicitly disabled pending a tested current catalogue/field mapping and native-grid extraction. JMA GSM remains disabled pending verification of public access, Philippine coverage and reuse terms.
- No Open-Meteo data is used in the direct consensus route. The existing dashboard weather route continues to use Open-Meteo with MET Norway fallback.

### v1.2.3 validation notes

- Adds Debian `dpkg-dev` so `dpkg-architecture` is available to `ecmwflibs` during Python ecCodes binding initialization.
- Sets `ECMWFLIBS_ECCODES_DEFINITION_PATH` for the Python ecCodes runtime while retaining `ECCODES_DEFINITION_PATH` for system ecCodes tools.
- This fixes the reported import-time dependency failure; it does not itself prove live ECMWF/NOAA downloads or forecast-field aggregation. Re-test `/api/decoder-health` and `/api/consensus` after deployment.

### v1.2.1 validation notes

This is an adapter-validation release. A successful Docker build and ecCodes health check do not prove upstream forecast availability. Test `/api/consensus?lat=14.5995&lon=120.9842` and inspect each model's status/error. ECMWF Open Data is CC BY 4.0 and must be attributed. NOAA NOMADS offers GFS GRIB2 products and filter-based subset downloads. Source availability, latest cycle publication and field coverage can vary. Do not label the service production-ready unless at least two independent models return matching date/variable fields.

Official technical references:
- ECMWF Open Data download instructions: https://confluence.ecmwf.int/spaces/DAC/pages/738041083/ECMWF+open+data+getting+the+data
- ECMWF Open Data licence and availability: https://www.ecmwf.int/en/forecasts/datasets/open-data
- NOAA NOMADS GFS catalogue: https://nomads.ncep.noaa.gov/
- NOAA NOMADS GRIB filter instructions: https://nomads.ncep.noaa.gov/info.php?page=gribfilter


## v1.2.3 ecCodes native library path fix

This release explicitly installs the Debian `libeccodes0` runtime and sets `ECMWFLIBS_ECCODES` to `/usr/lib/x86_64-linux-gnu/libeccodes.so.0`, so the Python bindings can locate the native shared library. The Docker build also checks that this file exists before starting the app. Live ECMWF and NOAA acquisition must still be validated after deployment.


## v1.2.4 — Forecast aggregation and adapter-output accuracy

- NOAA GFS now requests a sequence of six-hour forecast leads rather than stopping after the first successful file. The response reports downloaded/requested file counts.
- ECMWF Open Data now requests a multi-step GRIB2 set in one retrieval operation, with client progress output redirected away from the machine-readable JSON channel.
- Adapter results use structured JSON errors. The Node wrapper parses the final JSON line and preserves useful diagnostics if an adapter does not return valid JSON.
- Daily temperature extrema are calculated from six-hourly samples and explicitly identified as sampled extrema, not hourly-resolution extrema.
- Accumulated precipitation is de-accumulated across forecast steps when GRIB metadata indicates cumulative-from-cycle-start values.
- 10 m wind speed is calculated from paired U/V components using vector magnitude, not the largest absolute component.
- Mean and median are only emitted when at least two independent models provide the same variable for the same valid date. Single-model output remains visible as a model value, not consensus.
- `/api/health` and startup logs read the version from `package.json`.

### v1.2.4 validation notes

JavaScript syntax and Python compilation checks pass. Offline tests in `python3 scripts/test_grib_aggregation.py` cover temperature conversion/extrema, precipitation de-accumulation across Manila dates, and paired wind-vector calculation. A Docker image build and live ECMWF/NOAA upstream downloads have not been run in this environment; verify both after deployment.


## v1.2.7 — ECMWF adapter output isolation

- Redirects ECMWF Open Data client output and progress messages to a temporary diagnostic log so stdout remains a single JSON response.
- Disables common tqdm progress output in the adapter process.
- Adds ECMWF GRIB2 file existence, minimum-size, decoded-message and supported-field checks, plus downloaded byte diagnostics.
- Extends the adapter process timeout to allow the multi-step ECMWF retrieval to complete.
- Preserves the v1.2.4 NOAA GFS acquisition and aggregation implementation. DWD ICON and JMA GSM remain disabled pending independent access, field and licensing validation.
- No Windy API, scraping or derived data is used.

### v1.2.7 verification

Run `python3 scripts/test_grib_aggregation.py` and `node --check server.js` before deployment. Live upstream availability and a Render Docker build must be confirmed on the deployed service; local checks do not establish live forecast availability.


## v1.2.7 diagnostic update

- ecCodes Python/native library initialization is lazy and occurs inside the adapter error-handling path, so import failures are returned as structured JSON rather than terminating before diagnostics.
- ecCodes warnings are captured and routed to stderr.
- NOAA adapter responses include missing forecast lead hours and a complete/incomplete file-coverage flag. Existing forecast aggregation is unchanged.


## v1.2.7 diagnostic fixes

- Fixed GRIB metadata extraction: the prior `safe_get` helper referenced a function scoped only inside the decoder, silently discarding shortName, units, validity time, and step metadata.
- NOAA now distinguishes complete downloads with no supported decoded daily fields from an actual incomplete download.
- Adapter process failures report exit code and signal when available.
- Existing model sources and conservative consensus threshold are unchanged.


## v1.2.9 — ECMWF native-library diagnostics

- Adds `/api/diagnostics/ecmwf`, which runs Python, ecCodes, ecmwflibs and ECMWF Open Data imports in separate processes.
- Reports Python architecture, module import results, linker dependencies, process exit codes and signals without exposing environment secrets.
- Enables Python faulthandler for native-extension crash tracebacks in adapter stderr.
- Adds adapter process exit-code, signal, killed and timeout details to consensus errors.
- Preserves the existing NOAA GFS retrieval and aggregation logic; DWD and JMA remain disabled.

After deployment, open `/api/diagnostics/ecmwf` before running the full consensus request.

## v1.2.9 — ECMWF download optimization

- Splits ECMWF acquisition into thermodynamics (`2t`, `tp`) and wind (`10u`, `10v`) requests, keeping wind components paired.
- Retries each parameter group once and validates the GRIB2 file before decoding.
- Reports per-group elapsed time, downloaded bytes, decoded field counts, and total acquisition time.
- Makes the Node adapter timeout configurable with `ECMWF_ADAPTER_TIMEOUT_MS` (default 720000 ms; bounded 120000–900000 ms).
- Preserves NOAA GFS acquisition and aggregation logic. DWD/JMA remain disabled; Windy is excluded.



## v1.3.0 — Forecast Quality Assurance

- Adds daily precipitation GRIB metadata signatures (parameter, units, step type, start/end step and step range) and interval counts for audit.
- Preserves the original ECMWF and NOAA precipitation totals; this release does not guess or silently rewrite accumulation periods.
- Adds model-spread screening for temperature, rainfall and wind, plus incomplete six-hour sampling flags.
- Adds a `quality` object to `/api/consensus` with review flags, model/date sampling details and thresholds.
- `summary.productionReady` is now false when rainfall disagreement exceeds the configured review thresholds.
- Keeps the primary Open-Meteo → MET Norway dashboard unchanged; DWD/JMA remain disabled; Windy is excluded.

Quality thresholds are screening rules, not calibrated probabilities or a guarantee of forecast accuracy. Review the `quality.precipitationSampling` signatures before accepting rainfall consensus.


## v1.3.1 — Precipitation Aggregation and Readiness QA

- Selects one precipitation accumulation representation per forecast end step.
- Prefers a matching six-hour interval accumulation over an overlapping cumulative-from-cycle-start total.
- De-accumulates cumulative totals only when a six-hour interval value is not available.
- Deduplicates duplicate records for the same forecast end step.
- Exposes selected precipitation modes in the consensus QA diagnostics.
- Distinguishes insufficient model data from a finding of no major disagreement.
- Marks incomplete daily temperature/wind sampling and blocks production readiness while incomplete days remain.
- Retries ECMWF Open Data requests sequentially with progressive 15/30-second backoff; connection-limit responses are identified in diagnostics.
- Keeps NOAA GFS, ECMWF IFS, the existing primary dashboard, and the separate test deployment workflow. DWD/JMA remain disabled; Windy is excluded.

Offline validation: `npm test` runs synthetic precipitation overlap/de-accumulation tests and consensus quality tests. A Docker image build and live ECMWF/NOAA source retrieval must still be validated on the test Render service.


## v1.3.3 — Single-Model Table Population

- Populates each Data Consensus table cell when at least one validated model provides that variable/date.
- Displays the source model's raw value and a single-model label when only one model supplies a variable.
- Automatically retains the existing mean, median and min/max range algorithm when two or more models supply the same variable/date.
- Handles mixed availability per variable: multi-model consensus for shared fields and clearly labelled single-model values for fields with only one source.
- Keeps insufficient-data, incomplete-data, disagreement QA and production-readiness safeguards; showing a value does not imply consensus or production approval.
- Updates displayed version to v1.3.3. Preserves the primary weather dashboard, ECMWF/NOAA adapters, disabled DWD/JMA state and Windy exclusion.

## v1.3.3 — Consensus Frontend Loading Fix
- Give ECMWF and NOAA adapters separate configurable execution timeouts (90s and 180s defaults) so a stalled ECMWF Open Data request does not leave the dashboard loading for the former 12-minute limit.
- Add a bounded frontend request timeout and clearer loading, timeout, and refresh-button states for the model comparison section.
- Preserve single-model rendering, multi-model consensus calculations, QA safeguards, dashboard layout, and the primary Open-Meteo → MET Norway forecast path.
- DWD and JMA remain disabled. Windy remains excluded.


## v1.3.4 — DWD ICON Global integration

- Adds a direct adapter for the official DWD Open Data v1 ICON Global GRIB2 tree.
- Discovers the newest common published run for T_2M, TOT_PREC, U_10M and V_10M.
- Retrieves matching forecast steps and samples the native unstructured ICON grid using ecCodes latitude/longitude arrays and nearest-cell selection.
- Normalizes DWD parameter aliases into the existing daily aggregation and consensus pipeline.
- DWD acquisition is bounded by a configurable `DWD_ADAPTER_TIMEOUT_MS` (default 300 seconds).
- DWD ICON Global is now enabled for live validation; it is only counted when GRIB files are successfully downloaded and decoded.
- JMA GSM remains disabled. NOAA GFS and ECMWF adapters are preserved.
- DWD Open Data: identify Deutscher Wetterdienst (DWD) as the source and comply with the current terms linked from https://opendata.dwd.de/README.txt.

The DWD v1 tree uses the native triangular grid. No European-only ICON-EU grid is used for Philippine locations. Daily extrema and precipitation remain subject to the same sampling and quality checks as the other direct adapters.


## v1.3.5 branding update

- Displays the current application version beside the Weather Situation Room title.
- Updates the sidebar version indicator to v1.3.5.
- Shows the developer credit: Developed by Mark Louie Dolot.
- Preserves existing weather dashboard features, model adapters, and data-quality safeguards.


## v1.3.7 sunrise, sunset and moon phase

- Adds a sky and astronomy panel for the selected forecast location.
- Displays daily sunrise and sunset in Philippine Standard Time.
- Displays the moon phase and estimated illuminated fraction.
- Requests the provider's daily moon-phase value when available; calculates an approximate lunar phase when it is not returned.
- Calculates approximate sunrise and sunset from the selected coordinates when the active fallback provider does not supply those fields.
- Keeps the existing weather providers, model adapters, forecast tables and dashboard layout intact.


## v1.3.7 – Astronomical validation and lunar events
- Added calculated moonrise and moonset for the selected coordinates.
- Added daylight duration derived from sunrise and sunset.
- Added an upcoming lunar phase calendar (New Moon, First Quarter, Full Moon and Last Quarter).
- Expanded astronomy cards while preserving the existing weather dashboard and forecast pipeline.
- Lunar rise/set values are calculated estimates; local terrain and atmospheric refraction may affect observed times.


## v1.3.8 – Lunar accuracy refinement
- Adds a server-side integration with the public US Naval Observatory astronomical API.
- Uses USNO local-date rise/set calculations for moonrise and moonset, including lunar apparent radius, horizontal parallax and standard atmospheric refraction conventions.
- Displays lunar phase and illuminated fraction at local noon, with the timestamp basis made explicit.
- Uses USNO primary phase event timestamps for the upcoming lunar calendar.
- Keeps clearly labelled approximate calculations as a fallback when the USNO service is unavailable.
- Preserves existing sunrise/sunset, weather providers, GRIB2 adapters and dashboard layout.

## v1.3.10 – Data validation & reliability update

- Astronomical dashboard explicitly identifies USNO API data and its retrieval time; fallback values are labelled as local estimates.
- NOAA ONI parsing rejects missing/sentinel values and reports ENSO unavailable when no valid season exists instead of defaulting to Neutral.
- Incomplete direct-model forecast dates are visibly labelled in the daily comparison table; existing QA readiness gates remain in force.
- Direct GRIB downloads retry transient connection failures and selected temporary HTTP errors with bounded backoff; missing official files are not repeatedly retried.
- ECMWF adapter timeout default increased to four minutes (configurable with `ECMWF_ADAPTER_TIMEOUT_MS`, still bounded by the service limit).
- DWD remains enabled for monitored retrieval attempts; only successfully downloaded and decoded data count as available. JMA remains disabled pending verification. Windy is not used.
- Stable production deployment is not changed by this package.

Validation performed locally: JavaScript syntax checks, Python compilation, GRIB aggregation tests, DWD URL/step parser tests, consensus quality tests, and ZIP integrity. Docker image build and live upstream API/model retrieval were not tested in this environment.


## v1.3.10 — automatic version display synchronization

The header badge, sidebar version label, and browser title now read the deployed version from `/api/health` (which uses `package.json`). Update `package.json` for each release; visible labels update automatically after deployment. If the health endpoint cannot verify the version, labels show “version unavailable” rather than a stale release number.


## v1.3.11 – Model Pipeline Reliability Update

- Bounded independent model acquisition deadlines: ECMWF 90s, NOAA GFS 150s, DWD ICON 90s (environment overrides remain supported, capped at 180s).
- Parallel source outcomes are retained: one failed or timed-out provider does not discard successful model results.
- Duplicate consensus requests for the same rounded coordinates share one in-flight acquisition.
- API responses expose per-model elapsed time and timeout diagnostics.
- Dashboard shows elapsed-time progress and has a 170-second client deadline, above the maximum default server acquisition window.
- The regular Open-Meteo / MET Norway weather forecast remains separate and operational.
- JMA remains disabled pending access, Philippine coverage and reuse verification. Windy is excluded.
- Visible version labels continue to read the deployed version from `/api/health`.

Docker image builds and live upstream retrieval must be verified on the separate Render test service before production promotion.


## v1.3.12 — Seasonal outlook data validation

- Seasonal endpoint now requests native ECMWF SEAS5 monthly variables: precipitation mean/anomaly and 2 m temperature mean/anomaly.
- The dashboard no longer aggregates daily precipitation values into monthly totals.
- Monthly data are checked for a valid time axis, missing fields, invalid values, and array-length mismatches. Missing values remain null; genuine zero values remain zero.
- The seasonal panel displays the model's monthly precipitation and temperature values plus their anomalies against the model climatology.
- The panel reports the selected location, coordinates, model grid resolution, retrieval time, and validation warnings.
- Seasonal guidance is explicitly described as uncorrected area-scale guidance, not a precise local forecast.
- No replacement values are fabricated when the seasonal API is unavailable or fails validation.
- The existing weather forecast, ENSO monitor, astronomical calculations, direct model adapters, and automatic version synchronization are retained.

Seasonal source: Open-Meteo Seasonal Forecast API (ECMWF SEAS5), https://open-meteo.com/en/docs/seasonal-forecast-api. The service documents a 36 km grid, 51 ensemble members, up to seven months of SEAS5 guidance, and warns that data are not bias-corrected for precise local conditions.

## v1.3.14 — NOAA ENSO source resilience

- Replaces legacy ONI-only ENSO monitoring with NOAA CPC RONI as the primary monitoring index.
- Adds NOAA PSL MEI v2 as a supporting multivariate indicator and retains legacy ONI for historical comparison.
- Parses each source according to its own published text-table layout; missing sentinels are rejected rather than treated as values.
- Keeps indices separate and does not average RONI, MEI v2 and ONI.
- Requires five consecutive overlapping RONI seasons at or beyond ±0.5°C before showing the corresponding episode-threshold status.
- Adds independent source status, retrieval errors, quality warnings and a 45-day stale-cache window.
- Updates the ENSO panel and source attribution; existing `/api/enso` route and application layout are retained.

## v1.3.13 seasonal outlook presentation
- Seasonal charts use only the monthly dates returned by the Open-Meteo Seasonal API; no additional months are fabricated.
- The chart compares forecast monthly rainfall with estimated model climatology (forecast minus precipitation anomaly).
- The table displays rainfall anomaly, model-normal rainfall, mean temperature and temperature anomaly.
- API metadata distinguishes requested coordinates from the returned SEAS5 grid-point coordinates.
- The seasonal note displays the retrieval timestamp, grid resolution, data-quality status and area-scale/non-bias-corrected limitation.
- Temperature and rainfall anomalies remain model-relative guidance, not official PAGASA forecasts.


## v1.3.15 — ENSO classification accuracy fix

- Corrects RONI persistence counting: the counter now includes only chronologically adjacent seasons that continuously meet the same warm or cool ±0.5°C threshold. Neutral seasons, opposite-sign values, missing seasons and gaps break the run.
- Sorts RONI records chronologically before identifying the latest season and evaluating persistence.
- Changes status wording to describe RONI threshold persistence without presenting the automated screen as an official El Niño/La Niña declaration.
- Fixes legacy NOAA ONI parsing for the published `SEAS YR TOTAL ANOM` row format and reads the fourth-column anomaly.
- Adds regression coverage for long historical records, threshold breaks, neutral latest values, cold runs and the NOAA ONI table format.
- Preserves NOAA RONI as primary, MEI v2 as supporting context, the existing `/api/enso` route, website layout, and free-data-only design.


## v1.3.16 — direct model acquisition resilience

- ECMWF IFS acquisition now tries the official AWS Open Data replica first and falls back to the official ECMWF Open Data portal. The source order is configurable with `ECMWF_SOURCES`; supported client sources are `aws`, `ecmwf`, `google`, and `azure`. The v1.3.22 default remains `aws,google,azure,ecmwf`.
- ECMWF mirror fallback does not combine different models or fabricate values; a model is accepted only after both parameter groups download, decode, and produce daily point fields.
- DWD ICON Global directory discovery now retries transient listing errors, discovers parameter cycles and forecast steps concurrently, and reports latest available directories when no common run exists. Its four required variables and 6-hourly steps through 120 hours are retained.
- DWD ICON forecast files (up to 80 per cycle) are downloaded with bounded concurrency (default six workers, configurable with `DWD_DOWNLOAD_WORKERS`) and decoded sequentially to limit peak memory on small instances. Six-hourly sampling and the existing four-variable requirements are preserved.
- DWD download and decode failures are retained in diagnostics; incomplete source coverage is not represented as complete.
- ECMWF and DWD adapter deadlines are increased within bounded limits (150 seconds for ECMWF, 180 seconds for DWD by default); the browser request timeout is aligned with the maximum adapter deadline.
- `/api/health` no longer lists disabled JMA GSM as an active consensus model.
- NOAA GFS, ENSO RONI/MEI v2/ONI integration, the two-model consensus minimum, seasonal outlook, primary dashboard design, and free-data-only policy are retained.

ECMWF Open Data mirrors are documented by ECMWF and are subject to the same open-data terms and attribution requirements. DWD Open Data remains attributed under its applicable CC BY 4.0 terms.


## v1.3.17 — targeted model acquisition diagnostics

- Bound each ECMWF Open Data mirror attempt independently (v1.3.21 default 32 seconds, capped at 38) so a stalled replica can fail over across the official AWS, Google Cloud, Azure and ECMWF portal sources within the outer adapter deadline.
- Emit stage-level ECMWF and DWD progress diagnostics to adapter stderr.
- Expose DWD run discovery, forecast-step discovery, download, decode, concurrency, and failure details when acquisition completes.
- Use a bounded two-attempt, 20-second per-file DWD download policy to prevent repeated long retries from consuming the entire adapter window.
- Correct DWD downloaded-byte accounting so each file is counted once.
- Report enabled models separately from configured models; the disabled JMA adapter is no longer included in `requestedModels`.
- Preserve direct official-source GRIB2 acquisition, six-hour sampling, the two-independent-model consensus gate, and existing dashboard presentation.

Validation is offline only. Live ECMWF mirror availability and DWD download performance must be verified after deployment using `/api/consensus` diagnostics.


## v1.3.18 — Python runtime and staged model acquisition

- Installs ECMWF Open Data into a dedicated `/opt/venv` using the same interpreter invoked by the Node service; the venv retains access to the system ecCodes bindings. The Docker build now fails early if `ecmwf.opendata.Client` or ecCodes cannot be imported.
- Routes adapter execution and ECMWF diagnostics through the configured `PYTHON_BIN` runtime.
- Acquires ECMWF IFS and NOAA GFS first, then starts DWD ICON Global. This avoids running DWD's large full-grid download batch at the same time as NOAA's smaller acquisition.
- Extends the DWD adapter deadline to 270 seconds (bounded by a 300-second server maximum) to allow the observed 80-file workload to finish and decode.
- Extends the dashboard request wait to 450 seconds and reports the staged acquisition timings.
- Preserves the existing UI, official-source GRIB2 methodology, NOAA GFS, ECMWF IFS, DWD ICON, ENSO integration, and two-independent-model minimum for consensus. JMA remains disabled.

### Deployment validation

After deploying, check `/api/diagnostics/ecmwf` first. All Python probes, including `ecmwf_opendata_client`, should pass. Then check `/api/consensus?lat=14.5995&lon=120.9842`. A successful health endpoint alone does not establish that any model downloaded forecast data.


## v1.3.19 — enforce verified Python runtime and native ecCodes discovery

- Prefer `/opt/venv/bin/python` whenever the Docker virtual environment exists, even if a stale Render `PYTHON_BIN` environment override points to `/usr/bin/python3`.
- Use the same selected interpreter for ECMWF diagnostics and all GRIB2 adapters.
- Discover `libeccodes.so.0` through `ldconfig -p` instead of assuming one fixed filesystem path; run `ldd` against the discovered library.
- Install the ecCodes data definitions package and strengthen Docker build-time checks for the native library, Python ecCodes bindings, `ecmwflibs`, and the ECMWF Open Data client.
- Keep staged ECMWF/NOAA then DWD acquisition, current dashboard presentation, free official data sources, ENSO integration, and the two-independent-model consensus requirement unchanged.

Deployment verification remains mandatory: `/api/diagnostics/ecmwf` must report all probes successful and identify `/opt/venv/bin/python`. Offline checks cannot prove that the Render image was built from the intended Dockerfile or that upstream forecast downloads are available.


## v1.3.21 targeted acquisition and grid-sampling repair

- DWD ICON native unstructured grids now use the ecCodes generic GRIB iterator as a fallback when computed `latitudes`/`longitudes` arrays are unavailable. The sampler scans valid iterator points and selects the geographically nearest point; it does not synthesize or interpolate missing values.
- Each decoded field records its sampling method and selected point coordinates for audit. Regular-grid coordinate-array sampling remains preferred.
- ECMWF Open Data failover now defaults to `aws,google,azure,ecmwf`, with a bounded 32-second per-mirror budget (configurable through `ECMWF_SOURCE_TIMEOUT_SECONDS`, clamped to 20–38 seconds). `ECMWF_SOURCES` can override the source order.
- These changes are offline-tested only. Live DWD iterator compatibility/performance and ECMWF mirror availability must be confirmed from the deployed `/api/consensus` response. The minimum two-independent-model consensus rule is unchanged.


## v1.3.22 targeted reliability repair

- Corrected MET Norway precipitation normalization: the adapter selects the shortest available precipitation interval, rejects overlapping forecast windows, and allocates accepted interval totals across Philippine local calendar days by overlap.
- Removed misleading apparent-temperature values from MET Norway fallback responses. The source does not provide an equivalent field in the normalized payload, so the UI now reports it as unavailable instead of copying air temperature.
- Added MET Norway rate-limit cooldown handling and bounded exponential backoff when the provider does not supply `Retry-After`.
- Added frontend request-generation guards so delayed weather, seasonal, and multi-model responses for an earlier selected location cannot overwrite the latest location's display.
- Kept the existing free providers and direct GRIB2 model pipeline. No Windy integration or paid API dependency was added.


## v1.3.23 — Direct model acquisition repair

- Convert MET Norway forecast timestamps to Asia/Manila before exposing them to the dashboard.
- Expose the selected Python interpreter in health diagnostics to help identify Docker runtime dependency mismatches.
- Prioritize a configurable 72-hour direct GRIB2 acquisition window by default to reduce NOAA/DWD file volume; set DIRECT_FORECAST_MAX_HOUR up to 120 when longer coverage is validated.
- Increase bounded ECMWF/NOAA adapter deadlines and permit DWD up to the existing 300-second hard cap.
- Preserve the two-independent-model minimum for consensus and keep unavailable models explicitly unavailable.


## v1.3.25 — DWD ICON native-grid sampling repair

- Replaces the unsupported generic ecCodes iterator path for DWD ICON unstructured-grid fields with direct native-cell indexing from DWD's separate CLAT and CLON GRIB coordinate fields.
- Selects the nearest ICON cell using paired cell-centre coordinates, then reads the forecast value at the identical native-grid index. No synthetic interpolation or coordinate fabrication is performed.
- Validates CLAT/CLON array lengths, finite coordinates, forecast field grid-size consistency, matching coordinate cycles/steps, and coordinate-file availability before accepting a DWD result.
- Keeps DWD forecast download coverage and the existing 48 forecast-file workflow separate from the two coordinate files in diagnostics.
- Preserves the v1.3.24 isolated ECMWF mirror worker and bounded 32-second per-mirror timeout, NOAA GFS, the two-independent-model consensus requirement, the existing dashboard, free official data sources, and Windy exclusion.
- Offline regression tests cover nearest-cell selection, invalid coordinate arrays, DWD orchestration, and coordinate-file accounting. Live DWD GRIB decoding and model availability must still be confirmed after deployment.

DWD ICON publishes native unstructured-grid cell-centre coordinates separately as CLAT and CLON fields. The adapter now uses these source-provided coordinates to select a matching value index in each forecast field.


## v1.3.26 — DWD forecast extraction optimization

- Replaces full 2.9-million-cell Python values-array materialization for each DWD ICON forecast field with ecCodes `codes_get_size` validation and `codes_get_double_element` single-index extraction. The native CLAT/CLON index is reused across every field in the acquisition.
- Adds per-file single-cell extraction timing and decoded-message diagnostics to identify slow parameters and forecast steps.
- Reduces the initial DWD operational window from 72 to 48 hours (eight six-hour steps; 32 forecast files plus two coordinate files) to reduce download and decode workload. Set `DWD_FORECAST_MAX_HOUR=72` to opt back into the longer window after performance is validated. Other model forecast windows are unchanged.
- Keeps temperature, precipitation and wind field failures isolated per file; unavailable fields are not fabricated or silently substituted.
- Preserves the v1.3.25 CLAT/CLON nearest-cell selection, v1.3.24 ECMWF mirror isolation, NOAA GFS fallback, independent-model consensus threshold, free official data sources and Windy exclusion.
- Offline tests verify single-value access without full-array retrieval, grid-size checks, 48-hour DWD acquisition orchestration and unchanged model pipeline behavior. Live DWD performance and decoded coverage must still be confirmed after deployment.


## v1.3.29 — ECMWF acquisition reliability

- Reduced the default per-mirror hard timeout to 20 seconds, while keeping it configurable through `ECMWF_SOURCE_TIMEOUT_SECONDS` (10–30 seconds).
- Added a 75-second total ECMWF mirror-failover budget, configurable through `ECMWF_TOTAL_TIMEOUT_SECONDS` (30–120 seconds).
- Stops trying additional mirrors when the total budget is exhausted, rather than allowing serial timeouts to consume the entire model request window.
- Logs per-mirror time budgets, remaining total time, skipped mirrors, and hard-timeout outcomes.
- Preserves process-isolated mirror workers and leaves NOAA GFS and DWD ICON acquisition independent.
- No new paid services, AI APIs, or Windy integration.


## v1.3.29 – DWD optimization and PAGASA integration

- Reduced the DWD ICON adapter process timeout ceiling from 300 seconds to 180 seconds.
- Kept DWD ICON Global on a fixed 48-hour / eight-step operational extraction window.
- Increased default DWD concurrent file downloads to eight workers (configurable within 4–8).
- Reduced DWD per-file download timeout to 15 seconds with one attempt, and added extraction diagnostics.
- Added `/api/pagasa` to retrieve and extract readable text from PAGASA's public severe-weather and tropical-cyclone bulletin pages.
- Added a PAGASA official monitoring panel with source status, bulletin excerpts, and links to PANaHON observations and official PAGASA products.
- Added optional `PAGASA_API_TOKEN` support for the authenticated TenDay forecast API. This feed is not called unless an approved token is configured; public bulletin extraction remains available without a token.
- PAGASA bulletins and observations are kept separate from numerical model consensus and are never counted as an additional independent model.


## v1.3.29 – Unified multi-source weather assessment

- Replaced the standalone PAGASA monitoring card with a unified multi-source assessment panel.
- Presents numerical models (ECMWF IFS, NOAA GFS, DWD ICON), dashboard weather providers (Open-Meteo and MET Norway), and PAGASA numerical model readiness in one source-status view.
- Displays source availability and concise source-specific status.
- Keeps numerical forecast consensus limited to compatible variables from validated independent model families.
- Keeps PAGASA bulletins and warnings in the official hazard-assessment layer; they are not averaged as numerical forecast values or counted as an independent numerical model.
- Clearly distinguishes weather-provider availability from independently validated model availability to avoid double-counting provider/model overlap.
- Preserves PAGASA public bulletin extraction and optional authorized TenDay API integration.


## v1.3.34 – Provider data added to direct model comparison

- Added a separate daily forecast table for the active dashboard weather provider inside Direct model forecast comparison.
- Displays provider daily high and low temperature, precipitation and maximum wind alongside the direct GRIB2 model consensus table.
- Labels provider data separately and explicitly excludes it from the independent numerical-model count to prevent correlated-feed double-counting.
- Keeps PAGASA numerical model readiness and observations in the official advisory layer rather than averaging bulletin text with numerical forecasts.
- Refreshes the provider reference table when the dashboard forecast or selected location changes.
- Corrected the unavailable model-count placeholder to show three configured direct numerical models.


## v1.3.34 model diagnostics

Per-model status now exposes retrieval duration, decoded/requested file coverage, missing forecast steps, timeout state, and sample counts. The comparison panel surfaces concise file-coverage and missing-step details. These diagnostics explain source failures without claiming that unavailable models have been repaired; only validated model output contributes to consensus.


## v1.3.34 – ECMWF failover and DWD processing headroom

- Reduced the default hard timeout per ECMWF mirror to 12 seconds (configurable, bounded 8–20 seconds) so failed mirrors do not consume the entire failover window.
- Set the total ECMWF acquisition budget to 65 seconds (configurable, bounded 30–90 seconds).
- Increased the DWD adapter process budget from 180 to 300 seconds because live diagnostics showed all 34 files downloaded but native-grid extraction and ecCodes processing exceeded the previous deadline.
- Added average per-file DWD decode duration to retrieval diagnostics.
- NOAA GFS acquisition logic and provider forecast comparison remain unchanged.

These are bounded timeout and observability changes; they do not guarantee upstream ECMWF availability or DWD completion. Live source verification remains required.


## v1.3.34 – PAGASA WRF product discovery and source clarification

- Added direct links to PAGASA public WRF D01 (12 km) and D02 (3 km) rendered forecast map products.
- Clarified that the publicly exposed pages inspected provide rendered PNG forecast maps, not a verified machine-readable GRIB2/grid feed. These images are reference-only and are not digitized or counted in numerical consensus.
- Updated health metadata to distinguish WRF visual products being available from numerical-feed validation.
- Clarified that JMA GSM is an external Japanese model and is not PAGASA Global Spectral Model.
- Removed the generic PAGASA homepage link from the numerical source panel.
- PAGASA WRF and GSM remain excluded from consensus until a lawful, accessible, machine-readable numerical feed is verified.

Source discovery: https://pubfiles.pagasa.dost.gov.ph/nms/wrf/ ; https://pubfiles.pagasa.dost.gov.ph/nms/wrf/0view_pcp_swath_v2.html ; https://pubfiles.pagasa.dost.gov.ph/nms/wrf/0view_850hPa.html

## v1.3.35 – Pressure and wind detail
- Added surface atmospheric pressure, wind direction and wind gusts to the Open-Meteo current/hourly forecast request.
- Added sea-level pressure, wind-from direction and gust normalization to the MET Norway fallback when supplied by its forecast payload.
- Added current-condition dashboard readings in hPa, compass direction/degrees and km/h gust speed.
- Added hourly pressure/direction/gust arrays and daily maximum gust output where available.
- Missing provider fields remain unavailable; no values are synthesized.
