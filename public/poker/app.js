import {initCareers,trackTitle} from './careers.js';
import {initScores} from './scores.js';
import {ui,locale,bindLanguage,handLog,decisionText} from './i18n.js';
import {requestJSON} from './transport.js';
import {resultsFor,ledgerRows,styleOverview} from './summary.js';
import {seatActionsHTML,actionLabel,timelineHTML} from './seat-actions.js';
import {evaluate7,callPrice} from './hand-rank.js';
import {potSize,decisionKey,raiseDraftKey} from './bet-sizing.js';
const $=id=>document.getElementById(id),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const styles={expert:'读人调整 · 针对弱点',lag:'松凶 · 隔离与半诈唬',tag:'紧凶 · 强牌建池',gto:'均衡思路 · 范围对抗',tight:'紧手 · 防守反击',balanced:'全面型 · 攻守平衡',loose:'松手 · 后位薄价值',aggro:'激进 · 大注施压'},streets={preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌',showdown:'摊牌'};
const pauseReasons={quota:'此牌局此前因站内限额暂停',timeout:'模型请求超时',unavailable:'模型服务不可用',invalid:'模型回复无效',expired:'模型请求等待超时',context_limit:'完整上下文过大或模型拒绝请求'};
let room=null,busy=false,activeCode='',poll=null,rooms=[],archivedRooms=[],signedIn=true,pendingMutation=null;
let actionKey=null,raiseDraft=null,confirmKey=null,lastHistory=null,lobbyModels=[];
const startingStyles=['expert','lag','tag','gto','balanced'];
function modelOptions(models){
 const unavailable=models.length?'':`<option value="" selected disabled>${ui("模型列表暂不可用")}</option>`;
 return unavailable+models.map(m=>`<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('')+`<option value="rules">${ui("本地规则 AI")}</option>`;
}
function modelChoice(value){
 return value==='rules'?{aiProvider:'rules'}:{aiProvider:'deepseek',aiModel:value};
}
function roomModelLabel(r){
 if(r.botFinal||r.fastFinish||r.aiProvider!=='deepseek')return ui("规则 AI");
 return r.aiModels?.find(m=>m.id===r.aiModel)?.label||r.aiModel||'DeepSeek';
}
let aiThinking=false,queuedModel=null,lastSignal=0;
function currentModel(){return room.aiProvider==='rules'?'rules':room.aiModel;}
function renderAgent(){
 const agent=room?.agent;
 $('agentButton').hidden=!agent;
 if(!agent||!$('agentDialog').open)return;
 const seconds=ms=>Number.isFinite(ms)?(ms/1000).toFixed(2)+' s':'—';
 const num=n=>Number.isFinite(n)?fmt(n):'—';
 const metric=(k,v)=>`<div><dt>${k}</dt><dd>${v}</dd></div>`;
 $('agentOverview').innerHTML=`<div class="agent-info"><b>${ui("独立牌手")} ${agent.bots.length}</b><span>${ui("已观察")} ${handCount(agent.observedHands)}</span></div>
  ${agent.bots.map(b=>`<div class="agent-seat"><b>${esc(room.seats[b.seat].name)}</b><span>${esc(ui(styles[b.style]||'').split(' · ')[0])} · ${agent.mode?trackTitle(agent.mode)+' ':''}${b.global?'G':'V'}${b.policy||1}</span><span>${handCount(b.hands)} · ${ui("行动")} ${fmt(b.decisions)}</span></div>`).join('')}`;
 $('agentTiming').innerHTML=agent.performance.models.map(m=>`<section class="model-sample">
  <b>${esc(m.label)}</b>
  <dl>${metric(ui("接口均值"),seconds(m.network.mean))}${metric('P95',seconds(m.network.p95))}
   ${metric(ui("决策均值"),seconds(m.decision.mean))}${metric(ui("成功 / 记录"),m.success+' / '+m.total)}
   ${metric(ui("重试次数"),m.retries)}${metric(ui("超时"),m.timeouts)}
   ${metric(ui("中断 / 取消"),m.interrupted+' / '+m.cancelled)}${metric(ui("缓存命中"),m.cacheRate==null?'—':(100*m.cacheRate).toFixed(1)+'%')}
   ${metric(ui("触发等待"),seconds(m.queue.mean))}${metric(ui("响应头均值"),seconds(m.headers.mean))}
   ${metric(ui("输入 Token"),num(m.input.mean))}${metric(ui("输出 Token"),num(m.output.mean))}
  </dl>
  <small>${m.last?ui("最近一次 ")+new Date(m.last).toLocaleString(locale,{hour12:false}):ui("本桌暂无样本")}</small>
 </section>`).join('');
}
function renderRoomModel(){
 const container=$('roomModelSettings'),select=$('roomModel'),hint=$('modelSwitchHint');
 container.hidden=!(room?.isOwner&&!room.archived&&!room.botFinal&&room.seats.some(s=>s.kind==='bot')&&room.tournament?.status!=='complete');
 if(container.hidden||queuedModel?.code!==room?.code)queuedModel=null;
 if(container.hidden)return;
 const options=modelOptions(room.aiModels||lobbyModels);
 if(select.dataset.options!==options){select.innerHTML=options;select.dataset.options=options;}
 const value=queuedModel?.value??currentModel();
 if(select.value!==value)select.value=value;
 select.disabled=busy&&!aiThinking;
 hint.textContent=queuedModel?ui("当前请求结束后切换，请保持页面打开。"):
  aiThinking||room.aiPending?ui("正在思考，可预选下次行动的模型。"):
  room.aiPaused?ui("切换后继续当前行动。DeepSeek 按用量计费。"):
  ui("下次 AI 行动生效。DeepSeek 按用量计费。");
 select.onchange=()=>{
  const value=select.value;
  queuedModel=value===currentModel()?null:{code:room.code,value};
  renderRoomModel();
  return applyQueuedModel();
 };
}
// Keep the in-flight request's lock intact, then send the latest selection with the returned version.
function applyQueuedModel(){
 if(!queuedModel||busy||!room||room.aiPending||queuedModel.code!==room.code)return;
 const value=queuedModel.value;
 queuedModel=null;
 if(value===currentModel())return;
 const {aiProvider,aiModel}=modelChoice(value);
 return post({type:'ai_mode',code:room.code,version:room.version,provider:aiProvider,...(aiModel?{aiModel}:{})});
}
function fillBotStyles(){
 const previous=[...document.querySelectorAll('.bot-style')].map(select=>select.value);
 const count=Number($('botCount').value);
 $('lobbyModelSettings').hidden=count===0;
 $('botStyles').innerHTML=Array.from({length:count},(_,i)=>{
  const style=previous[i]||startingStyles[i];
  return `<label>AI ${i+1} ${ui("牌风")}<select class="bot-style">${Object.entries(styles).map(([v,t])=>`<option value="${v}" ${v===style?'selected':''}>${ui(t)}</option>`).join('')}</select></label>`;
 }).join('');
}

const icon=name=>`<svg class="icon" aria-hidden="true"><use href="icons.svg#${name}"/></svg>`;
const handCount=n=>locale==='en'?n+(n===1?' hand':' hands'):n+' 手';
const handLabel=n=>locale==='en'?'Hand '+n:'第 '+n+' 手';
const seatLabel=n=>locale==='en'?'#'+n:n+'号';
const levelLabel=n=>locale==='en'?'Level '+n+' · ':'第 '+n+' 级 · ';
const fmt=n=>n.toLocaleString(locale);
const ranks=['2','3','4','5','6','7','8','9','10','J','Q','K','A'],suits=['♠','♥','♦','♣'];
let showBB=false;
try{showBB=localStorage.getItem('river-display-bb')==='1';}catch{}
function chips(n){
 const blind=room?.state.bigBlind;
 if(!showBB||!blind)return fmt(n);
 const bb=n/blind;
 return bb.toLocaleString(locale,bb>0&&bb<0.01?{maximumSignificantDigits:2}:{maximumFractionDigits:2})+' BB';
}
function handStrength(hole,board){
 if(hole?.length!==2||!board||board.length<3||hole.some(c=>c==null))return '';
 const best=evaluate7([...hole,...board]);
 if(board.length===5&&evaluate7(board).score===best.score)return ui(best.name)+' · '+ui("公共牌成牌");
 const rank=n=>ranks[n-2];
 const main=[2,6].includes(best.category)?best.ranks.slice(0,2).map(rank).join(' / '):rank(best.ranks[0]);
 return ui(best.name)+' · '+main;
}
function showdownLabel(p,s){
 if(!p.hole.length||p.folded||s.status==='idle')return '';
 if(s.result?.runout?.count===2)return '';
 return handStrength(p.hole,s.board);
}
function card(c){
 if(c==null)return `<span class="card back" role="img" aria-label="${ui("未公开底牌")}"></span>`;
 const suit=Math.floor(c/13),rank=ranks[c%13];
 return `<span class="card ${suit===1||suit===2?'red':''}" role="img" aria-label="${rank}${suits[suit]}"><b>${rank}</b><span aria-hidden="true">${suits[suit]}</span></span>`;
}
function cards(h,backs=true){return h?.length?h.map(card).join(''):backs?card(null)+card(null):'';}
let noticeTimer;
function notice(t){
 clearTimeout(noticeTimer);
 $('notice').textContent=t;
 if(t)noticeTimer=setTimeout(()=>$('notice').textContent='',4800);
}
let profile=null,accountTag='',loggingOut=false;
let inviteCode='';
const playerApi=(query='',body=null)=>api(body?'POST':'GET',body,query,'/api/players');
function clearSession(){
 scoreboard.clear();
 loggingOut=true;accountTag='';profile=null;activeCode='';room=null;rooms=[];archivedRooms=[];
 queuedModel=null;pendingMutation=null;savedReports={};bookmarks=[];lastMessages=null;chatRetry=null;chatRequest++;statsLoad++;clearTimeout(poll);clearTimeout(chatTimer);
 try{sessionStorage.removeItem('river-invite');localStorage.removeItem('poker-last-room');}catch{}
 for(const d of document.querySelectorAll('dialog[open]'))d.close();
 document.body.hidden=true;
 $('messages').replaceChildren();$('messageInput').value='';
 $('reviewContent').replaceChildren();$('bookmarkBox').replaceChildren();
 $('accountBody').replaceChildren();$('ledgerBody').replaceChildren();$('lobby').replaceChildren();
 for(const id of ['opponent','board','hero','history','roomBar','actions'])$(id).replaceChildren();
}
async function api(method='GET',body=null,query='',path='/api/poker'){
 if(loggingOut)throw Error(ui("请重新登录"));
 const cached=path==='/api/poker'&&room?.historyKey&&room.code===body?.code?room:null;
 if(cached)body={...body,historyKey:cached.historyKey};
 const {r,x}=await requestJSON(path+query,{
  method,headers:{'X-Poker-Account':accountTag,...(body?{'Content-Type':'application/json'}:{})},
  body:body?JSON.stringify(body):undefined,cache:'no-store',keepalive:body?.type==='heartbeat'
 },{
  retry:method==='GET'||!!body?.requestId&&!['auto','stand'].includes(body.type)||body?.type==='withdraw',
  timeout:path==='/api/style-report'?90000:10000,
  active:()=>!loggingOut&&(!['sync','heartbeat'].includes(body?.type)||activeCode===body.code)
 });
 if(loggingOut)throw Error(ui("会话已结束"));
 if(!r.ok){
  if(x.reset||r.status===401&&accountTag){clearSession();location.replace('/poker/');}
  const err=Error(ui(x.error)||ui("网络暂时不可用"));err.status=r.status;throw err;
 }
 if(cached&&x.historyKey===cached.historyKey&&!x.history)x.history=cached.history;
 return x;
}
function displayAccount(){
 $('myProfile').hidden=!profile;$('virtual').hidden=!!profile;
 if(!profile)return;
 if($('savedSetup'))$('savedSetup').hidden=!profile.preset;
 $('myProfile').innerHTML=`<span class="avatar" aria-hidden="true">${esc([...profile.nickname][0])}</span><span class="short-name">${esc(profile.nickname)}</span>${ui("我的战绩")}`;
 $('account').querySelector('.avatar').textContent=[...profile.nickname][0];
 $('displayName').textContent=profile.nickname;
 $('memberSince').textContent=locale==='en'?'Joined '+new Date(profile.createdAt).toLocaleDateString(locale):new Date(profile.createdAt).toLocaleDateString(locale)+' 加入';
}
function registration(){
 $('lobby').innerHTML=`<div class="welcome onboarding">
  <div class="intro"><span class="eyebrow">${ui("牌手注册")}</span><h1>${ui("取个桌上昵称")}</h1>
   <p>${ui("已通过 ChatGPT 登录。原有牌桌和复盘会跟随你的账号。")}</p>
   <form id="registerForm"><label>${ui("牌手昵称")}<input id="nickname" autocomplete="nickname" placeholder="${ui("1–16 个字符")}" required></label>
    <small>${ui("昵称可修改，将显示在牌桌和聊天中。已登录牌手可在排行榜查看昵称、净胜分和手数。")}</small>
    <p id="registerError" role="alert"></p>
    <button class="primary">${ui("注册并进入大厅")}</button>
   </form>
   <a href="/signout-with-chatgpt?return_to=%2Fpoker%2F" target="_top" data-logout>${ui("切换账号")}</a>
  </div></div>`;
 $('registerForm').onsubmit=async e=>{
  e.preventDefault();
  const btn=e.currentTarget.querySelector('button');
  btn.disabled=true;
  try{
   const x=await playerApi('',{type:'register',nickname:$('nickname').value});
   profile=x.profile;await enterLobby();
  }catch(err){if($('registerError'))$('registerError').textContent=err.message;}
  finally{btn.disabled=false;}
 };
}
async function enterLobby(){
 displayAccount();
 if(!profile){registration();return;}
 await loadRooms();
 pollChat();
 loadBookmarks().catch(()=>notice(ui("暂时无法读取收藏，可在个人中心重试")));
}
async function bootstrap(){
 const link=location.hash.match(/^#join=([A-Z2-9]{10})$/i);
 if(link){
  inviteCode=link[1].toUpperCase();
  history.replaceState(null,'',location.pathname);
  try{sessionStorage.setItem('river-invite',inviteCode);}catch{}
 }
 try{
  const me=await playerApi();
  signedIn=true;accountTag=me.tag;profile=me.profile;
  try{inviteCode=inviteCode||sessionStorage.getItem('river-invite')||'';sessionStorage.removeItem('river-invite');}catch{}
  await enterLobby();
 }catch(e){
  if(loggingOut)return;
  if(e.status===401){signedIn=false;lobby();return;}
  $('lobby').innerHTML=`<div class="loading">${ui("读取账号失败")} <button id="retryLogin">${ui("重试")}</button></div>`;
  $('retryLogin').onclick=bootstrap;
 }
}
async function checkIdentity(){
 if(loggingOut)return;
 try{
  const me=await playerApi();
  if(me.tag!==accountTag||!!me.profile!==!!profile){clearSession();location.replace('/poker/');return;}
  if(me.profile?.updatedAt!==profile?.updatedAt){profile=me.profile;displayAccount();}
 }catch(e){if(!loggingOut&&e.status!==401)notice(ui("账号同步失败，请检查网络"));}
}
async function post(body){
 if(busy)return;
 const closingFromLobby=body.type==='close'&&!room;
 aiThinking=body.type==='ai_tick';
 busy=true;renderRoomModel();renderReveal();renderActions();
 $('endRoom').disabled=true;
 $('reset').disabled=true;
 try{
  const signature=JSON.stringify(body);
  if(!pendingMutation||pendingMutation.signature!==signature)pendingMutation={signature,id:crypto.randomUUID()};
  const x=await api('POST',{...body,requestId:pendingMutation.id});
  pendingMutation=null;
  if(closingFromLobby){
   notice(ui("牌桌 ")+body.code+ui(" 已结束，复盘已保留"));
   await loadRooms(true);
   return;
  }
  if(room?.code===x.code&&room.version>x.version)return;
  room=x;activeCode=x.code;lastSignal=Date.now();clockOffset=x.serverNow-lastSignal;
  if(body.type==='resume_rules'||body.type==='ai_mode')notice(ui("全桌 AI 已切换至 ")+roomModelLabel(x));
  else if(body.type==='auto_show')notice(x.autoShow?ui("已开启本桌自动亮牌"):ui("已关闭本桌自动亮牌"));
  else if(body.type==='join'&&body.preferredSeat!==undefined&&!x.spectating)
   notice(ui("已选座位")+' · '+seatLabel(body.preferredSeat+1));
  else if(body.type==='join'&&!x.spectating&&!x.state.handNo&&!x.seats[x.viewer].benched&&!x.seats[x.viewer].standing)
   notice(ui("已入座")+' · '+seatLabel(x.viewer+1));
  else if(body.type==='time_card')notice(ui("已加时 30 秒，单独扣除 10 码"));
  else if(body.type==='blinds')notice(x.state.handNo?ui("新盲注已安排，下一手生效"):ui("盲注已更新"));
  else if(body.type==='rebuy'){
   const who=body.seat===x.viewer?ui("你"):x.seats[body.seat].name;
   notice(`${who} ${ui("已补码 +")}${fmt(x.initialStack)} ${ui("· 累计")} ${x.seats[body.seat].rebuyCount} ${ui("次")}`);
  }else notice('');
  render();schedule();
  if(body.type==='create'||body.type==='join')window.scrollTo(0,0);

 }catch(e){
  if(e.status&&e.status<500)pendingMutation=null;
  notice(e.message);
  if(closingFromLobby&&signedIn)await loadRooms(true);
  else if(activeCode)await refresh();
  else if(body.type==='join'&&body.preferredSeat!==undefined&&$('chooseSeat'))await showSeatOptions();
 }finally{
  busy=false;aiThinking=false;$('endRoom').disabled=false;$('reset').disabled=false;
  renderRoomModel();renderReveal();renderTournament();renderActions();
  if(body.type==='ai_tick')await applyQueuedModel();
 }
}
async function refresh(){
 if(!activeCode)return;
 const code=activeCode;
 try{
  const x=await api('POST',{type:'sync',code,requestId:crypto.randomUUID()});
  if(code!==activeCode||room&&x.version<room.version)return;
  lastSignal=Date.now();clockOffset=x.serverNow-lastSignal;
  if(room&&x.viewer===room.viewer&&x.version===room.version&&x.archived===room.archived&&x.waitingForHost===room.waitingForHost&&x.autoCheckFold===room.autoCheckFold&&x.seats.every((seat,i)=>seat.offline===room.seats[i].offline&&!!seat.standing===!!room.seats[i].standing)){
   if(room.isOwner&&JSON.stringify(x.guests)!==JSON.stringify(room.guests)){
    room.guests=x.guests;renderSeats();
   }
   if(x.tournament){
    const sameLevel=room.tournament.level===x.tournament.level&&room.tournament.paused===x.tournament.paused;
    room.tournament=x.tournament;
    if(sameLevel)$('levelTimer').textContent=levelCountdown(x.tournament);
    else renderTournament();
   }
   return;
  }
  room=x;render();
 }catch(e){notice(e.message);}
}
function nextDealRemaining(){
 return room?.nextDealAt?Math.max(0,room.nextDealAt-Date.now()-clockOffset):0;
}
function updateNextDeal(){
 const panel=$('nextDeal');
 panel.hidden=!room||room.archived||room.state.status!=='complete'||room.tournament?.status==='complete';
 if(panel.hidden)return;
 const seconds=Math.ceil(nextDealRemaining()/1000);
 const label=room.botFinal&&room.fastFinish&&room.nextDealAt?ui("规则 AI 正在免费完赛"):!room.autoDeal?ui("自动发牌已关闭"):!room.nextDealAt?ui("等待房主和参局玩家就绪"):
  seconds?seconds+ui(" 秒后自动开始下一手"):ui("等待房主发牌");
 if($('nextDealLabel').textContent!==label)$('nextDealLabel').textContent=label;
}
function remoteTurn(){
 return room?.isOwner&&!room.archived&&!room.aiPaused&&room.aiProvider==='deepseek'&&
  room.state.status==='playing'&&room.seats[room.state.turn]?.kind==='bot';
}
function schedule(){
 clearTimeout(poll);
 if(!activeCode||room?.archived||document.hidden)return;
 const code=activeCode,progress=room?.aiProgress;
 let delay=2200;
 if(room?.deadline)delay=Math.min(delay,Math.max(400,remaining()+60));
 if(room?.isOwner&&nextDealRemaining())delay=Math.min(delay,nextDealRemaining()+40);
 if(remoteTurn()){
  const due=(progress?.retryAt??progress?.until??0)-Date.now()-clockOffset;
  delay=progress?Math.max(300,Math.min(600,due+50)):50;
 }
 poll=setTimeout(async()=>{
  if(code!==activeCode)return;
  if(!busy&&!document.hidden){
   // An already fresh, versioned bot turn can be claimed directly. The server still checks ownership and CAS.
   if(!remoteTurn()||room.aiPending||Date.now()-lastSignal>2200||$('closeDialog').open)await refresh();
   if(code!==activeCode||document.hidden||room?.archived||busy)return schedule();
   if(queuedModel&&!room?.aiPending)await applyQueuedModel();
   else if(room?.isOwner&&room.nextDealAt&&!nextDealRemaining()&&!$('closeDialog').open&&!$('blindDialog').open){
    await post({type:'deal',automatic:true,code:room.code,handNo:room.state.handNo,version:room.version});
   }else if(remoteTurn()&&!$('closeDialog').open){
    const pending=room.aiProgress;
    if(!pending||Date.now()+clockOffset>=(pending.retryAt??pending.until))
     await post({type:'ai_tick',code:room.code,version:room.version});
   }
  }
  schedule();
 },delay);
}
async function loadRooms(listOnly=false){
 if(!listOnly&&profile&&!$('chatDialog').open)$('chatSlot').append(chatPanel);
 if(!listOnly)$('lobby').innerHTML=`<div class="loading">${ui("正在读取牌桌…")}</div>`;
 try{
  const x=await api();
  rooms=x.rooms;blindLevels=x.blindLevels||['5/10'];lobbyModels=x.aiModels||[];archivedRooms=x.archivedRooms||[];
  if(!room){
   if(listOnly)renderRoomList();else lobby();
   if(profile)scoreboard.refresh();
  }
 }catch(e){
  if(e.status!==401){notice(e.message);if(!room){if(profile&&!$('chatDialog').open)$('chatSlot').append(chatPanel);$('lobby').innerHTML=`<div class="loading">${ui("暂时无法读取牌桌")} <button id="retryRooms">${ui("重新加载")}</button></div>`;$('retryRooms').onclick=()=>loadRooms();}}
 }
}
const practiceBlinds=['1/2','2/5','5/10','10/20','25/50'];
let blindLevels=['5/10'],clockOffset=0,chatCollapsed=false;
function readBlinds(small,big,max=1000000){
 const a=Number(small),b=Number(big);
 if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b<=a||b>max)return null;
 return a+'/'+b;
}
function blindOptions(tournament){
 const options=tournament?blindLevels:practiceBlinds;
 return options.map((v,i)=>`<option value="${v}">${tournament?levelLabel(i+1):''}${v}</option>`).join('')+(tournament?'':`<option value="custom">${ui("自定义")}</option>`);
}
function lobbyBlind(){
 return $('blind').value==='custom'?readBlinds($('customSmall').value,$('customBig').value):$('blind').value||'5/10';
}
function changeBlinds(){
 if(!room?.isOwner||room.archived||busy)return;
 const t=room.tournament,s=room.state;
 const [small,big]=(room.nextBlind||s.smallBlind+'/'+s.bigBlind).split('/');
 $('roomSmall').value=small;$('roomBig').value=big;
 $('roomSmall').disabled=$('roomBig').disabled=$('blindFields').hidden=!!t;
 $('levelLabel').hidden=!t;
 $('levelChoice').innerHTML=blindOptions(true);
 if(t)$('levelChoice').value=t.scheduledBlinds.small+'/'+t.scheduledBlinds.big;
 $('blindNote').textContent=(s.handNo?ui("本手保持 ")+s.smallBlind+'/'+s.bigBlind+ui("，新盲注从下一手生效。"):ui("调整后从首手开始使用。"))+(t?ui("按所选级别重新计时。"):ui("小盲须小于大盲，大盲不超过 ")+fmt(room.initialStack)+ui(" 码。"));
 $('blindError').textContent='';
 const {code,version}=room;
 $('blindForm').onsubmit=e=>{
  e.preventDefault();
  const blind=t?$('levelChoice').value:readBlinds($('roomSmall').value,$('roomBig').value);
  if(!blind||(!t||!s.handNo)&&Number(blind.split('/')[1])>room.initialStack){
   $('blindError').textContent=ui("请检查大小盲和初始码量。");return;
  }
  $('blindDialog').close();
  post({type:'blinds',code,version,blind});
 };
 $('blindDialog').showModal();
}
function remaining(){
 return room?.deadline?Math.max(0,room.deadline-(Date.now()+clockOffset)):0;
}
function updateThinking(){
 const field=$('thinkingText');
 if(!field||!room)return;
 const p=room.aiProgress,t=Date.now()+clockOffset;
 const name=room.state.players[room.state.turn]?.name||'AI';
 const retrying=p?.retryAt;
 if(room.waitingForHost&&!room.isOwner){
  field.textContent=room.tournament?.paused?ui("等待房主恢复 AI，升盲已暂停"):ui("等待房主恢复 AI 行动");
  return;
 }
 const status=!p?ui("准备行动"):retrying?ui("即将重试"):ui("思考中");
 const line=[name+' · '+roomModelLabel(room).replace('DeepSeek ',''),status,p?.startedAt!=null?Math.max(0,Math.floor((t-p.startedAt)/1000))+ui(" 秒"):'',
  p&&(p.attempt>1||retrying)?ui("重试 ")+(retrying?p.attempt:p.attempt-1)+'/'+(p.max-1):''].filter(Boolean).join(' · ');
 if(field.textContent!==line)field.textContent=line;
 const stop=$('stopWaiting');
 if(stop)stop.hidden=!p||!retrying&&p.startedAt!=null&&t-p.startedAt<5000;
}
function updateTurnLink(mine,seconds){
 const link=$('jumpTurn');
 if(!mine||!seconds||$('chatDialog').open||$('allInDialog').open){link.hidden=true;return;}
 const dialog=document.activeElement?.closest('dialog[open]')||[...document.querySelectorAll('dialog[open]')].at(-1);
 const panel=dialog?.querySelector('.dialog-head');
 const target=$('actions').getBoundingClientRect();
 link.hidden=dialog?!panel:target.bottom>25&&target.top<innerHeight-45;
 if(link.hidden)return;
 const host=panel||document.body;
 if(link.parentElement!==host)host.append(link);
 const text=(room.vote?ui("全下投票")+' · ':ui("轮到你了 · "))+seconds+ui(" 秒 · 回牌桌");
 if(link.textContent!==text)link.textContent=text;
}
function updateClock(){
 updateThinking();
 const warning=$('syncWarning');
 const disconnected=room&&!room.archived&&(!navigator.onLine||lastSignal&&Date.now()-lastSignal>9000);
 warning.hidden=!disconnected;
 if(disconnected){
  const message=navigator.onLine?ui("同步延迟，正在重新连接。以服务器计时为准。"):ui("网络已断开。恢复后自动同步，倒计时仍在继续。");
  if(warning.textContent!==message)warning.textContent=message;
 }
 const confirm=$('allInDialog');
 if(confirm?.open){
  if(!room||confirmKey!==decisionKey(room)||!remaining())confirm.close();
  else $('allInTime').textContent=Math.ceil(remaining()/1000)+ui(" 秒");
 }
 const visible=room?.deadline&&room.state.status==='playing'&&!room.archived;
 $('timePanel').hidden=!visible;
 if(!visible){$('chatTurn').hidden=true;$('jumpTurn').hidden=true;return;}
 const vote=room.vote,player=room.state.players[room.state.turn];
 const mine=vote?vote.eligible&&!vote.choice:room.state.turn===room.viewer;
 const ms=remaining(),seconds=Math.ceil(ms/1000);
 updateTurnLink(mine,seconds);
 $('priceHint').hidden=!!vote||!mine||!room.state.legal.call;
 if(!$('priceHint').hidden){
  const s=room.state,{pot,percentage}=callPrice(s.players,room.viewer,s.legal.callAmount);
  const price=ui("跟注占比 ")+Number(percentage.toFixed(1))+'%';
  if($('priceHint').textContent!==price)$('priceHint').textContent=price;
  $('priceHint').title=fmt(s.legal.callAmount)+' / '+fmt(pot)+' · '+ui("跟注额占跟注后可争底池的比例");
 }
 $('timePlayer').textContent=vote?ui("全下投票")+' · '+vote.received+' / '+vote.total:mine?ui("轮到你了"):player.name+ui(" 行动中");
 $('countdown').textContent=seconds?seconds+ui(" 秒"):ui("等待结算");
 $('timeBar').style.transform='scaleX('+Math.min(ms/30000,1)+')';
 $('timePanel').classList.toggle('urgent',seconds<=8);
 $('chatTurn').hidden=!mine||!$('chatDialog').open;
 if(!$('chatTurn').hidden)$('chatTurn').textContent=(vote?ui("全下投票")+' · ':ui("轮到你了 · "))+seconds+ui(" 秒 · 回牌桌");
 $('addTime').hidden=!!vote||!mine;
 if(vote){
  document.querySelectorAll('[data-run-vote]').forEach(b=>b.disabled=!ms||busy);
  return;
 }
 $('addTime').disabled=!!(busy||!ms||room.timeCardUsed||player.stack<=10);
 $('addTime').textContent=room.timeCardUsed?ui("本次已加时 30 秒"):player.stack<=10?ui("余码不足，无法加时"):ui("加时 30 秒 · 10 码");
}
function configureChat(){
 const dialog=$('chatDialog');
 $('resizeChat').textContent=dialog.classList.contains('large')&&dialog.open?ui("缩小"):ui("放大");
 $('chatPanel').hidden=chatCollapsed&&!dialog.open;
 $('chatSlot').hidden=!room||!profile||chatCollapsed&&!dialog.open;
 if($('lobbyChat'))$('lobbyChat').classList.toggle('compact',chatCollapsed&&!dialog.open);
 $('chatBtn').title=chatCollapsed?ui("展开公共聊天"):ui("公共聊天");
 if($('restoreChat'))$('restoreChat').hidden=!chatCollapsed;
}
function expandChat(large){
 chatCollapsed=false;
 const dlg=$('chatDialog');
 dlg.classList.toggle('large',large);
 dlg.append(chatPanel);
 if(!dlg.open)dlg.showModal();
 configureChat();countUnread(0);
 $('messages').scrollTop=$('messages').scrollHeight;
 updateClock();
}

function gameTitle(kind){
 return kind==='mushroom'?ui("蘑菇"):ui("经典鱿鱼");
}
function sideRule(kind){
 return kind==='mushroom'?ui("开池每人种一份，每手小盲再种一份。小盲独赢主池摘走全部，否则累积。"):
  ui("独赢主池拿一条，每人限一条。最后没鱼的人给其他人各付一份。");
}
function sideOptions(){
 const kind=$('sideGame').value,blind=lobbyBlind(),active=kind!=='none'&&gameMode==='practice';
 $('sideOptions').hidden=gameMode!=='practice';
 $('unitField').hidden=$('sideHint').hidden=!active;
 if(!active)return;
 const unit=Number($('unitBB').value)*Number(blind?.split('/')[1]);
 $('sideHint').textContent=(unit?ui("每份 ")+fmt(unit)+ui(" 码")+' · ':'')+sideRule(kind)+ui(" 从桌上筹码预留，换人或结束时退回未结算部分。");
}
function updateStackHint(){
 sideOptions();
 const field=$('initialStack'),note=$('stackHint'),n=Number(field.value);
 $('customBlinds').hidden=$('blind').value!=='custom';
 const blind=lobbyBlind();
 if(!blind){note.textContent=ui("盲注需为正整数，小盲小于大盲。");return false;}
 const min=Number(blind.split('/')[1]);
 field.min=min;
 const valid=Number.isSafeInteger(n)&&n>=min&&n<=1000000;
 field.setAttribute('aria-invalid',String(!valid));
 document.querySelectorAll('[data-stack]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.stack)===n)));
 note.textContent=!valid?`${ui("请输入")} ${min} ${ui("至 1,000,000 之间的整数")}`:gameMode==='tournament'
  ?`${ui("盲注")} ${blind} ${ui("起，每 5 分钟升盲。锦标赛不补码。")}`
  :`${ui("盲注")} ${blind} ${ui("· 每次补码 +")}${fmt(n)}${ui("，按座位计次")}`;
 return valid;
}
function roomRow(r,archived=false){
 const progress=archived?(r.handNo?ui("已完成 ")+handCount(r.handNo):ui("暂无已完成手牌")):
  r.seats+ui(" 席 · ")+(r.handNo?handLabel(r.handNo)+(r.playing?ui("进行中"):''):ui("等待开局"));
 return `<div class="room-row">
  <button class="room-item" data-room="${esc(r.code)}">
   <span class="room-code">${esc(r.code)}</span>
   <span class="room-info">${r.closed?ui("已结束 · "):''}${progress}</span>
   <span class="resume">${archived?ui("查看"):ui("继续")}</span>
  </button>
  ${!archived&&r.isOwner?`<button class="end-room" data-close-room="${esc(r.code)}" aria-label="${ui("结束牌桌")} ${esc(r.code)}">${ui("结束")}</button>`:''}
 </div>`;
}
function renderRoomList(){
 const shortcut=$('resumeSlot'),latest=rooms[0];
 shortcut.innerHTML=latest?`<button class="quick-return" data-room="${esc(latest.code)}">${icon('cards')}<span>${ui("回到最近牌桌")}</span><b>${esc(latest.code)}</b><span aria-hidden="true">→</span></button>`:'';
 $('roomList').innerHTML=(rooms.length?rooms.map(r=>roomRow(r)).join(''):
  `<div class="empty">${icon('cards')}<b>${ui("暂无可继续的牌桌")}</b><p>${ui("创建或加入后，可以在这里继续。")}</p></div>`)+
  (archivedRooms.length?`<details><summary>${ui("只读归档（")}${archivedRooms.length}${locale==='en'?')':'）'}</summary>${archivedRooms.map(r=>roomRow(r,true)).join('')}</details>`:'');
 document.querySelectorAll('[data-room]').forEach(b=>b.onclick=()=>openTable(b.dataset.room));
 document.querySelectorAll('[data-close-room]').forEach(b=>b.onclick=()=>{
  const entry=rooms.find(r=>r.code===b.dataset.closeRoom);
  if(entry)confirmClose(entry);
 });
}
async function openTable(code){
 if(busy)return;
 busy=true;activeCode=code;
 await refresh();
 busy=false;
 if(room?.code===code){renderRoomModel();renderReveal();renderTournament();renderActions();window.scrollTo(0,0);schedule();}
 else activeCode='';
}
function confirmClose({code,version,playing,handNo}){
 if(busy)return;
 const dialog=$('closeDialog');
 $('closeCode').textContent=code;
 $('closeWarning').hidden=!playing;
 $('closeWarning').textContent=playing?`${ui("第")} ${handNo} ${ui("手还在进行。结束后这手作废，退回本手投入的虚拟筹码，不计输赢。")}`:'';
 $('confirmEnd').onclick=()=>{
  dialog.close();
  post({type:'close',code,version});
 };
 dialog.showModal();
}
const defaultStack=10000;
let gameMode='practice';
function lobby(){
 gameMode='practice';
 if(!signedIn){
  $('lobby').innerHTML=`<div class="welcome">
   <div class="intro"><span class="eyebrow">${ui("无限注德州扑克")}</span>
    <h1>${ui("少一点运气，")}<br>${ui("多一手思考。")}</h1>
    <p>${ui("和朋友开一桌，或挑选不同牌风的 AI 练习。")}<br>${ui("每手结束后都能回看底牌与行动。")}</p>
    <a class="primary login" href="/signin-with-chatgpt?return_to=%2Fpoker%2Findex.html" target="_top">${ui("使用 ChatGPT 注册或登录")}</a>
    <small>${ui("首次登录后设置昵称，已有账号直接进入大厅")}</small>
   </div>
   <div class="modes"><div>${icon('chip')}<div><b>${ui("普通练习")}</b><p>${ui("2–6 人，盲注和初始码量可调，两手之间手动补码。")}</p></div></div>
    <div>${icon('trophy')}<div><b>${ui("锦标赛")}</b><p>${ui("每 5 分钟提升一级盲注，筹码归零即淘汰，最后一人获胜。")}</p></div></div></div>
  </div>`;
  return;
 }
 $('lobby').innerHTML=`
  <div class="intro"><span class="eyebrow">NO-LIMIT HOLD’EM</span>
   <h1>${ui("牌桌大厅")}</h1><p>${ui("2–6 人")}<span class="wide-only">${ui("无限注德州扑克，和朋友或 AI 同桌练习。")}</span><span class="narrow-only"> ${ui("· 虚拟筹码")}</span></p>
   <div id="resumeSlot"></div>
  </div>
  <section id="scoreHall" aria-label="${ui("我的净胜分")}"></section>
  <div class="lobby-grid">
   <section class="panel setup">
    <div class="section-heading">
     <h2>${icon('cards')}${ui("新建牌桌")}</h2>
     <button class="narrow-only" id="findRoom">${ui("加入或继续")}</button>
     <div class="mode" role="group" aria-label="${ui("玩法")}">
      <button data-mode="practice" aria-pressed="true">${icon('chip')}${ui("普通练习")}</button>
      <button data-mode="tournament" aria-pressed="false">${icon('trophy')}${ui("锦标赛")}</button>
     </div>
    </div>
    <div class="templates" role="group" aria-label="${ui("快捷配置")}">
     <button data-template="solo">${ui("单挑 AI")}</button><button data-template="friends">${ui("好友双人")}</button><button data-template="training">${ui("六人训练")}</button><button id="savedSetup" data-template="saved" ${profile?.preset?'':'hidden'}>${ui("我的常用")}</button>
    </div>
    <div class="config-grid">
     <div><label>${ui("盲注（小盲 / 大盲）")}<select id="blind">${blindOptions(false)}</select></label>
      <div id="customBlinds" class="blind-inputs" hidden><label>${ui("自定小盲")}<input type="number" id="customSmall" inputmode="numeric" min="1" value="5"></label><label>${ui("自定大盲")}<input type="number" id="customBig" inputmode="numeric" min="2" value="10"></label></div>
     </div>
     <div class="people">
      <label>${ui("真人席（含你）")}<select id="humanCount">${[1,2,3,4].map(n=>`<option value="${n}">${n} ${ui("人")}</option>`).join('')}</select></label>
      <label>${ui("AI 人数")}<select id="botCount">${[0,1,2,3,4,5].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n} ${ui("人")}</option>`).join('')}</select></label>
     </div>
    </div>
    <div class="stack-choice">
     <label for="initialStack">${ui("每人初始码量")}</label>
     <div class="stack-row">
      <div class="stack-input">${icon('chip')}<input id="initialStack" type="number" inputmode="numeric" min="10" max="1000000" step="1" required value="${defaultStack}" aria-describedby="stackHint"></div>
      ${[1000,2000,5000,defaultStack].map(n=>`<button data-stack="${n}">${fmt(n)}</button>`).join('')}
     </div>
     <p id="stackHint"></p>
    </div>
    <div id="sideOptions">
     <div class="people">
      <label>${ui("附加玩法")}<select id="sideGame">
       <option value="none">${ui("不启用")}</option>
       <option value="squid">${gameTitle('squid')}</option>
       <option value="mushroom">${gameTitle('mushroom')}</option>
      </select></label>
      <label id="unitField" hidden>${ui("每份分值")}<select id="unitBB">${[1,2,5,10,20].map(n=>`<option value="${n}" ${n===5?'selected':''}>${n} BB</option>`).join('')}</select></label>
     </div>
     <p id="sideHint" hidden></p>
    </div>
    <div id="lobbyModelSettings">
     <div class="config-grid">
      <label>${ui("AI 对手模型（全桌）")}<select id="lobbyModel">${modelOptions(lobbyModels)}</select></label>
      <div id="botStyles" class="bot-styles"></div>
     </div>
     <small id="modelCost">${ui("DeepSeek 按 API 用量计费，失败最多自动重试 3 次")}</small>
    </div>
    <button class="career-link" data-open-careers>${icon('cards')}<span><b>${ui("AI 牌手档案")}</b><small>${ui("八位 AI 各有五套策略。单人桌默认记住你，可随时暂停。")}</small></span></button>
    <label class="dot-option"><input id="dotSeat" type="checkbox">${ui("添加聊天 dot 席位")}<span>${ui("需在聊天中提醒行动")}</span></label>
    <div class="create-row"><button id="savePreset" class="quiet">${ui("保存常用设置")}</button><button id="create" class="primary">${icon('plus')}${ui("创建云端牌桌")}</button></div>
   </section>
   <div class="lobby-side" id="myRooms">
    <section class="panel join-panel">
     <div class="section-heading">
      <h2>${icon('people')}${ui("加入房间")}</h2>
      <button id="chooseSeat" class="quiet" aria-expanded="false" aria-controls="seatOptions">${ui("选座入房")}</button>
     </div>
     <div class="join-row">
      <input id="joinCode" aria-label="${ui("房间码")}" maxlength="256" placeholder="${ui("房间码或邀请链接")}" autocomplete="off" spellcheck="false" autocapitalize="characters">
      <button id="join">${ui("进入房间")}</button>
     </div>
     <div id="seatOptions" aria-live="polite" hidden></div>
     <p>${ui("默认自动入座，首次拿牌前可点空位换座。中途加入从下一手开始，满座或锦标赛已开赛时可旁观。")}</p>
    </section>
    <div id="lobbyChat"><button id="restoreChat" class="quiet" hidden>${ui("展开公共聊天")}</button></div>
    <section class="panel recent">
     <h2>${icon('time')}${ui("最近牌桌")}</h2>
     <div id="roomList"></div>
     <p class="retention">${ui("最多显示最近 5 张未结束的自建牌桌。结束后可在只读归档中复盘。")}</p>
    </section>
   </div>
  </div>`;
 fillBotStyles();$('botCount').onchange=fillBotStyles;
 $('lobbyModel').value='rules';
 $('sideGame').onchange=$('unitBB').onchange=sideOptions;
 $('findRoom').onclick=()=>{$('myRooms').scrollIntoView({block:'start'});};
 $('lobbyModel').onchange=()=>{$('modelCost').hidden=$('lobbyModel').value==='rules';};
 $('lobbyModel').onchange();
 const chooseMode=value=>{
  gameMode=value;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(value===b.dataset.mode)));
  $('blind').innerHTML=blindOptions(value==='tournament');
  $('blind').value='5/10';
  updateStackHint();
 };
 document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>chooseMode(b.dataset.mode));
 document.querySelectorAll('[data-stack]').forEach(b=>b.onclick=()=>{$('initialStack').value=b.dataset.stack;updateStackHint();});
 $('blind').value='5/10';
 $('initialStack').oninput=$('customSmall').oninput=$('customBig').oninput=$('blind').onchange=updateStackHint;
 updateStackHint();
 function readConfig(){
  if(!updateStackHint()){$('initialStack').focus();return;}
  const initialStack=Number($('initialStack').value);
  const humanSeats=Number($('humanCount').value),aiStyles=[...document.querySelectorAll('.bot-style')].map(x=>x.value);
  const dotSeat=$('dotSeat').checked,total=humanSeats+aiStyles.length+Number(dotSeat);
  if(total<2||total>6){notice(ui("总人数需为 2–6 人，含真人、AI 和聊天 dot"));return;}
  const model=aiStyles.length?$('lobbyModel').value:'rules';
  if(!model){notice(ui("请刷新以重新加载模型，或选择本地规则 AI"));return;}
  const sideGame=gameMode==='practice'?$('sideGame').value:'none';
  return {sideGame,unitBB:Number($('unitBB').value),humanSeats,aiStyles,dotSeat,initialStack,blind:lobbyBlind(),firstLevel:gameMode==='tournament'?blindLevels.indexOf(lobbyBlind())+1:1,mode:gameMode,...modelChoice(model)};
 }
 $('create').onclick=()=>{const config=readConfig();if(config)post({type:'create',config});};
 const templates={
  solo:{humanSeats:1,aiStyles:['expert']},
  friends:{humanSeats:2,aiStyles:[]},
  training:{humanSeats:1,aiStyles:['expert','lag','tag','gto','balanced']}
 };
 document.querySelectorAll('[data-template]').forEach(b=>b.onclick=()=>{
  const t=b.dataset.template==='saved'?profile.preset:templates[b.dataset.template];
  if(!t)return;
  if(t.aiProvider==='deepseek'&&!lobbyModels.some(m=>m.id===t.aiModel)){notice(ui("已保存的模型暂不可用，请重新选择"));return;}
  $('humanCount').value=t.humanSeats;$('botCount').value=t.aiStyles.length;fillBotStyles();
  document.querySelectorAll('.bot-style').forEach((el,i)=>el.value=t.aiStyles[i]);
  $('initialStack').value=t.initialStack??defaultStack;
  $('dotSeat').checked=!!t.dotSeat;
  $('sideGame').value=t.sideGame||'none';$('unitBB').value=t.unitBB||5;
  chooseMode(t.mode||'practice');
  const pair=t.blind||'5/10';
  $('blind').value=pair;
  if(!$('blind').value&&gameMode==='practice'){
   $('blind').value='custom';
   [$('customSmall').value,$('customBig').value]=pair.split('/');
  }
  updateStackHint();
  $('lobbyModel').value=t.aiProvider==='deepseek'?t.aiModel:'rules';
  $('lobbyModel').onchange();
 });
 $('savePreset').onclick=async()=>{
  const config=readConfig();if(!config)return;
  try{
   const x=await playerApi('',{type:'preset',config,version:profile.updatedAt});
   profile=x.profile;$('savedSetup').hidden=false;notice(ui("已保存到账号，点「我的常用」即可套用"));
  }catch(e){notice(e.message);}
 };
 if(/^[A-Z2-9]{10}$/.test(inviteCode)){
  $('joinCode').value=inviteCode;inviteCode='';
  $('myRooms').scrollIntoView({block:'start'});
  $('join').focus({preventScroll:true});
 }

 $('join').onclick=()=>{const code=joinCode();if(code)post({type:'join',code});};
 $('chooseSeat').onclick=showSeatOptions;
 $('joinCode').oninput=()=>{
  $('seatOptions').hidden=true;
  $('chooseSeat').setAttribute('aria-expanded','false');
 };
 $('joinCode').onkeydown=e=>{if(e.key==='Enter')$('join').click();};
 renderRoomList();
 if(profile){$('restoreChat').onclick=()=>{chatCollapsed=false;dockChat();};dockChat();}
}
function joinCode(){
 const raw=$('joinCode').value.trim();
 let code=raw.toUpperCase();
 if(raw.includes('#')){
  try{
   const link=new URL(raw,location.href);
   if(link.origin===location.origin&&['/poker/','/poker/index.html'].includes(link.pathname)&&/^#join=/i.test(link.hash))
    code=link.hash.slice(6).toUpperCase();
  }catch{code='';}
 }
 if(/^[A-Z2-9]{10}$/.test(code))return code;
 notice(ui("请输入 10 位有效房间码"));$('joinCode').focus();
}
async function showSeatOptions(){
 const code=joinCode();if(!code)return;
 const btn=$('chooseSeat'),panel=$('seatOptions'),field=$('joinCode'),raw=field.value;
 btn.disabled=true;btn.setAttribute('aria-expanded','true');
 panel.hidden=false;panel.textContent=ui("正在读取空位…");
 try{
  const x=await api('POST',{type:'seat_options',code,requestId:crypto.randomUUID()});
  if(field.value!==raw||panel.hidden||activeCode)return;
  if(!x.openSeats.length){
   panel.textContent=x.locked?ui("锦标赛已开赛，只能旁观。"):x.aiPending?ui("AI 行动结束后可选座"):ui("暂无可选空位，可直接进入房间。");
   return;
  }
  panel.innerHTML='<p>'+ui("点选空位后进入房间")+'</p>'+x.openSeats.map(i=>
   `<button class="quiet" data-choice="${i}">${seatLabel(i+1)}</button>`).join('');
  panel.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
   if(field.value===raw&&!panel.hidden)post({type:'join',code,preferredSeat:Number(b.dataset.choice)});
  });
 }catch(e){panel.textContent=e.message;}
 finally{
  btn.disabled=false;
  if(!panel.hidden&&!activeCode&&panel.isConnected)panel.scrollIntoView({block:'nearest'});
 }
}
function seatName(name,mine){return mine&&name==='我'?ui("你"):esc(name)+(mine?ui(" · 你"):'');}
function renderSeats(){
 const panel=$('seatManager'),list=$('seatList');
 panel.hidden=!room?.isOwner||room.archived;
 if(panel.hidden){panel.open=false;list.replaceChildren();return;}
 const {seats,state,tournament,guests=[],code,version}=room;
 const locked=tournament&&state.handNo>0,playing=state.status==='playing';
 const vacancy=seats.some(s=>s.kind==='human'&&!s.occupied&&!s.pendingName);
 if(!guests.length&&!seats.some((s,i)=>i!==room.viewer&&s.kind==='human')){panel.hidden=true;return;}
 if(guests.length&&!playing&&!list.querySelector('[data-guest]'))panel.open=true;
 panel.classList.toggle('has-guests',!!guests.length);
 $('seatCount').textContent=[ui("就绪 ")+room.readyCount,ui("旁观 ")+guests.length].join(' · ');
 $('seatHint').textContent=locked?ui("锦标赛已开赛，只能旁观。"):!vacancy&&guests.length?ui("没有空闲真人席。起身会保留原座位和筹码。"):
  tournament?ui("首次发牌后锁定参赛名单。"):state.handNo?ui("从下一手生效。起身保留原座位和筹码。"):ui("两席就绪即可发牌，空位自动跳过。");
 const row=(name,label,button)=>`<div class="seat-row"><div><b>${esc(name)}</b><span>${esc(label)}</span></div>${button}</div>`;
 const disabled=room.aiPending||locked;
 list.innerHTML=guests.map(g=>row(g.name,ui("旁观中")+' · '+g.ticket.slice(0,4).toUpperCase(),
  `<button class="seat-in" data-guest="${esc(g.ticket)}" ${disabled||!vacancy?'disabled':''}>${ui("坐下")}</button>`)).join('')+
  seats.map((s,i)=>{
   if(i===room.viewer||s.kind!=='human'||!s.occupied&&!s.pendingName)return '';
   const out=s.benched||s.standing;
   const status=s.pendingName?ui("下手入座"):s.standing?ui("暂离"):s.benched?playing&&!s.sittingOut?ui("下手起身"):ui("已起身"):s.offline?ui("离线"):s.sittingOut&&playing?ui("下手入座"):ui("在座");
   return row(s.pendingName||s.name,seatLabel(i+1)+' · '+status,locked?'':`<button class="${out?'seat-in':'quiet'}" data-manage="${i}" ${disabled||s.standing&&playing?'disabled':''}>${s.pendingName?ui("取消安排"):out?ui("坐下"):ui("起身")}</button>`);
  }).join('');
 list.querySelectorAll('[data-guest]').forEach(b=>b.onclick=()=>post({type:'seat_guest',code,version,ticket:b.dataset.guest}));
 list.querySelectorAll('[data-manage]').forEach(b=>b.onclick=()=>{
  const seat=Number(b.dataset.manage),s=seats[seat];
  post({type:'manage_seat',code,version,seat,enabled:!!(s.standing||s.benched)});
 });
}
function sideRecap(summary,players){
 if(!summary)return '';
 if(!summary.unit)return ui("余码不足，本手仅打普通牌。");
 const {award,loser,kind,held,settled}=summary;
 if(kind==='mushroom'){
  const amount=fmt(held.reduce((a,b)=>a+b,0));
  return settled?players[award].name+ui(" 摘走蘑菇池 ")+amount:ui("蘑菇池滚存 ")+amount;
 }
 const prize=award===null?ui("本手没有新鱿鱼"):players[award].name+ui(" 拿到鱿鱼");
 return settled?prize+' · '+players[loser].name+ui(" 支付 ")+fmt(-summary.net[loser]):prize;
}
function renderSideGame(){
 const g=room?.side,el=$('sidePanel');
 el.hidden=!g;
 if(!g){el.replaceChildren();return;}
 const s=room.state,recap=s.result?.side;
 const details=[g.round?locale==='en'?'Round '+g.round:'第 '+g.round+' 轮':'',ui("每份 ")+chips(g.unit)+(showBB?'':ui(" 码"))];
 if(g.round&&!room.closed&&g.unit){
  if(g.kind==='mushroom'&&!recap)details.push(ui("蘑菇池 ")+chips(g.held.reduce((a,b)=>a+b,0)));
  if(g.kind==='squid')details.push(ui("有鱼 ")+g.fish.filter(Boolean).length+' / '+g.seats.length);
 }
 const note=room.closed?ui("未结算的预留已退回。"):recap?sideRecap(recap,s.players):!g.unit?ui("余码不足，本手仅打普通牌。"):
  g.restarted?ui("参局名单变化，已退回上轮预留并重开。"):sideRule(g.kind);
 el.innerHTML=`<b>${gameTitle(g.kind)}</b><span>${esc(details.filter(Boolean).join(' · '))}</span>${s.status==='playing'&&g.unit&&!g.restarted?'':`<span>${esc(note)}</span>`}`;
}
function seatSide(i){
 const g=room.side;
 if(!g||!g.unit||room.closed||!g.seats.includes(i))return '';
 if(g.kind==='mushroom'&&g.settled)return room.state.result?.side?.award===i?`<div class="seat-side">${ui("已摘蘑菇")}</div>`:'';
 const label=g.kind==='squid'?g.fish[i]?ui("有鱼"):ui("未拿鱼"):room.state.smallBlindSeat===i?ui("蘑菇位"):ui("已种");
 return `<div class="seat-side">${label}${g.held[i]?`<span class="reserved"> · ${ui("预留 ")}${chips(g.held[i])}</span>`:''}</div>`;
}
function renderReveal(){
 const s=room?.state,me=s?.players[room.viewer];
 const toggle=$('autoShow'),button=$('showCards');
 const hidden=!me||room.archived;
 $('revealCards').hidden=hidden;
 if(hidden)return;
 const showable=s.status==='complete'&&me.hole.length===2&&(me.folded||s.result?.reason!=='showdown');
 $('autoShowLine').hidden=room.tournament?.status==='complete';
 toggle.checked=!!room.autoShow;
 toggle.disabled=busy||!!room.aiPending;
 button.hidden=!showable||me.shown===true;
 button.disabled=busy;
 const {code,version}=room,handNo=s.handNo;
 toggle.onchange=()=>post({type:'auto_show',code,version,handNo,enabled:toggle.checked});
 button.onclick=()=>post({type:'show_cards',code,version,handNo});
 $('revealHint').hidden=!room.autoShow&&!showable;
}
function seatHTML(p,i){
 const s=room.state,seat=room.seats[i],mine=i===room.viewer;
 if(!seat.occupied)return `<div class="vacant"><span>${seatLabel(i+1)}${room.pendingSeat===i?ui(" · 你"):''}</span><strong>${esc(seat.pendingName||ui("空位"))}</strong>${seat.pendingName?ui("下手入座"):''}</div>`;
 const name=seatName(seat.kind==='dot'?ui(p.name):p.name,mine);
 const role=seat.position&&seat.position!=='seat-relative'?seat.position:'';
 const live=s.status==='playing',last=s.publicActions?.findLast(a=>a.seat===i);
 const rank=showdownLabel(p,s);
 const net=s.result?.net[i]||0;
 let status='';
 if(live){
  if(seat.sittingOut||!p.stack&&p.folded&&!last)status=ui("本手旁观");
  else if(p.folded)status=ui("已弃牌");
  else if(!p.stack)status=ui("全下")+' '+chips(p.committed);
  else if(last?.street===s.street)status=actionLabel(last,chips);
  else if(p.bet)status=ui("本轮 ")+chips(p.bet);
  else status=mine?'':s.turn===i?ui("行动中"):ui("待行动");
 }else if(!room.closed){
  if(seat.benched)status=ui("已起身");
  else if(s.status==='complete'&&!p.stack)status=room.tournament?ui("已淘汰"):ui("待补码");
  else if(p.folded&&s.handNo)status=ui("已弃牌");
 }
 const style=seat.kind==='bot'?ui(styles[seat.style]||'').split(' · ')[0]+(seat.agentVersion?' · '+(seat.global?'G':'V')+seat.agentVersion:''):'';
 const myPoints=room.tablePoints?.[i]?.[room.pointMode]?.points??0;
 const canSeeCards=p.hole.length>0;
 const visibleCards=canSeeCards||live&&!p.folded||s.status==='complete'&&(!p.folded||p.committed>0);
 const position=role?`<span class="role ${role.includes('BTN')?'dealer':''}">${esc(role)}</span>`:'';
 return `<div class="seat-body">
  <div class="seat-info">
   <div class="seat-head"><span class="seat-number">${seatLabel(i+1)}</span><strong title="${esc(p.name)}">${name}</strong>${position}</div>
   <div class="stack">${icon('chip')}<strong title="${fmt(p.stack)}">${chips(p.stack)}</strong>
   ${s.result&&net?`<span class="seat-net ${netClass(net)}">${net>0?'+':'−'}${chips(Math.abs(net))}</span>`:''}
   ${!room.tournament&&(!s.handNo||seat.rebuyCount)?`<span class="rebuy-count">${ui("补码")} ${seat.rebuyCount} ${ui("次")}</span>`:''}</div>
   ${mine&&room.tablePoints?`<div class="my-table-score">${s.handNo?trackTitle(room.pointMode)+' · ':''}${ui("本桌净胜分")} <b class="${netClass(myPoints)}">${signed(myPoints)}</b></div>`:''}
   ${p.shown?`<span class="reveal-status">${ui("已亮两张")}</span>`:''}
   ${seatSide(i)}
   <div class="seat-bet">${seat.offline&&!room.closed?`<span class="away">${seat.standing?ui("暂离"):ui("离线")}</span> `:''}${esc(status)}${style?`<span class="player-style">${status?' · ':''}${esc(style)}</span>`:''}</div>
   ${rank?`<div class="hand-strength">${esc(rank)}</div>`:''}
  </div>
  ${visibleCards?`<div class="seat-cards">${cards(p.hole,true)}</div>`:''}
 </div>`;
}
let seatFocus=null;
function renderTimeline(){
 const s=room.state,i=seatFocus,el=$('actionTimeline');
 $('actionTitle').textContent=handLabel(s.handNo)+' · '+(i===null?ui("本手行动记录"):s.players[i]?.name);
 const player=i===null?null:room.seats[i];
 const title=player?[seatLabel(i+1),player.position==='seat-relative'?'':player.position,player.kind==='bot'?ui(styles[player.style]||''):''].filter(Boolean).join(' · '):'';
 const rows=player?seatActionsHTML(s,i):timelineHTML(s,chips);
 el.innerHTML=`<div class="timeline-header"><span>${esc(title||ui("按行动顺序"))}</span><b>${ui("底池")} ${chips(s.result?.pot??s.pot)}</b></div>
  <p class="timeline-blinds">${ui("盲注")} ${fmt(s.smallBlind)} / ${fmt(s.bigBlind)}${player?'':' · '+ui("右侧为行动后底池")}</p>
  ${rows}
  ${player?`<button id="allActions" class="quiet">${ui("查看全桌行动")}</button>`:''}`;
 if($('allActions'))$('allActions').onclick=()=>openTimeline(null);
}
function openTimeline(i){
 const dialog=$('actionDialog');
 seatFocus=i;renderTimeline();
 if(!dialog.open)dialog.showModal();
 dialog.scrollTop=0;
}
function levelCountdown(t){ return room?.fastFinish&&t.status==='running'&&t.level<t.maxLevel?ui("快进中，每两手升一级"):t.paused?ui("等待 AI，升盲已暂停"):t.status==='closed'?ui("已停止升盲"):t.status==='waiting'?ui("首次发牌开始计时"):t.status==='complete'?ui("比赛结束"):t.nextLevelAt?ui("距下一次升盲约 ")+Math.max(0,Math.ceil((t.nextLevelAt-t.serverNow)/1000))+ui(" 秒"):ui("已到最高盲注");}
function renderTournament(){
 const el=$('tournament'),t=room?.tournament;el.hidden=!t;if(!t){el.innerHTML='';return;}
 const pending=t.handLevel&&t.level!==t.handLevel&&t.status==='running';
 const title=t.status==='closed'?ui("提前结束"):t.status==='complete'?ui("冠军 · ")+esc(room.state.players[t.champion]?.name):t.status==='waiting'?ui("等待开赛"):levelLabel(t.level)+t.survivors+ui(" 人在赛");
 el.innerHTML=`<b>${icon('trophy')}${ui("锦标赛 ·")} ${title}</b><span id="levelTimer">${levelCountdown(t)}</span>
  ${pending?`<span>${ui("下手")}${t.scheduledBlinds.big<t.activeBlinds.big?ui("降"):ui("升")}${ui("至")} ${t.scheduledBlinds.small}/${t.scheduledBlinds.big}</span>`:''}
  ${room.isOwner&&!room.archived&&!room.fastFinish&&t.status==='running'&&t.level<t.maxLevel?`<button class="quiet" id="advanceBlinds" ${busy||room.aiPending?'disabled':''}>${ui("提前升盲")}<span>${ui("（下手生效）")}</span></button>`:''}
  ${t.placements.length?`<p>${ui("名次")}　`+[...t.placements].sort((a,b)=>a.rank-b.rank).map(p=>esc(room.state.players[p.seat]?.name)+ui(" 第")+p.rank+ui("名")+(p.tie?ui("（并列）"):'')).join(' · ')+'</p>':''}`;
 if($('advanceBlinds'))$('advanceBlinds').onclick=()=>post({type:'advance_blinds',code:room.code,version:room.version});
}
function runLabel(n){return n===2?ui("翻两次"):ui("翻一次");}
function voteSummary(v){
 return runLabel(v.count)+' · '+ui("一次 ")+v.once+' / '+ui("两次 ")+v.twice+(v.defaulted?' · '+ui("超时按一次 ")+v.defaulted:'');
}
function runBoards(hand){
 const {result,players}=hand;
 return [hand.board,result.runout.secondBoard].map((board,k)=>{
  const payments=result.pots.map((pot,i)=>{
   const run=pot.runs[k];
   const label=i?ui("边池")+i:ui("主池");
   const awards=run.payouts.flatMap((n,j)=>n?[esc(players[j].name)+' +'+fmt(n)]:[]);
   return run.amount?label+' '+awards.join(' / '):'';
  }).filter(Boolean);
  return `<div class="run-board"><div class="run-cards">${cards(board,false)}</div><div><b>${k?ui("第二副"):ui("第一副")}</b> · ${payments.join(' · ')}</div></div>`;
 }).join('');
}
function renderVote(el){
 const v=room.vote;
 const message=v.choice?ui("已选 ")+runLabel(v.choice)+ui("，等待其他玩家。"):!v.eligible?ui("等待仍在争池的真人投票。"):
  ui("按多数票决定，平票或未投按一次。");
 el.innerHTML=`<span class="vote-note">${message}</span>`;
 if(!v.eligible||v.choice)return;
 for(const count of [1,2]){
  const b=document.createElement('button');
  b.dataset.runVote=String(count);
  b.className='run-choice';
  b.textContent=runLabel(count);
  b.disabled=!remaining();
  b.onclick=()=>post({type:'run_vote',code:room.code,version:room.version,handNo:room.state.handNo,count});
  el.append(b);
 }
}
function render(forceActions=false){
 $('game').hidden=!room;$('lobby').hidden=!!room;

 updateClock();
 dockChat();
 $('invite').hidden=!room||room.archived||!room.isOwner;
 renderSeats();renderSideGame();renderReveal();updateNextDeal();renderAgent();
 if($('ledger').open&&room)showLedger();
 renderRoomModel();renderTournament();
 if(!room){
  for(const id of ['opponent','hero','roomBar','result','history','board','actions','reviewContent'])$(id).replaceChildren();
  if($('review').open)$('review').close();
  delete $('game').dataset.code;
  if($('actionDialog').open)$('actionDialog').close();
  actionKey=null;raiseDraft=null;lastHistory=null;
  $('historyFilter').value='all';$('historySort').value='latest';return;
 }
 const s=room.state;
 const game=$('game');
 const justDealt=game.dataset.code===room.code&&game.dataset.currentHand!==String(s.handNo)&&s.status==='playing';
 game.dataset.currentHand=s.handNo;
 if(game.dataset.code!==room.code||s.status==='playing'&&game.dataset.play!=='playing'){
  toggleTools(s.status==='idle');
  $('seatManager').open=false;
 }
 game.dataset.code=room.code;
 game.dataset.play=s.status;
 $('actionHistory').hidden=!s.handNo||s.status==='cancelled';
 $('bbToggle').setAttribute('aria-pressed',String(showBB));
 $('bbToggle').textContent=showBB?ui("筹码"):'BB';
 $('endRoom').hidden=!room.isOwner||room.archived;
 $('endRoom').onclick=()=>confirmClose({code:room.code,version:room.version,playing:s.status==='playing',handNo:s.handNo});
 $('blindBtn').hidden=!room.isOwner||room.archived||room.tournament?.status==='complete';
 $('blindBtn').disabled=!!room.aiPending;
 const cover=$('coverBtn');
 cover.hidden=!room.isOwner||room.archived||room.botFinal||room.tournament?.status==='complete'||!room.seats.some(s=>s.kind==='bot')||
  !room.seats.slice(1).some(s=>s.kind==='human')||room.aiProvider!=='deepseek'&&!room.covering;
 cover.disabled=!!room.aiPending;
 cover.setAttribute('aria-pressed',String(room.coverAllowed));
 cover.textContent=room.coverAllowed?ui("房主离线转规则 AI · 开"):ui("房主离线转规则 AI · 关");
 cover.onclick=()=>post({type:'offline_cover',code:room.code,version:room.version,enabled:!room.coverAllowed});
 const autoDeal=$('autoDealBtn');
 autoDeal.hidden=!room.isOwner||room.archived||room.tournament?.status==='complete';
 autoDeal.disabled=!!room.aiPending;
 autoDeal.setAttribute('aria-pressed',String(room.autoDeal));
 autoDeal.textContent=room.autoDeal?ui("自动发牌 · 开"):ui("自动发牌 · 关");
 autoDeal.onclick=()=>post({type:'auto_deal',code:room.code,version:room.version,enabled:!room.autoDeal});
 $('nextBlind').hidden=!room.nextBlind||room.closed;
 $('nextBlind').textContent=room.nextBlind?ui("下手盲注 ")+room.nextBlind:'';
 const me=s.players[room.viewer];
 const self=room.seats[room.viewer],standing=!!self?.standing;
 $('historySection').hidden=$('ledgerBtn').hidden=room.spectating;
 $('standBtn').hidden=room.spectating||room.archived||room.tournament?.status==='complete'||self.benched&&s.status!=='playing';
 $('standBtn').textContent=standing?ui("回座"):ui("起身");
 $('standBtn').classList.toggle('back-seat',standing);
 $('awayNote').hidden=room.archived||!room.spectating&&!self.benched&&!standing&&!(self.sittingOut&&s.status==='playing');
 $('awayNote').textContent=room.spectating?
  room.pendingSeat>=0?seatLabel(room.pendingSeat+1)+' · '+ui("已留座，下一手自动加入。"):
  room.tournament&&s.handNo?ui("锦标赛已开赛，只能旁观。"):
  room.seatHeld?ui("房主取消了留座，你可以继续旁观。"):
  room.seats.some(x=>x.kind==='human'&&!x.occupied&&!x.pendingName)?ui("正在安排座位，本手先旁观。"):ui("旁观中 · 暂无空闲真人席。"):
  self.benched?ui("房主已安排你暂停参局，座位和筹码保留。"):standing?
  ui("暂离中 · 座位已保留。")+(room.tournament?ui("锦标赛继续扣盲，回座后恢复手动操作。"):ui("后续发牌将跳过你，点击「回座」恢复。")):
  ui("你已在线，本手旁观，从下一手恢复入局。");
 $('autoLine').hidden=!!room.vote||room.spectating||standing||room.archived||s.status!=='playing'||me.folded||!me.stack;
 if(!settingAuto)$('autoCheckFold').checked=!!room.autoCheckFold;
 $('blindDisplay').innerHTML=`${ui("盲注")} <b>${s.smallBlind}/${s.bigBlind}</b>`;
 $('handNo').textContent=room.closed?ui("已结束"):s.handNo?handLabel(s.handNo):ui("等待开局");
 $('street').textContent=s.status==='cancelled'?ui("已撤销"):s.status==='idle'?ui("准备"):s.status==='complete'?ui("结算"):ui(streets[s.street]);
 $('pot').textContent=chips(s.result?.pot??s.pot??0);
 $('board').classList.toggle('two-runs',s.result?.runout?.count===2);
 const board=$('board'),boardKey=[room.code,s.handNo,s.board.join(','),locale].join('/');
 if(!board.firstChild||board.dataset.board!==boardKey||s.result?.runout?.count===2){
  board.innerHTML=s.result?.runout?.count===2?runBoards(s):cards(s.board,false)+Array(5-s.board.length).fill('<span class="card empty-card" aria-hidden="true"></span>').join('');
  board.dataset.board=boardKey;
 }
 $('opponent').dataset.count=s.players.length-Number(!room.spectating);
 $('opponent').innerHTML=s.players.map((p,i)=>{
  if(i===room.viewer)return '';
  const seat=room.seats[i];
  if(!room.archived&&room.openSeats?.includes(i)){
   return `<button class="other-seat seat pick-seat" data-pick-seat="${i}"><span>${seatLabel(i+1)}</span><strong>${ui("坐这里")}</strong></button>`;
  }
  const tag=s.handNo&&seat.occupied&&s.status!=='cancelled'?'button':'div';
  const attr=tag==='button'?`data-seat-open="${i}" aria-label="${ui("行动记录")} · ${esc(p.name)}"`:'';
  return `<${tag} ${attr} class="other-seat seat ${s.turn===i?'current':''} ${p.folded&&s.status==='playing'?'folded':''}">${seatHTML(p,i)}</${tag}>`;
 }).join('');
 $('opponent').querySelectorAll('[data-seat-open]').forEach(b=>b.onclick=()=>openTimeline(Number(b.dataset.seatOpen)));
 $('opponent').querySelectorAll('[data-pick-seat]').forEach(b=>b.onclick=()=>post({
  type:'join',code:room.code,preferredSeat:Number(b.dataset.pickSeat)
 }));
 $('hero').classList.toggle('current',s.turn===room.viewer&&s.status==='playing');
 $('hero').hidden=room.spectating;
 $('hero').innerHTML=room.spectating?'':seatHTML(s.players[room.viewer],room.viewer);
 $('hero').disabled=!s.handNo||s.status==='cancelled';
 if($('actionDialog').open)renderTimeline();
 $('roomBar').innerHTML=`<button id="copyRoom" title="${ui("复制房间码")}" aria-label="${ui("复制房间码")} ${esc(room.code)}"><b>${esc(room.code)}</b>${icon('copy')}</button><span>${room.seats.length} ${ui("席 · 初始")} ${fmt(room.initialStack)} ${ui("码")}</span>`;
 $('roomCodeSmall').textContent=room.code;
 $('roomCodeSmall').onclick=$('copyRoom').onclick=async()=>{
  try{await navigator.clipboard.writeText(room.code);notice(ui("房间码已复制"));}catch{notice(ui("房间码 ")+room.code);}
 };
 const training=room.trainingFoldBest?ui("单人训练，弃牌时按当时牌力结算"):'';
 const aiNote=room.botFinal||room.fastFinish?'':room.covering?ui("房主离线后已转免费规则 AI"):room.aiPaused?ui("模型已暂停"):room.aiPending?ui("模型思考中"):room.aiStatus==='deepseek'?ui("最近一次由模型行动"):room.aiStatus?ui("最近一次使用规则降级"):'';
 $('tableNote').textContent=room.closed?ui("牌桌已结束 · 历史记录仅供复盘和导出"):[training,room.seats.some(x=>x.kind==='bot')?roomModelLabel(room):'',aiNote,ui("约 2 秒同步一次")].filter(Boolean).join(' · ');
 const net=s.result?.net?.[room.viewer]||0;
 const winner=s.result?.pots?.[0]?.winners;
 const settled=trainingFoldSummary(s.result,s.players)||(winner?.length&&s.result?.runout?.count!==2?
  (winner.length===1?ui("主池归 "):ui("平分主池 "))+winner.map(i=>s.players[i].name).join(' / '):'');
 $('result').textContent=room.vote?ui("已全下，剩余公共牌翻几次？"):s.status==='cancelled'?`${ui("第")} ${s.handNo} ${ui("手已作废，已退回本手投入的筹码")}`:
  room.closed&&s.status==='idle'?ui("牌桌在发牌前已结束"):s.status==='complete'?
  room.spectating||!s.players[room.viewer]?.hole.length?settled||ui("本手结束"):[`${ui("本手结束 · 你")}${net>0?ui("赢得 ")+chips(net):net<0?ui("净减少 ")+chips(-net):ui("筹码持平")}${net&&!showBB?ui(" 码"):''}`,settled].filter(Boolean).join(' · '):
  room.waiting?ui("等待第二席就绪"):s.status==='playing'?s.turn===room.viewer?ui("轮到你了"):`${ui("等待")} ${s.players[s.turn]?.name||ui("玩家")} ${ui("行动")}`:ui("座位已就绪");
 const fee=s.result&&room.history.at(-1)?.timeCosts?.[room.viewer];
 if(fee)$('result').textContent+=' · '+ui("另扣加时费")+' '+chips(fee);
 if(s.result?.runout)$('result').textContent=voteSummary(s.result.runout)+' · '+$('result').textContent;
 $('pauseNext').hidden=!room.isOwner;
 $('pauseNext').textContent=room.autoDeal?ui("暂停"):ui("恢复自动发牌");
 $('pauseNext').onclick=autoDeal.onclick;
 $('reviewLast').hidden=!room.history?.length||room.history.at(-1).handNo!==s.handNo;
 $('reviewLast').onclick=()=>review(s.handNo);
 renderActions(forceActions);
 if(forceActions||lastHistory!==room.history){renderHistory();lastHistory=room.history;}
 if(justDealt&&!document.querySelector('dialog[open]')&&!$('chatPanel').contains(document.activeElement))window.scrollTo(0,0);
}
function renderBetweenHands(el){
 const {code,version,state,viewer,seats,tournament,initialStack}=room;
 const live=room.readyCount;
 const message=live<2?(tournament?.status==='complete'?ui("本场已结束，可返回大厅开新桌。"):ui("至少两席在线且有筹码才能发牌，请等待回桌或补码。")):
  !(room.canDeal??room.isOwner)?ui("等待房主发牌"):'';
 const main=message?`<span class="turn-message">${message}</span>`:
  `<button id="deal" class="primary">${state.handNo?ui("开始下一手"):tournament?ui("发牌开赛"):ui("发牌，开始练习")}</button>`;
 const buttons=seats.map((seat,i)=>seat.canRebuy?
  `<button class="rebuy" data-rebuy="${i}">${i===viewer?ui("自己"):esc(seat.name)+' '}${ui("补码 +")}${fmt(initialStack)}</button>`:'').join('');
 const finish=room.botFinal&&room.isOwner?'<span class="turn-message">'+ui("仅剩 AI，免费完赛。快进每两手升一级")+'</span>'+
  (!room.fastFinish?'<button id="fastFinish">'+ui("快速完赛")+'</button>':''):'';
 el.innerHTML=finish+main+(buttons?`<div class="rebuy-controls">${buttons}</div>`:'');
 if($('fastFinish'))$('fastFinish').onclick=()=>post({type:'fast_finish',code,version,handNo:state.handNo});
 if($('deal'))$('deal').onclick=()=>post({type:'deal',code,version});
 el.querySelectorAll('[data-rebuy]').forEach(button=>button.onclick=()=>post({
  type:'rebuy',code,version,handNo:state.handNo,seat:Number(button.dataset.rebuy)
 }));
}
function renderActions(force=false){const el=$('actions'),key=decisionKey(room);
 if(!force&&!busy&&actionKey===key)return;
 const field=$('raiseAmount');
 if(field?.dataset?.decision)raiseDraft={key:field.dataset.decision,value:field.value,open:!$('raiseEditor').hidden};
 actionKey=busy?null:key;
 if(!room)return;
 const s=room.state;
 if(room.closed){el.innerHTML=`<span class="turn-message">${ui("房主已结束牌桌，无法再加入、补码或发牌。")}</span>`;return;}
 if(room.archived){el.innerHTML=`<span class="turn-message">${ui("此房间已只读归档，复盘可查看/导出，不可继续发牌。")}</span>`;return;}
 if(busy){el.innerHTML=`<span class="turn-message">${aiThinking?ui("模型思考中"):ui("正在同步，请稍候…")}</span>`;return;}
 if(room.vote){renderVote(el);if(room.vote.eligible&&!room.vote.choice)requestAnimationFrame(fitTurn);return;}
 if(room.spectating){el.innerHTML=`<span class="turn-message">${ui("旁观时仅可查看公开牌面和行动。")}</span>`;return;}
 if(s.status!=='playing'){renderBetweenHands(el);return;}
 if(room.seats[room.viewer]?.standing&&s.turn===room.viewer){el.innerHTML=`<span class="turn-message">${ui("暂离中，正在处理本轮行动。")}</span>`;return;}
 if(room.aiPaused){el.innerHTML='<span class="turn-message">'+esc(ui(pauseReasons[room.aiPaused])||ui("模型异常"))+ui("。牌局未推进，未规则代打。")+(room.aiPaused==='quota'?ui("站内限额已取消，房主可直接重试。"):ui("重试可能产生 DeepSeek API 费用。"))+'</span>'+(room.isOwner?`<button id="retryAI">${ui("主动重试 API")}</button><button id="resumeRules">${ui("明确切换为规则AI继续")}</button>`:'');if($('retryAI'))$('retryAI').onclick=()=>post({type:'retry_ai',code:room.code,version:room.version});if($('resumeRules'))$('resumeRules').onclick=()=>post({type:'resume_rules',code:room.code,version:room.version});return;}
 if(room.seats[s.turn]?.kind==='bot'&&room.aiProvider==='deepseek'){
  el.innerHTML=`<span id="thinkingText" class="turn-message"></span>${room.isOwner&&room.aiPending?`<button class="quiet" id="stopWaiting" hidden>${ui("停止等待，改用规则 AI")}</button>`:''}`;
  if($('stopWaiting'))$('stopWaiting').onclick=()=>{
   queuedModel=null;
   post({type:'resume_rules',code:room.code,version:room.version,stopWaiting:true});
  };
  updateThinking();return;
 }
 if(s.turn!==room.viewer){el.innerHTML=room.seats[s.turn]?.kind==='dot'?`<span class="turn-message">${ui("轮到聊天 dot：回到聊天告诉我房间码")} `+esc(room.code)+`${ui("，请我行动。不会自动唤醒聊天。")}</span>`:`<span class="turn-message">${ui("等待其他玩家 · 超时或离线后自动过牌或弃牌。")}</span>`;return;}
 renderBetControls(el,key);
}
function confirmAllIn(send,key){
 const s=room.state,me=s.players[room.viewer];
 const dialog=$('allInDialog'),total=me.stack+me.bet;
 confirmKey=key;
 $('allInCards').innerHTML=cards(me.hole,false);
 $('allInInfo').textContent=ui("本次投入 ")+fmt(me.stack)+ui(" 码")+' · '+ui("本轮总额")+' '+fmt(total);
 $('allInNote').textContent=(s.legal.toCall>=me.stack?ui("跟注将用完剩余筹码。"):ui("确认后将投入全部剩余筹码。"))+ui("倒计时继续。");
 $('confirmAllIn').onclick=()=>{dialog.close();send();};
 dialog.showModal();updateClock();
}
// Move the viewport only when a new decision would otherwise start off-screen.
function fitTurn(){
 if(!room||busy||document.hidden||document.querySelector('dialog[open]')||$('chatPanel').contains(document.activeElement))return;
 const dock=$('decisionDock'),hero=$('hero');
 if(!dock.querySelector('.action-main,.run-choice')||$('raiseEditor')?.hidden===false)return;
 const box=dock.getBoundingClientRect(),cards=hero.getBoundingClientRect();
 if(box.bottom<=innerHeight-6||cards.top<=0||cards.top>innerHeight+120)return;
 const distance=Math.min(box.bottom-innerHeight+8,cards.top-4);
 if(distance>0)window.scrollBy({top:distance,behavior:'instant'});
}
function renderBetControls(el,key){
 const {code,version,state:s,viewer}=room,l=s.legal,me=s.players[viewer];
 const ctx={code,version,handNo:s.handNo,street:s.street};
 const draftKey=raiseDraftKey(room);
 const raiseText=l.toCall?ui("加注至"):ui("下注至");
 const regular=[['1/3',1/3],['1/2',.5],['2/3',2/3],['1',1]];
 const sizes=l.raise?regular.map(([label,f])=>({label,...potSize(s.pot,me.bet,l,f)})):[];
 const presets=sizes.filter((p,i)=>sizes.findIndex(other=>other.amount===p.amount)===i);
 const allInCall=l.call&&l.callAmount===me.stack;
 const targets=presets.map(p=>`<button data-pot-amount="${p.amount}" title="${ui("点选底池比例即提交。")} ${p.label} ${ui("底池 · 至")} ${fmt(p.amount)}"><span>${p.note||(p.label==='1'?ui("满池"):p.label+' '+ui("池"))}</span><b>${chips(p.amount)}</b></button>`).join('');
 el.innerHTML=`<div class="action-main">
  <button id="fold" class="fold" ${!l.fold?'disabled':''}>${ui("弃牌")}</button>
  ${l.check?`<button id="check" class="primary">${ui("过牌")}</button>`:`<button id="call" class="primary" ${!l.call?'disabled':''}>${allInCall?ui("全下跟注"):ui("跟注")} ${chips(l.callAmount)}</button>`}
  ${l.raise?`<button id="raiseOpen" aria-controls="raiseEditor" aria-expanded="false">${l.toCall?ui("加注"):ui("下注")}<span aria-hidden="true">＋</span></button>`:''}
  ${l.allin&&!allInCall?`<button id="allin" class="allin">${ui("全下")}</button>`:''}
 </div>
 ${l.raise?`<div class="pot-presets" style="--choices:${presets.length}">${targets}</div>
 <div id="raiseEditor" hidden>
  <div class="raise-control">
   <button id="raiseLess" aria-label="${ui("减少一个大盲")}">−</button>
   <label>${ui("本轮总额")} · ${fmt(l.minRaiseTo)}–${fmt(l.maxRaiseTo)}<input id="raiseAmount" aria-label="${ui("本轮下注总额")}" type="number" inputmode="numeric" min="${l.minRaiseTo}" max="${l.maxRaiseTo}" step="1"></label>
   <button id="raiseMore" aria-label="${ui("增加一个大盲")}">＋</button>
   <button id="raise">${raiseText}</button>
  </div>
  <input id="raiseSlider" aria-label="${ui("调整本轮总额")}" type="range" min="${l.minRaiseTo}" max="${l.maxRaiseTo}" step="1">
  <small id="raiseNote"></small>
 </div>`:''}`;
 const send=(type,amount)=>{
  const submit=()=>{
   if(key!==decisionKey(room)||busy||!remaining()){notice(ui("牌局已更新，请按当前可用按钮重新行动"));return;}
   return post({type:'action',...ctx,action:{type,...(amount!=null?{amount}:{})}});
  };
  const commitsStack=type==='allin'||type==='call'&&allInCall||type==='raise'&&amount===l.maxRaiseTo;
  if(commitsStack)confirmAllIn(submit,key);
  else submit();
 };
 for(const type of ['fold','check','call','allin'])if($(type))$(type).onclick=()=>send(type);
 requestAnimationFrame(fitTurn);
 if(!l.raise)return;
 const input=$('raiseAmount'),slider=$('raiseSlider'),button=$('raise'),editor=$('raiseEditor');
 input.dataset.decision=draftKey;
 if(raiseDraft?.key===draftKey&&raiseDraft.open){
  editor.hidden=false;$('raiseOpen').setAttribute('aria-expanded','true');
 }
 input.value=raiseDraft?.key===draftKey?raiseDraft.value:l.minRaiseTo;
 function update(){
  const n=input.valueAsNumber;
  const valid=Number.isSafeInteger(n)&&n>=l.minRaiseTo&&n<=l.maxRaiseTo;
  button.disabled=!valid;
  input.setAttribute('aria-invalid',String(!valid));
  if(valid)slider.value=n;
  $('raiseLess').disabled=valid&&n===l.minRaiseTo;
  $('raiseMore').disabled=valid&&n===l.maxRaiseTo;
  button.textContent=valid&&n===l.maxRaiseTo?ui("全下"):raiseText;
  $('raiseNote').textContent=valid?ui("再投 ")+fmt(n-me.bet)+ui(" 码")+' · '+ui("余下 ")+fmt(me.stack-(n-me.bet))+ui(" 码")+' · '+Number((n/s.bigBlind).toFixed(2))+' BB':ui("请输入合法的整数加注总额");
 }
 input.oninput=update;
 slider.oninput=()=>{input.value=slider.value;update();};
 for(const [id,step] of [['raiseLess',-1],['raiseMore',1]])$(id).onclick=()=>{
  const n=Number.isFinite(input.valueAsNumber)?input.valueAsNumber:l.minRaiseTo;
  input.value=Math.max(l.minRaiseTo,Math.min(l.maxRaiseTo,n+step*s.bigBlind));update();
 };
 $('raiseOpen').onclick=()=>{
  editor.hidden=!editor.hidden;
  $('raiseOpen').setAttribute('aria-expanded',String(!editor.hidden));
  if(!editor.hidden)editor.scrollIntoView({block:'nearest'});
 };
 button.onclick=()=>{if(!button.disabled)send('raise',input.valueAsNumber);};
 el.querySelectorAll('[data-pot-amount]').forEach(b=>b.onclick=()=>{
  const n=Number(b.dataset.potAmount);
  send(n===l.maxRaiseTo?'allin':'raise',n===l.maxRaiseTo?undefined:n);
 });
 update();
}
function trainingFoldSummary(result,players){
 if(result?.reason==='training_fold_split')return ui("训练弃牌：底池已均分给未弃牌 AI");
 if(result?.reason!=='training_fold_best')return '';
 if(result.pots?.length>1)return ui("训练弃牌，按当前牌力逐池结算");
 if(!result.winners?.length)return ui("训练弃牌，已退回未跟注筹码");
 const winners=result.winners;
 const names=winners.map(i=>players[i].name).join(locale==='en'?', ':'、');
 return winners.length===1?`${ui("训练弃牌：")}${names} ${ui("牌最大，获得底池")} ${result.pot}`:`${ui("训练弃牌：")}${names} ${ui("牌力并列，平分底池")} ${result.pot}`;
}

