import assert from 'node:assert/strict';
import {newGame,startHand,settleTrainingFold,act} from '../lib/multi-engine.js';
import {assignGuest,createRoom,transition,project,soloTrainingFold,tick} from '../lib/poker-room.js';
import {eligible,aiTick} from '../lib/deepseek-poker.js';

function cards(text){
 return text?text.split(' ').map(([r,s])=>'23456789TJQKA'.indexOf(r)+13*'shdc'.indexOf(s)):[];
}
function setCards(state,boardText,holdings){
 state.board=cards(boardText);
 state.street=({0:'preflop',3:'flop',4:'turn',5:'river'})[state.board.length];
 state.players.forEach((p,i)=>p.hole=cards(holdings[i]));
 const used=[...state.board,...state.players.flatMap(p=>p.hole)];
 assert.equal(new Set(used).size,used.length);
 const rest=Array.from({length:52},(_,i)=>i).filter(c=>!used.includes(c));
 state.burned=rest.splice(0,Math.max(0,state.board.length-2));
 state.deck=rest;
}
const fold=(room,user='o')=>transition(room,user,'o',{type:'action',handNo:room.state.handNo,street:room.state.street,action:{type:'fold'}});

// The strongest bot wins even when hero held the best cards and the bot had the smallest pair.
const r=createRoom('o','hero',{humanSeats:1,aiStyles:['balanced','tag'],aiProvider:'deepseek'});
transition(r,'o','o',{type:'deal'});
setCards(r.state,'',['As Ad','Kh Qh','2c 2d']);
assert.equal(r.state.turn,0);
const before=structuredClone(r.state);
assert.deepEqual(project(r,'o','CODE',1,'o').state.players[2].hole,[]);
fold(r);
assert.equal(r.state.status,'complete');
assert.equal(r.state.result.reason,'training_fold_best');
assert.equal(r.state.result.winner,2);
assert.deepEqual(r.state.result.payouts,[0,0,10]);
assert.deepEqual(r.state.players.map(p=>p.stack),[10000,9995,10005]);
assert.deepEqual(r.state.board,before.board);
assert.deepEqual(r.state.deck,before.deck);
assert.deepEqual(r.state.burned,before.burned);
assert.equal(r.aiDecisions.length,0);
assert.equal(r.history.length,1);
assert.deepEqual(project(r,'o','CODE',1,'o').history[0].result.winners,[2]);
assert.deepEqual(project(r,'o','CODE',1,'o').state.players[2].hole,cards('2c 2d'));
assert.equal(r.state.players[2].committed,5);
assert.equal(r.state.publicActions.at(-1).type,'fold');
const complete=structuredClone(r);
assert.throws(()=>fold(r));
assert.deepEqual(tick(r),complete);
const persisted=JSON.parse(JSON.stringify(r));
assert.deepEqual(project(persisted,'o','CODE',2,'o').state.result,project(r,'o','CODE',2,'o').state.result);

function spot(board,hands){
 const s=startHand(newGame({count:hands.length}));
 setCards(s,board,hands);
 s.turn=0;s.currentBet=501;s.button=2;
 const contributions=[100,501,301,101];
 s.players.forEach((p,i)=>{
  p.bet=p.committed=contributions[i];p.stack=i===2?0:1000-p.bet;p.folded=i===3;
  s.startStacks[i]=p.stack+p.bet;
 });
 s.pot=s.players.reduce((sum,p)=>sum+p.committed,0);
 const settled=settleTrainingFold(s,0);
 assert.deepEqual(settled.board,s.board);assert.deepEqual(settled.deck,s.deck);assert.deepEqual(settled.burned,s.burned);
 assert.equal(settled.players[0].stack,s.players[0].stack);
 assert.equal(settled.players.reduce((sum,p)=>sum+p.stack,0),s.pot+s.players.reduce((sum,p)=>sum+p.stack,0));
 assert.equal(settled.pot,0);
 assert.deepEqual(settled.result.pots[0].eligible,[1,2]);
 assert.deepEqual(settled.result.pots[0].winners,settled.result.winners);
 return settled.result;
}
// Preflop: kicker breaks a same-high-card tie; suits never break exact ties.
assert.deepEqual(spot('',['2h 3d','Ac 9c','As Th','Kh Ks']).payouts,[0,0,803,0]);
assert.deepEqual(spot('',['2h 3d','Ac Tc','As Th','Kh Ks']).payouts,[0,402,401,0]);
// Flop: pair beats a four-flush; return the excess 200 to the covering stack before settlement.
// The folded bot already has three kings. Its chips count, but its cards are ineligible.
assert.deepEqual(spot('Kd 8d 4c',['Ac 2s','Ad Qd','8c 7h','Kc Kh']).payouts,[0,0,803,0]);
// Turn: best five of six; a pair of aces loses to the made straight.
assert.equal(spot('4d 5h 6c As',['7d 8d','Ac Qh','3h 2s','Kc Kh']).winner,2);
// River: shared royal flush means an exact tie, even with different hole cards.
const tie=spot('Ts Js Qs Ks As',['Ac 2s','Kd Qh','8c 7h','2c 2d']);
assert.equal(tie.winner,null);assert.deepEqual(tie.winners,[1,2]);assert.deepEqual(tie.payouts,[0,402,401,0]);
assert.deepEqual(spot('8s 8h Qd 7c 2s',['Tc 2c','As 5h','Ah Kh','Qc Qh']).payouts,[0,0,803,0]);

