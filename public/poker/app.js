import {ui,locale,bindLanguage,handLog,decisionText} from './i18n.js';
import {requestJSON} from './transport.js';
import {resultsFor,ledgerRows,styleOverview} from './summary.js';
import {seatActionsHTML} from './seat-actions.js';
import {potSize,decisionKey} from './bet-sizing.js';
const $=id=>document.getElementById(id),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const styles={expert:'读人调整 · 针对弱点',lag:'松凶 · 隔离与半诈唬',tag:'紧凶 · 强牌建池',gto:'均衡思路 · 范围对抗',tight:'紧手 · 防守反击',balanced:'全面型 · 攻守平衡',loose:'松手 · 后位薄价值',aggro:'激进 · 大注施压'},streets={preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌',showdown:'摊牌'};
const pauseReasons={quota:'此牌局此前因站内限额暂停',timeout:'模型请求超时',unavailable:'模型服务不可用',invalid:'模型回复无效',expired:'模型请求等待超时',context_limit:'完整上下文过大或模型拒绝请求'};
let room=null,busy=false,activeCode='',poll=null,rooms=[],archivedRooms=[],signedIn=true,pendingMutation=null;
let actionKey=null,raiseDraft=null,lobbyModels=[];
const startingStyles=['expert','lag','tag','gto','balanced'];
function modelOptions(models){
 const unavailable=models.length?'':`<option value="" selected disabled>${ui("模型列表暂不可用")}</option>`;
 return unavailable+models.map(m=>`<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('')+`<option value="rules">${ui("本地规则 AI")}</option>`;
}
function modelChoice(value){
 return value==='rules'?{aiProvider:'rules'}:{aiProvider:'deepseek',aiModel:value};
}
function roomModelLabel(r){
 if(r.aiProvider!=='deepseek')return ui("规则 AI");
 return r.aiModels?.find(m=>m.id===r.aiModel)?.label||r.aiModel||'DeepSeek';
}
function renderRoomModel(){
 const container=$('roomModelSettings'),select=$('roomModel');
 container.hidden=!(room?.isOwner&&!room.archived&&room.seats.some(s=>s.kind==='bot')&&room.state.status!=='playing'&&room.tournament?.status!=='complete');
 if(container.hidden)return;
 const options=modelOptions(room.aiModels||lobbyModels);
 if(select.dataset.options!==options){select.innerHTML=options;select.dataset.options=options;}
 const current=room.aiProvider==='rules'?'rules':room.aiModel;
 if(select.value!==current)select.value=current;
 select.disabled=busy;
 select.onchange=()=>{
  const {aiProvider,aiModel}=modelChoice(select.value);
  post({type:'ai_mode',code:room.code,version:room.version,provider:aiProvider,...(aiModel?{aiModel}:{})});
 };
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
 loggingOut=true;accountTag='';profile=null;activeCode='';room=null;rooms=[];archivedRooms=[];
 pendingMutation=null;savedReports={};bookmarks=[];lastMessages=null;chatRetry=null;chatRequest++;statsLoad++;clearTimeout(poll);clearTimeout(chatTimer);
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
 const {r,x}=await requestJSON(path+query,{
  method,headers:{'X-Poker-Account':accountTag,...(body?{'Content-Type':'application/json'}:{})},
  body:body?JSON.stringify(body):undefined,cache:'no-store'
 },{
  retry:method==='GET'||!!body?.requestId&&!['auto','stand'].includes(body.type)||body?.type==='withdraw',
  timeout:body?.type==='ai_tick'||path==='/api/style-report'?90000:10000,
  active:()=>!loggingOut&&(!['sync','heartbeat'].includes(body?.type)||activeCode===body.code)
 });
 if(loggingOut)throw Error(ui("会话已结束"));
 if(!r.ok){
  if(x.reset||r.status===401&&accountTag){clearSession();location.replace('/poker/');}
  const err=Error(ui(x.error)||ui("网络暂时不可用"));err.status=r.status;throw err;
 }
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
    <small>${ui("同桌玩家和公共聊天中的其他玩家会看到这个昵称，之后可修改。")}</small>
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
 busy=true;renderRoomModel();renderActions();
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
  room=x;activeCode=x.code;clockOffset=x.serverNow-Date.now();
  if(body.type==='time_card')notice(ui("已加时 30 秒，单独扣除 10 码"));
  else if(body.type==='blinds')notice(x.state.handNo?ui("新盲注已安排，下一手生效"):ui("盲注已更新"));
  else if(body.type==='rebuy'){
   const who=body.seat===x.viewer?ui("你"):x.seats[body.seat].name;
   notice(`${who} ${ui("已补码 +")}${fmt(x.initialStack)} ${ui("· 累计")} ${x.seats[body.seat].rebuyCount} ${ui("次")}`);
  }else notice('');
  render();schedule();
  if(body.type==='create'||body.type==='join')window.scrollTo(0,0);
  if(body.type==='ai_tick'&&x.deadline)await refresh();
 }catch(e){
  if(e.status&&e.status<500)pendingMutation=null;
  notice(e.message);
  if(closingFromLobby&&signedIn)await loadRooms(true);
  else if(activeCode)await refresh();
 }finally{
  busy=false;$('endRoom').disabled=false;$('reset').disabled=false;renderRoomModel();renderTournament();renderActions();
 }
}
async function refresh(){
 if(!activeCode)return;
 const code=activeCode;
 try{
  const x=await api('POST',{type:'sync',code,requestId:crypto.randomUUID()});
  if(code!==activeCode||room&&x.version<room.version)return;
  clockOffset=x.serverNow-Date.now();
  if(room&&x.viewer===room.viewer&&x.version===room.version&&x.archived===room.archived&&x.autoCheckFold===room.autoCheckFold&&x.seats.every((seat,i)=>seat.offline===room.seats[i].offline&&!!seat.standing===!!room.seats[i].standing)){
   if(x.tournament){
    const sameLevel=room.tournament.level===x.tournament.level;
    room.tournament=x.tournament;
    if(sameLevel)$('levelTimer').textContent=levelCountdown(x.tournament);
    else renderTournament();
   }
   return;
  }
  room=x;render();
 }catch(e){notice(e.message);}
}
function schedule(){
 clearTimeout(poll);
 if(activeCode&&!room?.closed)poll=setTimeout(async()=>{
  if(!busy&&!document.hidden){
   await refresh();
   if(!$('closeDialog').open&&room?.isOwner&&!room.archived&&!room.aiPaused&&room.aiProvider==='deepseek'&&room.state.status==='playing'&&room.seats[room.state.turn]?.kind==='bot')await post({type:'ai_tick',code:room.code,version:room.version});
  }
  schedule();
 },room?.deadline?Math.min(2200,Math.max(600,remaining()+60)):2200);
}
async function loadRooms(listOnly=false){
 if(!listOnly&&profile&&!$('chatDialog').open)$('chatSlot').append(chatPanel);
 if(!listOnly)$('lobby').innerHTML=`<div class="loading">${ui("正在读取牌桌…")}</div>`;
 try{
  const x=await api();
  rooms=x.rooms;blindLevels=x.blindLevels||['5/10'];lobbyModels=x.aiModels||[];archivedRooms=x.archivedRooms||[];
  if(!room){if(listOnly)renderRoomList();else lobby();}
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
function updateClock(){
 const visible=room?.deadline&&room.state.status==='playing'&&!room.archived;
 $('timePanel').hidden=!visible;
 if(!visible){$('chatTurn').hidden=true;return;}
 const player=room.state.players[room.state.turn],mine=room.state.turn===room.viewer;
 const ms=remaining(),seconds=Math.ceil(ms/1000);
 $('timePlayer').textContent=mine?ui("轮到你了"):player.name+ui(" 行动中");
 $('countdown').textContent=seconds?seconds+ui(" 秒"):ui("等待结算");
 $('timeBar').style.transform='scaleX('+Math.min(ms/30000,1)+')';
 $('timePanel').classList.toggle('urgent',seconds<=8);
 $('addTime').hidden=!mine;
 $('addTime').disabled=!!(busy||!ms||player.stack<=10);
 $('addTime').textContent=player.stack<=10?ui("余码不足，无法加时"):ui("加时 30 秒 · 10 码");
 $('chatTurn').hidden=!mine||!$('chatDialog').open;
 if(!$('chatTurn').hidden)$('chatTurn').textContent=ui("轮到你了 · ")+seconds+ui(" 秒 · 回牌桌");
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

function updateStackHint(){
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
  r.seats+ui(" 人 · ")+(r.handNo?handLabel(r.handNo)+(r.playing?ui("进行中"):''):ui("等待开局"));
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
 if(room?.code===code){renderRoomModel();renderTournament();renderActions();window.scrollTo(0,0);schedule();}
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
  </div>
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
      <label>${ui("真人（含你）")}<select id="humanCount">${[1,2,3,4].map(n=>`<option value="${n}">${n} ${ui("人")}</option>`).join('')}</select></label>
      <label>${ui("AI 人数")}<select id="botCount">${[0,1,2,3,4,5].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n} ${ui("人")}</option>`).join('')}</select></label>
     </div>
    </div>
    <div class="stack-choice">
     <label for="initialStack">${ui("每人初始码量")}</label>
     <div class="stack-row">
      <div class="stack-input">${icon('chip')}<input id="initialStack" type="number" inputmode="numeric" min="10" max="1000000" step="1" required value="2000" aria-describedby="stackHint"></div>
      ${[1000,2000,5000].map(n=>`<button data-stack="${n}">${fmt(n)}</button>`).join('')}
     </div>
     <p id="stackHint"></p>
    </div>
    <div id="lobbyModelSettings">
     <div class="config-grid">
      <label>${ui("AI 对手模型（全桌）")}<select id="lobbyModel">${modelOptions(lobbyModels)}</select></label>
      <div id="botStyles" class="bot-styles"></div>
     </div>
     <small id="modelCost">${ui("DeepSeek 按 API 用量计费，失败最多自动重试 3 次")}</small>
    </div>
    <label class="dot-option"><input id="dotSeat" type="checkbox">${ui("添加聊天 dot 席位")}<span>${ui("需在聊天中提醒行动")}</span></label>
    <div class="create-row"><button id="savePreset" class="quiet">${ui("保存常用设置")}</button><button id="create" class="primary">${icon('plus')}${ui("创建云端牌桌")}</button></div>
   </section>
   <div class="lobby-side" id="myRooms">
    <section class="panel join-panel">
     <h2>${icon('people')}${ui("加入房间")}</h2>
     <div class="join-row">
      <input id="joinCode" aria-label="${ui("房间码")}" maxlength="10" placeholder="${ui("输入 10 位房间码")}" autocomplete="off" spellcheck="false" autocapitalize="characters">
      <button id="join">${ui("加入")}</button>
     </div>
     <p>${ui("使用账号昵称入座，也可以打开朋友的邀请链接。")}</p>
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
  return {humanSeats,aiStyles,dotSeat,initialStack,blind:lobbyBlind(),firstLevel:gameMode==='tournament'?blindLevels.indexOf(lobbyBlind())+1:1,mode:gameMode,...modelChoice(model)};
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
  $('initialStack').value=t.initialStack||2000;
  $('dotSeat').checked=!!t.dotSeat;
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

 $('join').onclick=()=>{
  const code=$('joinCode').value.trim().toUpperCase();
  if(!/^[A-Z2-9]{10}$/.test(code)){notice(ui("请输入 10 位有效房间码"));$('joinCode').focus();return;}
  post({type:'join',code});
 };
 $('joinCode').onkeydown=e=>{if(e.key==='Enter')$('join').click();};
 renderRoomList();
 if(profile){$('restoreChat').onclick=()=>{chatCollapsed=false;dockChat();};dockChat();}
}
function seatName(name,mine){return mine&&name==='我'?ui("你"):esc(name)+(mine?ui(" · 你"):'');}
function seatHTML(p,i){
 const s=room.state,seat=room.seats[i],mine=i===room.viewer;
 const shownName=seatName(seat.kind==='dot'||seat.occupied===false?ui(p.name):p.name,mine);
 const role=s.smallBlindSeat===i?'SB':s.bigBlindSeat===i?'BB':'';
 const status=room.closed?'':seat.sittingOut&&s.status==='playing'?ui("本手旁观"):s.status==='complete'&&!p.stack?(room.tournament?ui("已淘汰"):ui("待补码")):
  s.status==='playing'&&p.folded&&!p.stack?ui("本手旁观"):
  p.folded?ui("已弃牌"):p.stack===0?ui("全下"):s.status==='playing'&&p.bet?ui("本轮 ")+fmt(p.bet):'';
 const [style,detail]=seat.kind==='bot'?ui(styles[seat.style]||'').split(' · '):[];
 return `<div class="seat-body">
  <div class="seat-info">
   <div class="seat-head">${s.handNo&&s.button===i?`<span title="${ui("庄家按钮")}" class="badge">D</span>`:''}<span class="seat-number">${seatLabel(i+1)}</span><strong>${shownName}</strong>${role?`<span class="role">${role}</span>`:''}${seat.offline&&!room.closed?`<span class="away">${seat.standing?ui("暂离"):ui("离线")}</span>`:''}</div>
   <div class="stack">${icon('chip')}<strong>${fmt(p.stack)}</strong>${room.tournament?'':`<span class="rebuy-count">${ui("补码")} ${seat.rebuyCount} ${ui("次")}</span>`}</div>
   ${style||status?`<div class="seat-bet">${[esc(status),esc(style)].filter(Boolean).join(' · ')}${detail?`<span class="style-detail"> · ${esc(detail)}</span>`:''}</div>`:''}
  </div>
  <div class="seat-cards">${cards(p.hole,s.status==='playing'&&!p.folded||s.status==='complete'&&(!p.folded||p.committed>0))}</div>
 </div>${s.handNo&&s.status!=='cancelled'?seatActionsHTML(s,i):''}`;
}
function levelCountdown(t){ return t.status==='closed'?ui("已停止升盲"):t.status==='waiting'?ui("首次发牌开始计时"):t.status==='complete'?ui("比赛结束"):t.nextLevelAt?ui("距下一次升盲约 ")+Math.max(0,Math.ceil((t.nextLevelAt-t.serverNow)/1000))+ui(" 秒"):ui("已到最高盲注");}
function renderTournament(){
 const el=$('tournament'),t=room?.tournament;el.hidden=!t;if(!t){el.innerHTML='';return;}
 const pending=t.handLevel&&t.level!==t.handLevel&&t.status==='running';
 const title=t.status==='closed'?ui("提前结束"):t.status==='complete'?ui("冠军 · ")+esc(room.state.players[t.champion]?.name):t.status==='waiting'?ui("等待开赛"):levelLabel(t.level)+t.survivors+ui(" 人在赛");
 el.innerHTML=`<b>${icon('trophy')}${ui("锦标赛 ·")} ${title}</b><span id="levelTimer">${levelCountdown(t)}</span>
  ${pending?`<span>${ui("下手")}${t.scheduledBlinds.big<t.activeBlinds.big?ui("降"):ui("升")}${ui("至")} ${t.scheduledBlinds.small}/${t.scheduledBlinds.big}</span>`:''}
  ${room.isOwner&&!room.archived&&t.status==='running'&&t.level<t.maxLevel?`<button class="quiet" id="advanceBlinds" ${busy||room.aiPending?'disabled':''}>${ui("提前升盲")}<span>${ui("（下手生效）")}</span></button>`:''}
  ${t.placements.length?`<p>${ui("名次")}　`+[...t.placements].sort((a,b)=>a.rank-b.rank).map(p=>esc(room.state.players[p.seat]?.name)+ui(" 第")+p.rank+ui("名")+(p.tie?ui("（并列）"):'')).join(' · ')+'</p>':''}`;
 if($('advanceBlinds'))$('advanceBlinds').onclick=()=>post({type:'advance_blinds',code:room.code,version:room.version});
}
function render(forceActions=false){
 $('game').hidden=!room;$('lobby').hidden=!!room;
 updateClock();
 dockChat();
 $('invite').hidden=!room||room.archived||!room.waiting;
 if($('ledger').open&&room)showLedger();
 renderRoomModel();renderTournament();
 if(!room){
  for(const id of ['opponent','hero','roomBar','result','history','board','actions','reviewContent'])$(id).replaceChildren();
  if($('review').open)$('review').close();
  actionKey=null;raiseDraft=null;
  $('historyFilter').value='all';$('historySort').value='latest';return;
 }
 const s=room.state;
 $('endRoom').hidden=!room.isOwner||room.archived;
 $('endRoom').onclick=()=>confirmClose({code:room.code,version:room.version,playing:s.status==='playing',handNo:s.handNo});
 $('blindBtn').hidden=!room.isOwner||room.archived||room.tournament?.status==='complete';
 $('blindBtn').disabled=!!room.aiPending;
 $('nextBlind').hidden=!room.nextBlind||room.closed;
 $('nextBlind').textContent=room.nextBlind?ui("下手盲注 ")+room.nextBlind:'';
 const me=s.players[room.viewer];
 const self=room.seats[room.viewer],standing=!!self.standing;
 $('standBtn').hidden=room.archived||room.tournament?.status==='complete';
 $('standBtn').textContent=standing?ui("回座"):ui("起身");
 $('standBtn').classList.toggle('back-seat',standing);
 $('awayNote').hidden=room.archived||!standing&&!(self.sittingOut&&s.status==='playing');
 $('awayNote').textContent=standing?
  ui("暂离中 · 座位已保留。")+(room.tournament?ui("锦标赛继续扣盲，回座后恢复手动操作。"):ui("后续发牌将跳过你，点击「回座」恢复。")):
  ui("你已在线，本手旁观，从下一手恢复入局。");
 $('autoLine').hidden=standing||room.archived||s.status!=='playing'||me.folded||!me.stack;
 if(!settingAuto)$('autoCheckFold').checked=!!room.autoCheckFold;
 $('blindDisplay').textContent=`${ui("盲注")} ${s.smallBlind} / ${s.bigBlind}`;
 $('handNo').textContent=room.closed?ui("已结束"):s.handNo?handLabel(s.handNo):ui("等待开局");
 $('street').textContent=s.status==='cancelled'?ui("已撤销"):s.status==='idle'?ui("准备"):s.status==='complete'?ui("结算"):ui(streets[s.street]);
 $('pot').textContent=fmt(s.result?.pot??s.pot??0);
 $('board').innerHTML=cards(s.board,false)+Array(5-s.board.length).fill('<span class="card empty-card" aria-hidden="true"></span>').join('');
 const scroll=new Map([...document.querySelectorAll('[data-seat-actions]')].map(el=>[el.dataset.seatActions,{top:el.scrollTop,bottom:el.scrollHeight-el.clientHeight-el.scrollTop<12}]));
 $('opponent').dataset.count=s.players.length-1;
 $('opponent').innerHTML=s.players.map((p,i)=>i===room.viewer?'':`<div class="other-seat seat ${s.turn===i?'current':''} ${p.folded&&s.status==='playing'?'folded':''}">${seatHTML(p,i)}</div>`).join('');
 $('hero').classList.toggle('current',s.turn===room.viewer&&s.status==='playing');
 $('hero').innerHTML=seatHTML(s.players[room.viewer],room.viewer);
 document.querySelectorAll('[data-seat-actions]').forEach(el=>{
  const prior=scroll.get(el.dataset.seatActions);
  el.scrollTop=prior&&!prior.bottom?prior.top:el.scrollHeight;
 });
 $('roomBar').innerHTML=`<button id="copyRoom" title="${ui("复制房间码")}" aria-label="${ui("复制房间码")} ${esc(room.code)}"><b>${esc(room.code)}</b>${icon('copy')}</button><span>${room.seats.length} ${ui("席 · 初始")} ${fmt(room.initialStack)} ${ui("码")}</span>`;
 $('copyRoom').onclick=async()=>{
  try{await navigator.clipboard.writeText(room.code);notice(ui("房间码已复制"));}catch{notice(ui("房间码 ")+room.code);}
 };
 const training=room.trainingFoldBest?ui("单人训练，弃牌时按当时牌力结算"):'';
 const aiNote=room.aiPaused?ui("模型已暂停"):room.aiPending?ui("模型思考中"):room.aiStatus==='deepseek'?ui("最近一次由模型行动"):room.aiStatus?ui("最近一次使用规则降级"):'';
 $('tableNote').textContent=room.closed?ui("牌桌已结束 · 历史记录仅供复盘和导出"):[training,room.seats.some(x=>x.kind==='bot')?roomModelLabel(room):'',aiNote,ui("约 2 秒同步一次")].filter(Boolean).join(' · ');
 const net=s.result?.net?.[room.viewer]||0,settled=trainingFoldSummary(s.result,s.players);
 $('result').textContent=s.status==='cancelled'?`${ui("第")} ${s.handNo} ${ui("手已作废，已退回本手投入的筹码")}`:
  room.closed&&s.status==='idle'?ui("牌桌在发牌前已结束"):s.status==='complete'?
  [`${ui("本手结束 · 你")}${net>0?ui("赢得 ")+fmt(net):net<0?ui("净减少 ")+fmt(-net):ui("筹码持平")}${net?ui(" 码"):''}`,settled].filter(Boolean).join(' · '):
  room.waiting?ui("等待朋友入座"):s.status==='playing'?s.turn===room.viewer?ui("轮到你了"):`${ui("等待")} ${s.players[s.turn]?.name||ui("玩家")} ${ui("行动")}`:ui("座位已就绪");
 renderActions(forceActions);renderHistory();
}
function renderBetweenHands(el){
 const {code,version,state,viewer,seats,tournament,initialStack}=room;
 const live=state.players.filter((p,i)=>p.stack>0&&(tournament||!seats[i].offline)).length;
 const message=live<2?(tournament?ui("本场已结束，可返回大厅开新桌。"):ui("至少两席在线且有筹码才能发牌，请等待回桌或补码。")):
  !(room.canDeal??room.isOwner)?ui("等待房主开始下一手"):'';
 const main=message?`<span class="turn-message">${message}</span>`:
  `<button id="deal" class="primary">${state.handNo?ui("开始下一手"):tournament?ui("发牌开赛"):ui("发牌，开始练习")}</button>`;
 const buttons=seats.map((seat,i)=>seat.canRebuy?
  `<button class="rebuy" data-rebuy="${i}">${i===viewer?ui("自己"):esc(seat.name)+' '}${ui("补码 +")}${fmt(initialStack)}</button>`:'').join('');
 el.innerHTML=main+(buttons?`<div class="rebuy-controls">${buttons}</div>`:'');
 if($('deal'))$('deal').onclick=()=>post({type:'deal',code,version});
 el.querySelectorAll('[data-rebuy]').forEach(button=>button.onclick=()=>post({
  type:'rebuy',code,version,handNo:state.handNo,seat:Number(button.dataset.rebuy)
 }));
}
function renderActions(force=false){const el=$('actions'),key=decisionKey(room);
 if(!force&&!busy&&actionKey===key)return;
 if($('raiseAmount'))raiseDraft={key:actionKey,value:$('raiseAmount').value};
 actionKey=busy?null:key;
 if(!room)return;
 const s=room.state;
 if(room.closed){el.innerHTML=`<span class="turn-message">${ui("房主已结束牌桌，无法再加入、补码或发牌。")}</span>`;return;}
 if(room.archived){el.innerHTML=`<span class="turn-message">${ui("此房间已只读归档，复盘可查看/导出，不可继续发牌。")}</span>`;return;}
 if(busy){el.innerHTML=`<span class="turn-message">${ui("正在同步，请稍候…")}</span>`;return;}
 if(room.waiting){el.innerHTML=`<span class="turn-message">${ui("等待所有真人到齐。断线玩家的座位会保留。")}</span>`;return;}
 if(s.status!=='playing'){renderBetweenHands(el);return;}
 if(room.seats[room.viewer]?.standing&&s.turn===room.viewer){el.innerHTML=`<span class="turn-message">${ui("暂离中，正在处理本轮行动。")}</span>`;return;}
 if(room.aiPaused){el.innerHTML='<span class="turn-message">'+esc(ui(pauseReasons[room.aiPaused])||ui("模型异常"))+ui("。牌局未推进，未规则代打。")+(room.aiPaused==='quota'?ui("站内限额已取消，房主可直接重试。"):ui("重试可能产生 DeepSeek API 费用。"))+'</span>'+(room.isOwner?`<button id="retryAI">${ui("主动重试 API")}</button><button id="resumeRules">${ui("明确切换为规则AI继续")}</button>`:'');if($('retryAI'))$('retryAI').onclick=()=>post({type:'retry_ai',code:room.code,version:room.version});if($('resumeRules'))$('resumeRules').onclick=()=>post({type:'resume_rules',code:room.code,version:room.version});return;}
 if(s.turn!==room.viewer){el.innerHTML=room.seats[s.turn]?.kind==='dot'?`<span class="turn-message">${ui("轮到聊天 dot：回到聊天告诉我房间码")} `+esc(room.code)+`${ui("，请我行动。不会自动唤醒聊天。")}</span>`:`<span class="turn-message">${ui("等待其他玩家 · 超时或离线后自动过牌或弃牌。")}</span>`;return;}
 const l=s.legal;const presets=[['1/3',1/3],['1/2',.5],['2/3',2/3],['1',1]].map(([label,f])=>({label,...potSize(s.pot,s.players[room.viewer].bet,l,f)}));
 el.innerHTML=`<button id="fold" class="fold" ${!l.fold?'disabled':''}>${ui("弃牌")}</button>${l.check?`<button id="check" class="primary secondary">${ui("过牌")}</button>`:`<button id="call" class="primary secondary" ${!l.call?'disabled':''}>${ui("跟注")} ${fmt(l.callAmount)}</button>`}<button id="allin" class="allin" ${!l.allin?'disabled':''}>${ui("全下")} ${fmt(s.players[room.viewer].stack)}</button>${l.raise?`<div class="raise-control"><label>${ui("本轮总额")} ${l.minRaiseTo}–${l.maxRaiseTo}<input id="raiseAmount" aria-label="${ui("本轮下注总额")}" type="number" inputmode="numeric" min="${l.minRaiseTo}" max="${l.maxRaiseTo}" step="1" value="${esc(raiseDraft?.key===key?raiseDraft.value:l.minRaiseTo)}"></label><button id="raise">${l.toCall===0?ui("下注 / 加注"):ui("加注至")}</button></div><div class="pot-presets">${presets.map(p=>`<button data-pot-amount="${p.amount}">${p.label} ${ui("底池 · 至")} ${p.amount}${p.note?locale==='en'?' ('+p.note+')':'（'+p.note+'）':''}</button>`).join('')}</div><small class="sizing-help">${ui("点选底池比例即提交。")}${l.toCall?ui("按跟注后的底池 ")+fmt(s.pot+l.toCall)+ui(" 计算。"):ui("按当前底池 ")+fmt(s.pot)+ui(" 计算。")}${ui("手输金额为本轮累计总额。")}</small>`:''}`;
 const context={code:room.code,version:room.version,handNo:s.handNo,street:s.street};
 const send=(type,amount)=>{if(key!==decisionKey(room)||busy){notice(ui("牌局已更新，请按当前可用按钮重新行动"));return;}return post({type:'action',...context,action:{type,...(amount!=null?{amount}:{})}});};
 document.querySelectorAll('[data-pot-amount]').forEach(b=>b.onclick=()=>{const n=Number(b.dataset.potAmount);send(n===l.maxRaiseTo?'allin':'raise',n===l.maxRaiseTo?undefined:n);});
 for(const type of ['fold','check','call','allin'])if($(type))$(type).onclick=()=>send(type);
 if($('raise'))$('raise').onclick=()=>{const n=Number($('raiseAmount').value);if(!Number.isInteger(n)||n<l.minRaiseTo||n>l.maxRaiseTo){notice(ui("请输入合法的整数加注总额"));return;}send('raise',n);};}
