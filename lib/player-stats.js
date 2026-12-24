// Room-local counters are persisted by the same compare-and-set as the hand.
function emptyStats(){
 return {hands:0,wins:0,losses:0,net:0,bbNet:0,bbHands:0,best:0,worst:0,sample:0,vpip:0,pfr:0,showdowns:0,recent:[],partial:false};
}
function addHand(stats,h,i){
 const player=h.players?.[i];
 if(!player||!Array.isArray(player.hole)||h.seatKinds&&h.seatKinds[i]!=='human'){
  stats.partial=true;return;
 }
 if(!player.hole.length)return; // Busted before this hand.
 const net=h.result?.net?.[i];
 if(player.hole.length!==2||!Number.isSafeInteger(net)){stats.partial=true;return;}
 stats.hands++;
 stats.net+=net;
 if(Number.isSafeInteger(h.blinds?.big)&&h.blinds.big>0){stats.bbNet+=net/h.blinds.big;stats.bbHands++;}
 if(net>0)stats.wins++;
 if(net<0)stats.losses++;
 stats.best=Math.max(stats.best,net);
 stats.worst=Math.min(stats.worst,net);
 if(h.result.reason==='showdown'&&!player.folded)stats.showdowns++;
 if(Number.isSafeInteger(h.time)){
  stats.recent.push({time:h.time,handNo:h.handNo,net});
  if(stats.recent.length>20)stats.recent.shift();
 }
 if(!h.historyComplete||!Array.isArray(h.publicActions)||!(h.blinds?.big>0))return;
 if(h.publicActions.some(a=>a.seat===i&&a.street==='preflop'&&a.automatic))return;
 let paid=false,raised=false,high=h.blinds.big;
 for(const a of h.publicActions){
  if(a.street!=='preflop')break;
  if(!Number.isSafeInteger(a.paid)||!Number.isSafeInteger(a.total))return;
  if(a.seat===i){
   if(a.paid>0&&['call','bet','raise','allin'].includes(a.type))paid=true;
   if(a.total>high&&['bet','raise','allin'].includes(a.type))raised=true;
  }
  high=Math.max(high,a.total);
 }
 stats.sample++;
 if(paid)stats.vpip++;
 if(raised)stats.pfr++;
}
export function legacyStats(history,through,i){
 const stats=emptyStats();
 let last=0;
 for(const h of history){
  if(!Number.isInteger(h.handNo)||h.handNo>through||h.handNo<=last)continue;
  if(h.handNo!==last+1)stats.partial=true;
  last=h.handNo;
  addHand(stats,h,i);
 }
 if(last!==through)stats.partial=true;
 return stats;
}
export function recordStats(room,hand){
 if(!room.playerStats){
  room.playerStats=room.seats.map((seat,i)=>seat.kind==='human'?legacyStats(room.history,hand.handNo-1,i):null);
 }
 for(const [i,stats] of room.playerStats.entries())if(stats)addHand(stats,hand,i);
}

// Page by stable room code. Only legacy rooms need the retained history.
export const STATS_SQL=`SELECT r.code,r.updated_at AS updatedAt,s.key AS seat,
 json_extract(s.value,'$.rebuyCount') AS rebuys,json_extract(s.value,'$.timeCards') AS timeCards,
 CASE WHEN EXISTS(SELECT 1 FROM json_each(r.payload,'$.seats') other WHERE other.key!=s.key AND json_extract(other.value,'$.kind')='human')
 THEN 'friends' WHEN json_extract(r.payload,'$.config.dotSeat') THEN 'dot' ELSE 'solo' END AS groupKind,
 json_extract(r.payload,'$.tournament.status') AS tournament,
 json_extract(r.payload,'$.tournament.champion') AS champion,
 json_extract(r.payload,'$.state.handNo') AS handNo,
 json_extract(r.payload,'$.state.status') AS status,
 json_extract(r.payload,'$.playerStats['||s.key||']') AS stats,
 CASE WHEN json_type(r.payload,'$.playerStats') IS NULL THEN json_extract(r.payload,'$.history') END AS history
 FROM poker_rooms r,json_each(r.payload,'$.seats') s
 WHERE json_extract(s.value,'$.kind')='human' AND json_extract(s.value,'$.user')=? AND r.code>?
 ORDER BY r.code LIMIT 8`;
export function roomStats(row){
 const through=Math.max(0,row.handNo-(row.status==='complete'?0:1));
 const s=row.stats?JSON.parse(row.stats):legacyStats(JSON.parse(row.history||'[]'),through,row.seat);
 return {...s,groupKind:row.groupKind,code:row.code,updatedAt:row.updatedAt,mode:row.tournament?'tournament':'practice',
  timeCards:row.timeCards??0,rebuys:row.rebuys??0,finished:row.tournament==='complete',champion:row.tournament==='complete'&&row.champion===row.seat};
}
