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
assert.match(classified.signal, /El Niño/);

const gapRoni = parseRoni(`SEAS YR ANOM\nAMJ 2026 0.6\nMJJ 2026 0.7\nJJA 2026 0.8\nJAS 2026 0.9\nOND 2026 1.0\n`);
assert.equal(classifyRoni(gapRoni).classification.criteriaMet, false, 'a missing overlapping season must break persistence');

const mei = `1979 1980\n1979 0.10 0.20 -999.00 0.40 0.50 0.60 0.70 0.80 0.90 1.00 1.10 1.20\n1980 -0.10 -0.20 -0.30 -0.40 -0.50 -0.60 -0.70 -0.80 -0.90 -1.00 -1.10 -1.20\n-999.00\nMEI v2 test fixture\n`;
const parsedMei = parseMeiV2(mei);
assert.equal(parsedMei.length, 23);
assert.equal(parsedMei[0].period, 'DECJAN');
assert.equal(parsedMei.at(-1).period, 'NOVDEC');
assert.equal(parsedMei.at(-1).value, -1.2);

const oni = `YEAR DJF JFM FMA MAM AMJ MJJ JJA JAS ASO SON OND NDJ\n2026 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9 1.0 1.1 1.2\n`;
assert.equal(parseOni(oni).length, 12);
assert.equal(classifyRoni([]).status, 'unavailable');
console.log('ENSO parser and classification tests passed.');
