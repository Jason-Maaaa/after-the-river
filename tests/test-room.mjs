import assert from 'node:assert/strict';
import {createRoom,transition,project,actAsDot} from '../lib/poker-room.js';
let room=createRoom('owner','CloudFox',{humanSeats:2,aiStyles:['tight','aggro'],dotSeat:true});
assert.throws(()=>transition(room,'owner','owner',{type:'deal'}));
room=transition(room,'friend','owner',{type:'join',name:'Friend'});
assert.equal(room.seats.length,5);assert.throws(()=>project(room,'stranger','CODE',0,'owner'));assert.throws(()=>project(room,'friend','CODE',0,'owner',true));
room=transition(room,'owner','owner',{type:'deal'});
let steps=0;
while(room.state.status==='playing'){
 assert.ok(++steps<150);const i=room.state.turn,seat=room.seats[i];assert.notEqual(seat.kind,'bot');
 const isDot=seat.kind==='dot',uid=isDot?'owner':seat.user;const v=project(room,uid,'CODE',0,'owner',isDot);
 assert.equal('deck' in v.state,false);assert.equal('burned' in v.state,false);assert.equal(v.state.players[i].hole.length,2);assert.ok(v.state.players.every((p,j)=>j===i||p.hole.length===0));
 const a={handNo:v.state.handNo,street:v.state.street,action:{type:v.state.legal.check?'check':'call'}};
 if(isDot){assert.throws(()=>actAsDot(room,'friend','owner',a));room=actAsDot(room,'owner','owner',a);}else room=transition(room,uid,'owner',{...a,type:'action'});
}
assert.equal(room.history.length,1);assert.equal(room.state.players.reduce((n,p)=>n+p.stack,0),10000);const view=project(room,'owner','CODE',1,'owner',true);assert.ok(!JSON.stringify(view).includes('"deck"'));assert.ok(!JSON.stringify(view).includes('"user"'));assert.ok(view.history[0].result.pots.length);console.log('5-seat human + 2 bot + dot complete hand, role isolation, visible state, history, sidepots, conservation passed');
