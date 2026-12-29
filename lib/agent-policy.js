import {rank7,sampler} from './agent-analysis.js';
import {betBand} from './agent-memory.js';
import {modeDefaults,validMode} from './strategy-modes.js';
import {variantChoice} from './variant-play.js';

// Public, bounded preferences. Values are percentages (equity, bluff frequency,
// pot fraction, and extra equity required over the price to catch a bluff).
// Last three fields are raise-to in percent of BB, flop and turn in percent of pot.
const defaults={
 tight:[77,3,55,15,270,43,60],balanced:[69,9,61,9,240,34,57],loose:[63,10,48,5,220,30,46],aggro:[68,23,90,7,290,63,80],
 expert:[66,11,63,8,250,37,62],lag:[65,17,73,6,230,46,69],tag:[73,6,76,12,275,55,70],gto:[71,13,74,10,250,33,66]
};
export function initialPolicy(style,mode='headsUp'){
 const [value,bluff,size,defense,open,flop,turn]=defaults[style];
 return modeDefaults({value,bluff,size,defense,open,flop,turn},mode);
}

function bet(policy,share,roll,pattern){
 const target=pattern==='calls_often'?policy.value-4:policy.value;
 if(share*100>=target)return 'value';
 if(share>.24||pattern==='calls_often'||pattern==='raises_often')return null;
 const chance=policy.bluff+(pattern==='folds_often'?28:0);
 return roll*100<chance?'pressure':null;
}
const defend=(policy,share,price)=>share>=price+policy.defense/100;

// An opening filter using the two private cards only. It is not solver equity.
function opening(a,b){
 const x=a%13,y=b%13;
 return Math.min(.9,.245+(x+y)/49+(x===y?.24:0)+(Math.floor(a/13)===Math.floor(b/13)?.04:0)-(Math.abs(x-y)>5?.035:0));
}
const opens=(p,rank)=>rank>=.49+(p.value-69)/200;
const sizeFor=(p,street)=>street==='river'?p.size:p[street];

// For unmatched heads-up spots and already-dealt V29 hands only.
export function styleAdjustment(style,policy){
 if(!policy||policy.number===1)return;
 const p=policy.settings,base=initialPolicy(style);
 const shift={};
 for(const k of Object.keys(base)){
  if(p[k]!==base[k])shift[k]=(p[k]-base[k])/2;
 }
 return Object.keys(shift).length?shift:undefined;
}

// An advisory plan for the model and an executable one for the local player.
// Restrict the trained policy to the same spot it was tested in.
export function strategyChoice(v,policy,roll){
 const mode=v.agent?.mode;
 if(mode&&mode!=='headsUp')return variantChoice(v,validMode(mode),policy?.settings||initialPolicy(v.style,mode),roll);
 if(v.sideGame||v.competition?.mode!=='practice'||(!mode&&v.opponents.length!==1)||
   v.opponents.filter(o=>!o.folded).length!==1)return null;
 const l=v.legal,e=v.analysis.equity,p=policy?.settings||initialPolicy(v.style),opp=v.opponents.find(o=>!o.folded);
 if(v.street==='preflop'){
  if(v.position.label!=='BTN/SB'||v.publicActions.length||!l.raise||!opens(initialPolicy(v.style),opening(...v.hole)))return null;
  const amount=Math.max(l.minRaiseTo,Math.round(v.bigBlind*p.open/100));
  if(amount>l.maxRaiseTo||amount>opp.stack+opp.bet)return null;
  return {type:'raise',amount,goal:'pressure'};
 }
 if(l.call&&e.neverLoses&&!l.raise)return {type:'call',goal:'realize'};
 if(v.street==='river'&&l.call&&v.bet===0&&v.position.postflopRelative==='out_of_position'&&e.share<.77){
  const price=v.publicMetrics.callOddsOnEligiblePot;
  return defend(p,e.share,price)?{type:'call',goal:'realize'}:{type:'fold',goal:'reassess'};
 }
 if(!l.check||!l.raise||v.position.postflopRelative!=='in_position'||v.bet)return null;
 const amount=Math.max(l.minRaiseTo,Math.round(v.pot*sizeFor(p,v.street)/100));
 if(amount>l.maxRaiseTo||amount>opp.stack)return null;
 const read=v.agent.reads.find(x=>x.size===betBand(amount,v.pot));
 const goal=bet(p,e.share,roll,read?.pattern);
 return goal?{type:'raise',amount,goal}:{type:'check',goal:'realize'};
}

