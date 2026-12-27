import assert from 'node:assert/strict';
import test from 'node:test';

import { moveRefundWords, refundCause, topUpRefundWords } from '../lib/funding/refund-words.ts';

test('only the codes that are known are read as a reason', () => {
  assert.equal(refundCause('QUOTE_EXPIRED'), 'late');
  assert.equal(refundCause(' quote_expired '), 'late');
  assert.equal(refundCause('PARTIAL_DEPOSIT'), 'short');
  for (const unknown of ['SLIPPAGE', 'EXPIRED', '', null, undefined]) assert.equal(refundCause(unknown), 'other', String(unknown));
});

test('each reason has its own words, and every one says where the money is', () => {
  for (const cause of ['late', 'short', 'other']) {
    const topUp = topUpRefundWords(cause, 'USDT');
    const move = moveRefundWords(cause, 'USDT');
    for (const line of [topUp.note, topUp.toast]) assert.match(line, /Your USDT is going back to the wallet you sent from\./);
    for (const line of [move.note, move.toast]) assert.match(line, /Your USDT is back in your receiving account\./);
    // A fee can come off a refund on another chain, so it is never said that nothing is lost.
    assert.match(topUp.lead, /may take its own network fee/);
    for (const line of [...Object.values(topUp), ...Object.values(move)]) {
      assert.doesNotMatch(line, /[\u2013\u2014]/);
      assert.doesNotMatch(line, /price moved|nothing was lost/i);
    }
  }
  assert.match(topUpRefundWords('late', 'USDT').note, /time for this price ran out/);
  assert.match(topUpRefundWords('short', 'USDT').note, /Less than the full amount arrived/);
  assert.doesNotMatch(topUpRefundWords('other', 'USDT').note, /time|less than the full/i);
});
