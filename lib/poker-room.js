import {modeFor,modeForHand} from './strategy-modes.js';
import {recordScores,scorecard} from './scoreboard.js';
import {openStudy} from './agent-memory.js';
import {decisionEvidence} from './agent-analysis.js';
import {localDecision,observeSeat,rememberAction,markAgentTurn,AGENT_VERSION} from './table-agent.js';
import {agentPerformance,recordAttempt} from './agent-metrics.js';
import {newSideGame,settleSideGame,refundSideGame} from './side-game.js';
import {recordStats} from './player-stats.js';
import {AI_MODELS,requireModel} from './poker-models.js';
import {STYLE_IDS,AGENT_CODES} from './poker-styles.js';
import {BLINDS,LEVEL_MS,newTournament,beginTournamentHand,advanceTournament,settleTournament,tournamentView,resumeLevels} from './tournament.js';
import {visibleDecisions,positionFacts} from './poker-context.js';
import {MAX_RETRIES} from './model-api.js';
import {publicStatus} from './deepseek-poker.js';
import {DEFAULT_STACK,resolveRunout,newGame,parseBlinds,startHand,act,legalActions,settleTrainingFold} from './multi-engine.js';
export const styles=STYLE_IDS;
export function tableConfig(config){
 const {sideGame='none',unitBB=5,humanSeats,aiStyles,dotSeat=false,initialStack=DEFAULT_STACK,mode='practice',aiProvider='rules'}=config;
 const count=humanSeats+aiStyles?.length+Number(dotSeat);
 if(!Number.isInteger(humanSeats)||humanSeats<1||humanSeats>4||!Array.isArray(aiStyles)||!aiStyles.every(s=>styles.includes(s))||typeof dotSeat!=='boolean'||count<2||count>6)throw Error('需要2–6席，真人1–4席，其余为有效AI牌风');
 if(!['practice','tournament'].includes(mode)||!['rules','deepseek'].includes(aiProvider))throw Error('无效的牌桌配置');
 if(!['none','squid','mushroom'].includes(sideGame)||![1,2,5,10,20].includes(unitBB)||mode==='tournament'&&sideGame!=='none')throw Error('附加玩法配置无效');
 const firstLevel=config.firstLevel??1;
 if(!Number.isInteger(firstLevel)||!BLINDS[firstLevel-1])throw Error('级别无效');
 const blind=mode==='tournament'?BLINDS[firstLevel-1].join('/'):config.blind??'5/10';
 return {humanSeats,aiStyles,dotSeat,initialStack,mode,sideGame,unitBB,blind,firstLevel,aiProvider,aiModel:requireModel(config.aiModel)};
}
function botName(styles,i){
 const style=styles[i],n=styles.slice(0,i+1).filter(x=>x===style).length;
 return 'AI '+AGENT_CODES[style]+(n>1?' '+n:'');
}
export function createRoom(owner,name,input){
 const config=tableConfig(input);
 const seats=Array.from({length:config.humanSeats},(_,i)=>({user:i===0?owner:null,kind:'human',name:i===0?name:'等待朋友'}))
  .concat(config.aiStyles.map((style,i)=>({user:null,kind:'bot',name:botName(config.aiStyles,i),style})))
  .concat(config.dotSeat?[{user:null,kind:'dot',name:'聊天 dot'}]:[]);
 const state=newGame({count:seats.length,names:seats.map(s=>s.name),styles:seats.map(s=>s.style||'balanced'),initialStack:config.initialStack,blind:config.blind});
 seats.forEach((seat,i)=>{if(seat.kind==='human'&&!seat.user)state.players[i].stack=state.startStacks[i]=0;});
 if(config.sideGame!=='none')state.side=newSideGame(config,state);
 return {seats,autoDeal:true,tournament:config.mode==='tournament'?{...newTournament(state.initialStack),level:config.firstLevel}:null,config,state,history:[],processed:[],createdAt:Date.now()};
}
export function syncNames(room,profiles){
 const names=new Map(profiles.map(p=>[p.user_id,p.nickname]));
 room.seats.forEach((seat,i)=>{
  if(seat.pending&&names.has(seat.pending.user))seat.pending.name=names.get(seat.pending.user);
  if(seat.kind==='human'&&names.has(seat.user))seat.name=room.state.players[i].name=names.get(seat.user);
 });
}
export function soloTrainingFold(room){return !room.tournament&&room.seats.filter(s=>s.kind==='human').length===1&&room.seats.every(s=>s.kind==='human'||s.kind==='bot')&&room.seats.some(s=>s.kind==='bot');}
export function indexFor(room,user){return room.seats.findIndex(s=>s.kind==='human'&&s.user===user);}
// A tournament continues after the last human folds. Do not spend on bot-only play.
export function botFinal(room){
 if(room.tournament?.status!=='running')return false;
 const s=room.state;
 return room.seats.every((x,i)=>x.kind==='bot'||(s.status==='playing'?s.players[i].folded:!s.players[i].stack));
}
export function tick(room){
 resumeLevels(room.tournament);
 let n=0;
 while(room.state.status==='playing'&&room.seats[room.state.turn]?.kind==='bot'){
  if(room.config.aiProvider==='deepseek'&&!botFinal(room))break;
  if(++n>2048)throw Error('AI行动保护触发，请重新读取牌局');
  const p=room.state.turn,v=observeSeat(room,soloTrainingFold(room)),action=localDecision(v);
  const paid=action.type==='call'?legalActions(room.state,p).callAmount:action.type==='allin'?room.state.players[p].stack:action.type==='raise'?action.amount-room.state.players[p].bet:0;
  room.aiDecisions=[...(room.aiDecisions||[]),{seat:p,street:room.state.street,action,source:'rules',...decisionEvidence(v),codes:[],paid,time:Date.now()}];
  rememberAction(room,action,v.agent.plan?.goal);
  room.state=act(room.state,p,action,room.seats);
 }
 if(room.state.status==='complete'&&!room.history.some(h=>h.handNo===room.state.handNo)){const s=room.state;
 settleSideGame(s);
 for(const [i,seat] of room.seats.entries()){
  if(seat.kind==='human'&&seat.user&&seat.autoShow&&canShow(s,i)){
   s.result.shown??={};
   s.result.shown[i]=true;
  }
 }
 const hand={dealtCount:s.startStacks.filter((n,i)=>n>0&&!s.away?.includes(i)).length,timeCosts:s.handCosts,handNo:s.handNo,button:s.button,board:s.board,seatKinds:room.seats.map(x=>x.kind),publicActions:s.publicActions,historyComplete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200),players:s.players.map(p=>({name:p.name,stack:p.stack,hole:p.hole,folded:p.folded})),result:s.result,log:s.log,aiDecisions:room.aiDecisions||[],time:Date.now(),blinds:{small:s.smallBlind,big:s.bigBlind},tournamentLevel:room.handLevel??null};
 recordStats(room,hand);
 room.autoDeal??=true;
 // A lone, unattended human should not drive another paid hand after timing out.
 const lastHuman=s.publicActions?.findLast(a=>room.seats[a.seat].kind==='human');
 if(lastHuman?.automatic==='expired'&&room.config.aiProvider==='deepseek'&&
    room.seats.filter((x,i)=>x.kind==='human'&&s.players[i].hole.length).length===1)room.autoDeal=false;
 room.history.push(hand);
 recordScores(room,hand);
 // Keep the latest result and prefer the hands players actually participated in.
 while(room.history.length>1&&(room.history.length>100||JSON.stringify(room).length>800000)){
  const botOnly=room.tournament?room.history.findIndex(h=>h!==hand&&
   h.seatKinds?.every((kind,i)=>kind==='bot'||!h.players[i].hole?.length)):-1;
  room.history.splice(Math.max(0,botOnly),1);
 }
 }
 settleTournament(room);armClock(room);
 markAgentTurn(room);
 if(room.tournament&&room.agents?.ready&&room.config.aiProvider==='deepseek')
  room.tournament.holdAt=room.agents.ready.at+MODEL_WAIT_MS;
 if(room.state.status==='complete')syncNextDeal(room,[],Date.now());
 return room;}
