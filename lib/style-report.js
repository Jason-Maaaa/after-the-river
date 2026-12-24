import {requestJSON,retryPrediction} from './model-api.js';
import {DEFAULT_MODEL} from './poker-models.js';

// Select only settled hands where this human was dealt in. Cards and free-form text stay out.
export const REPORT_SQL=`WITH mine AS (
 SELECT r.code,r.payload,s.key AS seat,
 CASE WHEN json_extract(r.payload,'$.tournament.status') IS NULL THEN 'practice' ELSE 'tournament' END AS mode,
 CASE WHEN EXISTS(SELECT 1 FROM json_each(r.payload,'$.seats') o WHERE o.key!=s.key AND json_extract(o.value,'$.kind')='human')
  THEN 'friends' WHEN json_extract(r.payload,'$.config.dotSeat') THEN 'dot' ELSE 'solo' END AS groupKind
 FROM poker_rooms r, json_each(r.payload,'$.seats') s
 WHERE json_extract(s.value,'$.kind')='human' AND json_extract(s.value,'$.user')=?1
)
SELECT m.code,m.seat,m.groupKind,json_extract(h.value,'$.time') AS time,
 json_extract(h.value,'$.button') AS button,json_extract(h.value,'$.handNo') AS handNo,
 json_extract(h.value,'$.blinds.big') AS big,
 json_extract(h.value,'$.result.net['||m.seat||']') AS net,
 json_extract(h.value,'$.result.reason') AS reason,
 json_extract(h.value,'$.players['||m.seat||'].folded') AS folded,
 (SELECT count(*) FROM json_each(h.value,'$.players') p WHERE json_array_length(p.value,'$.hole')=2) AS dealt,
 CASE WHEN json_extract(h.value,'$.historyComplete') AND json_array_length(h.value,'$.publicActions')<=400
 THEN json_extract(h.value,'$.publicActions') END AS actions
FROM mine m,json_each(m.payload,'$.history') h
WHERE m.mode=?2 AND (?3='all' OR m.groupKind=?3)
 AND json_array_length(h.value,'$.players['||m.seat||'].hole')=2
 AND json_type(h.value,'$.result.net['||m.seat||']')='integer'
 AND json_extract(h.value,'$.handNo') BETWEEN 1 AND json_extract(m.payload,'$.state.handNo')-
 CASE WHEN json_extract(m.payload,'$.state.status')='complete' THEN 0 ELSE 1 END
ORDER BY time DESC,m.code DESC,handNo DESC LIMIT 100`;

