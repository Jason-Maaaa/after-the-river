export const MAX_RETRIES=3;
// Four 15s calls plus at most three 3.5s waits and time to commit the decision.
export const MODEL_LEASE_MS=80000;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Never replay the room mutation. Retry only the read-only model prediction.
export async function retryPrediction(ask,{sleep=wait,canRetry=async()=>true}={}){
 let result;
 for(let attempt=0;attempt<=MAX_RETRIES;attempt++){
  if(attempt){
   const delay=Math.max(attempt*600,result.retryAfter||0);
   if(delay>3500)break;
   await sleep(delay);
   if(!await canRetry())return {reason:'expired'};
  }
  try{result=await ask();}
  catch{result={reason:'unavailable'};}
  if(!result||result.retryable===false||!['timeout','unavailable','invalid'].includes(result.reason))break;
 }
 return result||{reason:'invalid'};
}

export async function requestJSON(key,payload,{endpoint,fetcher=fetch,timeout=15000,limit=16384}={}){
 if(!key)return {reason:'unavailable',retryable:false};
 // Only an operator-controlled HTTPS endpoint may receive credentials.
 if(fetcher===fetch){
  try{
   const url=new URL(endpoint);
   if(url.protocol!=='https:'||url.username||url.password)throw Error();
  }catch{return {reason:'unavailable',retryable:false};}
 }
 const controller=new AbortController();
 let timer,parsing=false;
 const run=async()=>{
  const res=await fetcher(endpoint,{
   redirect:'error',method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
   signal:controller.signal,body:JSON.stringify({...payload,thinking:{type:'disabled'},stream:false,response_format:{type:'json_object'}})
  });
  if(!res.ok){
   if([400,413].includes(res.status))return {reason:'context_limit',retryable:false};
   const after=res.headers?.get('retry-after');
   const delay=after?(Number.isFinite(+after)?Number(after)*1000:Date.parse(after)-Date.now()):0;
   return {reason:'unavailable',retryable:[408,429].includes(res.status)||res.status>=500,retryAfter:delay};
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
  const choice=JSON.parse(body+decoder.decode()).choices?.[0];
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
 }finally{clearTimeout(timer);controller.abort();}
}
