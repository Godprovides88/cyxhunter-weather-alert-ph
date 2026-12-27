# CYXHUNTER WEATHER ALERT PH — v1.1.1

A standalone Philippine weather and climate monitoring website built with Node.js/Express, vanilla JavaScript, Leaflet and Chart.js. It uses free public data services and does not require a paid AI API.

## Included in v1.0.4

- Current conditions and 16-day daily weather forecast
- Daily rainfall forecast and calculated 24-hour, 72-hour, 5-, 7-, 10- and 15-day accumulation totals
- 7-, 10- and 15-day rainfall chart views
- 16-day daily high/low temperature trend and apparent temperature display
- ENSO screening using NOAA CPC Oceanic Niño Index (ONI) data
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

## Deploy to Render

1. Extract this ZIP and push the folder contents to a GitHub repository.
2. In Render, choose **New → Web Service** and connect the repository.
3. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
4. The included `render.yaml` can be used as a Blueprint.
5. No API keys or paid services are required for the configured data sources.

## Data services

- Weather forecast: Open-Meteo Forecast API — https://open-meteo.com/en/docs
- Seasonal model: Open-Meteo Seasonal API — https://open-meteo.com/en/docs/seasonal-forecast-api
- Geocoding: Open-Meteo Geocoding API — https://open-meteo.com/en/docs/geocoding-api
- ENSO: NOAA CPC ONI — https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt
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
