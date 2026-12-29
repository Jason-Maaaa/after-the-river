// The ordinary pot contains only poker bets. Reserves belong to each seat until a round settles.
export function newSideGame(config,state){
 const zeros=()=>state.players.map(()=>0);
 return {kind:config.sideGame,unitBB:config.unitBB,unit:state.bigBlind*config.unitBB,round:0,
  seats:[],held:zeros(),net:zeros(),fish:zeros(),settled:false};
}
export function refundSideGame(s){
 const g=s.side;
 if(!g)return;
 g.held.forEach((amount,i)=>s.players[i].stack+=amount);
 g.held.fill(0);
}
export function beginSideGame(s,sb,seats){
 const g=s.side;
 const changed=g.seats.length!==seats.length||seats.some((i,k)=>g.seats[k]!==i);
 const fresh=changed||g.settled||!g.unit;
 g.restarted=changed&&g.round>0&&!g.settled;
 if(fresh){
  refundSideGame(s);
  g.seats=seats;
  g.round++;
  g.settled=false;
  g.fish.fill(0);
  // Keep at least one big blind available for poker. No seat can owe chips it doesn't have.
  const shares=g.kind==='mushroom'?2:seats.length-1;
  const cap=Math.floor((Math.min(...seats.map(i=>s.players[i].stack))-s.bigBlind)/shares);
  g.unit=Math.max(0,Math.min(s.bigBlind*g.unitBB,cap));
  for(const i of seats){
   const deposit=g.kind==='mushroom'?g.unit:g.unit*shares;
   g.held[i]+=deposit;
   s.players[i].stack-=deposit;
  }
 }
 if(g.kind==='mushroom'&&seats.includes(sb)){
  const extra=Math.min(g.unit,Math.max(0,s.players[sb].stack-s.bigBlind));
  g.held[sb]+=extra;
  s.players[sb].stack-=extra;
 }
}
export function settleSideGame(s){
 const g=s.side;
 if(!g||!g.round||s.result.side)return;
 const winners=s.result.pots[0]?.winners||[];
 const winner=winners.length===1?winners[0]:null;
 const net=g.held.map(()=>0);
 const recap={kind:g.kind,round:g.round,unit:g.unit,held:[...g.held],net,award:null,settled:false};
 s.result.side=recap;
 if(!g.unit)return;
 if(g.kind==='mushroom'){
  if(winner!==s.smallBlindSeat||!g.held[winner])return;
  recap.award=winner;
  for(const i of g.seats){net[i]-=g.held[i];net[winner]+=g.held[i];}
 }else{
  if(winner!==null&&g.seats.includes(winner)&&!g.fish[winner]){
   g.fish[winner]=1;
   recap.award=winner;
  }
  recap.fish=[...g.fish];
  const missing=g.seats.filter(i=>!g.fish[i]);
  if(missing.length!==1)return;
  recap.loser=missing[0];
  for(const i of g.seats)net[i]=i===recap.loser?-g.held[i]:g.unit;
 }
 if(net.reduce((a,b)=>a+b,0)!==0||net.some((delta,i)=>delta+g.held[i]<0))throw Error('附加玩法结算不守恒');
 refundSideGame(s);
 for(const i of g.seats){
  s.players[i].stack+=net[i];
  s.result.net[i]+=net[i];
  g.net[i]+=net[i];
 }
 recap.settled=g.settled=true;
}

// Public facts only. The ordinary pot and available stack already exclude reserves.
export function sideGameFacts(g,seat,sb){
 if(!g?.unit||!g.seats.includes(seat))return null;
 const common={kind:g.kind,seats:[...g.seats],unit:g.unit,reserves:[...g.held]};
 if(g.kind==='mushroom'){
  const pool=g.held.reduce((n,x)=>n+x,0);
  return {...common,pool,smallBlind:sb,soleWinNet:seat===sb&&g.held[seat]?pool-g.held[seat]:0,
   rule:'Only a sole main pot win by the small blind captures the separate mushroom pool. Otherwise it rolls over.'};
 }
 const missing=g.seats.filter(i=>!g.fish[i]);
 return {...common,fish:[...g.fish],unmarked:missing,paymentIfLast:g.fish[seat]?0:(g.seats.length-1)*g.unit,
  rule:'Sole main pot winner earns up to one squid. Last unmarked seat pays one unit per marked seat.'};
}
