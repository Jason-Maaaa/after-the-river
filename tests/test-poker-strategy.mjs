import assert from 'node:assert/strict';
import {act,newGame,startHand} from '../lib/multi-engine.js';
import {contextView,directDraws,publicReads} from '../lib/poker-context.js';

const suit='♠♥♦♣';
const c=t=>suit.indexOf(t.at(-1))*13+'23456789TJQKA'.indexOf(t[0]);
const cards=list=>list.split(' ').map(c);

// T9 has one completing rank, not an open-ended draw. The turn can't count a board straight as ours.
assert.deepEqual(directDraws(cards('T♠ 9♠'),cards('J♦ 7♣ 2♠')).straightCompletingRanks,[8]);
assert.deepEqual(directDraws(cards('Q♥ 9♠'),cards('J♦ 7♣ 2♠ A♦')).straightCompletingRanks,[]);
assert.deepEqual(directDraws(cards('2♣ 3♥'),cards('8♦ 9♣ T♠ J♦')).straightCompletingRanks,[]);
assert.deepEqual(directDraws(cards('A♦ 4♦'),cards('K♦ 8♣ 2♦')).flushCompletingSuits,['♦']);
assert.deepEqual(directDraws(cards('A♣ 4♥'),cards('K♦ 8♦ 2♦ J♦')).flushCompletingSuits,[]);
assert.deepEqual(directDraws(cards('A♣ 4♥'),cards('2♦ 3♣ J♦')).straightCompletingRanks,[5]);
assert.equal(directDraws(cards('T♠ 9♠'),cards('J♦ 7♣ 2♠ A♦ 3♣')),null);

// The all-in call can never collect the other stacks' side pot.
let s=newGame({count:3,initialStack:1000});s.players[2].stack=20;s=startHand(s);
s=act(s,0,{type:'allin'});s=act(s,1,{type:'call'});
const metrics=contextView(s).publicMetrics;
assert.equal(metrics.eligiblePotAfterCall,60);
assert.equal(metrics.callOddsOnEligiblePot,10/60);
assert.equal(metrics.potOdds,10/2020);

// Replay observations only. A blind check and a short all-in call aren't a preflop raise.
// Facing a postflop bet twice in one hand counts as two opportunities if action reopens.
const action=(seat,street,type,paid,total)=>({seat,street,type,paid,total});
const early={handNo:1,blinds:{big:10},historyComplete:true,publicActions:[
 action(0,'preflop','call',10,10),action(1,'preflop','allin',2,7),action(2,'preflop','check',0,10),
 action(2,'flop','check',0,0),action(0,'flop','raise',20,20),action(2,'flop','raise',40,40),action(0,'flop','call',20,40),
 action(2,'turn','raise',100,100),action(0,'turn','fold',0,0)
]};
const expected=publicReads([early],4,4);
assert.deepEqual(expected.seats[0],{seat:0,preflopHandsActed:1,enteredVoluntarily:1,raisedPreflop:0,postflopBetsFaced:2,foldedToBet:1,calledBet:1,raisedFacingBet:0});
assert.equal(expected.seats[1].raisedPreflop,0);assert.equal(expected.seats[1].enteredVoluntarily,1);
assert.equal(expected.seats[2].enteredVoluntarily,0);assert.equal(expected.seats[2].raisedFacingBet,1);
assert.equal(expected.seats[3].preflopHandsActed,0);
const hidden={...early,players:[{name:'private',hole:[42,11]}],log:['private'],result:{hands:['private']}};
assert.deepEqual(publicReads([hidden,{...early,handNo:3,historyComplete:false},{...early,handNo:4}],4,4),expected);
console.log('Private-hand draws, board-only exclusions, short-all-in price, and observed public opportunities verified');