function canShow(s,i){
 const me=s.players[i];
 return s.status==='complete'&&s.result&&me?.hole.length===2&&(me.folded||s.result.reason!=='showdown');
}
function visiblePlayers(s,viewer){
 return s.players.map((p,i)=>{
  const shown=s.result?.shown?.[i]===true;
  const hole=i===viewer||shown||s.result?.reason==='showdown'&&!p.folded?p.hole:[];
  return {name:p.name,stack:p.stack,bet:p.bet||0,committed:p.committed||0,folded:!!p.folded,hole,...(shown?{shown}:{})};
 });
}
// Rooms created before configurable stacks always started with 1,000 per seat.
const initialStackOf=room=>room.state.initialStack??1000;
function canRebuy(room,viewer,isOwner,seat){
 if(room.closedAt||room.tournament||room.state.status!=='complete'||room.aiPending||!Number.isInteger(seat)||!room.seats[seat])return false;
 return room.seats[seat].kind==='human'?seat===viewer:isOwner;
}
export function canDeal(room,user,owner,offline){
 if(user===owner)return true;
 // A substitute may only continue an existing free table, never start paid API calls.
 if(!room.state.handNo||!offline.includes(indexFor(room,owner))||(room.tournament&&!room.covering)||
   room.config.aiProvider==='deepseek'&&room.seats.some(s=>s.kind==='bot'))return false;
 return room.seats.find((s,i)=>s.kind==='human'&&s.user&&!s.benched&&!offline.includes(i))?.user===user;
}
function checkHost(room,user,owner){
 if(user!==owner||indexFor(room,user)<0)throw Error('仅房主可以管理座位');
 if(room.closedAt||room.aiPending)throw Error('暂时无法调整座位');
 if(room.tournament&&room.state.handNo)throw Error('锦标赛已锁定席位');
}
// Only trusted profile data may fill an empty human seat.
const guestSeat=(room,id)=>room.seats.findIndex(s=>s.kind==='human'&&(s.user===id||s.pending?.user===id));
const vacant=s=>s?.kind==='human'&&!s.user&&!s.pending;
function seatGuest(room,guest,i=room.seats.findIndex(vacant)){
 if(i<0)return false;
 const seat=room.seats[i],entry={user:guest.user,name:guest.name};
 if(room.state.handNo)seat.pending=entry;
 else{
  Object.assign(seat,entry);
  room.state.players[i].name=entry.name;
  room.state.players[i].stack=room.state.startStacks[i]=initialStackOf(room);
 }
 return true;
}
export function autoSeatGuest(room,guest){
 if(room.closedAt||room.aiPending||(room.tournament&&room.state.handNo))return false;
 if(!guest?.user||guestSeat(room,guest.user)>=0||room.seatHolds?.includes(guest.user))return false;
 return seatGuest(room,guest);
}
export function assignGuest(room,user,owner,guest){
 checkHost(room,user,owner);
 if(!guest?.user||guestSeat(room,guest.user)>=0)throw Error('请重新选择在线旁观者');
 if(!seatGuest(room,guest))throw Error('没有空闲真人席');
 if(room.seatHolds)room.seatHolds=room.seatHolds.filter(id=>id!==guest.user);
 return room;
}
function mayChooseSeat(room,user,from){
 const s=room.state;
 if(!user||room.closedAt||room.seatHolds?.includes(user)||(room.tournament&&s.handNo))return false;
 if(from<0||!s.handNo||room.seats[from].pending)return true;
 // The live hand is not in the counters yet. Never unlock an older seat on incomplete history.
 if(s.players[from].hole.length||room.seats[from].firstHand)return false;
 const stats=room.playerStats?.[from];
 return s.handNo===1||!!stats&&!stats.partial&&stats.hands===0;
}
export function seatChoices(room,user){
 const from=guestSeat(room,user);
 if(!mayChooseSeat(room,user,from)||room.aiPending)return [];
 return room.seats.flatMap((s,i)=>vacant(s)?[i]:[]);
}
export function chooseSeat(room,guest,to){
 if(!Number.isInteger(to)||!guest?.user||room.seats[to]?.kind!=='human')throw Error('请选择空闲真人席');
 const from=guestSeat(room,guest.user);
 if(from===to)return false;
 if(room.aiPending)throw Error('AI 行动结束后可选座');
 if(!mayChooseSeat(room,guest.user,from))throw Error('当前座位已锁定');
 if(!vacant(room.seats[to]))throw Error('座位已被占用，请重新选择');
 if(from<0)return seatGuest(room,guest,to);
 if(room.seats[from].pending){
  room.seats[to].pending=room.seats[from].pending;
  delete room.seats[from].pending;
  return true;
 }
 // Only two never-dealt human positions can swap. Preserve the person's settings and chips.
 const s=room.state;
 for(const list of [room.seats,s.players,s.startStacks,room.playerStats,room.scorecard?.entries]){
  if(list)[list[from],list[to]]=[list[to],list[from]];
 }
 if(s.away)s.away=s.away.map(i=>i===from?to:i===to?from:i);
 if((room.hostSeat??0)===from)room.hostSeat=to;
 return true;
}
function readySeats(room,offline){
 const locked=room.tournament&&room.state.handNo;
 return room.seats.flatMap((s,i)=>{
  if(!locked&&(offline.includes(i)||s.benched))return [];
  if(s.kind==='human'&&!s.user)return s.pending?[i]:[];
  return room.state.players[i].stack>0?[i]:[];
 });
}
export function nextStrategyMode(room,offline=[]){return modeFor(room,readySeats(room,offline).length);}
const BREAK_MS=10000,MODEL_WAIT_MS=20000;
function canAutoDeal(room,offline){
 if(!room.autoDeal||room.closedAt||room.state.status!=='complete'||room.tournament?.status==='complete'||offline.includes(room.hostSeat??0))return false;
 const ready=readySeats(room,offline);
 return ready.length>=2&&(botFinal(room)||ready.some(i=>room.seats[i].kind==='human'&&!offline.includes(i)));
}
function syncNextDeal(room,offline,now){
 const previous=room.nextDealAt;
 if(!canAutoDeal(room,offline))delete room.nextDealAt;
 else if(!previous)room.nextDealAt=now+(room.fastFinishFrom&&botFinal(room)?1000:BREAK_MS);
 return previous!==room.nextDealAt;
}
function agentCounts(room){
 return {version:AGENT_VERSION,mode:room.study?.mode,observedHands:room.agents?.observed??0,
  bots:room.seats.flatMap((x,i)=>x.kind==='bot'?[{seat:i,style:x.style,global:!!room.study?.shared&&!room.study?.policies[x.style]?.legacy,policy:room.study?.policies?.[x.style]?.number??1,hands:room.agents?.bots[i]?.hands??0,decisions:room.agents?.bots[i]?.decisions??0}]:[])};
}
export function project(room,user,code,version,owner,dotMode=false,offline=[],admitted=false,knownHistory=''){if(dotMode&&user!==owner)throw Error('仅房主可连接dot席位');const viewer=dotMode?room.seats.findIndex(s=>s.kind==='dot'):indexFor(room,user);if(viewer<0&&(!admitted||dotMode))throw Error('你还没有加入这个房间');
 const s=room.state,readyCount=readySeats(room,offline).length;
 const tablePoints=viewer>=0&&!dotMode?scorecard(room).entries.map(entry=>entry?.scores??{}):undefined;
 const pointMode=s.handNo?modeForHand(room):nextStrategyMode(room,offline);
 // Only settled hands are cached. Late reveals change the visibility of the newest one.
 const last=room.history.at(-1);
 const historyKey=viewer>=0&&!dotMode?[code,viewer,last?.handNo||0,room.history.length,
  Object.keys(last?.result?.shown||{}).join('.')].join('/'):null;
 const pending=room.aiPending;
 const waitingForHost=room.config.aiProvider==='deepseek'&&s.status==='playing'&&room.seats[s.turn]?.kind==='bot'&&
  Date.now()>=(pending?.retryAt??pending?.until??((room.agents?.ready?.at??0)+MODEL_WAIT_MS));
 const aiProgress=pending&&{attempt:pending.attempt??1,max:MAX_RETRIES+1,startedAt:pending.startedAt??null,
  retryAt:pending.retryAt??null,until:pending.until,reason:publicStatus(pending.reason)};
 const vote=s.vote&&{until:s.vote.until,total:s.vote.seats.length,received:Object.keys(s.vote.choices).length,
  eligible:s.vote.seats.includes(viewer),choice:s.vote.choices[viewer]??null};
 const agent=owner===user&&!dotMode&&room.seats.some(x=>x.kind==='bot')?
  {...(room.finalAgentCounts??agentCounts(room)),performance:agentPerformance(room)}:undefined;
 return {code,version,viewer,vote,agent,tablePoints,pointMode,waitingForHost,coverAllowed:!!room.coverAllowed,covering:!!room.covering,strategyMode:room.study?.mode??nextStrategyMode(room,offline),autoShow:!!room.seats[viewer]?.autoShow,autoDeal:!!room.autoDeal,nextDealAt:room.nextDealAt??null,side:s.side,spectating:viewer<0,openSeats:dotMode?[]:seatChoices(room,user),seatHeld:viewer<0&&!!room.seatHolds?.includes(user),pendingSeat:room.seats.findIndex(x=>x.pending?.user===user),readyCount,canDeal:viewer>=0&&!dotMode&&canDeal(room,user,owner,offline),serverNow:Date.now(),deadline:vote?.until??room.clock?.until??null,timeCardUsed:!!room.clock?.extended,nextBlind:room.nextBlind??null,closed:!!room.closedAt,archived:!!room.closedAt,initialStack:initialStackOf(room),trainingFoldBest:soloTrainingFold(room),tournament:tournamentView(room),botFinal:s.status==='complete'&&botFinal(room),fastFinish:!!room.fastFinishFrom,aiProvider:room.config.aiProvider==='deepseek'?'deepseek':'rules',aiModel:requireModel(room.config.aiModel),aiModels:AI_MODELS,aiStatus:publicStatus(room.aiStatus),aiPending:!!room.aiPending,aiProgress,aiPaused:room.aiPaused?publicStatus(room.aiPaused):null,isOwner:owner===user,waiting:s.status==='idle'&&readyCount<2,seats:room.seats.map((s,i)=>({
 position:room.state.handNo&&room.state.players[i].hole.length===2?positionFacts(room.state,i).label:null,
 kind:s.kind,name:s.name,style:s.style,
 ...(s.kind==='bot'&&room.study?.shared?{agentId:AGENT_CODES[s.style],agentVersion:room.study.policies[s.style]?.number??1,global:!room.study.policies[s.style]?.legacy}:{}),occupied:s.kind!=='human'||!!s.user,
 pendingName:s.pending?.name,benched:!!s.benched,offline:offline.includes(i),sittingOut:room.state.away?.includes(i)??false,
 timeCards:s.timeCards??0,rebuyCount:s.rebuyCount??0,canRebuy:!dotMode&&canRebuy(room,viewer,user===owner,i)
})),state:{smallBlind:s.smallBlind,bigBlind:s.bigBlind,status:s.status,handNo:s.handNo,button:s.button,smallBlindSeat:s.smallBlindSeat,bigBlindSeat:s.bigBlindSeat,turn:s.turn,street:s.street,board:s.board,pot:s.pot,players:visiblePlayers(s,viewer).map((p,i)=>s.status==='complete'&&user===owner&&!dotMode&&room.seats[i]?.kind==='bot'?{...p,hole:[...s.players[i].hole]}:p),result:s.result?{runout:s.result.runout,side:s.result.side,reason:s.result.reason,pot:s.result.pot,net:s.result.net,payouts:s.result.payouts,winner:s.result.winner,winners:s.result.winners,pots:s.result.pots}:null,publicActions:(s.publicActions||[]).map(a=>({seat:a.seat,street:a.street,type:a.type,paid:a.paid,total:a.total,potBefore:a.potBefore,...(a.automatic?{automatic:a.automatic}:{})})),actionHistoryComplete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200),log:viewer<0?[]:s.log,legal:legalActions(s,viewer)},historyKey,history:viewer<0?[]:historyKey&&knownHistory===historyKey?undefined:completedHistory(room,user,owner,100,dotMode)};}
export function completedHistory(room,user,owner,limit=20,dotMode=false){const viewer=dotMode?room.seats.findIndex(s=>s.kind==='dot'):indexFor(room,user);if(viewer<0)throw Error('未加入房间');const reveal=user===owner&&!dotMode;return room.history.filter(h=>h.result&&Number.isInteger(h.handNo)&&h.handNo>=(room.seats[viewer].firstHand??1)&&h.handNo<=room.state.handNo&&(h.handNo!==room.state.handNo||room.state.status==='complete')).slice(-limit).map(h=>{const kinds=Array.isArray(h.seatKinds)&&h.seatKinds.length===h.players.length?h.seatKinds:room.seats.length===h.players.length?room.seats.map(s=>s.kind):[];const players=visiblePlayers(h,viewer).map((p,i)=>reveal&&kinds[i]==='bot'?{...p,hole:h.players[i].hole}:p);return {handNo:h.handNo,timeCosts:h.timeCosts,button:h.button,board:h.board,log:h.log,time:h.time,blinds:h.blinds??null,tournamentLevel:h.tournamentLevel??null,trainingReveal:reveal,seatKinds:kinds.map(k=>['human','bot','dot'].includes(k)?k:'unknown'),publicActions:Array.isArray(h.publicActions)?h.publicActions.map(x=>({seat:x.seat,street:x.street,type:x.type,paid:x.paid,total:x.total,potBefore:x.potBefore,...(x.automatic?{automatic:x.automatic}:{})})):[],historyComplete:h.historyComplete===true,actionHistoryAvailable:Array.isArray(h.publicActions),aiDecisions:visibleDecisions(h,reveal),players,result:{runout:h.result.runout,side:h.result.side,reason:h.result.reason,pot:h.result.pot,net:h.result.net,payouts:h.result.payouts,winner:h.result.winner,winners:h.result.winners,pots:h.result.pots}};});}
export function ownerCompletedHistory(room,user,owner,limit=20){if(user!==owner)throw Error('仅房主可读训练复盘');if(!Number.isInteger(limit)||limit<1||limit>20)throw Error('手数需为1至20');return completedHistory(room,user,owner,limit);}
export function ownerRoomSummary(row,user){if(row.owner!==user)throw Error('仅房主可读房间摘要');const r=JSON.parse(row.payload);return {code:row.code,completedHands:r.history.filter(h=>h.result&&h.handNo<=r.state.handNo&&(h.handNo!==r.state.handNo||r.state.status==='complete')).length,status:r.state.status,updatedAt:row.updatedAt};}
function closeRoom(room){
 const s=room.state;
 if(s.status==='playing'){
  // Voiding a hand is not a showdown. Keep completed history, never reveal the unfinished deal.
  s.players.forEach(p=>{
   p.stack+=p.committed;
   p.bet=0;p.committed=0;p.folded=false;p.hole=[];
  });
  Object.assign(s,{status:'cancelled',turn:null,button:null,smallBlindSeat:null,bigBlindSeat:null,
   pot:0,currentBet:0,board:[],deck:[],burned:[],publicActions:[],log:[],result:null});
  delete s.vote;
  room.aiDecisions=[];
 }
 refundSideGame(s);
 if(room.tournament&&room.tournament.status!=='complete'){
  delete room.tournament.holdAt;
  room.tournament.status='closed';
  room.tournament.nextLevelAt=null;
 }
 if(room.aiPending?.attempt&&!room.aiPending.retryAt)
  recordAttempt(room,requireModel(room.config.aiModel),room.aiPending.attempt,'cancelled',{},Date.now());
 delete room.aiPending;
 delete room.aiPaused;
 if(room.agents)room.finalAgentCounts=agentCounts(room);
 delete room.agents;delete room.study;
 delete room.clock;delete room.nextBlind;delete room.nextDealAt;
 room.closedAt=Date.now();
 return room;
}
// Background timers may be suspended for a minute. Presence never extends a turn.
export const TURN_MS=30000,CARD_COST=10,OFFLINE_MS=90000;

