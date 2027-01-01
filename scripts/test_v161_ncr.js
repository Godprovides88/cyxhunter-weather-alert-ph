const fs=require('fs');
const assert=require('assert');
const pkg=require('../package.json');
const server=fs.readFileSync('server.js','utf8');
const html=fs.readFileSync('public/index.html','utf8');
assert.strictEqual(pkg.version,'1.6.1');
const ncrNames=['Manila','Quezon City','Makati','Pasig','Taguig','Caloocan','Parañaque','Marikina'];
for(const name of ncrNames){
  assert(server.includes(`name:'${name}'`),`missing NCR location: ${name}`);
}
assert((server.match(/region:'NCR'/g)||[]).length>=8,'eight NCR reference cities should be included');
assert(server.includes('PH_RAINFALL_LOCATIONS.map'));
assert(html.includes('35 provincial, regional and NCR city reference locations'));
assert(html.includes('eight NCR reference cities'));
console.log('PASS: v1.6.1 includes eight NCR reference cities and shared rainfall pipeline.');
