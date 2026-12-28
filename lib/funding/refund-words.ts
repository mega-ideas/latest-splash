/**
 * Why NEAR Intents sent money back, and how that is put to a person. Pure and
 * client-safe.
 *
 * The route gives a code (`swapDetails.refundReason`). It publishes no list of
 * them. Two are known: PARTIAL_DEPOSIT, the example in its API description,
 * and QUOTE_EXPIRED, which its developer got for a payment sent after the
 * deadline (23 Dec 2026). Any other code is not guessed at: the words then say
 * only that the conversion did not happen.
 */
export type RefundCause = 'late' | 'short' | 'other';

export function refundCause(reason: string | null | undefined): RefundCause {
  switch ((reason ?? '').trim().toUpperCase()) {
    case 'QUOTE_EXPIRED':
      return 'late';
    case 'PARTIAL_DEPOSIT':
      return 'short';
    default:
      return 'other';
  }
}

/** `note` is the line on the page, `toast` the short one, `lead` the opening of the details, `record` what is kept with the top-up. */
export type RefundWords = { note: string; toast: string; lead: string; record: string };

/** A top-up sent from the business's own wallet on another chain: the money goes back to that wallet, on that chain. */
export function topUpRefundWords(cause: RefundCause, token: string): RefundWords {
  const back = `Your ${token} is going back to the wallet you sent from.`;
  if (cause === 'late') {
    return {
      note: `The time for this price ran out before your ${token} was converted. ${back} To try again, start a new top-up and send before the time shown.`,
      toast: `The time for this price ran out. ${back}`,
      lead: `The time for this price ran out before your ${token} was converted. This usually means it arrived after the address closed. The route is returning it to the wallet you sent from, and may take its own network fee for that.`,
      record: 'The time for this price ran out before the money was converted, and the route returned it to the sending wallet.',
    };
  }
  if (cause === 'short') {
    return {
      note: `Less than the full amount arrived, so nothing was converted. ${back}`,
      toast: `Less than the full amount arrived. ${back}`,
      lead: `Less ${token} arrived than this top-up was for, so nothing was converted. The route is returning it to the wallet you sent from, and may take its own network fee for that.`,
      record: 'Less than the full amount arrived, and the route returned it to the sending wallet.',
    };
  }
  return {
    note: `The route could not convert your ${token} on the terms you accepted. ${back}`,
    toast: back,
    lead: `The route could not complete the conversion on the terms you accepted, so none of your ${token} was converted. It is returning it to the wallet you sent from, and may take its own network fee for that.`,
    record: 'The route could not convert on the accepted terms and returned the money to the sending wallet.',
  };
}

/** A move out of the receiving account: the coin goes back into that account, on no other chain. */
export function moveRefundWords(cause: RefundCause, token: string): RefundWords {
  const back = `Your ${token} is back in your receiving account.`;
  if (cause === 'late') {
    return {
      note: `The time for this price ran out before the move went through. ${back} You can move it again at a new price.`,
      toast: `The time for this price ran out. ${back}`,
      lead: `The time for this price ran out before the move went through, so your ${token} was not converted. The route returned it to your receiving account.`,
      record: 'The time for this price ran out before the move went through, and the route returned the coin to your receiving account.',
    };
  }
  return {
    note: `The route could not convert your ${token} on the terms you accepted. ${back}`,
    toast: `Nothing was converted. ${back}`,
    lead: `The route could not complete the conversion on the terms you accepted, so none of your ${token} was converted. It returned it to your receiving account.`,
    record: 'The route could not convert on the accepted terms and returned the coin to your receiving account.',
  };
}