let bookmarks=[],profileTab='practice',statsLoad=0;
const signed=n=>(n>0?'+':'')+fmt(n);
const rate=(n,total)=>total?(n/total*100).toFixed(1)+'%':'—';
const netClass=n=>n>0?'gain':n<0?'loss':'';
let savedReports={},reportBusy=false,reportLoading=false;
function reportScope(){return $('reportMode').value+'-'+$('reportGroup').value+(locale==='en'?'-en':'');}
function drawReport(){
 const report=savedReports[reportScope()];
 const intro=$('reportIntro');
 intro.hidden=!report;
 intro.replaceChildren();
 $('makeReport').disabled=reportBusy||reportLoading;
 $('makeReport').textContent=reportBusy?ui("正在生成，失败最多重试 3 次…"):report?ui("更新牌风报告"):ui("生成牌风报告");
 if(!report){
  $('reportBody').innerHTML=reportLoading?'':`<div class="report-empty"><h3>${ui("这份报告会分析什么？")}</h3><p>${ui("先看你更像哪种选手，再结合入池、加注和翻后选择解释原因，最后给出一项练习和可回看的重点手牌。")}</p></div>`;
  return;
 }
 const f=report.facts,portrait=styleOverview(f);
 intro.innerHTML=`<div class="portrait-meta"><span>${portrait.tentative?ui("初步牌风倾向"):ui("你的牌手类型")}</span><small>${f.complete} ${ui("手有效样本")}</small></div>
  <h3>${esc(portrait.title)}</h3>
  <p>${esc(portrait.summary)}</p>
  <p class="portrait-facts">${esc(portrait.evidence)}</p>
  ${f.complete<30?`<small class="portrait-caution">${ui("样本少于 30 手，只反映这段时间的打法。")}</small>`:''}
  <details><summary>${ui("类型是怎么判断的？")}</summary>
   <p>${ui("主要看翻前主动入池的频率，以及这些手牌中有加注的比例。盲注不算主动投入，输赢不决定牌风。")}</p>
   <p>${ui("本报告将多人桌入池率低于 22% 视为偏紧，达到 38% 视为偏松。单挑桌相应为 45% 和 65%。混合样本按单挑占比调整，边界不清时只描述行动偏好。")}</p>
   <p>${ui("入池手牌中，至少 60% 有加注算偏主动，不超过三分之一算偏跟注。有效样本少于 8 手或主动入池不足 4 手时，只描述已观察到的习惯。这些分界仅供练习参考，不代表水平高低。")}</p>
  </details>`;

 const evidence=[
  [ui("主动入池"),rate(f.vpip,f.complete)],[ui("翻前加注"),rate(f.pfr,f.complete)],
  [ui("按钮位入池"),rate(f.buttonVPIP,f.buttonHands)],[ui("非按钮入池"),rate(f.otherVPIP,f.otherHands)],
  [ui("翻后面对下注弃牌"),rate(f.postFold,f.postFacing)],[ui("摊牌净赢"),rate(f.showdownWins,f.showdowns)]
 ];
 const labels={preflop:ui("翻前与位置"),postflop:ui("翻后主动性"),pressure:ui("面对下注与摊牌"),strength:ui("值得保留的习惯"),risk:ui("需要复核的风险"),drill:ui("下次练习")};
 $('reportBody').innerHTML=`<h3>${ui("教练观察")}</h3>
  <p>${esc(report.sections.style)}</p>
  <small>DeepSeek · ${new Date(report.generatedAt).toLocaleString(locale,{hour12:false})}<br>${ui("已结算")} ${f.hands} ${ui("手 · 行为样本")} ${f.complete} ${ui("手 · 排除自动行动")} ${handCount(f.automaticHands)}</small>
  <div class="metrics">${evidence.map(([name,value])=>`<div><small>${name}</small><strong>${value}</strong></div>`).join('')}</div>
  <p class="report-help">${ui("翻后共面对")} ${f.postFacing} ${ui("次下注，弃牌")} ${f.postFold} ${ui("次，跟注")} ${f.postCall} ${ui("次，加注")} ${f.postRaise} ${ui("次。摊牌")} ${f.showdowns} ${ui("手。")}</p>
  ${Object.entries(labels).map(([key,label])=>`<h3>${label}</h3><p>${esc(report.sections[key])}</p>`).join('')}
  ${report.review.length?`<h3>${ui("重点复盘")}</h3>${report.review.map((h,i)=>`<button class="session-row" data-recap="${i}"><b>${esc(h.code.slice(-4))} · ${handLabel(h.handNo)}</b><small>${signed(h.net)} ${ui("码")}</small><strong class="${netClass(h.bb)}">${signed(h.bb)} BB</strong>${ui("回看")}</button>`).join('')}`:''}
  <p class="report-help">${ui("自动操作和记录不全的手牌不用于牌风判断。分析来自汇总数据，重点手牌按大盲净变化选出，不能单凭输赢判定决策对错。")}</p>`;
 $('reportBody').querySelectorAll('[data-recap]').forEach(b=>b.onclick=async()=>{
  const ref=report.review[Number(b.dataset.recap)];
  try{
   const table=await api('GET',null,'?code='+encodeURIComponent(ref.code));
   if(!$('styleReport').open||report!==savedReports[reportScope()])return;
   const h=table.history.find(h=>h.handNo===ref.handNo);
   if(h)openReview(h,table.viewer,ref.code);
   else{ $('reportStatus').textContent=ui("这手已超出复盘保留范围。");$('styleReport').scrollTop=0; }
  }catch(e){$('reportStatus').textContent=e.message;}
 });
}
async function showReport(){
 $('reportMode').value=profileTab==='tournament'?'tournament':'practice';
 $('reportGroup').value=$('recordScope')?.value||'all';
 $('reportStatus').textContent='';
 $('styleReport').showModal();$('styleReport').scrollTop=0;
 if(reportBusy){drawReport();return;}
 reportLoading=true;drawReport();
 try{
  const x=await api('GET',null,'','/api/style-report');
  savedReports=x.reports;
  if(x.busy)$('reportStatus').textContent=ui("已有生成任务，请稍后重新打开。");
 }catch(e){$('reportStatus').textContent=e.message;}
 finally{reportLoading=false;drawReport();}
}
async function generateReport(){
 if(reportBusy||reportLoading)return;
 const mode=$('reportMode').value,group=$('reportGroup').value,scope=reportScope();
 reportBusy=true;$('reportStatus').textContent=ui("正在分析，关闭此窗口后仍可继续使用牌桌。");drawReport();
 try{
  const x=await api('POST',{mode,group,language:locale},'','/api/style-report');
  savedReports[scope]=x.report;
  if(scope===reportScope())$('reportStatus').textContent=x.cached?ui("分析数据未变，已复用上次报告。"):ui("报告已保存，仅本人可见。");
 }catch(e){if(scope===reportScope())$('reportStatus').textContent=e.message;}
 finally{
  reportBusy=false;drawReport();
  if(scope===reportScope())$('styleReport').scrollTop=0;
 }
}
function statsHTML(s){
 const metric=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
 const peak=Math.max(1,...s.recent.map(h=>Math.abs(h.net)));
 const graph=s.recent.map(h=>{
  const height=Math.max(2,Math.round(46*Math.abs(h.net)/peak));
  const text=`${h.code} · ${handLabel(h.handNo)} · ${signed(h.net)} ${ui("码")}`;
  return `<button data-hand-code="${esc(h.code)}" data-hand-no="${h.handNo}" title="${esc(text)}" aria-label="${ui("回看")} ${esc(text)}"><i class="${h.net<0?'negative':h.net>0?'positive':'flat'}" style="height:${height}%"></i></button>`;
 }).join('');
 return `${s.partial?`<p class="coverage">${ui("部分旧牌桌的早期记录已被裁剪。输赢和手数只统计可核实的牌，补码按整桌记录。")}</p>`:''}
  <div class="record-hero">
   <div><small>${ui("累计净筹码")}</small><strong class="${netClass(s.net)}">${s.hands?signed(s.net):'—'}</strong></div>
   <div><small>${ui("净赢手率")}</small><strong>${rate(s.wins,s.hands)}</strong></div>
  </div>
  ${s.hands?`<div class="outcome"><span>${ui("赢")} ${s.wins}</span><span>${ui("平")} ${s.ties}</span><span>${ui("输")} ${s.losses}</span></div>
   <div class="outcome-strip" aria-hidden="true"><i style="flex:${s.wins}"></i><i style="flex:${s.ties}"></i><i style="flex:${s.losses}"></i></div>`:
   `<p class="no-record">${ui("完成第一手后，这里会显示你的成绩和变化趋势。")}</p>`}
  <div class="metrics">
   ${metric(ui("已打桌数"),s.tables)}${metric(ui("已结算手数"),fmt(s.hands))}
   ${profileTab==='practice'?metric(ui("补码次数"),s.rebuys):metric(ui("冠军 / 完赛"),s.champion+' / '+s.finished)}
   ${metric(ui("最大单手净赢"),s.best?signed(s.best):'—')}${metric(ui("最大单手净亏"),s.worst?signed(s.worst):'—') }
   ${metric(ui("摊牌率"),rate(s.showdowns,s.hands))}
   ${metric(ui("入池率 VPIP"),rate(s.vpip,s.sample))}${metric(ui("翻前加注 PFR"),rate(s.pfr,s.sample))}${metric(ui("行动样本"),handCount(s.sample))}
  </div>
  <p class="fee-note">${ui("加时卡")} ${s.timeCards} ${ui("张 · 共扣")} ${fmt(s.timeCards*10)} ${ui("码，已从打牌净变化中剔除")}</p>
  ${graph?`<h3>${ui("最近")} ${s.recent.length} ${ui("手净变化")}</h3><small>${ui("点选柱形回看单手复盘")}</small><div class="trend">${graph}</div><div class="axis"><span>${ui("较早")}</span><span>${locale==='en'?'Latest':'最近'}</span></div>`:''}
  <details><summary>${ui("统计口径")}</summary><p>${ui("包含所有已加入的牌桌和归档，只计本人获发底牌并已结算的手牌。单手净变化大于 0 算赢，等于 0 算平。净筹码不含初始带入和补码，不同盲注直接按筹码数相加。BB/100 按每手的大盲折算，只使用已知盲注的手牌。摊牌率是未弃牌进入摊牌的比例。")}</p>
  <p>${ui("入池率指翻前自愿投入筹码的手数占比，盲注不算。翻前加注率只计主动提高下注额的手牌。两项都按有完整行动记录的发牌手统计。提前结束的锦标赛不计完赛。")}</p></details>
  ${s.rooms.length?`<h3>${ui("最近参与")}</h3>${s.rooms.map(t=>`<button class="session-row" data-session="${esc(t.code)}"><b>${esc(t.code)}</b><small>${handCount(t.hands)}</small><strong class="${netClass(t.net)}">${signed(t.net)}</strong>${ui("查看")}</button>`).join('')}`:''}`;
}
let bookmarkFetch=0;
async function loadBookmarks(){
 const seq=++bookmarkFetch,x=await playerApi('?part=bookmarks');
 if(seq!==bookmarkFetch)return;
 bookmarks=x.items;
 if(room)renderHistory();
}
async function showStats(tab){
 profileTab=tab;
 const seq=++statsLoad,body=$('accountBody');
 document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
 body.innerHTML=`<p class="no-record">${ui("正在读取个人记录…")}</p>`;
 try{
  if(tab==='stars'){
   await loadBookmarks();
   if(seq!==statsLoad)return;
   body.innerHTML=bookmarks.length?bookmarks.map((x,i)=>`<button class="saved-hand" data-star="${i}"><b>${esc(x.code)} · ${handLabel(x.hand)}</b><small>${esc(x.note||ui("查看复盘"))}</small></button>`).join(''):
    `<p class="no-record">${ui("在牌局复盘中收藏一手牌，可以把它和私人笔记留在这里。")}</p>`;
   body.querySelectorAll('[data-star]').forEach(b=>b.onclick=async()=>{
    try{
     const item=bookmarks[Number(b.dataset.star)];
     const data=await playerApi('?part=bookmark&code='+item.code+'&hand='+item.hand);
     if(seq===statsLoad&&$('account').open)openReview(data.hand,data.viewer,item.code);
    }catch(e){$('accountNote').textContent=e.message;}
   });
   return;
  }
  const rows=[];
  let after='';
  do{
   const page=await playerApi('?part=stats&after='+encodeURIComponent(after));
   if(seq!==statsLoad)return;
   rows.push(...page.tables);after=page.after;
  }while(after);
  body.innerHTML=`<div class="record-scope"><select id="recordScope" aria-label="${ui("对局类型")}"><option value="all">${ui("全部对局")}</option><option value="solo">${ui("单人对 AI")}</option><option value="friends">${ui("有真人对手")}</option><option value="dot">${ui("单人含聊天 dot")}</option></select><small id="bbRate"></small></div><div id="recordStats"></div>`;
  const scope=$('recordScope');
  scope.onchange=()=>{
   const summary=resultsFor(rows.filter(x=>scope.value==='all'||x.groupKind===scope.value),tab);
   $('bbRate').textContent=tab==='practice'&&summary.bbHands?`${(100*summary.bbNet/summary.bbHands).toFixed(1)} BB/100 · ${handCount(summary.bbHands)}`:'';
   $('recordStats').innerHTML=statsHTML(summary);
   body.querySelectorAll('[data-hand-code]').forEach(button=>button.onclick=async()=>{
    try{
     const {handCode,handNo}=button.dataset;
     const table=await api('GET',null,'?code='+encodeURIComponent(handCode));
     if(seq!==statsLoad||!$('account').open)return;
     const hand=table.history.find(h=>h.handNo===Number(handNo));
     if(hand)openReview(hand,table.viewer,handCode);
     else $('accountNote').textContent=ui("这手牌已超出复盘保留范围，战绩仍然保留。");
    }catch(e){if(!loggingOut)$('accountNote').textContent=e.message;}
   });
   body.querySelectorAll('[data-session]').forEach(b=>b.onclick=async()=>{
    try{
     const x=await api('GET',null,'?code='+encodeURIComponent(b.dataset.session));
     if(seq!==statsLoad)return;
     body.innerHTML=`<button class="quiet" id="backToStats">${ui("返回战绩")}</button><h3>${esc(x.code)} ${ui("· 近期复盘")}</h3>`+
      [...x.history].reverse().map(h=>`<button class="session-row" data-session-hand="${h.handNo}"><b>#${h.handNo}</b><span>${ui("底池")} ${fmt(h.result.pot||0)}</span><strong>${signed(h.result.net?.[x.viewer]||0)}</strong>${ui("复盘")}</button>`).join('');
     $('backToStats').onclick=()=>showStats(tab);
     body.querySelectorAll('[data-session-hand]').forEach(el=>el.onclick=()=>openReview(x.history.find(h=>h.handNo===Number(el.dataset.sessionHand)),x.viewer,x.code));
     $('account').scrollTop=0;
    }catch(e){if(!loggingOut)$('accountNote').textContent=e.message;}
   });
  };
  scope.onchange();
 }catch(e){if(seq===statsLoad)body.textContent=e.message;}
}
function showLedger(){
 const rows=ledgerRows(room),playing=room.state.status==='playing';
 const modes=[...new Set(rows.flatMap(x=>Object.keys(x.scores)))];
 const split=modes.length>1?`<h3>${ui("分玩法净胜分")}</h3><table><thead><tr><th>${ui("牌手")}</th>${modes.map(k=>`<th>${trackTitle(k)||ui("未分类")}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(x=>`<tr><td>${seatName(x.name,x.seat===room.viewer)}</td>${modes.map(k=>{
   const n=x.scores[k]?.points;
   return `<td class="${netClass(n)}">${n==null?'—':signed(n)}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table>`:'';
 $('ledgerBody').innerHTML=`<p>${room.tournament?ui("锦标赛按实际名次显示，未定名次标记为 —。"):ui("本桌按净胜分排序，带入含初始和补码。")}${playing?ui("本手尚未结算，按手前余额计算。"):''}</p>
  <table><thead><tr><th>${ui("玩家 / 名次")}</th><th>${ui("带入")}</th><th>${playing?ui("手前"):ui("余额")}</th><th>${ui("加时费")}</th><th>${ui("净胜分")}</th></tr></thead>
   <tbody>${rows.map(x=>`<tr><td>${x.rank?locale==='en'?'#'+x.rank:'第'+x.rank+'名':'—'} · ${seatLabel(x.seat+1)}<br><b>${seatName(x.name,x.seat===room.viewer)}</b></td><td>${fmt(x.buyIn)}${room.tournament?'':`<small>${ui("补")} ${x.rebuyCount} ${ui("次")}</small>`}</td><td>${fmt(x.balance)}${x.reserved?`<small>${ui("预留 ")}${fmt(x.reserved)}</small>`:''}</td><td>${x.fees?`−${fmt(x.fees)}`:'0'}</td><td class="${netClass(x.net)}">${signed(x.net)}${room.side?`<small>${gameTitle(room.side.kind)} ${signed(x.sideNet)}</small>`:''}</td></tr>`).join('')}</tbody>
  </table>${split}${room.side?`<p>${ui("余额包含预留，净额包含已结算的附加玩法。")}</p>`:''}<p class="fee-note">${ui("净胜分 = 余额 + 加时费 − 带入。加时费已从余额扣除，不进入底池。")}</p><button id="downloadLedger" class="quiet">${ui("导出本桌战绩")}</button>`;
 $('downloadLedger').onclick=()=>downloadJSON({room:room.code,handNo:room.state.handNo,beforeSettlement:playing,players:rows},'ledger-'+room.code);
 if(!$('ledger').open)$('ledger').showModal();
}
function downloadJSON(data,name){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
 a.download=name+'.json';a.click();URL.revokeObjectURL(a.href);
}
let chatTimer=null,chatRequest=0,chatRetry=null,chatRevision='',chatLast=null,chatUnread=0,muted=false;
function chatVisible(){
 const rect=chatPanel.getBoundingClientRect();
 return !document.hidden&&rect.width>0&&rect.top<innerHeight&&rect.bottom>0;
}
function countUnread(n){
 chatUnread=muted?0:Math.min(100,n);
 $('unread').hidden=!chatUnread;
 $('unread').textContent=chatUnread>99?'99+':String(chatUnread);
}
function dockChat(){
 $('chatBtn').hidden=!profile;
 configureChat();
 if(!profile||$('chatDialog').open)return;
 const slot=room?$('chatSlot'):$('lobbyChat');
 if(slot&&chatPanel.parentNode!==slot){
  slot.append(chatPanel);
  $('messages').scrollTop=$('messages').scrollHeight;
  if(chatVisible())countUnread(0);
 }
}
let lastMessages=null;
function renderMessages(messages){
 lastMessages=messages;
 const box=$('messages'),bottom=box.scrollHeight-box.scrollTop-box.clientHeight<28;
 let incoming=0,mine=false;
 const entries=messages.map(m=>{
  if(chatLast!==null&&m.id>chatLast&&m.body){
   if(m.mine)mine=true;else incoming++;
  }
  const entry=document.createElement('div');
  entry.className=m.mine?'line mine':'line';
  const author=document.createElement('small'),text=document.createElement('div');
  author.textContent=`${m.nickname}${m.mine?ui(" · 你"):''}　${new Date(m.sentAt).toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'})}`;
  if(m.mine&&m.body){
   const undo=document.createElement('button');undo.className='undo';undo.textContent=ui("撤回");
   undo.setAttribute('aria-label',ui("撤回消息 ")+m.body.slice(0,12));
   undo.onclick=async()=>{
    undo.disabled=true;
    try{await playerApi('',{type:'withdraw',id:m.id});await pollChat();}
    catch(e){undo.disabled=false;$('chatNote').textContent=e.message;}
   };
   author.prepend(undo);
  }
  text.textContent=m.body||ui("消息已撤回");
  if(!m.body)text.className='withdrawn';
  entry.append(author,text);return entry;
 });
 box.replaceChildren(...entries);
 if(!entries.length)box.innerHTML=`<p>${ui("还没有消息，来打个招呼吧。")}</p>`;
 chatLast=messages.at(-1)?.id||0;
 if(!chatVisible())countUnread(chatUnread+incoming);else countUnread(0);
 if(bottom||mine||!chatVisible())box.scrollTop=box.scrollHeight;
}
async function pollChat(){
 if(loggingOut||!profile)return;
 clearTimeout(chatTimer);
 const seq=++chatRequest;
 try{
  const data=await playerApi('?part=chat&revision='+encodeURIComponent(chatRevision));
  if(seq!==chatRequest||loggingOut)return;
  if(data.messages)renderMessages(data.messages);
  else if(chatUnread&&chatVisible())countUnread(0);
  chatRevision=data.revision;
  if($('chatNote').dataset.offline){$('chatNote').textContent='';delete $('chatNote').dataset.offline;}
 }catch(e){
  if(seq!==chatRequest||loggingOut)return;
  $('chatNote').textContent=ui("聊天连接中断，正在重试");$('chatNote').dataset.offline='1';
 }finally{
  if(seq===chatRequest&&!loggingOut&&!document.hidden)chatTimer=setTimeout(pollChat,2500);
 }
}
async function sendChat(event){
 event.preventDefault();
 const field=$('messageInput'),body=field.value.trim();
 if(!profile||$('sendChat').disabled)return;
 if(!body||[...body].length>200){$('chatNote').textContent=ui("请输入 1–200 个字符");return;}
 if(chatRetry?.body!==body)chatRetry={type:'chat',body,requestId:crypto.randomUUID()};
 $('sendChat').disabled=true;
 try{
  await playerApi('',chatRetry);
  chatRetry=null;
  if(field.value.trim()===body)field.value='';
  $('chatNote').textContent='';field.focus();pollChat();
 }catch(e){if(!loggingOut)$('chatNote').textContent=e.message;}
 finally{if(!loggingOut)$('sendChat').disabled=false;}
}
function reviewEvidence(d){
 if(!d.estimate)return '';
 const [n,share,price,options]=d.estimate;
 const pct=x=>(x*100).toFixed(1)+'%';
 const choices=options.filter(r=>r[1]!=null).map(([total,called,needed])=>
  '<li>'+ui("加至")+' '+fmt(total)+' · '+ui("被跟注时估值")+' '+signed(called)+(needed!=null?' · '+ui("纯诈唬所需弃牌率")+' '+pct(needed):'')+'</li>').join('');
 return `<details class="review-evidence"><summary>${ui("估算权益")} ${pct(share)} · ${d.mode?trackTitle(d.mode)+' ':''}${d.global?'G':'V'}${d.policy}</summary>
 <small>${n===990?ui("已遍历 990 种对手底牌组合"):ui("模拟发牌次数")+' '+n}${price!=null?' · '+ui("跟注占比 ")+pct(price):''}</small>
 ${choices?'<ul>'+choices+'</ul>':''}
 <small>${ui("按当时可见信息估算，含平分底池权益。被跟注估值按下注价格估计对方跟注范围，假设之后过牌到底，不计附加玩法。")}</small></details>`;
}
function renderHistory(){
 const hs=room?.history||[];
 $('export').disabled=!hs.length;
 const empty=room.closed?ui("这张牌桌没有已完成的手牌。"):ui("完成第一手后，在这里查看底牌、行动和底池分配。");
 const filter=$('historyFilter').value;
 const filtered=hs.filter(h=>{
  const net=h.result.net?.[room.viewer]||0;
  if(filter==='win')return net>0;
  if(filter==='loss')return net<0;
  if(filter==='showdown')return h.result.reason==='showdown';
  if(filter==='star')return bookmarks.some(x=>x.code===room.code&&x.hand===h.handNo);
  return true;
 }).reverse();
 if($('historySort').value==='big')filtered.sort((a,b)=>b.result.pot-a.result.pot);
 $('history').innerHTML=filtered.length?filtered.map(h=>{
  const net=h.result.net?.[room.viewer]||0;
  const reason=h.result.reason==='training_fold_best'?ui("训练弃牌比牌"):h.result.reason==='training_fold_split'?ui("训练弃牌均分"):h.result.reason==='fold'?ui("弃牌收池"):ui("摊牌结算");
  return `<button class="history-row" data-hand="${h.handNo}"><b>${bookmarks.some(x=>x.code===room.code&&x.hand===h.handNo)?icon('star'):''}#${h.handNo}</b><span class="history-cards">${h.players[room.viewer]?.hole.map(c=>`<b class="${[1,2].includes(Math.floor(c/13))?'red-pip':''}">${ranks[c%13]}${suits[Math.floor(c/13)]}</b>`).join('')||'—'}<small>${reason}</small></span><span>${ui("底池")} ${fmt(h.result.pot||0)}</span>
    <span class="date-col">${new Date(h.time).toLocaleString(locale,{hour12:false})}</span>
    <strong class="${net>0?'gain':net<0?'loss':''}">${net>0?'+':''}${fmt(net)}</strong></button>`;
 }).join(''):`<div class="empty-history">${icon('cards')}${hs.length?ui("没有符合筛选条件的手牌"):empty}</div>`;
 document.querySelectorAll('#history button[data-hand]').forEach(b=>b.onclick=()=>review(Number(b.dataset.hand)));
}
function review(n){
 const h=room?.history.find(h=>h.handNo===n);if(!h)return;
 openReview(h,room.viewer,room.code);
}
// Before the chosen decision, show the viewer's own cards and only the board dealt at that point.
function replayFrame(h,viewer,index){
 const a=h.publicActions[index],me=h.players[viewer];
 const count={preflop:0,flop:3,turn:4,river:5}[a.street];
 const board=h.board.slice(0,count),last=h.publicActions[index-1];
 const previous=last?`${seatName(h.players[last.seat].name,last.seat===viewer)} · ${esc(actionLabel(last,fmt))}`:ui("盲注已投入");
 const name=seatName(h.players[a.seat].name,a.seat===viewer);
 return `<div class="review-summary"><b>${handLabel(h.handNo)} · ${ui(streets[a.street])}</b><strong>${ui("行动前底池")} ${fmt(a.potBefore)}</strong></div>
  <div class="replay-felt">
   <div class="replay-board">${cards(board,false)}${Array(5-board.length).fill('<span class="card empty-card" aria-hidden="true"></span>').join('')}</div>
   <div class="replay-pocket">${me?.hole.length===2?cards(me.hole,false):ui("本手未入局")}</div>
   <span>${esc(handStrength(me?.hole,board))}</span>
  </div>
  <div class="replay-previous">${ui("上一步")} · ${previous}</div>
  <div class="replay-turn"><b>${a.seat===viewer?ui("当时轮到你"):ui("等待行动")+' · '+name}</b><span>${index+1} / ${h.publicActions.length}</span></div>`;
}
function openReplay(h,viewer,onEnd){
 const actions=h.publicActions;
 let index=0;
 $('reviewContent').innerHTML=`<div id="replayFrame" aria-live="polite"></div>
  <input id="replaySeek" type="range" min="0" max="${actions.length-1}" step="1" value="0" aria-label="${ui("选择行动")}">
  <div class="replay-buttons">
   <button id="stepBack" class="quiet">${ui("上一步")}</button>
   <button id="stepMine" class="quiet">${ui("我的下一步")}</button>
   <button id="stepForward" class="primary"></button>
  </div>`;
 const seek=$('replaySeek'),forward=$('stepForward'),mine=$('stepMine'),back=$('stepBack');
 function draw(i){
  if(i>=actions.length){onEnd();return;}
  index=i;seek.value=String(i);
  $('replayFrame').innerHTML=replayFrame(h,viewer,i);
  const next=actions.findIndex((a,j)=>j>i&&a.seat===viewer);
  mine.disabled=next===-1;mine.onclick=()=>draw(next);
  back.disabled=i===0;
  forward.textContent=i+1===actions.length?ui("看结算"):ui("下一步");
 }
 seek.oninput=()=>draw(seek.valueAsNumber);
 back.onclick=()=>draw(index-1);
 forward.onclick=()=>draw(index+1);
 draw(0);
}
function openReview(h,viewer,code){
 const player=h.players[viewer],stage=$('stageControls'),box=$('bookmarkBox');
 const dealtBeforeShowdown=h.result.runout?.shared??h.board.length;
 const rounds=['preflop','flop','turn','river'].slice(0,dealtBeforeShowdown<3?1:dealtBeforeShowdown-1);
 const canStep=h.historyComplete&&Array.isArray(h.publicActions);
 const star=bookmarks.find(x=>x.code===code&&x.hand===h.handNo);
 const replay=canStep&&h.publicActions.length>0&&h.publicActions.every(a=>Number.isFinite(a.potBefore)&&h.players[a.seat])?`<button data-round="replay" aria-pressed="false">${ui("逐步回放")}</button>`:'';
 stage.innerHTML=canStep?`<div class="account-tabs">${replay}${[...rounds,'result'].map(key=>`<button data-round="${key}" aria-pressed="${key==='result'}">${ui(streets[key])||ui("结算")}</button>`).join('')}</div>`:`<small>${ui("这手的行动记录不完整，仅显示结算复盘。")}</small>`;
 const controls=document.querySelectorAll('[data-round]');
 controls.forEach(button=>button.onclick=()=>{
  const key=button.dataset.round;
  controls.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  box.hidden=key!=='result';
  $('review').scrollTop=0;
  if(key==='replay'){openReplay(h,viewer,()=>stage.querySelector('[data-round="result"]').click());return;}
  if(key==='result'){showResult(h,viewer);return;}
  const actions=h.publicActions.filter(a=>a.street===key);
  $('reviewContent').innerHTML=`<h3>${handLabel(h.handNo)} · ${ui(streets[key])}</h3>
   <p>${ui("你的底牌")}</p><div class="review-cards">${player.hole.length?cards(player.hole):ui("本手未入局")}</div>
   ${key==='preflop'?'':`<p>${ui("公共牌")}</p><div class="review-cards">${cards(h.board.slice(0,rounds.indexOf(key)+2),false)}</div>`}
   <h3>${ui("本轮行动")}</h3>
   ${actions.length?timelineHTML({players:h.players,publicActions:actions},fmt):''}
   ${actions.length?'':`<p>${ui("本轮无人行动。")}</p>`}`;
 });
 showResult(h,viewer);
 box.hidden=false;
 box.innerHTML=`<label>${ui("私人笔记")}<input id="handNote" value="${esc(star?.note||'')}" placeholder="${ui("给这手牌留个复盘要点")}"></label>
  <div><button id="saveStar" class="primary">${icon('star')}${star?ui("保存笔记"):ui("收藏这手牌")}</button><button class="quiet" id="removeStar" ${star?'':'hidden'}>${ui("取消收藏")}</button></div><small id="starStatus" role="status"></small>`;
 const save=async remove=>{
  const target=$('starStatus'),input=$('handNote'),buttons=[$('saveStar'),$('removeStar')];
  buttons.forEach(b=>b.disabled=true);
  try{
   const note=input.value.trim();
   await playerApi('',{type:remove?'unstar':'star',code,hand:h.handNo,note});
   bookmarkFetch++;
   bookmarks=bookmarks.filter(x=>x.code!==code||x.hand!==h.handNo);
   if(!remove)bookmarks.unshift({code,hand:h.handNo,note});
   buttons[0].textContent=remove?ui("收藏这手牌"):ui("保存笔记");buttons[1].hidden=remove;
   target.textContent=remove?ui("已移出收藏"):ui("已保存，仅本人可见");
   if(room)renderHistory();
   if($('account').open&&profileTab==='stars')showStats('stars');
  }catch(e){target.textContent=e.message;}
  finally{buttons.forEach(b=>b.disabled=false);}
 };
 $('saveStar').onclick=()=>save(false);
 $('removeStar').onclick=()=>save(true);
 if(!$('review').open)$('review').showModal();
 $('review').scrollTop=0;
}
function showResult(h,viewer){
 const result=h.result,training=result.reason==='training_fold_best';
 const sideNet=result.side?.net[viewer]??0,handNet=result.net?.[viewer]??0,fee=h.timeCosts?.[viewer]??0;
 const reason=training?esc(trainingFoldSummary(result,h.players)):result.reason==='training_fold_split'?ui("训练弃牌结束，现有底池均分给未弃牌AI（非标准规则）"):result.reason==='fold'?ui("弃牌结束"):ui("摊牌结算");
 $('reviewContent').innerHTML=`
 <div class="review-summary"><h3>${handLabel(h.handNo)}</h3><b>${ui("底池")} ${fmt(result.pot||0)}</b></div>
 <p>${h.tournamentLevel?ui("锦标赛第 ")+h.tournamentLevel+ui(" 级 · "):''}${h.blinds?ui("盲注 ")+h.blinds.small+'/'+h.blinds.big+' · ':''}${reason}</p>
 ${h.players[viewer]?.hole.length?`<div class="net-details">
  <span>${ui("牌局净额")} <b>${signed(handNet-sideNet)}</b></span>
  ${result.side?`<span>${gameTitle(result.side.kind)} <b>${signed(sideNet)}</b></span>`:''}
  ${fee?`<span>${ui("加时费")} <b>−${fmt(fee)}</b></span>`:''}
  <strong>${ui("合计净变动")} ${signed(handNet-fee)}</strong></div>`:''}
 ${result.side?`<p class="side-review">${gameTitle(result.side.kind)} · ${esc(sideRecap(result.side,h.players))}</p>`:''}
 ${result.runout?`<p>${voteSummary(result.runout)}</p>`:''}
 ${result.runout?.count===2?`<div class="two-runs">${runBoards(h)}</div>`:h.board.length?`<div class="review-cards">${cards(h.board,false)}</div>`:''}
 ${h.trainingReveal?`<p>${ui("训练复盘向房主展示 AI 底牌。未公开的真人和聊天 dot 底牌仍然保密。")}</p>`:''}
 <div class="review-seats">${h.players.map((p,i)=>{
  const net=result.net?.[i]??0;
  return `<div><b>${seatName(p.name,i===viewer)}${p.shown?`<small class="reveal-status">${ui("已亮两张")}</small>`:''}</b><div class="review-hand"><div class="review-cards">${cards(p.hole)}</div>
    ${!p.folded&&result.runout?.count!==2?`<small>${esc(handStrength(p.hole,h.board))}</small>`:''}</div>
   <strong class="${net>0?'gain':net<0?'loss':''}">${net>0?'+':''}${fmt(net)}${result.side?.net[i]?`<small>${gameTitle(result.side.kind)} ${signed(result.side.net[i])}</small>`:''}${h.timeCosts?.[i]?`<small>${ui("另扣加时费")} ${h.timeCosts[i]}</small>`:''}</strong></div>`;
 }).join('')}</div>
 <h3>${ui("底池分配")}</h3>
 <p>${result.runout?.count===2?result.payouts.flatMap((n,i)=>n?[esc(h.players[i].name)+' +'+fmt(n)]:[]).join(' · '):(result.pots||[]).map((p,i)=>`${training&&result.pots.length===1?ui("训练底池"):result.reason==='training_fold_split'?ui("训练均分池"):i===0?ui("主池"):ui("边池")+i} ${fmt(p.amount)} · ${(p.winners||[]).map(n=>esc(h.players[n]?.name)+(training?(locale==='en'?' (':'（')+(p.payouts?.[n]??result.payouts[n]??0)+(locale==='en'?')':'）'):p.payouts?.[n]?' +'+fmt(p.payouts[n]):'')).join(locale==='en'?', ':'、')}`).join('<br>')}</p>
 <h3>${ui("行动顺序")}</h3><ol>${h.log.map(x=>`<li>${esc(handLog(x,h.players))}</li>`).join('')}</ol>
 <h3>${ui("AI 行动说明")}</h3>
 ${h.aiDecisions?.length?h.aiDecisions.map(d=>`<p><b>${ui("座位")} ${d.seat+1} · ${esc(ui(streets[d.street])||d.street)} · ${esc(ui(({fold:'弃牌',check:'过牌',call:'跟注',raise:'加注',allin:'全下'})[d.action.type]||d.action.type))}${d.action.amount!=null?ui(" 至 ")+d.action.amount:''}</b><br>${esc(decisionText(d.explanation))}<br><small>${esc(ui(d.disclaimer))} · ${esc(d.model||ui("规则 AI"))}${d.attempts?` · ${ui("尝试 ")}${d.attempts} · ${(d.elapsedMs/1000).toFixed(1)}s`:''}${d.promptVersion?' · '+esc(d.promptVersion):''}${d.invalidStage?ui(" · 诊断：")+esc(d.invalidStage):''}</small></p>${reviewEvidence(d)}`).join(''):`<p>${ui("此手未记录 AI 行动说明。")}</p>`}`;
}
function toggleTools(open){
 $('tableTools').hidden=!open;
 $('tableToggle').setAttribute('aria-expanded',String(open));
}
$('closeReview').onclick=()=>$('review').close();
$('tableToggle').onclick=()=>toggleTools($('tableTools').hidden);
$('bbToggle').onclick=()=>{
 showBB=!showBB;
 try{localStorage.setItem('river-display-bb',showBB?'1':'0');}catch{}
 render(true);notice(showBB?ui("按大盲显示，输入仍用筹码"):ui("按筹码显示"));
};
$('agentButton').onclick=()=>{
 if(!room?.agent)return;
 $('agentDialog').showModal();renderAgent();$('agentDialog').scrollTop=0;
};
$('actionHistory').onclick=()=>openTimeline(null);
$('hero').onclick=()=>openTimeline(room.viewer);
$('jumpTurn').onclick=()=>{
 for(const dialog of [...document.querySelectorAll('dialog[open]')].reverse())dialog.close();
 $('decisionDock').scrollIntoView({block:'nearest'});
 $('jumpTurn').hidden=true;
};
$('cancelAllIn').onclick=()=>$('allInDialog').close();
$('cancelEnd').onclick=()=>$('closeDialog').close();
$('helpBtn').onclick=()=>{$('help').showModal();$('help').scrollTop=0;};
$('reset').onclick=()=>{
 activeCode='';room=null;clearTimeout(poll);notice('');
 render();loadRooms();window.scrollTo(0,0);
};
$('myProfile').onclick=()=>{
 displayAccount();$('accountNote').textContent='';$('renameForm').hidden=true;
 $('account').showModal();$('account').scrollTop=0;
 showStats(room?.tournament?'tournament':'practice');
};
$('account').onclose=()=>statsLoad++;
$('editProfile').onclick=()=>{
 $('renameForm').hidden=!$('renameForm').hidden;
 $('newName').value=profile.nickname;
 if(!$('renameForm').hidden)$('newName').focus();
};
$('renameForm').onsubmit=async e=>{
 e.preventDefault();const btn=e.currentTarget.querySelector('button');btn.disabled=true;
 try{
  const x=await playerApi('',{type:'rename',version:profile.updatedAt,nickname:$('newName').value});
  profile=x.profile;displayAccount();$('renameForm').hidden=true;
  if(!room)scoreboard.refresh();
  $('accountNote').textContent=ui("昵称已保存。已有牌桌从下一手起更新。");
 }catch(err){if(!loggingOut)$('accountNote').textContent=err.message;}
 finally{btn.disabled=false;}
};
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showStats(b.dataset.tab));
$('historyFilter').onchange=$('historySort').onchange=renderHistory;
$('ledgerBtn').onclick=showLedger;
$('invite').onclick=async()=>{
 const link=location.origin+'/poker/#join='+room.code;
 try{await navigator.clipboard.writeText(link);notice(ui("邀请链接已复制，发给朋友即可"));}
 catch{notice(ui("复制失败，可分享房间码 ")+room.code);}
};
const chatPanel=$('chatPanel');
let settingAuto=false;
async function setStanding(enabled,handNo){
 if(!room||$('standBtn').disabled)return;
 const code=room.code;
 $('standBtn').disabled=true;
 try{
  const x=await api('POST',{type:'stand',code,handNo,enabled,requestId:crypto.randomUUID()});
  if(room?.code===code&&x.version>=room.version){
   room=x;clockOffset=x.serverNow-Date.now();render();schedule();
   notice(enabled?ui("已起身，座位保留"):ui("已回座"));
  }
 }catch(err){notice(err.message);if(room?.code===code)await refresh();}
 finally{$('standBtn').disabled=false;}
}
$('standBtn').onclick=()=>{
 const {state,viewer,seats,tournament}=room;
 if(seats[viewer].standing){setStanding(false,state.handNo);return;}
 const me=state.players[viewer];
 if(state.status==='playing'&&!me.folded&&me.stack){
  $('standHelp').textContent=ui("本手还没结束。起身后轮到你时，能过牌就自动过牌，否则会弃牌。")+
   (tournament?ui("锦标赛会继续扣盲。"):ui("后续发牌将跳过你，座位和余码会保留。"));
  $('confirmStand').onclick=()=>{$('standDialog').close();setStanding(true,state.handNo);};
  $('standDialog').showModal();
 }else setStanding(true,state.handNo);
};
$('cancelStand').onclick=()=>$('standDialog').close();
$('autoCheckFold').onchange=async e=>{
 if(!room||settingAuto)return;
 const {code,state}=room,enabled=e.target.checked;
 settingAuto=true;$('autoCheckFold').disabled=true;
 try{
  const x=await api('POST',{type:'auto',code,handNo:state.handNo,enabled,requestId:crypto.randomUUID()});
  if(room?.code===code&&x.version>=room.version){
   room=x;clockOffset=x.serverNow-Date.now();render();schedule();
  }
 }catch(err){notice(err.message);if(room?.code===code)await refresh();}
 finally{
  settingAuto=false;$('autoCheckFold').disabled=false;$('autoCheckFold').checked=!!room?.autoCheckFold;
 }
};
$('blindBtn').onclick=changeBlinds;
$('addTime').onclick=()=>{
 if(!room||busy||!remaining())return;
 post({type:'time_card',code:room.code,version:room.version,handNo:room.state.handNo,street:room.state.street});
};
setInterval(()=>{if(room&&!document.hidden){updateClock();updateNextDeal();}},240);
// Keep presence separate from action polling. A heartbeat must never trigger an AI turn.
let heartbeatPending=false;
async function heartbeat(){
 if(heartbeatPending||!room||room.archived||loggingOut)return;
 heartbeatPending=true;
 try{await api('POST',{type:'heartbeat',code:room.code,requestId:crypto.randomUUID()});}
 catch{} // The next heartbeat or foreground sync recovers transient failures.
 finally{heartbeatPending=false;}
}
setInterval(()=>{if(busy||document.hidden)heartbeat();},10000);
$('reportBtn').onclick=showReport;
$('makeReport').onclick=generateReport;
$('reportMode').onchange=$('reportGroup').onchange=()=>{$('reportStatus').textContent='';drawReport();};
$('muteChat').onclick=()=>{
 muted=!muted;
 $('messages').setAttribute('aria-live',muted?'off':'polite');
 $('muteChat').textContent=muted?ui("已静音"):ui("免打扰");
 $('muteChat').setAttribute('aria-pressed',String(muted));countUnread(0);
};
$('chatBtn').onclick=()=>{
 if(chatCollapsed&&window.matchMedia('(min-width:1060px)').matches){
  chatCollapsed=false;dockChat();countUnread(0);chatPanel.scrollIntoView({block:'nearest'});
 }else expandChat(window.matchMedia('(min-width:1060px)').matches);
};
$('chatDialog').onclose=()=>{dockChat();updateClock();};
$('resizeChat').onclick=()=>{
 if(!$('chatDialog').open){expandChat(true);return;}
 if(window.matchMedia('(min-width:1060px)').matches){$('chatDialog').close();return;}
 $('chatDialog').classList.toggle('large');configureChat();
};
$('hideChat').onclick=()=>{
 chatCollapsed=true;
 if($('chatDialog').open)$('chatDialog').close();else dockChat();
};
$('chatTurn').onclick=()=>$('chatDialog').close();
$('chatForm').onsubmit=sendChat;
window.addEventListener('resize',()=>{if(room)requestAnimationFrame(fitTurn);});
window.addEventListener('online',async()=>{
 if(activeCode&&!document.hidden&&!busy&&!loggingOut){await refresh();schedule();}
});
const careers=initCareers({api,styles});
const scoreboard=initScores({playerApi,esc,icon,signed,netClass});
document.addEventListener('click',event=>{
 if(!profile||!event.target.closest('[data-open-careers]'))return;
 const style=room?.seats.find(x=>x.kind==='bot')?.style||document.querySelector('.bot-style')?.value;
 const seats=Number($('humanCount')?.value||1)+Number($('botCount')?.value||1)+Number(!!$('dotSeat')?.checked);
 const kind=$('sideGame')?.value;
 const draft=gameMode==='tournament'?'tournament':kind&&kind!=='none'?kind:seats>2?'multi':'headsUp';
 careers.open(style,room?.strategyMode||draft);
});
document.addEventListener('visibilitychange',async()=>{
 if(document.hidden){clearTimeout(chatTimer);clearTimeout(poll);heartbeat();return;}
 if(!loggingOut){
  await checkIdentity();
  if(room&&!busy&&!loggingOut){await refresh();schedule();}
  if(!room&&profile&&!loggingOut)scoreboard.refresh();
  if(profile&&!loggingOut){if(chatVisible())countUnread(0);pollChat();}
 }
});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
window.addEventListener('hashchange',()=>{
 if(/^#join=[A-Z2-9]{10}$/i.test(location.hash))location.reload();
});
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-logout]');
 if(el){e.preventDefault();const out=el.href;clearSession();window.top.location.href=out;}
});
$('export').onclick=()=>{
 if(!room?.history.length){notice(ui("还没有可导出的已完成牌局"));return;}
 const data={room:room.code,exportedAt:new Date().toISOString(),initialStack:room.initialStack,history:room.history};
 if(!room.tournament)data.rebuys=room.seats.map(({name,rebuyCount})=>({name,rebuyCount}));
 downloadJSON(data,'poker-'+room.code);
};
function redrawLanguage(){
 careers.render();
 displayAccount();
 $('muteChat').textContent=muted?ui("已静音"):ui("免打扰");
 if(lastMessages)renderMessages(lastMessages);
 if(room){render(true);return;}
 if(!signedIn){lobby();return;}
 if($('nickname')){
  const draft=$('nickname').value;
  registration();$('nickname').value=draft;return;
 }
 if(!profile||!$('botCount'))return;
 const mode=gameMode,archive=$('myRooms').querySelector('details')?.open;
 const fields=['sideGame','unitBB','initialStack','humanCount','botCount','blind','customSmall','customBig','lobbyModel','joinCode'];
 const drafts=fields.map(id=>$(id).value),dot=$('dotSeat').checked;
 const bots=[...document.querySelectorAll('.bot-style')].map(el=>el.value);
 $('chatSlot').append(chatPanel);
 lobby();
 scoreboard.refresh();
 document.querySelector(`[data-mode="${mode}"]`).click();
 fields.forEach((id,i)=>$(id).value=drafts[i]);
 $('dotSeat').checked=dot;
 fillBotStyles();
 document.querySelectorAll('.bot-style').forEach((el,i)=>el.value=bots[i]);
 $('lobbyModel').onchange();updateStackHint();
 const details=$('myRooms').querySelector('details');
 if(details&&archive)details.open=true;
}
bindLanguage($('languageToggle'),redrawLanguage);
render();bootstrap();
