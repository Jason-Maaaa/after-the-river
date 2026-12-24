/* Heads-up no-limit hold'em. Rules: https://www.pokertda.com/view-poker-tda-rules/
   Pure virtual chips. Local rules-based opponent, not GPT. */
export const SUITS=['♠','♥','♦','♣'];
export const HAND_NAMES=['高牌','一对','两对','三条','顺子','同花','葫芦','四条','同花顺'];
const copy=x=>structuredClone(x);
const other=p=>1-p;
export function cardText(c){return (['2','3','4','5','6','7','8','9','10','J','Q','K','A'][c%13])+SUITS[Math.floor(c/13)];}
function randInt(n){if(!Number.isInteger(n)||n<1||n>52)throw Error('随机范围无效');const a=new Uint32Array(1),limit=Math.floor(4294967296/n)*n;do{crypto.getRandomValues(a);}while(a[0]>=limit);return a[0]%n;}
export function shuffledDeck(){const d=Array.from({length:52},(_,i)=>i);for(let i=51;i>0;i--){const j=randInt(i+1);[d[i],d[j]]=[d[j],d[i]];}return d;}
function evaluate5(cards){
 const rs=cards.map(c=>c%13+2).sort((a,b)=>b-a), counts=new Map();for(const r of rs)counts.set(r,(counts.get(r)||0)+1);
 const groups=[...counts].sort((a,b)=>b[1]-a[1]||b[0]-a[0]);const flush=cards.every(c=>Math.floor(c/13)===Math.floor(cards[0]/13));
 const unique=[...new Set(rs)];let straight=unique.length===5&&unique[0]-unique[4]===4?unique[0]:unique.join(',')==='14,5,4,3,2'?5:0;
 let category=0,ranks=rs;
 if(flush&&straight){category=8;ranks=[straight];}
 else if(groups[0][1]===4){category=7;ranks=[groups[0][0],groups[1][0]];}
 else if(groups[0][1]===3&&groups[1][1]===2){category=6;ranks=[groups[0][0],groups[1][0]];}
 else if(flush){category=5;}
 else if(straight){category=4;ranks=[straight];}
 else if(groups[0][1]===3){category=3;ranks=[groups[0][0],...groups.slice(1).map(x=>x[0]).sort((a,b)=>b-a)];}
 else if(groups[0][1]===2&&groups[1][1]===2){category=2;ranks=[Math.max(groups[0][0],groups[1][0]),Math.min(groups[0][0],groups[1][0]),groups[2][0]];}
 else if(groups[0][1]===2){category=1;ranks=[groups[0][0],...groups.slice(1).map(x=>x[0]).sort((a,b)=>b-a)];}
 let score=category;for(let i=0;i<5;i++)score=score*15+(ranks[i]||0);
 return {category,name:HAND_NAMES[category],score,ranks,cards:[...cards]};
}
export function evaluate7(cards){if(!Array.isArray(cards)||cards.length<5||cards.length>7||new Set(cards).size!==cards.length||cards.some(c=>!Number.isInteger(c)||c<0||c>51))throw Error('需5至7张不重复的牌');let best=null;for(let a=0;a<cards.length-4;a++)for(let b=a+1;b<cards.length-3;b++)for(let c=b+1;c<cards.length-2;c++)for(let d=c+1;d<cards.length-1;d++)for(let e=d+1;e<cards.length;e++){const v=evaluate5([cards[a],cards[b],cards[c],cards[d],cards[e]]);if(!best||v.score>best.score)best=v;}return best;}
export function newGame(){return {version:1,status:'idle',handNo:0,button:1,turn:null,street:'preflop',board:[],deck:[],burned:[],pot:0,smallBlind:5,bigBlind:10,currentBet:0,lastFullRaise:10,acted:[false,false],pending:[false,false],players:[{name:'你',stack:1000,hole:[],bet:0,committed:0},{name:'本地 AI',stack:1000,hole:[],bet:0,committed:0}],startStacks:[1000,1000],log:[],result:null};}
function pay(s,p,n){const x=s.players[p];if(!Number.isInteger(n)||n<0||n>x.stack)throw Error('筹码金额无效');x.stack-=n;x.bet+=n;x.committed+=n;s.pot+=n;}
function returnUncalled(s){const [a,b]=s.players;const diff=a.committed-b.committed;if(diff===0)return;const p=diff>0?0:1,n=Math.abs(diff);s.players[p].committed-=n;s.players[p].bet=Math.max(0,s.players[p].bet-n);s.players[p].stack+=n;s.pot-=n;s.log.push(`${s.players[p].name}收回未被跟注的 ${n}`);}
function finish(s,winner,reason,hands=null){returnUncalled(s);const payouts=[0,0],pot=s.pot;if(winner===null){payouts[0]=Math.floor(pot/2);payouts[1]=Math.floor(pot/2);if(pot%2)payouts[other(s.button)]++;}else payouts[winner]=pot;s.players.forEach((p,i)=>p.stack+=payouts[i]);s.pot=0;s.status='complete';s.turn=null;s.pending=[false,false];s.result={winner,reason,pot,payouts,hands,net:s.players.map((p,i)=>p.stack-s.startStacks[i])};s.log.push(winner===null?`平局，平分底池 ${pot}`:`${s.players[winner].name}${reason==='fold'?'因对手弃牌':'摊牌'}赢得底池 ${pot}`);}
function dealStreet(s){s.burned.push(s.deck.pop());if(s.street==='preflop'){s.street='flop';s.board.push(s.deck.pop(),s.deck.pop(),s.deck.pop());}else if(s.street==='flop'){s.street='turn';s.board.push(s.deck.pop());}else if(s.street==='turn'){s.street='river';s.board.push(s.deck.pop());}s.log.push(`${({flop:'翻牌',turn:'转牌',river:'河牌'})[s.street]}：${s.board.map(cardText).join(' ')}`);}
function showdown(s){while(s.board.length<5)dealStreet(s);const hands=s.players.map(p=>evaluate7([...p.hole,...s.board]));const winner=hands[0].score===hands[1].score?null:hands[0].score>hands[1].score?0:1;finish(s,winner,'showdown',hands);}
function settleProgress(s){
 const [a,b]=s.players;
 if(a.stack===0||b.stack===0){const live=a.stack>0?0:b.stack>0?1:null;if(live===null||s.players[live].bet>=s.currentBet){returnUncalled(s);showdown(s);return;}s.turn=live;return;}
 if(s.pending.every(x=>!x)){if(a.bet!==b.bet)throw Error('下注不等不能结算');if(s.street==='river'){showdown(s);return;}dealStreet(s);s.players.forEach(p=>p.bet=0);s.currentBet=0;s.lastFullRaise=s.bigBlind;s.acted=[false,false];s.pending=[true,true];s.turn=other(s.button);}
}
export function startHand(state){if(state.status==='playing')throw Error('当前一手尚未结束');if(state.players.some(p=>p.stack<=0))throw Error('比赛已结束，请开新比赛');const s=copy(state);s.handNo++;s.button=other(s.button);s.turn=s.button;s.street='preflop';s.status='playing';s.deck=shuffledDeck();s.burned=[];s.board=[];s.pot=0;s.result=null;s.log=[`第 ${s.handNo} 手 · ${s.players[s.button].name}为按钮 / 小盲`];s.startStacks=s.players.map(p=>p.stack);s.players.forEach(p=>{p.bet=0;p.committed=0;p.hole=[];});for(let round=0;round<2;round++){s.players[other(s.button)].hole.push(s.deck.pop());s.players[s.button].hole.push(s.deck.pop());}pay(s,s.button,Math.min(s.smallBlind,s.players[s.button].stack));pay(s,other(s.button),Math.min(s.bigBlind,s.players[other(s.button)].stack));s.log.push(`小盲 ${s.players[s.button].bet}，大盲 ${s.players[other(s.button)].bet}`);s.currentBet=Math.max(...s.players.map(p=>p.bet));s.lastFullRaise=s.bigBlind;s.acted=[false,false];s.pending=[true,true];settleProgress(s);return s;}
export function legalActions(s,p=s.turn){const no={fold:false,check:false,call:false,callAmount:0,raise:false,minRaiseTo:0,maxRaiseTo:0,allin:false,toCall:0};if(s.status!=='playing'||p!==s.turn||(p!==0&&p!==1))return no;const x=s.players[p],y=s.players[other(p)],toCall=Math.max(0,s.currentBet-x.bet),maxRaiseTo=x.stack+x.bet,minRaiseTo=s.currentBet===0?s.bigBlind:s.currentBet+s.lastFullRaise;const canRaise=y.stack>0&&!s.acted[p]&&maxRaiseTo>s.currentBet;return {fold:toCall>0,check:toCall===0,call:toCall>0,callAmount:Math.min(toCall,x.stack),raise:canRaise&&maxRaiseTo>=minRaiseTo,minRaiseTo,maxRaiseTo,allin:x.stack>0&&(maxRaiseTo<=s.currentBet||canRaise),toCall};}
export function act(state,p,action){const legal=legalActions(state,p);if(state.status!=='playing'||p!==state.turn)throw Error('不是该玩家行动');const type=action?.type;if(!['fold','check','call','raise','bet','allin'].includes(type))throw Error('未知动作');const s=copy(state),x=s.players[p],opp=other(p);if(type==='fold'){if(!legal.fold)throw Error('可免费看牌时请过牌');s.log.push(`${x.name}弃牌`);finish(s,opp,'fold');return s;}
 if(type==='check'){if(!legal.check)throw Error('需跟注，不能过牌');s.log.push(`${x.name}过牌`);}
 else if(type==='call'){if(!legal.call)throw Error('没有可跟注的下注');pay(s,p,legal.callAmount);s.log.push(`${x.name}跟注 ${legal.callAmount}${x.stack===0?'（全下）':''}`);}
 else {const amount=type==='allin'?legal.maxRaiseTo:action.amount;if(type==='allin'&&!legal.allin)throw Error('当前不能全下');if(type!=='allin'&&!legal.raise)throw Error('当前不能完整加注');if(!Number.isInteger(amount)||amount<=s.currentBet||amount>legal.maxRaiseTo||amount<legal.minRaiseTo&&amount!==legal.maxRaiseTo){if(type==='allin'&&legal.maxRaiseTo<=s.currentBet){pay(s,p,x.stack);s.log.push(`${x.name}全下跟注 ${legal.callAmount}`);s.acted[p]=true;s.pending[p]=false;s.turn=opp;settleProgress(s);return s;}throw Error('加注金额不合法');}
 const old=s.currentBet,increment=amount-old;pay(s,p,amount-x.bet);s.currentBet=amount;if(increment>=s.lastFullRaise){s.lastFullRaise=increment;s.acted[opp]=false;}s.pending[opp]=true;s.log.push(`${x.name}${old===0?'下注':'加注至'} ${amount}${x.stack===0?'（全下）':''}`);
 }
 s.acted[p]=true;s.pending[p]=false;s.turn=opp;settleProgress(s);return s;
}
// Explicit information boundary. No opponent cards, deck, burns, or private state are passed.
export function botView(s,p=1){return {player:p,handNo:s.handNo,street:s.street,button:s.button,board:[...s.board],hole:[...s.players[p].hole],pot:s.pot,stack:s.players[p].stack,opponentStack:s.players[other(p)].stack,bet:s.players[p].bet,opponentBet:s.players[other(p)].bet,legal:{...legalActions(s,p)}};}
export function chooseBotAction(v){const l=v.legal;if(!l||!(l.check||l.call))throw Error('AI当前不能行动');let strength;
 if(v.board.length===0){const a=v.hole[0]%13+2,b=v.hole[1]%13+2;strength=(a+b)/36+(a===b?.27:0)+(Math.floor(v.hole[0]/13)===Math.floor(v.hole[1]/13)?.06:0)-(Math.abs(a-b)>5?.09:0);}
 else {const h=evaluate7([...v.hole,...v.board]);strength=[.19,.42,.62,.73,.82,.88,.94,.98,1][h.category]+h.ranks[0]/200;}
 const roll=randInt(52)/52,cost=l.callAmount/Math.max(1,v.pot+l.callAmount);
 if(l.fold&&strength<cost+.12&&roll>.17)return {type:'fold'};
 if(l.raise&&(strength>.69||roll<.10)){const aim=v.bet+l.toCall+Math.max(10,Math.round(v.pot*(strength>.8?.8:.55)));const amount=Math.min(l.maxRaiseTo,Math.max(l.minRaiseTo,aim));return {type:'raise',amount};}
 if(l.allin&&!l.raise&&strength>.8&&roll<.3)return {type:'allin'};
 return l.check?{type:'check'}:{type:'call'};
}
