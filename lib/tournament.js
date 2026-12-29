import {DEFAULT_STACK} from './multi-engine.js';
export const LEVEL_MS=300000;
export const BLINDS=[[5,10],[10,20],[15,30],[25,50],[50,100],[75,150],[100,200],[150,300],[200,400],[300,600],[500,1000],[1000,2000],[2000,4000],[4000,8000]];
export function newTournament(initialStack=DEFAULT_STACK){return {status:'waiting',initialStack,level:1,startedAt:null,nextLevelAt:null,placements:[],lastSettledHand:0};}
export function clockTournament(t,now=Date.now()){
 const x={...t};if(x.status!=='running')return x;
 if(x.holdAt!=null)now=Math.min(now,x.holdAt);
 if(x.nextLevelAt!==null&&now>=x.nextLevelAt){const n=Math.floor((now-x.nextLevelAt)/LEVEL_MS)+1;x.level=Math.min(BLINDS.length,x.level+n);x.nextLevelAt=x.level===BLINDS.length?null:x.nextLevelAt+n*LEVEL_MS;}
 return x;
}
// No polling is needed during a hold. Shift the next deadline once, on resumption.
export function resumeLevels(t,now=Date.now()){
 if(t?.holdAt==null)return;
 if(t.nextLevelAt!=null)t.nextLevelAt+=Math.max(0,now-t.holdAt);
 delete t.holdAt;
}
export function beginTournamentHand(room,now=Date.now()){
 if(!room.tournament)return;
 let t=clockTournament(room.tournament,now);if(t.status==='complete')throw Error('锦标赛已结束');
 if(t.status==='waiting')t={...t,status:'running',startedAt:now,nextLevelAt:t.level===BLINDS.length?null:now+LEVEL_MS};
 const fastHands=room.fastFinishFrom?room.state.handNo-room.fastFinishFrom:0;
 if(fastHands>0&&fastHands%2===0&&t.level<BLINDS.length){
  t.level++;t.nextLevelAt=t.level===BLINDS.length?null:now+LEVEL_MS;
 }
 const [sb,bb]=BLINDS[t.level-1];room.state.smallBlind=sb;room.state.bigBlind=bb;room.handLevel=t.level;room.tournament=t;
}
export function advanceTournament(room,now=Date.now()){
 if(!room.tournament||room.tournament.status!=='running')throw Error('锦标赛尚未开始或已结束');
 const t=clockTournament(room.tournament,now);if(t.level>=BLINDS.length)throw Error('已到最高盲注');
 if(t.holdAt!=null)t.holdAt=Math.max(t.holdAt,now);
 t.level++;t.nextLevelAt=t.level===BLINDS.length?null:now+LEVEL_MS;room.tournament=t;
}
export function settleTournament(room,now=Date.now()){
 const s=room.state;let t=room.tournament;if(!t||s.status!=='complete'||s.handNo<=t.lastSettledHand)return;
 t=clockTournament(t,now);const survivors=s.players.flatMap((p,i)=>p.stack>0?[i]:[]);
 const out=s.players.flatMap((p,i)=>p.stack===0&&s.startStacks[i]>0&&!t.placements.some(x=>x.seat===i)?[i]:[]);
 const placements=[...t.placements,...out.map(i=>({seat:i,rank:survivors.length+out.filter(j=>s.startStacks[j]>s.startStacks[i]).length+1,handNo:s.handNo,startingStack:s.startStacks[i],tie:out.filter(j=>s.startStacks[j]===s.startStacks[i]).length>1}))];
 t={...t,placements,lastSettledHand:s.handNo};
 if(survivors.length===1)t={...t,status:'complete',champion:survivors[0],finishedAt:now,nextLevelAt:null,placements:[...placements,{seat:survivors[0],rank:1,handNo:s.handNo,startingStack:s.startStacks[survivors[0]],tie:false}]};
 room.tournament=t;
}
export function tournamentView(room,now=Date.now()){
 if(!room.tournament)return null;const t=clockTournament(room.tournament,now),[sb,bb]=BLINDS[t.level-1];
 return {...t,paused:t.holdAt!=null&&now>=t.holdAt,serverNow:now,levelDurationMs:LEVEL_MS,maxLevel:BLINDS.length,scheduledBlinds:{small:sb,big:bb},handLevel:room.handLevel??null,activeBlinds:{small:room.state.smallBlind,big:room.state.bigBlind},survivors:room.state.players.filter(p=>p.stack>0||room.state.status==='playing'&&!p.folded).length,rule:'每5分钟升盲，真人离线仍计时。远程 AI 等待超过20秒后暂停升盲，新级别仅下一手生效。手动升一级后重新计时5分钟。同手淘汰按该手起始筹码排序，相同筹码并列。'};
}
