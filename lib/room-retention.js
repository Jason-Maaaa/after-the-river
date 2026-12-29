export const ROOM_LIMIT=5;
// A room the owner closed stays read-only regardless of its rank or activity.
export function retainedRows(rows){
 const sorted=rows.filter(r=>!JSON.parse(r.payload).closedAt).sort((a,b)=>b.updatedAt-a.updatedAt||b.code.localeCompare(a.code));
 const playing=sorted.filter(r=>JSON.parse(r.payload).state.status==='playing');
 return [...playing,...sorted.filter(r=>JSON.parse(r.payload).state.status!=='playing').slice(0,Math.max(0,ROOM_LIMIT-playing.length))];
}
const open="json_extract(payload,'$.closedAt') IS NULL";
const playing="json_extract(payload,'$.state.status')='playing'";
const retained=owner=>`SELECT code FROM poker_rooms WHERE owner=${owner} AND ${open}
 ORDER BY CASE WHEN ${playing} THEN 0 ELSE 1 END,updated_at DESC,code DESC LIMIT ${ROOM_LIMIT}`;
export const RETAINED_SQL=retained('?');
export const OWNED_ACTIVE_SQL=`SELECT code FROM poker_rooms WHERE owner=? AND ${open} AND (${playing} OR code IN (${RETAINED_SQL}))`;
export async function isRoomArchived(db,row){
 const room=JSON.parse(row.payload);
 if(room.closedAt)return true;
 if(room.state.status==='playing')return false;
 const hit=await db.prepare(`SELECT code FROM (${RETAINED_SQL}) WHERE code=?`).bind(row.owner,row.code).first();
 return !hit;
}
// Conditional INSERT is one SQLite statement: simultaneous creation never bypasses the protected-playing cap.
export const INSERT_ROOM_SQL=`INSERT INTO poker_rooms(code,owner,payload,version,updated_at) SELECT ?,?,?,0,? WHERE (SELECT COUNT(*) FROM poker_rooms WHERE owner=? AND ${open} AND ${playing})<${ROOM_LIMIT} ON CONFLICT(code) DO NOTHING`;
// CAS plus retention membership are checked in one SQLite statement, not a stale pre-read.
export const UPDATE_ROOM_SQL=`UPDATE poker_rooms SET payload=?,version=version+1,updated_at=? WHERE code=? AND version=? AND ${open} AND (${playing} OR code IN (${RETAINED_SQL})) RETURNING version`;
// Heartbeats do not bump the room version. Recheck disconnections in the write itself.
export const OFFLINE_GUARD=` AND NOT EXISTS (SELECT 1 FROM poker_presence
 WHERE code=poker_rooms.code AND user_id IN (SELECT value FROM json_each(?)) AND seen_at>?)`;
// List only public room metadata, never load every archived hand payload into Worker memory.
export const VISIBLE_ROOMS_SQL=`SELECT r.code,r.owner,r.updated_at AS updatedAt,json_extract(r.payload,'$.state.handNo') AS handNo,
 json_array_length(r.payload,'$.seats') AS seats,r.version,json_extract(r.payload,'$.state.status') AS status,
 json_extract(r.payload,'$.closedAt') IS NOT NULL AS closed,
 CASE WHEN json_extract(r.payload,'$.closedAt') IS NOT NULL THEN 1
      WHEN json_extract(r.payload,'$.state.status')='playing' OR r.code IN (${retained('r.owner')}) THEN 0 ELSE 1 END AS archived
 FROM poker_rooms r WHERE r.owner=? OR EXISTS(SELECT 1 FROM json_each(r.payload,'$.seats') WHERE json_extract(value,'$.kind')='human' AND json_extract(value,'$.user')=?)
 OR (json_extract(r.payload,'$.closedAt') IS NULL
   AND EXISTS(SELECT 1 FROM poker_presence p WHERE p.code=r.code AND p.user_id=?2 AND p.guest_token IS NOT NULL)
   AND (json_extract(r.payload,'$.state.status')='playing' OR r.code IN (${retained('r.owner')})))
 ORDER BY r.updated_at DESC,r.code DESC`;
