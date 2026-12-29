import assert from 'node:assert/strict';
import {createRoom,project,transition,advanceClock} from '../lib/poker-room.js';
import {aiTick,ATTEMPT_MS} from '../lib/deepseek-poker.js';
import {requestJSON} from '../lib/model-api.js';
function table(){
 const room=createRoom('owner','HiddenName',{humanSeats:1,aiStyles:['balanced'],aiProvider:'deepseek'});
 transition(room,'owner','owner',{type:'deal'});
 transition(room,'owner','owner',{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
 let row={code:'PRIVATE_CODE',owner:'owner',payload:JSON.stringify(room),version:20};
 const store={read:async()=>row,cas:async(_,v,r)=>{
  if(row.version!==v)return false;
  row={...row,version:v+1,payload:JSON.stringify(r)};return true;
 }};
 let now=10000,req=0;
 const tasks=[],logs=[];
 const post=(ask,extra={})=>aiTick({row,user:'owner',requestId:'req-'+(++req),key:'secret-test',store,
  now:()=>now,defer:p=>tasks.push(p),ask,log:record=>logs.push(record),...extra});
 const state=()=>JSON.parse(row.payload);
 const view=()=>project(state(),'owner',row.code,row.version,'owner');
 return {post,tasks,logs,state,view,store,skip:ms=>now+=ms};
}
const ok={reason:'deepseek',action:{type:'check'}};
{
 const t=table();
 const saved=await t.post(async()=>ok,{replyMs:1000});
 assert.equal(saved.version,22);
 assert.equal(JSON.parse(saved.payload).aiDecisions.length,1);
 assert.equal(t.state().state.street,'flop');
 let release;
 const lease=await t.post(()=>new Promise(r=>release=r),{replyMs:5});
 assert.equal(lease.version,23);assert.ok(JSON.parse(lease.payload).aiPending);
 release(ok);await t.tasks.at(-1);
 assert.equal(t.state().aiDecisions.length,2);
}
{
 const t=table();
 let started=0,release;
 const slow=async()=>{started++;return new Promise(r=>release=r);};
 const res=await t.post(slow);
 assert.equal(res.version,21);assert.equal(t.tasks.length,1);
 assert.equal(t.view().aiProgress.attempt,1);
 assert.ok(!('id' in t.view().aiProgress));
 assert.equal(t.state().state.street,'preflop');
 await t.post(slow);
 assert.equal(started,1);
 t.skip(ATTEMPT_MS+1);await t.post(async()=>ok);
 await t.tasks[1];
 assert.equal(t.state().state.street,'flop');
 assert.equal(t.state().aiDecisions[0].attempts,2);
 release(ok);await t.tasks[0];
 assert.equal(t.state().aiDecisions.length,1);
 assert.equal(t.logs.at(-1).phase,'discarded');
 assert.doesNotMatch(JSON.stringify(t.logs),/HiddenName|secret-test|PRIVATE_CODE|deck|hole|owner/);
}
{
 const t=table();
 let n=0;
 const ask=async()=>{n++;return {reason:'unavailable',httpStatus:503,retryable:true};};
 for(let attempt=1;attempt<=4;attempt++){
  await t.post(ask);await t.tasks.at(-1);
  assert.equal(n,attempt);
  if(attempt<4){
   const pending=t.view().aiProgress;
   assert.equal(pending.attempt,attempt);assert.ok(pending.retryAt>pending.startedAt);
   await t.post(ask);
   assert.equal(n,attempt);
   t.skip(3000);
  }
 }
 assert.equal(t.view().aiPaused,'unavailable');
 assert.equal(t.view().aiPending,false);
 assert.equal(t.state().state.publicActions.length,1);
 await assert.rejects(t.post(ask));
 assert.equal(n,4);
 assert.equal(t.logs.at(-1).httpStatus,503);
}
{
 const t=table();let count=0;
 for(let i=0;i<5;i++){await t.post(async()=>{count++;return new Promise(()=>{});});t.skip(ATTEMPT_MS+5);}
 assert.equal(count,4);assert.equal(t.view().aiPaused,'expired');
}
{
 const t=table();let release;
 await t.post(async()=>new Promise(resolve=>release=resolve));
 const r=t.state(),version=t.view().version;
 transition(r,'owner','owner',{type:'resume_rules',stopWaiting:true});
 assert.equal(r.config.aiProvider,'rules');
 assert.ok(await t.store.cas('',version,r));
 const after=t.state();
 release(ok);await t.tasks[0];
 assert.deepEqual(t.state(),after);
 assert.equal(t.state().aiDecisions[0].source,'rules');
}
{
 const t=table();
 const legacy=t.state();legacy.aiPending={id:'old',until:9000};
 await t.store.cas('',20,legacy);
 await t.post(async()=>assert.fail('Legacy lock must not trigger a paid request'));
 assert.equal(t.view().aiPaused,'expired');
}
{
 const r=createRoom('owner','a',{humanSeats:1,aiStyles:['tag'],aiProvider:'deepseek'});
 transition(r,'owner','owner',{type:'deal'});
 advanceClock(r,[],r.clock.until+1);
 assert.equal(r.autoDeal,false);assert.equal(r.nextDealAt,undefined);
 const v=project(r,'owner','TEST',1,'owner');
 assert.equal(v.history.length,1);
 assert.equal(project(r,'owner','TEST',1,'owner',false,[],false,v.historyKey).history,undefined);
 transition(r,'owner','owner',{type:'show_cards',handNo:1});
 assert.equal(project(r,'owner','TEST',2,'owner',false,[],false,v.historyKey).history.length,1);
}
const x=await requestJSON('mock',{}, {fetcher:async()=>new Response('secret',{status:401})});
assert.equal(x.retryable,false);assert.equal(x.httpStatus,401);
console.log('Background retries, interruptions, recovery, redaction, late decisions, manual fallback, cached history and idle solo protection passed.');
