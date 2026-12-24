import assert from 'node:assert/strict';
import {createRoom,project,ownerCompletedHistory,ownerRoomSummary,tick} from '../lib/poker-room.js';
const r=createRoom('owner','owner',{humanSeats:2,aiStyles:['balanced'],dotSeat:true,aiProvider:'deepseek'});r.seats[1].user='friend';r.state.handNo=1;r.state.status='complete';r.state.players.forEach((p,i)=>{p.hole=[i*2,i*2+1];p.folded=i!==0;});r.state.result={reason:'fold',pot:20};tick(r);
const owner=project(r,'owner','CODE',2,'owner'),friend=project(r,'friend','CODE',2,'owner'),dot=project(r,'owner','CODE',2,'owner',true);
assert.deepEqual(owner.history[0].players[2].hole,[4,5]);assert.deepEqual(owner.history[0].players[1].hole,[]);assert.deepEqual(owner.history[0].players[3].hole,[]);assert.deepEqual(friend.history[0].players[2].hole,[]);assert.deepEqual(dot.history[0].players[2].hole,[]);
assert.deepEqual(owner.state.players[2].hole,[4,5]);assert.deepEqual(friend.state.players[2].hole,[]);assert.deepEqual(dot.state.players[2].hole,[]);assert.deepEqual(owner.state.players[1].hole,[]);assert.deepEqual(r.history[0].seatKinds,['human','human','bot','dot']);assert.equal(r.history[0].publicActions,undefined);assert.equal(owner.history[0].actionHistoryAvailable,false);
assert.throws(()=>ownerCompletedHistory(r,'friend','owner'));for(const limit of [0,21,1.5,'2'])assert.throws(()=>ownerCompletedHistory(r,'owner','owner',limit));assert.equal(ownerCompletedHistory(r,'owner','owner',1).length,1);
const summary=ownerRoomSummary({code:'CODE',owner:'owner',payload:JSON.stringify(r),updatedAt:123},'owner');assert.deepEqual(Object.keys(summary),['code','completedHands','status','updatedAt']);assert.throws(()=>ownerRoomSummary({owner:'owner'},'friend'));
// Legacy history safely maps immutable seat indexes only when lengths match.
delete r.history[0].seatKinds;assert.deepEqual(ownerCompletedHistory(r,'owner','owner')[0].players[2].hole,[4,5]);r.history[0].players.push({hole:[40,41],folded:true});assert.deepEqual(ownerCompletedHistory(r,'owner','owner')[0].players[2].hole,[]);r.history[0].players.pop();
// A history entry claiming the current ongoing hand must never reveal it.
r.state.status='playing';assert.equal(ownerCompletedHistory(r,'owner','owner').length,0);assert.deepEqual(project(r,'owner','CODE',3,'owner').state.players[2].hole,[]);
r.state.handNo=2;assert.equal(ownerCompletedHistory(r,'owner','owner').length,1);assert.ok(!JSON.stringify(ownerCompletedHistory(r,'owner','owner')).includes('deck'));
console.log('Training reveal: owner/bot-only, human/dot/nonowner privacy, live exclusion, legacy fallback, limits and summary checks passed');
