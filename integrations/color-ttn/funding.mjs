// Match Toolbox's release rule. Only the caller knows whether preparation
// ended before signing. A message alone can never authorize another payment.
export function fundingRejected(error) {
  if (!error || typeof error !== 'object') return false;
  const code = 'WERR_INSUFFICIENT_FUNDS';
  return error.code === code || error.name === code;
}

export function unfundedMessage(error, beforeSigning) {
  if (!fundingRejected(error)) return;
  if (
    !beforeSigning ||
    ['tx', 'txid', 'reference', 'signableTransaction', 'sendWithResults'].some(
      (field) => field in error
    )
  )
    return;
  const short = error.moreSatoshisNeeded;
  const amount =
    Number.isSafeInteger(short) && short > 0
      ? 'at least ' + short.toLocaleString() + (short === 1 ? ' TTN sat' : ' TTN sats')
      : 'test funds';
  return 'Nothing was charged. Add ' + amount + ' for fees, then review again.';
}