function armClock(room,now=Date.now()){
 const s=room.state;
 if(s.vote)s.vote.until??=now+TURN_MS;
 if(s.status!=='playing'||room.seats[s.turn]?.kind!=='human'){
  delete room.clock;return;
 }
 const key=[s.handNo,s.street,s.turn,s.publicActions?.length||0].join('/');
 if(room.clock?.key!==key)room.clock={key,until:now+TURN_MS};
}
function playHuman(room,p,action,automatic=''){
 const s=room.state;
 if(automatic)s.log.push(`${s.players[p].name}${automatic==='standing'?'暂离':automatic==='offline'?'离线':automatic==='preset'?'已勾选预操作':'超时'}，自动${action.type==='check'?'过牌':'弃牌'}`);
 if(action.type==='fold'&&soloTrainingFold(room))room.state=settleTrainingFold(s,p);
 else room.state=act(s,p,action,room.seats);
 if(automatic)room.state.publicActions.at(-1).automatic=automatic;
 return tick(room);
}
// Only the server decides expiry. A check may bring another disconnected player to act.
export function advanceClock(room,offline=[],now=Date.now(),auto=[],standing=[],hostDisconnected=offline.includes(room.hostSeat??0)&&!standing.includes(room.hostSeat??0)){
 // A V30 hand can already be waiting on a bot when the last human has folded.
 const s=room.state;
 const botTurn=s.status==='playing'&&room.seats[s.turn]?.kind==='bot';
 let changed=false;
 if(!room.closedAt&&s.handNo&&room.tournament?.status!=='complete'&&room.config.aiProvider==='deepseek'&&
    (!room.aiPending||room.aiPending.retryAt||room.aiPending.until<=now)){
  const cover=room.coverAllowed&&hostDisconnected&&
   room.seats.some((x,i)=>x.kind==='human'&&x.user&&!x.benched&&!offline.includes(i));
  if(cover||(botTurn&&botFinal(room))){
   if(room.aiPending?.attempt&&!room.aiPending.retryAt)
    recordAttempt(room,requireModel(room.config.aiModel),room.aiPending.attempt,'expired',{},now);
   delete room.aiPaused;delete room.aiPending;room.aiStatus=null;
   if(cover){room.covering=true;room.config.aiProvider='rules';}
   if(botTurn)tick(room);
   changed=true;
  }else if(botTurn&&room.tournament&&room.tournament.holdAt==null){
   room.tournament.holdAt=(room.agents?.ready?.at??now)+MODEL_WAIT_MS;
   changed=true;
  }
 }
 if(room.state.status==='complete')return syncNextDeal(room,offline,now)||changed;
 if(room.closedAt||room.state.status!=='playing')return false;
 if(room.state.vote){
  if(now<room.state.vote.until)return changed;
  resolveRunout(room.state);
  tick(room);
  return true;
 }
 const before=room.clock;
 armClock(room,now);
 changed||=before!==room.clock;
 while(room.clock){
  const p=room.state.turn,away=offline.includes(p);
  if(!away&&!auto.includes(p)&&room.clock.until>now)break;
  const legal=legalActions(room.state,p);
  if(!legal.check&&!legal.fold)throw Error('没有可用的超时行动');
  playHuman(room,p,{type:legal.check?'check':'fold'},standing.includes(p)?'standing':away?'offline':auto.includes(p)?'preset':'expired');
  if(room.clock)room.clock.until=now+TURN_MS;
  changed=true;
 }
 return changed;
}

