import {rank7,sampler,streamSeed} from './agent-analysis.js';
import {newGame,startSimulatedHand,simulateAction,botView,act} from './multi-engine.js';
import {beginSideGame,newSideGame,settleSideGame,refundSideGame} from './side-game.js';
import {newTournament,beginTournamentHand,settleTournament,LEVEL_MS} from './tournament.js';
import {betBand} from './agent-memory.js';

// A cheap strength proxy shared by self-play and the table. It sees only a
// seat's hole and public cards. Live decisions additionally have range equity.
function madePower(v){
 const [a,b]=v.hole,x=a%13+2,y=b%13+2;
 if(!v.board.length)return .19+(x+y)/43+(x===y?.26:0)+(Math.floor(a/13)===Math.floor(b/13)?.055:0)-(Math.abs(x-y)>5?.06:0);
 const score=rank7([...v.board,a,b]),category=Math.floor(score/759375);
 const high=Math.floor(score/50625)%15;
 let power=[.14,.40,.62,.74,.81,.87,.93,.98,1][category]+high/180;
 if(category===1&&x!==y&&x!==high&&y!==high)power-=.17;
 if(category===1&&high>=Math.max(...v.board.map(c=>c%13+2)))power+=.09;
 if(v.board.length<5){
  const suits=[0,0,0,0];
  for(const c of [...v.board,a,b])suits[Math.floor(c/13)]++;
  if(suits[Math.floor(a/13)]===4||suits[Math.floor(b/13)]===4)power+=.13;
 }
 return power;
}

function incentive(v,mode,p){
 const g=v.sideGame;
 if(!g)return 0;
 if(mode==='squid'&&g.paymentIfLast>0){
  const urgency=2/Math.max(2,g.unmarked.length);
  return p.chase/100*urgency*g.paymentIfLast/(g.paymentIfLast+v.pot);
 }
 if(mode==='mushroom'&&g.smallBlind===v.player&&g.soleWinNet>0)
  return p.harvest/100*g.soleWinNet/(v.pot+g.soleWinNet);
 return 0;
}

// Policy for all non-HU branches. Raises are expressed as street totals,
// including re-raises. Only the game engine can authorize or commit a move.
export function variantChoice(v,mode,p,roll,raises){
 const l=v.legal,pre=v.street==='preflop',bb=v.bigBlind;
 const live=v.opponents.filter(o=>!o.folded);
 const crowd=Math.max(0,live.length-1);
 const depth=v.stack/bb,bonus=incentive(v,mode,p);
 const value=p.value/100,margin=p.defense/100;
 const inPosition=v.button===v.player;
 const covered=live.some(o=>o.stack+o.bet>=v.stack+v.bet);
 const eq=v.analysis?.equity;
 const cheap=madePower(v);
 let power=eq?.neverLoses?1:cheap;
 if(eq&&!eq.neverLoses)power=.7*power+.3*eq.share;
 power-=crowd*(p.crowd??3)/100;
 power+=bonus+(inPosition?.024:0);
 if(mode==='tournament'&&covered&&depth>p.pushBB&&l.callAmount>v.stack*.55)power-=.05;
 if(raises==null)raises=v.publicActions.filter(a=>a.street===v.street&&['raise','allin','bet'].includes(a.type)).length;
 const price=l.callAmount/Math.max(1,v.publicMetrics?.eligiblePotAfterCall??v.eligiblePotAfterCall);
 const unopened=pre&&v.bet+l.toCall<=bb;
 const size=pre?p.open/100:p[v.street==='river'?'size':v.street]/100;
 const min=Math.max(l.minRaiseTo,v.bet+l.toCall+Math.round(size*(v.pot+l.toCall)));
 const target=unopened?Math.max(l.minRaiseTo,Math.round(size*bb)):pre?
  Math.max(l.minRaiseTo,Math.round((v.bet+l.toCall)*size)):min;
 const band=betBand(Math.min(target,l.maxRaiseTo)-v.bet-l.toCall,v.pot+l.toCall);
 const matching=v.agent?.reads.filter(r=>r.size===band&&r.pattern!=='conflict')||[];
 const calls=matching.some(x=>x.pattern==='calls_often');
 const folds=live.length===1&&matching.some(x=>x.pattern==='folds_often');
 const canBluff=!live.some(x=>x.stack===0)&&!calls&&raises===0&&l.toCall<=bb;
 const bluff=canBluff&&power<.38&&roll<(p.bluff/100+(folds?.2:0))/(1+crowd);
 const strong=power>=value+(raises?.12:0)-(calls?.04:0)-(unopened?.09:0);
 if(mode==='tournament'&&pre&&depth<=p.pushBB&&l.allin&&v.stack>l.toCall&&
    power>=value-.1+(unopened?0:.12))return {type:'allin',goal:'pressure'};
 if(l.raise&&raises<2&&(strong||bluff)){
  const amount=Math.min(l.maxRaiseTo,target);
  if(!bluff||amount<l.maxRaiseTo)return {type:'raise',amount,goal:bluff?'pressure':'value'};
 }
 if(l.check)return {type:'check',goal:'control'};
 const freeBlind=unopened?.055:0;
 if(eq?.neverLoses||power+freeBlind>=price+margin+(raises>1?.04:0))return {type:'call',goal:'realize'};
 return {type:'fold',goal:'reassess'};
}

