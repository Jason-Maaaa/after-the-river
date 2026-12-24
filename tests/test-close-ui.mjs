import {ui,locale,handLog,decisionText} from '../public/poker/i18n.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {decisionKey} from '../public/poker/bet-sizing.js';

const elements=new Map();
const document={
 getElementById(id){
  if(!elements.has(id))elements.set(id,{hidden:false,showModal(){this.open=true;},close(){this.open=false;}});
  return elements.get(id);
 },
 querySelectorAll(){return [];}
};
const ctx=vm.createContext({ui,locale,handLog,decisionText,document,decisionKey});
const run=source=>vm.runInContext(source,ctx);
const js=fs.readFileSync('public/poker/app.js','utf8').replace(/^import .*;$/gm,'');
run(js.slice(0,js.indexOf("$('helpBtn').onclick")));
run('post=body=>globalThis.sent=body');
const el=id=>document.getElementById(id);
const row={code:'ABCDEFGHJK',isOwner:true,version:13,seats:2,playing:true,handNo:5};
ctx.row=row;
assert.match(run('roomRow(row)'),/data-close-room/);
assert.doesNotMatch(run('roomRow({...row,isOwner:false})'),/data-close-room/);
assert.doesNotMatch(run('roomRow(row,true)'),/data-close-room/);
run('confirmClose(row)');
assert.equal(el('closeCode').textContent,row.code);
assert.match(el('closeWarning').textContent,/第 5 手.*作废.*退回/);
el('cancelEnd').onclick();
assert.equal(ctx.sent,undefined);
assert.equal(el('closeDialog').open,false);
run('confirmClose({...row,playing:false})');
assert.equal(el('closeWarning').hidden,true);
row.version++;
el('confirmEnd').onclick();
assert.deepEqual({...ctx.sent},{type:'close',code:'ABCDEFGHJK',version:13});
run("room={closed:true,archived:true,viewer:0,history:[],state:{status:'cancelled',players:[{stack:2000}]}};renderActions();renderHistory()");
assert.doesNotMatch(el('actions').innerHTML,/<button/);
assert.match(el('history').innerHTML,/没有已完成/);
assert.ok(el('export').disabled);
console.log('End dialog: owner, guest, archives, warn before voiding, cancel, version capture and empty history passed.');
