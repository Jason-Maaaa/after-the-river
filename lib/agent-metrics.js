import {AI_MODELS} from './poker-models.js';

const LIMIT=200;
const sampleFields=['inputBytes','headersMs','networkMs','httpStatus','inputTokens','outputTokens','cachedTokens','queueMs','decisionMs'];

// No credentials, prompts, player identities, cards, or model prose are persisted in this sample window.
export function recordAttempt(room,model,attempt,status,metrics,at){
 const sample={model,attempt,status,at};
 for(const field of sampleFields){
  if(Number.isSafeInteger(metrics[field])&&metrics[field]>=0)sample[field]=metrics[field];
 }
 room.modelSamples??=[];
 room.modelSamples.push(sample);
 if(room.modelSamples.length>LIMIT)room.modelSamples.splice(0,room.modelSamples.length-LIMIT);
 return sample;
}
function series(rows,key){
 const values=rows.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b);
 const n=values.length;
 if(!n)return {n:0,mean:null,p50:null,p95:null};
 return {n,mean:Math.round(values.reduce((sum,x)=>sum+x,0)/n),
  p50:values[Math.ceil(n*.50)-1],p95:values[Math.ceil(n*.95)-1]};
}
export function agentPerformance(room){
 const samples=room.modelSamples||[];
 const models=AI_MODELS.map(({id,label})=>{
  const rows=samples.filter(r=>r.model===id);
  const ok=rows.filter(r=>r.status==='deepseek');
  const cache=ok.filter(r=>r.inputTokens>0&&Number.isFinite(r.cachedTokens)&&r.cachedTokens<=r.inputTokens);
  const tokens=cache.reduce((n,r)=>n+r.inputTokens,0);
  return {id,label,total:rows.length,success:ok.length,retries:rows.filter(r=>r.attempt>1).length,
   timeouts:rows.filter(r=>r.status==='timeout').length,interrupted:rows.filter(r=>r.status==='expired').length,
   cancelled:rows.filter(r=>r.status==='cancelled').length,
   network:series(ok,'networkMs'),headers:series(ok,'headersMs'),decision:series(ok,'decisionMs'),queue:series(ok,'queueMs'),
   input:series(ok,'inputTokens'),output:series(ok,'outputTokens'),
   cacheRate:tokens?cache.reduce((n,r)=>n+r.cachedTokens,0)/tokens:null,
   last:rows.at(-1)?.at??null};
 });
 return {limit:LIMIT,since:samples[0]?.at??null,models};
}
