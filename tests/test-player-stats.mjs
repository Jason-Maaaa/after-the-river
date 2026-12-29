import assert from 'node:assert/strict';
import {assignGuest,createRoom,transition,project,syncNames,tick} from '../lib/poker-room.js';
import {cleanName,cleanText,bookmarkSnapshot} from '../lib/player-tools.js';
import {legacyStats,roomStats} from '../lib/player-stats.js';
import {resultsFor,ledgerRows} from '../public/poker/summary.js';
import {newGame,startHand,legalActions} from '../lib/multi-engine.js';

for(const bad of [null,{},'','  ','ＡＩ ２','系统','等待朋友','聊天 dot','a\u202eb','x\ny','\u2800','\u200b','x'.repeat(17)])assert.equal(cleanName(bad),null);
assert.equal(cleanName('  同名玩家  '),'同名玩家');
assert.equal(cleanText('汉'.repeat(201),200),null);
assert.equal(cleanText('汉'.repeat(200),200).length,200);
for(const blind of ['1/2','2/5','5/10','10/20','25/50']){
 const [small,big]=blind.split('/').map(Number);
 const s=startHand(newGame({blind}));
 assert.equal(s.pot,small+big);
 assert.equal(legalActions(s).minRaiseTo,2*big);
 assert.throws(()=>newGame({blind,initialStack:big-1}));
}
assert.throws(()=>newGame({blind:'10/1'}));
const t=createRoom('a','相同',{humanSeats:2,aiStyles:[],mode:'tournament',blind:'25/50'});
assert.equal(t.state.bigBlind,10);
const room=createRoom('a','相同',{humanSeats:2,aiStyles:[],blind:'2/5',initialStack:5000,extra:'untrusted'});
assert.equal(room.config.extra,undefined);
const move=(type,extra={},who='a')=>transition(room,who,'a',{type,...extra});
const view=who=>project(room,who,'ROOM',1,'a');
assignGuest(room,'a','a',{user:'b',name:'相同'});
for(let n=1;n<=110;n++){
 if(n===2)syncNames(room,[{user_id:'a',nickname:'新名字'}]);
 move('deal');
 assert.equal(ledgerRows(view('a')).reduce((n,p)=>n+p.net,0),0);
 const turn=room.state.turn;
 move('action',{action:{type:'fold'},street:'preflop',handNo:n},room.seats[turn].user);
 if(n===1){
  const old=JSON.parse(bookmarkSnapshot(room,'b','a',1));
  assert.equal(old.viewer,1);assert.equal(old.hand.players[0].name,'相同');assert.deepEqual(old.hand.players[0].hole,[]);
  assert.equal(bookmarkSnapshot(room,'intruder','a',1),null);
  move('rebuy',{seat:0,handNo:1});
  delete room.playerStats; // Roll forward a pre-account room.
 }
 if(n===2){
  assert.equal(room.history[0].players[0].name,'相同');
  assert.equal(room.history[1].players[0].name,'新名字');
  assert.equal(room.history[1].players[1].name,'相同');
 }
}
const totals=structuredClone(room.playerStats);
tick(room);
assert.deepEqual(room.playerStats,totals);
assert.equal(room.history.length,100);
assert.equal(totals[0].hands,110);
assert.equal(totals[0].recent.length,20);
assert.equal(totals[0].wins,55);
assert.equal(totals[0].net,0);
assert.equal(totals[0].partial,false);
assert.ok(ledgerRows(view('a')).every(p=>p.net===0));
assert.equal(ledgerRows(view('a'))[0].buyIn,10000);
assert.equal(view('b').playerStats,undefined);
move('deal');move('close');
assert.deepEqual(room.playerStats,totals);
assert.equal(legacyStats(room.history,110,0).partial,true);
const action=(seat,type,paid,total)=>({seat,type,paid,total,street:'preflop'});
const hand=(handNo,publicActions,net)=>({handNo,publicActions,players:[{hole:[0,1]}],blinds:{big:10},historyComplete:true,time:handNo,result:{net:[net]}});
const history=[
 hand(1,[action(1,'raise',90,100),action(0,'allin',50,50)],-50),
 hand(2,[action(0,'call',10,10),action(1,'raise',80,90),action(0,'allin',110,120)],120),
 hand(3,[action(0,'check',0,10)],0),
 {...hand(4,[],0),players:[{hole:[]}]},
 {...hand(5,[],30),historyComplete:false}
];
const s=legacyStats(history,5,0);
assert.deepEqual([s.hands,s.sample,s.vpip,s.pfr,s.net,s.best,s.worst,s.partial],[4,3,2,1,100,120,-50,false]);
const row={code:'TABLE',status:'cancelled',seat:0,handNo:6,history:JSON.stringify(history),tournament:'closed',champion:0};
const stats=roomStats(row);
assert.ok(!stats.finished&&!stats.champion&&!stats.partial);
const tournament=resultsFor([stats,roomStats({...row,tournament:'complete'})],'tournament');
assert.deepEqual([tournament.hands,tournament.champion,tournament.finished,tournament.ties],[8,1,1,2]);
assert.deepEqual(tournament.recent.map(x=>x.time),[1,1,2,2,3,3,5,5]);
assert.equal(resultsFor([stats],'practice').hands,0);
console.log('Profiles, custom blinds, two users, cumulative stats across eviction, VPIP/PFR, ledger and incomplete history passed.');
