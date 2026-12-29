// All simulation inputs come from one seat's observation. No shuffled game deck,
// folded cards, other seats' holes, identities or future cards are used here.
import {betBand} from './agent-memory.js';

function straight(bits){
 if(bits&(1<<14))bits|=2;
 const tops=bits&(bits<<1)&(bits<<2)&(bits<<3)&(bits<<4);
 return tops?31-Math.clz32(tops):0;
}
function kickers(bits,n){
 let score=0;
 while(n--){const high=31-Math.clz32(bits);score=score*15+high;bits^=1<<high;}
 return score;
}
// Same base-15 ranking as hand-rank.js without allocating 21 five-card hands per sample.
export function rank7(cards){
 let ranks=0,pairs=0,trips=0,quads=0;
 const suits=[0,0,0,0],count=[0,0,0,0];
 for(const c of cards){
  const bit=1<<(c%13+2),s=Math.floor(c/13);
  quads|=trips&bit;trips|=pairs&bit;pairs|=ranks&bit;ranks|=bit;
  suits[s]|=bit;count[s]++;
 }
 const flush=count.findIndex(n=>n>=5),unit=759375; // 15^5
 if(flush>=0){
  const top=straight(suits[flush]);
  return top?8*unit+top*50625:5*unit+kickers(suits[flush],5);
 }
 if(quads)return 7*unit+(31-Math.clz32(quads))*50625+kickers(ranks^quads,1)*3375;
 if(trips){
  const t=31-Math.clz32(trips),others=pairs^(1<<t);
  if(others)return 6*unit+t*50625+(31-Math.clz32(others))*3375;
 }
 const top=straight(ranks);
 if(top)return 4*unit+top*50625;
 if(trips)return 3*unit+(31-Math.clz32(trips))*50625+kickers(ranks^trips,2)*225;
 if(pairs){
  const a=31-Math.clz32(pairs),rest=pairs^(1<<a);
  if(rest){
   const b=31-Math.clz32(rest);
   return 2*unit+a*50625+b*3375+kickers(ranks^(1<<a)^(1<<b),1)*225;
  }
  return unit+a*50625+kickers(ranks^pairs,3)*15;
 }
 return kickers(ranks,5);
}

// Used only for reproducible analysis and paired self-play, never for live deals.
export function sampler(seed){
 return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
}
// Mix each simulation stream before its first draw. Adding offsets directly to
// the seed of a linear generator ties bluff rolls to stack sizes and suits.
export function streamSeed(seed,stream){
 let x=(seed+Math.imul(stream,0x9e3779b9))|0;
 x=Math.imul(x^(x>>>16),0x7feb352d);
 x=Math.imul(x^(x>>>15),0x846ca68b);
 return (x^(x>>>16))>>>0;
}
function range(v,o){
 let called=false;
 let high=0,street,pressure=0,betBoard=0;
 for(const a of v.publicActions||[]){
  if(a.street!==street){street=a.street;high=street==='preflop'?v.bigBlind:0;}
  if(a.seat===o.seat&&!a.automatic&&a.type==='call')called=true;
  if(a.seat===o.seat&&!a.automatic&&a.total>high&&['raise','bet','allin'].includes(a.type)){
   pressure++;
   betBoard=({flop:3,turn:4,river:5})[street]||0;
  }
  high=Math.max(high,a.total);
 }
 const pattern=v.agent?.reads.find(x=>x.seat===o.seat)?.pattern;
 const wide=pattern==='frequent_raiser'||pattern==='loose_passive';
 return {seat:o.seat,board:v.board.slice(0,betBoard),prior:pressure>1?'multiple_bets':pressure?'raised':called?'called':'open',
  weight:(pressure>1?3:pressure?1.7:called? .55:0)*(wide? .55:1)};
}
function starter(a,b){
 const x=a%13,y=b%13;
 return (x+y)/24+(x===y? .65:0)+(Math.floor(a/13)===Math.floor(b/13)? .13:0);
}
function likelihood(a,b,model){
 const prior=1+model.weight*starter(a,b)**2;
 if(model.board.length<3)return prior;
 // Include bluffs. Give made hands extra weight only on the board available
 // when the opponent made their last aggressive action.
 const category=Math.floor(rank7([a,b,...model.board])/759375);
 return prior*(1+.4*Math.min(category,5));
}

