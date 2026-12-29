import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {STYLE_IDS,AGENT_CODES} from '../lib/poker-styles.js';
import {createRoom,transition,project} from '../lib/poker-room.js';
import {loadRoster,creditIdentity,credit,contributions,claimTraining,finishTraining,trainDue} from '../lib/agent-roster.js';
import {initialAgent,initialPolicy} from '../lib/agent-policy.js';
import {trainStyle} from '../lib/agent-training.js';
import {newBook,privateBook,editBook,bookView} from '../lib/agent-book.js';
import {attachCareer,attachRoster,stylePolicy,openStudy} from '../lib/agent-memory.js';
import {decisionPacket,observeSeat} from '../lib/table-agent.js';

const sql=new DatabaseSync(':memory:');
for(const name of ['0000_cuddly_angel','0008_shared_agent_roster','0009_agent_strategy_tracks'])sql.exec(readFileSync(new URL('../drizzle/'+name+'.sql',import.meta.url),'utf8'));
const db={batch(statements){
 sql.exec('BEGIN');
 try{for(const item of statements)item.run();sql.exec('COMMIT');}
 catch(e){sql.exec('ROLLBACK');throw e;}
},prepare(query){
 const statement=sql.prepare(query);
 const bind=(...args)=>({first:()=>statement.get(...args),all:()=>({results:statement.all(...args)}),run:()=>statement.run(...args)});
 return {...bind(),bind};
}};
// Seed a V29 history with traffic from mixed rooms. Preserve its real prior
// evaluator and total without claiming the hands were all played heads-up.
const v29=initialAgent('balanced');
v29.active=2;v29.promoted=1;v29.trained=6144;v29.attempts=1;
v29.versions.push({number:2,settings:{...initialPolicy('balanced'),size:73}});
sql.prepare('INSERT INTO poker_agent_roster(style,policy,hands) VALUES(?,?,?)').run('balanced',JSON.stringify(v29),28);
const special=await loadRoster(db,'mushroom',true);
assert.equal(Object.keys(special).length,8);
assert.equal(special.balanced.agent.active,1);
assert.deepEqual(special.balanced.overview,{headsUp:2,multi:1,squid:1,mushroom:1,tournament:1});
let roster=await loadRoster(db);
assert.equal(sql.prepare('SELECT count(*) n FROM poker_agent_tracks').get().n,40);
assert.equal(sql.prepare('SELECT count(*) n FROM poker_agent_roster').get().n,8);
assert.equal(roster.balanced.siteHands,28);assert.equal(roster.balanced.hands,0);
assert.deepEqual(roster.balanced.agent,v29);
await assert.rejects(loadRoster(db,'__proto__'));
await assert.rejects(claimTraining(db,'expert','not-a-mode',true));
let multi=await loadRoster(db,'multi');
const squid=await loadRoster(db,'squid');
assert.equal(Object.keys(roster).length,8);
assert.equal(new Set(Object.values(AGENT_CODES)).size,8);
const legacy=privateBook({epoch:8,enabled:true,job:{id:'never-publish'},agents:{lag:{
 hands:2,scenes:{none:{hands:2,rows:[{pre:2,at:Date.now(),multi:false,faced:[]}]}},
 pinned:true,active:8,versions:[{number:8,settings:{...initialPolicy('lag'),size:91}}],trained:6144,promoted:7
}}});
const batch=(book,add={})=>{
 const r=createRoom('A','Private',{humanSeats:1,aiStyles:['lag'],aiProvider:'deepseek',...add});
 attachCareer(r,book);attachRoster(r,add.sideGame?squid:add.dotSeat||add.aiStyles?.length>1?multi:roster);openStudy(r);
 return r;
};
const legacyRoom=batch(legacy);
assert.equal(legacyRoom.study.policies.lag.number,8);
assert.ok(legacyRoom.study.policies.lag.legacy);
assert.equal(batch(legacy,{humanSeats:2}).study.policies.lag.number,1);
assert.equal(batch(legacy,{dotSeat:true}).study.policies.lag.number,1);
assert.equal(batch(legacy,{sideGame:'squid'}).study.policies.lag.number,1);
assert.equal(legacy.job,undefined);
assert.equal(legacy.agents.lag.hands,2);
const clean=newBook();
const old=batch(clean);
transition(old,'A','A',{type:'deal'});
const mixed=batch(clean,{humanSeats:2,aiStyles:['lag','lag','expert']});
mixed.seats[1].user='B';mixed.state.players[1].stack=2000;
transition(mixed,'A','A',{type:'deal'});
const x=mixed.state;
x.status='complete';
mixed.history=[{handNo:x.handNo,result:{reason:'showdown'},historyComplete:true,
 players:[{hole:[1,2],name:'NEVER PASS'}],log:['secret words'],publicActions:[
 {street:'preflop',seat:0,type:'call'},{street:'preflop',seat:1,type:'raise'},
 {street:'preflop',seat:2,type:'raise'},{street:'preflop',seat:2,type:'raise'},
 {street:'turn',seat:3,type:'raise'},{street:'river',seat:4,type:'call'}]}];
const items=contributions(mixed);
assert.deepEqual(items,[{style:'lag',mode:'multi',stages:[1,0,1,0]},{style:'expert',mode:'multi',stages:[0,0,0,1]}]);
assert.deepEqual(contributions({...mixed,closedAt:100}),[]);
sql.prepare('INSERT INTO poker_rooms(code,owner,payload,version,updated_at) VALUES(?,?,?,?,?)')
 .run('ROOM','A',JSON.stringify({study:{receipt:'won'}}),2,1);
