import assert from 'node:assert/strict';
import {newGame,startHand,startSimulatedHand,simulateAction,act,legalActions,botView} from '../lib/multi-engine.js';
import {newSideGame,settleSideGame} from '../lib/side-game.js';
import {rank7,sampler,streamSeed} from '../lib/agent-analysis.js';
import {initialPolicy,initialAgent} from '../lib/agent-policy.js';
import {trainStyle,replayCandidate} from '../lib/agent-training.js';
import {MODES,modeForHand,SPECIAL_MOVES} from '../lib/strategy-modes.js';
import {variantChoice,variantPairs,playScenario} from '../lib/variant-play.js';
import {STYLE_IDS} from '../lib/poker-styles.js';
import {attachCareer,attachRoster,stylePolicy} from '../lib/agent-memory.js';
import {newBook,privateBook,editBook} from '../lib/agent-book.js';
import {createRoom,transition,nextStrategyMode} from '../lib/poker-room.js';
import {observeSeat,decisionPacket} from '../lib/table-agent.js';

const sample=sampler(37729571),fast=cards=>({score:rank7(cards)});
// A 10% action draw must not cluster in one stack octile or first-card suit.
const draws=sampler(76329),buckets=Array.from({length:12},()=>[0,0]);
for(let i=0;i<100000;i++){
 const seed=Math.floor(draws()*4294967296),hand=streamSeed(seed,1);
 const stack=Math.floor(sampler(streamSeed(seed,0))()*8),suit=Math.floor(sampler(hand)()*4);
 const roll=streamSeed(hand,1024)/4294967296;
 for(const bucket of [stack,8+suit]){
  buckets[bucket][0]++;buckets[bucket][1]+=Number(roll<.1);
 }
}
for(const [total,drawn] of buckets)assert.ok(Math.abs(drawn/total-.10)<.015);
const all=Array.from({length:52},(_,i)=>i);
function shuffled(){
 const d=all.slice();
 for(let i=51;i>0;i--){const j=Math.floor(sample()*(i+1));[d[i],d[j]]=[d[j],d[i]];}
 return d;
}
assert.throws(()=>simulateAction(startHand(newGame()),{type:'fold'}));
// Replay the simulator's decisions independently using the immutable live
// engine and five-card enumeration. There are no human runout voters.
for(let i=0;i<250;i++){
 const n=2+i%5,s=newGame({count:n,initialStack:1000}),mode=MODES[1+i%4];
 s.button=i%n;
 if(mode==='squid'||mode==='mushroom')s.side=newSideGame({sideGame:mode,unitBB:5},s);
 s.players.forEach(x=>x.stack=10+Math.floor(sample()*999));
 startSimulatedHand(s,shuffled(),fast);
 let live=structuredClone(s),street,raises;
 const p=initialPolicy(STYLE_IDS[i%8],mode);
 for(let k=0;s.status==='playing';k++){
  assert.ok(k<128);
  assert.deepEqual(legalActions(s),legalActions(live));
  if(street!==s.street){street=s.street;raises=0;}
  const a=variantChoice(botView(s),mode,p,sample(),raises);
  if(a.type==='raise'||a.type==='allin')raises++;
  live=act(live,live.turn,a);
  simulateAction(s,a);
  assert.equal(s.turn,live.turn);
  assert.equal(s.pot,live.pot);
  assert.deepEqual(s.board,live.board);
 }
 settleSideGame(s);settleSideGame(live);
 assert.deepEqual(s.result.pots,live.result.pots);
 assert.deepEqual(s.result.side,live.result.side);
 assert.deepEqual(s.result.net,live.result.net);
}

for(const mode of MODES.slice(1)){
 const pool=STYLE_IDS.map(id=>initialPolicy(id,mode)),base=pool[0];
 const [field,step]=SPECIAL_MOVES[mode],next={...base,[field]:base[field]+step};
 const identical=await variantPairs(mode,base,base,pool,10001,96);
 assert.equal(identical.sum,0);assert.equal(identical.changed,0);assert.equal(identical.squares,0);
 const tested=await variantPairs(mode,base,next,pool,10001,256);
 assert.deepEqual(tested,await variantPairs(mode,base,next,pool,10001,256));
 assert.ok(tested.changed>0,mode);
 const counts=new Set();
 let multiple=0,settlements=0,tiered=0,levels=0;
 for(let i=0;i<80;i++){
  const x=playScenario(mode,base,pool,30921+i*844,i,next);
  counts.add(x.count);multiple+=x.hands>1;settlements+=Number(x.settled);tiered+=x.tiers;levels+=x.level>1;
  if(!x.changed)assert.equal(playScenario(mode,next,pool,30921+i*844,i).score,x.score);
  if(mode==='tournament'){
   assert.equal(x.win,x.score===1);assert.ok(x.score>=0&&x.score<=1);assert.ok(x.level>=1);
  }
 }
 assert.deepEqual([...counts],mode==='multi'?[3,4,5,6]:[2,3,4,5,6]);
 assert.ok(tiered>0);
 if(mode==='tournament')assert.ok(levels>0&&multiple>0);
 if(mode==='squid'||mode==='mushroom')assert.ok(multiple>0&&settlements>0);
 const a=initialAgent('expert',mode);
 const result=await trainStyle('expert',a,12345,100,{mode,opponents:pool,stages:{preflop:60,flop:55,turn:22,river:11}});
 assert.equal(result.mode,mode);assert.equal(result.field,field);
 assert.equal(result.trial.n+result.test.n,6144);
 assert.equal(!!result.replay,result.trial.pass&&result.test.pass);
 assert.equal(result.accepted,result.replay?.pass??false);
 assert.equal(a.trained,6144+(result.replay?.n||0));
 assert.equal(a.active,result.accepted?2:1);
}

