import {MODEL_LEASE_MS,requestJSON,retryPrediction} from './model-api.js';
import {requireModel,DEFAULT_MODEL} from './poker-models.js';
import {tournamentView} from './tournament.js';
import {decisionPrompt} from './poker-styles.js';
import {publicReads,contextView,parseExplanation,safeDiagnostic} from './poker-context.js';
import {act} from './multi-engine.js';
import {tick,soloTrainingFold} from './poker-room.js';
export const PROMPT_VERSION='public-context-v9';
export const MAX_TOKENS=256, MAX_INPUT=200000, TIMEOUT_MS=15000;
const reasons=new Set(['deepseek','timeout','unavailable','invalid','quota','expired','context_limit']);
export function publicStatus(s){return reasons.has(s)?s:null;}
function modelState(room,now){const t=tournamentView(room,now);return {...room.state,recentPublicReads:publicReads(room.history,room.state.handNo,room.seats.length),tournamentPublic:{mode:t?'tournament':'practice',handLevel:room.handLevel??null,scheduledLevel:t?.level??null,nextLevelAt:t?.nextLevelAt??null,serverNow:now,levelDurationMs:t?.levelDurationMs??null,trainingFoldBest:soloTrainingFold(room)}};}
export function eligible(r){return r.config.aiProvider==='deepseek'&&r.state.status==='playing'&&r.seats[r.state.turn]?.kind==='bot';}
function actionShape(value){if(!value||typeof value!=='object'||Array.isArray(value)||!['fold','check','call','raise','allin'].includes(value.type))throw Error('invalid');const keys=Object.keys(value);if(keys.some(k=>k!=='type'&&k!=='amount'))throw Error('invalid');if(value.type==='raise'){if(!Number.isSafeInteger(value.amount))throw Error('invalid');}else if('amount'in value)throw Error('invalid');const action=value.type==='raise'?{type:value.type,amount:value.amount}:{type:value.type};return action;}
export function validateAction(value,state){const action=actionShape(value);act(state,state.turn,action);return action;}
export async function askDeepSeek(state,key,{endpoint,fetcher=fetch,timeout=TIMEOUT_MS,model=DEFAULT_MODEL}={}){
 if(!key)return {reason:'unavailable'};
 const view=contextView(state),input=JSON.stringify(view);if(input.length>MAX_INPUT)return {reason:'context_limit',invalidStage:'input_limit'};
 const response=await requestJSON(key,{
  model:requireModel(model),max_tokens:MAX_TOKENS,
  messages:[{role:'system',content:decisionPrompt(view.style,view)},{role:'user',content:input}]
 },{endpoint,fetcher,timeout});
 if(response.reason)return response;
 let stage='action_json';
 try{
  const value=JSON.parse(response.content);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['type','amount','reasonCodes','summary'].includes(k)))return {reason:'invalid',invalidStage:'action_schema'};
  const action={type:value.type,...('amount'in value?{amount:value.amount}:{})};
  stage='action_schema';actionShape(action);
  stage='action_legality';
  return {action:validateAction(action,state),reason:'deepseek',explanation:parseExplanation(value,state)};
 }catch{return {reason:'invalid',invalidStage:safeDiagnostic(stage)};}
}
// Store CAS is the durable lock. No network call occurs until that lock is reserved.
export async function aiTick({row,user,requestId,key,endpoint,store,now=Date.now,ask=askDeepSeek,sleep=undefined}){
 if(user!==row.owner)throw Error('owner');const room=JSON.parse(row.payload);if(!eligible(room)||room.aiPaused)throw Error('turn');
 const processed=user+':'+requestId;
 async function commit(r,version){const changed=await store.cas(row.code,version,r);return changed?{...row,payload:JSON.stringify(r),version:version+1}:await store.read(row.code);}
 function pause(r,reason){r.aiPaused=publicStatus(reason)||'invalid';r.aiStatus=r.aiPaused;delete r.aiPending;return r;}
 function apply(r,decision){const p=r.state.turn,action=decision.action;r.aiDecisions=[...(r.aiDecisions||[]),{seat:p,street:r.state.street,action,source:publicStatus(decision.reason)||'invalid',codes:decision.explanation?.codes||[],version:row.version+1,promptVersion:PROMPT_VERSION,model:requireModel(r.config.aiModel),invalidStage:safeDiagnostic(decision.invalidStage),time:now()}];r.state=act(r.state,p,action);r.aiStatus=publicStatus(decision.reason)||'invalid';delete r.aiPending;return tick(r);}
 if(room.aiPending){if(room.aiPending.until>now())return row;room.processed=[...room.processed,processed].slice(-600);return commit(pause(room,'expired'),row.version);}
 room.aiPending={id:crypto.randomUUID(),until:now()+MODEL_LEASE_MS};room.processed=[...room.processed,processed].slice(-600);
 const locked=await store.cas(row.code,row.version,room);if(!locked)return store.read(row.code);
 let result={reason:'unavailable'};
 if(key){
  const state=modelState(room,now()),model=requireModel(room.config.aiModel);
  result=await retryPrediction(()=>ask(state,key,{model,endpoint}),{sleep,canRetry:async()=>{
   const latest=await store.read(row.code);
   return latest?.version===row.version+1&&now()+TIMEOUT_MS<room.aiPending.until;
  }});
 }
 if(now()>=room.aiPending.until)result={reason:'expired'};
 if(result.reason!=='deepseek'||!result.action)return commit(pause(room,result.reason==='deepseek'?'invalid':result.reason),row.version+1);
 // Version CAS rejects any expired-lease fallback or intervening update, including late API responses.
 return commit(apply(room,result),row.version+1);
}
