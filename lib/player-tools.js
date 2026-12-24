import {completedHistory,indexFor} from './poker-room.js';

const forbidden=/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u2800\u3164\uffa0]/u;
export function cleanText(raw,limit){
 if(typeof raw!=='string'||forbidden.test(raw))return null;
 const value=raw.normalize('NFC').trim();
 if(!/[^\s\p{M}]/u.test(value)||[...value].length>limit)return null;
 return value;
}
export function cleanName(raw){
 const name=cleanText(raw,16);
 if(!name||/^(?:ai\d*|聊天dot|等待朋友|房主|系统|我|你|管理员)$/i.test(name.normalize('NFKC').replace(/\s/g,'')))return null;
 return name;
}

export function bookmarkSnapshot(room,user,owner,handNo){
 const viewer=indexFor(room,user);
 if(viewer<0)return null;
 const h=completedHistory(room,user,owner,100).find(h=>h.handNo===handNo);
 if(!h)return null;
 const snapshot=JSON.stringify({viewer,hand:h});
 return new TextEncoder().encode(snapshot).length<=512000?snapshot:null;
}
// The public feed never reads seats, cards, rooms or private notes.
export const CHAT_INSERT=`INSERT INTO poker_public_chat(user_id,request_id,nickname,body,sent_at)
 SELECT user_id,?2,nickname,?3,?4 FROM poker_profiles WHERE user_id=?1
 AND NOT EXISTS (SELECT 1 FROM poker_public_chat WHERE user_id=?1 AND sent_at>?4-1800)
 ON CONFLICT(user_id,request_id) DO NOTHING`;
export const CHAT_TRIM=`DELETE FROM poker_public_chat WHERE id<=
 (SELECT id FROM poker_public_chat ORDER BY id DESC LIMIT 1 OFFSET 100)`;
export const CHAT_REVISION=`SELECT COALESCE(MAX(id),0)||'-'||COUNT(CASE WHEN body='' THEN 1 END) AS revision FROM poker_public_chat`;
export const CHAT_LIST=`SELECT id,nickname,body,sent_at AS sentAt,user_id=? AS mine FROM poker_public_chat ORDER BY id LIMIT 100`;
export const CHAT_WITHDRAW="UPDATE poker_public_chat SET body='' WHERE id=? AND user_id=? RETURNING id";
