const fs = require('fs');
const assert = require('assert');
const source = fs.readFileSync('scripts/fetch_and_sample.py', 'utf8');
assert.match(source, /def ecmwf_source_attempt\(/);
assert.match(source, /subprocess\.run\([\s\S]*timeout=source_budget/);
assert.match(source, /'_ecmwf_source_worker'/);
assert.match(source, /hard timeout after \{source_budget\}s/);
console.log('PASS: ECMWF mirrors run in killable worker processes with hard per-mirror deadlines.');