export function reportFacts(rows,mode,group){
 const f={mode,group,hands:rows.length,headsUp:0,solo:0,net:0,wins:0,losses:0,showdowns:0,showdownWins:0,
  complete:0,automaticHands:0,vpip:0,pfr:0,buttonHands:0,buttonVPIP:0,otherHands:0,otherVPIP:0,
  postChecks:0,postAggressive:0,postFacing:0,postFold:0,postCall:0,postRaise:0};
 const highlights=[];
 for(const r of rows){
  if(r.dealt===2)f.headsUp++;
  if(r.groupKind==='solo')f.solo++;
  f.net+=r.net;
  if(r.net>0)f.wins++;
  if(r.net<0)f.losses++;
  if(r.reason==='showdown'&&!r.folded){f.showdowns++;if(r.net>0)f.showdownWins++;}
  const actions=r.actions&&JSON.parse(r.actions);
  if(!Array.isArray(actions)||!(r.big>0)||actions.some(a=>!Number.isSafeInteger(a.total)||!Number.isSafeInteger(a.paid)))continue;
  if(actions.some(a=>a.seat===r.seat&&a.automatic)){f.automaticHands++;continue;}
  f.complete++;
  let street='',high=0,paid=false,raised=false,own=0;
  for(const a of actions){
   if(a.street!==street){street=a.street;high=street==='preflop'?r.big:0;own=0;}
   const raises=['raise','bet','allin'].includes(a.type)&&a.total>high;
   if(a.seat===r.seat){
    if(street==='preflop'){
     if(a.paid>0&&['call','raise','bet','allin'].includes(a.type))paid=true;
     if(raises)raised=true;
    }else{
     if(raises)f.postAggressive++;
     if(a.type==='check')f.postChecks++;
     if(high>own){
      f.postFacing++;
      if(a.type==='fold')f.postFold++;
      else if(raises)f.postRaise++;
      else f.postCall++;
     }
    }
    own=a.total;
   }
   high=Math.max(high,a.total);
  }
  if(paid)f.vpip++;
  if(raised)f.pfr++;
  const pos=r.button===r.seat?'button':'other';
  f[pos+'Hands']++;if(paid)f[pos+'VPIP']++;
  highlights.push({code:r.code,handNo:r.handNo,net:r.net,bb:Math.round(10*r.net/r.big)/10});
 }
 const ordered=highlights.sort((a,b)=>a.bb-b.bb);
 return {facts:f,review:[ordered[0],ordered.at(-1)].filter((h,i)=>h&&(i===0||h!==ordered[0])&&h.bb!==0)};
}
export const REPORT_SECTIONS=['style','preflop','postflop','pressure','strength','risk','drill'];
const instructions=`你是中文虚拟德州扑克练习教练。只用输入的匿名统计，不推断底牌、对手心理、未观测频率、具体手牌或胜率预期，不给真钱建议。用简明中文输出严格 JSON，键名固定为 style（页面已按入池和加注频率展示翻前类型。用第二人称解释翻前与翻后表现如何呼应或不同，给出一条有数据依据的观察，不重复分类或另贴标签），preflop（入池与加注差距、按钮位与非按钮位），postflop（主动下注、加注与过牌），pressure（面对下注的弃跟加和摊牌），strength（一条可保留的习惯），risk（一条待复核的风险），drill（下一次练习的具体步骤和复核指标）。每项为一句至三句纯文本，最多140字，不能使用 Markdown。描述尽量带原始次数与样本数，不虚构比较基准。hands 是已发底牌且结算手数，net 为不含补码和加时费的筹码净变化，不同盲注直接相加；wins、losses 按净变化；showdownWins 指摊牌后净赢。行为数据只覆盖 complete 手，排除了自动操作及记录不全的手。vpip/pfr 为手数，post 开头为翻后行动次数，postAggressive 含下注和加注，postFacing 是面对下注次数。headsUp 是单挑手数，solo 为一名真人对 AI 的特殊训练样本，真人弃牌会立即结算，应提示与真人桌区别。某项没有机会时写样本不足。complete 少于 30 手只写初步观察，不贴固定风格标签。`;
const englishInstructions=`Coach a virtual-chip Hold'em player in English. Use the anonymous totals only. Never infer cards, intentions, unobserved rates, win expectations or give real-money advice. Return only a JSON object with seven plain-text string values of 1–3 short sentences each, up to 350 characters per value. No Markdown. Keys: style (address the player directly, relate preflop and postflop decisions with one count-based observation, do not repeat or replace the UI classification), preflop (VPIP vs raises and button vs other seats), postflop (bets, raises and checks), pressure (folds, calls, raises facing bets and showdowns), strength (one habit to keep), risk (one point to review), drill (specific steps and a measure to check). Cite counts and denominators. Say when evidence is insufficient. Do not invent benchmarks. Treat fewer than 30 complete hands as preliminary. hands counts dealt and settled hands. net adds chips across blinds excluding rebuys and time fees. wins, losses and showdownWins follow net. Behavior counts cover complete hands only and exclude automatic or incomplete records. vpip and pfr count hands. post fields count actions, postAggressive includes bets and raises, postFacing counts decisions facing a bet. headsUp counts two-player hands. Flag solo practice against bots separately as a human fold ends those hands immediately.`;
export async function analyzeStyle(facts,key,options={}){
 if(!key)return {reason:'unavailable'};
 const payload={model:DEFAULT_MODEL,max_tokens:1400,messages:[
  {role:'system',content:options.language==='en'?englishInstructions:instructions},{role:'user',content:JSON.stringify(facts)}]};
 return retryPrediction(async()=>{
  const result=await requestJSON(key,payload,{...options,limit:24000});
  if(result.reason)return result;
  try{
   const data=JSON.parse(result.content);
   if(!REPORT_SECTIONS.every(k=>typeof data[k]==='string'&&data[k].trim()&&data[k].length<=400))return {reason:'invalid'};
   return {reason:'deepseek',sections:Object.fromEntries(REPORT_SECTIONS.map(k=>[k,data[k].trim()]))};
  }catch{return {reason:'invalid'};}
 },options);
}
