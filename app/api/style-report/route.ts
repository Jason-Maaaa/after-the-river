import {env} from 'cloudflare:workers';
import {player,reply} from '../../player';
import {REPORT_SQL,reportFacts,analyzeStyle} from '../../../lib/style-report.js';
import {MODEL_LEASE_MS} from '../../../lib/model-api.js';
import {DEFAULT_MODEL} from '../../../lib/poker-models.js';

type Saved={report:string|null,locked_until:number};
async function reports(id:string){
 const row=await env.DB!.prepare('SELECT report,locked_until FROM poker_reports WHERE user_id=?').bind(id).first<Saved>();
 return {byScope:JSON.parse(row?.report||'{}'),busy:(row?.locked_until||0)>Date.now()};
}
export async function GET(req:Request){
 const actor=await player(req);if(actor instanceof Response)return actor;
 const {byScope,busy}=await reports(actor.id);
 return reply({reports:byScope,busy});
}
export async function POST(req:Request){
 const actor=await player(req);if(actor instanceof Response)return actor;
 const db=env.DB!;
 if(req.headers.get('origin')!==new URL(req.url).origin||!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'来源无效'},403);
 const raw=await req.text();
 if(raw.length>500)return reply({error:'请求过大'},413);
 let args;
 try{args=JSON.parse(raw);}catch{return reply({error:'参数无效'},400);}
 const {mode,group,language='zh-CN'}=args||{};
 if(!['zh-CN','en'].includes(language))return reply({error:'参数无效'},400);
 if(!['practice','tournament'].includes(mode)||!['all','solo','friends','dot'].includes(group))return reply({error:'请选择有效的对局类型'},400);
 const scope=mode+'-'+group+(language==='en'?'-en':'');
 const requestId=crypto.randomUUID(),now=Date.now();
 const lease=await db.prepare(`INSERT INTO poker_reports(user_id,request_id,locked_until) VALUES(?1,?2,?3)
  ON CONFLICT(user_id) DO UPDATE SET request_id=?2,locked_until=?3 WHERE locked_until<=?4 RETURNING report`)
  .bind(actor.id,requestId,now+MODEL_LEASE_MS+5000,now).first<{report:string|null}>();
 if(!lease)return reply({error:'报告正在生成，请稍后查看'},409);
 try{
  const rows=(await db.prepare(REPORT_SQL).bind(actor.id,mode,group).all()).results;
  const {facts,review}=reportFacts(rows,mode,group);
  if(!facts.complete)return reply({error:'还没有行动记录完整的已结算手牌，请先完成一手。'},422);
  const saved=JSON.parse(lease.report||'{}'),old=saved[scope];
  if(old&&JSON.stringify(old.facts)===JSON.stringify(facts)&&JSON.stringify(old.review)===JSON.stringify(review))return reply({report:old,cached:true});
  const result=await analyzeStyle(facts,env.DEEPSEEK_API_KEY,{language,endpoint:env.MODEL_API_URL});
  if(!result.sections)return reply({error:'模型暂时未能生成完整报告，已保留上次结果。请稍后重试。'},502);
  const report={generatedAt:Date.now(),model:DEFAULT_MODEL,facts,review,sections:result.sections};
  saved[scope]=report;
  const changed=await db.prepare('UPDATE poker_reports SET report=? WHERE user_id=? AND request_id=? RETURNING user_id')
   .bind(JSON.stringify(saved),actor.id,requestId).first();
  if(!changed)return reply({error:'请求已过期，请重新查看报告。'},409);
  return reply({report,cached:false});
 }catch{return reply({error:'暂时无法生成报告，请稍后重试。'},503);}
 finally{await db.prepare('UPDATE poker_reports SET locked_until=0 WHERE user_id=? AND request_id=?').bind(actor.id,requestId).run();}
}
