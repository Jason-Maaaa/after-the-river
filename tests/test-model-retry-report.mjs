import assert from 'node:assert/strict';
import {retryPrediction,requestJSON} from '../lib/model-api.js';
import {requestJSON as send} from '../public/poker/transport.js';
import {reportFacts,analyzeStyle,REPORT_SECTIONS} from '../lib/style-report.js';
import {createRoom,transition} from '../lib/poker-room.js';
import {aiTick} from '../lib/deepseek-poker.js';

const noDelay=async()=>{};
const json=content=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});
for(const [status,expected] of [[400,1],[401,1],[403,1],[413,1],[422,1],[408,4],[429,4],[503,4]]){
 let calls=0;
 await retryPrediction(()=>requestJSON('test',{},{fetcher:async()=>{calls++;return new Response(null,{status});}}),{sleep:noDelay});
 assert.equal(calls,expected);
}
let attempts=0;
const room=createRoom('o','姓名不可见',{humanSeats:1,aiStyles:['expert'],aiProvider:'deepseek'});
transition(room,'o','o',{type:'deal'});
transition(room,'o','o',{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
let row={code:'PRIVATETAG',version:1,owner:'o',payload:JSON.stringify(room)};
const store={read:async()=>row,cas:async(_,v,r)=>{if(row.version!==v)return false;row={...row,version:v+1,payload:JSON.stringify(r)};return true;}};
for(let n=0;n<4;n++)await aiTick({row,user:'o',key:'mock',requestId:'request'+n,store,now:()=>10000+n*4000,ask:async()=>{
 attempts++;
 if(attempts===1)throw Error('offline');
 if(attempts===2)return {reason:'timeout'};
 if(attempts===3)return {reason:'invalid'};
 return {reason:'deepseek',action:{type:'check'}};
}});
assert.equal(attempts,4);
assert.equal(row.version,9);
const next=JSON.parse(row.payload);
assert.equal(next.aiDecisions.length,1);
assert.equal(next.aiDecisions[0].promptVersion,'seat-agent-v15');
assert.equal(next.state.street,'flop');
assert.ok(!next.aiPaused);
let repeated=0;
const payload={method:'POST',body:JSON.stringify({type:'time_card',requestId:'same',version:3})};
const sent=await send('http://example.invalid',payload,{sleep:noDelay,fetcher:async(_,init)=>{
 assert.equal(init.body,payload.body);
 if(++repeated===1)throw Error('fetch');
 return repeated<4?new Response(null,{status:503}):Response.json({ok:true});
}});
assert.deepEqual(sent.x,{ok:true});assert.equal(repeated,4);
const rows=[{code:'PRIVATETAG',seat:0,button:0,net:70,big:10,folded:false,dealt:3,groupKind:'friends',handNo:5,
 actions:JSON.stringify([
  {seat:0,street:'preflop',type:'raise',total:30,paid:30},
  {seat:1,street:'preflop',type:'call',total:30,paid:25},
  {seat:1,street:'flop',type:'raise',total:50,paid:50},
  {seat:0,street:'flop',type:'call',total:50,paid:50}
 ]),name:'姓名不可见',hole:[42,35],note:'秘密笔记'},
 {seat:0,net:-5,handNo:7,actions:JSON.stringify([{seat:0,automatic:'expired',paid:0,total:0,type:'fold',street:'preflop'}]),big:10},
 {seat:1,net:0,handNo:8,actions:null}];
const {facts,review}=reportFacts(rows,'practice','all');
assert.equal(review.length,1);assert.equal(review[0].bb,7);
assert.deepEqual([facts.hands,facts.complete,facts.automaticHands,facts.vpip,facts.pfr,facts.postFacing,facts.postCall],[3,1,1,1,1,1,1]);
let reportCalls=0;
const result=await analyzeStyle(facts,'mock',{sleep:noDelay,fetcher:async(_,options)=>{
 const payload=JSON.parse(options.body);
 assert.deepEqual(JSON.parse(payload.messages[1].content),facts);
 assert.doesNotMatch(options.body,/PRIVATETAG|姓名不可见|秘密笔记|"hole"/);
 if(++reportCalls===1)return new Response(null,{status:500});
 if(reportCalls===3)return new Response(null,{status:429});
 if(reportCalls===2)return json({style:'缺少字段'});
 return json(Object.fromEntries(REPORT_SECTIONS.map(k=>[k,'样本有限'])));
}});
assert.equal(reportCalls,4);assert.equal(result.sections.drill,'样本有限');
console.log('Bounded model retry, V9 single commit, HTTP request identity, style aggregation, model privacy and validation passed.');
let failedCalls=0;
const failed=await analyzeStyle(facts,'mock',{sleep:noDelay,fetcher:async()=>{
 failedCalls++;throw Error('lost connection');
}});
assert.equal(failedCalls,4);assert.equal(failed.reason,'unavailable');
let blocked=0;
await retryPrediction(async()=>{blocked++;return {reason:'timeout'};},{sleep:noDelay,canRetry:async()=>false});
assert.equal(blocked,1);
console.log('Exactly one initial request and up to three retries verified for browser, AI decisions and reports.');
