const test = require('node:test');
const assert = require('node:assert/strict');
require('../ui/icon-canvas.js');
const state = globalThis.IconCanvas.resolveState;
for (const [percent,kind] of [[0,'low'],[15,'low'],[16,'warn'],[25,'warn'],[26,'normal'],[100,'normal']]) {
  test('battery '+percent,()=>assert.equal(state({online:true,percent}).kind,kind));
}
test('charging supersedes low',()=>assert.equal(state({online:true,percent:8,charging:true}).kind,'charging'));
test('offline',()=>assert.equal(state({online:false}).kind,'offline'));
test('last reading',()=>assert.equal(state({online:false,stale:true,percent:78}).kind,'stale'));
