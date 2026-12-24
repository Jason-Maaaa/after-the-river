import assert from 'node:assert/strict';
import {potSize,decisionKey} from '../public/poker/bet-sizing.js';
const l={raise:true,toCall:20,minRaiseTo:50,maxRaiseTo:1000};
assert.equal(potSize(100,10,l,.5).amount,90);
assert.equal(potSize(100,10,l,1).amount,150);
assert.equal(potSize(100,0,{...l,toCall:0},.5).amount,50);
assert.equal(potSize(10,0,{...l,toCall:0,minRaiseTo:20},1/3).note,'最小加注');
assert.equal(potSize(100,10,{...l,maxRaiseTo:60},1).note,'全下');
assert.equal(potSize(100,10,{...l,raise:false},1),null);
const r={code:'X',version:1,viewer:0,state:{players:[{bet:10,stack:990}],legal:l}};
assert.equal(decisionKey(r),decisionKey(structuredClone(r)));
assert.notEqual(decisionKey(r),decisionKey({...r,version:2}));
console.log('8 sizing/context assertions passed');

assert.notEqual(decisionKey(r),decisionKey({...r,archived:true}));assert.notEqual(decisionKey(r),decisionKey({...r,aiPaused:'context_limit'}));
