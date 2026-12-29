// Both the server and the table evaluate exactly the same five-card combinations.
export const HAND_NAMES=['高牌','一对','两对','三条','顺子','同花','葫芦','四条','同花顺'];
function evaluate5(cards){
 const rs=cards.map(c=>c%13+2).sort((a,b)=>b-a), counts=new Map();for(const r of rs)counts.set(r,(counts.get(r)||0)+1);
 const groups=[...counts].sort((a,b)=>b[1]-a[1]||b[0]-a[0]);const flush=cards.every(c=>Math.floor(c/13)===Math.floor(cards[0]/13));
 const unique=[...new Set(rs)];let straight=unique.length===5&&unique[0]-unique[4]===4?unique[0]:unique.join(',')==='14,5,4,3,2'?5:0;
 let category=0,ranks=rs;
 if(flush&&straight){category=8;ranks=[straight];}
 else if(groups[0][1]===4){category=7;ranks=[groups[0][0],groups[1][0]];}
 else if(groups[0][1]===3&&groups[1][1]===2){category=6;ranks=[groups[0][0],groups[1][0]];}
 else if(flush){category=5;}
 else if(straight){category=4;ranks=[straight];}
 else if(groups[0][1]===3){category=3;ranks=[groups[0][0],...groups.slice(1).map(x=>x[0]).sort((a,b)=>b-a)];}
 else if(groups[0][1]===2&&groups[1][1]===2){category=2;ranks=[Math.max(groups[0][0],groups[1][0]),Math.min(groups[0][0],groups[1][0]),groups[2][0]];}
 else if(groups[0][1]===2){category=1;ranks=[groups[0][0],...groups.slice(1).map(x=>x[0]).sort((a,b)=>b-a)];}
 let score=category;for(let i=0;i<5;i++)score=score*15+(ranks[i]||0);
 return {category,name:HAND_NAMES[category],score,ranks,cards:[...cards]};
}
export function evaluate7(cards){if(!Array.isArray(cards)||cards.length<5||cards.length>7||new Set(cards).size!==cards.length||cards.some(c=>!Number.isInteger(c)||c<0||c>51))throw Error('需5至7张不重复的牌');let best=null;for(let a=0;a<cards.length-4;a++)for(let b=a+1;b<cards.length-3;b++)for(let c=b+1;c<cards.length-2;c++)for(let d=c+1;d<cards.length-1;d++)for(let e=d+1;e<cards.length;e++){const v=evaluate5([cards[a],cards[b],cards[c],cards[d],cards[e]]);if(!best||v.score>best.score)best=v;}return best;}

// Chips above our total commitment cannot be won with this call.
export function callPrice(players,seat,call){
 const cap=players[seat].committed+call;
 const pot=call+players.reduce((sum,p)=>sum+Math.min(p.committed,cap),0);
 return {pot,percentage:pot?100*call/pot:0};
}
