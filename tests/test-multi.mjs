import assert from 'node:assert/strict';
import {newGame,startHand,act,legalActions,botView,chooseBotAction,evaluate7} from '../lib/multi-engine.js';
let checks=0;const eq=(a,b,m)=>{checks++;assert.deepEqual(a,b,m)},ok=(a,m)=>{checks++;assert.ok(a,m)};
const c=s=>'23456789TJQKA'.indexOf(s[0])+13*'shdc'.indexOf(s[1]),cards=s=>s.split(' ').map(c);
function fixture(contributions,folded=[],board='2c 3d 7s 9h Jc',holes=['As Ah','Kd Kh','Qd Qh','Td Th']){let s=startHand(newGame({count:contributions.length}));s.street='river';s.board=cards(board);s.currentBet=0;s.lastFullRaise=10;s.pot=contributions.reduce((a,b)=>a+b,0);s.players.forEach((p,i)=>{p.hole=cards(holes[i]);p.committed=contributions[i];p.bet=0;p.stack=1000-contributions[i];p.folded=folded.includes(i)});s.startStacks=contributions.map(()=>1000);s.actedAt=contributions.map(()=>null);s.pending=s.players.map(p=>!p.folded);s.turn=s.pending.findIndex(Boolean);return s;}
function checkDown(s){while(s.status==='playing'){const l=legalActions(s);s=act(s,s.turn,l.call?{type:'call'}:{type:'check'});}return s;}
let s=checkDown(fixture([100,200,300]));eq(s.result.pots.map(p=>p.amount),[300,200]);eq(s.result.pots.map(p=>p.winners),[[0],[1]]);eq(s.result.payouts,[300,200,0]);eq(s.players[2].stack,800,'refund uncalled 100');eq(s.result.net.reduce((a,b)=>a+b,0),0);
s=checkDown(fixture([100,200,200],[1]));eq(s.result.pots.map(p=>p.amount),[300,200]);eq(s.result.pots.map(p=>p.eligible),[[0,2],[2]]);eq(s.result.payouts,[300,0,200]);
s=checkDown(fixture([100,200,300,300],[1]));eq(s.result.pots.map(p=>p.amount),[400,300,200]);eq(s.result.pots.map(p=>p.eligible),[[0,2,3],[2,3],[2,3]]);eq(s.result.payouts,[400,0,500,0]);
s=fixture([5,5,5],[2],'As Kh Qd Jc Ts',['2s 3s','4h 5h','6d 7d']);s.button=2;s=checkDown(s);eq(s.result.payouts,[8,7,0],'odd chip to first eligible left of button');
// cumulative short all-ins reopen only when a full previous increment is faced
function shortFixture(thirdStack){let s=startHand(newGame({count:4}));s.street='flop';s.board=[s.deck.pop(),s.deck.pop(),s.deck.pop()];s.currentBet=300;s.lastFullRaise=200;s.pot=1200;s.players.forEach((p,i)=>{p.bet=300;p.committed=300;p.stack=[2000,100,thirdStack,700-thirdStack][i]});s.turn=1;s.actedAt=[300,null,null,null];s.pending=[false,true,true,true];return s;}
s=shortFixture(200);s=act(s,1,{type:'allin'});eq(s.currentBet,400);s=act(s,2,{type:'allin'});eq(s.currentBet,500);eq(legalActions(s,3).minRaiseTo,700);s=act(s,3,{type:'call'});ok(legalActions(s,0).raise);eq(legalActions(s,0).minRaiseTo,700);s=act(s,0,{type:'raise',amount:700});s=checkDown(s);eq(s.players.reduce((a,p)=>a+p.stack,0),4000);
s=shortFixture(150);s=act(s,1,{type:'allin'});s=act(s,2,{type:'allin'});s=act(s,3,{type:'call'});ok(!legalActions(s).raise,'short cumulative 150 cannot reopen200');assert.throws(()=>act(s,0,{type:'raise',amount:650}));checks++;
// Short postflop opening all-in: previously checked cannot reopen; unacted min raise is 5+10=15.
s=startHand(newGame({count:4}));s.street='flop';s.board=[s.deck.pop(),s.deck.pop(),s.deck.pop()];s.currentBet=0;s.lastFullRaise=10;s.players.forEach(p=>p.bet=0);s.players[1].stack=5;s.turn=0;s.actedAt=[null,null,null,null];s.pending=[true,true,true,true];s=act(s,0,{type:'check'});s=act(s,1,{type:'allin'});eq(legalActions(s).minRaiseTo,15);s=act(s,2,{type:'call'});s=act(s,3,{type:'call'});ok(!legalActions(s).raise);
// Preflop nominal BB is retained with >=3 seats.
s=newGame({count:3});s.players[2].stack=3;s.players[0].stack=1997;s=startHand(s);eq(s.bigBlindSeat,2);eq(s.currentBet,10);eq(legalActions(s).minRaiseTo,20);eq(legalActions(s).callAmount,10);
// HU button small blind and BB gets option after limp.
s=startHand(newGame({count:2}));eq(s.smallBlindSeat,s.button);eq(s.turn,s.button);s=act(s,s.turn,{type:'call'});ok(legalActions(s).check);ok(legalActions(s).raise);s=act(s,s.turn,{type:'check'});eq(s.turn,s.bigBlindSeat);
// privacy projection invariant for opponent cards and entire future deck
s=startHand(newGame({count:6,styles:['tight','balanced','loose','aggro','tight','loose']}));const v=botView(s,s.turn),alternate=structuredClone(s);alternate.players.forEach((p,i)=>{if(i!==s.turn)p.hole=[i,i+13]});alternate.deck.reverse();alternate.burned=[25];eq(botView(alternate,s.turn),v);
// out-of-turn, invalid raise and immutable rejection
const before=JSON.stringify(s);assert.throws(()=>act(s,(s.turn+1)%6,{type:'call'}));checks++;for(const amount of [NaN,Infinity,-1,1,20.5,10001]){assert.throws(()=>act(s,s.turn,{type:'raise',amount}));checks++;}eq(JSON.stringify(s),before);
let randomHands=0,actions=0;
for(let count=2;count<=6;count++)for(let i=0;i<500;i++){
 let g=startHand(newGame({count})),n=0;randomHands++;
 while(g.status==='playing'){
  ok(++n<500,'terminates');const l=legalActions(g),choices=[];if(l.fold)choices.push({type:'fold'});if(l.check)choices.push({type:'check'});if(l.call)choices.push({type:'call'});if(l.raise)choices.push({type:'raise',amount:l.minRaiseTo},{type:'raise',amount:l.maxRaiseTo});if(l.allin)choices.push({type:'allin'});ok(choices.length>0);g=act(g,g.turn,choices[Math.floor(Math.random()*choices.length)]);actions++;
  eq(g.players.reduce((a,p)=>a+p.stack,0)+g.pot,count*10000,'chips conserved');ok(g.players.every(p=>p.stack>=0&&Number.isInteger(p.stack)));const all=[...g.players.flatMap(p=>p.hole),...g.board,...g.deck,...g.burned];eq(all.length,52);eq(new Set(all).size,52,'cards unique');
 }
 eq(g.result.payouts.reduce((a,b)=>a+b,0),g.result.pot);eq(g.result.net.reduce((a,b)=>a+b,0),0);g.result.pots.forEach(p=>ok(p.winners.every(w=>!g.players[w].folded),'folded cannot win'));
}
for(let count=2;count<=6;count++)for(let i=0;i<20;i++){let g=newGame({count,styles:['tight','balanced','loose','aggro','tight','loose']}),hands=0;while(g.players.filter(p=>p.stack>0).length>1&&hands++<200){g=startHand(g);let n=0;while(g.status==='playing'){ok(++n<500);g=act(g,g.turn,chooseBotAction(botView(g)));eq(g.players.reduce((a,p)=>a+p.stack,0)+g.pot,count*10000);}}}
console.log(JSON.stringify({passed:true,checks,randomHands,actions,botMatches:100}));
// Dead-button transition: old BB must not post twice when three-handed becomes heads-up.
s=startHand(newGame({count:3}));s.status='complete';s.players[0].stack=0;s.players[1].stack=1000;s.players[2].stack=2000;s=startHand(s);eq(s.bigBlindSeat,1);eq(s.button,2);eq(s.smallBlindSeat,2);
// If BB is eliminated while >=3 remain, next hand has a dead small blind.
s=startHand(newGame({count:5}));s.status='complete';s.players[2].stack=0;s.players[0].stack=2000;s=startHand(s);eq(s.button,1);eq(s.smallBlindSeat,2);eq(s.bigBlindSeat,3);eq(s.players[2].bet,0);eq(s.turn,4);s.status='complete';s=startHand(s);eq(s.button,2,'dead button on next hand');eq(s.smallBlindSeat,3);eq(s.bigBlindSeat,4);
console.log('dead button / 3-to-2 transition tests pass');

// Only one live stack cannot be asked to cover nominal BB above every all-in.
s=newGame({count:3});s.players[0].stack=2997;s.players[1].stack=1;s.players[2].stack=2;s=startHand(s);eq(legalActions(s).callAmount,2);ok(!legalActions(s).raise);s=act(s,s.turn,{type:'call'});eq(s.result.pot,5);eq(s.players.reduce((a,p)=>a+p.stack,0),3000);
