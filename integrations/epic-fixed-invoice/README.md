# EPIC fixed-key invoices

## Private TTN integration

Start the authenticated Evans wallet bridge from Network Ops, then run this
checkout's development server with `VITE_EPIC_TTN=1` and `VITE_EPIC_LOCAL`
unset. Select TTN in the wallet. Check the **TTN · Test sats** badge before
reviewing an invoice. Only use disposable TTN accounts. The bridge connects to
a private session with no public discovery. The wallet still checks output
spendability separately and stops if its provider cannot verify the output.
Resume the same attempt after service recovery. Never send another payment
to work around an unavailable status.
