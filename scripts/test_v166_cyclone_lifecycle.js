const assert=require('assert');
const fs=require('fs');
const pkg=require('../package.json');
const {parseThreatForecastText,classifyGdacsEvent,classifyGdacsEvents}=require('../lib/tropical');
const server=fs.readFileSync('server.js','utf8');
const app=fs.readFileSync('public/app.js','utf8');
const css=fs.readFileSync('public/style.css','utf8');
assert.strictEqual(pkg.version,'1.6.6');
const pdfText=[
  'Date : December 28, 2026 - January 10, 2027',
  'Week-1 (December 28, 2026 - January 03, 2027)',
  'TC development is unlikely over PMD in week-1.',
  'Week-2 (January 04, 2026 - January 10, 2027)',
  'TC formation is unlikely during week-2.',
  'TC-THREAT POTENTIAL IS UNLIKELY'
].join('\n');
const forecast=parseThreatForecastText(pdfText);
assert(forecast.week2Summary.includes('January 04, 2027'));
assert(forecast.week2Summary.includes('January 10, 2027'));
const now=Date.parse('2027-01-02T12:00:00Z');
assert.strictEqual(classifyGdacsEvent({fromDate:'2026-10-06T21:00:00Z'},now),'historical');
assert.strictEqual(classifyGdacsEvent({fromDate:'2026-12-20T00:00:00Z'},now),'recent');
assert.strictEqual(classifyGdacsEvent({fromDate:'2027-01-01T00:00:00Z'},now),'active');
assert.strictEqual(classifyGdacsEvent({fromDate:'2026-12-01T00:00:00Z',toDate:'2026-12-31T00:00:00Z'},now),'recent');
assert.strictEqual(classifyGdacsEvent({},now),'undated');
const rows=classifyGdacsEvents([{name:'Old',fromDate:'2026-10-01'},{name:'Now',fromDate:'2027-01-02'}],now);
assert.deepStrictEqual(rows.map(x=>x.lifecycle),['historical','active']);
assert(server.includes('classifyGdacsEvents'));
assert(server.includes('lifecycleCounts'));
assert(app.includes('Historical cyclone records'));
assert(app.includes('Recently ended events'));
assert(app.includes('Keep the operational map focused on active and recent events'));
assert(css.includes('.tropical-event-group.historical'));
console.log('PASS: v1.6.6 PAGASA Week-2 year correction and GDACS active/recent/historical lifecycle separation.');
