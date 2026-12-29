import {locale} from './i18n.js';
import {tracks,trackTitle} from './careers.js';

const t=(zh,en)=>locale==='en'?en:zh;
const rankText=n=>locale==='en'?'#'+n:'第 '+n+' 名';
const hands=r=>(r.partial?'≥':'')+r.hands.toLocaleString(locale)+t(' 手',r.hands===1?' hand':' hands');

export function ranked(rows,mode,filter='all'){
 const list=rows.filter(r=>r.mode===mode&&(filter==='all'||filter===(r.kind==='human'?'human':'ai')))
  .sort((a,b)=>b.points-a.points||b.hands-a.hands);
 let rank=0;
 return list.map((r,i)=>{
  if(!i||r.points!==list[i-1].points)rank=i+1;
  return {...r,rank};
 });
}

export function initScores({playerApi,esc,icon,signed,netClass}){
 const $=id=>document.getElementById(id);
 const dialog=$('ranking'),body=$('rankingBody');
 let rows=null,mode='headsUp',filter='all',seq=0,loading=false,error=false;
 const points=n=>`<strong class="${netClass(n)}">${signed(n)}</strong>`;
 function drawLobby(){
  const box=$('scoreHall');
  if(!box)return;
  box.setAttribute('aria-busy',String(loading));
  const unknown=rows?.find(x=>x.mode==='unknown'&&x.mine);
  box.innerHTML=`<div class="score-top"><h2>${icon('chip')}${t('我的净胜分','My net points')}</h2>
   <small>${loading?t('正在更新…','Updating…'):t('1 码 = 1 分','1 chip = 1 point')}</small>
   <button class="quiet" id="openRanking">${icon('trophy')}${t('排行榜','Rankings')}</button></div>
   ${rows?`<div class="score-grid">${tracks.map(k=>{
    const mine=ranked(rows,k).find(x=>x.mine);
    return `<button data-score="${k}"><span>${trackTitle(k)}</span>${points(mine?.points??0)}
     <small>${mine?rankText(mine.rank)+' · '+hands(mine):t('未上榜','Unranked')}</small></button>`;
   }).join('')}</div>`:''}
   ${!rows&&loading?`<p role="status">${t('正在汇总历史牌局…','Loading settled hands…')}</p>`:''}
   ${unknown?`<p>${t('历史未分类','Unclassified history')} ${signed(unknown.points)} · ${t('仅自己可见，不参与排名。','Private and excluded from rankings.')}</p>`:''}
   ${error?`<button id="retryScores" class="quiet">${t('成绩未更新，点此重试','Could not refresh. Retry')}</button>`:''}`;
  $('openRanking').onclick=()=>open(mode);
  box.querySelectorAll('[data-score]').forEach(b=>b.onclick=()=>open(b.dataset.score));
  if($('retryScores'))$('retryScores').onclick=refresh;
 }
 function drawRankings(){
  if(!dialog.open)return;
  const list=ranked(rows||[],mode,filter),mine=list.find(x=>x.mine);
  const label=r=>r.kind==='dot'?t('聊天 dot','Chat dot'):r.name||t('未设置昵称','Unnamed player');
  body.innerHTML=`<div class="score-tabs">${tracks.map(k=>`<button data-rank-mode="${k}" aria-pressed="${k===mode}">${trackTitle(k)}</button>`).join('')}</div>
   <div class="score-filter">
    <select id="rankFilter" aria-label="${t('牌手类型','Player type')}">
     <option value="all">${t('全部牌手','All players')}</option>
     <option value="human">${t('真人','Human')}</option><option value="ai">AI</option>
    </select>
    <span>${mine?t('我的排名 ','My rank ')+rankText(mine.rank):list.length+t(' 位牌手',list.length===1?' player':' players')}</span>
    <button id="refreshRanking" class="quiet" ${loading?'disabled':''}>${loading?t('更新中','Updating'):t('刷新','Refresh')}</button>
   </div>
   ${error?`<p role="alert">${t('更新失败，请重试。','Could not update. Please retry.')}</p>`:''}
   ${list.length?`<table class="score-table"><thead><tr><th>${t('排名','Rank')}</th><th>${t('牌手','Player')}</th><th>${t('手数','Hands')}</th><th>${t('净胜分','Points')}</th></tr></thead>
   <tbody>${list.map(r=>`<tr class="${r.mine?'mine':''}"><td>${r.rank}</td>
    <td><span class="score-kind">${r.kind==='human'?t('真人','Human'):'AI'}</span><b>${esc(label(r))}</b>${r.mine?t(' · 你',' · You'):''}</td>
    <td>${r.partial?'≥':''}${r.hands.toLocaleString(locale)}</td><td>${points(r.points)}</td></tr>`).join('')}</tbody></table>`:
    `<p class="no-record">${loading?t('正在汇总历史牌局…','Loading settled hands…'):t('这个分组还没有已结算的手牌。','No settled hands in this group yet.')}</p>`}
   <p class="score-help">${t('按各玩法历史净胜分排名，同分并列。净赢 1 码加 1 分，净输扣分。初始带入、补码和加时费不计分。只计正式牌桌，AI 自我对弈不计入。','Ranked by net chips per format. Equal scores share a rank. Each chip won or lost is one point. Buy-ins, rebuys, time fees and AI training are excluded.')}</p>
   ${list.some(x=>x.partial)?`<p class="score-help">${t('≥ 表示部分早期手数无法核实。','≥ marks a minimum count where older records are incomplete.')}</p>`:''}`;
  $('rankFilter').value=filter;
  $('rankFilter').onchange=e=>{filter=e.target.value;drawRankings();$('rankFilter').focus({preventScroll:true});};
  $('refreshRanking').onclick=refresh;
  body.querySelectorAll('[data-rank-mode]').forEach(b=>b.onclick=()=>{
   mode=b.dataset.rankMode;drawRankings();body.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  });
 }
 async function refresh(){
  const id=++seq;
  if(!$('scoreHall')?.childElementCount)rows=null;
  loading=true;error=false;drawLobby();drawRankings();
  try{
   let result;
   do{
    result=await playerApi('?part=scores');
    if(seq!==id)return;
   }while(result.indexing);
   if(!Array.isArray(result.rows))throw Error('scores');
   rows=result.rows;
  }catch{if(seq===id)error=true;}
  finally{if(seq===id){loading=false;drawLobby();drawRankings();}}
 }
 function open(k){
  mode=k;filter='all';
  dialog.showModal();dialog.scrollTop=0;
  if(loading)drawRankings();else refresh();
 }
 return {refresh,clear(){seq++;rows=null;loading=false;body.replaceChildren();$('scoreHall')?.replaceChildren();}};
}
