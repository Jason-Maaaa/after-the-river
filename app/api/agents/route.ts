import {env,waitUntil} from 'cloudflare:workers';
import {player,reply} from '../../player';
import {bookView,loadBook,editBook,saveBook} from '../../../lib/agent-book.js';
import {MODES} from '../../../lib/strategy-modes.js';
import {claimTraining,finishTraining,loadRoster} from '../../../lib/agent-roster.js';

export async function GET(req:Request){
 const actor=await player(req);if(actor instanceof Response)return actor;
 const mode=new URL(req.url).searchParams.get('mode')??'headsUp';
 if(!MODES.includes(mode))return reply({error:'请检查牌风和策略版本'},400);
 const [personal,roster]=await Promise.all([loadBook(env.DB!,actor.id),loadRoster(env.DB!,mode,true)]);
 return reply(bookView(personal,roster));
}

export async function POST(req:Request){
 const actor=await player(req);if(actor instanceof Response)return actor;
 const origin=req.headers.get('origin');
 if(origin&&origin!==new URL(req.url).origin)return reply({error:'来源不符'},403);
 const raw=await req.text();
 if(raw.length>500)return reply({error:'请求过大'},413);
 let a;
 try{a=JSON.parse(raw);}catch{return reply({error:'请求标识无效'},400);}
 if(typeof a?.requestId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(a.requestId)||!Number.isSafeInteger(a.revision))
  return reply({error:'请求标识无效'},400);
 const mode=a.mode??'headsUp';
 if(!MODES.includes(mode))return reply({error:'请检查牌风和策略版本'},400);
 const db=env.DB!;
 const [state,roster]=await Promise.all([loadBook(db,actor.id),loadRoster(db,mode,true)]);
 if(a.requestId===state.book.lastEdit)return reply(bookView(state,roster));
 const conflict=()=>reply({error:'档案已更新，请刷新后重试'},409);
 if(a.revision!==state.revision)return conflict();
 if(['pin','train'].includes(a.type)&&a.scope!=='site')return conflict();
 let train;
 try{train=editBook(state.book,a,roster);}
 catch(e){
  if((e as Error).message==='busy')return reply({error:'训练尚未就绪，请稍后再试'},429);
  return reply({error:'请检查牌风和策略版本'},400);
 }
 state.book.lastEdit=a.requestId;
 if(!await saveBook(db,actor.id,state).first())return conflict();
 state.revision++;
 if(train){
  const job=await claimTraining(db,train,mode,true);
  if(!job)return conflict();
  roster[train]={...roster[train],...job,siteHands:roster[train].siteHands};
  waitUntil(finishTraining(db,job).catch(()=>console.warn('Shared training interrupted')));
 }
 return reply(bookView(state,roster));
}