const rank=cards=>({score:rank7(cards)});
const fresh=Array.from({length:52},(_,i)=>i);
function shoe(seed){
 const deck=fresh.slice(),rand=sampler(seed);
 for(let i=51;i>0;i--){
  const j=Math.floor(rand()*(i+1)),t=deck[i];deck[i]=deck[j];deck[j]=t;
 }
 return deck;
}

// Both arms use a deck indexed by hand and a separate action tape indexed by
// hand, seat, street and action number. A fold never advances the next deal.
export function playScenario(mode,p,group,seed,index,other=null,replay=null){
 const rand=sampler(streamSeed(seed,0));
 const count=mode==='multi'?3+index%4:2+index%5;
 const tournament=mode==='tournament',side=mode==='squid'||mode==='mushroom';
 // Rotate equal-stack starts, intermediate tables and short-stack endgames.
 const phase=Math.floor(index/5)%4;
 let state=newGame({count,initialStack:2000});
 const room={state};
 if(replay){
  const {style}=replay;
  state.players[0].style=style;
  room.seats=state.players.map(x=>({kind:'bot',style:x.style}));
  room.history=[];
  room.config={sideGame:side?mode:'none'};
  room.study={mode,shared:true,policies:{[style]:{number:1,settings:p}}};
 }
 const policies=state.players.map((x,i)=>{
  if(tournament)x.stack=phase===0?2000:phase===1?300+Math.floor(rand()*600):60+Math.floor(rand()*260);
  else x.stack=side?800+Math.floor(rand()*1400):150+Math.floor(rand()*1050);
  return i?group[Math.floor(rand()*group.length)]:p;
 });
 state.button=Math.floor(rand()*count);
 const original=state.players.map(x=>x.stack),total=original.reduce((a,b)=>a+b,0);
 if(tournament)room.tournament=newTournament(state.initialStack);
 if(side){
  const unitBB=[1,2,5,10,20][Math.floor(rand()*5)];
  const g=state.side=newSideGame({sideGame:mode,unitBB},state);
  const seats=state.players.map((_,i)=>i);
  if(mode==='squid'){
   beginSideGame(state,0,seats);
   // Sample early rounds and the last-two-unmarked decision.
   const marks=Math.floor(rand()*(count-1));
   const unmarked=seats.slice();
   for(let j=0;j<marks;j++){
    const k=Math.floor(rand()*unmarked.length);
    g.fish[unmarked.splice(k,1)[0]]=1;
   }
  }else{
   const rolls=Math.floor(rand()*count);
   const nextSB=(state.button+(count===2?1:2))%count;
   for(let j=rolls;j>0;j--)beginSideGame(state,(nextSB+count-j)%count,seats);
  }
 }
 const limit=tournament?96:side?10:1;
 let changed=false,hands=0,tiers=0,settled=false,win=false;
 while(hands<limit){
  // Compress elapsed time to 2 hands per normal five-minute blind level.
  const handSeed=streamSeed(seed,hands+1);
  const now=hands*LEVEL_MS/2;
  if(tournament)beginTournamentHand(room,now);
  startSimulatedHand(state,shoe(handSeed),rank);
  hands++;
  let street='',raises=0,counts,offset=0,steps=0;
  while(state.status==='playing'){
   if(++steps>128)throw Error('self-play action limit');
   if(street!==state.street){street=state.street;raises=0;counts=state.players.map(()=>0);offset+=1024;}
   const seat=state.turn,target=replay&&seat===0;
   const v=target?replay.observeSeat(room,false,now):botView(state);
   const roll=target?replay.decisionRoll(v):streamSeed(handSeed,offset+seat*128+counts[seat]++)/4294967296;
   const a=target?v.agent.plan:variantChoice(v,mode,policies[seat],roll,raises);
   if(seat===0&&other&&!changed){
    const b=variantChoice(v,mode,other,roll,target?undefined:raises);
    changed=a.type!==b.type||a.amount!==b.amount;
   }
   if(a.type==='raise'||a.type==='allin')raises++;
   if(replay){
    if(target)replay.rememberAction(room,a,a.goal);
    state=room.state=act(state,seat,a);
   }else simulateAction(state,a);
  }
  if(replay)room.history.push({handNo:state.handNo,publicActions:state.publicActions,historyComplete:true,
   dealtCount:state.startStacks.filter(x=>x>0).length,blinds:{big:state.bigBlind},time:now,result:state.result});
  if(state.result.pots.length>1)tiers++;
  if(tournament){
   settleTournament(room,now);
   if(room.tournament.status==='complete')break;
  }else if(side){
   settleSideGame(state);
   settled=state.result.side.settled;
   if(settled||state.players.some(x=>!x.stack))break;
  }else break;
 }
 let score;
 if(tournament){
  const t=room.tournament;
  if(t.status!=='complete')throw Error('unfinished simulated tournament');
  const place=t.placements.find(x=>x.seat===0);
  const rank=place.rank+(t.placements.filter(x=>x.rank===place.rank).length-1)/2;
  win=t.champion===0;
  score=.6*Number(win)+.4*(count-rank)/(count-1);
 }else{
  if(side)refundSideGame(state);
  score=(state.players[0].stack-original[0])/original[0];
 }
 if(state.players.some(x=>x.stack<0)||state.players.reduce((a,x)=>a+x.stack,0)!==total)
  throw Error('self-play settlement mismatch');
 return {score,hands,changed,count,tiers,settled,win,level:room.tournament?.level||0};
}

// Skip a duplicate rollout only if both policies chose identical actions at
// every target decision on the entire trajectory. Such a pair scores zero.
export async function variantPairs(mode,old,next,group,seed,n,replay=null){
 const random=sampler(seed);
 // Yield between complete pairs, without advancing either arm's random stream.
 const batch=mode==='tournament'?(replay?4:128):(replay?16:512);
 let sum=0,squares=0,changed=0,actionChanges=0,bestGain=0,hands=0,settled=0,tiers=0;
 for(let i=0;i<n;i++){
  if(i&&i%batch===0)await new Promise(resolve=>setTimeout(resolve,1));
  const handSeed=Math.floor(random()*4294967296);
  const base=playScenario(mode,old,group,handSeed,i,next,replay);
  if(base.changed)actionChanges++;
  const after=base.changed?playScenario(mode,next,group,handSeed,i,null,replay):base;
  const diff=after.score-base.score;
  bestGain=Math.max(bestGain,diff);
  sum+=diff;squares+=diff*diff;
  if(diff)changed++;
  hands+=base.hands;tiers+=base.tiers;
  if(base.settled||base.level)settled++;
 }
 return {sum,squares,changed,actionChanges,bestGain,hands,settled,tiers};
}
