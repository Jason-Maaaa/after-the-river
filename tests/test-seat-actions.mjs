import assert from 'node:assert/strict';
import {seatActionsHTML} from '../public/poker/seat-actions.js';
import {createRoom,project} from '../lib/poker-room.js';
import fs from 'node:fs';
const room=createRoom('owner','CloudFox',{humanSeats:1,aiStyles:['tag','lag'],aiProvider:'deepseek'});
room.state.publicHistoryVersion=2;room.state.publicHistoryComplete=true;
room.state.publicActions=Array.from({length:245},(_,i)=>({seat:i%3,street:i<120?'preflop':'flop',type:i%4?'call':'raise',paid:10,total:30,potBefore:100,secret:'never'}));
const v=project(room,'owner','CODE',1,'owner');assert.equal(v.state.publicActions.length,245);assert.ok(!JSON.stringify(v.state.publicActions).includes('secret'));assert.ok(v.state.actionHistoryComplete);
for(let seat=0;seat<3;seat++){
 const h=seatActionsHTML(v.state,seat);assert.equal((h.match(/<li>/g)||[]).length,room.state.publicActions.filter(a=>a.seat===seat).length);assert.ok(h.includes('翻前'));assert.ok(h.includes('翻牌'));assert.ok(h.includes('至 30'));assert.ok(h.includes('+10'));
}
assert.ok(seatActionsHTML(v.state,1).includes('#245'));assert.ok(seatActionsHTML(v.state,0).includes('街内1'));
assert.ok(seatActionsHTML({publicActions:[],actionHistoryComplete:false},0).includes('旧记录可能不完整'));
assert.ok(seatActionsHTML({publicActions:[{seat:0,street:'<script>',type:'<script>'}]},0).includes('&lt;script&gt;'));
const before=JSON.stringify(room);seatActionsHTML(v.state,0);assert.equal(JSON.stringify(room),before);
const html=fs.readFileSync('public/poker/index.html','utf8'),app=fs.readFileSync('public/poker/app.js','utf8');assert.ok(!html.includes('<aside>'));assert.ok(!app.includes("$('log')"));assert.ok(app.includes('seatActionsHTML(s,i)'));assert.ok(app.includes('h.log.map'));assert.ok(app.includes('history:room.history'));
console.log('Seat timelines: all 245 public actions, street/order/amount, sanitized projection, no hidden data, old-record warning, escaping, side rail removed, replay/export preserved');
