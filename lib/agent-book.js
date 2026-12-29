import {validMode} from './strategy-modes.js';
import {STYLE_IDS,AGENT_CODES} from './poker-styles.js';
import {eligibleCareer,observation,scene,contextReads,freshEnough} from './agent-memory.js';
import {MANUAL_DELAY} from './agent-roster.js';

const agentFor=(b,style)=>b.agents[style]??={hands:0,scenes:{}};
export function newBook(){return {schema:3,enabled:true,epoch:1,agents:{}};}

// V28 settings and trial logs stay private. They are never used to seed the
// shared strategy, and a previously selected practice opponent stays pinned.
export function privateBook(book){
 if(book.schema!==3){
  for(const a of Object.values(book.agents)){
   const old=a.pinned&&a.versions?.find(v=>v.number===a.active);
   if(old)a.pin={...old,legacy:true};
   if(a.pin)a.pins={headsUp:a.pin};
   delete a.pin;delete a.pinned;
  }
  delete book.job;
  if(book.requestedAt)book.requests={headsUp:book.requestedAt};
  delete book.requestedAt;
  book.schema=3;
 }
 return book;
}

export async function loadBook(db,user){
 const row=await db.prepare('SELECT revision,data FROM poker_agent_books WHERE user_id=?').bind(user).first();
 return row?{revision:row.revision,book:privateBook(JSON.parse(row.data))}:{revision:0,book:newBook()};
}

// A room settlement and its book update share one D1 transaction. A random
// receipt written by the winning room CAS is required even for concurrent tabs.
/** @param {(string|number)[] | null} [receipt] */
export function saveBook(db,user,{revision,book},receipt=null){
 const guard=receipt?" WHERE EXISTS (SELECT 1 FROM poker_rooms WHERE code=? AND version=? AND json_extract(payload,'$.study.receipt')=?)":' WHERE 1';
 const sql='INSERT INTO poker_agent_books(user_id,revision,data) SELECT ?,?,?'+guard+
  ' ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,revision=excluded.revision WHERE poker_agent_books.revision=? RETURNING revision';
 return db.prepare(sql).bind(user,revision+1,JSON.stringify(book),...(receipt||[]),revision);
}

export function recordHand(b,r,now=Date.now()){
 if(!b.enabled||b.epoch!==r.study?.epoch||!eligibleCareer(r)||r.closedAt||r.state.status!=='complete')return false;
 const h=r.history.at(-1),s=r.state;
 if(!h||h.handNo!==s.handNo||!h.historyComplete||!h.result||s.away?.includes(0)||!s.startStacks[0])return false;
 let changed=false;
 const game=scene(r);
 for(const style of new Set(r.seats.slice(1).map(x=>x.style))){
  const seats=r.seats.flatMap((x,i)=>x.style===style&&s.startStacks[i]&&!s.away?.includes(i)?[i]:[]);
  if(!seats.length)continue;
  const row=observation(h,0,seats,now);
  if(!row)continue;
  const agent=agentFor(b,style);
  const group=agent.scenes[game]??={hands:0,rows:[]};
  const multi=s.startStacks.filter((n,i)=>n>0&&!s.away?.includes(i)).length>2;
  const recent=group.rows.filter(x=>freshEnough(x,now));
  // The two standard modes used to share storage. Preserve the other mode's
  // observations when one mode reaches its own rolling limit.
  group.rows=game==='none'?
   recent.filter(x=>x.multi!==multi).slice(-120).concat(recent.filter(x=>x.multi===multi).slice(-119)):
   recent.slice(-119);
  group.rows.push({...row,multi});
  group.hands++;agent.hands++;agent.last=now;
  changed=true;
 }
 return changed;
}

export function editBook(b,action,roster,now=Date.now()){
 const {type,style}=action;
 if(type==='memory'&&typeof action.enabled==='boolean'){
  if(action.enabled!==b.enabled){b.enabled=action.enabled;b.epoch++;}
  return;
 }
 if(!STYLE_IDS.includes(style))throw Error('style');
 const mode=validMode(action.mode??'headsUp');
 if(roster?.[style]?.mode&&roster[style].mode!==mode)throw Error('mode mismatch');
 const a=agentFor(b,style);
 if(type==='clear'){
  a.scenes={};a.hands=0;delete a.last;b.epoch++;
 }else if(type==='pin'){
  const version=roster[style].agent.versions.find(x=>x.number===action.number);
  if(!version)throw Error('version');
  // Keep a private copy even after this version rotates out of the public list.
  a.pins??={};a.pins[mode]={number:version.number,settings:{...version.settings}};
 }else if(type==='auto'){
  if(a.pins)delete a.pins[mode];
 }else if(type==='train'){
  const target=roster[style];
  if(target.until>now||now-Math.max(b.requests?.[mode]||0,target.manualAt)<MANUAL_DELAY)throw Error('busy');
  b.requests??={};b.requests[mode]=now;
  return style;
 }else throw Error('action');
}

// Each caller sees the same public policies, and only their personal summaries.
export function bookView({book:b,revision},roster,now=Date.now()){
 const mode=roster[STYLE_IDS[0]].mode||'headsUp';
 const running=STYLE_IDS.filter(k=>roster[k].until>now);
 return {revision,mode,enabled:b.enabled,training:running[0]||null,now,
  agents:STYLE_IDS.map(style=>{
   const a=b.agents[style]||{hands:0,scenes:{}};
   const global=roster[style],shared=global.agent,pin=a.pins?.[mode];
   const memory=Object.entries(a.scenes).flatMap(([mode,group])=>{
    const fresh=group.rows.filter(x=>freshEnough(x,now));
    return [false,true].flatMap(multi=>{
     const rows=fresh.filter(x=>x.multi===multi);
     if(!rows.length)return [];
     const pre=rows.filter(x=>x.pre!==null);
     const reads=['flop','turn','river'].flatMap(street=>contextReads(rows,0,street,'career',now).map(r=>({
      street,size:r.size,n:r.n,pattern:r.pattern,fold:r.fold,call:r.call,raise:r.raise
     })));
     return [{mode,multi,count:rows.length,seen:pre.length,vpip:pre.filter(x=>x.pre>0).length,pfr:pre.filter(x=>x.pre===2).length,
      reads,last:rows.at(-1).at,examples:rows.filter(r=>r.faced.length).slice(-3).map(r=>({at:r.at,action:r.faced.at(-1)}))}];
    });
   });
   return {style,id:AGENT_CODES[style],memory,hands:a.hands,last:a.last,
    siteHands:global.siteHands??global.hands,modeHands:global.hands,overview:global.overview,stages:global.stages,active:shared.active,pinned:!!pin,
    untilTrial:Math.max(0,!global.through&&!global.manualAt?1-global.hands:global.through+8-global.hands),
    pin:pin?{number:pin.number,legacy:!!pin.legacy}:null,
    legacy:a.trained?{version:a.active,trained:a.trained,promoted:a.promoted}:null,
    versions:shared.versions,trained:shared.trained,attempts:shared.attempts,promoted:shared.promoted,
    training:running.includes(style),interrupted:!!global.lease&&global.until<=now,
    nextRequestAt:Math.max(b.requests?.[mode]||0,global.manualAt)+MANUAL_DELAY,
    log:shared.log.map(({seed,...record})=>record)};
  })};
}
