import {contextView,visibleDecisions} from '../lib/poker-context.js';
import assert from 'node:assert/strict';
import {createRoom,transition,project} from '../lib/poker-room.js';
import {aiTick,askDeepSeek,eligible,MAX_TOKENS,validateAction} from '../lib/deepseek-poker.js';
let checks=0;const ok=(x)=>{assert.ok(x);checks++;};
function setup(){let r=createRoom('owner','PRIVATE_NAME',{humanSeats:1,aiStyles:['balanced'],aiProvider:'deepseek'});r=transition(r,'owner','owner',{type:'deal'});if(r.state.turn===0)r=transition(r,'owner','owner',{type:'action',handNo:r.state.handNo,street:r.state.street,action:{type:'call'}});ok(eligible(r));return {code:'ABCDEFGHIJ',owner:'owner',version:1,payload:JSON.stringify(r)};}
function storeFor(initial){let row=structuredClone(initial);return {read:async()=>structuredClone(row),cas:async(c,v,r)=>{if(v!==row.version)return false;row={...row,version:v+1,payload:JSON.stringify(r)};return true;}};}
const initial=setup(),state=JSON.parse(initial.payload).state;
let captured;
const response=content=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}));
const action={type:'check'};
const good=await askDeepSeek(state,'mock-only',{fetcher:async(url,opts)=>{captured=JSON.parse(opts.body);return response(action);}});
ok(good.reason==='deepseek');ok(captured.max_tokens===MAX_TOKENS&&captured.thinking.type==='disabled'&&!captured.tools);const view=JSON.parse(captured.messages[1].content);ok(!('deck'in view)&&!('log'in view)&&view.opponents.every(x=>!('hole'in x)&&!('name'in x)));ok(!JSON.stringify(captured).includes('PRIVATE_NAME'));
ok((await askDeepSeek(state,null)).reason==='unavailable');
ok((await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'raise',amount:-1})})).reason==='invalid');
ok((await askDeepSeek(state,'mock',{fetcher:async()=>new Response('x'.repeat(20000))})).reason==='invalid');
ok((await askDeepSeek(state,'mock',{timeout:5,fetcher:()=>new Promise(()=>{})})).reason==='timeout');
ok((await askDeepSeek(state,'mock',{timeout:5,fetcher:async()=>new Response(new ReadableStream({start(){}}))})).reason==='timeout');
assert.throws(()=>validateAction({type:'check',reason:'leak'},state));checks++;
let store=storeFor(initial),calls=0;
const ask=async()=>{calls++;await new Promise(r=>setTimeout(r,10));return {action,reason:'deepseek'};};
const [a,b]=await Promise.all([aiTick({row:initial,user:'owner',requestId:'one',key:'mock',store,ask}),aiTick({row:initial,user:'owner',requestId:'two',key:'mock',store,ask})]);ok(calls===1);ok((await store.read()).version===3);
await assert.rejects(aiTick({row:initial,user:'friend',requestId:'no',key:'mock',store,ask}));checks++;
store=storeFor(initial);const noKey=await aiTick({row:initial,user:'owner',requestId:'no-key',store,ask});ok(JSON.parse(noKey.payload).aiStatus==='unavailable'&&calls===1);
store=storeFor(initial);let release;const delayed=aiTick({row:initial,user:'owner',requestId:'slow',key:'mock',store,now:()=>1000,ask:()=>new Promise(r=>release=r)});await new Promise(r=>setTimeout(r,0));const pending=await store.read();ok(project(JSON.parse(pending.payload),'owner',pending.code,pending.version,'owner').aiPending===true);const recovered=await aiTick({row:pending,user:'owner',requestId:'recover',key:'mock',store,now:()=>JSON.parse(pending.payload).aiPending.until+1,ask});
ok(JSON.parse(recovered.payload).aiStatus==='deepseek');
release({action,reason:'deepseek'});await delayed;
assert.deepEqual(await store.read(),recovered);
assert.equal(JSON.parse(recovered.payload).aiDecisions[0].attempts,2);
const r=JSON.parse(initial.payload);
assert.throws(()=>transition(JSON.parse(pending.payload),'owner','owner',{type:'ai_mode',provider:'rules'}));checks++;
const switched=transition(r,'owner','owner',{type:'ai_mode',provider:'rules'});
ok(switched.config.aiProvider==='rules'&&switched.aiDecisions.at(-1).source==='rules');
ok(switched.state.status==='complete'||switched.state.turn===0||!!switched.state.vote);
ok((await askDeepSeek(state,'mock',{fetcher:async()=>new Response('PRIVATE_PROVIDER_ERROR',{status:500})})).reason==='unavailable');
ok((await askDeepSeek(state,'mock',{fetcher:async()=>new Response('{bad')})).reason==='invalid');
const hidden=JSON.parse(initial.payload);hidden.aiStatus='PRIVATE_PROVIDER_ERROR';ok(project(hidden,'owner',initial.code,1,'owner').aiStatus===null);
const fresh=createRoom('owner','me',{humanSeats:1,aiStyles:['balanced']});ok(fresh.config.aiProvider==='rules');transition(fresh,'owner','owner',{type:'ai_mode',provider:'deepseek'});ok(fresh.config.aiProvider==='deepseek');assert.throws(()=>transition(fresh,'intruder','owner',{type:'ai_mode',provider:'rules'}));checks++;
const explained=await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'check',reasonCodes:['pot_odds','pressure','invented'],summary:'PRIVATE_HOLE_DESCRIPTION'})});ok(explained.action.type==='check'&&explained.explanation.codes.length===2);
const invalidReason=await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'check',reasonCodes:'bad'})});ok(invalidReason.reason==='deepseek'&&invalidReason.explanation.codes.length===0);
const cv=contextView(state);ok(cv.ownCardsText.length===2&&cv.boardText.length===state.board.length);ok(cv.publicMetrics.potOdds===0&&cv.publicActions.length>0&&!JSON.stringify(cv).includes('PRIVATE_NAME'));
store=storeFor(initial);const explainedRow=await aiTick({row:initial,user:'owner',requestId:'explain',key:'mock',store,ask:async()=>explained});const explainedRoom=JSON.parse(explainedRow.payload);ok(explainedRoom.aiDecisions.length===1);ok(!JSON.stringify(project(explainedRoom,'owner',initial.code,3,'owner')).includes('PRIVATE_HOLE_DESCRIPTION'));ok(!('aiDecisions'in project(explainedRoom,'owner',initial.code,3,'owner').state));
const synthetic={...explainedRoom,state:{...explainedRoom.state,status:'complete'},history:[{handNo:1,board:[],players:explainedRoom.state.players,result:{reason:'fold'},log:[],aiDecisions:explainedRoom.aiDecisions,secret:'SHOULD_NOT_PROJECT'}]};const safe=project(synthetic,'owner',initial.code,3,'owner');ok(safe.history[0].aiDecisions.length===1&&!JSON.stringify(safe).includes('PRIVATE_HOLE_DESCRIPTION')&&!JSON.stringify(safe).includes('SHOULD_NOT_PROJECT'));ok(safe.history[0].aiDecisions[0].promptVersion==='seat-agent-v15');
ok(!JSON.stringify(visibleDecisions({aiDecisions:[{seat:1,action:{type:'check'},source:'invalid',summary:'LEAK',codes:['pot_odds']}]})).includes('LEAK'));
let rulesRoom=createRoom('owner','me',{humanSeats:1,aiStyles:['balanced']});rulesRoom=transition(rulesRoom,'owner','owner',{type:'deal'});while(rulesRoom.state.status==='playing'){const l=rulesRoom.state;rulesRoom=transition(rulesRoom,'owner','owner',{type:'action',handNo:l.handNo,street:l.street,action:{type:l.currentBet>l.players[0].bet?'call':'check'}});}ok(rulesRoom.aiDecisions.length>0&&rulesRoom.aiDecisions.every(d=>d.source==='rules'));ok(rulesRoom.history[0].aiDecisions.length===rulesRoom.aiDecisions.length);const rulesVisible=project(rulesRoom,'owner','CODE',1,'owner').history[0].aiDecisions;ok(rulesVisible.every(d=>d.explanation.startsWith('规则AI')));ok(rulesVisible.every(d=>d.disclaimer==='本地规则行动，无模型理由'&&d.model===null));ok(explainedRoom.aiDecisions.length===1&&explainedRoom.aiDecisions[0].source==='deepseek');
const badBody=await askDeepSeek(state,'mock',{fetcher:async()=>new Response('{bad')});ok(badBody.invalidStage==='response_json');
const badContent=await askDeepSeek(state,'mock',{fetcher:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{bad'}}]}))});ok(badContent.invalidStage==='action_json');
const badAction=await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'raise',amount:-1})});ok(badAction.invalidStage==='action_legality');
const consistent=await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'check',reasonCodes:['value','free_card']})});ok(consistent.explanation.codes.join()==='free_card');
const badShape=await askDeepSeek(state,'mock',{fetcher:async()=>response({type:'raise',amount:'100'})});ok(badShape.invalidStage==='action_schema');
console.log(`DeepSeek ${checks} checks passed (mock provider only)`);

