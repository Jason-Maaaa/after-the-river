// Table-local reducer. Its only durable inputs are the public action stream and a
// bot's own confirmed decision. Hole cards never enter session memory.
import {contextView,publicReads} from './poker-context.js';
import {tournamentView} from './tournament.js';
import {readOpponent,stylePolicy} from './agent-memory.js';
import {estimate,evaluateOptions,streamSeed} from './agent-analysis.js';
import {modeForHand} from './strategy-modes.js';
import {strategyChoice,styleAdjustment,initialPolicy} from './agent-policy.js';
import {chooseBotAction} from './multi-engine.js';

export const AGENT_VERSION='seat-agent-v15';
export const GOALS=['value','protect','pressure','control','realize','reassess'];
const SCHEMA=1;
const emptyBot=()=>({decisions:0,hands:0,line:null,responses:{}});
// Reactions to *this* seat's postflop aggression can differ from the table average.
// Credit the most recent raise only. Forced timeouts are not intentional folds.
function trackResponses(session,actions){
 let street,high=0,aggressor=null;
 const responded=new Set();
 for(const a of actions){
  if(a.street==='preflop')continue;
  if(a.street!==street){street=a.street;high=0;aggressor=null;responded.clear();}
  const raise=['raise','bet','allin'].includes(a.type)&&a.total>high;
  if(!a.automatic&&aggressor&&a.seat!==aggressor.seat&&!responded.has(a.seat)&&
     (raise||a.type==='fold'||a.type==='call'||a.type==='allin')){
   const bot=session.bots[aggressor.seat];
   if(bot){
    const read=bot.responses[a.seat]??={seat:a.seat,postflopBetsFaced:0,foldedToBet:0,calledBet:0,raisedFacingBet:0};
    read.postflopBetsFaced++;
    if(raise)read.raisedFacingBet++;
    else if(a.type==='fold')read.foldedToBet++;
    else read.calledBet++;
   }
   responded.add(a.seat);
  }
  if(raise){high=a.total;aggressor=a;responded.clear();}
 }
}

function learn(session,hand){
 if(!Number.isInteger(hand.handNo)||hand.handNo<=session.through)return;
 session.through=hand.handNo;
 const delta=publicReads([hand],hand.handNo+1,session.bots.length);
 if(!delta.hands)return;
 session.observed++;
 trackResponses(session,hand.publicActions);
 for(const i of session.bots.keys()){
  const bot=session.bots[i];
  if(bot){
   const n=hand.publicActions.filter(a=>a.seat===i).length;
   bot.decisions+=n;
   if(n)bot.hands++;
  }
 }
}

export function ensureAgents(room){
 if(!room.seats.some(x=>x.kind==='bot'))return null;
 let session=room.agents;
 if(session?.schema!==SCHEMA||session.bots.length!==room.seats.length){
  session=room.agents={schema:SCHEMA,through:0,observed:0,
   bots:room.seats.map(s=>s.kind==='bot'?emptyBot():null)};
 }
 const through=room.state.handNo-(room.state.status==='complete'?0:1);
 if(through>session.through&&room.history.length){
  // A new deployment can attach to an old table. Backfill only records still available.
  for(const h of room.history)if(h.result&&h.handNo>session.through&&h.handNo<=through)learn(session,h);
 }
 if(session.handNo!==room.state.handNo||room.state.status!=='playing'){
  session.handNo=room.state.handNo;
  session.ready=null;
  for(const bot of session.bots)if(bot)bot.line=null;
 }
 return session;
}

// One inexpensive event per new decision, including a change of street or a re-raise.
export function markAgentTurn(room,now=Date.now()){
 const session=ensureAgents(room);
 if(!session)return;
 const s=room.state;
 if(s.status!=='playing'||!session.bots[s.turn]){session.ready=null;return;}
 const key=[s.handNo,s.turn,s.street,s.publicActions?.length||0].join('/');
 if(session.ready?.key!==key)session.ready={key,at:now};
}

function signals(room,v,now){
 const session=room.agents,bot=session.bots[v.player];
 const active=v.opponents.filter(x=>!x.folded&&x.stack>0);
 const reads=active.flatMap(({seat})=>readOpponent(room,v,seat,now));
 // A read about an overbet must never turn into a general instruction to bluff.
 const typical=reads.filter(r=>!r.size||r.size==='regular');
 const previous=bot.line;
 const responses=previous?room.state.publicActions.slice(previous.cursor):[];
 const raised=responses.some(a=>a.seat!==v.player&&['raise','bet','allin'].includes(a.type)&&a.total>previous.total);
 // Re-evaluate a previous line when the board or the public price changes.
 const change=!previous?'first_action':previous.street!==v.street?'new_street':raised?'facing_raise':'same_street';
 let focus='baseline';
 if(typical.some(r=>r.pattern==='conflict'))focus='reassess';
 else if(typical.some(r=>['raises_often','frequent_raiser'].includes(r.pattern)))focus='respect_raises';
 else if(typical.some(r=>r.pattern==='calls_often'))focus='value_over_bluffs';
 else if(typical.some(r=>r.pattern==='loose_passive'))focus='consider_isolation';
 else if(active.length===1&&v.opponents.every(x=>x.folded||x.stack>0)&&typical[0]?.pattern==='folds_often')focus='selective_pressure';
 return {observedHands:session.observed,ownHands:bot.hands,focus,reads,change,
  previous:previous&&{street:previous.street,action:previous.action,goal:previous.goal,total:previous.total}};
}

