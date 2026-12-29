import assert from 'node:assert/strict';
import {rank7,sampler,estimate,evaluateOptions} from '../lib/agent-analysis.js';
import {newGame,startHand,act,legalActions,evaluate7} from '../lib/multi-engine.js';
import {contextView} from '../lib/poker-context.js';
import {askDeepSeek} from '../lib/deepseek-poker.js';
import {createRoom,transition,project} from '../lib/poker-room.js';
import {observeSeat,decisionPacket} from '../lib/table-agent.js';

const random=sampler(799),cards=Array.from({length:52},(_,i)=>i);
const parse=str=>str.split(' ').map(x=>'23456789TJQKA'.indexOf(x[0])+'shdc'.indexOf(x[1])*13);
for(const hand of ['As 2s 3s 4s 5s Kh 7h','As Ac Ah Ks Kh Kd Td','9d Td Jd Qd Kd Ad 2c','3h 3d 3c 3s As 2d 4d','Ts 9d Th 9c 7d 7h 2s'])
 assert.equal(rank7(parse(hand)),evaluate7(parse(hand)).score);
for(let i=0;i<4000;i++){
 for(let j=0;j<7;j++){
  const k=j+Math.floor(random()*(52-j));[cards[j],cards[k]]=[cards[k],cards[j]];
 }
 const hand=cards.slice(0,7);
 assert.equal(rank7(hand),evaluate7(hand).score);
}
const river=contextView(startHand(newGame()));
river.street='river';river.board=parse('As Kd Qh Js Tc');river.hole=parse('2h 7c');
assert.deepEqual(estimate(river),{n:990,share:.5,win:0,tie:1,neverLoses:true,ranges:[[1,'open']]});
river.hole=parse('As Ks');river.board=parse('Qs Js Ts 3d 4d');
assert.equal(estimate(river).win,1);
const options={...river,pot:140,stack:530,bet:0,legal:{check:true,raise:true,allin:true,toCall:0,minRaiseTo:10,maxRaiseTo:530},
 opponents:[{seat:1,stack:530,bet:0}],agent:{reads:[{seat:1,size:'regular',pattern:'folds_often',fold:.8,raise:.1}]}};
const items=evaluateOptions(options,{share:.1});
const pot=items.find(x=>x.total===140);
assert.equal(pot.breakEven,.5);assert.equal(pot.called,-98);assert.equal(pot.betFold,88.2);
assert.equal(items[0].ev,14);
assert.ok(!evaluateOptions({...options,sideGame:{kind:'squid'}},{share:.1}).some(x=>'breakEven' in x));
// If weak opponents fold first, a giant bet cannot use the same caller range as a small one.
const priced=evaluateOptions({...options,agent:{reads:[]}},{share:.5},[[1,1,1],[2,1,1],[3,1,0],[4,1,0]]);
const byAmount=x=>priced.find(a=>a.total===x).called;
assert.ok(byAmount(530)<byAmount(46)&&byAmount(530)<0);
const many={...options,opponents:[...options.opponents,{seat:2,stack:50,bet:0}]};
assert.ok(evaluateOptions(many,{share:.5}).every(x=>x.ev==null&&!('called' in x)&&!('breakEven' in x)));
const short=evaluateOptions({...options,opponents:[{seat:1,stack:60,bet:0}]},{share:.25});
assert.ok(short.filter(x=>x.cost).every(x=>x.cost<=60));
let all=startHand(newGame({initialStack:600}));all=act(all,all.turn,{type:'allin'});
const body=async(value,state=all)=>askDeepSeek(state,'mock',{fetcher:async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]})});
const correct=legalActions(all).callAmount;
assert.deepEqual((await body({type:'call',amount:correct})).action,{type:'call'});
for(const amount of [0,null,correct-1,correct+1,correct+.1,String(correct),[],{}])
 assert.equal((await body({type:'call',amount})).reason,'invalid');
assert.equal((await body({type:'call',amount:correct,paid:correct})).reason,'invalid');
assert.equal((await body({type:'fold',amount:correct})).reason,'invalid');
let free=startHand(newGame());free=act(free,free.turn,{type:'call'});
assert.equal((await body({type:'call',amount:0},free)).reason,'invalid');
for(const n of [2,3,6]){
 const room=createRoom('X','DO NOT SEND',{humanSeats:1,aiProvider:'deepseek',aiStyles:Array(n-1).fill('expert')});
 transition(room,'X','X',{type:'deal'});
 while(room.state.status==='playing'){
  const s=room.state;
  if(s.turn!==0){
   const v=observeSeat(room,true,123),secret=structuredClone(room);
   secret.state.deck.reverse();secret.state.burned=[7,22];
   secret.state.players.forEach((p,i)=>{if(i!==s.turn)p.hole=[41,45];});
   assert.deepEqual(decisionPacket(observeSeat(secret,true,123)),decisionPacket(v));
   assert.doesNotMatch(JSON.stringify(decisionPacket(v)),/DO NOT SEND|burned|deck|user_id|rooms|receipt/);
   assert.ok(v.analysis.equity.share>=0&&v.analysis.equity.share<=1);
   for(const o of v.analysis.options){
    const a={type:o.type,...(o.type==='raise'?{amount:o.total}:{})};assert.doesNotThrow(()=>act(s,s.turn,a));
   }
   assert.ok(!project(room,'X','ROOM',1,'X').state.analysis);
  }
  room.state=act(s,s.turn,{type:legalActions(s).check?'check':'call'});
 }
}
console.log('Fast rank parity, 990 river combinations, checkdown and bluff values, multiway/side exclusions, exact call echo only, hidden input invariance passed.');
