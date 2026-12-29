#!/usr/bin/env node
// Offline checks for consensus quality screening; no network access required.
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require('path').join(__dirname, '..', 'server.js'), 'utf8');
const start = source.indexOf('function assessConsensusQuality(');
const end = source.indexOf("app.get('/api/source-audit'", start);
if (start < 0 || end < 0) throw new Error('Quality assessment function not found');
const fnSource = source.slice(start, end).replace(/\n\s*\nfunction buildConsensus[\s\S]*$/, '');
const context = {};
vm.runInNewContext(fnSource + '\nthis.assessConsensusQuality = assessConsensusQuality;', context);
const models = [
  {name:'ECMWF IFS',status:'available',daily:[{date:'2026-12-29',temperature_sample_count:4,wind_sample_count:4,precipitation_interval_count:4,precipitation_metadata_signatures:[{signature:'tp|m|accum|0|6|0-6',count:1}]}]},
  {name:'NOAA GFS',status:'available',daily:[{date:'2026-12-29',temperature_sample_count:4,wind_sample_count:4,precipitation_interval_count:8,precipitation_metadata_signatures:[{signature:'apcp|kg m-2|accum|0|3|0-3',count:2}]}]}
];
const daily = [{date:'2026-12-29',precipitation_sum:{count:2,min:0.24,max:8.69,spread:8.45}}];
const result = context.assessConsensusQuality(models,daily);
if (result.status !== 'review_required') throw new Error('Expected rainfall disagreement review flag');
if (result.productionReady !== false) throw new Error('Must not pass production screening with major rainfall disagreement');
if (result.precipitationSampling.length !== 2) throw new Error('Expected per-model precipitation metadata audit');
models[0].daily[0].temperature_sample_count = 1;
const incomplete = context.assessConsensusQuality(models,daily);
if (!incomplete.incompleteDays.some(x => x.model === 'ECMWF IFS')) throw new Error('Expected incomplete forecast-day flag');
const incompleteOnly = context.assessConsensusQuality(models,[{date:'2026-12-29',temperature_2m_max:{count:2,min:30,max:30.5,spread:0.5}}]);
if (incompleteOnly.status !== 'incomplete_data' || incompleteOnly.productionReady !== false) throw new Error('Incomplete forecast sampling must block production readiness');
const unavailable = context.assessConsensusQuality([{name:'NOAA GFS',status:'available',daily:[]}],[]);
if (unavailable.status !== 'insufficient_model_data' || unavailable.productionReady !== false) throw new Error('Insufficient model data must not be described as no disagreement');
console.log('PASS: rainfall disagreement, insufficient-model status, incomplete-day readiness gate, and precipitation metadata audit.');
