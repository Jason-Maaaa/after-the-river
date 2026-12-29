import {ui,locale} from './i18n.js';

const t=(zh,en)=>locale==='en'?en:zh;
const stages={preflop:'翻前',flop:'翻牌',turn:'转牌',river:'河牌'};
const sizing=band=>({small:t('小注','Small'),regular:t('常规注','Regular'),over:t('超池','Overbet')})[band];
export const tracks=['headsUp','multi','squid','mushroom','tournament'];
export const trackTitle=k=>({
 headsUp:t('单挑','Heads-up'),multi:t('多人','Multiway'),squid:t('鱿鱼','Squid'),
 mushroom:t('蘑菇','Mushroom'),tournament:t('锦标赛','Tournament')
})[k]||'';
const trainingRules=k=>({
 headsUp:t('普通单挑按起始底池比较收益。继承原有单挑训练版本，各玩法参局数从分开训练后开始计算。','Heads-up retains its earlier versions. Hands by mode are counted from the split. Scores use the starting pot.'),
 multi:t('3 至 6 人同桌，轮换位置和码量，计算主池、边池与平分后的净筹码。','Three to six seats, varying positions and stacks. Net chips include main pots, side pots and chops.'),
 squid:t('2 至 6 人争鱼，每人最多一条。独赢主池才得鱼，最后无鱼者支付，计入整轮净额。','Two to six seats. A sole main-pot win earns one squid at most. The last unmarked player pays.'),
 mushroom:t('小盲每手多种一份，只有小盲独赢主池才能摘走。未摘走时滚存，按整轮净额比较。','The small blind adds one unit each hand and collects only on a sole main-pot win. The pool rolls over otherwise.'),
 tournament:t('模拟每两手升一级盲注，淘汰后不能补码。打到冠军产生，按夺冠和最终名次评分。','Blinds rise every two simulated hands. No rebuys. Each event ends with one winner and is scored on wins and finishing position.')
})[k];
const resultUnit=k=>k==='tournament'?t('名次综合分','finish score'):k==='headsUp'?t('起始底池','starting pot'):t('起始筹码','starting chips');
const fields=key=>({
 crowd:t('多一人收紧幅度','Per-opponent caution'),chase:t('无鱼追赶权重','Squid urgency'),
 harvest:t('小盲摘池权重','Harvest incentive'),pushBB:t('短码全下阈值','Short stack threshold'),
 open:t('开池至（大盲）','Open to (BB)'),flop:t('翻牌下注占底池','Flop bet / pot'),turn:t('转牌下注占底池','Turn bet / pot'),
 value:t('价值下注门槛','Value threshold'),bluff:t('弱牌施压频率','Bluff frequency'),
 size:t('河牌下注占底池','River bet / pot'),defense:t('跟注安全余量','Call margin')
})[key];
const styleNote=style=>({
 tight:t('少跟边缘牌，有强牌时主动收取价值。','Plays fewer marginal hands and bets strong hands for value.'),
 balanced:t('在主动下注和控制底池之间找平衡。','Balances initiative with pot control.'),
 loose:t('喜欢在后位看翻牌，也会用小对子下注。','Plays more in position and goes for thin value.'),
 aggro:t('喜欢用大注争取弃牌，但会留意对方是否愿意跟到底。','Uses large bets for pressure and watches for callers.'),
 expert:t('根据你的公开行动调整策略，证据不足时回到基础打法。','Adapts to public actions when there is enough evidence.'),
 lag:t('后位主动进攻，愿意用听牌施压。','Takes the initiative in late position and attacks with draws.'),
 tag:t('用较强的起手牌入池，领先时主动做大底池。','Opens selectively and builds pots with strong hands.'),
 gto:t('用相近的尺度平衡价值下注与诈唬，保留强牌过牌。','Balances value and bluffs with similar sizes and protects checks.')
})[style];
const modes=mode=>({none:ui('普通练习'),squid:ui('经典鱿鱼'),mushroom:ui('蘑菇'),tournament:ui('锦标赛')})[mode];
const pct=x=>Math.round(x*100)+'%';
const when=ms=>new Date(ms).toLocaleString(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const fmt=n=>n.toLocaleString(locale);
const stat=(key,value)=>`<div><dt>${key}</dt><dd>${value}</dd></div>`;
const reason=pattern=>({
 folds_often:t('常弃牌','Folds often'),calls_often:t('常跟注','Calls often'),raises_often:t('常加注','Raises often'),
 conflict:t('近期改变，重新观察','Changed recently · reassessing')
})[pattern]||t('未见明显倾向','No clear pattern');

function memory(a,ask,mode){
 const samples=a.memory.filter(g=>(g.mode==='none'?(g.multi?'multi':'headsUp'):g.mode)===mode).map(g=>{
  const title=modes(g.mode)+' · '+(g.multi?t('多人','Multiway'):t('单挑','Heads-up'));
  const rows=g.reads.map(x=>`<li><span>${ui(stages[x.street])} · ${sizing(x.size)} <small>n=${x.n}</small></span><b>${reason(x.pattern)}</b></li>`).join('');
  const recent=g.examples.map(x=>{
   const [stage,band,act]=x.action;
   const verb=({fold:ui('弃牌'),call:ui('跟注'),raise:ui('加注')})[act];
   return `<li><small>${when(x.at)}</small><span>${ui(stages[stage])} · ${sizing(band)} · ${verb}</span></li>`;
  }).join('');
  return `<section class="career-group"><h4>${title} <small>${g.count} ${t('手有效记录','retained hands')}</small></h4>
   <p>${t('主动入池','VPIP')} <b>${g.seen?pct(g.vpip/g.seen):'—'}</b> · ${t('翻前加注','PFR')} <b>${g.seen?pct(g.pfr/g.seen):'—'}</b> · n=${g.seen}</p>
   ${rows?'<ul>'+rows+'</ul>':'<p>'+t('同一街道和下注尺度下，证据还不够。','Not enough observations at the same street and size.')+'</p>'}
   ${recent?'<details><summary>'+t('最近的应对','Recent responses')+'</summary><ul>'+recent+'</ul></details>':''}</section>`;
 }).join('');
 return `<div class="career-private"><h3>${t('你的交手 · 所有玩法','Your hands · all modes')}</h3><span>${fmt(a.hands)} ${t('手 · 仅你可见','hands · private')}</span></div>
  ${a.legacy&&mode==='headsUp'?`<p class="career-fine">${t('旧版个人训练记录','Earlier personal training')} · V${a.legacy.version} · ${fmt(a.legacy.trained)} ${t('组模拟，未并入全站。','pairs. Kept separate from the shared policy.')}</p>`:''}
  ${samples||'<div class="career-empty">'+t('这个玩法还没有你们的有效交手。只有你和 AI 参加时才会记录，永远不读取你的暗牌。','No observations for this mode yet. Only tables with you and AI count. Your private cards stay private.')+'</div>'}
  <p class="career-fine">${t('每种玩法只参考近 90 天内最多 120 手记录，越近权重越大。只统计你有主动行动的手牌。轮到你之前就收池、超时或离线自动操作都不算。暂停和清除只影响你的档案。','Up to 120 hands per mode in 90 days, weighted by recency. Only hands where you acted voluntarily count. Walks and forced moves do not count. Pausing or clearing affects your records only.')}</p>
  ${a.hands?ask?`<div class="career-confirm"><p>${t('清除这位牌手在所有玩法中对你的个人记录？个人战绩、本桌可见历史和已验证策略都会保留。','Clear this agent’s private observations across all modes? Your stats, table history and tested strategies will stay.')}</p>
    <button data-cmd="cancel">${t('取消','Cancel')}</button> <button class="end-room" data-cmd="clear">${t('确认清除','Clear memory')}</button></div>`:
   `<button class="quiet career-clear" data-cmd="ask">${t('清除这位牌手对我的全部记忆','Clear all my records for this agent')}</button>`:''}`;
}

function training(b,a){
 const mode=b.mode;
 const policy=a.versions.find(v=>v.number===a.active);
 const settings=Object.entries(policy.settings).map(([k,n])=>stat(fields(k),k==='open'?(n/100).toFixed(2):k==='pushBB'?n+' BB':n+(k==='defense'?t(' 个百分点',' pp'):'%'))).join('');
 const cooldown=a.nextRequestAt>Date.now()+b.offset;
 const rows=a.log.map(x=>{
  const format=n=>(n>0?'+':'')+(n*100).toFixed(2)+'%';
  const r=x.replay;
  return `<li><span><strong>${fields(x.field)} ${x.diff>0?'+':''}${x.field==='open'?x.diff/100+' BB':x.field==='pushBB'?x.diff+' BB':x.diff+t(' 个百分点',' pp')}</strong>
   <small>${when(x.at)} · ${t('复测','Holdout')} ${format(x.test.delta)} · ${t('下界','Lower bound')} ${format(x.test.lower)}</small>
   ${r?`<small>${t('上桌逻辑复验','Table-policy replay')} ${r.n} ${t('组','pairs')} · ${t('行动变化','Different actions')} ${r.actionChanges} · ${t('收益变化','Different scores')} ${r.changed} · ${t('平均差值','Mean gain')} ${format(r.delta)}</small>`:''}</span>
   <b>${x.accepted?t('升级至','Promoted to')+' G'+x.to:t('保留','Kept')+' G'+x.from}</b></li>`;
 }).join('');
 const pinned=a.pin?(a.pin.legacy?t('旧版 V','Legacy V'):'G')+a.pin.number:'';
 return `<div class="career-row"><h3>${trackTitle(mode)} · ${t('全站策略','Shared policy')} G${a.active}</h3>
   <button class="primary" data-cmd="train" ${cooldown||a.training?'disabled':''}>${a.training?t('训练中…','Training…'):cooldown?t('稍后可训练','Cooling down'):t('为全站训练一轮','Train for everyone')}</button></div>
  <p>${trainingRules(mode)}</p>
  <p class="career-progress">${a.training?t('这位牌手正在后台对弈。','This agent is training in the background.'):a.interrupted?t('上轮中断，保留原策略。下次结算后重试。','Interrupted. The last policy was kept. Training can resume after settlement.'):a.untilTrial?
   t('本玩法再参与 ','Mode hands until next training · ')+fmt(a.untilTrial)+t(' 手可自动训练。',''):t('已达到自动训练门槛。','Ready for automatic training.')}</p>
  <details class="career-streets">
   <summary>${t('本玩法各街行动手数','Actions by street in this mode')}</summary>
   ${Object.entries(stages).map(([stage,name])=>`<div><span>${ui(name)}</span><meter min="0" max="${a.modeHands||1}" value="${a.stages[stage]}"></meter><b>${fmt(a.stages[stage])}</b></div>`).join('')}
   <p class="career-fine">${t('同一手同一街最多计一次。同桌出现相同牌风也会去重。','Each street counts once per hand, even for duplicate seats.')}</p>
  </details>
  <dl class="career-values">${settings}</dl>
  <p>${t('只汇总这位 AI 在各街是否行动，优先练习常遇到、少训练的场景。先对照 2,048 组，再换牌和对手复测 4,096 组。','Street counts guide training. Each proposal starts with 2,048 paired trials and 4,096 fresh holdouts.')}</p>
  ${mode==='headsUp'?'':`<p>${t('两轮通过后，牌手还要用上桌时的决策逻辑重打新牌。至少 10 组收益发生变化，去掉最有利的一组后总收益仍有改善，才会升级。','After both rounds pass, the candidate plays fresh deals using its table decision logic. At least 10 scores must change and the total must improve even without its best result.')}</p>`}
  <p class="career-fine">${t('独立训练和升级，不调用付费模型。仅本玩法的下次发牌使用新版本。','No paid model calls. Only this mode changes, starting with a new deal.')}</p>
  <details class="career-practice" ${a.pinned?'open':''}>
   <summary>${t('我的陪练版本','My practice version')} · ${pinned||t('跟随全站','Latest')}</summary>
   <div class="career-row"><label>${trackTitle(mode)+' · '+t('仅限我与 AI 的牌桌','Only when I play against AI alone')}<select id="careerVersion">${a.versions.slice().reverse().map(v=>`<option value="${v.number}" ${(a.pin&&!a.pin.legacy?a.pin.number:a.active)===v.number?'selected':''}>G${v.number} · ${v.at?when(v.at):t('初始策略','Initial strategy')}</option>`).join('')}</select></label>
    <button data-cmd="pin">${t('仅我锁定','Pin for me')}</button></div>
   ${a.pinned?`<div class="career-row"><small>${t('已锁定','Pinned')} ${pinned}</small><button data-cmd="auto">${t('跟随全站最新版','Follow latest')}</button></div>`:''}
   <p class="career-fine">${t('只锁定当前玩法，下一手生效。朋友桌、其他玩法和其他玩家不受影响。','Pins affect only this mode on your AI-only tables, starting next hand.')}</p>
  </details>
  <h3>${trackTitle(mode)+' · '+t('训练记录','Training history')}</h3>
  ${rows?'<ul class="career-log">'+rows+'</ul>':'<p>'+t('第一手有效结算后会自动安排训练，也可以手动开始。','Training starts after the first eligible hand or on request.')+'</p>'}
  <p class="career-fine">${t('复测差值按','Holdout differences relative to ')+resultUnit(mode)+t('计算。模拟结果不代表对真人的胜率。','. These are simulations, not win rates against people.')}</p>`;
}

export function initCareers({api,styles}){
 const dialog=document.getElementById('careerDialog'),body=document.getElementById('careerBody'),message=document.getElementById('careerStatus');
 let data,choice='expert',tab='memory',ask=false,timer,seq=0,posting=false;
 const label=s=>ui(styles[s]).split(' · ')[0];
 function render(){
  if(!dialog.open||!data)return;
  const a=data.agents.find(x=>x.style===choice)||data.agents[0];
  const on=data.enabled,mode=data.mode;
  const roster=Object.keys(styles).map(s=>{
   const p=data.agents.find(x=>x.style===s);
   return `<button data-style="${s}" aria-pressed="${choice===s}"><span>${label(s)}</span><small>G${p.active}</small></button>`;
  }).join('');
  body.innerHTML=`<div class="career-toolbar">
   <div><strong>${on?t('个人记忆已开启','Personal memory on'):t('个人记忆已暂停','Personal memory paused')}</strong>
   <small>${on?t('全站共用八位 AI。只有单人桌会记住你的打法，记录仅你可见。','Eight shared agents. Only solo tables remember you. Your records are private.'):t('已暂停你的跨桌记录。全站训练继续，不会读取你的个人档案。','Personal observations are paused. Shared training continues without your personal records.')}</small></div>
   <button data-cmd="memory">${on?t('暂停记忆','Pause memory'):t('开启记忆','Enable memory')}</button></div>
   <div class="career-layout"><nav aria-label="${t('切换牌手','Choose agent')}">${roster}</nav>
    <section class="career-page">
     <label class="career-select">${t('选择牌手','Choose agent')}<select id="careerSelect">${Object.keys(styles).map(k=>`<option value="${k}" ${k===choice?'selected':''}>${ui(styles[k])}</option>`).join('')}</select></label>
     <div class="career-name"><span aria-hidden="true">${a.id}</span><div><h3>${label(a.style)} <small>${t('全站累计 ' ,'All modes · ')}${fmt(a.siteHands)}${t(' 手',' hands')}</small></h3><p>${styleNote(a.style)}</p></div></div>
     <div class="career-tracks" role="group" aria-label="${t('策略玩法','Strategy mode')}">
      ${tracks.map(k=>`<button data-track="${k}" aria-pressed="${k===mode}"><b>${trackTitle(k)}</b><small>G${a.overview[k]}</small></button>`).join('')}
     </div>
     <dl class="career-stats">${stat(t('本玩法参局','Mode hands'),fmt(a.modeHands))}${stat(t('模拟对照','Paired trials'),fmt(a.trained))}${stat(t('策略升级','Promotions'),fmt(a.promoted))}</dl>
     <div class="account-tabs"><button data-tab-agent="memory" aria-pressed="${tab==='memory'}">${t('它与你','With you')}</button><button data-tab-agent="train" aria-pressed="${tab==='train'}">${t('全站成长','Shared growth')}</button></div>
     ${tab==='memory'?memory(a,ask,mode):training(data,a)}
    </section></div>`;

  clearTimeout(timer);
  if(a.training)timer=setTimeout(()=>load(),1400);
  else if(a.nextRequestAt>Date.now()+data.offset)timer=setTimeout(()=>{
   const train=body.querySelector('[data-cmd="train"]');
   if(train){train.textContent=t('为全站训练一轮','Train for everyone');train.disabled=false;}
  },a.nextRequestAt-Date.now()-data.offset);
 }
 async function load(action,mode=data?.mode||'headsUp'){
  if(!dialog.open||posting)return;
  const n=++seq;
  clearTimeout(timer);
  const switching=data&&data.mode!==mode;
  if(action||switching){posting=true;body.inert=true;}
  if(switching)message.textContent=t('正在读取该玩法…','Loading mode…');
  try{
   const result=await api(action?'POST':'GET',action?{...action,mode,scope:'site',requestId:crypto.randomUUID(),revision:data.revision}:null,'?mode='+mode,'/api/agents');
   if(n!==seq||!dialog.open)return;
   const finished=!switching&&data?.agents.find(x=>x.style===choice)?.training&&!result.agents.find(x=>x.style===choice)?.training;
   data=result;data.offset=data.now-Date.now();ask=false;
   message.textContent=finished?t('训练已完成，结果已更新。','Training complete. Results updated.'):
    action?.type==='clear'?t('已清除该牌手的跨桌记忆。','Cross-table memory cleared.'):
    action?.type==='train'?t('正在为全站训练，可以关掉此页。','Shared training started. You may close this view.'):
    action?t('设置已保存。','Saved.'):'';
   render();
  }catch(e){
   if(n!==seq||!dialog.open)return;
   message.textContent=e.message;
   if(!data||e.status===409||e.status===429)body.innerHTML='<div class="career-load">'+t('请点顶部的刷新重新读取。','Use Refresh above to try again.')+'</div>';
  }finally{
   if(action||switching){posting=false;body.inert=false;}
   if(switching&&n===seq)body.querySelector('[data-track="'+mode+'"]')?.focus({preventScroll:true});
  }
 }
 function pick(style){
  if(!Object.hasOwn(styles,style))return;
  choice=style;ask=false;message.textContent='';render();
 }
 dialog.addEventListener('change',e=>{if(e.target.id==='careerSelect')pick(e.target.value);});
 dialog.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||posting)return;
  if(b.dataset.track){
   if(tracks.includes(b.dataset.track)&&b.dataset.track!==data.mode)load(null,b.dataset.track);
   return;
  }
  if(b.dataset.style){pick(b.dataset.style);body.querySelector('[data-style="'+choice+'"]')?.focus({preventScroll:true});return;}
  if(b.dataset.tabAgent){tab=b.dataset.tabAgent;ask=false;render();body.querySelector('[data-tab-agent="'+tab+'"]')?.focus({preventScroll:true});return;}
  const type=b.dataset.cmd;if(!type)return;
  if(type==='refresh')return load();
  if(['ask','cancel'].includes(type)){ask=type==='ask';render();return;}
  const params=type==='pin'?{number:Number(document.getElementById('careerVersion').value)}:type==='memory'?{enabled:!data.enabled}:{};
  load({type,style:choice,...params});
 });
 dialog.addEventListener('close',()=>{clearTimeout(timer);seq++;data=null;ask=false;body.replaceChildren();});
 return {render,open(style,mode){
  if(posting)return;
  choice=Object.hasOwn(styles,style)?style:choice;tab='memory';message.textContent='';
  body.innerHTML='<div class="career-load">'+t('正在读取牌手档案…','Loading agents…')+'</div>';
  dialog.showModal();dialog.scrollTop=0;load(null,tracks.includes(mode)?mode:'headsUp');
 }};
}
