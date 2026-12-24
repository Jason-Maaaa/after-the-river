import assert from 'node:assert/strict';
import {newGame,startHand,act,legalActions} from '../lib/multi-engine.js';
import {positionFacts,contextView} from '../lib/poker-context.js';
import {MAX_INPUT,PROMPT_VERSION} from '../lib/deepseek-poker.js';
for(let n=2;n<=6;n++){
 let s=startHand(newGame({count:n}));let f=positionFacts(s);
 assert.equal(f.label,n===2?'BTN/SB':n===3?'BTN':n===4?'CO':'UTG');assert.equal(f.streetLabel,'翻前');assert.equal(f.ownActionNumberThisStreet,1);assert.equal(f.pendingResponseOrder[0],s.turn);
 const before=s.turn;s=act(s,before,{type:'raise',amount:30}); f=positionFacts(s);assert.equal(f.streetActionsSoFar,1);
 let steps=0;while(s.status==='playing'&&s.street==='preflop'&&steps++<20){let l=legalActions(s);s=act(s,s.turn,{type:l.check?'check':'call'});}
 assert.equal(s.street,'flop');f=positionFacts(s);assert.equal(f.streetNumber,2);assert.equal(f.ownActionNumberThisStreet,1);assert.equal(f.postflopRelative,'out_of_position');assert.equal(f.currentStreetEligibleOrder.at(-1),s.button);
 assert.ok(JSON.stringify(contextView(s)).length<MAX_INPUT);
 const v=contextView(s),mutated=structuredClone(s);mutated.players.forEach((p,i)=>{if(i!==s.turn)p.hole=[50,51]});mutated.deck=[];assert.deepEqual(contextView(mutated),v);
 // folded/all-in seats excluded from dynamic order, not from hand-start order
 s.players[(s.turn+1)%n].folded=true;f=positionFacts(s);assert.ok(!f.currentStreetEligibleOrder.includes((s.turn+1)%n));assert.equal(f.dealtSeats.length,n);
}
let s=startHand(newGame({count:6}));s.players[4].stack=0;assert.ok(!positionFacts(s).currentStreetEligibleOrder.includes(4));
s.button=5;s.startStacks[5]=0;s.players[5].folded=true;assert.equal(positionFacts(s).deadButton,true);
// A long history must not masquerade as complete. Input budget includes maximum retained records.
s=startHand(newGame({count:6}));s.publicActions=Array.from({length:200},(_,i)=>({seat:i%6,street:'preflop',type:'raise',paid:1000,total:1000,potBefore:6000}));delete s.publicHistoryVersion;const c=contextView(s);assert.equal(c.historyTruncated,true);assert.equal(c.position.streetActionsSoFar,null);assert.ok(JSON.stringify(c).length<MAX_INPUT);assert.equal(PROMPT_VERSION,'public-context-v9');
console.log('Position v4: 2–6 players, HU order, raises, streets, folded/all-in/dead button, privacy, truncation and input budget passed');
let hu=startHand(newGame({count:2}));hu=act(hu,0,{type:'raise',amount:30});hu=act(hu,1,{type:'raise',amount:60});assert.equal(positionFacts(hu).ownActionNumberThisStreet,2);assert.equal(positionFacts(hu).streetActionsSoFar,2);assert.deepEqual(positionFacts(hu).pendingResponseOrder,[0]);
// Verify real request includes authoritative facts and instruction, not just a local helper.
const {askDeepSeek}=await import('../lib/deepseek-poker.js');let sent;
await askDeepSeek(hu,'test-placeholder',{fetcher:async(_,opts)=>{sent=JSON.parse(opts.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'call',reasonCodes:['position']})}}]}));}});
const payload=JSON.parse(sent.messages[1].content);assert.equal(payload.position.ownActionNumberThisStreet,2);assert.ok(sent.messages[0].content.includes('Before choosing an action'));
console.log('Re-raise action counter and actual provider payload checks passed (mock transport)');
