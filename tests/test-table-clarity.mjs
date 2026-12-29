import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import {callPrice,evaluate7} from '../public/poker/hand-rank.js';
import {potSize,raiseDraftKey,decisionKey} from '../public/poker/bet-sizing.js';
import {seatActionsHTML,actionLabel,timelineHTML} from '../public/poker/seat-actions.js';
import {project,createRoom,transition} from '../lib/poker-room.js';
import {contextView} from '../lib/poker-context.js';
import {act,startHand,newGame,legalActions,botView,chooseBotAction} from '../lib/multi-engine.js';
import {sideGameFacts} from '../lib/side-game.js';
import {decisionPrompt} from '../lib/poker-styles.js';
import {aiTick} from '../lib/deepseek-poker.js';

const caps=[{committed:20},{committed:200},{committed:200},{committed:15,folded:true}];
assert.deepEqual(callPrice(caps,0,30),{pot:165,percentage:100*30/165});
const s=newGame({count:3});s.players[2].stack=20;
let hand=startHand(s);
hand=act(hand,0,{type:'allin'});hand=act(hand,1,{type:'call'});
assert.equal(contextView(hand).publicMetrics.eligiblePotAfterCall,60);
assert.equal(botView(hand).eligiblePotAfterCall,60);
assert.equal(callPrice(hand.players,2,10).pot,60);

