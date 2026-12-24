import assert from 'node:assert/strict';
import {newGame,startHand,act,legalActions,botView,chooseBotAction,evaluate7,shuffledDeck} from '../lib/engine.js';
let checks=0;const ok=(v,m)=>{checks++;assert.ok(v,m)};const eq=(a,b,m)=>{checks++;assert.deepEqual(a,b,m)};
const card=s=>{const rank='23456789TJQKA'.indexOf(s[0]);return rank+13*'shdc'.indexOf(s[1]);};
const hand=s=>s.split(' ').map(card);
eq(evaluate7(hand('As 2h 3d 4c 5s Kh Qd')).ranks,[5],'wheel');
eq(evaluate7(hand('As Ks Qs Js Ts 2h 3d')).category,8,'royal');
eq(evaluate7(hand('As Ah Ad Ac Ks Kh Qs')).category,7,'quads');
eq(evaluate7(hand('As Ah Ad Ks Kh Kd 2s')).ranks,[14,13],'two trips full house');
eq(evaluate7(hand('As Js 9s 7s 4s 3s 2s')).ranks,[14,11,9,7,4],'flush best five');
ok(evaluate7(hand('As Ah Kd Qc Js')).score>evaluate7(hand('Ac Ad Kh Qs Tc')).score,'pair kicker');
eq(evaluate7(hand('As Kh Qd Jc Ts 2s 3s')).score,evaluate7(hand('Ac Kd Qh Js Tc 4s 5s')).score,'suits no tie break');
assert.throws(()=>evaluate7([0,0,1,2,3]));checks++;
for(let i=0;i<100;i++)eq(new Set(shuffledDeck()).size,52,'unique shuffled deck');
let s=startHand(newGame());eq(s.button,0);eq(s.turn,0);eq(s.pot,15);eq(legalActions(s).minRaiseTo,20);
s=act(s,0,{type:'call'});eq(s.turn,1);ok(legalActions(s).check);ok(legalActions(s).raise);s=act(s,1,{type:'check'});eq(s.street,'flop');eq(s.turn,1);eq(s.board.length,3);
s=act(s,1,{type:'raise',amount:25});eq(legalActions(s).minRaiseTo,50);s=act(s,0,{type:'raise',amount:70});eq(legalActions(s).minRaiseTo,115);assert.throws(()=>act(s,1,{type:'raise',amount:114}));checks++;
s=act(s,1,{type:'fold'});eq(s.status,'complete');eq(s.players.reduce((a,p)=>a+p.stack,0),2000);const s2=startHand(s);eq(s2.button,1,'button rotates once');assert.throws(()=>startHand(s2));checks++;
// Unequal stacks: short call returns uncalled bet, no phantom side pot.
s=newGame();s.players[0].stack=1700;s.players[1].stack=300;s=startHand(s);s=act(s,0,{type:'allin'});ok(!legalActions(s).raise,'no raising into all-in');s=act(s,1,{type:'allin'});eq(s.status,'complete');eq(s.result.pot,600);eq(s.board.length,5);eq(s.players.reduce((a,p)=>a+p.stack,0),2000);ok(s.log.some(x=>x.includes('收回未被跟注')));
// Short blind SB auto-runs and refunds.
s=newGame();s.players[0].stack=3;s.players[1].stack=1997;s=startHand(s);eq(s.status,'complete');eq(s.result.pot,6);
// Short BB still gives SB call/fold decision when facing extra chips.
s=newGame();s.players[0].stack=1993;s.players[1].stack=7;s=startHand(s);eq(s.status,'playing');eq(legalActions(s).callAmount,2);ok(!legalActions(s).raise);s=act(s,0,{type:'call'});eq(s.result.pot,14);
// Short all-in raise is allowed but not a full raise; no further raise HU.
s=newGame();s.players[0].stack=18;s.players[1].stack=1982;s=startHand(s);ok(!legalActions(s).raise);ok(legalActions(s).allin);s=act(s,0,{type:'allin'});eq(s.lastFullRaise,10);eq(s.currentBet,18);ok(!legalActions(s).raise);s=act(s,1,{type:'call'});eq(s.result.pot,36);
// Privacy projection excludes all hidden opponent / future information.
s=startHand(newGame());const v=botView(s,1),alternate=structuredClone(s);alternate.players[0].hole=[41,42];alternate.deck.reverse();alternate.burned=[43];eq(botView(alternate,1),v,'noninterference projection');ok(!('deck'in v)&&!('players'in v)&&!('burned'in v));
// Rejection is immutable, invalid / repeated actions cannot settle twice.
const before=JSON.stringify(s);for(const amount of [NaN,Infinity,-1,19,2001,20.5]){assert.throws(()=>act(s,s.turn,{type:'raise',amount}));checks++;}eq(JSON.stringify(s),before);
// Board-play split pot with no suit tie-break, and zero sum.
s=startHand(newGame());s.players[0].hole=hand('2s 3s');s.players[1].hole=hand('4h 5h');s.board=hand('As Kh Qd Jc Ts');s.street='river';s.players.forEach(p=>p.bet=0);s.currentBet=0;s.pending=[true,true];s.acted=[false,false];s.turn=1;s=act(s,1,{type:'check'});s=act(s,0,{type:'check'});eq(s.result.winner,null);eq(s.result.net.reduce((a,b)=>a+b,0),0);assert.throws(()=>act(s,0,{type:'check'}));checks++;
// 1500 independently shuffled hands. Random legal choices, invariant after every action.
let actions=0;
for(let i=0;i<1500;i++){
 let g=startHand(newGame()),n=0;
 while(g.status==='playing'){
  ok(++n<200,'hand terminates');const l=legalActions(g),options=[];
  if(l.fold)options.push({type:'fold'});if(l.check)options.push({type:'check'});if(l.call)options.push({type:'call'});if(l.raise)options.push({type:'raise',amount:l.minRaiseTo},{type:'raise',amount:l.maxRaiseTo});if(l.allin)options.push({type:'allin'});
  ok(options.length>0,'legal move exists');const a=options[Math.floor(Math.random()*options.length)];g=act(g,g.turn,a);actions++;
  eq(g.players.reduce((sum,p)=>sum+p.stack,0)+g.pot,2000,'chip conservation includes bets in pot');ok(g.players.every(p=>p.stack>=0&&Number.isInteger(p.stack)),'integer nonnegative stacks');
  const cards=[...g.players.flatMap(p=>p.hole),...g.board,...g.deck,...g.burned];eq(new Set(cards).size,52,'no duplicate/lost cards');eq(cards.length,52);
 }
 ok(g.status==='complete');eq(g.result.net.reduce((a,b)=>a+b,0),0);
}
// Bot uses only legal projected information through complete matches.
for(let i=0;i<50;i++){let g=startHand(newGame()),steps=0;while(g.status==='playing'){ok(++steps<200);g=act(g,g.turn,chooseBotAction(botView(g,g.turn)));}eq(g.pot,0);}
console.log(JSON.stringify({checks,randomHands:1500,randomActions:actions,botHands:50,passed:true}));
// Every unequal starting stack, both positions: blind all-ins and refunds.
for(let stack=1;stack<2000;stack++){let g=newGame();g.players[0].stack=stack;g.players[1].stack=2000-stack;g.button=stack%2;g=startHand(g);let n=0;while(g.status==='playing'){ok(++n<100);const l=legalActions(g);g=act(g,g.turn,l.allin?{type:'allin'}:l.call?{type:'call'}:{type:'check'});eq(g.pot+g.players[0].stack+g.players[1].stack,2000);}eq(g.result.pot,Math.min(stack,2000-stack)*2);}
console.log(JSON.stringify({allStackSplits:1999,totalChecks:checks,passed:true}));