export function decisionRoll(v){
 const cards=[...v.hole,...v.board].reduce((n,c)=>Math.imul(n,53)+c+1,v.handNo*7+v.player);
 return streamSeed(cards,v.publicActions.length)/4294967296;
}

// The model adapter gets a detached allowlisted observation, never the room or another bot's private line.
export function observeSeat(room,trainingFoldBest,now=Date.now()){
 const s=room.state,t=tournamentView(room,now);
 if(room.seats[s.turn]?.kind!=='bot'||s.status!=='playing')throw Error('turn');
 ensureAgents(room);
 const v=contextView({...s,
  tournamentPublic:{mode:t?'tournament':'practice',handLevel:room.handLevel??null,scheduledLevel:t?.level??null,
   nextLevelAt:t?.nextLevelAt??null,serverNow:now,levelDurationMs:t?.levelDurationMs??null,trainingFoldBest}});
 v.agent=signals(room,v,now);
 const policy=stylePolicy(room,v.style);
 // A V29 in-flight hand finishes on the old snapshot. No changing branches mid-hand.
 v.agent.mode=room.study?.mode??(room.study?.shared?undefined:modeForHand(room));
 v.agent.version=policy?.number??1;
 if(v.agent.mode&&v.agent.mode!=='headsUp')v.agent.parameters=policy?.settings||initialPolicy(v.style,v.agent.mode);
 v.agent.global=!!room.study?.shared&&!policy?.legacy;
 const samples=[],equity=estimate(v,samples);
 v.analysis={equity,options:evaluateOptions(v,equity,samples)};
 v.agent.plan=strategyChoice(v,policy,decisionRoll(v));
 if(!v.agent.plan)v.agent.adjustment=styleAdjustment(v.style,policy);
 return structuredClone(v);
}

export function rememberAction(room,action,goal,codes=[]){
 const s=room.state,bot=ensureAgents(room).bots[s.turn];
 const own=s.players[s.turn];
 const inferred=codes.includes('value')?'value':codes.includes('protection')?'protect':
  codes.includes('bluff')?'pressure':action.type==='call'?'realize':action.type==='check'?'control':'reassess';
 bot.line={street:s.street,action:action.type,goal:GOALS.includes(goal)?goal:inferred,
  total:action.amount??(action.type==='allin'?own.bet+own.stack:action.type==='call'?Math.min(own.bet+own.stack,s.currentBet):own.bet),
  cursor:(s.publicActions?.length||0)+1};
}

export function localDecision(v){
 const plan=v.agent.plan;
 if(plan)return {type:plan.type,...(plan.type==='raise'?{amount:plan.amount}:{})};
 return chooseBotAction(v);
}

// Wire format for one seat. Keep every public action, but send labels once in the system message.
export function decisionPacket(v){
 const {position:p,competition:c,publicMetrics:m,madeHand:h,sideGame:g}=v;
 const money=new Map(c.players.map(x=>[x.seat,x.committed]));
 return {
  style:v.style,player:v.player,handNo:v.handNo,street:v.street,pot:v.pot,bigBlind:v.bigBlind,
  hand:v.ownCardsText,board:v.boardText,stack:v.stack,bet:v.bet,committed:money.get(v.player),
  position:{label:p.label,button:p.button,sb:p.smallBlindSeat,bb:p.bigBlindSeat,dealt:p.dealtSeats,
   postflopRelative:p.postflopRelative,pendingResponseOrder:p.pendingResponseOrder,
   streetActionsSoFar:p.streetActionsSoFar,ownActionNumberThisStreet:p.ownActionNumberThisStreet},
  opponents:v.opponents.map(o=>({seat:o.seat,stack:o.stack,bet:o.bet,committed:money.get(o.seat),folded:o.folded})),
  made:h.category==null?undefined:{name:h.name,ranks:h.ranks,bestFive:h.bestFive,playsBoard:h.playsBoard,pairFromBoard:h.pairEntirelyFromBoard},
  draws:v.draws?{straightRanks:v.draws.straightCompletingRanks,flushSuits:v.draws.flushCompletingSuits}:undefined,
  competition:{mode:c.mode,handSmallBlind:c.handSmallBlind,handBigBlind:c.handBigBlind,trainingFoldBest:c.trainingFoldBest,
   ...(c.mode==='tournament'?{level:c.handLevel,nextLevel:c.scheduledNextHandLevel,nextLevelAt:c.nextLevelAt,serverNow:c.serverNow,remaining:c.remainingPlayers}:{})},
  sideGame:g?{kind:g.kind,unit:g.unit,seats:g.seats,reserves:g.reserves,smallBlind:g.smallBlind,
   pool:g.pool,soleWinNet:g.soleWinNet,fish:g.fish,unmarked:g.unmarked,paymentIfLast:g.paymentIfLast}:undefined,
  agent:v.agent,analysis:v.analysis&&{equity:v.analysis.equity,options:v.analysis.options.map(o=>{
   const row=[o.type,o.total??null,o.cost??0,o.ev??o.called??null];
   if(o.breakEven!=null)row.push(o.breakEven);
   if(o.betFold!=null)row.push(o.betFold);
   return row;
  })},
  publicActions:v.publicActions.map(a=>[a.seat,a.street,a.type,a.paid,a.total,a.potBefore,...(a.automatic?['auto']:[])]),
  historyComplete:v.historyComplete,legal:v.legal,publicMetrics:{eligiblePotAfterCall:m.eligiblePotAfterCall,callOddsOnEligiblePot:m.callOddsOnEligiblePot}
 };
}
