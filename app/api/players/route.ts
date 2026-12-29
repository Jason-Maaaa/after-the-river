import {env} from 'cloudflare:workers';
import {getProfile,player,profileFields,reply} from '../../player';
import type {Profile} from '../../player';
import {bookmarkSnapshot,CHAT_INSERT,CHAT_LIST,CHAT_REVISION,CHAT_WITHDRAW,CHAT_TRIM,cleanName,cleanText} from '../../../lib/player-tools.js';
import {createRoom} from '../../../lib/poker-room.js';
import {STATS_SQL,roomStats} from '../../../lib/player-stats.js';
import {indexHistory,SCORES_SQL} from '../../../lib/scoreboard.js';

const validCode=(code:unknown):code is string=>typeof code==='string'&&/^[A-Z2-9]{10}$/.test(code);
const bad=(error='参数无效',status=400)=>reply({error},status);
const profileView=(r:Profile|null)=>r&&{...r,preset:r.preset?JSON.parse(r.preset):null};
const conflict=()=>bad('资料已在另一页面更新，请刷新后重试',409);

export async function GET(req:Request){
 try{
  const query=new URL(req.url).searchParams,part=query.get('part'),code=query.get('code');
  const p=await player(req,!part);
  if(p instanceof Response)return p;
  const db=env.DB!;
  if(!part)return reply({tag:p.tag,profile:profileView(p.profile)});
  if(part==='scores'){
   if(!await indexHistory(db))return reply({indexing:true});
   const scores=await db.prepare(SCORES_SQL).bind(p.id).all();
   return reply({rows:scores.results});
  }
  if(part==='stats'){
   const after=query.get('after')||'';
   if(after&&!validCode(after))return bad();
   const rows=(await db.prepare(STATS_SQL).bind(p.id,after).all()).results;
   return reply({tables:rows.map(roomStats),after:rows.length===8?rows[7].code:null});
  }
  if(part==='bookmarks'){
   const rows=await db.prepare('SELECT code,hand,note,updated_at AS updatedAt FROM poker_bookmarks WHERE user_id=? ORDER BY updated_at DESC').bind(p.id).all();
   return reply({items:rows.results});
  }
  if(part==='chat'){
   const revision=await db.prepare(CHAT_REVISION).first<string>('revision');
   if(revision===query.get('revision'))return reply({revision});
   const messages=await db.prepare(CHAT_LIST).bind(p.id).all();
   return reply({revision,messages:messages.results});
  }
  if(!validCode(code))return bad();
  if(part==='bookmark'){
   const row=await db.prepare('SELECT snapshot,note FROM poker_bookmarks WHERE user_id=? AND code=? AND hand=?').bind(p.id,code,Number(query.get('hand'))).first<{snapshot:string,note:string}>();
   return row?reply({...JSON.parse(row.snapshot),note:row.note}):bad('收藏不存在',404);
  }
  return bad();
 }catch{return bad('暂时无法读取，请重试',503);}
}

