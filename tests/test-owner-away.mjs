import assert from 'node:assert/strict';
import {assignGuest,createRoom,transition,advanceClock,canDeal,project} from '../lib/poker-room.js';
import {act} from '../lib/multi-engine.js';
import {aiTick} from '../lib/deepseek-poker.js';
const original=Date.now;
let now=1000000;
Date.now=()=>now;
const move=(r,user,type,extra={},offline=[])=>transition(r,user,'A',{type,handNo:r.state.handNo,street:r.state.street,...extra},offline);
const view=r=>project(r,'B','T',1,'A',false,[0]);
function waiting(mode='tournament'){
 const r=createRoom('A','A',{humanSeats:2,aiStyles:['balanced'],mode,aiProvider:'deepseek'});
 assignGuest(r,'A','A',{name:'B',user:'B'});
 move(r,'A','deal');
 for(const user of ['A','B'])move(r,user,'action',{action:{type:'call'}});
 assert.equal(r.state.turn,2);
 return r;
}
try{
 const r=waiting();
 const old=structuredClone(r);delete old.tournament.holdAt;
 assert.ok(advanceClock(old));
 assert.equal(old.tournament.holdAt,now+20000);
 for(const pending of [undefined,{attempt:1,until:now-1}]){
  const legacy=createRoom('A','A',{humanSeats:2,aiStyles:['tag','balanced'],mode:'tournament',aiProvider:'deepseek'});
  assignGuest(legacy,'A','A',{user:'B',name:'B'});move(legacy,'A','deal');
  // Persist the old state just after a raise and two folds, before the new tick.
  for(const action of [{type:'raise',amount:30},{type:'fold'},{type:'fold'}])
   legacy.state=act(legacy.state,legacy.state.turn,action,legacy.seats);
  legacy.aiPending=pending;delete legacy.tournament.holdAt;
  assert.ok(advanceClock(legacy));
  assert.equal(legacy.state.status,'complete');
  assert.equal(legacy.config.aiProvider,'deepseek');assert.ok(!legacy.aiPending);
  assert.ok(!advanceClock(legacy));assert.equal(legacy.history.length,1);
 }
 assert.throws(()=>move(r,'B','offline_cover',{enabled:true}));
 assert.throws(()=>move(r,'A','offline_cover',{enabled:'true'}));
 assert.ok(!view(r).waitingForHost);
 now+=600000;
 assert.equal(advanceClock(r,[0],now),false);
 assert.equal(view(r).tournament.level,1);assert.equal(view(r).tournament.paused,true);
 assert.equal(view(r).waitingForHost,true);
 assert.equal(canDeal(r,'B','A',[0]),false);
 assert.throws(()=>move(r,'B','ai_mode',{provider:'rules'}));
 move(r,'A','ai_mode',{provider:'rules'});
 assert.equal(view(r).tournament.paused,false);
 assert.equal(view(r).tournament.nextLevelAt-now,280000);
 assert.equal(r.aiDecisions[0].source,'rules');
 for(const mode of ['practice','tournament']){
  const x=waiting(mode);
  move(x,'A','offline_cover',{enabled:true});
  assert.equal(advanceClock(x,[],now),false);
  assert.equal(advanceClock(x,[0],now,[],[0]),false);
  const disconnected=structuredClone(x);
  assert.equal(advanceClock(disconnected,[0],now,[],[0],true),true);
  assert.equal(disconnected.config.aiProvider,'rules');
  assert.equal(advanceClock(x,[0,1],now),false);
  assert.equal(x.config.aiProvider,'deepseek');
  x.aiPending={attempt:1,until:now+100};
  assert.equal(advanceClock(x,[0],now),false);
  now+=100;
  assert.ok(advanceClock(x,[0],now));
  assert.equal(x.config.aiProvider,'rules');assert.equal(x.aiPending,undefined);
  assert.equal(x.modelSamples.at(-1).status,'expired');
  assert.equal(view(x).covering,true);
  assert.ok(canDeal(x,'B','A',[0]));
  assert.ok(!canDeal(x,'B','A',[]));
  assert.ok(x.aiDecisions.length>0&&x.aiDecisions.every(d=>d.source==='rules'));
  assert.throws(()=>move(x,'B','ai_mode',{provider:'deepseek'}));
  move(x,'A','ai_mode',{provider:'deepseek'});
  assert.equal(view(x).covering,false);
 }
 // A request finishing after a takeover cannot overwrite the new state.
 const y=waiting();move(y,'A','offline_cover',{enabled:true});
 let row={owner:'A',code:'T',version:1,payload:JSON.stringify(y)},resolve,work;
 const store={read:async()=>row,cas:async(_,v,room)=>{
  if(row.version!==v)return false;
  row={...row,version:v+1,payload:JSON.stringify(room)};return true;
 }};
 await aiTick({row,user:'A',requestId:'one',key:'fixture',store,now:()=>now,
  ask:()=>new Promise(r=>resolve=r),defer:promise=>work=promise});
 const lease=JSON.parse(row.payload);now=lease.aiPending.until+1;
 assert.ok(advanceClock(lease,[0],now));await store.cas('T',row.version,lease);
 const saved=row;
 resolve({reason:'deepseek',action:{type:'check'}});await work;
 assert.deepEqual(row,saved);
 console.log('Host recovery, optional free cover, blind clock, late model writes and seat checks passed.');
}finally{Date.now=original;}
