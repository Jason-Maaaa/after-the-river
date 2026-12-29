export const STYLE_IDS=['tight','balanced','loose','aggro','expert','lag','tag','gto'];

export const AGENT_CODES={expert:'READ',tight:'TIGHT',balanced:'BAL',loose:'LOOSE',lag:'LAG',tag:'TAG',aggro:'AGG',gto:'GTO'};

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
 river:'No future equity. Weight value and missed draws consistent with the entire line and size. For a heads-up bluff-catch, compare win probability plus half the tie probability to the price. Prefer blocking value and unblocking missed draws. When playing the board, check if anyone can beat it. Never fold a guaranteed chop. If equity.neverLoses is true, do not fold. With one opponent, no side pot and zero showdown equity, a bluff risking B to win P needs folds above B/(P+B).'
};

export function decisionPrompt(style,view){
 const rules=`Play your seat in no-limit Hold'em for expected chips. Assume no tournament payouts or exact ICM.
Before choosing an action, check position, active opponents, effective stacks and pendingResponseOrder. Seats start at zero. All-ins cannot fold. HU button acts first preflop, last postflop.
publicActions: [seat,street,type,paid,streetTotal,potBefore,optional auto]. Reconstruct ranges in order with public facts and your cards only. Never invent missing history.
Reads apply to this street and size (small <=1/3 pot, regular <=pot, over >pot). Use stable evidence in close spots. With conflict, revert to baseline. Reassess prior goals and plan against new cards, raises and blockers. Use only this mode's plan and parameter preferences. Open is hundredths of a BB, flop/turn/size are pot percentages, value and bluff are percentages, defense is extra equity points. Crowd penalizes extra opponents. Chase weights unmarked squid risk, harvest the small blind reward, pushBB the short-stack threshold. Reconsider with price, stack constraints and side rewards.
analysis.equity: estimated showdown share vs approximate ranges. options: [type,total,risk,checkdown EV if called,optional pure-bluff break-even fold rate,optional bet-fold EV]. Approximate price-sensitive calling ranges, no future bets or side rewards. Reassess who calls.
Compare legal alternatives. Use callOddsOnEligiblePot, ties, action behind and future cost. Sunk chips don't count. Never fold for free. Draws may lose. Identify worse calls for value or better folds for a bluff.`;
 const sizing=view?.legal.raise===false?'':'\nFor a fraction f pot raise, target street total = bet + legal.toCall + round(f * (pot + legal.toCall)). Respect limits.';
 const training=view?.competition?.trainingFoldBest===false?'':view?.opponents?.length===1?'\ntrainingFoldBest: human fold ends the hand.':
  '\nWhen trainingFoldBest and the human folds, return uncalled bets and award each pot to its best eligible bot on dealt cards. Preflop compare pair then high cards, postflop best five. Split ties.';
 const street=view?streets[view.street]:Object.values(streets).join('\n');
 const side=view?.sideGame;
 const variant=side?'\nSide game: only an outright main-pot win qualifies. Side pots and chops never qualify. With two runouts the same seat must sweep both main pots. Evaluate this separately from ordinary pot odds. '+
  (side.kind==='mushroom'?
   'Mushroom: only the small blind can collect. If eligible, compare the additional sole-win net with the cost of continuing and the value of a rollover. Others may face a wider small-blind range. Do not count the pool as your own reward from another seat.':
   'Classic squid: if already marked, winning again earns no additional squid. If unmarked, account for the risk of being last, particularly with two unmarked players left. A marked player can value-bet wider callers. Do not assume an opponent will fold just to avoid risk.'):'';
 const output=`
Return only JSON: type (fold/check/call/raise/allin), amount (raise only, integer street TOTAL, also use raise to open), reasonCodes (1-3 of pot_odds,position,pressure,pot_control,value,protection,discipline,free_card,sizing,bluff), goal (value/protect/pressure/control/realize/reassess for your next decision). Omit amount for call, check, fold and allin. No prose or private reasoning.`;
 return rules+output+stylePrompt(style)+training+variant+'\n'+street+sizing+(view?actionMenu(view):'');
}
