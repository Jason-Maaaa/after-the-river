import assert from 'node:assert/strict';
import {createRoom,assignGuest,transition,advanceClock,project,tick} from '../lib/poker-room.js';
import {act as engineAct,legalActions} from '../lib/multi-engine.js';
const now=Date.now;
let clock=10000;
Date.now=()=>clock;
const make=(n=2,config={})=>{
 const r=createRoom('A','A',{humanSeats:n,aiStyles:[],...config});
 for(const user of ['B','C','D'].slice(0,n-1))assignGuest(r,'A','A',{user,name:user});
 return r;
};
const cmd=(r,type,data={},who='A')=>transition(r,who,'A',{type,handNo:r.state.handNo,street:r.state.street,...data});
const act=(r,type)=>cmd(r,'action',{action:{type}},r.seats[r.state.turn].user);
const vote=(r,who,count)=>cmd(r,'run_vote',{count},who);
const view=(r,who='A')=>project(r,who,'ROOM',1,'A',false,[],true);
function allIn(r){
 while(r.state.turn!==null)act(r,legalActions(r.state).allin?'allin':'call');
}
function check(r,boards){
 const s=r.state;
 assert.equal(s.status,'complete');
 assert.equal(s.result.runout.count,boards);
 const second=s.result.runout.secondBoard;
 const n=s.result.runout.shared;
 const deck=[...s.players.flatMap(p=>p.hole),...s.board,...(second?.slice(n)??[]),...s.deck,...s.burned];
 assert.equal(deck.length,52);assert.equal(new Set(deck).size,52);
 if(second)assert.deepEqual(second.slice(0,n),s.board.slice(0,n));
 assert.equal(s.result.net.reduce((a,b)=>a+b),0);
 assert.equal(s.result.payouts.reduce((a,b)=>a+b),s.result.pot);
 assert.equal(r.history.length,1);
 assert.deepEqual(view(r).history[0].result.runout,s.result.runout);
 assert.equal(view(r,'viewer').history.length,0);
 assert.equal(r.playerStats[0].hands,1);
 tick(r);assert.equal(r.playerStats[0].hands,1);
}
try{
 const tie=make();cmd(tie,'deal');act(tie,'allin');
 assert.equal(tie.state.vote,undefined);
 act(tie,'call');
 assert.equal(tie.state.board.length,0);
 assert.equal(tie.clock,undefined);
 assert.equal(view(tie).deadline,clock+30000);
 assert.equal(view(tie,'viewer').vote.eligible,false);
 assert.throws(()=>vote(tie,'viewer',2));
 assert.throws(()=>vote(tie,'A',3));
 assert.throws(()=>cmd(tie,'run_vote',{handNo:0,count:1}));
 assert.throws(()=>cmd(tie,'time_card'));
 assert.throws(()=>cmd(tie,'action',{action:{type:'fold'}}));
 assert.throws(()=>cmd(tie,'deal'));
 vote(tie,'A',2);
 assert.throws(()=>vote(tie,'A',1));
 assert.equal(view(tie,'A').vote.choice,2);
 assert.equal(view(tie,'B').vote.choice,null);
 assert.equal(view(tie,'B').vote.received,1);
 assert.equal(view(tie,'B').vote.choices,undefined);
 assert.equal(view(tie,'A').state.players[1].hole.length,0);
 vote(tie,'B',1);
 check(tie,1);assert.throws(()=>vote(tie,'A',2));
 const many=make(3);cmd(many,'deal');allIn(many);
 vote(many,'A',1);vote(many,'C',2);vote(many,'B',2);
 check(many,2);
 const late=make(2);cmd(late,'deal');allIn(late);vote(late,'A',2);
 assert.equal(advanceClock(late,[],clock+29999),false);
 clock+=30000;
 assert.throws(()=>vote(late,'B',2));
 assert.equal(advanceClock(late),true);check(late,1);
 assert.equal(late.state.result.runout.defaulted,1);
 assert.equal(advanceClock(late),false);
 const folded=make(3);cmd(folded,'deal');act(folded,'fold');allIn(folded);
 assert.equal(view(folded).vote.eligible,false);assert.throws(()=>vote(folded,'A',2));
 assert.deepEqual(folded.state.vote.seats,[1,2]);
 cmd(folded,'close');assert.equal(folded.state.vote,undefined);assert.equal(folded.history.length,0);
 assert.ok(folded.state.players.every(p=>p.stack===10000));
 for(const shared of [3,4,5]){
  const r=make();cmd(r,'deal');
  while(r.state.board.length<shared)act(r,legalActions(r.state).check?'check':'call');
  allIn(r);
  if(shared===5){assert.equal(r.state.status,'complete');assert.equal(r.state.vote,undefined);continue;}
  assert.equal(r.state.board.length,shared);
  vote(r,'A',2);vote(r,'B',2);check(r,2);
 }
 const r=make(3);
 r.state.players.forEach((p,i)=>p.stack=[11,20,40][i]);
 cmd(r,'deal');act(r,'allin');assert.equal(r.state.vote,undefined);
 act(r,'allin');assert.equal(r.state.vote,undefined);
 act(r,'call');assert.deepEqual(r.state.vote.seats,[0,1,2]);
 for(const id of ['A','B','C'])vote(r,id,2);
 check(r,2);
 assert.deepEqual(r.state.result.pots.map(p=>p.runs.map(x=>x.amount)),[[17,16],[9,9]]);
 assert.ok(r.state.result.pots[1].runs.every(x=>x.payouts[0]===0));
 const single=make(1,{aiStyles:['balanced'],initialStack:10,aiProvider:'deepseek'});cmd(single,'deal');act(single,'call');
 assert.deepEqual(single.state.vote.seats,[0]);
 vote(single,'A',2);check(single,2);
 const ai=make(1,{aiStyles:['balanced'],dotSeat:true,mode:'tournament',initialStack:10,aiProvider:'deepseek'});
 cmd(ai,'deal');act(ai,'fold');
 ai.state=engineAct(ai.state,ai.state.turn,{type:'call'},ai.seats);
 tick(ai);
 assert.equal(ai.state.vote,undefined);
 assert.equal(ai.state.result.runout,undefined);
 assert.equal(ai.state.board.length,5);
 // Uncontested poker folds and complete boards never open a vote.
 const uncontested=make();cmd(uncontested,'deal');act(uncontested,'allin');act(uncontested,'fold');
 assert.equal(uncontested.state.result.reason,'fold');assert.equal(uncontested.state.vote,undefined);
 for(const sideGame of ['squid','mushroom'])for(const sweep of [false,true]){
  const r=make(2,{sideGame,unitBB:1});cmd(r,'deal');allIn(r);
  const s=r.state;
  // Aces against kings. Board two either gives the kings a set or keeps the aces ahead.
  s.players[0].hole=[12,25];s.players[1].hole=[11,24];
  const run=[1,0,15,30,3,45,5,21,7,13,28,43,8,6,10,sweep?22:37];
  const used=new Set([...run,12,25,11,24]);
  s.deck=Array.from({length:52},(_,i)=>i).filter(i=>!used.has(i)).concat([...run].reverse());
  vote(r,'A',2);vote(r,'B',2);check(r,2);
  assert.deepEqual(s.result.pots[0].runs.map(p=>p.winners),[[0],[sweep?0:1]]);
  assert.equal(s.side.settled,sweep);
  assert.equal(s.result.side.award,sweep?0:null);
 }
 console.log('All-in voting, deadline, hidden ballots, odd chips, side pots, shared streets, eligibility and side-game sweeps passed.');
}finally{Date.now=now;}
