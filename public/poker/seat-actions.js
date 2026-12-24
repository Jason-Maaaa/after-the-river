import {ui} from './i18n.js';
// Display only public actions. Never use model decisions or hidden card data.
const streets={preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌'};
const names={fold:'弃牌',check:'过牌',call:'跟注',raise:'加注',bet:'下注',allin:'全下'};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function seatActionsHTML(state,seat){
 const counts={},groups=new Map();
 for(const [index,a] of (state.publicActions||[]).entries()){
  counts[a.street]=(counts[a.street]||0)+1;
  if(a.seat!==seat)continue;
  if(!groups.has(a.street))groups.set(a.street,[]);
  const amount=['call','allin'].includes(a.type)?` +${a.paid}`:['raise','bet'].includes(a.type)?` ${ui("至")} ${a.total}`:'';
  groups.get(a.street).push(`<li><span class="action-order" title="${ui("本手第")} ${index+1} ${ui("次行动")}">#${index+1}</span> <span class="street-order">${ui("街内")}${counts[a.street]} · </span>${a.automatic==='standing'?ui("暂离自动"):a.automatic==='offline'?ui("离线自动"):a.automatic==='expired'?ui("超时自动"):a.automatic==='preset'?ui("预选自动"):''}${esc(ui(names[a.type]||a.type))}${esc(amount)}</li>`);
 }
 return `<div class="seat-actions" data-seat-actions="${seat}" tabindex="0" aria-label="${ui("座位")} ${seat+1} ${ui("本手公开行动")}"><span class="actions-label">${ui("本手行动 · #为全桌顺序")}</span>${groups.size?[...groups].map(([street,items])=>`<div class="action-street"><b>${esc(ui(streets[street]||street))}</b><ol>${items.join('')}</ol></div>`).join(''):`<span class="actions-empty">${ui("尚无行动")}</span>`}${state.actionHistoryComplete===false?`<span class="actions-empty">${ui("旧记录可能不完整")}</span>`:''}</div>`;
}