export async function POST(req:Request){
 try{
  if(req.headers.get('origin')!==new URL(req.url).origin||!req.headers.get('content-type')?.startsWith('application/json'))return bad('来源无效',403);
  const raw=await req.text();
  if(raw.length>5000)return bad('内容过长',413);
  let a;
  try{a=JSON.parse(raw);}catch{return bad();}
  if(!a||typeof a.type!=='string')return bad();
  const p=await player(req,a.type==='register');
  if(p instanceof Response)return p;
  if(req.headers.get('X-Poker-Account')!==p.tag)return reply({reset:true,error:'账号已变更'},409);
  const db=env.DB!,now=Date.now(),{code,hand}=a;
  if(a.type==='register'||a.type==='rename'){
   const name=cleanName(a.nickname);
   if(!name)return bad('请填写 1–16 个可见字符，避开“我”“你”、系统和 AI 席位名称。');
   if(a.type==='register'){
    await db.prepare('INSERT INTO poker_profiles(user_id,nickname,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO NOTHING').bind(p.id,name,now,now).run();
    const profile=await getProfile(p.id);
    return profile?.nickname===name?reply({profile:profileView(profile)}):conflict();
   }
   if(a.version!==p.profile!.updatedAt)return conflict();
   const row=await db.prepare(`UPDATE poker_profiles SET nickname=?,updated_at=? WHERE user_id=? AND updated_at=? RETURNING ${profileFields}`)
    .bind(name,Math.max(now,a.version+1),p.id,a.version).first<Profile>();
   return row?reply({profile:profileView(row)}):conflict();
  }
  if(a.type==='preset'){
   if(a.version!==p.profile!.updatedAt)return conflict();
   let config;
   try{config=createRoom(p.id,p.profile!.nickname,a.config).config;}catch{return bad('请检查人数、模型、盲注和初始码量');}
   const row=await db.prepare(`UPDATE poker_profiles SET preset=?,updated_at=? WHERE user_id=? AND updated_at=? RETURNING ${profileFields}`)
    .bind(JSON.stringify(config),Math.max(now,a.version+1),p.id,a.version).first<Profile>();
   return row?reply({profile:profileView(row)}):conflict();
  }
  if(a.type==='chat'){
   if(Object.keys(a).some(k=>!['type','body','requestId'].includes(k)))return bad('这里只能发送公共消息');
   const body=cleanText(a.body,200);
   if(!body||typeof a.requestId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(a.requestId))return bad('请输入 1–200 个可见字符');
   if(/#join=|chatgpt\.site\/poker|^(?:房间码[：: ]*)?[A-HJ-NP-Z2-9]{10}$/i.test(body))return bad('请勿在公共聊天里分享房间码或邀请链接');
   const [, , found]=await db.batch([
    db.prepare(CHAT_INSERT).bind(p.id,a.requestId,body,now),
    db.prepare(CHAT_TRIM),
    db.prepare('SELECT id FROM poker_public_chat WHERE user_id=? AND request_id=?').bind(p.id,a.requestId)
   ]);
   return found.results.length?reply({sent:true}):bad('发送太快，请稍后重试',429);
  }
  if(a.type==='withdraw'){
   if(!Number.isSafeInteger(a.id)||a.id<=0)return bad();
   const row=await db.prepare(CHAT_WITHDRAW).bind(a.id,p.id).first();
   return row?reply({withdrawn:true}):bad('该消息无法撤回',404);
  }
  if(!validCode(code))return bad();
  if(!Number.isSafeInteger(hand)||hand<=0)return bad();
  if(a.type==='unstar'){
   await db.prepare('DELETE FROM poker_bookmarks WHERE user_id=? AND code=? AND hand=?').bind(p.id,code,hand).run();
   return reply({saved:false});
  }
  if(a.type==='star'){
   const note=a.note===''?'':cleanText(a.note,300);
   if(note===null)return bad('笔记限 300 个可见字符');
   const updated=await db.prepare('UPDATE poker_bookmarks SET note=?,updated_at=? WHERE user_id=? AND code=? AND hand=? RETURNING hand').bind(note,now,p.id,code,hand).first();
   if(updated)return reply({saved:true});
   const row=await db.prepare('SELECT owner,payload FROM poker_rooms WHERE code=?').bind(code).first<{owner:string,payload:string}>();
   const snapshot=row&&bookmarkSnapshot(JSON.parse(row.payload),p.id,row.owner,hand);
   if(!snapshot)return bad('该手不存在、未结算或记录过大，无法收藏',404);
   await db.prepare('INSERT INTO poker_bookmarks(user_id,code,hand,note,snapshot,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,code,hand) DO UPDATE SET note=excluded.note,updated_at=excluded.updated_at').bind(p.id,code,hand,note,snapshot,now).run();
   return reply({saved:true});
  }
  return bad();
 }catch{return bad('保存失败，请稍后重试',503);}
}
