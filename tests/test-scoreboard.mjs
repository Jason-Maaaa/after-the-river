import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createRoom,transition,assignGuest,project,tick} from '../lib/poker-room.js';
import {scorecard,recordScores,SAVE_SCORES,SCORES_SQL,indexHistory} from '../lib/scoreboard.js';
import {ranked} from '../public/poker/scores.js';
import {ledgerRows} from '../public/poker/summary.js';

const table=(n,config={})=>{
 const r=createRoom('a','One',{humanSeats:n,aiStyles:[],...config});
 for(const user of ['b','c','d'].slice(0,n-1))assignGuest(r,'a','a',{name:user,user});
 return r;
};
const move=(r,type,data={},u='a')=>transition(r,u,'a',{type,handNo:r.state.handNo,street:r.state.street,...data});
const fold=r=>move(r,'action',{action:{type:'fold'}},r.seats[r.state.turn].user);
const view=r=>project(r,'a','ROOM',2,'a');
const sum=xs=>xs.reduce((s,x)=>s+x,0);
function verify(r){
 const v=view(r),rows=ledgerRows(v);
 for(const x of rows){
  assert.equal(sum(Object.values(x.scores).map(m=>m.points)),x.net);
  if(r.playerStats?.[x.seat])assert.equal(x.net,r.playerStats[x.seat].net);
 }
 for(const k of ['headsUp','multi','squid','mushroom','tournament'])
  assert.equal(sum(rows.map(s=>s.scores[k]?.points??0)),0);
 assert.doesNotMatch(JSON.stringify(v.tablePoints),/"(key|user|hole|name)":/);
}
const r=table(3);
move(r,'manage_seat',{seat:2,enabled:false});
move(r,'deal');assert.equal(view(r).pointMode,'headsUp');
move(r,'time_card');fold(r);
assert.deepEqual(view(r).tablePoints[0],{headsUp:{points:-5,hands:1}});
move(r,'rebuy',{seat:0});assert.equal(r.state.players[0].stack,19985);
move(r,'manage_seat',{seat:2,enabled:true});move(r,'deal');
assert.equal(view(r).pointMode,'multi');
while(r.state.status==='playing')fold(r);
verify(r);
const saved=structuredClone(r.scorecard);
tick(r);recordScores(r,r.history.at(-1));
assert.deepEqual(r.scorecard,saved);
assert.equal(r.scorecard.entries[2].scores.multi.hands,1);
assert.equal(r.scorecard.entries[2].scores.headsUp,undefined);
const historical=structuredClone(r);delete historical.scorecard;
for(const h of historical.history)delete h.dealtCount;
assert.deepEqual(scorecard(historical),saved);
historical.history.shift();
const mixed=scorecard(historical);
assert.equal(mixed.entries[0].scores.unknown.points,-5);
assert.equal(mixed.entries[0].scores.multi.hands,1);
assert.equal(mixed.entries[0].scores.headsUp,undefined);
move(r,'deal');move(r,'close');
assert.deepEqual(view(r).tablePoints,saved.entries.map(x=>x.scores));
verify(r);

for(const kind of ['headsUp','squid','mushroom','tournament']){
 const old=table(2,{initialStack:2000,mode:kind==='tournament'?'tournament':'practice',
  sideGame:['squid','mushroom'].includes(kind)?kind:'none'});
 for(let i=0;i<115;i++){
  move(old,'deal');
  // A raise then a fold picks mushrooms, ordinary walks can also settle squid.
  if(kind==='mushroom')move(old,'action',{action:{type:'raise',amount:30}},old.seats[old.state.turn].user);
  fold(old);
  verify(old);
 }
 assert.equal(old.scorecard.entries[0].scores[kind].hands,115);
 const expected=structuredClone(old.scorecard);
 delete old.scorecard;
 assert.ok(old.history.length<115);
 assert.deepEqual(scorecard(old),expected);
}

const sql=new DatabaseSync(':memory:');
for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())
 sql.exec(readFileSync('drizzle/'+file,'utf8'));
const db={prepare(query){
 const st=sql.prepare(query);
 const bind=(...args)=>({all:()=>({results:st.all(...args)}),run:()=>st.run(...args)});
 return {...bind(),bind};
},batch:batch=>batch.forEach(x=>x.run())};
for(const id of ['a','b','c'])sql.prepare("INSERT INTO poker_profiles(user_id,nickname,created_at,updated_at) VALUES(?,'Same',0,0)").run(id);
const insert=sql.prepare("INSERT INTO poker_rooms (code,owner,payload,version,updated_at) VALUES(?,'a',?,2,0)");
const scores=id=>sql.prepare(SCORES_SQL).all({'?1':id});
insert.run('mixed',JSON.stringify(historical));
const bots=table(1,{aiStyles:['tag','tag'],aiProvider:'deepseek'});
move(bots,'deal');fold(bots);
insert.run('bots',JSON.stringify(bots));
assert.equal(sql.prepare(SAVE_SCORES).run('bots',1).changes,0);
assert.equal(sql.prepare(SAVE_SCORES).run('bots',2).changes,1);
assert.equal(sql.prepare(SAVE_SCORES).run('bots',2).changes,0);
for(let n=0;n<26;n++)insert.run('old'+n,JSON.stringify(table(2)));
assert.equal(await indexHistory(db),false);
assert.equal(await indexHistory(db),true);
const rows=scores('a');
assert.deepEqual(rows,scores('a'));
assert.equal(rows.find(x=>x.name==='TAG').hands,2);
assert.equal(rows.find(x=>x.mode==='unknown').points,-5);
assert.equal(scores('c').some(x=>x.mode==='unknown'),false);
assert.equal(rows.filter(x=>x.mode==='multi'&&x.name==='Same').length,3);
sql.exec("UPDATE poker_profiles SET nickname='Renamed' WHERE user_id='a'");
assert.ok(scores('a').filter(x=>x.mine).every(x=>x.name==='Renamed'));
await indexHistory(db);
assert.equal(rows.length,scores('a').length);
sql.close();
const tie=[['human',20,1],['bot',20,5],['human',-2,40],['dot',-8,4]].map(([kind,points,hands])=>({kind,points,hands,mode:'multi'}));
assert.deepEqual(ranked(tie,'multi').map(r=>r.rank),[1,1,3,4]);
assert.deepEqual(ranked(tie,'multi','human').map(r=>r.rank),[1,2]);
assert.deepEqual(ranked(tie,'multi','ai').map(r=>r.points),[20,-8]);
assert.deepEqual(ranked(tie,'headsUp'),[]);
console.log('Five score tracks, 460 hands, live/old totals, fees, rebuys, twins, ranking ties and atomic backfill passed.');
