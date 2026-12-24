import {env} from 'cloudflare:workers';
import {getChatGPTUser} from './chatgpt-auth';

export const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export const profileFields='nickname,created_at AS createdAt,updated_at AS updatedAt,preset';
export type Profile={nickname:string,createdAt:number,updatedAt:number,preset:string|null};
export function getProfile(user:string){
 return env.DB!.prepare(`SELECT ${profileFields} FROM poker_profiles WHERE user_id=?`).bind(user).first<Profile>();
}

// This tag detects account changes in an old tab. Only the host establishes identity.
export async function player(req:Request,bootstrap=false){
 const user=await getChatGPTUser();
 if(!user)return reply({error:'请先登录'},401);
 const id=user.userId;
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('river-player:'+id));
 const tag=Array.from(new Uint8Array(digest,0,16),x=>x.toString(16).padStart(2,'0')).join('');
 if(!bootstrap&&req.headers.get('X-Poker-Account')!==tag)return reply({error:'账号已变更，请刷新页面',reset:true},409);
 const profile=await getProfile(id);
 if(!profile&&!bootstrap)return reply({error:'请先注册牌手账号',reset:true},403);
 return {id,tag,profile};
}