function setBlind(room,blind){
 const pair=parseBlinds(blind),s=room.state;
 if(room.aiPending||room.tournament?.status==='complete')throw Error('当前无法调盲');
 if(!room.tournament||!s.handNo){
  if(pair.bigBlind>initialStackOf(room))throw Error('大盲不能超过初始码量');
 }
 if(room.tournament){
  const level=BLINDS.findIndex(b=>b.join('/')===blind)+1;
  if(!level)throw Error('锦标赛只能选择已有级别');
  room.tournament.level=level;
  if(room.tournament.holdAt!=null)room.tournament.holdAt=Math.max(room.tournament.holdAt,Date.now());
  room.tournament.nextLevelAt=s.handNo&&level<BLINDS.length?Date.now()+LEVEL_MS:null;
 }else{
  room.config.blind=blind;
  room.nextBlind=s.handNo&&blind!==s.smallBlind+'/'+s.bigBlind?blind:null;
 }
 if(!s.handNo){
  Object.assign(s,pair,{lastFullRaise:pair.bigBlind});
  if(s.side)s.side.unit=pair.bigBlind*s.side.unitBB;
 }
 return room;
}
export function transition(room,user,owner,input,offline=[]){
 if(room.closedAt)throw Error('牌桌已结束');
 const p=indexFor(room,user);
 if(input.type==='close'){
  if(user!==owner||p<0)throw Error('只有房主可以结束牌桌');
  return closeRoom(room);
 }
 if(p<0)throw Error('请先加入房间');
 if(input.type==='auto_show'){
  if(input.seat!==undefined||typeof input.enabled!=='boolean'||input.handNo!==room.state.handNo||
    room.aiPending||room.tournament?.status==='complete')throw Error('当前不能调整亮牌设置');
  room.seats[p].autoShow=input.enabled;
  return room;
 }
 if(input.type==='show_cards'){
  const s=room.state,hand=room.history.at(-1);
  if(s.handNo!==input.handNo||hand?.handNo!==s.handNo)throw Error('本手亮牌已结束');
  if(input.seat!==undefined||input.mask!==undefined||!canShow(s,p))throw Error('当前不能亮牌');
  // Current state and saved history are separate objects after a database round trip.
  s.result.shown??={};
  s.result.shown[p]=true;
  hand.result.shown={...s.result.shown};
  return room;
 }
 if(input.type==='run_vote'){
  const s=room.state,v=s.vote;
  if(!v||s.handNo!==input.handNo||Date.now()>=v.until)throw Error('本手投票已结束');
  if(!v.seats.includes(p)||v.choices[p]||![1,2].includes(input.count))throw Error('不能提交此选票');
  v.choices[p]=input.count;
  if(v.seats.every(i=>v.choices[i]))resolveRunout(s);
  return tick(room);
 }
 if(input.type==='manage_seat'){
  checkHost(room,user,owner);
  const {seat:i,enabled}=input,seat=room.seats[i];
  if(!Number.isInteger(i)||i===p||seat?.kind!=='human'||typeof enabled!=='boolean')throw Error('无效的真人席');
  if(seat.pending&&!enabled){
   // A refresh must not immediately undo a host's cancellation.
   (room.seatHolds??=[]).push(seat.pending.user);
   delete seat.pending;
  }
  else if(seat.user)seat.benched=!enabled;
  else throw Error('无效的真人席');
  return room;
 }
 if(input.type==='blinds'){
  if(user!==owner)throw Error('仅房主能调盲');
  return setBlind(room,input.blind);
 }
 if(input.type==='time_card'){
  const s=room.state;
  if(!room.clock||s.status!=='playing'||s.turn!==p||s.handNo!==input.handNo||s.street!==input.street||Date.now()>=room.clock.until)throw Error('本次行动已结束');
  if(room.clock.extended)throw Error('每次行动限用一张加时卡');
  if(s.players[p].stack<=CARD_COST)throw Error('使用后至少需保留 1 码');
  s.players[p].stack-=CARD_COST;
  s.handCosts??=s.players.map(()=>0);
  s.handCosts[p]+=CARD_COST;
  room.seats[p].timeCards=(room.seats[p].timeCards||0)+1;
  room.clock.extended=true;
  room.clock.until+=TURN_MS;
  s.log.push(`${s.players[p].name} 使用加时卡，延长 30 秒，另扣 10 码`);
  return room;
 }
 if(input.type==='rebuy'){
  const {seat,handNo}=input;
  if(handNo!==room.state.handNo||!canRebuy(room,p,user===owner,seat))throw Error('当前不能为该座位补码');
  const amount=initialStackOf(room);
  if(!Number.isSafeInteger(room.state.players.reduce((sum,x)=>sum+x.stack,amount)))throw Error('桌上筹码已达上限');
  room.state.players[seat].stack+=amount;
  const target=room.seats[seat];
  target.rebuyCount=(target.rebuyCount??0)+1;
  return room;
 }
 if(input.type==='retry_ai'){if(user!==owner||!room.aiPaused||room.aiPending||room.config.aiProvider!=='deepseek')throw Error('当前不能重试');delete room.aiPaused;room.aiStatus=null;return room;}
 if(input.type==='offline_cover'){
  if(user!==owner||typeof input.enabled!=='boolean'||room.aiPending||room.tournament?.status==='complete'||
     !room.seats.some(x=>x.kind==='bot')||!room.seats.slice(1).some(x=>x.kind==='human'))throw Error('不能切换');
  room.coverAllowed=input.enabled;
  if(!input.enabled)delete room.covering;
  return room;
 }
 if(input.type==='ai_mode'||input.type==='resume_rules'){
  const resume=input.type==='resume_rules',provider=resume?'rules':input.provider;
  const stopWaiting=resume&&input.stopWaiting===true&&!!room.aiPending;
  if(user!==owner||(room.aiPending&&!stopWaiting)||room.tournament?.status==='complete'||!room.seats.some(s=>s.kind==='bot')||
    (resume&&!room.aiPaused&&!stopWaiting)||!['deepseek','rules'].includes(provider))throw Error('不能切换');
  room.config.aiModel=requireModel(resume||input.aiModel===undefined?room.config.aiModel:input.aiModel);
  if(stopWaiting){
   if(room.aiPending.attempt&&!room.aiPending.retryAt)
    recordAttempt(room,room.config.aiModel,room.aiPending.attempt,'cancelled',{},Date.now());
   delete room.aiPending;
  }
  room.config.aiProvider=provider;
  delete room.covering;
  delete room.aiPaused;
  room.aiStatus=null;
  // A local bot already on turn needs to act here. Only remote bots have a separate ai_tick.
  return provider==='rules'&&room.state.status==='playing'&&room.seats[room.state.turn]?.kind==='bot'?tick(room):room;
 }
 if(input.type==='advance_blinds'){if(user!==owner||room.aiPending)throw Error('只有房主可升盲，请等待AI行动完成');advanceTournament(room);return room;}
 if(input.type==='fast_finish'){
  if(user!==owner||room.fastFinishFrom||room.state.status!=='complete'||input.handNo!==room.state.handNo||
    !botFinal(room)||room.aiPending||offline.includes(p))throw Error('当前无法快速完赛');
  room.autoDeal=true;
  room.fastFinishFrom=room.state.handNo;
  room.nextDealAt=Date.now()+1000;
  return room;
 }
 if(input.type==='auto_deal'){
  if(user!==owner||room.aiPending||typeof input.enabled!=='boolean'||room.tournament?.status==='complete')throw Error('当前不能调整自动发牌');
  room.autoDeal=input.enabled;
  delete room.fastFinishFrom;
  syncNextDeal(room,offline,Date.now());
  return room;
 }
 if(input.type==='deal'){
  if(!canDeal(room,user,owner,offline))throw Error('当前不能发牌');
  if(input.automatic&&(user!==owner||input.handNo!==room.state.handNo||!canAutoDeal(room,offline)||
     !room.nextDealAt||Date.now()<room.nextDealAt))throw Error('自动发牌条件已变化');
  if(room.state.status==='playing')throw Error('当前一手尚未结束');
  const ready=readySeats(room,offline);
  if(ready.length<2)throw Error('至少两席在线且有筹码才能发牌');
  if(room.tournament&&!room.state.handNo&&!ready.includes(indexFor(room,owner)))throw Error('请先回座');
  room.seats.forEach((seat,i)=>{
   if(seat.kind!=='human')return;
   const player=room.state.players[i];
   if(seat.pending&&ready.includes(i)){
    Object.assign(seat,seat.pending,{firstHand:room.state.handNo+1});
    delete seat.pending;
    player.name=seat.name;
    player.stack=initialStackOf(room);
   }
   if(room.tournament&&!room.state.handNo&&!ready.includes(i)){
    room.seats[i]={kind:'human',user:null,name:'等待朋友'};
    player.name='等待朋友';
   }
   // Older waiting rooms pre-funded empty seats.
   if(!room.seats[i].user)player.stack=0;
  });
  // Old tables keep the names in completed histories. Adopt fixed bot IDs at the next deal.
  const bots=[];
  room.seats.forEach((seat,i)=>{
   if(seat.kind!=='bot')return;
   bots.push(seat.style);
   seat.name=room.state.players[i].name=botName(bots,bots.length-1);
  });
  beginTournamentHand(room);
  const state=room.nextBlind?{...room.state,...parseBlinds(room.nextBlind)}:room.state;
  const away=room.tournament?[]:room.seats.flatMap((seat,i)=>seat.benched||offline.includes(i)?[i]:[]);
  room.state=startHand(state,away,room.seats);
  openStudy(room);
  delete room.nextDealAt;delete room.nextBlind;room.aiDecisions=[];
  return tick(room);
 }
 if(input.type==='action'){
  if(room.state.status!=='playing'||room.state.handNo!==input.handNo||room.state.street!==input.street||room.state.turn!==p||room.clock&&Date.now()>=room.clock.until)throw Error('牌局已变化或本次行动已结束');
  return playHuman(room,p,input.action);
 }
 throw Error('未知请求');}

export function actAsDot(room,user,owner,input){if(user!==owner)throw Error('仅房主可连接dot席位');const p=room.seats.findIndex(s=>s.kind==='dot');if(p<0||room.state.status!=='playing'||room.state.turn!==p||room.state.handNo!==input.handNo||room.state.street!==input.street)throw Error('当前不轮到dot或局面已变化');room.state=act(room.state,p,input.action,room.seats);return tick(room);}