export function estimate(v,samples){
 const others=v.opponents.filter(o=>!o.folded).map(o=>range(v,o));
 if(!others.length)return null;
 const cards=[...v.hole,...v.board];
 const unknown=Array.from({length:52},(_,i)=>i).filter(i=>!cards.includes(i));
 const exact=others.length===1&&v.board.length===5;
 let mass=0,win=0,tie=0,share=0,n=0,losses=0;
 function tally(hero,best,tied,w,shown){
  if(samples&&others.length===1)samples.push([shown,w,hero<best?0:1/(1+tied)]);
  mass+=w;n++;
  if(hero<best){losses++;return;}
  if(tied)tie+=w;else win+=w;
  share+=w/(1+tied);
 }
 if(exact){
  const hero=rank7(cards),hand=[...v.board,0,0];
  for(let i=0;i<unknown.length;i++)for(let j=i+1;j<unknown.length;j++){
   hand[5]=unknown[i];hand[6]=unknown[j];
   const opp=rank7(hand);
   tally(hero,opp,Number(hero===opp),likelihood(hand[5],hand[6],others[0]),opp);
  }
 }else{
  const draw=sampler(cards.reduce((a,b)=>Math.imul(a,53)+b+1,17));
  const missing=5-v.board.length,needed=missing+2*others.length;
  for(let run=0;run<192;run++){
   for(let i=0;i<needed;i++){
    const j=i+Math.floor(draw()*(unknown.length-i)),t=unknown[i];unknown[i]=unknown[j];unknown[j]=t;
   }
   const board=v.board.concat(unknown.slice(0,missing)),hero=rank7([...v.hole,...board]);
   let best=-1,tied=0,weight=1;
   for(const [k,o] of others.entries()){
    const a=unknown[missing+2*k],b=unknown[missing+2*k+1],rank=rank7([a,b,...board]);
    best=Math.max(best,rank);
    if(hero===rank)tied++;
    weight*=likelihood(a,b,o);
   }
   const first=unknown[missing],second=unknown[missing+1];
   const shown=others.length===1&&samples?(v.board.length?rank7([...v.board,first,second]):starter(first,second)):0;
   tally(hero,best,tied,weight,shown);
  }
 }
 return {n,share:+(share/mass).toFixed(4),win:+(win/mass).toFixed(4),tie:+(tie/mass).toFixed(4),
  neverLoses:exact&&losses===0,ranges:others.map(o=>[o.seat,o.prior])};
}
const round=x=>Math.round(x*10)/10;
// A price-sensitive approximation, not a solved continuation range.
// Group equal visible strength. A caller cannot select on the future board.
function continuation(samples){
 if(!samples?.length)return null;
 const sorted=samples.sort((a,b)=>a[0]-b[0]),groups=[];
 let mass=0;
 for(const [rank,w,share] of sorted){
  if(groups.at(-1)?.rank!==rank)groups.push({rank,weight:0,value:0});
  groups.at(-1).weight+=w;groups.at(-1).value+=share*w;mass+=w;
 }
 return (price,observed)=>{
  const cut=mass*Math.min(.95,observed==null?price:(price+observed)/2);
  let tail=0,called=0,won=0;
  for(const g of groups){
   const frequency=Math.max(.05,Math.min(1,(tail+g.weight-cut)/g.weight));
   tail+=g.weight;called+=frequency*g.weight;won+=frequency*g.value;
  }
  return won/called;
 };
}
export function evaluateOptions(v,odds,samples){
 const afterCall=continuation(samples);
 const l=v.legal,items=[],live=v.opponents.filter(x=>!x.folded),opp=live[0];
 const hu=live.length===1,price=v.publicMetrics?.eligiblePotAfterCall??v.eligiblePotAfterCall;
 const capped=hu&&Number.isFinite(price);
 // EV is incremental, ordinary pot only. No implicit assumption that every opponent
 // calls a raise or that the caller's range equals their original range.
 if(l.fold)items.push({type:'fold',ev:0});
 if(l.check)items.push({type:'check',ev:hu?round(odds.share*v.pot):null});
 if(l.call)items.push({type:'call',cost:l.callAmount,ev:capped?round(odds.share*price-l.callAmount):null});
 const totals=new Set();
 if(l.raise){
  for(const part of [.33,.66,1]){
   const total=v.bet+l.toCall+Math.round(part*(v.pot+l.toCall));
   totals.add(Math.min(l.maxRaiseTo,Math.max(l.minRaiseTo,total)));
  }
 }
 if(l.allin&&v.stack>l.toCall)totals.add(l.maxRaiseTo);
 for(const total of totals){
  const cost=hu?Math.min(total,opp.bet+opp.stack)-v.bet:total-v.bet;
  if(cost<=l.toCall)continue;
  const extra=hu?Math.min(total-opp.bet,opp.stack):0;
  const size=betBand(cost-l.toCall,v.pot+l.toCall);
  const read=v.agent?.reads.find(x=>x.seat===opp?.seat&&x.size===size&&x.pattern!=='conflict');
  const calledShare=afterCall?afterCall(extra/(v.pot+cost),read?.fold):odds.share;
  const whenCalled=hu?calledShare*(v.pot+cost+extra)-cost:null;
  const item={type:total===l.maxRaiseTo?'allin':'raise',total,cost,size};
  if(hu){
   item.called=round(whenCalled);
   if(!v.sideGame&&v.street==='river'){
    item.breakEven=+(cost/(v.pot+cost)).toFixed(3);
    if(read?.fold!=null&&l.check&&v.bet===0){
     const raised=extra===opp.stack||cost===v.stack?0:read.raise;
     item.betFold=round(read.fold*v.pot+(1-read.fold-raised)*whenCalled-raised*cost);
    }
   }
  }
  items.push(item);
 }
 return items;
}

// Compact hand-time evidence for the owner's completed review. No opponent
// memory, free text, hidden cards, internal plans or identities.
export function decisionEvidence(v){
 const {equity,options}=v.analysis;
 return {policy:v.agent.version,mode:v.agent.mode,global:!!v.agent.global,estimate:[equity.n,equity.share,v.legal.call?v.publicMetrics.callOddsOnEligiblePot:null,
  options.flatMap(x=>x.type==='raise'||x.type==='allin'?[[x.total,x.called??null,x.breakEven??null]]:[])]};
}
