import {modeForHand} from './strategy-modes.js';
// A sample is a public decision the opponent actually faced. A hand contributes
// at most once to a given street/price group, even after several re-raises.
export function betBand(increase,pot){
 if(!(increase>0&&pot>0))return 'unknown';
 return increase<=pot/3?'small':increase<=pot?'regular':'over';
}
export function scene(room){return room.tournament?'tournament':room.config.sideGame||'none';}
export const eligibleCareer=r=>r.seats[0]?.kind==='human'&&r.seats.length>1&&r.seats.slice(1).every(x=>x.kind==='bot');
const DAY=86400000;
export const freshEnough=(x,now)=>now-x.at<90*DAY;

export function observation(hand,seat,attackers,now){
 if(!hand.historyComplete||!Array.isArray(hand.publicActions)||!(hand.blinds?.big>0))return null;
 const at=hand.time||now;
 if(!freshEnough({at},now))return null;
 let street,high=0,bet=null,pre=null;
 const paid=[],faced=[],seen=new Set();
 for(const a of hand.publicActions){
  if(street!==a.street){
   street=a.street;high=street==='preflop'?hand.blinds.big:0;
   paid.length=0;bet=null;
  }
  const increase=['raise','bet','allin'].includes(a.type)&&a.total>high;
  if(!a.automatic&&a.seat===seat){
   if(street==='preflop')pre=Math.max(pre??0,increase?2:a.paid>0?1:0);
   else if(bet&&bet.seat!==seat&&attackers.includes(bet.seat)&&!seen.has(bet.key)&&
     (increase||['fold','call','allin'].includes(a.type))){
    seen.add(bet.key);
    faced.push([street,bet.band,increase?'raise':a.type==='fold'?'fold':'call']);
   }
  }
  if(increase){
   const toCall=Math.max(0,high-(paid[a.seat]||0));
   const band=betBand(a.total-high,a.potBefore+toCall);
   bet=a.automatic?null:{seat:a.seat,band,key:street+'/'+band};
   high=a.total;
  }
  paid[a.seat]=a.total;
 }
 return pre==null&&!faced.length?null:{at,pre,faced};
}

// Shrink small samples towards neutral, discount old evidence. Separate a real
// change of behaviour from a noisy or missing observation.
function summarize(samples,preflop,now){
 let n=0,fold=0,call=0,raise=0;
 for(const [at,outcome] of samples){
  const w=2**(-Math.max(0,now-at)/(30*DAY));
  n+=w;
  if(outcome==='fold'||outcome===0)fold+=w;
  if(outcome==='call'||outcome===1)call+=w;
  if(outcome==='raise'||outcome===2)raise+=w;
 }
 const rate=k=>+(k/(n+4)).toFixed(3);
 const rates={fold:rate(fold+2),call:rate(call+1),raise:rate(raise+1)};
 let pattern=null;
 if(n>=7.5){
  if(preflop){
   if((call+raise+2)/(n+4)>=.45&&rate(call+1)>=.25)pattern='loose_passive';
   else if(rates.raise>=.35)pattern='frequent_raiser';
  }else if(rates.fold>=.65)pattern='folds_often';
  else if(rates.call>=.65)pattern='calls_often';
  else if(rates.raise>=.4)pattern='raises_often';
 }
 return {n:samples.length,effective:+n.toFixed(1),pattern,...rates};
}

export function readEvidence(samples,preflop,now){
 const all=summarize(samples,preflop,now),recent=summarize(samples.slice(-24),preflop,now);
 const past=summarize(samples.slice(0,-24),preflop,now);
 const change=recent.pattern&&past.pattern&&recent.pattern!==past.pattern;
 if(change)return {...recent,pattern:'conflict',prior:past.pattern,latest:recent.pattern};
 // A neutral current window must be able to retire an old label.
 return recent.effective>=7.5?recent:all;
}

export function contextReads(rows,seat,street,window,now){
 if(street==='preflop'){
  const samples=rows.filter(x=>x.pre!=null).map(x=>[x.at,x.pre]);
  const read=readEvidence(samples,true,now);
  return read.pattern?[{seat,window,pattern:read.pattern,n:read.n,raise:read.raise,
   ...(read.prior?{prior:read.prior,latest:read.latest}:{})}]:[];
 }
 const bySize=new Map();
 for(const row of rows)for(const [stage,band,action] of row.faced){
  if(stage!==street||band==='unknown')continue;
  if(!bySize.has(band))bySize.set(band,[]);
  bySize.get(band).push([row.at,action]);
 }
 const results=[];
 for(const [size,samples] of bySize){
  const read=readEvidence(samples,false,now);
  if(read.effective>=7.5)results.push({seat,window,size,...read});
 }
 return results;
}

// Request-only handle. A room JSON serialization cannot persist a copy of an account book.
const career=Symbol('career');
export function attachCareer(room,book){
 if(eligibleCareer(room)&&book)room[career]=book;
}
export function currentBook(room){
 const b=room[career];
 return b?.enabled&&b.epoch===room.study?.epoch?b:null;
}
const shared=Symbol('global policies');
export function attachRoster(room,roster){
 room[shared]=roster;
}
export function openStudy(room){
 delete room.study;
 const b=room[career],roster=room[shared];
 if(!roster&&(!b?.enabled||!eligibleCareer(room)))return;
 const policies={};
 const mode=modeForHand(room);
 const solo=eligibleCareer(room);
 for(const seat of room.seats){
  if(seat.kind!=='bot')continue;
  const style=seat.style,track=roster?.[style],agent=track?.agent;
  if(track?.mode&&track.mode!==mode)throw Error('strategy mode mismatch');
  const pinned=solo?b?.agents[style]?.pins?.[mode]:null;
  const policy=pinned||agent?.versions.find(v=>v.number===agent.active);
  if(policy)policies[style]={number:policy.number,settings:{...policy.settings},
   ...(pinned?{pinned:true,legacy:!!pinned.legacy}:{})};
 }
 room.study={shared:!!roster,mode,policies,...(b?.enabled?{epoch:b.epoch}:{})};
}
export function stylePolicy(room,style){
 // Old in-flight hands may still have a V28 private snapshot.
 return room.study?.shared||currentBook(room)?room.study.policies[style]:undefined;
}
export function readOpponent(room,v,seat,now){
 const game=scene(room);
 const stored=seat===0?currentBook(room)?.agents[v.style]?.scenes[game]:null;
 // The same hand is in both room history and the book. Use only one source.
 const many=v.position.dealtSeats.length>2;
 const rows=stored?stored.rows.filter(x=>freshEnough(x,now)&&x.multi===many):
  room.history.slice(-100).filter(h=>h.handNo<room.state.handNo&&h.result&&(h.dealtCount==null||(h.dealtCount>2)===many))
   .map(h=>observation(h,seat,[v.player],now)).filter(Boolean);
 return contextReads(rows,seat,v.street,stored?'career':v.street==='preflop'?'recent':'against_me',now);
}