const baseline=STYLE_IDS.map(id=>initialPolicy(id,'multi'));
const tight=initialPolicy('tight','multi');
const verified=await replayCandidate('multi','tight',tight,{...tight,value:tight.value-4},baseline,13096722^0x5f3756ab);
assert.ok(verified.pass&&verified.changed>=10&&verified.actionChanges>=verified.changed);
const later={...tight,value:tight.value-4};
baseline[STYLE_IDS.indexOf('tight')]=later;
const rejected=await replayCandidate('multi','tight',later,{...later,turn:later.turn+10},baseline,13112536^0x5f3756ab);
assert.ok(!rejected.pass&&rejected.delta<0);
const roster=mode=>Object.fromEntries(STYLE_IDS.map(style=>[style,{agent:initialAgent(style,mode),mode,until:0,manualAt:0}]));
const b=privateBook({schema:2,epoch:3,enabled:true,agents:{lag:{hands:12,scenes:{},pin:{number:3,settings:initialPolicy('lag')}}}});
assert.equal(b.agents.lag.pins.headsUp.number,3);
const squid=roster('squid'),other=roster('mushroom');
editBook(b,{type:'pin',style:'lag',mode:'squid',number:1},squid);
editBook(b,{type:'auto',style:'lag',mode:'headsUp'},roster('headsUp'));
assert.equal(b.agents.lag.pins.headsUp,undefined);
assert.equal(b.agents.lag.pins.squid.number,1);
assert.throws(()=>editBook(b,{type:'pin',style:'lag',mode:'squid',number:1},other));
assert.equal(editBook(b,{type:'train',style:'lag',mode:'squid'},squid,999999),'lag');
assert.equal(editBook(b,{type:'train',style:'lag',mode:'mushroom'},other,999999),'lag');
assert.throws(()=>editBook(b,{type:'train',style:'lag',mode:'squid'},squid,999999));
for(const mode of MODES){
 const r=createRoom('U','p',{humanSeats:1,aiStyles:['lag',...(mode==='multi'?['tight']:[])],
  sideGame:mode==='squid'||mode==='mushroom'?mode:'none',mode:mode==='tournament'?'tournament':'practice',aiProvider:'deepseek'});
 const tracks=roster(mode);
 attachCareer(r,b);attachRoster(r,tracks);transition(r,'U','U',{type:'deal'});
 assert.equal(r.study.mode,mode);assert.equal(modeForHand(r),mode);assert.equal(!!stylePolicy(r,'lag').pinned,mode==='squid');
 assert.ok(!JSON.stringify(r.study).includes('scenes'));
 transition(r,'U','U',{type:'action',street:'preflop',handNo:1,action:{type:'call'}});
 const v=decisionPacket(observeSeat(r,true));
 assert.equal(v.agent.mode,mode);
 if(mode!=='headsUp')assert.ok(v.agent.parameters[SPECIAL_MOVES[mode][0]]!=null);
 const hidden=structuredClone(r);
 hidden.state.deck.reverse();hidden.state.players[0].hole=[51,49];
 assert.deepEqual(decisionPacket(observeSeat(hidden,true,12345)),decisionPacket(observeSeat(r,true,12345)));
}
const r=createRoom('U','p',{humanSeats:1,aiStyles:['tight','lag'],aiProvider:'deepseek'});
assert.equal(nextStrategyMode(r,[]),'multi');
assert.equal(nextStrategyMode(r,[2]),'headsUp');
attachRoster(r,roster('multi'));transition(r,'U','U',{type:'deal'});
r.state=act(r.state,r.state.turn,{type:'fold'});
assert.equal(observeSeat(r,false).agent.mode,'multi');
console.log('Mode branches: actual multiway side pots, showdown parity, same-deal trials, squid, mushroom, blind levels, rankings, pins and seat visibility passed.');