// Estimate each player's strength independently with their own cards and the
// public board. Sampling cannot exclude the other seat's actual private cards.
function strength(board,a,b,random){
 const own=[...board,0,0,0,0],other=[...board,0,0,0,0];
 own.length=other.length=7;
 own[5]=a;own[6]=b;
 const n=board.length===5?24:12;
 let share=0;
 for(let k=0;k<n;k++){
  for(let j=board.length;j<=6;j++){
   let c;
   let pos;
   do{c=Math.floor(random()*52);pos=other.indexOf(c);}while(c===a||c===b||(pos>=0&&pos<j));
   other[j]=c;
   if(j<5)own[j]=c;
  }
  const me=rank7(own),opp=rank7(other);
  share+=me>opp?1:me===opp?.5:0;
 }
 return share/n;
}

// A bounded heads-up game tree. Blinds 0.5/1, 100 BB stacks, one in-position
// bet per street, then call or fold. A pair uses identical deals, independent
// seat observations and common random draws until settlement.
export function pairedHands(old,next,group,seed,n,field,base=old){
 const random=sampler(seed),deck=Array.from({length:52},(_,i)=>i);
 const entry={open:0,flop:1,value:1,bluff:1,turn:2}[field]??3;
 const streets=['preflop','flop','turn','river'];
 const startPot=[1.5,5,10,10][entry];
 const attacking=field!=='defense';
 let sum=0,squares=0,changed=0;
 for(let i=0;i<n;i++){
  for(let j=0;j<9;j++){
   const k=j+Math.floor(random()*(52-j)),x=deck[k];deck[k]=deck[j];deck[j]=x;
  }
  const opp=group[Math.floor(random()*group.length)];
  const first=opening(deck[5],deck[6]),second=opening(deck[7],deck[8]);
  if(entry===0&&!opens(base,first))continue; // Both would take the same line.
  const rounds=[];
  for(let j=Math.max(1,entry);j<=3;j++){
   const board=deck.slice(0,j+2);
   rounds.push([streets[j],strength(board,deck[5],deck[6],random),
    strength(board,deck[7],deck[8],random),random()]);
  }
  const board=deck.slice(0,5);
  const won=Math.sign(rank7([...board,deck[5],deck[6]])-rank7([...board,deck[7],deck[8]]));
  function play(policy){
   const actor=attacking?policy:opp,caller=attacking?opp:policy;
   let paid=startPot/2;
   if(!entry){
    paid=actor.open/100;
    if(!defend(caller,second,(paid-1)/(2*paid)))return 1;
   }
   for(const [street,share,defense,roll] of rounds){
    if(!bet(actor,share,roll))continue;
    const extra=Math.min(100-paid,paid*2*sizeFor(actor,street)/100);
    if(!defend(caller,defense,extra/(2*(paid+extra))))return paid;
    paid+=extra;
    if(paid>=100)break;
   }
   return won*paid;
  }
  const delta=(play(next)-play(old))*(attacking?1:-1)/startPot;
  if(delta)changed++;
  sum+=delta;squares+=delta*delta;
 }
 return verdict({sum,squares,changed},n);
}
export function verdict({sum,squares,changed,...detail},n){
 const mean=sum/n,err=Math.sqrt(Math.max(0,(squares-n*mean*mean)/(n*(n-1))));
 const lower=mean-2.58*err;
 return {n,changed,...detail,delta:+mean.toFixed(5),lower:+lower.toFixed(5),pass:changed>=10&&lower>0};
}
export function initialAgent(style,mode='headsUp'){
 return {active:1,attempts:0,trained:0,promoted:0,trials:{},
  versions:[{number:1,settings:initialPolicy(style,mode)}],log:[]};
}
