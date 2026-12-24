import {ui} from './i18n.js';
const MAX_RETRIES=3;
// Keep the exact request body (including requestId and room version) on all retries.
export async function requestJSON(url,init,{retry=true,timeout=11000,fetcher=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),active=()=>true}={}){
 for(let n=0;n<=MAX_RETRIES;n++){
  if(!active())throw Error(ui("请求已取消"));
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeout);
  try{
   const r=await fetcher(url,{...init,signal:controller.signal});
   if(!retry||n===MAX_RETRIES||![408,500,502,503,504].includes(r.status)){
    if(!r.headers.get('content-type')?.includes('application/json'))throw Error(ui("牌桌服务暂不可用，请刷新或重新登录"));
    return {r,x:await r.json()};
   }
   await r.body?.cancel();
  }catch{
   if(!retry||n===MAX_RETRIES)throw Error(ui("网络连接异常，请稍后重试"));
  }finally{clearTimeout(timer);}
  await sleep(450*(n+1));
 }
}
