const express = require('express');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

const cache = new Map();
async function cachedFetch(key, url, ttlMs = 15 * 60 * 1000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < ttlMs) return hit.data;
  const response = await fetch(url, { headers: { 'User-Agent': 'CyxhunterWeatherAlertPH/1.0 (public weather dashboard)' } });
  if (!response.ok) throw new Error(`Upstream source returned ${response.status}`);
  const data = await response.json();
  cache.set(key, { time: Date.now(), data });
  return data;
}
function validCoords(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}
app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'CYXHUNTER WEATHER ALERT PH', version: '1.0.0', time: new Date().toISOString() }));
app.get('/api/geocode', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2 || q.length > 100) return res.status(400).json({ error: 'Enter a place name with 2–100 characters.' });
    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search = new URLSearchParams({ name: q, count: '8', language: 'en', format: 'json' });
    const data = await cachedFetch(`geo:${q.toLowerCase()}`, url, 24 * 60 * 60 * 1000);
    res.json(data);
  } catch (e) { res.status(502).json({ error: 'Location search is temporarily unavailable.', detail: e.message }); }
});
app.get('/api/weather', async (req, res) => {
  try {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!validCoords(lat, lon)) return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    const params = new URLSearchParams({
      latitude: String(lat), longitude: String(lon), timezone: 'Asia/Manila', forecast_days: '16',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,weather_code,wind_speed_10m,wind_direction_10m',
      hourly: 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,showers,relative_humidity_2m,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,sunrise,sunset,precipitation_sum,rain_sum,showers_sum,precipitation_probability_max,wind_speed_10m_max,et0_fao_evapotranspiration',
      forecast_days: '16'
    });
    const data = await cachedFetch(`weather:${lat.toFixed(3)}:${lon.toFixed(3)}`, `https://api.open-meteo.com/v1/forecast?${params}`, 10 * 60 * 1000);
    res.json(data);
  } catch (e) { res.status(502).json({ error: 'Weather forecast is temporarily unavailable.', detail: e.message }); }
});
app.get('/api/seasonal', async (req, res) => {
  try {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!validCoords(lat, lon)) return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    const params = new URLSearchParams({ latitude: String(lat), longitude: String(lon), timezone: 'Asia/Manila',
      daily: 'temperature_2m_mean,precipitation_sum',
      models: 'ecmwf_seas5',
      forecast_days: '215'
    });
    const data = await cachedFetch(`seasonal:${lat.toFixed(2)}:${lon.toFixed(2)}`, `https://seasonal-api.open-meteo.com/v1/seasonal?${params}`, 6 * 60 * 60 * 1000);
    res.json(data);
  } catch (e) { res.status(502).json({ error: 'Seasonal model data is unavailable for this location or date.', detail: e.message, note: 'Seasonal forecast availability varies. Use the official climate outlook links for authoritative guidance.' }); }
});
app.get('/api/enso', async (_req, res) => {
  try {
    const response = await fetch('https://www.cpc.ncep.noaa.gov/data/indices/oni.ascii.txt', { headers: { 'User-Agent': 'CyxhunterWeatherAlertPH/1.0' } });
    if (!response.ok) throw new Error(`NOAA CPC returned ${response.status}`);
    const text = await response.text();
    const rows = text.split(/\r?\n/).map(line => line.trim().split(/\s+/)).filter(parts => parts.length >= 9 && /^\d{4}$/.test(parts[0]));
    const latest = rows.slice(-8).map(parts => ({ year: Number(parts[0]), seasons: parts.slice(1, 5).map((v, i) => ({ period: ['DJF','JFM','FMA','MAM'][i], value: Number(v) })).filter(x => Number.isFinite(x.value)) }));
    const all = rows.flatMap(parts => {
      const names = ['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ'];
      return names.map((period, i) => ({ year: Number(parts[0]), period, value: Number(parts[i + 1]) })).filter(x => Number.isFinite(x.value));
    });
    const recent = all.slice(-5);
    const latestValue = all.at(-1);
    let signal = 'Neutral ENSO signal';
    if (recent.length && recent.every(x => x.value >= 0.5)) signal = 'Sustained warm (El Niño) signal';
    else if (recent.length && recent.every(x => x.value <= -0.5)) signal = 'Sustained cold (La Niña) signal';
    else if (latestValue?.value >= 0.5) signal = 'Warm ENSO conditions';
    else if (latestValue?.value <= -0.5) signal = 'Cool ENSO conditions';
    res.json({ source: 'NOAA Climate Prediction Center Oceanic Niño Index (ONI)', latest: latestValue || null, recent, signal, fetchedAt: new Date().toISOString(), caveat: 'This ONI screening is an informational indicator, not an official PAGASA ENSO advisory. Official episode declarations consider sustained overlapping-season thresholds and other atmospheric evidence.' });
  } catch (e) { res.status(502).json({ error: 'NOAA ENSO index could not be retrieved.', detail: e.message }); }
});
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, () => console.log(`CYXHUNTER WEATHER ALERT PH running on port ${PORT}`));
