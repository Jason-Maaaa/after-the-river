import {recordStats} from './player-stats.js';
import {AI_MODELS,requireModel} from './poker-models.js';
import {STYLE_IDS} from './poker-styles.js';
import {BLINDS,LEVEL_MS,newTournament,beginTournamentHand,advanceTournament,settleTournament,tournamentView} from './tournament.js';
import {visibleDecisions} from './poker-context.js';
import {publicStatus} from './deepseek-poker.js';
import {newGame,parseBlinds,startHand,act,legalActions,botView,chooseBotAction,settleTrainingFold} from './multi-engine.js';
export const styles=STYLE_IDS;
export function tableConfig(config){
 const {humanSeats,aiStyles,dotSeat=false,initialStack=2000,mode='practice',aiProvider='rules'}=config;
 const count=humanSeats+aiStyles?.length+Number(dotSeat);
 if(!Number.isInteger(humanSeats)||humanSeats<1||humanSeats>4||!Array.isArray(aiStyles)||!aiStyles.every(s=>styles.includes(s))||typeof dotSeat!=='boolean'||count<2||count>6)throw Error('需要2–6席，真人1–4席，其余为有效AI牌风');
 if(!['practice','tournament'].includes(mode)||!['rules','deepseek'].includes(aiProvider))throw Error('无效的牌桌配置');
 const firstLevel=config.firstLevel??1;
 if(!Number.isInteger(firstLevel)||!BLINDS[firstLevel-1])throw Error('级别无效');
 const blind=mode==='tournament'?BLINDS[firstLevel-1].join('/'):config.blind??'5/10';
 return {humanSeats,aiStyles,dotSeat,initialStack,mode,blind,firstLevel,aiProvider,aiModel:requireModel(config.aiModel)};
}
export function createRoom(owner,name,input){
 const config=tableConfig(input);
 const seats=Array.from({length:config.humanSeats},(_,i)=>({user:i===0?owner:null,kind:'human',name:i===0?name:'等待朋友'}))
  .concat(config.aiStyles.map((style,i)=>({user:null,kind:'bot',name:`AI ${i+1}`,style})))
  .concat(config.dotSeat?[{user:null,kind:'dot',name:'聊天 dot'}]:[]);
 const state=newGame({count:seats.length,names:seats.map(s=>s.name),styles:seats.map(s=>s.style||'balanced'),initialStack:config.initialStack,blind:config.blind});
 return {seats,tournament:config.mode==='tournament'?{...newTournament(state.initialStack),level:config.firstLevel}:null,config,state,history:[],processed:[],createdAt:Date.now()};
}
export function syncNames(room,profiles){
 const names=new Map(profiles.map(p=>[p.user_id,p.nickname]));
 room.seats.forEach((seat,i)=>{
  if(seat.kind==='human'&&names.has(seat.user))seat.name=room.state.players[i].name=names.get(seat.user);
 });
}
export function soloTrainingFold(room){return room.seats.filter(s=>s.kind==='human').length===1&&room.seats.every(s=>s.kind==='human'||s.kind==='bot')&&room.seats.some(s=>s.kind==='bot');}
export function indexFor(room,user){return room.seats.findIndex(s=>s.kind==='human'&&s.user===user);}
export function tick(room){let n=0;while(room.state.status==='playing'&&room.seats[room.state.turn]?.kind==='bot'){if(room.config.aiProvider==='deepseek')break;if(++n>2048)throw Error('AI行动保护触发，请重新读取牌局');const p=room.state.turn,action=chooseBotAction(botView(room.state,p),room.seats[p].style);room.aiDecisions=[...(room.aiDecisions||[]),{seat:p,street:room.state.street,action,source:'rules',codes:[],paid:action.type==='call'?legalActions(room.state,p).callAmount:action.type==='allin'?room.state.players[p].stack:action.type==='raise'?action.amount-room.state.players[p].bet:0,time:Date.now()}];room.state=act(room.state,p,action);}if(room.state.status==='complete'&&!room.history.some(h=>h.handNo===room.state.handNo)){const s=room.state;
 const hand={timeCosts:s.handCosts,handNo:s.handNo,button:s.button,board:s.board,seatKinds:room.seats.map(x=>x.kind),publicActions:s.publicActions,historyComplete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200),players:s.players.map(p=>({name:p.name,stack:p.stack,hole:p.hole,folded:p.folded})),result:s.result,log:s.log,aiDecisions:room.aiDecisions||[],time:Date.now(),blinds:{small:s.smallBlind,big:s.bigBlind},tournamentLevel:room.handLevel??null};
 recordStats(room,hand);
 room.history.push(hand);
 room.history=room.history.slice(-100);while(room.history.length>1&&JSON.stringify(room).length>800000)room.history.shift();}settleTournament(room);armClock(room);return room;}
