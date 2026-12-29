import {ui,locale} from './i18n.js';
export function resultsFor(rows,mode){
 const s={tables:0,hands:0,wins:0,losses:0,net:0,bbHands:0,bbNet:0,best:0,worst:0,sample:0,vpip:0,pfr:0,showdowns:0,rebuys:0,timeCards:0,finished:0,champion:0,partial:false};
 const recent=[],tables=[];
 for(const r of rows){
  if(r.mode!==mode)continue;
  s.partial||=r.partial;
  s.rebuys+=r.rebuys;s.timeCards+=r.timeCards||0;
  if(r.finished)s.finished++;
  if(r.champion)s.champion++;
  if(!r.hands)continue;
  tables.push(r);s.tables++;
  for(const key of ['hands','wins','losses','net','bbNet','bbHands','sample','vpip','pfr','showdowns'])s[key]+=r[key];
  s.best=Math.max(r.best,s.best);s.worst=Math.min(r.worst,s.worst);
  for(const h of r.recent)recent.push({...h,code:r.code});
 }
 tables.sort((a,b)=>b.updatedAt-a.updatedAt);
 recent.sort((a,b)=>a.time-b.time||a.code.localeCompare(b.code)||a.handNo-b.handNo);
 return {...s,ties:s.hands-s.wins-s.losses,recent:recent.slice(-20),rooms:tables.slice(0,6)};
}
export function ledgerRows(room){
 const {seats,state,tournament,initialStack}=room;
 const rows=seats.flatMap((s,i)=>{
  if(!s.occupied)return [];
  const p=state.players[i],buyIn=initialStack*(1+s.rebuyCount);
  const reserved=room.side?.held[i]??0;
  const balance=p.stack+reserved+(state.status==='playing'?p.committed:0),fees=(s.timeCards||0)*10;
  return [{seat:i,name:s.name,scores:room.tablePoints?.[i]??{},...(room.side?{reserved,sideNet:room.side.net[i]}:{}),rebuyCount:s.rebuyCount,buyIn,balance,fees,net:balance+fees-buyIn,
   rank:tournament?.placements.find(x=>x.seat===i)?.rank??null}];
 });
 if(tournament)return rows.sort((a,b)=>(a.rank??0)-(b.rank??0)||b.balance-a.balance);
 rows.sort((a,b)=>b.net-a.net);
 rows.forEach((row,i)=>row.rank=i&&row.net===rows[i-1].net?rows[i-1].rank:i+1);
 return rows;
}

const archetypes={
 tight:{
  active:['紧凶型（TAG）','你在翻前挑选入池机会，一旦决定参与，往往会用加注争取主动。'],
  passive:['紧被动型','你入池比较谨慎，决定参与时通常选择跟注，很少主动加注。'],
  mixed:['选择性进攻型','你入池比较谨慎，参与后既会跟注看后续，也会主动加注。']
 },
 loose:{
  active:['松凶型（LAG）','你参与的手牌较多，入池后也经常主动加注，给对手施加压力。'],
  passive:['松被动型','你参与的手牌较多，但多数时候只跟注，很少主动加注。'],
  mixed:['宽范围入池型','你参与的手牌较多，跟注和加注两种方式都常用。']
 },
 middle:{
  active:['主动加注型','你入池后经常主动加注，倾向于自己决定对手要跟多少。'],
  passive:['跟注型','你入池后大多选择跟注，很少自己加注。'],
  mixed:['混合型','你翻前既会跟注也会加注，两种打法都占了相当一部分。']
 }
};

// These are descriptive bands for this report, not skill scores.
export function styleOverview(f){
 const {complete:n,vpip:v,pfr:r,headsUp,hands}=f;
 const entry=locale==='en'?`You voluntarily entered ${v} of ${n} hands and raised preflop in ${r}.`:
  `这 ${n} 手里，你主动入池 ${v} 手`+(!v?'。':!r?'，没有加注。':r===v?'，每手都有加注。':`，其中 ${r} 手有过加注。`);
 const response=[[ui("弃牌"),f.postFold],[ui("跟注"),f.postCall],[ui("加注"),f.postRaise]]
  .find(([,count])=>f.postFacing>=5&&count>f.postFacing/2);
 const after=!response?'':locale==='en'?
  ` Facing a bet after the flop, you chose to ${response[0].toLowerCase()} ${response[1]} out of ${f.postFacing} times.`:
  `翻后面对下注 ${f.postFacing} 次，你有 ${response[1]} 次选择${response[0]}。`;
 const evidence=entry+after;
 if(!v)return {title:ui("尚未主动入池"),summary:ui("这批手牌还看不出你更偏向跟注还是加注。"),evidence,tentative:true};

 // Saved reports count heads-up hands before automatic and incomplete hands are removed.
 // Use both possible extremes so uncertain table sizes never force a tight/loose label.
 const minHU=Math.max(0,headsUp-(hands-n)),maxHU=Math.min(n,headsUp);
 const tight=100*v<22*n+23*minHU,loose=100*v>=38*n+27*maxHU;
 if(n<8||v<4){
  const title=n>=8&&tight?ui("谨慎入池型"):r===v?ui("入池时偏主动"):!r?ui("入池时偏跟注"):ui("跟注与加注并用");
  return {title,summary:ui("目前只能描述这几手的入池方式，还需要更多主动参与的手牌来判断打法。"),evidence,tentative:true};
 }
 const range=tight?'tight':loose?'loose':'middle';
 const approach=5*r>=3*v?'active':3*r<=v?'passive':'mixed';
 const [title,summary]=archetypes[range][approach];
 return {title:ui(title),summary:ui(summary),evidence,tentative:n<30};
}
