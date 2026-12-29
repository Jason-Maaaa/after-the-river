import {STYLE_IDS} from './poker-styles.js';
import {initialPolicy,pairedHands,verdict} from './agent-policy.js';
import {SPECIAL_MOVES,validMode} from './strategy-modes.js';
import {variantPairs} from './variant-play.js';
import {observeSeat,decisionRoll,rememberAction} from './table-agent.js';

// Only aggregate AI decision exposure affects the curriculum. Bound its
// influence and give under-tested fields priority so rarer streets still train.
function priority(field,stages,trials){
 const weight=field==='open'?stages.preflop:field==='size'||field==='defense'?stages.river:
  field==='flop'||field==='turn'?stages[field]:(stages.flop+stages.turn+stages.river)/3;
 return (1+2*weight/Math.max(1,...Object.values(stages)))/(1+(trials[field]||0));
}

function proposed(style,p,stages,trials,mode){
 const base=initialPolicy(style,mode);
 const moves=[['size',12,24],['open',25,50],['defense',4,8],['flop',10,20],['value',-4,8],['turn',10,20],['bluff',-4,8]];
 if(SPECIAL_MOVES[mode])moves.unshift(SPECIAL_MOVES[mode]);
 const score=k=>!stages?1/(1+(trials[k]||0)):SPECIAL_MOVES[mode]?.[0]===k?
  3/(1+(trials[k]||0)):priority(k,stages,trials);
 moves.sort((a,b)=>score(b[0])-score(a[0]));
 for(const [field,step,limit] of moves){
  // Use this field's count, not the whole mode's generation. Weighting the
  // schedule can otherwise cause one parameter to move only one way forever.
  const sign=(trials[field]||0)%2?-1:1;
  for(const diff of [step*sign,-step*sign]){
   const next=p[field]+diff;
   if(next>=(field==='open'?200:1)&&next<=(field==='open'?350:115)&&Math.abs(next-base[field])<=limit)
    return {field,diff,settings:{...p,[field]:next}};
  }
 }
 throw Error('no eligible strategy update');
}

// A final veto for proxy-only improvements. Use the real seat observation, its
// synthetic table history and its chosen action on fresh deals, without any API.
export async function replayCandidate(mode,style,old,next,pool,seed){
 const n={multi:512,squid:256,mushroom:256,tournament:128}[validMode(mode)];
 if(!n)throw Error('replay mode');
 const {actionChanges,changed,sum,bestGain}=await variantPairs(mode,old,next,pool,seed,n,
  {style,observeSeat,decisionRoll,rememberAction});
 return {n,actionChanges,changed,delta:+(sum/n).toFixed(5),pass:changed>=10&&sum>bestGain};
}

export async function trainStyle(style,agent,seed,at,context={}){
 const current=agent.versions.find(v=>v.number===agent.active);
 if(!current)throw Error('strategy version missing');
 const mode=validMode(context.mode??'headsUp');
 const {field,diff,settings}=proposed(style,current.settings,context.stages,agent.trials,mode);
 const base=STYLE_IDS.map(id=>initialPolicy(id,mode));
 const compare=async(pool,draw,n)=>mode==='headsUp'?
  pairedHands(current.settings,settings,pool,draw,n,field,initialPolicy(style)):
  verdict(await variantPairs(mode,current.settings,settings,pool,draw,n),n);
 const trial=await compare(context.opponents||base,seed,2048);
 // New deals, independent baseline opponents, and the exact same rule set.
 const unseen=base.map((x,i)=>({...x,defense:Math.max(1,x.defense+(i%2?-4:4)),bluff:x.bluff+3}));
 const test=await compare(unseen,seed^0xa5962b43,4096);
 const replay=mode!=='headsUp'&&trial.pass&&test.pass?
  await replayCandidate(mode,style,current.settings,settings,context.opponents||base,seed^0x5f3756ab):null;
 const accepted=trial.pass&&test.pass&&(!replay||replay.pass);
 const event={at,seed,mode,from:current.number,field,diff,trial,test,accepted};
 if(replay)event.replay=replay;
 agent.trials[field]=(agent.trials[field]||0)+1;
 agent.attempts++;
 agent.trained+=trial.n+test.n+(replay?.n||0);
 if(accepted){
  agent.promoted++;agent.active=agent.promoted+1;
  agent.versions.push({number:agent.active,settings,at});
  if(agent.versions.length>7)agent.versions.splice(1,1);
  event.to=agent.active;
 }
 agent.log=[event,...agent.log].slice(0,10);
 return event;
}
