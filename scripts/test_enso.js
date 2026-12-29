'use strict';
const assert = require('node:assert/strict');
const { parseRoni, parseMeiV2, parseOni, classifyRoni } = require('../lib/enso');

const roni = `SEAS YR ANOM\nAMJ 2026 0.6\nMJJ 2026 0.7\nJJA 2026 0.8\nJAS 2026 0.9\nASO 2026 1.0\nSON 2026 -99.9\n`;
const parsedRoni = parseRoni(roni);
assert.equal(parsedRoni.length, 5);
assert.equal(parsedRoni[0].period, 'AMJ');
assert.equal(parsedRoni.at(-1).value, 1.0);
const classified = classifyRoni(parsedRoni);
assert.equal(classified.status, 'available');
assert.equal(classified.classification.criteriaMet, true);
assert.match(classified.signal, /Warm RONI threshold persistence met/);
assert.equal(classified.classification.consecutiveSeasons, 5, 'count only threshold-qualifying consecutive seasons');

const gapRoni = parseRoni(`SEAS YR ANOM\nAMJ 2026 0.6\nMJJ 2026 0.7\nJJA 2026 0.8\nJAS 2026 0.9\nOND 2026 1.0\n`);
assert.equal(classifyRoni(gapRoni).classification.criteriaMet, false, 'a missing overlapping season must break persistence');

const mei = `1979 1980\n1979 0.10 0.20 -999.00 0.40 0.50 0.60 0.70 0.80 0.90 1.00 1.10 1.20\n1980 -0.10 -0.20 -0.30 -0.40 -0.50 -0.60 -0.70 -0.80 -0.90 -1.00 -1.10 -1.20\n-999.00\nMEI v2 test fixture\n`;
const parsedMei = parseMeiV2(mei);
assert.equal(parsedMei.length, 23);
assert.equal(parsedMei[0].period, 'DECJAN');
assert.equal(parsedMei.at(-1).period, 'NOVDEC');
assert.equal(parsedMei.at(-1).value, -1.2);

const oni = `SEAS  YR   TOTAL   ANOM\nDJF 2026  25.01  -1.32\nJFM 2026  25.36  -1.20\nFMA 2026  25.88  -1.12\n`;
assert.equal(parseOni(oni).length, 3);
assert.equal(parseOni(oni)[0].value, -1.32, 'ONI parser must use the fourth ANOM column');
assert.equal(parseOni(oni)[2].period, 'FMA');
assert.equal(classifyRoni([]).status, 'unavailable');

// Regression: a long historical record must not be reported as one 900+ season
// qualifying run when most values are neutral. Only the trailing warm run counts.
const longHistory = [];
for (let year = 1950; year <= 2025; year++) {
  for (const period of ['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ']) {
    longHistory.push({year, period, value: 0.1, index:'RONI', unit:'°C'});
  }
}
longHistory.push(
  {year:2026,period:'DJF',value:-0.44,index:'RONI',unit:'°C'},
  {year:2026,period:'JFM',value:0.49,index:'RONI',unit:'°C'},
  {year:2026,period:'FMA',value:0.97,index:'RONI',unit:'°C'},
  {year:2026,period:'MAM',value:1.36,index:'RONI',unit:'°C'},
  {year:2026,period:'AMJ',value:1.69,index:'RONI',unit:'°C'},
  {year:2026,period:'MJJ',value:2.01,index:'RONI',unit:'°C'},
  {year:2026,period:'JJA',value:2.15,index:'RONI',unit:'°C'}
);
const longResult = classifyRoni(longHistory);
assert.equal(longResult.classification.consecutiveSeasons, 5);
assert.equal(longResult.classification.criteriaMet, true);

const neutralLatest = classifyRoni([
  {year:2026,period:'JFM',value:0.8},
  {year:2026,period:'FMA',value:0.2}
]);
assert.equal(neutralLatest.classification.consecutiveSeasons, 0);
assert.equal(neutralLatest.classification.criteriaMet, false);

const coldRun = classifyRoni([
  {year:2026,period:'DJF',value:-0.5},
  {year:2026,period:'JFM',value:-0.7},
  {year:2026,period:'FMA',value:-0.8},
  {year:2026,period:'MAM',value:-0.9},
  {year:2026,period:'AMJ',value:-1.0}
]);
assert.equal(coldRun.classification.consecutiveSeasons, 5);
assert.equal(coldRun.classification.criteriaMet, true);
assert.match(coldRun.signal, /Cool RONI threshold persistence met/);
console.log('ENSO parser and classification tests passed.');
