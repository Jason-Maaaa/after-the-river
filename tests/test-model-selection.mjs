import assert from 'node:assert/strict';
import {createRoom, project, transition} from '../lib/poker-room.js';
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
transition(multiplayer,'guest','owner',{type:'join',name:'guest'});
assert.throws(()=>transition(multiplayer,'guest','owner',{type:'ai_mode',provider:'deepseek',aiModel:pro}));
for (const target of [room, legacy]) {
  move(target,{type:'deal'});
  move(target,{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
  assert.throws(()=>move(target,{type:'ai_mode',provider:'deepseek',aiModel:pro}));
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
  const expected=target===room?pro:DEFAULT_MODEL;
  assert.deepEqual(requests,[expected]);
  assert.equal(decision.model,expected);
  assert.equal(visibleDecisions({aiDecisions:[decision]})[0].model,expected);
  delete decision.model;
  assert.equal(visibleDecisions({aiDecisions:[decision]})[0].model,DEFAULT_MODEL);
}
console.log('Model selection: room settings, authorization, legacy default, per-turn transport and historical attribution passed.');
