# EPIC fixed-key invoices

## Private TTN integration

Start the private TTN wallet bridge on loopback port 17467. Leave
`VITE_EPIC_LOCAL` unset. Run `VITE_EPIC_TTN=1 npm run dev` with an isolated
test data directory and unused wallet bridge ports. Switch the network to
**TeraTestNet** before opening **Payments → Get paid**. Enter an invoice amount,
approve issuance, and share the code with Metanet Client Staging. Keep the panel open for
automatic credit. **Check payment** rechecks the same invoice. Expand
**Credited output** to compare the transaction ID and output zero with the
payer’s receipt. Check the wallet balance and Activity after reopening.
Run `npm run test:ttn` for offline EPIC and 1Color checks.

Check the **TTN · Test sats** badge before issuing or paying. Only use disposable TTN accounts. The bridge connects to
a private session with no public discovery. The local development server verifies
each output separately using matching ChainTracks and explorer tips, the
transaction list for each linked block, and two matching mempool reads.
Use newly funded test profiles. This bounded verifier stops on missing
evidence, stale or changing views, or outputs over 24 blocks deep.
An unmined observation depends on the explorer’s mempool coverage.
Resume the same attempt after service recovery. Never send another payment
to work around an unavailable status.
