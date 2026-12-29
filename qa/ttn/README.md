# Private TTN deposit receipts

**Service unavailable for general testing.** The TTN script service can return HTTP 500 even for confirmed deposits. Keep receipt import off until that service can verify both the mined output and pending spends. The control is absent by default. No production wallet exposes this bridge.

For a fresh, isolated, single-custody QA profile only, an operator can set `TTN_RECEIPTS=1` while preparing a private package with `qa/ttn/package.sh`. This is a build-time option. It cannot enable a shipped app or skip verification.

Use the wallet’s **Get paid** address and an existing confirmed receipt. Select **Import a TTN deposit receipt**, check the amount, date and address, then choose **Add to wallet**. No funds are requested. The app checks TTN at review and again before recording. Each check reads only chain information and the unspent outputs for that script. It never sends the receipt file.

If the service cannot confirm availability, the wallet adds nothing. Check Activity and reopen the same file later. If the result is uncertain, reconcile the original in Activity before doing anything else. Do not send a second payment.
