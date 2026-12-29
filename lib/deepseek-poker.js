import {MAX_RETRIES,requestJSON,retryDelay} from './model-api.js';
import {requireModel,DEFAULT_MODEL} from './poker-models.js';
import {AGENT_VERSION,GOALS,decisionPacket,observeSeat,rememberAction,markAgentTurn} from './table-agent.js';
import {decisionEvidence} from './agent-analysis.js';
import {attachCareer} from './agent-memory.js';
import {recordAttempt} from './agent-metrics.js';
import {decisionPrompt} from './poker-styles.js';
import {contextView,parseExplanation,safeDiagnostic} from './poker-context.js';
import {act,legalActions} from './multi-engine.js';
import {tick,soloTrainingFold,botFinal} from './poker-room.js';
export const PROMPT_VERSION=AGENT_VERSION;
export const MAX_TOKENS=256, MAX_INPUT=200000, TIMEOUT_MS=15000;
const reasons=new Set(['deepseek','timeout','unavailable','invalid','quota','expired','context_limit']);
export function publicStatus(s){return reasons.has(s)?s:null;}
export function eligible(r){return r.config.aiProvider==='deepseek'&&r.state.status==='playing'&&r.seats[r.state.turn]?.kind==='bot'&&!botFinal(r);}
function actionShape(value){if(!value||typeof value!=='object'||Array.isArray(value)||!['fold','check','call','raise','allin'].includes(value.type))throw Error('invalid');const keys=Object.keys(value);if(keys.some(k=>k!=='type'&&k!=='amount'))throw Error('invalid');if(value.type==='raise'){if(!Number.isSafeInteger(value.amount))throw Error('invalid');}else if('amount'in value)throw Error('invalid');const action=value.type==='raise'?{type:value.type,amount:value.amount}:{type:value.type};return action;}
export function validateAction(value,state){
 const action=actionShape(value),legal=state.legal??legalActions(state,state.turn);
 if(!legal[action.type]||action.type==='raise'&&(!Number.isSafeInteger(action.amount)||action.amount<legal.minRaiseTo||action.amount>legal.maxRaiseTo))
  throw Error('illegal');
 return action;
}
export async function askDeepSeek(observation,key,{endpoint,fetcher=fetch,timeout=TIMEOUT_MS,model=DEFAULT_MODEL,metrics={}}={}){
 if(!key)return {reason:'unavailable'};
 // Standalone engine callers can supply a state. Live agents receive only an isolated view.
 const view=observation.players?contextView(observation):observation;
 if(JSON.stringify(view).length>MAX_INPUT)return {reason:'context_limit',invalidStage:'input_limit'};
 const packet=decisionPacket(view),input=JSON.stringify(packet);
 const messages=[{role:'system',content:decisionPrompt(packet.style,packet)},{role:'user',content:input}];
 metrics.inputBytes=new TextEncoder().encode(JSON.stringify(messages)).length;
 const response=await requestJSON(key,{model:requireModel(model),max_tokens:MAX_TOKENS,messages},{endpoint,fetcher,timeout,metrics});
 if(response.reason)return response;
 let stage='action_json';
 try{
  const value=JSON.parse(response.content);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['type','amount','reasonCodes','goal','summary'].includes(k)))return {reason:'invalid',invalidStage:'action_schema'};
  // Tolerate only an exact echo. The engine still chooses the amount and enforces the turn.
  if(value.type==='call'&&view.legal.call&&Number.isSafeInteger(value.amount)&&value.amount===view.legal.callAmount)delete value.amount;
  const action={type:value.type,...('amount'in value?{amount:value.amount}:{})};
  stage='action_schema';actionShape(action);
  stage='action_legality';
  return {action:validateAction(action,view),reason:'deepseek',goal:GOALS.includes(value.goal)?value.goal:undefined,
   explanation:parseExplanation(value,view)};
 }catch{return {reason:'invalid',invalidStage:safeDiagnostic(stage)};}
}
// One short, durable lease per attempt. A disconnected tab cannot strand all four attempts.
export const ATTEMPT_MS=TIMEOUT_MS+5000;
export async function aiTick({row,user,requestId,key,endpoint,store,now=Date.now,ask=askDeepSeek,defer,log,book,replyMs=0}){
 if(user!==row.owner)throw Error('owner');
 const room=JSON.parse(row.payload);
 attachCareer(room,book);
 if(!eligible(room)||room.aiPaused||room.closedAt)throw Error('turn');
 const previous=room.aiPending,start=now(),processed=user+':'+requestId;
 if(room.processed.includes(processed)||previous&&(previous.retryAt??previous.until)>start)return row;
 const p=room.state.turn,model=requireModel(room.config.aiModel);
 markAgentTurn(room,start);
 const attempt=(previous?.attempt??0)+1;
 if(previous?.attempt&&!previous.retryAt)recordAttempt(room,model,previous.attempt,'expired',{},start);
 const trace={event:'poker.ai',turn:previous?.id??crypto.randomUUID(),model,hand:room.state.handNo,
  street:room.state.street,seat:p,attempt};
 room.processed=[...room.processed,processed].slice(-600);
 function pause(reason){
  room.aiPaused=room.aiStatus=publicStatus(reason)||'invalid';
  delete room.aiPending;
 }
 async function commit(version,summary){
  if(!await store.cas(row.code,version,room)){
   log?.({...trace,phase:'discarded'});
   return store.read(row.code);
  }
  if(summary)log?.({...trace,...summary});
  return {...row,payload:JSON.stringify(room),version:version+1};
 }
 // A legacy lease has no durable counter. Do not issue an unaccounted additional request.
 if(previous&&(!previous.attempt||attempt>MAX_RETRIES+1)){
  pause('expired');
  log?.({...trace,phase:'interrupted',attempt:previous.attempt??0});
  return commit(row.version);
 }
 const pending={id:trace.turn,attempt,startedAt:previous?.startedAt??start,
  queueMs:previous?.queueMs??Math.max(0,start-room.agents.ready.at),until:start+ATTEMPT_MS};
 room.aiPending=pending;
 const lock=store.cas(row.code,row.version,room);
 const locked={...row,version:row.version+1,payload:JSON.stringify(room)};
 async function run(){
  if(!await lock)return store.read(row.code);
  log?.({...trace,phase:'start',recovered:!!previous&&!previous.retryAt});
  const metrics={};
  let evidence;
  let result={reason:'unavailable',retryable:false};
  if(key&&now()<pending.until){
   metrics.queueMs=pending.queueMs;
   try{
    const observation=observeSeat(room,soloTrainingFold(room),now());
    evidence=decisionEvidence(observation);
    result=await ask(observation,key,{model,endpoint,metrics,timeout:Math.min(TIMEOUT_MS,Math.max(1,pending.until-now()-500))});
    if(result?.reason==='deepseek'){
     try{result={...result,action:validateAction(result.action,room.state)};}
     catch{result={reason:'invalid',invalidStage:'action_legality'};}
    }
   }catch{result={reason:'unavailable',invalidStage:'transport'};}
  }
  const finished=now();
  if(finished>=pending.until)result={reason:'timeout'};
  const delay=retryDelay(result,attempt);
  if(result?.reason==='deepseek')metrics.decisionMs=finished-pending.startedAt;
  if(metrics.networkMs!=null)recordAttempt(room,model,attempt,publicStatus(result?.reason)||'invalid',metrics,finished);
  if(result?.reason==='deepseek'&&result.action){
   const action=result.action;
   room.aiDecisions=[...(room.aiDecisions||[]),{seat:p,street:room.state.street,action,source:'deepseek',
    codes:result.explanation?.codes||[],...evidence,version:locked.version,promptVersion:PROMPT_VERSION,model,
    invalidStage:null,time:finished,attempts:attempt,elapsedMs:finished-pending.startedAt}];
   rememberAction(room,action,result.goal,result.explanation?.codes);
   room.state=act(room.state,p,action,room.seats);
   room.aiStatus='deepseek';
   delete room.aiPending;
   tick(room);
  }else if(delay!==null){
   pending.retryAt=finished+delay;
   pending.reason=publicStatus(result.reason);
  }else pause(result?.reason==='deepseek'?'invalid':result?.reason);
  return commit(locked.version,{phase:delay!==null?'retry':'finish',elapsedMs:finished-start,
   status:publicStatus(result?.reason),httpStatus:result?.httpStatus,...metrics,stage:safeDiagnostic(result?.invalidStage)});
 }
 const work=run();
 if(!defer)return work;
 // Register before awaiting D1, including the window where the initiating client may leave.
 defer(work.catch(()=>log?.({...trace,phase:'worker_error'})));
 if(!await lock)return work;
 if(!replyMs)return locked;
 // Return fast decisions on this same request. Slow calls stay in the background.
 let timer;
 try{
  return await Promise.race([work,new Promise(resolve=>{timer=setTimeout(()=>resolve(locked),replyMs);})]);
 }finally{clearTimeout(timer);}
}
