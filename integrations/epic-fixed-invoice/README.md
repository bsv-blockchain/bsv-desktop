# EPIC fixed-key invoices

## Private TTN integration

Start the authenticated Evans wallet bridge from Network Ops, then run this
checkout's development server with `VITE_EPIC_TTN=1` and `VITE_EPIC_LOCAL`
unset. Select TTN in the wallet. Check the **TTN · Test sats** badge before
reviewing an invoice. Only use disposable TTN accounts. The bridge connects to
a private session with no public discovery. The local development server verifies
each output separately using matching ChainTracks and explorer tips, the
transaction list for each linked block, and two matching mempool reads.
Use newly funded test profiles. This bounded verifier stops on missing
evidence, stale or changing views, or outputs over 24 blocks deep.
An unmined observation depends on the explorer’s mempool coverage.
Resume the same attempt after service recovery. Never send another payment
to work around an unavailable status.
