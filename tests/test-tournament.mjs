import assert from 'node:assert/strict';
import {createRoom,transition,project,tick} from '../lib/poker-room.js';
import {newTournament,clockTournament,beginTournamentHand,advanceTournament,settleTournament,BLINDS,LEVEL_MS} from '../lib/tournament.js';
import {act,legalActions} from '../lib/multi-engine.js';
let now=1000000;const realNow=Date.now;Date.now=()=>now;
try{
 const room=createRoom('owner','me',{humanSeats:1,aiStyles:['balanced'],mode:'tournament',aiProvider:'deepseek'});assert.equal(room.tournament.status,'waiting');assert.deepEqual(room.state.players.map(p=>p.stack),[10000,10000]);
 transition(room,'owner','owner',{type:'deal'});assert.equal(room.tournament.nextLevelAt,now+LEVEL_MS);assert.equal(room.state.bigBlind,10);
 now+=LEVEL_MS;let v=project(room,'owner','X',0,'owner');assert.equal(v.tournament.level,2);assert.equal(v.state.bigBlind,10);assert.equal(v.tournament.scheduledBlinds.big,20);assert.equal(room.tournament.level,1); // read doesn't mutate
 const saved=JSON.parse(JSON.stringify(room));assert.equal(project(saved,'owner','X',0,'owner').tournament.level,2); // reconnect
 transition(room,'owner','owner',{type:'advance_blinds'});assert.equal(room.tournament.level,3);assert.equal(room.state.bigBlind,10);assert.equal(room.tournament.nextLevelAt,now+LEVEL_MS);
 assert.throws(()=>transition(room,'intruder','owner',{type:'advance_blinds'}));room.aiPending={id:'pending'};assert.throws(()=>transition(room,'owner','owner',{type:'advance_blinds'}));delete room.aiPending;
 // finish the hand without driving any network model, then new level applies
 let safety=0;while(room.state.status==='playing'&&safety++<50){const l=legalActions(room.state);room.state=act(room.state,room.state.turn,{type:l.check?'check':'call'});}tick(room);assert.equal(room.history[0].blinds.big,10);transition(room,'owner','owner',{type:'deal'});assert.equal(room.state.bigBlind,30);assert.equal(room.handLevel,3);
 now+=LEVEL_MS*99;
 assert.equal(project(room,'owner','X',0,'owner').tournament.paused,true);
 assert.equal(project(room,'owner','X',0,'owner').tournament.level,3);
 transition(room,'owner','owner',{type:'ai_mode',provider:'rules'});
 now+=LEVEL_MS*99;assert.equal(project(room,'owner','X',0,'owner').tournament.level,BLINDS.length);assert.equal(project(room,'owner','X',0,'owner').tournament.nextLevelAt,null);
 // same-hand elimination rank by starting chips, same chips tie
 const r=createRoom('o','me',{humanSeats:1,aiStyles:['balanced','balanced','balanced'],mode:'tournament'});r.tournament={...newTournament(1000),status:'running',startedAt:0,nextLevelAt:LEVEL_MS};r.state.status='complete';r.state.handNo=1;r.state.startStacks=[1000,2000,500,500];r.state.players.forEach((p,i)=>p.stack=i===0?4000:0);settleTournament(r);assert.equal(r.tournament.status,'complete');assert.equal(r.tournament.champion,0);assert.deepEqual(r.tournament.placements.map(p=>[p.seat,p.rank,p.tie]),[[1,2,false],[2,3,true],[3,3,true],[0,1,false]]);const count=r.tournament.placements.length;settleTournament(r);assert.equal(r.tournament.placements.length,count);assert.throws(()=>beginTournamentHand(r));
 const practice=createRoom('o','me',{humanSeats:1,aiStyles:['tight']});assert.equal(practice.tournament,null);assert.throws(()=>advanceTournament(practice));
 // Complete multi-player tournaments: deterministic aggressive policy, side pots, elimination and HU rules delegated to tested engine.
 for(let players=2;players<=6;players++){
  const r=createRoom('o','me',{humanSeats:1,aiStyles:Array(players-1).fill('balanced'),mode:'tournament',aiProvider:'deepseek'});let hands=0;
  while(r.tournament.status!=='complete'&&hands++<200){transition(r,'o','o',{type:'deal'});let n=0;while(r.state.status==='playing'&&n++<100){
   if(r.state.vote){transition(r,'o','o',{type:'run_vote',handNo:r.state.handNo,count:1});continue;}
   const l=legalActions(r.state);r.state=act(r.state,r.state.turn,{type:l.allin?'allin':l.check?'check':'call'});assert.equal(r.state.players.reduce((a,p)=>a+p.stack,0)+r.state.pot,players*10000);}tick(r);now+=LEVEL_MS;}
  assert.equal(r.tournament.status,'complete');assert.equal(r.tournament.placements.length,players);assert.equal(r.state.players.reduce((a,p)=>a+p.stack,0),players*10000);
 }
 console.log('Tournament: server clock, exact boundaries, reconnect, manual advance, frozen hand blinds, max level, authorization, ties, champion, 2–6 player conservation passed');
}finally{Date.now=realNow;}
