import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import fs from 'node:fs';import vm from 'node:vm';import assert from 'node:assert/strict';
const nodes=new Map(),document={getElementById(id){if(!nodes.has(id))nodes.set(id,{innerHTML:'',value:'',hidden:false});return nodes.get(id)}};
const ctx=vm.createContext({ui,locale,handLog,decisionText,document,decisionKey:r=>JSON.stringify(r)});let code=fs.readFileSync('public/poker/app.js','utf8').replace(/^import .*;$/gm,'');code=code.slice(0,code.indexOf("$('closeReview').onclick"));vm.runInContext(code,ctx);
ctx.fixture={code:'CODE',version:1,isOwner:true,aiPaused:'quota',state:{status:'playing'},seats:[]};vm.runInContext('room=fixture;renderActions()',ctx);let h=nodes.get('actions').innerHTML;assert.match(h,/站内限额已取消/);assert.doesNotMatch(h,/08:00|额度重置/);assert.ok(h.includes('retryAI'));assert.ok(h.includes('resumeRules'));assert.ok(h.includes('牌局未推进'));
ctx.fixture.aiPaused='timeout';vm.runInContext('renderActions()',ctx);h=nodes.get('actions').innerHTML;assert.ok(h.includes('请求超时'));assert.ok(h.includes('DeepSeek API 费用'));
ctx.fixture.isOwner=false;vm.runInContext('renderActions()',ctx);h=nodes.get('actions').innerHTML;assert.ok(!h.includes('id="retryAI"'));assert.ok(!h.includes('id="resumeRules"'));
console.log('Pause UI: legacy quota recovery, retry cost notice, owner-only retry/rules controls passed');
