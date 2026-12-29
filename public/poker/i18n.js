// Only localize authored labels. Never run chat, nicknames, notes or model prose through the dictionary.
import {english} from './english.js';

const pref='river-language';
export let locale='zh-CN';
try{if(typeof window!=='undefined'&&localStorage.getItem(pref)==='en')locale='en';}catch{}

export function ui(source){
 return locale==='en' && Object.hasOwn(english,source)?english[source]:source;
}

export function setLocale(value){
 locale=value==='en'?'en':'zh-CN';
 try{if(typeof window!=='undefined')localStorage.setItem(pref,locale);}catch{}
}

// Capture static HTML once, while all text is still from the checked-in template.
export function bindLanguage(button,redraw){
 const labels=[];
 const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_TEXT);
 while(walker.nextNode()){
  const node=walker.currentNode,original=node.data,key=original.trim();
  if(Object.hasOwn(english,key))labels.push(()=>{node.data=original.replace(key,()=>ui(key));});
 }
 for(const el of document.querySelectorAll('[title],[placeholder],[aria-label],meta[name="description"]')){
  for(const attr of ['title','placeholder','aria-label','content']){
   const key=el.getAttribute(attr);
   if(key&&Object.hasOwn(english,key))labels.push(()=>el.setAttribute(attr,ui(key)));
  }
 }
 function apply(){
  document.documentElement.lang=locale;
  for(const update of labels)update();
  button.textContent=locale==='en'?'中文':'EN';
  button.setAttribute('aria-label',locale==='en'?'切换到中文':'Switch to English');
  button.title=button.getAttribute('aria-label');
 }
 button.onclick=()=>{setLocale(locale==='en'?'zh-CN':'en');apply();redraw();};
 apply();
}

export function decisionText(value){
 if(locale!=='en'||typeof value!=='string')return value;
 return value.split('；').map(part=>ui(part)
  .replace(/^规则AI跟注，补入 (\d+) 积分$/,'Called $1 chips')
  .replace(/^规则AI加注至本轮总额 (\d+)$/,'Raised to $1')
  .replace(/^规则AI选择全下，投入余下 (\d+) 积分$/,'Moved all in for $1')
 ).join('. ');
}

// The saved log is a string snapshot. Match only engine event patterns and known player prefixes.
export function handLog(line,players){
 if(locale!=='en')return line;
 if(line==='第一副公共牌'||line==='第二副公共牌')return ui(line);
 const list=players.map(p=>p.name).filter(Boolean).sort((a,b)=>b.length-a.length);
 const player=list.find(n=>line.startsWith(n));
 const name=n=>n==='空位'?'Empty seat':n;
 const action=player?line.slice(player.length):'';
 const act=action.match(/^(收回未被跟注的|弃牌|过牌|跟注|全下跟注|下注|加注至|全下) ?(\d*)(（全下）)?$/);
 if(act){
  const verbs={'收回未被跟注的':'uncalled chips returned','弃牌':'folds','过牌':'checks','跟注':'calls','全下跟注':'calls all in for','下注':'bets','加注至':'raises to','全下':'moves all in'};
  return [player,verbs[act[1]],act[2],act[3]?'(all in)':''].filter(Boolean).join(' ');
 }
 if(action.startsWith('弃牌 · 单人训练'))return player+' folds. Solo practice stops here.';
 if(action.startsWith(' 使用加时卡'))return player+' adds 30 seconds for 10 chips.';
 const auto=action.match(/^(暂离|离线|已勾选预操作|超时)，自动(过牌|弃牌)$/);
 if(auto)return player+' · '+({'暂离':'away','离线':'offline','已勾选预操作':'preset','超时':'timed out'})[auto[1]]+' · '+ui(auto[2]);
 const blinds=line.match(/^(.*)小盲 (\d+)；(.*)大盲 (\d+)$/);
 if(blinds)return name(blinds[1])+' posts SB '+blinds[2]+' · '+name(blinds[3])+' posts BB '+blinds[4];
 const button=line.match(/^第 (\d+) 手 · (.+)为按钮$/);
 if(button)return 'Hand '+button[1]+' · Button: '+button[2];
 const board=line.match(/^(翻牌|转牌|河牌)：(.*)$/);
 if(board)return ui(board[1])+': '+board[2];
 const paid=line.match(/^结算底池 (\d+)：(.+)$/);
 if(paid)return 'Pot '+paid[1]+' · '+paid[2].replace(/获得 (\d+)(?=，|$)/g,' +$1').replaceAll('，',', ');
 const training=line.match(/^训练弃牌：按当前牌力(赢得|并列平分)底池 (\d+)：(.+)$/);
 if(training)return 'Training fold · '+(training[1]==='赢得'?'Winner':'Split')+' · Pot '+training[2]+' · '+training[3].replaceAll('，',', ');
 return line;
}
