import assert from 'node:assert/strict';
import {assignGuest,createRoom, project, transition} from '../lib/poker-room.js';
import {AI_MODELS, DEFAULT_MODEL} from '../lib/poker-models.js';
import {aiTick, askDeepSeek} from '../lib/deepseek-poker.js';
import {visibleDecisions} from '../lib/poker-context.js';

const config = {humanSeats:1, aiStyles:['tag'], aiProvider:'deepseek'};
const create = extra => createRoom('owner','me',{...config,...extra});
const move = (room, input) => transition(room, 'owner', 'owner', input);
const view = room => project(room,'owner','ROOM',1,'owner');
const pro = 'deepseek-v4-pro';
const legacy = create({});
delete legacy.config.aiModel;
assert.equal(view(legacy).aiModel, DEFAULT_MODEL);
assert.deepEqual(view(legacy).aiModels, AI_MODELS);
assert.throws(() => create({aiModel:'unknown'}));
assert.throws(() => move(legacy,{type:'ai_mode',provider:'deepseek',aiModel:'unknown'}));
const room = create({aiModel:pro,mode:'tournament'});
move(room,{type:'ai_mode',provider:'rules'});
move(room,{type:'ai_mode',provider:'deepseek'});
assert.equal(view(room).aiModel,pro);
const multiplayer=create({humanSeats:2});
assignGuest(multiplayer,'owner','owner',{user:'guest',name:'guest'});
assert.throws(()=>transition(multiplayer,'guest','owner',{type:'ai_mode',provider:'deepseek',aiModel:pro}));
for (const target of [room, legacy]) {
  move(target,{type:'deal'});
  move(target,{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
  const before=structuredClone(target.state);
  const expected=target===room?DEFAULT_MODEL:pro;
  move(target,{type:'ai_mode',provider:'deepseek',aiModel:expected});
  assert.deepEqual(target.state,before);
  assert.equal(view(target).aiModel,expected);
  let row={code:'ROOM',owner:'owner',payload:JSON.stringify(target),version:1};
  const requests=[];
  const store={
    cas:async(_,v,r)=>{if(v!==row.version)return false;row={...row,payload:JSON.stringify(r),version:v+1};return true;},
    read:async()=>row
  };
  const saved=await aiTick({row,user:'owner',requestId:'test-turn',key:'fixture',store,
    ask:(s,key,options)=>askDeepSeek(s,key,{...options,fetcher:async(url,init)=>{
      requests.push(JSON.parse(init.body).model);
      return Response.json({choices:[{finish_reason:'stop',message:{content:'{"type":"check"}'}}]});
    }})});
  const decision=JSON.parse(saved.payload).aiDecisions.at(-1);

  assert.deepEqual(requests,[expected]);
  assert.equal(decision.model,expected);
  assert.equal(visibleDecisions({aiDecisions:[decision]})[0].model,expected);
  const continued=JSON.parse(saved.payload);
  const after=structuredClone(continued.state);
  const clock=structuredClone(continued.clock);
  const other=expected===pro?DEFAULT_MODEL:pro;
  move(continued,{type:'ai_mode',provider:'deepseek',aiModel:other});
  assert.deepEqual(continued.state,after);
  assert.deepEqual(continued.clock,clock);
  assert.equal(continued.aiDecisions[0].model,expected);
  assert.equal(view(continued).aiModel,other);
  assert.throws(()=>move(continued,{type:'ai_mode',provider:'deepseek',aiModel:'fake'}));
  assert.equal(continued.config.aiModel,other);
  delete decision.model;
  assert.equal(visibleDecisions({aiDecisions:[decision]})[0].model,DEFAULT_MODEL);
}
console.log('Model selection: room settings, authorization, legacy default, per-turn transport and historical attribution passed.');

const live=create({});
move(live,{type:'deal'});
const initialClock=structuredClone(live.clock);
const initialState=structuredClone(live.state);
move(live,{type:'ai_mode',provider:'rules'});
assert.deepEqual(live.clock,initialClock);
assert.deepEqual(live.state,initialState);
move(live,{type:'ai_mode',provider:'deepseek',aiModel:pro});
assert.deepEqual(live.clock,initialClock);
move(live,{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
live.aiPaused='timeout';
const waiting=structuredClone(live.state);
move(live,{type:'ai_mode',provider:'deepseek',aiModel:DEFAULT_MODEL});
assert.equal(live.aiPaused,undefined);
assert.deepEqual(live.state,waiting);
live.aiPaused='timeout';
move(live,{type:'ai_mode',provider:'rules'});
assert.equal(live.aiPaused,undefined);
assert.equal(live.aiDecisions[0].source,'rules');
assert.ok(live.state.turn!==1);
assert.throws(()=>move(create({humanSeats:2,aiStyles:[]}),{type:'ai_mode',provider:'deepseek'}));
const ended=create({mode:'tournament'});
ended.tournament.status='complete';
assert.throws(()=>move(ended,{type:'ai_mode',provider:'rules'}));
console.log('Mid-hand clock preservation, pause recovery, local bot continuation and authorization passed.');
