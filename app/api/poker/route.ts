import {BLINDS} from '../../../lib/tournament.js';
import {AI_MODELS} from '../../../lib/poker-models.js';
import {isRoomArchived,INSERT_ROOM_SQL,VISIBLE_ROOMS_SQL} from '../../../lib/room-retention.js';
import {env,waitUntil} from 'cloudflare:workers';
import {aiTick} from '../../../lib/deepseek-poker.js';
import {player} from '../../player';
import {getDb} from '../../../db';
import {pokerRooms} from '../../../db/schema';
import {eq} from 'drizzle-orm';
import {writeRoom} from '../../write-room';
import {loadRoster} from '../../../lib/agent-roster.js';
import {eligibleCareer,attachCareer,attachRoster} from '../../../lib/agent-memory.js';
import {loadBook} from '../../../lib/agent-book.js';
import {botFinal,nextStrategyMode,createRoom,project,assignGuest,autoSeatGuest,seatChoices,chooseSeat,transition,syncNames,indexFor,advanceClock,OFFLINE_MS,canDeal} from '../../../lib/poker-room.js';
const response=(x:unknown,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
async function code(owner:string,requestId:string){const a=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(owner+':'+requestId))).slice(0,10);return [...a].map(x=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x%32]).join('');}
export async function GET(req:Request){const actor=await player(req);if(actor instanceof Response)return actor;try{const db=getDb(),c=new URL(req.url).searchParams.get('code');if(!c){const list:any[]=(await env.DB!.prepare(VISIBLE_ROOMS_SQL).bind(actor.id,actor.id).all()).results||[];return response({
 aiModels:AI_MODELS,blindLevels:BLINDS.map(b=>b.join('/')),
 rooms:list.filter(row=>!row.archived).map(({code,handNo,seats,updatedAt,version,owner,status})=>
  ({code,handNo,seats,updatedAt,version,isOwner:owner===actor.id,playing:status==='playing'})),
 archivedRooms:list.filter(row=>row.archived).map(({code,handNo,updatedAt,closed,status})=>
  ({code,handNo:status==='cancelled'?handNo-1:handNo,updatedAt,closed:!!closed})),
 retentionNotice:'每位房主最多保留最近 5 张未结束的牌桌，进行中的牌桌优先。已结束的牌桌永久只读。'
});}if(!/^[A-Z2-9]{10}$/.test(c))return response({error:'房间码格式无效'},400);const row=await db.select().from(pokerRooms).where(eq(pokerRooms.code,c)).get();if(!row)return response({error:'房间不存在或不能访问'},404);return response({...project(JSON.parse(row.payload),actor.id,c,row.version,row.owner),archived:await isRoomArchived(env.DB!,row)});}catch{return response({error:'无法读取房间；请检查是否已加入'},403);}}
type Row=typeof pokerRooms.$inferSelect;
async function presence(code:string,user:string,room:any){
 const now=Date.now(),db=env.DB!;
 const ids=room.seats.map((s:any)=>s.user||s.pending?.user);
 const rows=await db.prepare(`SELECT p.user_id,p.seen_at,p.auto_hand,p.standing,p.guest_token,n.nickname
  FROM poker_presence p LEFT JOIN poker_profiles n ON n.user_id=p.user_id
  WHERE p.code=? AND (p.seen_at>? OR p.user_id IN (${ids.map(()=>'?').join(',')})) ORDER BY p.rowid`)
  .bind(code,now-OFFLINE_MS,...ids.map((id:string)=>id||null))
  .all<{user_id:string,seen_at:number,auto_hand:number,standing:number,guest_token:string|null,nickname:string}>();
 const seen=new Map(rows.results.map(r=>[r.user_id,r.seen_at]));
 const writes=ids.filter((id:string)=>id&&(!seen.has(id)||id===user&&now-seen.get(id)!>=4000)).map((id:string)=>
  db.prepare('INSERT INTO poker_presence(code,user_id,seen_at) VALUES(?,?,?) ON CONFLICT(code,user_id) '+(id===user?'DO UPDATE SET seen_at=MAX(seen_at,excluded.seen_at)':'DO NOTHING')).bind(code,id,now));
 if(writes.length)await db.batch(writes);
 const offline:number[]=ids.flatMap((id:string,i:number)=>id&&id!==user&&now-(seen.get(id)??now)>=OFFLINE_MS?[i]:[]);
 const auto=rows.results.filter(x=>x.auto_hand>0&&x.auto_hand===room.state.handNo).map(x=>indexFor(room,x.user_id)).filter(i=>i>=0);
 const standing=rows.results.filter(x=>x.standing).map(x=>indexFor(room,x.user_id)).filter(i=>i>=0);
 const guests=rows.results.flatMap(x=>x.guest_token&&x.nickname&&!ids.includes(x.user_id)?
  [{user:x.user_id,name:x.nickname,ticket:x.guest_token}]:[]);
 return {offline,auto,standing,guests,offlineCheck:{users:offline.map(i=>ids[i]),cutoff:now-OFFLINE_MS}};
}
export async function POST(req:Request){
 const actor=await player(req);if(actor instanceof Response)return actor;
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)return response({error:'来源不符'},403);
 try{
 const raw=await req.text();if(raw.length>5000)return response({error:'请求过大'},413);
 const a=JSON.parse(raw);
 if(typeof a.requestId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(a.requestId))return response({error:'请求标识无效'},400);
 const db=getDb();
 if(a.type==='create'){const c=await code(actor.id,a.requestId);const existing=await db.select().from(pokerRooms).where(eq(pokerRooms.code,c)).get();if(existing){if(existing.owner!==actor.id)throw Error('房间码冲突');return response({...project(JSON.parse(existing.payload),actor.id,c,existing.version,actor.id),archived:await isRoomArchived(env.DB!,existing)});}const room:any=createRoom(actor.id,actor.profile!.nickname,a.config);room.processed.push(a.requestId);await env.DB!.prepare(INSERT_ROOM_SQL).bind(c,actor.id,JSON.stringify(room),Date.now(),actor.id).run();const saved=await db.select().from(pokerRooms).where(eq(pokerRooms.code,c)).get();if(!saved)return response({error:'已有 5 桌正在行牌，请先打完一手或在最近牌桌中结束一桌'},409);if(saved.owner!==actor.id)throw Error();await presence(c,actor.id,room);return response({...project(JSON.parse(saved.payload),actor.id,c,saved.version,actor.id),archived:await isRoomArchived(env.DB!,saved)});}if(typeof a.code!=='string'||!/^[A-Z2-9]{10}$/.test(a.code))return response({error:'房间码无效'},400);const row=await db.select().from(pokerRooms).where(eq(pokerRooms.code,a.code)).get();if(!row)return response({error:'房间不存在'},404);
const room=JSON.parse(row.payload);
const key=actor.id+':'+a.requestId;
if(a.type==='close'){
 if(row.owner!==actor.id)return response({error:'只有房主可以结束牌桌'},403);
 if(room.closedAt)return response(project(room,actor.id,row.code,row.version,row.owner));
}
const visitor=indexFor(room,actor.id)<0;
if(visitor&&!['join','sync','heartbeat','seat_options'].includes(a.type))return response({error:'旁观者不能操作牌桌'},403);
const archived=await isRoomArchived(env.DB!,row);
if(archived&&(a.type==='join'||a.type==='seat_options'))return response({error:'牌桌已只读归档，仍可查看复盘',archived:true},409);
if(a.type==='seat_options'){
 // A code lookup does not enter the room, register presence or expose players or cards.
 return response({code:row.code,openSeats:seatChoices(room,actor.id),aiPending:!!room.aiPending,
  locked:!!room.tournament&&room.state.handNo>0,handNo:room.state.handNo});
}
const guestProfile={user:actor.id,name:actor.profile!.nickname};
if(a.type==='join'&&a.preferredSeat!==undefined&&!room.processed.includes(key)){
 if(chooseSeat(room,guestProfile,a.preferredSeat)){
  room.processed=[...room.processed,key].slice(-600);
  if(!await writeRoom(row,room))return response({error:'牌桌已更新，请重新选座',conflict:true},409);
  row.version++;
 }
}
// Remember admission even for a direct seat pick. A pre-start player who
// sits out when a tournament starts may still watch it afterwards.
if(visitor){
 const storage=env.DB!,now=Date.now();
 if(a.type==='join'){
  const joined=await storage.prepare(`INSERT INTO poker_presence(code,user_id,seen_at,guest_token)
   SELECT code,?,?,? FROM poker_rooms WHERE code=? AND json_extract(payload,'$.closedAt') IS NULL
   ON CONFLICT(code,user_id) DO UPDATE SET seen_at=MAX(seen_at,excluded.seen_at),guest_token=COALESCE(guest_token,excluded.guest_token)`)
   .bind(actor.id,now,crypto.randomUUID(),row.code).run();
  if(!joined.meta.changes)return response({error:'牌桌已结束'},409);
 }else{
  const guest=await storage.prepare('SELECT seen_at FROM poker_presence WHERE code=? AND user_id=? AND guest_token IS NOT NULL')
   .bind(row.code,actor.id).first<{seen_at:number}>();
  if(!guest)return response({error:'请先加入房间'},403);
  if(!archived&&now-guest.seen_at>=4000)await storage.prepare('UPDATE poker_presence SET seen_at=MAX(seen_at,?) WHERE code=? AND user_id=?').bind(now,row.code,actor.id).run();
 }
 if(a.type==='heartbeat')return response({ok:true});
 // A concurrent join or deal may have taken the seat. Re-evaluate the latest
 // room on conflict. Spectator sync retries after an in-flight model request.
 let current=row,table=room,readOnly=archived;
 for(let n=0;n<4&&!readOnly;n++){
  if(!autoSeatGuest(table,guestProfile))break;
  if(await writeRoom(current,table)){
   current={...current,version:current.version+1};
   break;
  }
  const latest=await db.select().from(pokerRooms).where(eq(pokerRooms.code,row.code)).get();
  if(!latest)throw Error();
  current=latest;table=JSON.parse(latest.payload);
  readOnly=await isRoomArchived(storage,current);
  if(readOnly&&a.type==='join')return response({error:'牌桌已只读归档，仍可查看复盘',archived:true},409);
 }
 return response({...project(table,actor.id,current.code,current.version,current.owner,false,[],true),archived:readOnly});
}
if(archived){
 if(a.type==='sync')return response({...project(room,actor.id,row.code,row.version,row.owner),archived:true});
 return response({error:'牌桌已只读归档，仍可查看复盘',archived:true},409);
}
const viewer=indexFor(room,actor.id);
const {offline:disconnected,auto,standing,guests,offlineCheck}=await presence(row.code,actor.id,room);
if(a.type==='heartbeat')return response({ok:true});
if(a.type==='stand'){
 if(typeof a.enabled!=='boolean'||room.state.handNo!==a.handNo)return response({error:'手数已变化，请重新操作'},409);
 const changed=await env.DB!.prepare(`UPDATE poker_presence SET standing=?, auto_hand=0 WHERE code=? AND user_id=? AND EXISTS(
   SELECT 1 FROM poker_rooms WHERE code=? AND json_extract(payload,'$.state.handNo')=? AND json_extract(payload,'$.closedAt') IS NULL)`)
   .bind(Number(a.enabled),row.code,actor.id,row.code,a.handNo).run();
 if(!changed.meta.changes)return response({error:'牌局已变化，请刷新'},409);
 if(auto.includes(viewer))auto.splice(auto.indexOf(viewer),1);
 if(a.enabled&&!standing.includes(viewer))standing.push(viewer);
 if(!a.enabled&&standing.includes(viewer))standing.splice(standing.indexOf(viewer),1);
}
const standingIds=standing.map(i=>room.seats[i].user);
const hostOffline=disconnected.includes(indexFor(room,row.owner));
const offline=[...new Set([...disconnected,...standing])];
if(standing.includes(viewer)&&['time_card','action','auto'].includes(a.type))return response({error:'请先回座'},409);
const view=(r:any,v:number)=>{
 const table=project(r,actor.id,row.code,v,row.owner,false,offline,false,a.historyKey);
 const waiting=actor.id===row.owner&&!r.closedAt?guests.filter(g=>!r.seats.some((s:any)=>s.user===g.user||s.pending?.user===g.user))
  .map(({ticket,name})=>({ticket,name})):[];
 return response({...table,guests:waiting,seats:table.seats.map((s:any,i:number)=>({...s,standing:standing.includes(i)})),
  autoCheckFold:r.state.status==='playing'&&r.state.handNo===room.state.handNo&&auto.includes(viewer)&&!r.state.players[viewer]?.folded});
};
if(a.type==='join'||room.processed.includes(key))return view(room,row.version);
// A guest may have arrived during the last AI turn and not yet polled again.
if(a.type==='deal'&&canDeal(room,actor.id,row.owner,offline)&&room.state.status==='complete'){
 for(const guest of guests)autoSeatGuest(room,guest);
}
// Book data is bound only to a solo room. Do not fetch it on idle polling.
const needsBook=eligibleCareer(room)&&(a.type==='deal'||room.study&&room.state.status==='playing'&&
 (!['sync','auto','stand'].includes(a.type)||offline.includes(0)||auto.includes(0)||room.clock?.until<=Date.now()));
const needsRoster=a.type==='deal'&&room.seats.some((x:any)=>x.kind==='bot');
const [privateState,roster]=await Promise.all([needsBook?loadBook(env.DB!,row.owner):null,needsRoster?loadRoster(env.DB!,nextStrategyMode(room,offline)):null]);
if(roster)attachRoster(room,roster);
const book=privateState?.book;
attachCareer(room,book);
const priorHand=room.state.handNo;
const priorCount=room.state.publicActions?.length||0;
const checks=(r:any):number[]=>r.state.handNo!==priorHand?[]:auto.filter(i=>
 r.state.publicActions?.slice(priorCount).some((x:any)=>x.seat===i&&x.automatic==='preset'));
if(['run_vote','show_cards','auto_show'].includes(a.type)){
 // Votes and card reveals are seat-local. Merge concurrent submissions only within the same hand.
 let current=row,table=room;
 for(let n=0;n<4;n++){
  if(table.processed.includes(key))return view(table,current.version);
  const state=table.state;
  if(table.closedAt||state.handNo!==a.handNo)return response({error:'手数已变化，请重新操作'},409);
  if(a.type==='run_vote'&&(!state.vote||Date.now()>=state.vote.until))return response({error:'本手投票已结束'},409);
  if(a.type==='show_cards'&&state.status!=='complete')return response({error:'本手亮牌已结束'},409);
  transition(table,actor.id,current.owner,a);
  table.processed=[...table.processed,key].slice(-600);
  if(await writeRoom(current,table))return view(table,current.version+1);
  const latest=await db.select().from(pokerRooms).where(eq(pokerRooms.code,row.code)).get();
  if(!latest)throw Error();
  current=latest;table=JSON.parse(latest.payload);
 }
 return response({error:'另一操作已先完成，请刷新',conflict:true},409);
}
if(a.type==='auto'){
 const s=room.state;
 if(typeof a.enabled!=='boolean'||s.handNo!==a.handNo||s.status!=='playing'||s.vote||s.players[viewer].folded||!s.players[viewer].stack)return response({error:'本手已无法设置预操作'},409);
 const updated=await env.DB!.prepare(`UPDATE poker_presence SET auto_hand=? WHERE code=? AND user_id=? AND EXISTS(
  SELECT 1 FROM poker_rooms WHERE code=? AND json_extract(payload,'$.state.status')='playing'
  AND json_extract(payload,'$.state.handNo')=? AND json_extract(payload,'$.closedAt') IS NULL) RETURNING auto_hand`)
  .bind(a.enabled?s.handNo:0,row.code,actor.id,row.code,s.handNo).first();
 if(!updated)return response({error:'本手已结束'},409);
 if(a.enabled&&!auto.includes(viewer))auto.push(viewer);
 if(!a.enabled&&auto.includes(viewer))auto.splice(auto.indexOf(viewer),1);
}
if(['sync','auto','stand'].includes(a.type)||a.type==='ai_tick'&&actor.id===row.owner&&botFinal(room)){
 if(!advanceClock(room,offline,Date.now(),auto,standing,hostOffline))return view(room,row.version);
 if(await writeRoom(row,room,checks(room),standingIds,[],offlineCheck))return view(room,row.version+1);
 const current=await db.select().from(pokerRooms).where(eq(pokerRooms.code,row.code)).get();
 if(!current)throw Error();
 return view(JSON.parse(current.payload),current.version);
}
if(!Number.isInteger(a.version)||a.version!==row.version)return response({error:'牌局已更新，请刷新后操作',conflict:true},409);
if(a.type==='ai_tick'){
 if(actor.id!==row.owner)return response({error:'仅房主可启动模型'},403);
 const store={
  read:async(c:string)=>db.select().from(pokerRooms).where(eq(pokerRooms.code,c)).get(),
  cas:async(c:string,v:number,r:any)=>c===row.code&&!!await writeRoom({...row,version:v},r)
 };
 const saved=await aiTick({row,user:actor.id,requestId:a.requestId,key:env.DEEPSEEK_API_KEY,endpoint:env.MODEL_API_URL,store,book,
  defer:waitUntil,replyMs:1300,log:(event:unknown)=>console.info(JSON.stringify(event))});
 if(!saved)throw Error();
 return view(JSON.parse(saved.payload),saved.version);
}
if(a.type==='deal'&&canDeal(room,actor.id,row.owner,offline)){
 const ids=room.seats.map((s:any)=>s.user||s.pending?.user).filter(Boolean);
 const profiles=await env.DB!.prepare(`SELECT user_id,nickname FROM poker_profiles WHERE user_id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all();
 syncNames(room,profiles.results);
}
const reseat=a.type==='manage_seat'&&a.enabled===true&&standing.includes(a.seat);
if(reseat&&room.state.status==='playing')return response({error:'玩家已自行暂离，本手结束后可安排回座'},409);
const next=a.type==='seat_guest'?assignGuest(room,actor.id,row.owner,guests.find(g=>g.ticket===a.ticket)):
 transition(room,actor.id,row.owner,a,offline);
if(a.type==='deal')auto.length=0;
if(a.type!=='close')advanceClock(next,offline,Date.now(),auto,standing,hostOffline);
next.processed=[...next.processed,key].slice(-600);
const reset=standing.filter(i=>reseat&&i===a.seat||!next.seats[i].user);
const returning=standingIds.filter((_,i)=>reset.includes(standing[i]));
if(!await writeRoom(row,next,checks(next),a.type==='close'?undefined:standingIds,returning,a.type==='close'?undefined:offlineCheck))return response({error:'另一操作已先完成，请刷新',conflict:true},409);
for(const i of reset){
 standing.splice(standing.indexOf(i),1);
 if(!disconnected.includes(i))offline.splice(offline.indexOf(i),1);
}
return view(next,row.version+1);
}catch(e){
 const message=(e as Error).message;
 return response({error:['请选择空闲真人席','AI 行动结束后可选座','当前座位已锁定','座位已被占用，请重新选择','当前不能调整亮牌设置','本手亮牌已结束','当前不能亮牌','当前不能调整自动发牌','当前无法快速完赛','自动发牌条件已变化','本手投票已结束','不能提交此选票','附加玩法配置无效','仅房主可以管理座位','暂时无法调整座位','锦标赛已锁定席位','请重新选择在线旁观者','没有空闲真人席','无效的真人席','请先回座','未知请求','本次行动已结束','每次行动限用一张加时卡','参局底牌不完整，请房主结束牌桌退回投入','使用后至少需保留 1 码','盲注无效','大盲不能超过初始码量','当前无法调盲','锦标赛只能选择已有级别','至少两席在线且有筹码才能发牌','牌局已变化或本次行动已结束'].includes(message)?message:'操作未完成，请重新读取并检查行动是否合法'},400);
}
}
