import assert from 'node:assert/strict';
import {act,legalActions} from '../lib/multi-engine.js';
import {createRoom,transition,tick,project} from '../lib/poker-room.js';
import {aiTick,askDeepSeek} from '../lib/deepseek-poker.js';
import {observeSeat,ensureAgents,decisionPacket,AGENT_VERSION} from '../lib/table-agent.js';
import {agentPerformance,recordAttempt} from '../lib/agent-metrics.js';
import {publicReads} from '../lib/poker-context.js';

const fresh=(extra={})=>createRoom('OWNER','PRIVATE NAME',{humanSeats:1,aiStyles:['expert','tag'],aiProvider:'deepseek',...extra});
const move=(r,type,x={})=>transition(r,'OWNER','OWNER',{type,...x,handNo:r.state.handNo,street:r.state.street});
const observe=r=>observeSeat(r,false,123456789);
let seq=0;
const storeRoom=r=>{
 let row={owner:'OWNER',code:'TEST_ROOM',version:7,payload:JSON.stringify(r)};
 const store={read:async()=>row,cas:async(_,v,room)=>{
  if(v!==row.version)return false;
  row={...row,version:v+1,payload:JSON.stringify(room)};
  return true;
 }};
 return {read:()=>JSON.parse(row.payload),store,post:(ask,opts={})=>aiTick({row,user:row.owner,requestId:'id'+(++seq),key:'FAKE',store,ask,...opts})};
};
const two=()=>{const r=fresh({aiStyles:['expert']});move(r,'deal');move(r,'action',{action:{type:'call'}});return r;};
const bar=()=>{const r=fresh();move(r,'deal');move(r,'action',{action:{type:'call'}});return r;};
const actRow=(seat,street,type,total,paid,automatic)=>({seat,street,type,total,paid,potBefore:25,...(automatic?{automatic}:{})});
const history=(i,seat,type,automatic)=>({handNo:i,historyComplete:true,blinds:{big:10,small:5},result:{reason:'fold',net:[0,0,0]},
 players:[{name:'PRIVATE',hole:[0,1]}],aiDecisions:[{summary:'NEVER SEND'}],
 publicActions:[actRow(0,'preflop','call',10,10),actRow(seat,'flop','raise',25,25),actRow(0,'flop',type,type==='fold'?0:25,type==='fold'?0:25,automatic)]});
{
 const r=bar();
 const s=storeRoom(r);
 const first=observe(r);
 assert.equal(first.agent.change,'first_action');
 await s.post(async view=>{
  assert.deepEqual(view.ownCardsText,first.ownCardsText);
  assert.equal(view.agent.previous,null);
  assert.ok(!view.players&&!view.deck&&!view.history&&!view.log&&!view.aiDecisions);
  view.ownCardsText[0]='tamper';
  return {reason:'deepseek',action:{type:'raise',amount:30},goal:'pressure'};
 });
 const after=s.read(),current=observe(after);
 assert.equal(after.state.turn,2);
 assert.equal(after.agents.bots[1].line.goal,'pressure');
 assert.equal(current.agent.previous,null);
 const alternate=structuredClone(after);
 alternate.state.deck.reverse();alternate.state.burned=[0,1,2];
 alternate.state.players[0].hole=[12,25];alternate.state.players[1].hole=[3,4];
 alternate.agents.bots[1].line.goal='secret other seat';
 alternate.agents.bots[1].responses[0]={postflopBetsFaced:99,foldedToBet:98};
 alternate.aiDecisions.push({summary:'other agent secret'});
 assert.deepEqual(observe(alternate),current);
 assert.deepEqual(decisionPacket(observe(alternate)),decisionPacket(current));
 await s.post(async()=>({reason:'deepseek',action:{type:'raise',amount:70},goal:'value'}));
 const resumed=s.read();
 move(resumed,'action',{action:{type:'call'}});
 move(resumed,'ai_mode',{provider:'deepseek',aiModel:'deepseek-v4-pro'});
 const revisit=observe(resumed);
 assert.equal(revisit.agent.previous.goal,'pressure');
 assert.equal(revisit.agent.change,'facing_raise');
 assert.doesNotMatch(JSON.stringify(revisit),/PRIVATE NAME|NEVER SEND|secret other seat|other agent secret/);
 assert.equal(resumed.config.aiModel,'deepseek-v4-pro');
 const projected=project(resumed,'OWNER','X',22,'OWNER');
 assert.equal(projected.agent.version,AGENT_VERSION);
 assert.ok(!('agents' in projected)&&!('responses' in projected.agent.bots[0])&&!('line' in projected.agent.bots[0]));
 assert.equal(project(resumed,'stranger','X',22,'OWNER',false,[],true).agent,undefined);
 assert.equal(observe(bar()).agent.previous,null);
}
{
 const r=two(),s=storeRoom(r);
 await s.post(async()=>({reason:'deepseek',action:{type:'check'},goal:'control'}));
 const after=s.read();
 assert.equal(after.state.street,'flop');
 assert.equal(observe(after).agent.change,'new_street');
 assert.equal(observe(after).agent.previous.goal,'control');
 const n=storeRoom(after);
 await n.post(async()=>({reason:'deepseek',action:{type:'raise',amount:10},goal:'value'}));
 const hand=n.read();
 move(hand,'action',{action:{type:'fold'}});
 assert.equal(hand.agents.bots[1].line,null);
 assert.equal(hand.agents.observed,1);
 assert.equal(hand.agents.bots[1].responses[0].foldedToBet,1);
 const known=structuredClone(hand.agents);
 tick(hand);tick(hand);assert.deepEqual(hand.agents,known);
 move(hand,'deal');
 assert.equal(observe(hand).agent.previous,null);
 assert.equal(observe(hand).agent.observedHands,1);
 assert.equal(observe(hand).agent.ownHands,1);
 assert.doesNotMatch(JSON.stringify(hand.agents),/hole|deck|burned|PRIVATE|room_code|goal/);
 move(hand,'close');
 assert.equal(hand.agents,undefined);
}
{
 // Legacy reconstruction with different observed reactions to the two bots.
 const r=bar();
 while(r.state.street==='preflop')r.state=act(r.state,r.state.turn,{type:legalActions(r.state).check?'check':'call'});
 r.state.handNo=22;
 r.history=[...Array.from({length:8},(_,i)=>history(i+1,1,'fold')),
  ...Array.from({length:8},(_,i)=>history(i+9,2,'call')),
  ...Array.from({length:4},(_,i)=>history(i+17,1,'fold','offline')),
  {...history(21,1,'fold'),historyComplete:false}];
 delete r.agents;
 const built=ensureAgents(r);
 assert.equal(built.observed,20);
 assert.equal(built.bots[1].responses[0].postflopBetsFaced,8);
 assert.equal(built.bots[2].responses[0].calledBet,8);
 const a=observe(r);assert.equal(a.agent.reads[0].window,'against_me');
 assert.equal(a.agent.reads[0].pattern,'folds_often');
 assert.equal(a.agent.focus,'baseline'); // Two active opponents, no heads-up bluff adjustment.
 r.state=act(r.state,1,{type:'check'});
 const b=observe(r);assert.equal(b.agent.reads[0].pattern,'calls_often');
 assert.equal(b.agent.focus,'value_over_bluffs');
 assert.doesNotMatch(JSON.stringify(decisionPacket(b)),/PRIVATE|NEVER SEND|responses|players.*hole/);
 const prior=JSON.stringify(r.agents);
 ensureAgents(r);assert.equal(JSON.stringify(r.agents),prior);
 r.history=[...r.history.slice(-2),history(22,2,'call')];
 r.state.handNo++;ensureAgents(r);
 assert.equal(r.agents.observed,21);assert.equal(r.agents.bots[1].responses[0].foldedToBet,8);
 assert.equal(r.agents.bots[2].responses[0].calledBet,9);
 const fake=[history(1,1,'fold','preset')];fake[0].publicActions[0].automatic='expired';
 const samples=publicReads(fake,2,3).seats[0];
 assert.equal(samples.preflopHandsActed,0);assert.equal(samples.postflopBetsFaced,0);
}
{
 const r=two(),s=storeRoom(r),metrics={};
 await s.post(async(v,k,o)=>askDeepSeek(v,k,{...o,fetcher:async(_,init)=>{
  Object.assign(metrics,JSON.parse(init.body));
  return Response.json({usage:{prompt_tokens:1200,completion_tokens:28,prompt_cache_hit_tokens:950},choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'check',goal:'secret arbitrary free text',summary:'PRIVATE MODEL'})}}]});
 }}));
 const saved=s.read();
 assert.equal(saved.modelSamples.length,1);
 assert.equal(saved.modelSamples[0].httpStatus,200);
 const m=agentPerformance(saved).models[0];
 assert.equal(m.network.n,1);assert.equal(m.input.mean,1200);assert.equal(m.output.mean,28);
 assert.equal(m.cacheRate,950/1200);
 assert.equal(saved.agents.bots[1].line.goal,'control');
 assert.doesNotMatch(JSON.stringify(saved),/secret arbitrary|PRIVATE MODEL/);
 assert.doesNotMatch(JSON.stringify(metrics.messages),/OWNER|PRIVATE|deck|burned|roomCode|nickname/);
 const packet=JSON.parse(metrics.messages[1].content);
 assert.ok(packet.agent);assert.equal(packet.publicActions.length,r.state.publicActions.length);
 assert.equal(packet.publicActions[0].length,6);
 assert.equal(packet.publicActions[0][5],r.state.publicActions[0].potBefore);
 assert.equal(saved.aiDecisions[0].promptVersion,AGENT_VERSION);
}
{
 const r=two(),s=storeRoom(r);
 const rejected=await s.post(async()=>({reason:'deepseek',action:{type:'raise',amount:999999},goal:'pressure'}));
 assert.equal(s.read().agents.bots[1].line,null);assert.equal(s.read().state.publicActions.length,1);
 assert.equal(s.read().aiPending.attempt,1);
 await s.post(async()=>({reason:'deepseek',action:{type:'check'},goal:'value'}),{now:()=>JSON.parse(rejected.payload).aiPending.retryAt+1});
 assert.equal(s.read().aiDecisions.length,1);assert.equal(s.read().agents.bots[1].line.goal,'value');
}
{
 const r={},flash='deepseek-flash',pro='deepseek-v4-pro';
 for(let i=0;i<220;i++)recordAttempt(r,flash,1,'deepseek',{networkMs:2000,inputTokens:2000,outputTokens:40,cachedTokens:500,raw:'hidden'},i);
 recordAttempt(r,pro,1,'timeout',{networkMs:15000},240);
 recordAttempt(r,pro,2,'deepseek',{networkMs:3000,decisionMs:19000},250);
 recordAttempt(r,pro,1,'expired',{},260);
 recordAttempt(r,pro,1,'cancelled',{},270);
 const stats=agentPerformance(r);
 assert.equal(r.modelSamples.length,200);assert.equal(stats.models[0].total,196);
 assert.equal(stats.models[0].cacheRate,.25);assert.equal(stats.models[1].cacheRate,null);
 assert.equal(stats.models[1].success,1);assert.equal(stats.models[1].network.mean,3000);
 assert.equal(stats.models[1].decision.mean,19000);assert.equal(stats.models[1].timeouts,1);
 assert.equal(stats.models[1].interrupted,1);assert.equal(stats.models[1].cancelled,1);
 assert.equal(stats.models[1].retries,1);
 assert.doesNotMatch(JSON.stringify(r.modelSamples),/hidden/);
 assert.equal(agentPerformance({}).models[0].network.mean,null);
}
console.log('Agent isolation, hand boundaries, model changes, scoped reads, durable recovery, private goals and timing samples passed.');
