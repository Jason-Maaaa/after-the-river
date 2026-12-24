export const LEVEL_MS=300000;
export const BLINDS=[[5,10],[10,20],[15,30],[25,50],[50,100],[75,150],[100,200],[150,300],[200,400],[300,600],[500,1000],[1000,2000],[2000,4000],[4000,8000]];
export function newTournament(initialStack=2000){return {status:'waiting',initialStack,level:1,startedAt:null,nextLevelAt:null,placements:[],lastSettledHand:0};}
export function clockTournament(t,now=Date.now()){
 const x={...t};if(x.status!=='running')return x;
 if(x.nextLevelAt!==null&&now>=x.nextLevelAt){const n=Math.floor((now-x.nextLevelAt)/LEVEL_MS)+1;x.level=Math.min(BLINDS.length,x.level+n);x.nextLevelAt=x.level===BLINDS.length?null:x.nextLevelAt+n*LEVEL_MS;}
 return x;
}
export function beginTournamentHand(room,now=Date.now()){
 if(!room.tournament)return;
 let t=clockTournament(room.tournament,now);if(t.status==='complete')throw Error('锦标赛已结束');
 if(t.status==='waiting')t={...t,status:'running',startedAt:now,nextLevelAt:t.level===BLINDS.length?null:now+LEVEL_MS};
 const [sb,bb]=BLINDS[t.level-1];room.state.smallBlind=sb;room.state.bigBlind=bb;room.handLevel=t.level;room.tournament=t;
}
export function advanceTournament(room,now=Date.now()){
 if(!room.tournament||room.tournament.status!=='running')throw Error('锦标赛尚未开始或已结束');
 const t=clockTournament(room.tournament,now);if(t.level>=BLINDS.length)throw Error('已到最高盲注');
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
 return {...t,serverNow:now,levelDurationMs:LEVEL_MS,maxLevel:BLINDS.length,scheduledBlinds:{small:sb,big:bb},handLevel:room.handLevel??null,activeBlinds:{small:room.state.smallBlind,big:room.state.bigBlind},survivors:room.state.players.filter(p=>p.stack>0||room.state.status==='playing'&&!p.folded).length,rule:'5分钟升盲；断线仍计时；新级别仅下一手生效。手动升一级后重新计时5分钟。同手淘汰按该手起始筹码排序，相同筹码并列。'};
}