function visiblePlayers(s,viewer){return s.players.map((p,i)=>({name:p.name,stack:p.stack,bet:p.bet||0,committed:p.committed||0,folded:!!p.folded,hole:i===viewer||s.result?.reason==='showdown'&&!p.folded?p.hole:[]}));}
// Rooms created before configurable stacks always started with 1,000 per seat.
const initialStackOf=room=>room.state.initialStack??1000;
function canRebuy(room,viewer,isOwner,seat){
 if(room.closedAt||room.tournament||room.state.status!=='complete'||room.aiPending||!Number.isInteger(seat)||!room.seats[seat])return false;
 return room.seats[seat].kind==='human'?seat===viewer:isOwner;
}
export function canDeal(room,user,owner,offline){
 if(user===owner)return true;
 // A substitute may only continue an existing free table, never start paid API calls.
 if(!room.state.handNo||!offline.includes(indexFor(room,owner))||room.tournament||
   room.config.aiProvider==='deepseek'&&room.seats.some(s=>s.kind==='bot'))return false;
 return room.seats.find((s,i)=>s.kind==='human'&&s.user&&!offline.includes(i))?.user===user;
}
export function project(room,user,code,version,owner,dotMode=false,offline=[]){if(dotMode&&user!==owner)throw Error('仅房主可连接dot席位');const viewer=dotMode?room.seats.findIndex(s=>s.kind==='dot'):indexFor(room,user);if(viewer<0)throw Error('你还没有加入这个房间');const s=room.state;return {code,version,viewer,canDeal:!dotMode&&canDeal(room,user,owner,offline),serverNow:Date.now(),deadline:room.clock?.until??null,nextBlind:room.nextBlind??null,closed:!!room.closedAt,archived:!!room.closedAt,initialStack:initialStackOf(room),trainingFoldBest:soloTrainingFold(room),tournament:tournamentView(room),aiProvider:room.config.aiProvider==='deepseek'?'deepseek':'rules',aiModel:requireModel(room.config.aiModel),aiModels:AI_MODELS,aiStatus:publicStatus(room.aiStatus),aiPending:!!room.aiPending,aiPaused:room.aiPaused?publicStatus(room.aiPaused):null,isOwner:owner===user,waiting:room.seats.some(s=>s.kind==='human'&&!s.user),seats:room.seats.map((s,i)=>({
 kind:s.kind,name:s.name,style:s.style,occupied:s.kind!=='human'||!!s.user,
 offline:offline.includes(i),sittingOut:room.state.away?.includes(i)??false,
 timeCards:s.timeCards??0,rebuyCount:s.rebuyCount??0,canRebuy:!dotMode&&canRebuy(room,viewer,user===owner,i)
})),state:{smallBlind:s.smallBlind,bigBlind:s.bigBlind,status:s.status,handNo:s.handNo,button:s.button,smallBlindSeat:s.smallBlindSeat,bigBlindSeat:s.bigBlindSeat,turn:s.turn,street:s.street,board:s.board,pot:s.pot,players:visiblePlayers(s,viewer).map((p,i)=>s.status==='complete'&&user===owner&&!dotMode&&room.seats[i]?.kind==='bot'?{...p,hole:[...s.players[i].hole]}:p),result:s.result?{reason:s.result.reason,pot:s.result.pot,net:s.result.net,payouts:s.result.payouts,winner:s.result.winner,winners:s.result.winners,pots:s.result.pots}:null,publicActions:(s.publicActions||[]).map(a=>({seat:a.seat,street:a.street,type:a.type,paid:a.paid,total:a.total,potBefore:a.potBefore,...(a.automatic?{automatic:a.automatic}:{})})),actionHistoryComplete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200),log:s.log,legal:legalActions(s,viewer)},history:completedHistory(room,user,owner,100,dotMode)};}
export function completedHistory(room,user,owner,limit=20,dotMode=false){const viewer=dotMode?room.seats.findIndex(s=>s.kind==='dot'):indexFor(room,user);if(viewer<0)throw Error('未加入房间');const reveal=user===owner&&!dotMode;return room.history.filter(h=>h.result&&Number.isInteger(h.handNo)&&h.handNo<=room.state.handNo&&(h.handNo!==room.state.handNo||room.state.status==='complete')).slice(-limit).map(h=>{const kinds=Array.isArray(h.seatKinds)&&h.seatKinds.length===h.players.length?h.seatKinds:room.seats.length===h.players.length?room.seats.map(s=>s.kind):[];const players=visiblePlayers(h,viewer).map((p,i)=>reveal&&kinds[i]==='bot'?{...p,hole:h.players[i].hole}:p);return {handNo:h.handNo,timeCosts:h.timeCosts,button:h.button,board:h.board,log:h.log,time:h.time,blinds:h.blinds??null,tournamentLevel:h.tournamentLevel??null,trainingReveal:reveal,seatKinds:kinds.map(k=>['human','bot','dot'].includes(k)?k:'unknown'),publicActions:Array.isArray(h.publicActions)?h.publicActions.map(x=>({seat:x.seat,street:x.street,type:x.type,paid:x.paid,total:x.total,potBefore:x.potBefore,...(x.automatic?{automatic:x.automatic}:{})})):[],historyComplete:h.historyComplete===true,actionHistoryAvailable:Array.isArray(h.publicActions),aiDecisions:visibleDecisions(h),players,result:{reason:h.result.reason,pot:h.result.pot,net:h.result.net,payouts:h.result.payouts,winner:h.result.winner,winners:h.result.winners,pots:h.result.pots}};});}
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
  room.aiDecisions=[];
 }
 if(room.tournament&&room.tournament.status!=='complete'){
  room.tournament.status='closed';
  room.tournament.nextLevelAt=null;
 }
 delete room.aiPending;
 delete room.aiPaused;
 delete room.clock;delete room.nextBlind;
 room.closedAt=Date.now();
 return room;
}
export const TURN_MS=30000,CARD_COST=10,OFFLINE_MS=15000;

