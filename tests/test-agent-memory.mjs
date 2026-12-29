import assert from 'node:assert/strict';
import {observation,readEvidence,contextReads,attachCareer,readOpponent,openStudy,eligibleCareer} from '../lib/agent-memory.js';
import {recordHand,newBook,bookView,editBook} from '../lib/agent-book.js';
import {createRoom,transition,project} from '../lib/poker-room.js';
import {initialAgent} from '../lib/agent-policy.js';
import {STYLE_IDS} from '../lib/poker-styles.js';
const now=1800000000000,day=86400000;
function hand(i,stage='river',size=40,action='fold'){
 return {handNo:i,historyComplete:true,time:now,result:{reason:'fold'},blinds:{big:10},publicActions:[
  {seat:0,street:'preflop',type:'call',total:10,paid:5,potBefore:15},
  {seat:1,street:stage,type:'raise',total:size,paid:size,potBefore:20},
  {seat:0,street:stage,type:action,total:action==='call'?size:0,paid:action==='call'?size:0,potBefore:20+size}
 ],players:[{hole:[0,1],name:'SECRET'}],log:['PRIVATE TEXT']};
}
const read=h=>observation(h,0,[1],now);
const old=Array.from({length:72},(_,i)=>read(hand(i,'river',40,i%8?'fold':'call')));
const recent=Array.from({length:24},(_,i)=>read(hand(73+i,'river',40,i%8?'call':'fold')));
const reads=(xs,s='river')=>contextReads(xs,0,s,'career',now);
const shifted=reads(old.concat(recent))[0];
assert.equal(shifted.pattern,'conflict');assert.equal(shifted.latest,'calls_often');assert.equal(shifted.prior,'folds_often');
assert.equal(reads(old)[0].pattern,'folds_often');
assert.equal(reads(old,'flop').length,0);
const price=Array.from({length:24},(_,i)=>read(hand(i,'river',i%2?10:120,i%2?'call':'fold')));
assert.equal(reads(price).find(x=>x.size==='over').pattern,'folds_often');
assert.equal(reads(price).find(x=>x.size==='regular').pattern,'calls_often');
assert.equal(reads(old.slice(0,7)).length,0);
const weak=readEvidence(Array.from({length:6},(_,i)=>[now,i<4?'fold':'call']),false,now);
assert.equal(weak.pattern,null);assert.equal(weak.fold,.6);
assert.equal(reads(old.slice(0,24).map(x=>({...x,at:now-89*day}))).length,0);
assert.equal(read({...hand(1),time:now-92*day}),null);
const off=hand(2);off.publicActions.at(-1).automatic='expired';
assert.equal(read(off).faced.length,0);assert.equal(read({...off,historyComplete:false}),null);
assert.equal(observation(hand(1),0,[2],now).faced.length,0);
const repeated=hand(1);repeated.publicActions.push(...repeated.publicActions.slice(1));
assert.equal(read(repeated).faced.length,1);

const room=(extra={})=>createRoom('U','SECRET',{humanSeats:1,aiStyles:['tag','tag'],aiProvider:'deepseek',...extra});
const roster=Object.fromEntries(STYLE_IDS.map(k=>[k,{agent:initialAgent(k),hands:0,until:0,manualAt:0}]));
const b=newBook(),r=room();attachCareer(r,b);
transition(r,'U','U',{type:'deal'});assert.ok(r.study);
r.state.status='complete';r.history=[hand(1)];
assert.ok(recordHand(b,r,now));assert.equal(b.agents.tag.hands,1);
assert.equal(b.agents.tag.scenes.none.rows.length,1);
assert.equal(bookView({book:b,revision:1},roster,now).agents.length,8);
assert.doesNotMatch(JSON.stringify(b),/PRIVATE|SECRET|hole|deck|board|nickname|publicActions|user_id/);
assert.doesNotMatch(JSON.stringify(r),/lastTrialHand|"scenes"/);
assert.equal(eligibleCareer(room({humanSeats:2})),false);
assert.equal(eligibleCareer(room({dotSeat:true})),false);
const friends=room({humanSeats:2});attachCareer(friends,b);openStudy(friends);assert.equal(friends.study,undefined);
b.agents.tag.scenes.none.rows.push(...old.map(x=>({...x,multi:false})));
for(let i=1;i<=135;i++){
 r.state.handNo=i+1;r.history=[hand(i+1)];
 assert.ok(recordHand(b,r,now));
}
assert.equal(b.agents.tag.scenes.none.rows.filter(x=>!x.multi).length,72);
assert.equal(b.agents.tag.scenes.none.rows.filter(x=>x.multi).length,120);
const next=room();b.agents.tag.scenes.none.rows=old.map(x=>({...x,multi:true}));
const v={style:'tag',street:'river',position:{dealtSeats:[0,1,2]},player:1};
attachCareer(next,b);openStudy(next);
assert.equal(readOpponent(next,v,0,now)[0].pattern,'folds_often');
assert.equal(readOpponent(next,{...v,style:'lag'},0,now).length,0);
assert.equal(readOpponent(next,{...v,position:{dealtSeats:[0,1]}},0,now).length,0);
const side=room({sideGame:'squid'});attachCareer(side,b);openStudy(side);
assert.equal(readOpponent(side,v,0,now).length,0);
assert.equal(readOpponent(next,v,1,now).length,0);
assert.ok(!project(next,'other','A',1,'U',false,[],true).agent);
const initialEpoch=b.epoch;
editBook(b,{type:'clear',style:'tag'},roster,now);
assert.ok(b.epoch>initialEpoch);assert.equal(b.agents.tag.hands,0);assert.equal(readOpponent(next,v,0,now).length,0);
assert.equal(recordHand(b,r,now),false);
editBook(b,{type:'memory',enabled:false},roster,now);
openStudy(next);assert.equal(next.study,undefined);
assert.equal(editBook(b,{type:'train',style:'tag'},roster,now),'tag'); // Private pause never pauses the shared agent.
editBook(b,{type:'memory',enabled:true},roster,now);
for(const id of ['__proto__','constructor','unknown',{},null])assert.throws(()=>editBook(b,{type:'train',style:id},roster,now));
assert.equal(new Set(Object.values(roster).map(x=>JSON.stringify(x.agent.versions[0].settings))).size,8);
console.log('Matched street, price, stale vs recent, confidence, lifetime, gameplay/account boundaries, twin-seat deduplication, shutdown and reset passed.');
