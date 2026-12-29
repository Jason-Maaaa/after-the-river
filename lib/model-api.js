export const MAX_RETRIES=3;
// The on-demand style report still runs its attempts within a single request.
export const MODEL_LEASE_MS=80000;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function retryDelay(result,attempt){
 if(attempt>MAX_RETRIES||!result||result.retryable===false||!['timeout','unavailable','invalid'].includes(result.reason))return null;
 const delay=Math.max(attempt*600,result.retryAfter||0);
 return delay<=3500?delay:null;
}

// Never replay the room mutation. Retry only the read-only model prediction.
export async function retryPrediction(ask,{sleep=wait,canRetry=async()=>true}={}){
 let result;
 for(let attempt=0;attempt<=MAX_RETRIES;attempt++){
  if(attempt){
   const delay=retryDelay(result,attempt);
   if(delay===null)break;
   await sleep(delay);
   if(!await canRetry())return {reason:'expired'};
  }
  try{result=await ask();}
  catch{result={reason:'unavailable'};}
 }
 return result||{reason:'invalid'};
}

export async function requestJSON(key,payload,{endpoint,fetcher=fetch,timeout=15000,limit=16384,metrics}={}){
 if(!key)return {reason:'unavailable',retryable:false};
 // Only an operator-controlled HTTPS endpoint may receive credentials.
 if(fetcher===fetch){
  try{
   const url=new URL(endpoint);
   if(url.protocol!=='https:'||url.username||url.password)throw Error();
  }catch{return {reason:'unavailable',retryable:false};}
 }
 const controller=new AbortController(),started=Date.now();
 let timer,parsing=false;
 const run=async()=>{
  const res=await fetcher(endpoint,{
   // Workers support manual redirects. The non-OK path rejects 3xx without forwarding the key.
   redirect:'manual',method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
   signal:controller.signal,body:JSON.stringify({...payload,thinking:{type:'disabled'},stream:false,response_format:{type:'json_object'}})
  });
  if(metrics){metrics.headersMs=Date.now()-started;metrics.httpStatus=res.status;}
  if(!res.ok){
   if([400,413].includes(res.status))return {reason:'context_limit',retryable:false,httpStatus:res.status};
   const after=res.headers?.get('retry-after');
   const delay=after?(Number.isFinite(+after)?Number(after)*1000:Date.parse(after)-Date.now()):0;
   return {reason:'unavailable',httpStatus:res.status,retryable:[408,429].includes(res.status)||res.status>=500,retryAfter:delay};
  }
  const reader=res.body?.getReader();
  if(!reader)return {reason:'invalid',invalidStage:'response_shape'};
  let body='',size=0;
  const decoder=new TextDecoder();
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>limit){await reader.cancel();return {reason:'invalid',invalidStage:'response_size',retryable:false};}
   body+=decoder.decode(value,{stream:true});
  }
  parsing=true;
  const data=JSON.parse(body+decoder.decode()),choice=data.choices?.[0];
  if(metrics)for(const [field,name] of [['prompt_tokens','inputTokens'],['completion_tokens','outputTokens'],['prompt_cache_hit_tokens','cachedTokens']]){
   const n=data.usage?.[field];
   if(Number.isSafeInteger(n)&&n>=0)metrics[name]=n;
  }
  if(choice?.finish_reason!=='stop'||typeof choice.message?.content!=='string')return {reason:'invalid',invalidStage:'response_shape'};
  return {content:choice.message.content};
 };
 try{
  return await Promise.race([run(),new Promise(resolve=>{
   timer=setTimeout(()=>{controller.abort();resolve({reason:'timeout'});},timeout);
  })]);
 }catch{
  if(controller.signal.aborted)return {reason:'timeout'};
  return parsing?{reason:'invalid',invalidStage:'response_json'}:{reason:'unavailable'};
 }finally{if(metrics)metrics.networkMs=Date.now()-started;clearTimeout(timer);controller.abort();}
}
