import assert from 'node:assert/strict';
import {assignGuest,createRoom,project,transition,ownerCompletedHistory,actAsDot} from '../lib/poker-room.js';
import {aiTick,eligible} from '../lib/deepseek-poker.js';
import {isRoomArchived,retainedRows} from '../lib/room-retention.js';

const create=(opts={})=>createRoom('o','房主',{humanSeats:1,aiStyles:['tag'],aiProvider:'deepseek',...opts});
const step=(room,type,data={},user='o')=>transition(room,user,'o',{type,...data});
const view=(r,user='o')=>project(r,user,'ROOM',1,'o');
const waiting=create({humanSeats:2});
assert.throws(()=>step(waiting,'close',{},'x'));
assignGuest(waiting,'o','o',{user:'g',name:'朋友'});
const before=structuredClone(waiting);
assert.throws(()=>step(waiting,'close',{},'g'),/只有房主/);
assert.deepEqual(before,waiting);
step(waiting,'close');
assert.ok(view(waiting,'g').closed&&view(waiting).archived);
assert.throws(()=>step(waiting,'join',{},'g'),/已结束/);
assert.equal(waiting.history.length,0);

const room=create();
step(room,'deal');
step(room,'action',{action:{type:'fold'},street:'preflop',handNo:1});
step(room,'rebuy',{seat:0,handNo:1});
const settled=structuredClone(room);
const history=ownerCompletedHistory(room,'o','o');
const balances=room.state.players.map(x=>x.stack);
step(settled,'close');
assert.deepEqual(settled.state,room.state);
assert.deepEqual(ownerCompletedHistory(settled,'o','o'),history);
assert.equal(view(settled).seats[0].rebuyCount,1);
assert.ok(view(settled).seats.every(x=>!x.canRebuy));
for(const type of ['deal','rebuy','action','ai_mode','join','advance_blinds','resume_rules','retry_ai']){
 assert.throws(()=>step(settled,type,{seat:0,handNo:1}),/已结束/);
}

step(room,'deal');
assert.ok(eligible(room));
let row={code:'ROOM',version:4,owner:'o',payload:JSON.stringify(room)};
const store={read:async()=>row,cas:async(code,v,r)=>{
 if(row.version!==v)return false;
 row={...row,payload:JSON.stringify(r),version:v+1};return true;
}};
let resolveAction,start;
const started=new Promise(resolve=>start=resolve);
const pending=aiTick({row,user:'o',requestId:'pending',key:'mock',store,ask:()=>new Promise(resolve=>{resolveAction=resolve;start();})});
await started;
const locked=JSON.parse(row.payload);
assert.ok(locked.aiPending);
step(locked,'close');
assert.ok(await store.cas('ROOM',row.version,locked));
resolveAction({reason:'deepseek',action:{type:'call'}});
const closed=JSON.parse((await pending).payload);
assert.equal(row.version,6);
assert.ok(!eligible(closed)&&!closed.aiPending);
assert.ok(await isRoomArchived(null,row));
assert.equal(retainedRows([row]).length,0);
assert.deepEqual(closed.state.players.map(p=>p.stack),balances);
const v=view(closed);
assert.ok(v.closed&&v.archived);
assert.equal(v.state.status,'cancelled');
assert.equal(v.state.turn,null);
assert.equal(v.state.pot,0);
assert.equal(v.state.result,null);
assert.deepEqual(v.state.board,[]);
assert.ok(v.state.players.every(p=>!p.hole.length&&!p.bet&&!p.committed));
assert.deepEqual(v.history,history);
assert.equal(v.seats[0].rebuyCount,1);

const tour=create({mode:'tournament',dotSeat:true});
step(tour,'deal');step(tour,'close');
assert.equal(view(tour).tournament.status,'closed');
assert.equal(view(tour).tournament.nextLevelAt,null);
assert.equal(view(tour).tournament.champion,undefined);
assert.throws(()=>actAsDot(tour,'o','o',{handNo:1,street:'preflop',action:{type:'fold'}}));
console.log('Close: owner-only, no new actions, refund without reveal, settled results preserved, late AI ignored, clock stopped.');
