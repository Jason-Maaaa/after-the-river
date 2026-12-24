import assert from 'node:assert/strict';
import {newGame} from '../lib/multi-engine.js';
import {contextView,madeHandFacts,parseExplanation,safeDiagnostic,visibleDecisions} from '../lib/poker-context.js';
// Frozen anonymous observed decision prefixes only. No opponent hole cards or future runout.
const spots=[
 {id:'top-pair-price',hole:[17,45],board:[32,18,26],pot:45,call:15,category:1},
 {id:'shared-board-pair',hole:[51,37],board:[40,39,27,6],pot:220,call:0,category:1},
 {id:'made-flush',hole:[16,22],board:[14,13,15],pot:681,call:423,category:5},
];
function state(f){const s=newGame({count:3});s.status='playing';s.turn=1;s.street=f.board.length===3?'flop':'turn';s.board=f.board;s.players[1].hole=f.hole;s.pot=f.pot;s.currentBet=f.call;return s;}
for(const f of spots){const s=state(f),v=contextView(s);assert.equal(v.madeHand.category,f.category);assert.equal(v.publicMetrics.potOdds,f.call/(f.pot+f.call));const mutated=structuredClone(s);mutated.deck=[1,2,3];mutated.burned=[4];mutated.players[0].hole=[9,10];mutated.players[2].hole=[11,12];assert.deepEqual(contextView(mutated),v);const higher=state({...f,call:f.call+100});assert.ok(contextView(higher).publicMetrics.potOdds>v.publicMetrics.potOdds);assert.ok(JSON.stringify(v).length<6000);}
const top=madeHandFacts(spots[0].hole,spots[0].board),shared=madeHandFacts(spots[1].hole,spots[1].board),flush=madeHandFacts(spots[2].hole,spots[2].board);
assert.equal(top.pairEntirelyFromBoard,false);assert.deepEqual(top.holeMatchesBoardRanks,[8]);assert.equal(shared.pairEntirelyFromBoard,true);assert.deepEqual(shared.pairedBoardRanks,[3]);assert.deepEqual(shared.holeMatchesBoardRanks,[]);assert.equal(flush.name,'同花');assert.equal(flush.ranks[0],11);assert.equal(madeHandFacts([0,1],[]).category,null);
assert.deepEqual(parseExplanation({type:'call',reasonCodes:['value','protection','bluff','free_card','pot_odds']}).codes,['pot_odds']);assert.deepEqual(parseExplanation({type:'raise',reasonCodes:['bluff','sizing']}).codes,['bluff','sizing']);assert.deepEqual(parseExplanation({type:'check',reasonCodes:['free_card','value']}).codes,['free_card']);
const allin=state(spots[0]);allin.players[1].stack=10;assert.deepEqual(parseExplanation({type:'allin',reasonCodes:['value','bluff']},allin).codes,[]);
assert.equal(safeDiagnostic('PRIVATE_ERROR'),null);assert.equal(safeDiagnostic('action_json'),'action_json');const out=visibleDecisions({aiDecisions:[{seat:1,action:{type:'call'},source:'invalid',invalidStage:'PRIVATE_ERROR',promptVersion:'public-context-v3'},{seat:1,action:{type:'call'},source:'invalid',invalidStage:'action_legality',promptVersion:'public-context-v2'}]});assert.equal(out[0].invalidStage,null);assert.equal(out[1].invalidStage,'action_legality');assert.equal(out[1].promptVersion,'public-context-v2');
console.log('v3 frozen spots: hand facts, own/board-only privacy, price sensitivity, tag/action consistency and diagnostic whitelist passed; no model-quality claim');
