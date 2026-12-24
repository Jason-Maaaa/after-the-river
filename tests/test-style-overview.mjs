import assert from 'node:assert/strict';
import {styleOverview} from '../public/poker/summary.js';

// The original report stores hand counts, not a label or a provider-generated profile.
const saved={hands:100,complete:100,headsUp:0,vpip:20,pfr:15,postFacing:12,postFold:3,postCall:7,postRaise:2};
const view=patch=>styleOverview({...saved,...patch});
assert.equal(view().title,'紧凶型（TAG）');
assert.match(view().evidence,/主动入池 20 手，其中 15 手有过加注.*7 次选择跟注/);
assert.deepEqual(view({net:-3000,wins:0}),view({net:900,wins:90}));
assert.equal(view({pfr:6}).title,'紧被动型');
assert.equal(view({vpip:38,pfr:25}).title,'松凶型（LAG）');
assert.equal(view({vpip:45,pfr:15}).title,'松被动型');
assert.equal(view({vpip:45,pfr:15,headsUp:100}).title,'跟注型');
assert.equal(view({vpip:65,pfr:39,headsUp:100}).title,'松凶型（LAG）');
assert.equal(view({vpip:22,pfr:11}).title,'混合型');
assert.equal(view({complete:50,headsUp:50,vpip:20,pfr:16}).title,'主动加注型');
assert.equal(view({complete:29,vpip:14,pfr:11}).tentative,true);
assert.equal(view({complete:30,vpip:14,pfr:11}).tentative,false);
assert.equal(view({complete:90,vpip:2,pfr:2}).tentative,true);
assert.equal(view({complete:3,vpip:1,pfr:1}).title,'入池时偏主动');
assert.equal(view({vpip:0,pfr:0}).title,'尚未主动入池');
assert.doesNotMatch(view({postFacing:4,postCall:4,postFold:0,postRaise:0}).evidence,/翻后/);
assert.doesNotMatch(view({postFacing:6,postCall:3,postFold:3,postRaise:0}).evidence,/翻后/);
console.log('Style overview: table size, sample cutoffs, exact bands, evidence, no outcome bias, saved reports passed.');