const render=fs.readFileSync('public/poker/app.js','utf8').replace(/^import .*;$/gm,'');
const nodes=new Map();
const document={
 getElementById(id){
  if(!nodes.has(id))nodes.set(id,{id,innerHTML:'',hidden:false,value:'',dataset:{},setAttribute(k,v){this[k]=v},showModal(){this.open=true},close(){this.open=false},scrollIntoView(){},querySelectorAll:()=>[]});
  return nodes.get(id);
 },querySelectorAll:()=>[]
};
const ctx=vm.createContext({requestAnimationFrame:()=>{},ui,locale,handLog,decisionText,document,callPrice,evaluate7,decisionKey,raiseDraftKey,potSize,seatActionsHTML,actionLabel,timelineHTML});
const run=code=>vm.runInContext(code,ctx);
run(render.slice(0,render.indexOf("$('closeReview').onclick")));
const get=id=>document.getElementById(id);
const table=createRoom('a','<A>',{humanSeats:1,aiStyles:['balanced'],aiProvider:'deepseek'});
transition(table,'a','a',{type:'deal'});
ctx.v=project(table,'a','ROOM',1,'a');
run("room=v;post=body=>{globalThis.sent=body}; updateClock=()=>{}; renderActions()");
assert.match(get('actions').innerHTML,/跟注.*加注/s);
get('allin').onclick();
assert.ok(get('allInDialog').open);assert.equal(ctx.sent,undefined);
get('confirmAllIn').onclick();
assert.equal(ctx.sent.action.type,'allin');
ctx.sent=null;
get('allin').onclick();ctx.v.version++;
run('notice=()=>{}');get('confirmAllIn').onclick();
assert.equal(ctx.sent,null);
run('renderActions()');
get('raiseAmount').valueAsNumber=21;
get('raiseAmount').oninput();
assert.match(get('raiseNote').textContent,/再投 16 码/);
get('raiseAmount').valueAsNumber=0;
get('raiseAmount').oninput();assert.equal(get('raise').disabled,true);
assert.ok(run('handStrength([12,25],[0,14,29])').includes('一对'));
assert.equal(run('handStrength([], [0,14,29])'),'');
assert.match(run('handStrength([0,1],[8,9,10,11,12])'),/公共牌成牌/);
assert.equal(run('handStrength([0,1],[])'),'');
assert.match(timelineHTML({players:[{name:'<img src=x>'}],publicActions:[{street:'flop',seat:0,type:'call',paid:13,potBefore:47}]}),/&lt;img src=x&gt;.*60/);
assert.doesNotMatch(timelineHTML({players:[{name:'<script>'}],publicActions:[{street:'<svg>',seat:0,type:'<img>',paid:0,potBefore:2}]}),/<script>|<img>|<svg>/);
const side={kind:'squid',unit:50,fish:[0,1,0],held:[100,100,100],seats:[0,1,2]};
assert.equal(sideGameFacts(side,1,1).paymentIfLast,0);
assert.equal(sideGameFacts(side,2,1).paymentIfLast,100);
assert.deepEqual(sideGameFacts(side,2,1).unmarked,[0,2]);
assert.equal(sideGameFacts({...side,kind:'mushroom'},0,1).soleWinNet,0);
assert.equal(sideGameFacts({...side,kind:'mushroom'},1,1).soleWinNet,200);
const inputs=[];
for(const kind of ['none','mushroom','squid']){
 const state=structuredClone(table.state);
 if(kind!=='none')state.side={...side,kind};
 const bot=botView(state),v=contextView(state),prompt=decisionPrompt(bot.style,v);
 inputs.push(prompt);
 const secret=structuredClone(state);secret.deck.reverse();secret.players[1].hole.reverse();
 assert.deepEqual(contextView(secret),v);
 assert.ok(!JSON.stringify(v).includes('HiddenName'));
 for(let n=0;n<30;n++)assert.doesNotThrow(()=>act(state,state.turn,chooseBotAction(bot)));
}
assert.doesNotMatch(inputs[0],/Mushroom|Classic squid/);
assert.match(inputs[1],/Mushroom.*small blind/);
assert.match(inputs[2],/Classic squid.*unmarked/);
assert.equal(new Set(inputs).size,3);
for(const kind of ['squid','mushroom']){
 const room=createRoom('a','a',{humanSeats:1,aiStyles:['balanced'],sideGame:kind,aiProvider:'deepseek'});
 transition(room,'a','a',{type:'deal'});transition(room,'a','a',{type:'action',handNo:1,street:'preflop',action:{type:'call'}});
 let row={code:'ROOM',owner:'a',version:0,payload:JSON.stringify(room)};
 const store={read:async()=>row,cas:async(code,v,r)=>{if(v!==row.version)return false;row={...row,payload:JSON.stringify(r),version:v+1};return true;}};
 await aiTick({row,store,key:'mock',user:'a',requestId:'test',ask:async s=>{assert.ok(s.legal.check);assert.ok(!s.deck&&!s.players);return {reason:'deepseek',action:{type:'check'}};}});
 assert.equal(JSON.parse(row.payload).aiDecisions[0].promptVersion,'seat-agent-v15');
}
console.log('Shared call prices, hidden information, draft safety, all-in confirmation, showdown labels, public timeline, side-game incentives and prompt markers passed.');
const replay={handNo:12,players:[{name:'甲',hole:[0,1]},{name:'<对手>',hole:[5,6]}],
 board:[21,22,23,24,25],publicActions:[
  {seat:1,street:'preflop',type:'call',paid:5,potBefore:15},
  {seat:0,street:'flop',type:'check',paid:0,potBefore:20},
  {seat:1,street:'river',type:'raise',total:1000,paid:1000,potBefore:20}
 ]};
ctx.round=replay;
const frame=i=>run('replayFrame(round,0,'+i+')');
assert.match(frame(0),/&lt;对手&gt;/);
assert.doesNotMatch(frame(0),/10♥|Q♥|K♥|A♥|7♠|8♠|<对手>|1,000/);
assert.match(frame(1),/10♥/);
assert.doesNotMatch(frame(1),/K♥|A♥|7♠|8♠|1,000/);
assert.match(frame(2),/A♥/);
assert.doesNotMatch(frame(2),/7♠|8♠|1,000/);
console.log('Hand replay: actions remain hidden until their step, no future board or opposing cards, player names escaped.');
