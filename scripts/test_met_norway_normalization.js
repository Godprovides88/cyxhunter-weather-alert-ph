const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'server.js'), 'utf8');
function extract(name, nextName) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf(`\n${nextName}`, start);
  assert(start >= 0 && end > start, `Unable to locate ${name}`);
  return source.slice(start, end);
}
const context = {
  Intl, Date, Map, Number, Math,
  metSymbolToWmo(symbol='') {
    const s=String(symbol).toLowerCase();
    if(s.includes('thunder'))return 95;
    if(s.includes('rain')||s.includes('shower'))return 61;
    if(s.includes('clear'))return 0;
    if(s.includes('cloudy'))return 3;
    return 2;
  }
};
vm.createContext(context);
vm.runInContext(extract('metLocalDate', 'function metLocalDateTime') + '\n' + extract('metLocalDateTime', 'function normalizeMetNorway') + '\n' +
  extract('normalizeMetNorway', 'async function fetchMetNorway'), context);
const payload = {
  geometry:{coordinates:[121,14.6]},
  properties:{timeseries:[
    {time:'2026-12-29T14:00:00Z',data:{instant:{details:{air_temperature:29,wind_speed:2,relative_humidity:80}},next_1_hours:{details:{precipitation_amount:2},summary:{symbol_code:'rain'}} ,next_6_hours:{details:{precipitation_amount:20}}}},
    {time:'2026-12-29T15:00:00Z',data:{instant:{details:{air_temperature:28,wind_speed:3,relative_humidity:82}},next_6_hours:{details:{precipitation_amount:12},summary:{symbol_code:'rain'}}}},
    {time:'2026-12-29T21:00:00Z',data:{instant:{details:{air_temperature:27,wind_speed:2,relative_humidity:85}},next_1_hours:{details:{precipitation_amount:1},summary:{symbol_code:'cloudy'}}}}
  ]}
};
const result=context.normalizeMetNorway(payload);
assert.deepEqual(Array.from(result.daily.time), ['2026-12-29','2026-12-30']);
assert.equal(result.daily.precipitation_sum[0], 4); // 2 mm + 1/6 of the 6-hour interval
assert.equal(result.daily.precipitation_sum[1], 11); // remaining 5/6 + next 1-hour interval
assert.equal(result.hourly.time[0], '2026-12-29T22:00');
assert.equal(result.current.apparent_temperature, null);
assert.ok(result.hourly.apparent_temperature.every(x => x === null));
assert.equal(result._quality.precipitationIntervals, 3);
console.log('PASS: MET Norway interval selection, overlap prevention, Manila day-boundary allocation, and honest apparent-temperature handling.');