assert.ok(!credit(db,items[0],['ROOM',2,'lost']).first());
for(const item of items){
 creditIdentity(db,item,['ROOM',2,'won']).run();
 assert.equal(credit(db,item,['ROOM',2,'won']).first().hands,1);
}
const first=await claimTraining(db,'lag','multi');
assert.ok(first);assert.equal(await claimTraining(db,'lag','multi'),null);
assert.equal(await claimTraining(db,'lag','multi',true),null);
assert.ok(await finishTraining(db,first));
assert.equal(await finishTraining(db,first),false);
multi=await loadRoster(db,'multi');
assert.equal(multi.lag.agent.attempts,1);assert.equal(multi.lag.agent.log[0].field,'crowd');
assert.equal(multi.lag.hands,1);assert.equal((await loadRoster(db)).lag.agent.attempts,0);
assert.equal(await claimTraining(db,'lag','multi'),null);
await trainDue(db,[{style:'expert',mode:'multi'}]);
multi=await loadRoster(db,'multi');assert.equal(multi.expert.agent.log[0].mode,'multi');
await assert.rejects(claimTraining(db,'__proto__',true));
const expired=await claimTraining(db,'tag','headsUp',true,Date.now()-61000);
const recovered=await claimTraining(db,'tag','headsUp');
assert.ok(recovered);assert.notEqual(recovered.lease,expired.lease);
assert.equal(await finishTraining(db,expired),false);
assert.ok(await finishTraining(db,recovered));
// Use a deterministic, actually validated policy to exercise the rollout boundary.
const trained=initialAgent('lag');
for(let i=0;i<14&&trained.active===1;i++)await trainStyle('lag',trained,24681357+5*500+i,Date.now());
assert.equal(trained.active,2);
sql.prepare('UPDATE poker_agent_tracks SET policy=? WHERE style=? AND mode=?').run(JSON.stringify(trained),'lag','headsUp');
roster=await loadRoster(db);
assert.equal(stylePolicy(old,'lag').number,1);
const current=batch(clean),other=batch(newBook());
assert.deepEqual(stylePolicy(current,'lag'),stylePolicy(other,'lag'));
assert.equal(stylePolicy(current,'lag').number,2);
editBook(clean,{type:'pin',style:'lag',number:1},roster);
assert.equal(stylePolicy(batch(clean),'lag').number,1);
assert.equal(stylePolicy(batch(clean,{humanSeats:2}),'lag').number,2);
assert.equal(stylePolicy(batch(newBook()),'lag').number,2);
const friends=batch(legacy,{humanSeats:2});
attachRoster(friends,multi);
friends.seats[1].user='D';friends.state.players[1].stack=2000;
transition(friends,'A','A',{type:'deal'});
transition(friends,'A','A',{type:'action',action:{type:'call'},handNo:1,street:'preflop'});
transition(friends,'D','A',{type:'action',action:{type:'call'},handNo:1,street:'preflop'});
const packet=decisionPacket(observeSeat(friends,false));
assert.equal(packet.agent.version,multi.lag.agent.active);
assert.equal(packet.agent.mode,'multi');assert.ok(packet.agent.plan);
assert.ok(Number.isInteger(packet.agent.parameters.crowd));
assert.doesNotMatch(JSON.stringify(packet),/never-publish|Private|legacy|scenes|career|receipt/);
const viewer=project(friends,'D','hidden',1,'A');
assert.equal(viewer.seats[2].agentId,'LAG');
assert.equal(viewer.seats[2].agentVersion,multi.lag.agent.active);
assert.equal(viewer.agent,undefined);
const pub=bookView({book:newBook(),revision:0},roster);
assert.ok(pub.agents.every(a=>!a.memory.length&&!a.pinned&&!a.legacy));
assert.equal(pub.agents.find(a=>a.style==='lag').active,2);
assert.equal(bookView({book:legacy,revision:0},roster).agents.find(a=>a.style==='lag').pin.legacy,true);
assert.doesNotMatch(JSON.stringify(sql.prepare('SELECT * FROM poker_agent_roster').all()),/roomCode|NEVER PASS|never-publish|secret words|scenes|mock-|faced|user_id/);
// One player, two simultaneous training claims, two separate locks and histories.
const huBefore=JSON.stringify((await loadRoster(db,'headsUp')).balanced.agent);
const sameA=await claimTraining(db,'balanced','squid',true);
const sameB=await claimTraining(db,'balanced','tournament',true);
assert.ok(sameA&&sameB&&sameA.lease!==sameB.lease);
assert.equal(await claimTraining(db,'balanced','squid',true),null);
assert.ok(await finishTraining(db,sameB));
assert.ok(await finishTraining(db,sameA));
for(const mode of ['squid','tournament']){
 const scoped=(await loadRoster(db,mode)).balanced;
 assert.equal(scoped.agent.log.length,1);assert.equal(scoped.agent.log[0].mode,mode);
 assert.equal(scoped.agent.trained,6144+(scoped.agent.log[0].replay?.n||0));assert.equal(scoped.hands,0);
}
assert.equal(JSON.stringify((await loadRoster(db,'headsUp')).balanced.agent),huBefore);
assert.equal((await loadRoster(db,'mushroom')).balanced.agent.trained,0);
assert.equal((await loadRoster(db,'multi')).balanced.agent.trained,0);
assert.doesNotMatch(JSON.stringify(sql.prepare('SELECT * FROM poker_agent_tracks').all()),/roomCode|NEVER PASS|never-publish|secret words|scenes|mock-|faced|user_id/);
sql.close();
console.log('Eight shared IDs, V28 pin migration, global and personal separation, street-driven selection, stale leases, twin seats, table snapshots and different accounts passed.');
