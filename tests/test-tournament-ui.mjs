import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const nodes=new Map(),document={getElementById(id){if(!nodes.has(id))nodes.set(id,{hidden:false,innerHTML:''});return nodes.get(id)}};
const ctx=vm.createContext({ui,locale,handLog,decisionText,document});let code=fs.readFileSync(new URL('../public/poker/app.js',import.meta.url),'utf8');code=code.replace(/^import .*;$/gm,'');code=code.slice(0,code.indexOf("$('closeReview').onclick"));vm.runInContext(code,ctx);
const fixture={isOwner:true,aiPending:false,state:{status:'complete',players:[{name:'<script>bad</script>'}]},tournament:{status:'running',initialStack:1000,level:2,maxLevel:14,handLevel:1,survivors:2,activeBlinds:{small:5,big:10},scheduledBlinds:{small:10,big:20},nextLevelAt:400000,serverNow:100000,placements:[]}};
ctx.fixture=fixture;vm.runInContext('room=fixture;renderTournament()',ctx);assert.ok(nodes.get('tournament').innerHTML.includes('下手升至 10/20'));assert.ok(nodes.get('tournament').innerHTML.includes('300 秒'));assert.ok(nodes.get('tournament').innerHTML.includes('advanceBlinds'));
fixture.tournament.status='complete';fixture.tournament.champion=0;vm.runInContext('renderTournament()',ctx);assert.ok(nodes.get('tournament').innerHTML.includes('&lt;script&gt;'));assert.ok(!nodes.get('tournament').innerHTML.includes('id="advanceBlinds"'));
vm.runInContext('room=null;renderTournament()',ctx);assert.equal(nodes.get('tournament').hidden,true);assert.equal(nodes.get('tournament').innerHTML,'');
console.log('Tournament rendering: next-hand blinds after completion, server countdown, champion escaping and lobby reset passed (DOM stub, not browser QA)');
