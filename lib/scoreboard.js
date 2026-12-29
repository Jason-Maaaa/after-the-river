import {modeFor} from './strategy-modes.js';
import {AGENT_CODES} from './poker-styles.js';

// Use the seats dealt in, never the number left at showdown or the current guest list.
function handMode(room,h){
 const count=h.dealtCount??h.players.filter(p=>p?.hole?.length===2).length;
 if(room.tournament||h.tournamentLevel)return 'tournament';
 if(h.result.side?.kind==='squid'||h.result.side?.kind==='mushroom')return h.result.side.kind;
 return count>=2?modeFor(room,count):'unknown';
}

const identity=s=>s.kind==='human'?s.user:s.kind==='dot'?'dot':AGENT_CODES[s.style];
function credit(entry,mode,points,hands=1){
 const total=entry.scores[mode]??={points:0,hands:0};
 total.points+=points;
 total.hands+=hands;
}
function applyHand(card,room,h){
 if(!h.result||!Array.isArray(h.players)||!Number.isInteger(h.handNo)||h.handNo<=card.through)return;
 const mode=handMode(room,h);
 room.seats.forEach((s,i)=>{
  const net=h.result.net?.[i];
  if(h.players[i]?.hole?.length!==2||!Number.isSafeInteger(net)||h.handNo<(s.firstHand??1))return;
  const key=identity(s);
  if(!key)return;
  const entry=card.entries[i]??={kind:s.kind,key,scores:{}};
  credit(entry,mode,net);
 });
 card.through=h.handNo;
}

// V32 and older rooms can have more lifetime hands than retained replays.
// Only a fixed game format can safely absorb the missing historical balance.
export function scorecard(room){
 if(room.scorecard)return room.scorecard;
 const s=room.state,through=Math.max(0,s.handNo-(s.status==='complete'?0:1));
 const card={through:0,entries:room.seats.map(()=>null)};
 let missing=false;
 for(const hand of room.history){
  if(hand.handNo>through||hand.handNo<=card.through)continue;
  if(hand.handNo!==card.through+1)missing=true;
  applyHand(card,room,hand);
 }
 if(missing||card.through!==through){
  const fixed=modeFor(room,2);
  const mode=fixed==='headsUp'&&room.seats.length>2?'unknown':fixed;
  room.seats.forEach((seat,i)=>{
   const stats=room.playerStats?.[i],p=s.players[i];
   const key=identity(seat);
   if(!key||!p)return;
   const entry=card.entries[i]??={kind:seat.kind,key,scores:{}};
   const known=Object.values(entry.scores);
   const hands=known.reduce((n,x)=>n+x.hands,0),points=known.reduce((n,x)=>n+x.points,0);
   const exact=stats&&!stats.partial;
   const balance=p.stack+(s.side?.held[i]||0)+(s.status==='playing'?p.committed:0);
   const net=exact?stats.net:balance+(seat.timeCards||0)*10-(s.initialStack??1000)*(1+(seat.rebuyCount||0));
   const extra=exact?Math.max(0,stats.hands-hands):0;
   if(Number.isSafeInteger(net)&&(extra||net!==points)){
    credit(entry,mode,net-points,extra);
    if(!exact)entry.scores[mode].partial=true;
   }
  });
 }
 card.through=through;
 return card;
}

// Called after side-game settlement and before old hands are trimmed.
export function recordScores(room,hand){
 if(room.scorecard)applyHand(room.scorecard,room,hand);
 else room.scorecard=scorecard(room);
}

// Read the winning room version in the same transaction as the compare-and-set.
// Replays, delayed requests and backfill cannot replace a newer snapshot.
export const SAVE_SCORES=`INSERT INTO poker_room_scores(code,through,entries)
 SELECT code,json_extract(payload,'$.scorecard.through'),json_extract(payload,'$.scorecard.entries')
 FROM poker_rooms WHERE code=? AND version=? AND json_type(payload,'$.scorecard.entries')='array'
 ON CONFLICT(code) DO UPDATE SET through=excluded.through,entries=excluded.entries
 WHERE excluded.through>poker_room_scores.through`;

const missingRooms=`SELECT r.code,r.payload FROM poker_rooms r
 LEFT JOIN poker_room_scores c ON r.code=c.code WHERE c.code IS NULL ORDER BY r.code LIMIT 6`;
export async function indexHistory(db){
 // Bound memory on installations with many large archived tables.
 for(let batch=0;batch<4;batch++){
  const {results}=await db.prepare(missingRooms).all();
  if(!results.length)return true;
  await db.batch(results.map(({code,payload})=>{
   const card=scorecard(JSON.parse(payload));
   return db.prepare('INSERT OR IGNORE INTO poker_room_scores(code,through,entries) VALUES(?,?,?)')
    .bind(code,card.through,JSON.stringify(card.entries));
  }));
  if(results.length<6)return true;
 }
 return false;
}

// Group by stable identities, not by nickname. Only the caller sees their own
// unclassified legacy balance. Do not return account IDs or room codes.
export const SCORES_SQL=`WITH totals AS (
 SELECT e.value->>'kind' AS kind,e.value->>'key' AS identity,m.key AS mode,
 SUM(m.value->>'points') AS points,SUM(m.value->>'hands') AS hands,
 MAX(COALESCE(m.value->>'partial',0)) AS partial
 FROM poker_room_scores r,json_each(r.entries) e,json_each(e.value,'$.scores') m
 GROUP BY kind,identity,m.key
)
SELECT t.kind,t.mode,t.points,t.hands,t.partial,
 CASE WHEN t.kind='human' THEN p.nickname ELSE t.identity END AS name,
 (t.kind='human' AND t.identity=?1) AS mine
 FROM totals t LEFT JOIN poker_profiles p ON t.kind='human' AND p.user_id=t.identity
 WHERE t.mode IN ('headsUp','multi','squid','mushroom','tournament')
 OR (t.mode='unknown' AND t.kind='human' AND t.identity=?1)
 ORDER BY t.points DESC,t.hands DESC,name,t.kind,t.identity`;
