import {BLINDS} from '../../../lib/tournament.js';
import {AI_MODELS} from '../../../lib/poker-models.js';
import {isRoomArchived,INSERT_ROOM_SQL,UPDATE_ROOM_SQL,VISIBLE_ROOMS_SQL} from '../../../lib/room-retention.js';
import {env} from 'cloudflare:workers';
import {aiTick} from '../../../lib/deepseek-poker.js';
import {player} from '../../player';
import {getDb} from '../../../db';
import {pokerRooms} from '../../../db/schema';
import {eq,and} from 'drizzle-orm';
import {createRoom,project,transition,syncNames,indexFor,advanceClock,OFFLINE_MS,canDeal} from '../../../lib/poker-room.js';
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
 const now=Date.now();
 const db=env.DB!;
 const humans=room.seats.filter((s:any)=>s.kind==='human'&&s.user);
 const rows=await db.prepare('SELECT user_id,seen_at,auto_hand,standing FROM poker_presence WHERE code=?').bind(code).all<{user_id:string,seen_at:number,auto_hand:number,standing:number}>();
 const seen=new Map(rows.results.map(r=>[r.user_id,r.seen_at]));
 const writes=humans.filter((s:any)=>!seen.has(s.user)||s.user===user&&now-seen.get(user)!>=4000).map((s:any)=>
  db.prepare('INSERT INTO poker_presence(code,user_id,seen_at) VALUES(?,?,?) ON CONFLICT(code,user_id) '+(s.user===user?'DO UPDATE SET seen_at=MAX(seen_at,excluded.seen_at)':'DO NOTHING')).bind(code,s.user,now));
 if(writes.length)await db.batch(writes);
 const offline:number[]=room.seats.flatMap((s:any,i:number)=>s.kind==='human'&&s.user&&s.user!==user&&now-(seen.get(s.user)??now)>=OFFLINE_MS?[i]:[]);
 const auto=rows.results.filter(x=>x.auto_hand>0&&x.auto_hand===room.state.handNo).map(x=>indexFor(room,x.user_id));
 const standing=rows.results.filter(x=>x.standing).map(x=>indexFor(room,x.user_id));
 return {offline,auto,standing};

}
async function writeRoom(row:Row,room:any,checked:number[]=[],standing?:number[]){
 const db=env.DB!;
 const args=[JSON.stringify(room),Date.now(),row.code,row.version,row.owner];
 // Invalidate an automatic move or deal when a seat changed in parallel.
 let guard=checked.map(()=>' AND EXISTS(SELECT 1 FROM poker_presence WHERE code=poker_rooms.code AND user_id=? AND auto_hand=?)').join('');
 const extra=checked.flatMap(i=>[room.seats[i].user,room.state.handNo]);
 if(standing){
  const expected=standing.length?'user_id IN ('+standing.map(()=>'?').join(',')+')':'0';
  guard+=' AND NOT EXISTS(SELECT 1 FROM poker_presence WHERE code=poker_rooms.code AND standing!=('+expected+'))';
  extra.push(...standing.map(i=>room.seats[i].user));
 }
 const sql=UPDATE_ROOM_SQL.replace(' RETURNING version',guard+' RETURNING version');
 return db.prepare(sql).bind(...args,...extra).first();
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
if(a.type!=='join'&&indexFor(room,actor.id)<0)return response({error:'请先加入房间'},403);
if(await isRoomArchived(env.DB!,row)){
 if(a.type==='sync')return response({...project(room,actor.id,row.code,row.version,row.owner),archived:true});
 return response({error:'牌桌已只读归档，仍可查看复盘',archived:true},409);
}
if(room.processed.includes(key))return response(project(room,actor.id,row.code,row.version,row.owner));
const {offline:disconnected,auto,standing}=a.type==='join'||a.type==='close'?{offline:[],auto:[],standing:[]}:await presence(row.code,actor.id,room);
if(a.type==='heartbeat')return response({ok:true});
const viewer=indexFor(room,actor.id);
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
const offline=[...new Set([...disconnected,...standing])];
if(standing.includes(viewer)&&['time_card','action','auto'].includes(a.type))return response({error:'请先回座'},409);
const view=(r:any,v:number)=>{
 const table=project(r,actor.id,row.code,v,row.owner,false,offline);
 return response({...table,seats:table.seats.map((s:any,i:number)=>({...s,standing:standing.includes(i)})),
  autoCheckFold:r.state.status==='playing'&&r.state.handNo===room.state.handNo&&auto.includes(viewer)&&!r.state.players[viewer]?.folded});
};
const priorHand=room.state.handNo;
const priorCount=room.state.publicActions?.length||0;
const checks=(r:any):number[]=>r.state.handNo!==priorHand?[]:auto.filter(i=>
 r.state.publicActions?.slice(priorCount).some((x:any)=>x.seat===i&&x.automatic==='preset'));
if(a.type==='auto'){
 const s=room.state;
 if(typeof a.enabled!=='boolean'||s.handNo!==a.handNo||s.status!=='playing'||s.players[viewer].folded||!s.players[viewer].stack)return response({error:'本手已无法设置预操作'},409);
 const updated=await env.DB!.prepare(`UPDATE poker_presence SET auto_hand=? WHERE code=? AND user_id=? AND EXISTS(
  SELECT 1 FROM poker_rooms WHERE code=? AND json_extract(payload,'$.state.status')='playing'
  AND json_extract(payload,'$.state.handNo')=? AND json_extract(payload,'$.closedAt') IS NULL) RETURNING auto_hand`)
  .bind(a.enabled?s.handNo:0,row.code,actor.id,row.code,s.handNo).first();
 if(!updated)return response({error:'本手已结束'},409);
 if(a.enabled&&!auto.includes(viewer))auto.push(viewer);
 if(!a.enabled&&auto.includes(viewer))auto.splice(auto.indexOf(viewer),1);
}
if(['sync','auto','stand'].includes(a.type)){
 if(!advanceClock(room,offline,Date.now(),auto,standing))return view(room,row.version);
 if(await writeRoom(row,room,checks(room),standing))return view(room,row.version+1);
 const current=await db.select().from(pokerRooms).where(eq(pokerRooms.code,row.code)).get();
 if(!current)throw Error();
 return view(JSON.parse(current.payload),current.version);
}
if(a.type!=='join'&&(!Number.isInteger(a.version)||a.version!==row.version))return response({error:'牌局已更新，请刷新后操作',conflict:true},409);
if(a.type==='ai_tick'){if(actor.id!==row.owner)return response({error:'仅房主可启动模型'},403);const store={read:async(c:string)=>db.select().from(pokerRooms).where(eq(pokerRooms.code,c)).get(),cas:async(c:string,v:number,r:any)=>(await db.update(pokerRooms).set({payload:JSON.stringify(r),version:v+1,updatedAt:Date.now()}).where(and(eq(pokerRooms.code,c),eq(pokerRooms.version,v))).returning({version:pokerRooms.version})).length>0};const saved=await aiTick({row,user:actor.id,requestId:a.requestId,key:env.DEEPSEEK_API_KEY,endpoint:env.MODEL_API_URL,store});if(!saved)throw Error();return view(JSON.parse(saved.payload),saved.version);}
if(a.type==='deal'&&canDeal(room,actor.id,row.owner,offline)){
 const ids=room.seats.filter((s:any)=>s.kind==='human'&&s.user).map((s:any)=>s.user);
 const profiles=await env.DB!.prepare(`SELECT user_id,nickname FROM poker_profiles WHERE user_id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all();
 syncNames(room,profiles.results);
}
const next=transition(room,actor.id,row.owner,{...a,name:actor.profile!.nickname},offline);
if(a.type==='deal')auto.length=0;
if(!['close','join'].includes(a.type))advanceClock(next,offline,Date.now(),auto,standing);
next.processed=[...next.processed,key].slice(-600);
if(!await writeRoom(row,next,checks(next),['close','join'].includes(a.type)?undefined:standing))return response({error:'另一操作已先完成，请刷新',conflict:true},409);
if(a.type==='join')await presence(row.code,actor.id,next);
return view(next,row.version+1);
}catch(e){
 const message=(e as Error).message;
 return response({error:['未知请求','本次行动已结束','使用后至少需保留 1 码','盲注无效','大盲不能超过初始码量','当前无法调盲','锦标赛只能选择已有级别','至少两席在线且有筹码才能发牌','牌局已变化或本次行动已结束'].includes(message)?message:'操作未完成，请重新读取并检查行动是否合法'},400);
}
}
