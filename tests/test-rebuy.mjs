import assert from 'node:assert/strict';
import {act} from '../lib/multi-engine.js';
import {assignGuest,createRoom,transition,project,tick} from '../lib/poker-room.js';

const create=(extra={})=>createRoom('owner','房主',{humanSeats:1,aiStyles:['tag'],aiProvider:'deepseek',...extra});
const move=(r,data,user='owner')=>transition(r,user,'owner',data);
const view=(r,user='owner')=>project(r,user,'TABLE',1,'owner');
const rebuy=(r,seat,user='owner')=>move(r,{type:'rebuy',seat,handNo:r.state.handNo},user);
const fold=r=>move(r,{type:'action',handNo:r.state.handNo,street:r.state.street,action:{type:'fold'}});
const deal=r=>move(r,{type:'deal'});
const stacks=r=>r.state.players.map(x=>x.stack);
const counts=r=>view(r).seats.map(x=>x.rebuyCount);
const allowed=(r,user)=>view(r,user).seats.map(x=>x.canRebuy);

for(const initialStack of [null,0,9,-1,10.5,'2500',1e6+1,NaN,Infinity,{},[]])assert.throws(()=>create({initialStack}),/初始码量/);
for(const initialStack of [10,3456,1e6]){
 const t=create({initialStack,mode:'tournament'});
 assert.equal(view(t).tournament.initialStack,initialStack);
 assert.deepEqual(t.state.startStacks,[initialStack,initialStack]);
 assert.deepEqual(stacks(t),t.state.startStacks);
 deal(t);fold(t);
 assert.throws(()=>rebuy(t,0));
 assert.deepEqual(allowed(t),[false,false]);
}
const r=create();
assert.equal(view(r).initialStack,10000);
assert.deepEqual(stacks(r),[10000,10000]);
assert.deepEqual(counts(r),[0,0]);
assert.throws(()=>rebuy(r,0));
deal(r);
assert.throws(()=>rebuy(r,0));
fold(r);
const original=structuredClone(r);
for(const seat of [-1,2,1.5,'1',null,[],{}])assert.throws(()=>rebuy(r,seat));
assert.throws(()=>rebuy(r,0,'stranger'));
assert.throws(()=>move(r,{type:'rebuy',seat:0,handNo:0}));
assert.deepEqual(r,original);
move(r,{type:'rebuy',seat:0,handNo:1,amount:999999,rebuyCount:30});
rebuy(r,0);rebuy(r,1);
assert.deepEqual(stacks(r),[29995,20005]);
assert.deepEqual(counts(r),[2,1]);
assert.deepEqual(r.history,original.history);
assert.deepEqual(r.state.result,original.state.result);
const restored=JSON.parse(JSON.stringify(r));
deal(restored);
assert.deepEqual(restored.state.startStacks,[29995,20005]);
assert.deepEqual(counts(restored),[2,1]);
assert.deepEqual(allowed(restored),[false,false]);

const mixed=create({humanSeats:2,aiStyles:['tag'],dotSeat:true,initialStack:3333});
assignGuest(mixed,'owner','owner',{user:'guest',name:'第二位'});
deal(mixed);
mixed.state.status='complete';
mixed.state.players.forEach((x,i)=>x.stack=i===0?4*3333:0);
assert.deepEqual(allowed(mixed),[true,false,true,true]);
assert.deepEqual(allowed(mixed,'guest'),[false,true,false,false]);
assert.ok(project(mixed,'owner','TABLE',1,'owner',true).seats.every(x=>!x.canRebuy));
assert.throws(()=>rebuy(mixed,1));
for(const seat of [0,2,3])assert.throws(()=>rebuy(mixed,seat,'guest'));
assert.throws(()=>deal(mixed));
rebuy(mixed,1,'guest');rebuy(mixed,2);rebuy(mixed,3);
assert.deepEqual(counts(mixed),[0,1,1,1]);
deal(mixed);
assert.deepEqual(mixed.state.startStacks,[13332,3333,3333,3333]);
assert.ok(mixed.state.players.every(p=>p.hole.length===2));

// The returning player sits between the two former heads-up positions.
const returning=create({initialStack:2000,aiStyles:['tag','lag']});
deal(returning);
returning.state.status='complete';
returning.state.players.forEach((p,i)=>p.stack=i===2?0:3000);
deal(returning);
assert.deepEqual(returning.state.startStacks,[3000,3000,0]);
assert.equal(returning.state.button,returning.state.smallBlindSeat);
// Force a heads-up fold by the bot on the button without a model call.
returning.state=act(returning.state,1,{type:'fold'});
tick(returning);
rebuy(returning,2);
deal(returning);
assert.deepEqual(returning.state.startStacks,[3005,2995,2000]);
assert.deepEqual([returning.state.button,returning.state.smallBlindSeat,returning.state.bigBlindSeat],[2,0,1]);

const legacy=create({initialStack:1000});
delete legacy.state.initialStack;
delete legacy.config.initialStack;
deal(legacy);fold(legacy);
assert.equal(view(legacy).initialStack,1000);
rebuy(legacy,0);
assert.deepEqual(stacks(legacy),[1995,1005]);
assert.deepEqual(counts(legacy),[1,0]);
console.log('Rebuy: custom stacks, fixed increments, authorization, new hand, saved counts, unchanged results and legacy rooms passed.');
