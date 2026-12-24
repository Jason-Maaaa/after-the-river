import {STYLE_IDS} from './poker-styles.js';
import {evaluate7,shuffledDeck,cardText,HAND_NAMES,SUITS} from './engine.js';
export {evaluate7,cardText,HAND_NAMES,SUITS};
const clone=x=>structuredClone(x);
const validStyles=STYLE_IDS;
const nextSeat=(s,from,predicate)=>{for(let i=1;i<=s.players.length;i++){const p=(from+i)%s.players.length;if(predicate(s.players[p],p))return p;}return null;};
const active=x=>!x.folded;
const available=x=>!x.folded&&x.stack>0;
function random(){const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]/4294967296;}
export function parseBlinds(blind){
 if(typeof blind!=='string'||!/^[1-9][0-9]{0,6}\/[1-9][0-9]{0,6}$/.test(blind))throw Error('盲注无效');
 const [smallBlind,bigBlind]=blind.split('/').map(Number);
 if(smallBlind>=bigBlind||bigBlind>1000000)throw Error('盲注无效');
 return {smallBlind,bigBlind};
}
export function newGame({count=2,names=[],styles=[],initialStack=2000,blind='5/10'}={}){
 const {smallBlind,bigBlind}=parseBlinds(blind);
 if(!Number.isSafeInteger(initialStack)||initialStack<bigBlind||initialStack>1000000)throw Error('初始码量需为一个大盲至 1,000,000 的整数');
 if(!Number.isInteger(count)||count<2||count>6)throw Error('牌桌需2至6人');
 return {version:2,initialStack,status:'idle',handNo:0,button:count-1,turn:null,street:'preflop',board:[],deck:[],burned:[],pot:0,smallBlind,bigBlind,currentBet:0,lastFullRaise:bigBlind,actedAt:Array(count).fill(null),pending:Array(count).fill(false),players:Array.from({length:count},(_,i)=>({name:String(names[i]||`玩家 ${i+1}`).slice(0,40),style:validStyles.includes(styles[i])?styles[i]:'balanced',stack:initialStack,hole:[],bet:0,committed:0,folded:false})),startStacks:Array(count).fill(initialStack),log:[],result:null};}
