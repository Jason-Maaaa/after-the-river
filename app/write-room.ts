import {env,waitUntil} from 'cloudflare:workers';
import {ROOM_LIMIT,UPDATE_ROOM_SQL,OFFLINE_GUARD} from '../lib/room-retention.js';
import {eligibleCareer} from '../lib/agent-memory.js';
import {loadBook,recordHand,saveBook} from '../lib/agent-book.js';
import {contributions,credit,creditIdentity,due,trainDue} from '../lib/agent-roster.js';
import {SAVE_SCORES} from '../lib/scoreboard.js';

type Row={code:string,owner:string,version:number};

// Common commit path for the UI, background decisions and the chat seat.
export async function writeRoom(row:Row,room:any,checked:number[]=[],standing?:string[],returning:string[]=[],offline?:{users:string[],cutoff:number}){
 const db=env.DB!;

 // Invalidate an automatic move or deal when a seat changed in parallel.
 let guard=checked.map(()=>' AND EXISTS(SELECT 1 FROM poker_presence WHERE code=poker_rooms.code AND user_id=? AND auto_hand=?)').join('');
 const extra=checked.flatMap(i=>[room.seats[i].user,room.state.handNo]);
 if(standing){
  const expected=standing.length?'user_id IN ('+standing.map(()=>'?').join(',')+')':'0';
  guard+=' AND NOT EXISTS(SELECT 1 FROM poker_presence WHERE code=poker_rooms.code AND standing!=('+expected+'))';
  extra.push(...standing);
 }
 if(offline?.users.length){
  guard+=OFFLINE_GUARD;
  extra.push(JSON.stringify(offline.users),offline.cutoff);
 }
 const settle=room.state.status==='complete'&&room.study&&!room.study.sealed;
 const personal=settle&&room.study.epoch!=null&&eligibleCareer(room);
 const shared=settle?contributions(room):[];
 const scored=room.state.status==='complete'&&room.scorecard?.through===room.state.handNo;
 if(settle)room.study.sealed=true;
 for(let attempt=0;attempt<=ROOM_LIMIT;attempt++){
  const state=personal?await loadBook(db,row.owner):null;
  const recorded=state&&recordHand(state.book,room);
  const bookGuard=recorded?' AND COALESCE((SELECT revision FROM poker_agent_books WHERE user_id=?),0)=?':'';
  const sql=UPDATE_ROOM_SQL.replace(' RETURNING version',guard+bookGuard+' RETURNING version');
  if(recorded||shared.length)room.study.receipt=crypto.randomUUID();
  const update=db.prepare(sql).bind(JSON.stringify(room),Date.now(),row.code,row.version,row.owner,...extra,
   ...(recorded?[row.owner,state!.revision]:[]));
  if(!returning.length&&!recorded&&!shared.length&&!scored)return update.first();
  const batch=[update];
  const receipt=[row.code,row.version+1,room.study?.receipt];
  const tracks=shared.filter(item=>item.mode);
  for(const item of tracks)batch.push(credit(db,item,receipt));
  for(const item of shared)batch.push(creditIdentity(db,item,receipt));
  if(recorded)batch.push(saveBook(db,row.owner,state!,receipt));
  if(scored)batch.push(db.prepare(SAVE_SCORES).bind(row.code,row.version+1));
  if(returning.length){
   // Reset presence only if the corresponding room change actually committed.
   batch.push(db.prepare(`UPDATE poker_presence SET standing=0,auto_hand=0 WHERE code=? AND user_id IN (${returning.map(()=>'?').join(',')})
    AND EXISTS(SELECT 1 FROM poker_rooms WHERE code=? AND version=? AND json_extract(payload,'$.processed[#-1]')=?)`)
    .bind(row.code,...returning,row.code,row.version+1,room.processed.at(-1)));
  }
  const saved=await db.batch(batch);
  if(saved[0].results[0]){
   const ready=tracks.filter((_,i)=>due(saved[i+1].results[0]));
   if(ready.length)waitUntil(trainDue(db,ready));
   return saved[0].results[0];
  }
  if(!recorded)return null;
  // Rebase concurrent completions in other rooms without rerunning a model call.
  const version=await db.prepare('SELECT version FROM poker_rooms WHERE code=?').bind(row.code).first('version');
  if(version!==row.version)return null;
 }
 return null;
}
