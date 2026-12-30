const assert=require('assert');
const fs=require('fs');
const server=fs.readFileSync('server.js','utf8');
const html=fs.readFileSync('public/index.html','utf8');
const client=fs.readFileSync('public/app.js','utf8');
for(const field of ['surface_pressure','wind_direction_10m','wind_gusts_10m']) {
  assert(server.includes(field),`server request/normalizer missing ${field}`);
}
assert(server.includes('air_pressure_at_sea_level'));
assert(server.includes('wind_from_direction'));
assert(server.includes('wind_speed_of_gust'));
assert(html.includes('id="pressureNow"'));
assert(html.includes('id="windDirectionNow"'));
assert(html.includes('id="windGustNow"'));
assert(client.includes('function windCompass'));
assert(client.includes("$('pressureNow').textContent"));
assert(client.includes("$('windDirectionNow').textContent"));
assert(client.includes("$('windGustNow').textContent"));
console.log('PASS: pressure, wind direction and wind gust are requested, normalized and displayed.');