function pay(s,p,n){const x=s.players[p];if(!Number.isInteger(n)||n<0||n>x.stack)throw Error('筹码金额无效');x.stack-=n;x.bet+=n;x.committed+=n;s.pot+=n;}
function refundUncalled(s){const sorted=s.players.map((p,i)=>({seat:i,n:p.committed})).sort((a,b)=>b.n-a.n);if(sorted[0].n<=sorted[1].n)return;const p=sorted[0].seat,n=sorted[0].n-sorted[1].n;s.players[p].committed-=n;s.players[p].bet=Math.max(0,s.players[p].bet-n);s.players[p].stack+=n;s.pot-=n;s.log.push(`${s.players[p].name}收回未被跟注的 ${n}`);}
function dealStreet(s){s.burned.push(s.deck.pop());if(s.street==='preflop'){s.street='flop';s.board.push(s.deck.pop(),s.deck.pop(),s.deck.pop());}else if(s.street==='flop'){s.street='turn';s.board.push(s.deck.pop());}else if(s.street==='turn'){s.street='river';s.board.push(s.deck.pop());}else throw Error('不能继续发公共牌');s.log.push(`${({flop:'翻牌',turn:'转牌',river:'河牌'})[s.street]}：${s.board.map(cardText).join(' ')}`);}
function orderedWinners(s,winners){const order=[];for(let offset=1;offset<=s.players.length;offset++){const p=(s.button+offset)%s.players.length;if(winners.includes(p))order.push(p);}return order;}
function finish(s,reason,foldWinner=null){refundUncalled(s);const originalPot=s.pot,n=s.players.length,payouts=Array(n).fill(0),hands=s.players.map(p=>!p.folded&&reason==='showdown'?evaluate7([...p.hole,...s.board]):null),pots=[];
 if(reason==='fold'){payouts[foldWinner]=originalPot;pots.push({amount:originalPot,eligible:[foldWinner],winners:[foldWinner],payouts:[...payouts]});}
 else {const levels=[...new Set(s.players.map(p=>p.committed).filter(v=>v>0))].sort((a,b)=>a-b);let previous=0;for(const level of levels){const contributors=s.players.map((p,i)=>p.committed>=level?i:-1).filter(i=>i>=0),eligible=contributors.filter(i=>!s.players[i].folded),amount=(level-previous)*contributors.length;previous=level;if(!eligible.length)throw Error('边池无合法获胜者');const best=Math.max(...eligible.map(i=>hands[i].score)),winners=eligible.filter(i=>hands[i].score===best),per=Math.floor(amount/winners.length),odd=amount%winners.length,part=Array(n).fill(0);winners.forEach(i=>part[i]=per);orderedWinners(s,winners).slice(0,odd).forEach(i=>part[i]++);part.forEach((v,i)=>payouts[i]+=v);pots.push({amount,eligible,winners,payouts:part});}}
 if(payouts.reduce((a,b)=>a+b,0)!==originalPot)throw Error('底池结算不守恒');s.players.forEach((p,i)=>p.stack+=payouts[i]);s.pot=0;s.status='complete';s.turn=null;s.pending=Array(n).fill(false);const winners=payouts.map((v,i)=>v>0?i:-1).filter(i=>i>=0);s.result={winner:winners.length===1?winners[0]:null,reason,pot:originalPot,payouts,hands,pots,net:s.players.map((p,i)=>p.stack+(s.handCosts?.[i]||0)-s.startStacks[i])};s.log.push(`结算底池 ${originalPot}：${winners.map(i=>`${s.players[i].name}获得 ${payouts[i]}`).join('，')}`);
}
function showdown(s){while(s.board.length<5)dealStreet(s);finish(s,'showdown');}
function progress(s,from){const alive=s.players.map((p,i)=>active(p)?i:-1).filter(i=>i>=0);if(alive.length===1){finish(s,'fold',alive[0]);return;}const live=alive.filter(i=>s.players[i].stack>0);if(live.length<=1){s.currentBet=Math.max(...alive.map(i=>s.players[i].bet));const p=live[0];if(p!==undefined&&s.players[p].bet<s.currentBet){s.turn=p;s.pending[p]=true;return;}showdown(s);return;}
 if(live.every(i=>!s.pending[i])){if(live.some(i=>s.players[i].bet!==s.currentBet))throw Error('下注未完成');if(s.street==='river'){showdown(s);return;}dealStreet(s);s.players.forEach(p=>p.bet=0);s.currentBet=0;s.lastFullRaise=s.bigBlind;s.actedAt=s.players.map(()=>null);s.pending=s.players.map(available);s.turn=nextSeat(s,s.button,available);return;}
 s.turn=nextSeat(s,from,(p,i)=>available(p)&&s.pending[i]);if(s.turn===null)throw Error('没有可行动玩家');
}
export function startHand(state,away=[]){
 if(state.status==='playing')throw Error('当前一手尚未结束');
 const inHand=(p,i)=>p.stack>0&&!away.includes(i);
 const living=state.players.filter(inHand);
 if(living.length<2)throw Error('至少两席在线且有筹码才能发牌');
 const s=clone(state);
 const previousBB=s.bigBlindSeat,previousSB=s.smallBlindSeat;
 let sb,bb;
 if(s.handNo===0){
  s.button=nextSeat(s,s.button,inHand);
  sb=living.length===2?s.button:nextSeat(s,s.button,inHand);
  bb=nextSeat(s,sb,inHand);
 }else{
  bb=nextSeat(s,previousBB,inHand);
  if(living.length===2){sb=nextSeat(s,bb,inHand);s.button=sb;}
  else{
   sb=previousBB;s.button=previousSB;
   if(s.players.some((p,i)=>inHand(p,i)&&(s.startStacks[i]===0||s.away?.includes(i)))){
    s.button=sb;
    do{s.button=(s.button+s.players.length-1)%s.players.length;}while(!inHand(s.players[s.button],s.button));
   }
  }
 }
 s.away=[...away];s.handCosts=s.players.map(()=>0);
 s.handNo++;s.publicActions=[];s.publicHistoryVersion=2;s.streetActionCounts={};s.publicHistoryComplete=true;s.status='playing';s.street='preflop';s.board=[];s.deck=shuffledDeck();s.burned=[];s.pot=0;s.result=null;s.startStacks=s.players.map(p=>p.stack);s.players.forEach((p,i)=>{p.hole=[];p.bet=0;p.committed=0;p.folded=!inHand(p,i);});s.log=[`第 ${s.handNo} 手 · ${s.players[s.button].name}为按钮`];s.smallBlindSeat=sb;s.bigBlindSeat=bb;
 let seat=nextSeat(s,s.button,active);for(let round=0;round<2;round++){for(let i=0;i<living.length;i++){s.players[seat].hole.push(s.deck.pop());seat=nextSeat(s,seat,active);}}
 pay(s,sb,s.players[sb].folded?0:Math.min(s.smallBlind,s.players[sb].stack));pay(s,bb,Math.min(s.bigBlind,s.players[bb].stack));s.log.push(`${s.players[sb].bet===0?'空位':s.players[sb].name}小盲 ${s.players[sb].bet}；${s.players[bb].name}大盲 ${s.players[bb].bet}`);s.currentBet=living.length===2?Math.max(...s.players.map(p=>p.bet)):s.bigBlind;s.lastFullRaise=s.bigBlind;s.actedAt=s.players.map(()=>null);s.pending=s.players.map(available);progress(s,bb);return s;
}
export function legalActions(s,p=s.turn){const no={fold:false,check:false,call:false,callAmount:0,raise:false,minRaiseTo:0,maxRaiseTo:0,allin:false,toCall:0};if(s.status!=='playing'||p!==s.turn||!Number.isInteger(p)||!s.players[p]||!available(s.players[p]))return no;const x=s.players[p],toCall=Math.max(0,s.currentBet-x.bet),maxRaiseTo=x.stack+x.bet,minRaiseTo=s.currentBet+s.lastFullRaise;const canReopen=s.actedAt[p]===null||s.currentBet-s.actedAt[p]>=s.lastFullRaise;const othersCanCall=s.players.some((y,i)=>i!==p&&available(y));const canRaise=othersCanCall&&canReopen&&maxRaiseTo>s.currentBet;return {fold:toCall>0,check:toCall===0,call:toCall>0,callAmount:Math.min(toCall,x.stack),raise:canRaise&&maxRaiseTo>=minRaiseTo,minRaiseTo,maxRaiseTo,allin:x.stack>0&&(maxRaiseTo<=s.currentBet||canRaise),toCall};}
function applyAction(state,p,action){if(state.status!=='playing'||state.turn!==p)throw Error('不是该玩家行动');const legal=legalActions(state,p),type=action?.type;if(!['fold','check','call','bet','raise','allin'].includes(type))throw Error('未知动作');const s=clone(state),x=s.players[p];if(type==='fold'){if(!legal.fold)throw Error('可免费看牌时请过牌');x.folded=true;s.pending[p]=false;s.log.push(`${x.name}弃牌`);progress(s,p);return s;}
 if(type==='check'){if(!legal.check)throw Error('需跟注，不能过牌');s.log.push(`${x.name}过牌`);}
 else if(type==='call'){if(!legal.call)throw Error('当前没有可跟注的金额');pay(s,p,legal.callAmount);s.log.push(`${x.name}跟注 ${legal.callAmount}${x.stack===0?'（全下）':''}`);}
 else {const amount=type==='allin'?legal.maxRaiseTo:action.amount;if(type==='allin'&&!legal.allin)throw Error('当前不能全下');if(type!=='allin'&&!legal.raise)throw Error('当前不能完整加注');if(type==='allin'&&amount<=s.currentBet){const paid=x.stack;pay(s,p,paid);s.log.push(`${x.name}全下跟注 ${paid}`);}else{if(!Number.isInteger(amount)||amount<=s.currentBet||amount>legal.maxRaiseTo||(amount<legal.minRaiseTo&&amount!==legal.maxRaiseTo))throw Error('加注金额不合法');const previous=s.currentBet,increment=amount-previous;pay(s,p,amount-x.bet);s.currentBet=amount;if(increment>=s.lastFullRaise)s.lastFullRaise=increment;s.pending=s.players.map((y,i)=>i!==p&&available(y));s.log.push(`${x.name}${previous===0?'下注':'加注至'} ${amount}${x.stack===0?'（全下）':''}`);}}
 s.actedAt[p]=s.currentBet;s.pending[p]=false;progress(s,p);return s;
}
export function act(state,p,action){const next=applyAction(state,p,action);const before=state.players[p];const paid=action.type==='call'?legalActions(state,p).callAmount:action.type==='allin'?before.stack:['raise','bet'].includes(action.type)?action.amount-before.bet:0;next.streetActionCounts=structuredClone(state.streetActionCounts||{});const prior=(state.publicActions||[]).filter(a=>a.street===state.street);const count=next.streetActionCounts[state.street]||{total:prior.length,bySeat:Object.fromEntries(state.players.map((_,i)=>[i,prior.filter(a=>a.seat===i).length])),complete:state.publicHistoryComplete===true&&(state.publicHistoryVersion===2||(state.publicActions||[]).length<200)};count.total++;count.bySeat[p]=(count.bySeat[p]||0)+1;next.streetActionCounts[state.street]=count;next.publicActions=[...(state.publicActions||[]),{seat:p,street:state.street,type:action.type,paid,total:before.bet+paid,potBefore:state.pot}];if(state.publicHistoryVersion!==2&&(state.publicActions||[]).length>=200)next.publicHistoryComplete=false;return next;}
export function botView(s,p=s.turn){if(!s.players[p])throw Error('座位无效');return {player:p,handNo:s.handNo,bigBlind:s.bigBlind,street:s.street,button:s.button,board:[...s.board],hole:[...s.players[p].hole],pot:s.pot,stack:s.players[p].stack,bet:s.players[p].bet,style:s.players[p].style,opponents:s.players.map((x,i)=>i===p?null:{seat:i,stack:x.stack,bet:x.bet,folded:x.folded}).filter(Boolean),legal:{...legalActions(s,p)}};}
export function chooseBotAction(v){const l=v.legal;if(!l||!(l.check||l.call))throw Error('AI当前不能行动');const style=validStyles.includes(v.style)?v.style:'balanced';let strength;if(v.board.length===0){const a=v.hole[0]%13+2,b=v.hole[1]%13+2;strength=(a+b)/36+(a===b?.27:0)+(Math.floor(v.hole[0]/13)===Math.floor(v.hole[1]/13)?.06:0)-(Math.abs(a-b)>5?.09:0);}else{const h=evaluate7([...v.hole,...v.board]);strength=[.19,.42,.62,.73,.82,.88,.94,.98,1][h.category]+h.ranks[0]/200;}
 const opponents=v.opponents.filter(x=>!x.folded).length;strength-=Math.max(0,opponents-1)*.045;const cost=l.callAmount/Math.max(1,v.pot+l.callAmount),r=random(),looseness={tight:-.1,balanced:0,loose:.13,aggro:.06,expert:0,lag:.08,tag:-.06,gto:0}[style],bluff={tight:.025,balanced:.08,loose:.10,aggro:.22,expert:.08,lag:.15,tag:.05,gto:.08}[style];
 if(l.fold&&strength+looseness<cost+.14&&r>.12)return {type:'fold'};
 if(l.raise&&(strength+looseness>.7||r<bluff)){const amount=Math.min(l.maxRaiseTo,Math.max(l.minRaiseTo,v.bet+l.toCall+Math.max(v.bigBlind,Math.round(v.pot*(style==='aggro'?.85:.55)))));return {type:'raise',amount};}
 if(l.allin&&!l.raise&&strength+looseness>.85&&r<.25)return {type:'allin'};return l.check?{type:'check'}:{type:'call'};
}
// Every opponent at a solo training table is a bot. Rank only the cards dealt so far.
function currentTrainingScore(hole, board){
 if(board.length)return evaluate7([...hole,...board]).score;
 if(hole.length!==2)throw Error('训练席位底牌不完整');
 const a=hole[0]%13,b=hole[1]%13;
 // Two cards: any pair beats high card, then compare ranks lexicographically.
 return (a===b?13*13:0)+Math.max(a,b)*13+Math.min(a,b);
}
export function settleTrainingFold(state,player){
 if(!legalActions(state,player).fold)throw Error('训练弃牌结算条件不满足');
 const eligible=state.players.flatMap((p,i)=>i!==player&&!p.folded?[i]:[]);
 if(!eligible.length)throw Error('没有可获得底池的AI');
 const scores=eligible.map(i=>currentTrainingScore(state.players[i].hole,state.board));
 const best=Math.max(...scores),winners=eligible.filter((_,index)=>scores[index]===best);
 const s=clone(state),pot=s.pot,n=s.players.length,payouts=Array(n).fill(0);
 const base=Math.floor(pot/winners.length),remainder=pot%winners.length;
 const order=orderedWinners(s,winners);order.forEach((i,k)=>payouts[i]=base+(k<remainder?1:0));
 s.players[player].folded=true;s.players.forEach((p,i)=>p.stack+=payouts[i]);s.pot=0;s.turn=null;s.status='complete';s.pending=Array(n).fill(false);
 const prior=(s.publicActions||[]).filter(a=>a.street===s.street);s.streetActionCounts=structuredClone(s.streetActionCounts||{});const count=s.streetActionCounts[s.street]||{total:prior.length,bySeat:Object.fromEntries(s.players.map((_,i)=>[i,prior.filter(a=>a.seat===i).length])),complete:s.publicHistoryComplete===true&&(s.publicHistoryVersion===2||(s.publicActions||[]).length<200)};count.total++;count.bySeat[player]=(count.bySeat[player]||0)+1;s.streetActionCounts[s.street]=count;
 s.publicActions=[...(s.publicActions||[]),{seat:player,street:s.street,type:'fold',paid:0,total:s.players[player].bet,potBefore:pot}];if(s.publicHistoryVersion!==2&&(state.publicActions||[]).length>=200)s.publicHistoryComplete=false;
 s.result={reason:'training_fold_best',trainingRule:true,pot,payouts,winners,winner:winners.length===1?winners[0]:null,pots:[{amount:pot,eligible,winners:[...winners],payouts:[...payouts]}],net:s.players.map((p,i)=>p.stack+(s.handCosts?.[i]||0)-s.startStacks[i])};
 s.log.push(`${s.players[player].name}弃牌 · 单人训练立即结束，停止AI后续行动`);
 s.log.push(`训练弃牌：按当前牌力${winners.length===1?'赢得':'并列平分'}底池 ${pot}：${order.map(i=>`${s.players[i].name} +${payouts[i]}`).join('，')}`);
 if(payouts.reduce((a,b)=>a+b,0)!==pot)throw Error('训练结算不守恒');return s;
}