for(const reason of ['unavailable','invalid','timeout','expired','context_limit']){
 const st=storeFor(initial);
 const saved=await aiTick({row:initial,user:'owner',requestId:'pause-'+reason,key:'mock',store:st,sleep:async()=>{},ask:async()=>({reason,retryable:false})});
 const paused=JSON.parse(saved.payload),old=JSON.parse(initial.payload);
 assert.deepEqual(paused.state,old.state);assert.deepEqual(paused.aiDecisions,old.aiDecisions);assert.equal(paused.aiPaused,reason);assert.ok(!paused.aiPending);
 assert.equal(project(paused,'owner',initial.code,saved.version,'owner').aiPaused,reason);
 assert.throws(()=>transition(structuredClone(paused),'other','owner',{type:'retry_ai'}));
 const retried=transition(structuredClone(paused),'owner','owner',{type:'retry_ai'});assert.ok(!retried.aiPaused);assert.deepEqual(retried.state,old.state);assert.equal(retried.config.aiProvider,'deepseek');
 const rules=transition(structuredClone(paused),'owner','owner',{type:'resume_rules'});assert.equal(rules.config.aiProvider,'rules');assert.ok(!rules.aiPaused);
}
// A previously paused room still exposes the recovery controls. Retry makes
// its original turn eligible again without changing the hand or model.
const old=JSON.parse(initial.payload);
old.aiPaused=old.aiStatus='quota';
assert.equal(project(old,'owner',initial.code,initial.version,'owner').aiPaused,'quota');
const resumed=transition(old,'owner','owner',{type:'retry_ai'});
assert.deepEqual(resumed.state,state);
let providerCalls=0;
for(let i=0;i<101;i++){
 const row={...initial,payload:JSON.stringify(resumed)};
 const st=storeFor(row);
 const saved=await aiTick({row,user:'owner',requestId:'past-cap-'+i,key:'mock',store:st,ask:async()=>{
  providerCalls++;
  return {action,reason:'deepseek'};
 }});
 assert.equal(JSON.parse(saved.payload).aiStatus,'deepseek');
}
assert.equal(providerCalls,101);
console.log('All failure modes pause without state/decision mutation; explicit retry/switch and uncapped legacy-room recovery passed');
