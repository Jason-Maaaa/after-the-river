import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const nodes=new Map();
const document={
 getElementById(id){if(!nodes.has(id))nodes.set(id,{innerHTML:'',showModal(){}});return nodes.get(id);},
 querySelectorAll(){return [];}
};
const ctx=vm.createContext({ui,locale,handLog,decisionText,document});
const run=js=>vm.runInContext(js,ctx);
const js=fs.readFileSync(new URL('../public/poker/app.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
run(js.slice(0,js.indexOf("$('closeReview').onclick")));
const names=['玩家','AI 1','<AI 2>'];
const players=names.map(name=>({name,hole:[]}));
function history(handNo,reason,winners,payouts) {
 return {handNo,time:0,players,board:[],log:[],result:{reason,winners,pot:15,payouts,pots:[{amount:15,winners}],net:[-5,0,5]}};
}
ctx.fixtures=[
 history(1,'training_fold_split',[1,2],[0,8,7]),
 history(2,'training_fold_best',[2],[0,0,15]),
 history(3,'training_fold_best',[1,2],[0,8,7]),
 history(4,'fold',[1],[0,15,0])
];
run("room={code:'QA',viewer:0,history:fixtures};renderHistory()");
assert.match(nodes.get('history').innerHTML,/训练弃牌均分/);
assert.match(nodes.get('history').innerHTML,/训练弃牌比牌/);
const review=hand=>{run('review('+hand+')');return nodes.get('reviewContent').innerHTML;};
assert.match(review(1),/均分给未弃牌AI/);
const single=review(2);
assert.match(single,/&lt;AI 2&gt; 牌最大，获得底池 15/);
assert.doesNotMatch(single,/<AI 2>/);
const tied=review(3);
assert.match(tied,/AI 1、&lt;AI 2&gt; 牌力并列，平分底池 15/);
assert.match(tied,/AI 1（8）、&lt;AI 2&gt;（7）/);
assert.doesNotMatch(review(4),/训练弃牌/);
console.log('Training fold replay: current winner, odd split, old equal split and ordinary fold displayed correctly.');