function trainingFoldSummary(result,players){
 if(result?.reason==='training_fold_split')return ui("训练弃牌：底池已均分给未弃牌 AI");
 if(result?.reason!=='training_fold_best')return '';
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
 $('ledgerBody').innerHTML=`<p>${room.tournament?ui("锦标赛按实际名次显示，未定名次标记为 —。"):ui("按打牌净变化排序，带入含初始和补码。")}${playing?ui("本手尚未结算，按手前余额计算。"):''}</p>
  <table><thead><tr><th>${ui("玩家 / 名次")}</th><th>${ui("带入")}</th><th>${playing?ui("手前"):ui("余额")}</th><th>${ui("加时费")}</th><th>${ui("打牌净额")}</th></tr></thead>
   <tbody>${rows.map(x=>`<tr><td>${x.rank?locale==='en'?'#'+x.rank:'第'+x.rank+'名':'—'} · ${seatLabel(x.seat+1)}<br><b>${seatName(x.name,x.seat===room.viewer)}</b></td><td>${fmt(x.buyIn)}${room.tournament?'':`<small>${ui("补")} ${x.rebuyCount} ${ui("次")}</small>`}</td><td>${fmt(x.balance)}</td><td>${x.fees?`−${fmt(x.fees)}`:'0'}</td><td class="${netClass(x.net)}">${signed(x.net)}</td></tr>`).join('')}</tbody>
  </table><p class="fee-note">${ui("打牌净额 = 余额 + 加时费 − 带入。加时费已从余额扣除，不进入底池。")}</p><button id="downloadLedger" class="quiet">${ui("导出本桌战绩")}</button>`;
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
  return `<button class="history-row" data-hand="${h.handNo}"><b>${bookmarks.some(x=>x.code===room.code&&x.hand===h.handNo)?icon('star'):''}#${h.handNo}</b><span>${reason}</span><span>${ui("底池")} ${fmt(h.result.pot||0)}</span>
    <span class="date-col">${new Date(h.time).toLocaleString(locale,{hour12:false})}</span>
    <strong class="${net>0?'gain':net<0?'loss':''}">${net>0?'+':''}${fmt(net)}</strong></button>`;
 }).join(''):`<div class="empty-history">${icon('cards')}${hs.length?ui("没有符合筛选条件的手牌"):empty}</div>`;
 document.querySelectorAll('[data-hand]').forEach(b=>b.onclick=()=>review(Number(b.dataset.hand)));
}
function review(n){
 const h=room.history.find(h=>h.handNo===n);if(!h)return;
 openReview(h,room.viewer,room.code);
}
function openReview(h,viewer,code){
 const player=h.players[viewer],stage=$('stageControls'),box=$('bookmarkBox');
 const rounds=['preflop','flop','turn','river'].slice(0,h.board.length<3?1:h.board.length-1);
 const canStep=h.historyComplete&&Array.isArray(h.publicActions);
 const star=bookmarks.find(x=>x.code===code&&x.hand===h.handNo);
 stage.innerHTML=canStep?`<div class="account-tabs">${[...rounds,'result'].map(key=>`<button data-round="${key}" aria-pressed="${key==='result'}">${ui(streets[key])||ui("结算")}</button>`).join('')}</div>`:`<small>${ui("这手的行动记录不完整，仅显示结算复盘。")}</small>`;
 const controls=document.querySelectorAll('[data-round]');
 controls.forEach(button=>button.onclick=()=>{
  const key=button.dataset.round;
  controls.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  box.hidden=key!=='result';
  if(key==='result'){showResult(h,viewer);return;}
  const actions=h.publicActions.filter(a=>a.street===key);
  $('reviewContent').innerHTML=`<h3>${handLabel(h.handNo)} · ${ui(streets[key])}</h3>
   <p>${ui("你的底牌")}</p><div class="review-cards">${player.hole.length?cards(player.hole):ui("本手未入局")}</div>
   ${key==='preflop'?'':`<p>${ui("公共牌")}</p><div class="review-cards">${cards(h.board.slice(0,rounds.indexOf(key)+2),false)}</div>`}
   <h3>${ui("本轮行动")}</h3>
   <ol>${actions.map(a=>`<li>${a.seat+1} ${ui("号 ·")} ${esc(h.players[a.seat]?.name)}　${esc(({fold:ui("弃牌"),call:ui("跟注"),check:ui("过牌"),raise:ui("加注至"),allin:ui("全下"),bet:ui("下注")})[a.type]||a.type)} ${a.type==='raise'?fmt(a.total):a.paid||''}</li>`).join('')}</ol>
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
 const reason=training?esc(trainingFoldSummary(result,h.players)):result.reason==='training_fold_split'?ui("训练弃牌结束，现有底池均分给未弃牌AI（非标准规则）"):result.reason==='fold'?ui("弃牌结束"):ui("摊牌结算");
 $('reviewContent').innerHTML=`
 <div class="review-summary"><h3>${handLabel(h.handNo)}</h3><b>${ui("底池")} ${fmt(result.pot||0)}</b></div>
 <p>${h.tournamentLevel?ui("锦标赛第 ")+h.tournamentLevel+ui(" 级 · "):''}${h.blinds?ui("盲注 ")+h.blinds.small+'/'+h.blinds.big+' · ':''}${reason}</p>
 ${h.board.length?`<div class="review-cards">${cards(h.board,false)}</div>`:''}
 ${h.trainingReveal?`<p>${ui("训练复盘向房主展示 AI 底牌。未公开的真人和聊天 dot 底牌仍然保密。")}</p>`:''}
 <div class="review-seats">${h.players.map((p,i)=>{
  const net=result.net?.[i]??0;
  return `<div><b>${seatName(p.name,i===viewer)}</b><div class="review-cards">${cards(p.hole)}</div>
   <strong class="${net>0?'gain':net<0?'loss':''}">${net>0?'+':''}${fmt(net)}${h.timeCosts?.[i]?`<small>${ui("另扣加时费")} ${h.timeCosts[i]}</small>`:''}</strong></div>`;
 }).join('')}</div>
 <h3>${ui("底池分配")}</h3>
 <p>${(result.pots||[]).map((p,i)=>`${training?ui("训练底池"):result.reason==='training_fold_split'?ui("训练均分池"):i===0?ui("主池"):ui("边池")+i} ${fmt(p.amount)} · ${(p.winners||[]).map(n=>esc(h.players[n]?.name)+(training?(locale==='en'?' (':'（')+(result.payouts[n]??0)+(locale==='en'?')':'）'):'')).join(locale==='en'?', ':'、')}`).join('<br>')}</p>
 <h3>${ui("行动顺序")}</h3><ol>${h.log.map(x=>`<li>${esc(handLog(x,h.players))}</li>`).join('')}</ol>
 <h3>${ui("AI 行动说明")}</h3>
 ${h.aiDecisions?.length?h.aiDecisions.map(d=>`<p><b>${ui("座位")} ${d.seat+1} · ${esc(ui(streets[d.street])||d.street)} · ${esc(d.action.type)}${d.action.amount!=null?ui(" 至 ")+d.action.amount:''}</b><br>${esc(decisionText(d.explanation))}<br><small>${esc(ui(d.disclaimer))} · ${esc(d.model||ui("规则 AI"))}${d.promptVersion?' · '+esc(d.promptVersion):''}${d.invalidStage?ui(" · 诊断：")+esc(d.invalidStage):''}</small></p>`).join(''):`<p>${ui("此手未记录 AI 行动说明。")}</p>`}`;
}
$('closeReview').onclick=()=>$('review').close();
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
setInterval(()=>{if(room&&!document.hidden)updateClock();},240);
// A pending API action can outlast the presence window. Keep its owner online.
setInterval(()=>{
 if(busy&&room&&!room.archived&&!document.hidden&&!loggingOut)
  api('POST',{type:'heartbeat',code:room.code,requestId:crypto.randomUUID()}).catch(()=>{});
},5000);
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
document.addEventListener('visibilitychange',async()=>{
 if(document.hidden){clearTimeout(chatTimer);return;}
 if(!loggingOut){
  await checkIdentity();
  if(room&&!busy&&!loggingOut){await refresh();schedule();}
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
 const fields=['initialStack','humanCount','botCount','blind','customSmall','customBig','lobbyModel','joinCode'];
 const drafts=fields.map(id=>$(id).value),dot=$('dotSeat').checked;
 const bots=[...document.querySelectorAll('.bot-style')].map(el=>el.value);
 $('chatSlot').append(chatPanel);
 lobby();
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
