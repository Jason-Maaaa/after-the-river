import {MODES} from './strategy-modes.js';
import {AI_MODELS,DEFAULT_MODEL} from './poker-models.js';
import {botView,cardText,evaluate7} from './multi-engine.js';
export const DIAGNOSTICS=['input_limit','response_size','response_shape','response_json','action_json','action_schema','action_legality','transport'];
export function safeDiagnostic(x){return DIAGNOSTICS.includes(x)?x:null;}
export const REASONS={bluff:'选择以让对手弃牌为目标的下注路线',pot_odds:'权衡跟注成本与当前底池赔率',position:'考虑相对按钮的位置及行动顺序',pressure:'评估本街已公开的下注压力',pot_control:'控制继续投入与底池规模',value:'选择价值下注路线',protection:'用下注减少对手免费看牌的机会',discipline:'在继续投入前优先约束风险',free_card:'利用无需追加筹码的看牌机会',sizing:'按底池与有效筹码选择尺度'};
export function madeHandFacts(hole,board){const counts=new Map();for(const c of board)counts.set(c%13+2,(counts.get(c%13+2)||0)+1);const pairedBoardRanks=[...counts].filter(([,n])=>n>=2).map(([r])=>r).sort((a,b)=>b-a);const base={meaning:'Exact current visible-card classification, NOT equity, opponent range or win probability; ranks 2..14 (Ace=14)',pairedBoardRanks,pocketPair:hole.length===2&&hole[0]%13===hole[1]%13,holeMatchesBoardRanks:[...new Set(hole.map(c=>c%13+2).filter(r=>counts.has(r)))]};if(hole.length+board.length<5)return {...base,category:null};const best=evaluate7([...hole,...board]),publicBest=board.length===5?evaluate7(board):null;return {...base,category:best.category,name:best.name,ranks:best.ranks,bestFive:best.cards.map(cardText),holeCardsUsedInThisBestFive:best.cards.filter(c=>hole.includes(c)).length,bestFiveNote:'One best combination; tied alternatives may use different hole cards',pairEntirelyFromBoard:best.category===1&&(counts.get(best.ranks[0])||0)>=2,boardOnlyCategory:publicBest?.category??null,playsBoard:publicBest?publicBest.score===best.score:null};}
// Public position facts only: never inspect hole cards to infer participation.
export function positionFacts(s,p=s.turn){
 const n=s.players.length, order=(after,predicate)=>Array.from({length:n},(_,i)=>(after+1+i)%n).filter(i=>predicate(s.players[i],i));
 const dealt=s.players.map((x,i)=>i).filter(i=>!s.away?.includes(i)&&(s.startStacks?.[i]??s.players[i].stack+s.players[i].committed)>0);
 const playable=x=>!x.folded&&x.stack>0;
 const clockwise=order(s.button,(_,i)=>dealt.includes(i)),preflop=order(s.bigBlindSeat??s.button,(_,i)=>dealt.includes(i));
 const available=order(s.street==='preflop'?(s.bigBlindSeat??s.button):s.button,playable);
 const postflop=order(s.button,playable),pi=postflop.indexOf(p);
 let label='seat-relative';
 if(p===s.button&&p===s.smallBlindSeat)label='BTN/SB';else if(p===s.smallBlindSeat)label='SB';else if(p===s.bigBlindSeat)label='BB';else if(p===s.button)label='BTN';
 else if(dealt.includes(s.button)){const nonblind=preflop.filter(i=>i!==s.smallBlindSeat&&i!==s.bigBlindSeat&&i!==s.button);const names={1:['CO'],2:['UTG','CO'],3:['UTG','HJ','CO']}[nonblind.length];label=names?.[nonblind.indexOf(p)]??label;}
 const actions=(s.publicActions||[]).filter(x=>x.street===s.street),rawMeta=s.streetActionCounts?.[s.street],meta=rawMeta?.complete?rawMeta:null;
 const complete=s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200);
 return {seat:p,label,button:s.button,smallBlindSeat:s.smallBlindSeat,bigBlindSeat:s.bigBlindSeat,dealtSeats:dealt,deadButton:!dealt.includes(s.button),preflopOrder:preflop,postflopOrder:clockwise,street:s.street,streetLabel:({preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌'})[s.street],streetNumber:({preflop:1,flop:2,turn:3,river:4})[s.street],currentStreetEligibleOrder:available,currentActor:s.turn,pendingResponseOrder:s.status==='playing'?[s.turn,...order(s.turn,playable)].filter((i,j,a)=>a.indexOf(i)===j&&s.pending[i]&&playable(s.players[i])):[],postflopRelative:pi<0?'not_actionable':postflop.length<2?'no_actionable_opponent':pi===postflop.length-1?'in_position':pi===0?'out_of_position':'between_opponents',streetActionsSoFar:meta?.total??(complete?actions.length:null),ownActionNumberThisStreet:meta?(meta.bySeat[p]||0)+1:complete?actions.filter(x=>x.seat===p).length+1:null,orderMeaning:'Seat indexes are zero-based. Eligible order excludes folded/all-in seats. Pending responses may change after raises; this is not a guaranteed future action sequence. Action number counts own decisions in this street, not a betting round.'};
}
export function competitionFacts(s){const t=s.tournamentPublic,bb=s.bigBlind,hero=s.players[s.turn];return {mode:t?.mode==='tournament'?'tournament':'practice',handSmallBlind:s.smallBlind,handBigBlind:bb,handLevel:t?.handLevel??null,scheduledNextHandLevel:t?.scheduledLevel??null,nextLevelAt:t?.nextLevelAt??null,serverNow:t?.serverNow??null,levelDurationMs:t?.levelDurationMs??null,remainingPlayers:s.players.filter((p,i)=>!s.away?.includes(i)&&(s.startStacks?.[i]??p.stack+p.committed)>0).length,players:s.players.map((p,i)=>({seat:i,stack:p.stack,stackBB:p.stack/bb,committed:p.committed,folded:p.folded,allIn:!p.folded&&p.stack===0,effectiveStackBB:i===s.turn?null:Math.min(hero.stack,p.stack)/bb})),noPrizeSchedule:true,trainingFoldBest:!!t?.trainingFoldBest,note:'BB units use the current hand big blind, not the scheduled next level. No real-money prize schedule or exact ICM calculation is supplied.'};}
// Count only decisions a seat actually faced. Training hands can end before every seat acts.
export function publicReads(history,currentHand,seatCount){
 const seats=Array.from({length:seatCount},(_,seat)=>({seat,preflopHandsActed:0,enteredVoluntarily:0,raisedPreflop:0,postflopBetsFaced:0,foldedToBet:0,calledBet:0,raisedFacingBet:0}));
 let hands=0;
 for(const h of (history||[]).slice(-24)){
  if(!Number.isInteger(h.handNo)||h.handNo>=currentHand||!h.historyComplete||!Array.isArray(h.publicActions)||!(h.blinds?.big>0))continue;
  hands++;
  const acted=new Set(),entered=new Set(),raised=new Set();
  let street=null,high=0,totals=[];
  for(const a of h.publicActions){
   const seat=seats[a.seat];if(!seat)continue;
   if(a.street!==street){street=a.street;high=street==='preflop'?h.blinds.big:0;totals=[];}
   const increases=(a.type==='raise'||a.type==='bet'||a.type==='allin')&&a.total>high;
   if(a.automatic)continue;
   if(street==='preflop'){
    acted.add(a.seat);if(a.paid>0)entered.add(a.seat);if(increases)raised.add(a.seat);
   }else if(high>(totals[a.seat]||0)){
    seat.postflopBetsFaced++;
    if(a.type==='fold')seat.foldedToBet++;
    else if(increases)seat.raisedFacingBet++;
    else seat.calledBet++;
   }
   totals[a.seat]=a.total;high=Math.max(high,a.total);
  }
  for(const i of acted)seats[i].preflopHandsActed++;
  for(const i of entered)seats[i].enteredVoluntarily++;
  for(const i of raised)seats[i].raisedPreflop++;
 }
 return {hands,seats};
}

function straightHigh(ranks){
 const values=new Set(ranks);if(values.has(14))values.add(1);
 for(let high=14;high>=5;high--)if([0,1,2,3,4].every(d=>values.has(high-d)))return high;
 return 0;
}

export function directDraws(hole,board){
 if(board.length!==3&&board.length!==4)return null;
 const cards=[...hole,...board],ranks=cards.map(c=>2+c%13),publicRanks=board.map(c=>2+c%13);
 const straightRanks=[];
 if(!straightHigh(ranks)){
  for(let r=2;r<=14;r++){
   if(straightHigh([...ranks,r])>straightHigh([...publicRanks,r]))straightRanks.push(r);
  }
 }
 const suits=['♠','♥','♦','♣'];
 return {straightCompletingRanks:straightRanks,
  flushCompletingSuits:suits.filter((_,i)=>cards.filter(c=>Math.floor(c/13)===i).length===4&&hole.some(c=>Math.floor(c/13)===i)),
  meaning:'Next-card completions using a hole card; not necessarily winning outs. Shared board-only completions excluded.'};
}

export function contextView(s){
 const v=botView(s),live=v.opponents.filter(p=>!p.folded),call=v.legal.callAmount;
 const eligible=v.eligiblePotAfterCall;
 return {...v,ownCardsText:v.hole.map(cardText),madeHand:madeHandFacts(v.hole,v.board),draws:directDraws(v.hole,v.board),boardText:v.board.map(cardText),
  position:positionFacts(s),recentPublicReads:s.recentPublicReads??{hands:0,seats:[]},
  publicMetrics:{potOdds:call/Math.max(1,v.pot+call),potOddsMeaning:'Total-pot price only; use callOddsOnEligiblePot for capped contributions',
   eligiblePotAfterCall:eligible,callOddsOnEligiblePot:eligible>0?call/eligible:null,
   effectiveStacks:live.map(p=>({seat:p.seat,chips:Math.min(v.stack,p.stack),effectiveBBAtStreetStart:Math.min(v.stack+v.bet,p.stack+p.bet)/s.bigBlind})),bigBlind:s.bigBlind},
  competition:competitionFacts(s),publicActions:(s.publicActions||[]).map(x=>({seat:x.seat,street:x.street,type:x.type,paid:x.paid,total:x.total,potBefore:x.potBefore,...(x.automatic?{automatic:true}:{})})),historyTruncated:s.publicHistoryVersion!==2&&(s.publicActions||[]).length>=200,historyAvailable:Array.isArray(s.publicActions),historyComplete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200)};
}
export function parseExplanation(v,state){const aggressive=v?.type==='raise'||v?.type==='allin'&&state&&(state.legal?state.stack>state.legal.toCall:state.players[state.turn].bet+state.players[state.turn].stack>state.currentBet);const codes=Array.isArray(v?.reasonCodes)?[...new Set(v.reasonCodes.filter(x=>typeof x==='string'&&Object.hasOwn(REASONS,x)&&(!['value','protection','bluff'].includes(x)||aggressive)&&(x!=='free_card'||v.type==='check')))].slice(0,3):[];return {codes};}
function ruleExplanation(d){const n=Number.isSafeInteger(d.paid)&&d.paid>=0?d.paid:null;return ({check:'规则AI无需追加筹码，选择过牌',fold:'规则AI选择弃牌，不再投入',call:n===null?'规则AI选择跟注':`规则AI跟注，补入 ${n} 积分`,raise:Number.isSafeInteger(d.action.amount)?`规则AI加注至本轮总额 ${d.action.amount}`:'规则AI选择加注',allin:n===null?'规则AI选择全下':`规则AI选择全下，投入余下 ${n} 积分`})[d.action.type]||'本地规则行动，无模型理由';}
function reviewNumbers(d){
 const e=d.estimate;
 if(!Array.isArray(e)||!Number.isSafeInteger(e[0])||!Number.isFinite(e[1])||!Array.isArray(e[3]))return {};
 return {estimate:[e[0],e[1],Number.isFinite(e[2])?e[2]:null,e[3].slice(0,4).filter(a=>Array.isArray(a)&&Number.isSafeInteger(a[0])).map(a=>[a[0],Number.isFinite(a[1])?a[1]:null,Number.isFinite(a[2])?a[2]:null])]};
}
export function visibleDecisions(h,owner=false){return (h.aiDecisions||[]).map(d=>({seat:d.seat,street:d.street,action:{type:d.action.type,...(Number.isSafeInteger(d.action.amount)?{amount:d.action.amount}:{})},source:d.source==='deepseek'?'deepseek':'rules',...(d.attempts?{attempts:d.attempts,elapsedMs:d.elapsedMs}:{}),model:d.source==='deepseek'?(d.model===undefined?DEFAULT_MODEL:AI_MODELS.find(m=>m.id===d.model)?.id??null):null,...(owner&&Number.isSafeInteger(d.policy)?{policy:d.policy,mode:MODES.includes(d.mode)?d.mode:undefined,global:d.global===true,...reviewNumbers(d)}:{}),version:Number.isInteger(d.version)?d.version:null,promptVersion:['public-context-v2','public-context-v3','public-context-v4','public-context-v5','public-context-v6','public-context-v7','public-context-v8','public-context-v9','public-context-v10-side','seat-agent-v11','seat-agent-v12','seat-agent-v13','seat-agent-v14','seat-agent-v15'].includes(d.promptVersion)?d.promptVersion:null,invalidStage:safeDiagnostic(d.invalidStage),time:d.time,explanation:d.source==='rules'?ruleExplanation(d):d.source==='deepseek'?(d.codes||[]).filter(x=>Object.hasOwn(REASONS,x)).map(x=>REASONS[x]).join('；')||'模型未提供有效策略标签':({timeout:'模型超时，使用规则行动',quota:'每日限额已达，使用规则行动',expired:'请求等待超时，使用规则行动',invalid:'模型回复无效，使用规则行动',unavailable:'模型服务不可用，使用规则行动'}[d.source]||'本地规则行动，无模型理由'),disclaimer:d.source==='deepseek'?'模型生成策略说明，非内部推理；隐牌保护后的摘要，可能不准确':d.source==='rules'?'本地规则行动，无模型理由':'规则降级说明，不是模型理由'}));}
