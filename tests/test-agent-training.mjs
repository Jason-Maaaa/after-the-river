import assert from 'node:assert/strict';
import {STYLE_IDS} from '../lib/poker-styles.js';
import {initialAgent,initialPolicy,pairedHands,strategyChoice} from '../lib/agent-policy.js';
import {trainStyle} from '../lib/agent-training.js';
import {newBook,editBook} from '../lib/agent-book.js';
import {attachCareer,attachRoster,openStudy,stylePolicy} from '../lib/agent-memory.js';
import {createRoom} from '../lib/poker-room.js';

const pool=STYLE_IDS.map(id=>initialPolicy(id)),seed=1977001;
for(const key of ['open','flop','turn','size','defense','value','bluff']){
 const zero=pairedHands(pool[0],pool[0],pool,seed,256,key);
 assert.equal(zero.changed,0);assert.equal(zero.delta,0);assert.equal(zero.pass,false);
}
const b=newBook(),a=initialAgent('tight');
const roster={tight:{agent:a},tag:{agent:initialAgent('tag'),until:0,manualAt:0}};
const table=createRoom('U','private',{humanSeats:1,aiStyles:['tight']});
attachCareer(table,b);attachRoster(table,roster);openStudy(table);
const original=structuredClone(stylePolicy(table,'tight'));
const fields=new Set();
for(let i=0;i<14;i++){
 const e=await trainStyle('tight',a,77+i,1000+i);
 fields.add(e.field);
 assert.equal(e.accepted,e.trial.pass&&e.test.pass);
 if(e.accepted){
  assert.ok(e.trial.changed>=10&&e.test.changed>=10);
  assert.ok(e.trial.lower>0&&e.test.lower>0);
  assert.equal(a.active,e.to);
 }else assert.equal(a.active,e.from);
}
assert.equal(fields.size,7);
assert.ok(a.active>1&&a.promoted>0&&a.promoted<14);
assert.equal(a.trained,14*6144);assert.equal(a.log.length,10);
assert.deepEqual(stylePolicy(table,'tight'),original);
openStudy(table);assert.equal(stylePolicy(table,'tight').number,a.active);
const latest=a.active;
editBook(b,{type:'pin',style:'tight',number:1},roster);
assert.equal(a.active,latest);
assert.equal(b.agents.tight.pins.headsUp.number,1);
openStudy(table);assert.equal(stylePolicy(table,'tight').number,1);
assert.throws(()=>editBook(b,{type:'pin',style:'tight',number:12345},roster));
editBook(b,{type:'auto',style:'tight'},roster);openStudy(table);
assert.equal(stylePolicy(table,'tight').number,latest);
assert.equal(editBook(b,{type:'train',style:'tag'},roster,10000000),'tag');
assert.throws(()=>editBook(b,{type:'train',style:'tag'},roster,10000001));
editBook(b,{type:'clear',style:'tag'},roster);
assert.equal(a.active,latest);
const view={style:'tight',competition:{mode:'practice'},street:'preflop',opponents:[{stack:1990,bet:10}],
 position:{label:'BTN/SB'},legal:{raise:true,minRaiseTo:20,maxRaiseTo:2000},publicActions:[],analysis:{equity:{share:.88}},
 hole:[12,25],bigBlind:10};
const plan=strategyChoice(view,{settings:{...initialPolicy('tight'),open:310}},.5);
assert.equal(plan.amount,31);
for(const extra of [{sideGame:{kind:'squid'}},{competition:{mode:'tournament'}},{opponents:[{},{}]}])
 assert.equal(strategyChoice({...view,...extra},null,.5),null);
console.log('Same-deal control, all seven adjustments, independent validation, pins, trial locks, style boundaries and frozen hand version passed.');
