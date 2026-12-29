import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {AI_MODELS} from '../lib/poker-models.js';

const nodes=new Map();
const document={
 getElementById(id){
  if(!nodes.has(id))nodes.set(id,{dataset:{},value:'',innerHTML:'',hidden:false,setAttribute(k,v){this[k]=v;},focus(){this.focused=true;}});
  return nodes.get(id);
 },
 querySelectorAll(){return [];}
};
const run=code=>vm.runInContext(code,ctx);
const ctx=vm.createContext({ui,locale,handLog,decisionText,document,models:AI_MODELS,setTimeout:()=>0,clearTimeout:()=>{}});
const code=fs.readFileSync('public/poker/app.js','utf8').replace(/^import .*;$/gm,'');
run(code.slice(0,code.indexOf("$('closeReview').onclick")));
run("post=body=>{globalThis.sent=body};room={isOwner:true,code:'ABC',version:5,aiModels:models,aiProvider:'deepseek',aiModel:'deepseek-v4-pro',seats:[{kind:'bot'}],state:{status:'idle'}};renderRoomModel()");
const control=nodes.get('roomModel'),wrap=nodes.get('roomModelSettings');
assert.equal(wrap.hidden,false);
assert.equal(control.value,'deepseek-v4-pro');
assert.ok(control.innerHTML.includes('deepseek-flash'));
assert.equal(run('roomModelLabel(room)'),AI_MODELS[1].label);
for(const [choice,provider] of [['deepseek-flash','deepseek'],['rules','rules']]){
 control.value=choice;
 control.onchange();
 assert.deepEqual(JSON.parse(JSON.stringify(ctx.sent)),{type:'ai_mode',code:'ABC',version:5,provider,...(provider==='deepseek'?{aiModel:choice}:{})});
}
run("room.state.status='playing';renderRoomModel()");
assert.equal(wrap.hidden,false);
ctx.sent=null;
run('busy=true;aiThinking=true;renderRoomModel()');
assert.equal(control.disabled,false);
control.value='rules';control.onchange();
assert.equal(ctx.sent,null);
assert.match(nodes.get('modelSwitchHint').textContent,/请求结束/);
control.value='deepseek-flash';control.onchange();
run('room.version=7;room.aiPending=true;busy=false;aiThinking=false;applyQueuedModel()');
assert.equal(ctx.sent,null);
run('room.version=8;room.aiPending=false;renderRoomModel();applyQueuedModel()');
assert.deepEqual(JSON.parse(JSON.stringify(ctx.sent)),{type:'ai_mode',code:'ABC',version:8,provider:'deepseek',aiModel:'deepseek-flash'});
ctx.sent=null;
run('aiThinking=true;busy=true;renderRoomModel()');
control.value='rules';control.onchange();
control.value='deepseek-v4-pro';control.onchange();
run('aiThinking=false;busy=false;renderRoomModel();applyQueuedModel()');
assert.equal(ctx.sent,null);
run("room.botFinal=true;renderRoomModel()");
assert.equal(wrap.hidden,true);
assert.equal(run('roomModelLabel(room)'),'规则 AI');
run("delete room.botFinal");
for(const field of ["room.isOwner=false" ,"room.archived=true","room.seats=[]","room.tournament={status:'complete'}"]){
 run("room.state.status='complete';room.seats=[{kind:'bot'}];room.isOwner=true;room.archived=false;room.tournament=null;"+field+";renderRoomModel()");
 assert.equal(wrap.hidden,true,field);
}
console.log('Room model controls: owner mid-hand and between hands, current model, rules and versioned model payloads passed');
assert.match(run('modelOptions([])'),/value="" selected disabled/);
const botStyles=[];
document.querySelectorAll=selector=>selector==='.bot-style'?botStyles:[];
const node=id=>document.getElementById(id);
node('initialStack').value='10000';
run('lobbyModels=models;lobby()');
assert.equal(node('lobbyModel').value,'rules');
assert.match(node('lobby').innerHTML,/id="initialStack"[^>]+value="10000"/);
assert.match(node('stackHint').textContent,/补码.*10,000/);
node('humanCount').value='2';node('blind').value='5/10';
node('botCount').value='0';run('fillBotStyles()');
assert.equal(node('lobbyModelSettings').hidden,true);
node('create').onclick();
assert.equal(ctx.sent.config.initialStack,10000);
assert.equal('name' in ctx.sent,false);
assert.equal(ctx.sent.config.blind,'5/10');
node('blind').value='25/50';node('initialStack').value='49';
assert.equal(run('updateStackHint()'),false);
node('blind').value='1/2';node('initialStack').value='2';
assert.equal(run('updateStackHint()'),true);
node('blind').value='5/10';node('initialStack').value='2000';
assert.equal(ctx.sent.config.aiProvider,'rules');
assert.equal(ctx.sent.config.aiModel,undefined);
botStyles.push({value:'lag'});node('botCount').value='1';run('fillBotStyles()');
assert.equal(node('lobbyModelSettings').hidden,false);
node('lobbyModel').value='';ctx.sent=null;node('create').onclick();
assert.equal(ctx.sent,null);
assert.match(node('notice').textContent,/模型/);
for(const bad of ['', '0','-7','9','1.5','1000001']){
 node('initialStack').value=bad;node('create').onclick();
 assert.equal(ctx.sent,null);
 assert.equal(node('initialStack')['aria-invalid'],'true');
 assert.ok(node('initialStack').focused);
}
node('initialStack').value='3456';
for(const mode of ['practice','tournament']){
 ctx.choice=mode;run('gameMode=choice');node('lobbyModel').value='deepseek-v4-pro';node('create').onclick();
 assert.equal(ctx.sent.config.aiModel,'deepseek-v4-pro');
 assert.equal(ctx.sent.config.mode,mode);
 assert.equal(ctx.sent.config.initialStack,3456);
 assert.match(node('stackHint').textContent,mode==='practice'?/3,456/:/不补码/);
 assert.equal(ctx.sent.config.aiProvider,'deepseek');
}
console.log('Lobby model controls: practice / tournament, empty catalogue, and no bot rooms passed');
