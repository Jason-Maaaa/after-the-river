// These five keys identify policies, never players. A branch is chosen before
// the first decision and stays fixed as seats fold or bust.
export const MODES=['headsUp','multi','squid','mushroom','tournament'];
export function modeFor(room,count){
 if(room.tournament)return 'tournament';
 const special=room.config.sideGame;
 if(special==='squid'||special==='mushroom')return special;
 return count>2?'multi':'headsUp';
}
export function modeForHand(room){
 const s=room.state;
 const count=s.startStacks.filter((n,i)=>n>0&&!s.away?.includes(i)).length;
 return modeFor(room,count);
}
export function validMode(mode){
 if(!MODES.includes(mode))throw Error('mode');
 return mode;
}

// Each mode has its own starting point and an extra parameter that has a
// distinct meaning in that game. All thresholds are bounded around the style.
export function modeDefaults(base,mode){
 validMode(mode);
 const p={...base};
 switch(mode){
  case 'multi':return {...p,value:p.value+3,bluff:Math.max(2,p.bluff-4),crowd:4};
  case 'squid':return {...p,open:p.open+15,chase:16};
  case 'mushroom':return {...p,flop:p.flop+8,harvest:22};
  case 'tournament':return {...p,open:Math.max(200,p.open-25),pushBB:11};
  default:return p;
 }
}
export const SPECIAL_MOVES={
 multi:['crowd',2,4],squid:['chase',6,12],mushroom:['harvest',8,16],tournament:['pushBB',3,6]
};
