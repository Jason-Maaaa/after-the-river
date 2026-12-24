export const STYLE_IDS=['tight','balanced','loose','aggro','expert','lag','tag','gto'];

const plans={
 tight:'Fold marginal cold calls with easily dominated hands, especially out of position. Defend the big blind when price and playability justify it. Prefer checking a medium pair to building a large pot. Raise strong value promptly when worse hands can call.',
 balanced:'Use position and board texture as defaults. Bet small across a strong range on dry heads-up flops. Check more medium pairs and some very strong hands on connected boards. Prefer thin value at a modest size over turning showdown value into a bluff.',
 loose:'When deep and in position, lean toward calling small opens with suited aces and connected hands. Prefer realizing equity cheaply over reraising. Narrow speculative calls against squeezes or short stacks. On safe rivers target weaker pairs with thin value.',
 aggro:'Prefer pressure on turns and rivers that improve your nut advantage. Target capped ranges with large bets or raises backed by strong value at the same size. Abandon bluffs when the opponent is committed, the card favors the caller, or several ranges remain strong.',
 expert:'Adjust one decision at a time from a solid positional baseline. Repeated postflop calls favor thinner value and fewer bluffs. Repeated folds to bets favor cheap postflop steals. A large gap between voluntary entries and raises suggests testing isolation in position. With weak or conflicting evidence, return to baseline.',
 lag:'In late position favor opening, isolating limpers or selectively three-betting a suited ace over flatting. Prefer raising live draws when better hands can fold. Keep some weak showdown value in checks. Stop barreling when the turn strengthens the caller.',
 tag:'Open a narrow early range. In position isolate weaker callers and three-bet a linear value range against wide opens. Build the pot early with hands that beat the continuing range. Release marginal one-pair hands to strong multiway raises unless price or redraws justify continuing.',
 gto:'Construct coherent betting and checking ranges; no solver is available. Compare nut combinations after this line, protect checks with strong hands, and use a common polarized size for river value and bluffs. Prefer bluff-catchers blocking value and leaving missed draws available. Never claim exact equilibrium frequencies.'
};

export function stylePrompt(style){
 const id=STYLE_IDS.includes(style)?style:'balanced';
 return '\nPLAY STYLE ['+id+']: '+plans[id]+' Apply this preference to close choices only. Never force a play to satisfy a style quota.';
}

// Only interpolate numbers from the same public projection sent in the user message.
function actionMenu({legal:l,publicMetrics:m,stack}){
 const options=[];
 if(l.fold)options.push('fold');
 if(l.check)options.push('check');
 if(l.call){
  const price=m.callOddsOnEligiblePot;
  const odds=price==null?'':', eligible pot after call '+m.eligiblePotAfterCall+', price '+(100*price).toPrecision(3)+'%';
  options.push('call (pay '+l.callAmount+(l.callAmount===stack?' all-in':'')+odds+')');
 }
 if(l.raise)options.push('raise (total '+l.minRaiseTo+' to '+l.maxRaiseTo+')');
 // A short raise may be legal only as allin. A stack-sized call is already covered by call.
 if(l.allin&&stack>l.toCall)options.push('allin (total '+l.maxRaiseTo+')');
 return '\nLEGAL NOW: '+options.join(' | ')+'. Choose only from this list.';
}

const streets={
 preflop:'Distinguish unopened, limped, raised and reraised pots. Widen first-in with fewer players behind. Against opens weigh position, domination and squeeze risk. At depth favor hands with nut potential. At short effective stacks compare a shove or reshove with smaller commitments. Do not spend a large share of your stack to set-mine.',
 flop:'Compare range advantage with nut advantage. On dry heads-up flops with range advantage consider 25-33% pot. On connected boards with strong value consider 60-85% pot if draws and worse pairs will pay. Check more marginal hands multiway. Distinguish robust draws from dominated or backdoor draws.',
 turn:'Reassess after the flop action. Which draws arrived, which better hands can now fold and which worse hands still call? Plan the river stack and pot before betting. Do not fire again solely because you bet the flop.',
 river:'No future equity. Weight value and missed draws consistent with the entire line and size. For a heads-up bluff-catch, compare win probability plus half the tie probability to the price. Prefer blocking value and unblocking missed draws. When playing the board, check if anyone can beat it. Never fold a guaranteed chop. With one opponent, no side pot and zero showdown equity, a bluff risking B to win P needs folds above B/(P+B).'
};

export function decisionPrompt(style,view){
 const rules=`Play your own seat in no-limit Texas Hold'em. Maximize expected chips in practice. In tournaments play to win the remaining stacks, accounting for rising blinds without inventing payouts, antes, bounties or ICM. Price this hand with competition.handBigBlind.
Before choosing an action, check position.label, street, postflopRelative, pendingResponseOrder and legal. Heads-up BTN/SB acts first preflop and last postflop. Distinguish folded seats, live all-ins and players who can still act. A raise may reopen action. Use only your own cards and public observations. Reconstruct ranges from publicActions by street and size. Never fill gaps in incomplete history. A check to the aggressor alone does not cap a range.
Use recentPublicReads cautiously: preflop counts are per preflopHandsActed, responses per postflopBetsFaced. These are recent per-seat observations pooled across situations. Ignore zero denominators and discount small samples or changed conditions.
Compare at least two legal options. Earlier chips are sunk. If check is free, compare it with betting. Never fold for free. For calls use publicMetrics.callOddsOnEligiblePot, not whole-pot odds. Compare estimated pot share including ties, side-pot eligibility, players behind and future costs. Calling generates no folds. Distinguish madeHand.bestFive from board strength and showdown equity. Discount dirty outs and count overlapping draws once.
For value identify worse hands that will pay this size. For a bluff identify better hands that can fold, credible value you represent and blockers to calls. A bluff against several players needs all relevant folds. An all-in player cannot fold. Winning a side pot does not secure the main pot. Reassess against a narrower range after a raise.`;
 const sizing=view?.legal.raise===false?'':'\nSize for the target range and stack-to-pot ratio. A fraction f pot raise is a street total of bet + legal.toCall + round(f * (pot + legal.toCall)). Respect legal bounds. If the minimum risks too much, reconsider checking or calling.';
 const training=view?.competition?.trainingFoldBest===false?'':'\nOnly when competition.trainingFoldBest is true and the human folds: the hand stops immediately. The strongest remaining bot on cards already dealt wins the entire pot, even a short all-in. Preflop compare pairs then high cards and kickers, postflop best five. Ties split. Forcing the human to fold does not guarantee you win against other bots.';
 const street=view?streets[view.street]:Object.values(streets).join('\n');
 return rules+sizing+training+stylePrompt(style)+'\n'+street+(view?actionMenu(view):'')+`
Return exactly one JSON object. Set "type" to one legal action (fold, check, call, raise, allin). Use raise for an opening bet too. Only raise requires "amount": integer TOTAL on this street, never the increment. Omit amount otherwise. Include "reasonCodes" with 1-3 distinct matching tags from pot_odds, position, pressure, pot_control, value, protection, discipline, free_card, sizing, bluff. Use free_card only for check and value, protection or bluff only when increasing the bet. No other fields, prose, hidden cards or private reasoning.`;
}
