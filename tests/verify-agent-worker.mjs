// Run against a fresh build. Isolated in-memory D1, mock players, no outbound network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Miniflare} from 'miniflare';
import {randomUUID} from 'node:crypto';
const root=path.resolve('dist/server'),requests=[];
let holdReply;
const mf=new Miniflare({
 host:'127.0.0.1',port:0,modulesRoot:root,
 modules:['index.js',...fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.js')&&f!=='index.js')]
  .map(file=>({type:'ESModule',path:path.resolve(root,file)})),
 compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],cf:false,
 bindings:{DEEPSEEK_API_KEY:'mock-local',MODEL_API_URL:'https://model.invalid/chat/completions'},
 outboundService:async req=>{
  assert.equal(req.url,'https://model.invalid/chat/completions');
  const body=await req.json(),v=JSON.parse(body.messages[1].content);
  assert.equal(body.model,'deepseek-flash');
  assert.ok(v.analysis?.equity&&v.analysis.options.length);
  requests.push(v);
  if(holdReply)await holdReply;
  const reply=v.style==='loose'&&v.opponents.length===2&&v.legal.fold?{type:'fold'}:v.legal.check?{type:'check',goal:'control'}:{type:'call',amount:v.legal.callAmount,goal:'realize'};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply)}}]});
 }
});
try{
 const db=await mf.getD1Database('DB'),origin='https://agent.test',tags={};
 for(const file of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())
  for(const sql of fs.readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint'))
   await db.prepare(sql.trim()).run();
 async function api(u,url,body,expected=200,extra={}){
  const headers={origin,'content-type':'application/json','oai-authenticated-user-id':'mock-'+u,
   'oai-authenticated-user-email':u+'@example.test','X-Poker-Account':tags[u]||'',...extra};
  const r=await mf.dispatchFetch(origin+url,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)});
  const x=await r.json();
  assert.equal(r.status,expected,JSON.stringify([url,body?.type,x.error,r.status]));return x;
 }
 for(const u of ['a','b']){
  tags[u]=(await api(u,'/api/players')).tag;await api(u,'/api/players',{type:'register',nickname:'Tester'+u});
 }
 const get=(u='a',mode='headsUp')=>api(u,'/api/agents?mode='+mode);
 const edit=async body=>api('a','/api/agents',{requestId:randomUUID(),scope:'site',revision:(await get()).revision,...body});
 const table=(body,u='a')=>api(u,'/api/poker',{requestId:randomUUID(),...body});
 const create=(add={},u)=>table({type:'create',config:{humanSeats:1,aiStyles:['tag'],aiProvider:'deepseek',...add}},u);
 const next=(r,type,extra={},u)=>table({type,code:r.code,handNo:r.state.handNo,street:r.state.street,version:r.version,...extra},u);
 const deal=async add=>next(await create(add),'deal');
 const agent=(b,style='tag')=>b.agents.find(x=>x.style===style);
 const untilDone=async(mode)=>{
  for(let i=0;i<200;i++){
   const b=await get('a',mode);
   if(!b.training)return b;
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw Error('training did not finish');
 };
 async function play(r){
  for(let n=0;n<120;n++){
   if(r.state.status==='complete')return r;
   assert.ok(!r.aiPaused);
   if(r.aiPending){await new Promise(resolve=>setTimeout(resolve,15));r=await next(r,'sync');continue;}
   if(r.state.turn===0){
    const legal=r.state.legal;
    r=await next(r,'action',{action:legal.raise&&r.state.street==='preflop'?{type:'raise',amount:30}:{type:legal.check?'check':'call'}});
   }else r=await next(r,'ai_tick');
  }
  throw Error('no settlement');
 }
 await api('a','/api/agents?mode=prototype',null,400);
 await api('a','/api/agents',{requestId:randomUUID(),revision:0,style:'tag',type:'train',scope:'site',mode:'bad'},400);
 const zero=await get();
 assert.equal(zero.mode,'headsUp');
 assert.equal(await db.prepare('SELECT count(*) AS n FROM poker_agent_tracks').first('n'),40);
 assert.deepEqual(Object.keys(zero.agents[0].overview).sort(),['headsUp','multi','mushroom','squid','tournament']);
 assert.equal(zero.agents.length,8);
 assert.equal(new Set(zero.agents.map(x=>x.id)).size,8);
 assert.equal(await db.prepare('SELECT count(*) AS n FROM poker_agent_roster').first('n'),8);assert.ok(zero.agents.every(x=>!x.hands));
 await api('a','/api/agents',null,409,{'X-Poker-Account':tags.b});
 await api('a','/api/agents',{type:'train'},403,{origin:'https://different.test'});
 const blind=(await api('a','/api/agents',{type:'train',scope:'site',style:'__proto__',revision:0,requestId:randomUUID()},400));
 assert.ok(blind.error);
 const first=await play(await deal({}));
 assert.equal(first.history.length,1);
 assert.ok(first.history[0].aiDecisions.every(d=>d.estimate&&d.policy===1&&d.promptVersion==='seat-agent-v15'));
 const watched=await table({type:'join',code:first.code},'b');
 assert.ok(watched.spectating&&!watched.agent&&!watched.history.length);
 let archive=await untilDone();
 assert.equal(agent(archive).hands,1);assert.equal(agent(archive).trained,6144);
 assert.equal(agent(archive).log.length,1);
 const other=await get('b');
 assert.equal(agent(other).hands,0);assert.deepEqual(agent(other).memory,[]);
 assert.equal(agent(other).siteHands,1);
 assert.equal(agent(other).active,agent(archive).active);
 assert.deepEqual(agent(other).log,agent(archive).log);
 assert.deepEqual(agent(other).versions,agent(archive).versions);
 assert.equal(first.seats[1].agentId,agent(archive).id);
 assert.doesNotMatch(JSON.stringify(archive),/Tester|mock-|deck|hole|secret|publicActions|receipt|seed|user_id/i);
 assert.ok(!/Tester|mock-|receipt|player_id|user_id/i.test(JSON.stringify(requests)));
 await next(first,'close');
 // Distinct rooms finish in parallel for one account. Do not lose either event.
 const [left,right]=await Promise.all([deal({}),deal({})]);
 const fold=r=>next(r,'action',{action:{type:'fold'}});
 const settlements=await Promise.all([fold(left),fold(right)]);
 assert.equal(agent(await get()).hands,3);
 assert.equal(agent(await get('b')).siteHands,3);
 await next(settlements[0],'auto_show',{enabled:true});
 assert.equal(agent(await get('b')).siteHands,3);
 assert.equal(agent(await get()).hands,3);
 // An old in-flight hand must not repopulate a cleared profile.
 const old=await deal({});
 const cleared=await edit({type:'clear',style:'tag'});
 assert.equal(agent(cleared).hands,0);assert.equal(agent(cleared).trained,6144);assert.equal(agent(cleared).siteHands,3);
 await fold(old);assert.equal(agent(await get()).hands,0);
 await edit({type:'memory',enabled:false});
 const paused=await fold(await deal({}));assert.equal(agent(await get()).hands,0);
 assert.equal(agent(await get('b')).siteHands,5);
 assert.equal(paused.seats[1].agentVersion,agent(await get('b')).active);
 await next(paused,'close');
 await edit({type:'memory',enabled:true});
 const twins=await fold(await deal({aiStyles:['lag','lag']}));
 assert.equal(agent(await untilDone('multi'),'lag').hands,1);
 await next(twins,'close');
 const held=await edit({type:'pin',style:'lag',number:1});
 assert.ok(agent(held,'lag').pinned);
 const follower=agent(await get('b'),'lag');
 assert.ok(!follower.pinned&&follower.hands===0&&follower.siteHands===1);
 assert.equal(follower.active,agent(held,'lag').active);
 await api('a','/api/agents',{type:'clear',style:'lag',requestId:randomUUID(),revision:0},409);
 const retry={type:'auto',style:'lag',requestId:randomUUID(),revision:held.revision};
 const released=await api('a','/api/agents',retry);
 assert.equal((await api('a','/api/agents',retry)).revision,released.revision);
 const before=requests.length;
 const trained=await edit({type:'train',style:'expert'});
 assert.equal(trained.training,'expert');
 assert.equal(agent(await untilDone(),'expert').trained,6144);
 assert.equal(requests.length,before);
 // A friends room can contain an AI, but must never update either personal book.
 let m=await create({humanSeats:2,aiStyles:['expert'],aiProvider:'rules'});
 m=await next(m,'deal');if(m.state.status==='playing')m=await fold(m);
 assert.equal(agent(await get(),'expert').hands,0);
 assert.equal(agent(await get('b'),'expert').siteHands,1);
 assert.equal(agent(await get('b'),'expert').hands,0);
 // Prove retrieval from different, already closed rooms. Each first-in open uses
 // a real server transition and the mock adapter only ever sees seat-local data.
 for(let i=0;i<9;i++){
  const begin=requests.length;
  const played=await play(await deal({aiStyles:['expert']}));
  const request=requests[begin];
  assert.equal(request.street,'preflop');
  if(i===0)assert.equal(request.agent.reads.length,0);
  if(i===8){
   assert.equal(request.agent.reads[0].window,'career');
   assert.equal(request.agent.reads[0].pattern,'frequent_raiser');
   assert.equal(request.agent.reads[0].n,8);
  }
  await next(played,'close');
 }
 assert.equal(agent(await untilDone(),'expert').hands,9);
 const afterSwitch=requests.length;
 const newStyle=await play(await deal({aiStyles:['gto']}));
 assert.equal(requests[afterSwitch].agent.reads.length,0);
 await next(newStyle,'close');
 const oldScope=requests.length;
 const newMode=await play(await deal({aiStyles:['expert'],sideGame:'squid'}));
 assert.equal(requests[oldScope].agent.reads.length,0);
 await next(newMode,'close');
 const split=await untilDone('squid');
 assert.equal(agent(split,'expert').modeHands,1);
 assert.equal(agent(split,'expert').trained,6144+(agent(split,'expert').log[0].replay?.n||0));
 const book=await untilDone();
 assert.equal(agent(book,'expert').modeHands,10);
 assert.equal(agent(book,'expert').memory.length,2);
 assert.equal(agent(book,'expert').trained,2*6144);
 assert.equal(agent(book,'expert').siteHands,11);
 assert.equal(agent(await get('b'),'expert').siteHands,11);
 assert.equal(agent(await get('b'),'expert').hands,0);
 // An account update with a stale revision cannot roll back a newer training result.
 await api('a','/api/agents',{type:'pin',style:'expert',number:1,requestId:randomUUID(),revision:book.revision-1},409);
 // The same style appears in two accounts, two rooms settle concurrently, neither can learn twice.
 const duos=await Promise.all(['a','b'].map(async u=>next(await create({aiStyles:['tight']},u),'deal',{},u)));
 assert.equal(duos[0].seats[1].agentId,duos[1].seats[1].agentId);
 assert.ok(duos.every(x=>x.seats[1].agentVersion===1));
 const sendFold=(r,u,requestId)=>table({type:'action',code:r.code,version:r.version,street:'preflop',handNo:1,
  requestId,action:{type:'fold'}},u);
 const id=randomUUID();
 await Promise.all([sendFold(duos[0],'a',id),sendFold(duos[1],'b',randomUUID())]);
 await sendFold(duos[0],'a',id);
 const settled=await untilDone(),second=await get('b');
 assert.equal(agent(settled,'tight').siteHands,2);assert.equal(agent(second,'tight').siteHands,2);
 assert.equal(agent(settled,'tight').hands,1);assert.equal(agent(second,'tight').hands,1);
 assert.equal(agent(second,'tight').attempts,1);
 await edit({type:'clear',style:'tight'});
 assert.equal(agent(await get(),'tight').hands,0);
 assert.equal(agent(await get('b'),'tight').hands,1);
 assert.equal(agent(await get('b'),'tight').siteHands,2);

 // Two signed-in humans plus a bot. The last human action arrives from the guest.
 let group=await create({humanSeats:2,aiStyles:['aggro']});
 const seated=await table({type:'join',code:group.code,seat:0,user:'spoof',name:'spoof'},'b');
 assert.equal(seated.viewer,1);
 assert.equal(seated.seats[1].name,'Testerb');
 group=await next(group,'sync');
 assert.equal(group.guests.length,0);assert.equal(group.readyCount,3);
 group=await next(group,'deal');
 assert.equal(group.state.turn,0);
 group=await fold(group);
 group=await next(group,'action',{action:{type:'fold'}},'b');
 assert.equal(group.state.status,'complete');
 const joined=await untilDone('multi');
 assert.equal(agent(joined,'aggro').siteHands,1);
 assert.equal(agent(joined,'aggro').hands,0);assert.equal(agent(await get('b'),'aggro').hands,0);
 assert.ok(!group.agent);

 // A chat seat is the final actor and retries its own request. Its settlement
 // must share the room CAS and the same global credit path as the browser.
 let dotted=await deal({dotSeat:true,aiStyles:['loose']});
 dotted=await next(dotted,'action',{action:{type:'raise',amount:30}});
 dotted=await next(dotted,'ai_tick');
 for(let i=0;i<50&&dotted.aiPending;i++){
  await new Promise(resolve=>setTimeout(resolve,20));
  dotted=await next(dotted,'sync');
 }
 assert.equal(dotted.state.turn,2);
 const rpc={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'play_poker_dot_action',arguments:{
  room_code:dotted.code,request_id:randomUUID(),version:dotted.version,hand_no:dotted.state.handNo,street:dotted.state.street,action:{type:'fold'}}}};
 for(let i=0;i<2;i++){
  const reply=await api('a','/mcp',rpc);
  assert.ok(!reply.result.isError,reply.result.content[0].text.slice(0,80));
  assert.equal(JSON.parse(reply.result.content[0].text).state.status,'complete');
 }
 const dotProfile=agent(await untilDone('multi'),'loose');
 assert.equal(dotProfile.siteHands,1);assert.equal(dotProfile.hands,0);
 assert.equal(dotProfile.attempts,1);

 // Only public settings can be selected. A personal control cannot reset another person's data.
 const trial=agent(await get('b'),'tight');
 assert.ok(trial.hands===1);
 await api('b','/api/agents',{type:'pin',scope:'site',style:'tight',number:987654,settings:{size:10000},revision:(await get('b')).revision,requestId:randomUUID()},400);
 // Use the same identity for all five modes. Only the selected branch may
 // receive the settlement, promotion attempt, cooldown or pin.
 const balanceMode=async mode=>agent(await untilDone(mode),'balanced');
 let life=0;
 for(const [mode,extra] of [
  ['headsUp',{}],['multi',{aiStyles:['balanced','balanced']}],['squid',{sideGame:'squid'}],
  ['mushroom',{sideGame:'mushroom',aiStyles:['balanced','balanced']}],['tournament',{mode:'tournament'}]
 ]){
  const before=requests.length;
  const ctx=await deal({aiStyles:['balanced'],...extra});
  assert.equal(ctx.strategyMode,mode);
  const end=await play(ctx);
  assert.ok(requests.length>before);
  assert.ok(requests.slice(before).every(v=>v.agent.mode===mode));
  if(mode!=='headsUp')assert.ok(requests.slice(before).every(v=>v.agent.plan&&v.agent.parameters&&!v.agent.adjustment));
  assert.ok(end.history[0].aiDecisions.every(d=>d.mode===mode));
  await next(end,'close');
  const a=await balanceMode(mode);
  assert.equal(a.id,'BAL');assert.equal(a.siteHands,++life);assert.equal(a.modeHands,1);
  assert.equal(a.trained,6144+(a.log[0].replay?.n||0));assert.equal(a.attempts,1);assert.equal(a.log[0].mode,mode);
  assert.equal((await balanceMode('headsUp')).attempts,1);
 }
 const prior=(await balanceMode('squid')).active;
 const fixed=await edit({type:'pin',mode:'squid',style:'balanced',number:1});
 assert.equal(fixed.mode,'squid');assert.equal(agent(fixed,'balanced').pin.number,1);
 assert.equal((await balanceMode('mushroom')).pin,null);
 assert.equal(agent(await get('b','squid'),'balanced').pin,null);
 assert.equal(agent(await get('b','squid'),'balanced').active,prior);
 assert.equal(agent(await get('b','squid'),'balanced').hands,0);
 const manual=await edit({type:'train',style:'balanced',mode:'mushroom'});
 assert.equal(manual.training,'balanced');
 const another=await edit({type:'train',style:'balanced',mode:'multi'});
 assert.equal(another.training,'balanced');
 assert.equal((await balanceMode('multi')).attempts,2);
 assert.equal((await balanceMode('mushroom')).attempts,2);
 assert.equal((await balanceMode('squid')).attempts,1);
 const tracks=await db.prepare('SELECT * FROM poker_agent_tracks').all();
 assert.equal(tracks.results.length,40);
 assert.doesNotMatch(JSON.stringify(tracks.results),/Tester|mock-|scenes|roomCode|publicActions|nickname|user_id|receipt|hole|board|deck|faced|pinned/);
 const globalRows=await db.prepare('SELECT * FROM poker_agent_roster').all();
 assert.equal(globalRows.results.length,8);
 for(const x of globalRows.results){
  assert.doesNotMatch(x.policy,/Tester|mock-|scenes|roomCode|publicActions|nickname|user_id|receipt|hole|board|deck|faced|pinned/);
 }
 const raw=await db.prepare('SELECT data FROM poker_agent_books').all();
 assert.equal(raw.results.length,2);
 for(const row of raw.results)assert.doesNotMatch(row.data,/Tester|mock-|hole|deck|publicActions|PRIVATE|roomCode|receipt/);
 // This fixture uses only the worker's local D1 database and intercepted network.
 let co=await create({humanSeats:2,aiStyles:['balanced'],mode:'tournament'});
 assert.equal((await table({type:'join',code:co.code},'b')).viewer,1);
 co=await next(co,'sync');
 assert.equal(co.guests.length,0);
 const command=(type,extra={})=>({type,code:co.code,version:co.version,handNo:co.state.handNo,street:co.state.street,...extra});
 await api('b','/api/poker',{...command('offline_cover',{enabled:true}),requestId:randomUUID()},400);
 co=await next(co,'offline_cover',{enabled:true});
 co=await next(co,'deal');
 co=await next(co,'time_card');
 assert.ok(co.timeCardUsed);assert.equal(co.seats[0].timeCards,1);
 await api('a','/api/poker',{...command('time_card'),requestId:randomUUID()},400);
 co=await next(co,'action',{action:{type:'call'}});
 co=await next(co,'action',{action:{type:'call'}},'b');
 assert.equal(co.state.turn,2);assert.equal(co.timeCardUsed,false);
 const callCount=requests.length;
 await db.prepare("UPDATE poker_presence SET seen_at=? WHERE code=? AND user_id=(SELECT owner FROM poker_rooms WHERE code=?)")
  .bind(Date.now()-95000,co.code,co.code).run();
 co=await next(co,'sync',{},'b');
 assert.ok(co.covering&&co.canDeal);assert.equal(co.aiProvider,'rules');
 assert.equal(co.seats[0].timeCards,1);
 assert.ok(co.state.publicActions.some(x=>x.seat===2));
 assert.equal(requests.length,callCount);
 co=await next(co,'sync');assert.ok(co.covering&&co.isOwner);
 await next(co,'close');
 console.log('Worker passed one time card per turn, consent, host absence, free takeover and reconnect.');
 for(const u of ['c','d']){
  tags[u]=(await api(u,'/api/players')).tag;await api(u,'/api/players',{type:'register',nickname:'Tester'+u});
 }
 const enter=(r,u)=>table({type:'join',code:r.code},u);
 const poll=(r,u='a')=>table({type:'sync',code:r.code},u);
 const friends=()=>create({humanSeats:3,aiStyles:[],aiProvider:'rules',initialStack:3456});
 // A seat lookup reveals no names, does not reserve, and grants no access.
 let pickRoom=await friends();
 const lookup=await table({type:'seat_options',code:pickRoom.code},'c');
 assert.deepEqual(lookup.openSeats,[1,2]);
 assert.deepEqual(Object.keys(lookup).sort(),['aiPending','code','handNo','locked','openSeats']);
 assert.equal((await poll(pickRoom)).guests.length,0);
 await api('c','/api/poker',{type:'sync',code:pickRoom.code,requestId:randomUUID()},403);
 const pick=(u,preferredSeat,expected=200,requestId=randomUUID())=>api(u,'/api/poker',
  {type:'join',code:pickRoom.code,preferredSeat,requestId},expected);
 const originalRequest=randomUUID();
 pickRoom=await pick('a',2,200,originalRequest);
 assert.ok(pickRoom.isOwner&&pickRoom.viewer===2);
 assert.deepEqual(pickRoom.openSeats,[0,1]);
 assert.equal((await pick('b',0)).viewer,0);
 const back=await pick('a',1);
 assert.equal(back.viewer,1);
 assert.equal((await pick('a',2,200,originalRequest)).viewer,1);
 await pick('c',0,400);
 pickRoom=await next(await poll(pickRoom),'deal');
 assert.deepEqual(pickRoom.openSeats,[]);
 await pick('b',2,400);
 assert.equal((await pick('c',2)).pendingSeat,2);
 const pickedState=await poll(pickRoom);
 assert.deepEqual(pickedState.state,pickRoom.state);
 assert.equal(pickedState.deadline,pickRoom.deadline);
 await next(pickedState,'close');
 pickRoom=await friends();
 const race=await Promise.all(['b','c'].map(u=>mf.dispatchFetch(origin+'/api/poker',{method:'POST',
  headers:{origin,'content-type':'application/json','oai-authenticated-user-id':'mock-'+u,
   'oai-authenticated-user-email':u+'@example.test','X-Poker-Account':tags[u]},
  body:JSON.stringify({requestId:randomUUID(),type:'join',code:pickRoom.code,preferredSeat:2})})));
 assert.equal(race.filter(r=>r.status===200).length,1);
 assert.ok(race.some(r=>[400,409].includes(r.status)));
 await Promise.all(race.map(r=>r.json()));
 pickRoom=await poll(pickRoom);
 assert.equal(pickRoom.readyCount,2);assert.deepEqual(pickRoom.openSeats,[1]);
 assert.equal(pickRoom.guests.length,0);
 await next(pickRoom,'close');
 pickRoom=await create({humanSeats:3,aiStyles:[],aiProvider:'rules',mode:'tournament'});
 const optingOut=await pick('b',2);
 await next(optingOut,'stand',{enabled:true},'b');
 await enter(pickRoom,'c');
 pickRoom=await next(await poll(pickRoom),'deal');
 assert.equal(pickRoom.tournament.survivors,2);
 const watching=await poll(pickRoom,'b');
 assert.ok(watching.spectating&&!watching.openSeats.length);
 assert.ok(watching.state.players.every(p=>!p.hole.length));
 await next(pickRoom,'close');
 console.log('Seat choice lookup, host relocation, atomic conflicts and first-card locks passed.');
 // Three identities, two vacancies and a duplicate request from another tab.
 let seats=await friends();
 await api('c','/api/poker',{type:'sync',code:seats.code,requestId:randomUUID()},403);
 const arrivals=await Promise.all(['b','b','c','d'].map(u=>enter(seats,u)));
 assert.equal(arrivals[0].viewer,arrivals[1].viewer);
 assert.deepEqual([arrivals[0].viewer,arrivals[2].viewer,arrivals[3].viewer].sort(),[-1,1,2]);
 seats=await poll(seats);
 assert.equal(seats.version,2);assert.equal(seats.guests.length,1);
 assert.deepEqual(seats.state.players.map(x=>x.stack),[3456,3456,3456]);
 assert.equal(new Set(seats.seats.map(x=>x.name)).size,3);
 await next(seats,'close');
 await api('c','/api/poker',{type:'join',code:seats.code,requestId:randomUUID()},409);
 // A new spectator gets no live cards or retrospective access. The host can veto the reservation.
 let late=await friends();
 await enter(late,'b');late=await next(await poll(late),'deal');
 const reservation=await enter(late,'c');
 assert.equal(reservation.pendingSeat,2);assert.ok(reservation.spectating);
 assert.equal(reservation.history.length,0);assert.ok(reservation.state.players.every(p=>!p.hole.length));
 await api('c','/api/poker',{type:'action',code:late.code,requestId:randomUUID()},403);
 const snapshot=await poll(late);
 assert.deepEqual(snapshot.state,late.state);assert.equal(snapshot.deadline,late.deadline);
 late=await next(snapshot,'manage_seat',{seat:2,enabled:false});
 assert.ok((await enter(late,'c')).seatHeld);
 assert.equal((await poll(late,'c')).pendingSeat,-1);
 late=await poll(late);
 late=await next(late,'seat_guest',{ticket:late.guests[0].ticket});
 late=await fold(late);late=await next(late,'deal');
 const promoted=await poll(late,'c');
 assert.equal(promoted.viewer,2);assert.equal(promoted.state.players[2].hole.length,2);
 assert.equal(promoted.history.length,0);
 await next(late,'close');
 const event=await deal({humanSeats:3,aiStyles:['tight'],mode:'tournament'});
 assert.ok((await enter(event,'c')).spectating);
 assert.equal((await poll(event)).version,event.version);
 await next(event,'close');
 // Do not bump the room version under a live AI lease. A subsequent sync or the deal seats the guests.
 let busy=await deal({humanSeats:3,aiStyles:['tag']});
 busy=await next(busy,'action',{action:{type:'call'}});
 let release;
 holdReply=new Promise(resolve=>release=resolve);
 const startCalls=requests.length;
 busy=await next(busy,'ai_tick');
 try{
  assert.ok(busy.aiPending);
  for(const user of ['b','c']){
   const wait=await enter(busy,user);
   assert.ok(wait.spectating);assert.equal(wait.version,busy.version);
  }
 }finally{release();holdReply=null;}
 for(let i=0;i<60&&busy.aiPending;i++){
  await new Promise(resolve=>setTimeout(resolve,20));busy=await poll(busy);
 }
 assert.ok(!busy.aiPending);assert.equal(requests.length,startCalls+1);
 assert.equal((await poll(busy,'b')).pendingSeat,1);
 busy=await play(await poll(busy));
 busy=await next(busy,'deal');
 assert.equal(busy.seats[1].name,'Testerb');assert.equal(busy.seats[2].name,'Testerc');
 assert.equal((await poll(busy,'c')).viewer,2);assert.equal(busy.strategyMode,'multi');
 await next(busy,'close');
 console.log('Automatic seats, concurrent joins, guest privacy, host control, locked tournaments and in-flight model turns passed.');
 const ranks=async u=>{
  for(let i=0;i<10;i++){
   const page=await api(u,'/api/players?part=scores');
   if(!page.indexing)return page.rows;
  }
  throw Error('scores did not finish');
 };
 const beforeRanks=await ranks('a');
 const mineHU=rows=>rows.find(x=>x.mine&&x.mode==='headsUp');
 const huStart=mineHU(beforeRanks);
 assert.ok(huStart&&beforeRanks.some(x=>x.kind==='bot'));
 assert.ok(beforeRanks.every(r=>r.hands>0&&Number.isSafeInteger(r.points)));
 assert.ok(beforeRanks.every(r=>Object.keys(r).sort().join(',')==='hands,kind,mine,mode,name,partial,points'));
 assert.doesNotMatch(JSON.stringify(beforeRanks),/mock-|roomCode|hole|deck|publicActions|token|@example/);
 assert.deepEqual(beforeRanks,await ranks('a'));
 const tally=await deal({aiStyles:['tag']});
 assert.equal(tally.initialStack,10000);
 const fee=await next(tally,'time_card');
 const complete=await fold(fee);
 assert.equal(complete.tablePoints[0].headsUp.points,-5);
 assert.equal(complete.tablePoints[1].headsUp.points,5);
 assert.ok(!('tablePoints' in await enter(complete,'c')));
 const topped=await next(complete,'rebuy',{seat:0});
 assert.equal(topped.state.players[0].stack,19985);
 await next(topped,'close');
 const later=await ranks('a');
 assert.equal(mineHU(later).points,huStart.points-5);
 assert.equal(mineHU(later).hands,huStart.hands+1);
 assert.ok((await ranks('b')).every(r=>!r.mine||r.name==='Testerb'));
 // Force a historical, pre-scorecard snapshot to be rebuilt without rewriting its room.
 await db.prepare("UPDATE poker_rooms SET payload=json_remove(payload,'$.scorecard') WHERE code=?").bind(complete.code).run();
 await db.prepare('DELETE FROM poker_room_scores WHERE code=?').bind(complete.code).run();
 const archiveVersion=await db.prepare('SELECT version FROM poker_rooms WHERE code=?').bind(complete.code).first('version');
 assert.deepEqual(await ranks('a'),later);
 assert.equal(await db.prepare('SELECT version FROM poker_rooms WHERE code=?').bind(complete.code).first('version'),archiveVersion);
 console.log('Worker score index, net points, default chips, no double counting, private identities and archived backfill passed.');
 console.log('Passed: isolated DB, model packet and call echo, owner-only review, simultaneous settlements, reset epoch, duplicate seats, separate accounts, manual and automatic training, shared policy, cross-account CAS, two humans and dot replay.');
}finally{await mf.dispose();}