function armClock(room,now=Date.now()){
 const s=room.state;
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
 else room.state=act(s,p,action);
 if(automatic)room.state.publicActions.at(-1).automatic=automatic;
 return tick(room);
}
// Only the server decides expiry. A check may bring another disconnected player to act.
export function advanceClock(room,offline=[],now=Date.now(),auto=[],standing=[]){
 if(room.closedAt||room.state.status!=='playing')return false;
 const before=room.clock;
 armClock(room,now);
 let changed=before!==room.clock;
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
  room.tournament.nextLevelAt=s.handNo&&level<BLINDS.length?Date.now()+LEVEL_MS:null;
 }else{
  room.config.blind=blind;
  room.nextBlind=s.handNo&&blind!==s.smallBlind+'/'+s.bigBlind?blind:null;
 }
 if(!s.handNo)Object.assign(s,pair,{lastFullRaise:pair.bigBlind});
 return room;
}
export function transition(room,user,owner,input,offline=[]){
 if(room.closedAt)throw Error('牌桌已结束');
 const p=indexFor(room,user);
 if(input.type==='close'){
  if(user!==owner||p<0)throw Error('只有房主可以结束牌桌');
  return closeRoom(room);
 }
 if(input.type==='join'){if(p>=0)return room;if(room.state.status!=='idle')throw Error('牌局已开始，不能中途加入');const seat=room.seats.findIndex(s=>s.kind==='human'&&!s.user);if(seat<0)throw Error('真人座位已满');room.seats[seat].user=user;room.seats[seat].name=input.name;room.state.players[seat].name=input.name;return room;}if(p<0)throw Error('请先加入房间');
 if(input.type==='blinds'){
  if(user!==owner)throw Error('仅房主能调盲');
  return setBlind(room,input.blind);
 }
 if(input.type==='time_card'){
  const s=room.state;
  if(!room.clock||s.status!=='playing'||s.turn!==p||s.handNo!==input.handNo||s.street!==input.street||Date.now()>=room.clock.until)throw Error('本次行动已结束');
  if(s.players[p].stack<=CARD_COST)throw Error('使用后至少需保留 1 码');
  s.players[p].stack-=CARD_COST;
  s.handCosts??=s.players.map(()=>0);
  s.handCosts[p]+=CARD_COST;
  room.seats[p].timeCards=(room.seats[p].timeCards||0)+1;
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
 if(input.type==='retry_ai'){if(user!==owner||!room.aiPaused||room.aiPending||room.config.aiProvider!=='deepseek')throw Error('当前不能重试');delete room.aiPaused;room.aiStatus=null;return room;}if(input.type==='resume_rules'){if(user!==owner||!room.aiPaused)throw Error('当前不能切换');room.config.aiProvider='rules';delete room.aiPaused;room.aiStatus=null;return tick(room);}if(input.type==='ai_mode'){if(user!==owner||room.state.status==='playing'||room.aiPending||!['deepseek','rules'].includes(input.provider))throw Error('不能切换');room.config.aiModel=requireModel(input.aiModel===undefined?room.config.aiModel:input.aiModel);room.config.aiProvider=input.provider;delete room.aiPaused;room.aiStatus=null;return room;}if(input.type==='advance_blinds'){if(user!==owner||room.aiPending)throw Error('只有房主可升盲，请等待AI行动完成');advanceTournament(room);return room;}
 if(input.type==='deal'){
  if(!canDeal(room,user,owner,offline))throw Error('当前不能发牌');
  if(room.seats.some(s=>s.kind==='human'&&!s.user))throw Error('请等所有真人入座');
  if(room.state.status==='playing')throw Error('当前一手尚未结束');
  beginTournamentHand(room);
  const state=room.nextBlind?{...room.state,...parseBlinds(room.nextBlind)}:room.state;
  room.state=startHand(state,room.tournament?[]:offline);
  delete room.nextBlind;room.aiDecisions=[];
  return tick(room);
 }
 if(input.type==='action'){
  if(room.state.status!=='playing'||room.state.handNo!==input.handNo||room.state.street!==input.street||room.state.turn!==p||room.clock&&Date.now()>=room.clock.until)throw Error('牌局已变化或本次行动已结束');
  return playHuman(room,p,input.action);
 }
 throw Error('未知请求');}

export function actAsDot(room,user,owner,input){if(user!==owner)throw Error('仅房主可连接dot席位');const p=room.seats.findIndex(s=>s.kind==='dot');if(p<0||room.state.status!=='playing'||room.state.turn!==p||room.state.handNo!==input.handNo||room.state.street!==input.street)throw Error('当前不轮到dot或局面已变化');room.state=act(room.state,p,input.action);return tick(room);}
