import {STYLE_IDS} from './poker-styles.js';
import {initialAgent} from './agent-policy.js';
import {trainStyle} from './agent-training.js';
import {MODES,validMode} from './strategy-modes.js';

// Eight immutable identities, five independent policy histories per identity.
// No account IDs, private observations, room IDs or hands live in these records.
const streets=['preflop','flop','turn','river'];
export const MANUAL_DELAY=15000;
const LEASE_MS=60000;

function entry(row){
 const {style,mode,policy,hands,through,lease,lease_until,manual_at}=row;
 return {style,mode,agent:JSON.parse(policy),hands,siteHands:row.siteHands,through,lease,until:lease_until,manualAt:manual_at,
  stages:Object.fromEntries(streets.map(k=>[k,row[k]]))};
}

async function initialize(db){
 // INSERT OR IGNORE makes first use safe across concurrent Workers. V29
 // evaluated heads-up only. Its lifetime hand totals cannot be split retroactively.
 const values=MODES.slice(1).flatMap(mode=>STYLE_IDS.map(style=>[style,mode,JSON.stringify(initialAgent(style,mode))]));
 await db.batch([
  db.prepare('INSERT OR IGNORE INTO poker_agent_roster(style,policy) VALUES '+STYLE_IDS.map(()=>'(?,?)').join(','))
   .bind(...STYLE_IDS.flatMap(style=>[style,JSON.stringify(initialAgent(style))])),
  db.prepare("INSERT OR IGNORE INTO poker_agent_tracks(style,mode,policy) SELECT style,'headsUp',policy FROM poker_agent_roster"),
  db.prepare('INSERT OR IGNORE INTO poker_agent_tracks(style,mode,policy) VALUES '+values.map(()=>'(?,?,?)').join(','))
   .bind(...values.flat())
 ]);
}
export async function loadRoster(db,mode='headsUp',overview=false){
 validMode(mode);
 const query=db.prepare(`SELECT t.*,r.hands AS siteHands FROM poker_agent_tracks t
  JOIN poker_agent_roster r ON r.style=t.style WHERE t.mode=?`).bind(mode);
 let rows=(await query.all()).results;
 if(rows.length!==STYLE_IDS.length){
  await initialize(db);
  rows=(await query.all()).results;
 }
 const roster=Object.fromEntries(rows.filter(r=>STYLE_IDS.includes(r.style)).map(r=>[r.style,entry(r)]));
 if(STYLE_IDS.some(style=>!roster[style]))throw Error('incomplete roster');
 if(overview){
  const list=await db.prepare("SELECT style,mode,json_extract(policy,'$.active') AS active FROM poker_agent_tracks").all();
  for(const row of list.results)if(STYLE_IDS.includes(row.style)&&MODES.includes(row.mode)){
   const target=roster[row.style];
   target.overview??={};
   target.overview[row.mode]=row.mode===mode?target.agent.active:row.active;
  }
 }
 return roster;
}

export function contributions(room){
 const state=room.state,h=room.history.at(-1);
 if(!room.study?.shared||room.closedAt||state.status!=='complete'||!h?.result||
   !h.historyComplete||h.handNo!==state.handNo||!h.publicActions?.some(a=>!a.automatic))return [];
 // Bot-only tournament finishes are not new player encounters.
 if(room.tournament&&room.seats.every((x,i)=>x.kind==='bot'||!state.startStacks[i]))return [];
 const byStyle=new Map();
 for(const [seat,x] of room.seats.entries()){
  if(x.kind!=='bot'||!STYLE_IDS.includes(x.style)||!state.startStacks[seat]||state.away?.includes(seat))continue;
  if(!byStyle.has(x.style))byStyle.set(x.style,new Set());
  for(const action of h.publicActions){
   if(action.seat===seat&&!action.automatic)byStyle.get(x.style).add(action.street);
  }
 }
 return Array.from(byStyle,([style,visited])=>({style,mode:room.study.mode??null,stages:streets.map(k=>Number(visited.has(k)))}));
}

// Both statements run in the same D1 batch as the winning room CAS. V29 hands
// that are still active at rollout contribute only to the lifetime counter.
const receiptGuard=" AND EXISTS (SELECT 1 FROM poker_rooms WHERE code=? AND version=? AND json_extract(payload,'$.study.receipt')=?)";
export function creditIdentity(db,item,receipt){
 return db.prepare('UPDATE poker_agent_roster SET hands=hands+1 WHERE style=?'+receiptGuard).bind(item.style,...receipt);
}
export function credit(db,item,receipt){
 return db.prepare(`UPDATE poker_agent_tracks SET hands=hands+1,
  preflop=preflop+?,flop=flop+?,turn=turn+?,river=river+?
  WHERE style=? AND mode=?${receiptGuard}
  RETURNING style,mode,hands,through,lease,lease_until,manual_at`).bind(...item.stages,item.style,validMode(item.mode),...receipt);
}

export function due(row,now=Date.now()){
 return row&&row.lease_until<=now&&(row.lease||row.hands>=row.through+8||row.hands>0&&!row.through&&!row.manual_at);
}

// A lease covers one (style, mode) pair. Finishing never replaces live counters.
export async function claimTraining(db,style,mode,manual=false,now=Date.now()){
 if(!STYLE_IDS.includes(style))throw Error('style');
 validMode(mode);
 const limit=manual?'manual_at<=?':'(lease IS NOT NULL OR hands>=through+8 OR (hands>0 AND through=0 AND manual_at=0))';
 const extra=manual?',manual_at=?':'';
 const row=await db.prepare(`UPDATE poker_agent_tracks SET lease=?,lease_until=?${extra}
   WHERE style=? AND mode=? AND lease_until<=? AND ${limit} RETURNING *`)
  .bind(crypto.randomUUID(),now+LEASE_MS,...(manual?[now]:[]),style,mode,now,...(manual?[now-MANUAL_DELAY]:[])).first();
 return row?entry(row):null;
}

export async function finishTraining(db,job){
 const pool=await loadRoster(db,job.mode);
 if(!job.lease||pool[job.style].lease!==job.lease||job.until<=Date.now())return false;
 const seed=crypto.getRandomValues(new Uint32Array(1))[0];
 const opponents=STYLE_IDS.map(style=>pool[style].agent.versions.at(-1).settings);
 await trainStyle(job.style,job.agent,seed,Date.now(),{mode:job.mode,stages:job.stages,opponents});
 return !!await db.prepare(`UPDATE poker_agent_tracks SET policy=?,through=?,lease=NULL,lease_until=0
   WHERE style=? AND mode=? AND lease=? AND lease_until>? RETURNING style`)
  .bind(JSON.stringify(job.agent),job.hands,job.style,job.mode,job.lease,Date.now()).first();
}

export async function trainDue(db,items){
 for(const {style,mode} of items){
  try{
   const job=await claimTraining(db,style,mode);
   if(job)await finishTraining(db,job);
  }catch{console.warn('Training interrupted',style,mode);}
 }
}
