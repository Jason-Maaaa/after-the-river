import {ui} from './i18n.js';
// Pot includes every contribution already paid; call is added once before sizing.
export function potSize(pot, bet, legal, fraction) {
  if (!legal.raise) return null;
  const raw = Math.round(bet + legal.toCall + fraction * (pot + legal.toCall));
  const amount = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, raw));
  return {amount, raw, note: amount === legal.maxRaiseTo ? ui("全下") : amount > raw ? ui("最小加注") : ''};
}
export function decisionKey(room) {
  if (!room) return '';
  const s=room.state;
  return JSON.stringify([room.code,room.version,room.viewer,s.handNo,s.street,s.status,s.turn,s.pot,s.players[room.viewer]?.bet,s.players[room.viewer]?.stack,s.legal,room.waiting,room.isOwner,room.canDeal,room.seats?.map(x=>x.standing?'away':x.offline),!!room.archived,room.aiPaused??null,!!room.waitingForHost]);
}
export function raiseDraftKey(room){
 const s=room.state;
 return [room.code,room.viewer,s.handNo,s.street,s.turn,s.publicActions?.length,s.pot,s.legal.minRaiseTo,s.legal.maxRaiseTo].join('/');
}