// Human faces a re-raise. AA has only 20 in the pot and cannot win either side pot.
for(const mode of ['practice','tournament']){
 const table=createRoom('o','hero',{humanSeats:1,initialStack:2000,aiStyles:['balanced','tag','lag'],aiProvider:'deepseek',mode});
 table.state.players[1].stack=20;table.state.players[2].stack+=1980;
 transition(table,'o','o',{type:'deal'});
 setCards(table.state,'',['5d 4s','Ad Ac','Jd Jc','8h 8c']);
 for(const [type,amount] of [['raise',100],['call'],['call'],['raise',200],['call']]){
  table.state=act(table.state,table.state.turn,{type,amount},table.seats);
 }
 assert.equal(table.state.turn,0);assert.equal(table.state.pot,520);
 fold(table);
 const s=table.state;
 assert.equal(s.status,'complete');
 assert.equal(s.result.pots[0].amount,80);
 assert.ok(s.result.payouts[1]<=80);
 assert.ok(s.result.pots.slice(1).every(p=>!p.eligible.includes(1)));
 assert.equal(s.players.reduce((sum,x)=>sum+x.stack,0),8000);
 if(mode==='practice'){
  assert.deepEqual(s.result.payouts,[0,80,440,0]);assert.equal(s.board.length,0);
 }else{
  assert.equal(s.board.length,5);assert.equal(s.result.reason,'showdown');
  assert.equal(table.tournament.lastSettledHand,1);
  assert.ok(table.aiDecisions.length>0&&table.aiDecisions.every(x=>x.source==='rules'));
  assert.equal(table.config.aiProvider,'deepseek');
 }
}

// A different human or a chat seat keeps normal play running after owner folds.
for(const extra of [{humanSeats:2,aiStyles:['tag']},{humanSeats:1,aiStyles:['tag'],dotSeat:true}]){
 const mixed=createRoom('o','hero',{...extra,aiProvider:'deepseek'});
 if(extra.humanSeats===2)assignGuest(mixed,'o','o',{user:'friend',name:'friend'});
 assert.equal(soloTrainingFold(mixed),false);transition(mixed,'o','o',{type:'deal'});fold(mixed);
 assert.equal(mixed.state.status,'playing');assert.equal(mixed.state.result,null);
}
const hu=createRoom('o','hero',{humanSeats:1,aiStyles:['gto'],aiProvider:'deepseek'});
transition(hu,'o','o',{type:'deal'});fold(hu);
assert.deepEqual(hu.state.players.map(p=>p.stack),[9995,10005]);assert.equal(hu.history[0].result.winner,1);
const illegal=startHand(newGame({count:3}));
illegal.players[0].stack=0;assert.throws(()=>settleTrainingFold(illegal,0));
illegal.players[0].stack=1000;illegal.currentBet=0;assert.throws(()=>settleTrainingFold(illegal,0));
assert.equal(eligible(r),false);
let calls=0,commits=0;
await assert.rejects(()=>aiTick({row:{owner:'o',code:'X',version:2,payload:JSON.stringify(r)},user:'o',requestId:'late',key:'fixture',store:{cas:async()=>{commits++;return true}},ask:async()=>{calls++;return {}}}));
assert.equal(calls,0);assert.equal(commits,0);
console.log('Training fold: strongest current bot across all four streets, ties, odd chips, all-in, folded exclusion, conservation, replay, no runout or late model action, and normal mixed tables passed.');
