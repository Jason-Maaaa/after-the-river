import assert from 'node:assert/strict';
import {newGame,startHand,act,legalActions} from '../lib/multi-engine.js';
import {contextView} from '../lib/poker-context.js';
import {askDeepSeek,aiTick,MAX_INPUT} from '../lib/deepseek-poker.js';
import {createRoom,transition,project} from '../lib/poker-room.js';
const s=startHand(newGame({count:6}));s.publicActions=Array.from({length:240},(_,i)=>({seat:i%6,street:i<60?'preflop':i<120?'flop':i<180?'turn':'river',type:'raise',paid:10,total:20,potBefore:i*10}));s.turn=0;const v=contextView(s);assert.equal(v.publicActions.length,240);assert.equal(v.historyTruncated,false);assert.equal(v.historyComplete,true);assert.ok(JSON.stringify(v).length<MAX_INPUT);
let sent;await askDeepSeek(s,'placeholder',{fetcher:async(_,opts)=>{sent=JSON.parse(opts.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"type":"call"}'}}]}));}});assert.equal(JSON.parse(sent.messages[1].content).publicActions.length,240);const hidden=structuredClone(s);hidden.deck.reverse();hidden.players.forEach((p,i)=>{if(i!==s.turn)p.hole=[0,1]});assert.deepEqual(contextView(hidden),v);
// >200 persisted actions are not truncated after another action.
const after=act(s,s.turn,{type:'call'});assert.equal(after.publicActions.length,241);
// Capture exact state passed into provider in tournament vs practice.
for(const mode of ['tournament','practice']){
 const r=createRoom('o','hero',{humanSeats:1,aiStyles:['tag'],aiProvider:'deepseek',mode});transition(r,'o','o',{type:'deal'});transition(r,'o','o',{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
 let saved={code:'X',owner:'o',version:1,payload:JSON.stringify(r)},captured;
 const store={read:async()=>saved,cas:async(c,v,room)=>{if(saved.version!==v)return false;saved={...saved,version:v+1,payload:JSON.stringify(room)};return true}};
 await aiTick({row:saved,user:'o',requestId:'ctx',key:'placeholder',store,ask:async view=>{captured=view;assert.ok(!view.deck&&!view.players);return {reason:'context_limit'}}});
 assert.equal(captured.competition.mode,mode);assert.equal(captured.competition.trainingFoldBest,mode==='practice');assert.equal(captured.competition.handBigBlind,10);assert.equal(captured.competition.players.length,2);assert.equal(captured.competition.noPrizeSchedule,true);assert.equal(captured.competition.handLevel,mode==='tournament'?1:null);
 const paused=JSON.parse(saved.payload);assert.equal(paused.aiPaused,'context_limit');assert.equal(paused.state.turn,r.state.turn);assert.deepEqual(paused.state.publicActions,r.state.publicActions);assert.equal(project(paused,'o','X',3,'o').aiPaused,'context_limit');assert.equal(paused.aiPending,undefined);
}
const large=structuredClone(s);large.publicActions=Array.from({length:4000},()=>s.publicActions[0]);let calls=0;const res=await askDeepSeek(large,'placeholder',{fetcher:async()=>{calls++;throw Error('must not call')}});assert.equal(res.reason,'context_limit');assert.equal(calls,0);
assert.equal((await askDeepSeek(s,'placeholder',{fetcher:async()=>new Response('too large',{status:413})})).reason,'context_limit');
console.log('Full context: 240+ actions persisted/sent, private-card invariance, tournament/practice provider facts, oversized input and HTTP413 pause without actions passed');
