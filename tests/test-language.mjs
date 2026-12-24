import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ui,locale,setLocale,handLog,decisionText} from '../public/poker/i18n.js';
import {english} from '../public/poker/english.js';
import {styleOverview} from '../public/poker/summary.js';
import {seatActionsHTML} from '../public/poker/seat-actions.js';
import {analyzeStyle,REPORT_SECTIONS} from '../lib/style-report.js';

const read=file=>readFileSync(new URL('../public/poker/'+file,import.meta.url),'utf8');
const checkLabel=key=>{
 if(/[\u4e00-\u9fff]/.test(key))assert.ok(Object.hasOwn(english,key),key);
};
const html=read('index.html');
for(const [,text] of html.matchAll(/>([^<>]+)</g))checkLabel(text.trim());
for(const [,attr] of html.matchAll(/(?:title|aria-label|placeholder|content)="([^"]*)"/g))checkLabel(attr);
for(const module of ['app','summary','seat-actions','transport','bet-sizing']){
 for(const [,key] of read(module+'.js').matchAll(/\bui\("([^"]+)"\)/g))checkLabel(key);
}

assert.equal(locale,'zh-CN');
setLocale('en');
assert.equal(ui('河牌'),'River');
assert.equal(ui('toString'),'toString');
assert.equal(ui('an unknown label'),'an unknown label');
const players=[{name:'河'},{name:'河牌'}];
assert.equal(handLog('河牌跟注 30',players),'河牌 calls 30');
assert.equal(handLog('河牌过牌',players),'河牌 checks');
assert.equal(handLog('第 2 手 · 河牌为按钮',players),'Hand 2 · Button: 河牌');
assert.equal(handLog('翻牌：2♠ 3♣ 7♠',players),'Flop: 2♠ 3♣ 7♠');
assert.equal(decisionText('规则AI跟注，补入 15 积分'),'Called 15 chips');
const action={publicActions:[{seat:0,street:'flop',type:'call',paid:10}]};
assert.match(seatActionsHTML(action,0),/Flop.*Call \+10/);
for(const n of [4,40])for(const vpip of [0,4,12,24].filter(x=>x<=n)){
 for(const pfr of [0,Math.round(vpip/2),vpip]){
  const overview=styleOverview({complete:n,hands:n,headsUp:0,vpip,pfr,postFacing:5,postCall:4});
  assert.doesNotMatch(JSON.stringify(overview),/[\u4e00-\u9fff]/);
 }
}
const facts={hands:5,complete:5};
const sections=Object.fromEntries(REPORT_SECTIONS.map(k=>[k,'Practice']));
for(const language of ['en','zh-CN']){
 const report=await analyzeStyle(facts,'mock',{language,fetcher:async(_,init)=>{
  const {messages}=JSON.parse(init.body);
  assert.match(messages[0].content,language==='en'?/in English/:/简明中文/);
  assert.deepEqual(JSON.parse(messages[1].content),facts);
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(sections)}}]});
 }});
 assert.deepEqual(report.sections,sections);
}
setLocale('bad');
assert.equal(locale,'zh-CN');
assert.match(seatActionsHTML(action,0),/翻牌.*跟注 \+10/);
assert.equal(handLog('河牌跟注 30',players),'河牌跟注 30');
console.log('Language coverage, names, hand history, player profiles and mock coach passed.');
