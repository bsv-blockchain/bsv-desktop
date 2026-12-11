# Changelog

## [Unreleased]

### Breaking Changes

- **BSV Desktop is now BSV Browser (4.0.0).** The app, its Dock and Start menu entries, its installers and its release files are named BSV Browser (`BSV-Browser-<version>-…`). The wallet's data folder and keychain entry keep their internal name (`bsv-desktop-electron`), so existing wallets open as before. An auto-update keeps the installed app where it is. On macOS, if an older `BSV-Desktop.app` is still installed beside the new app, the new app offers once, after the wallet opens, to move the old copy to the Trash. The Homebrew cask picks the new names from 4.0.0.

- **1Color tokens (BRC-207) replace the `p mandala` permission module.** The desktop now hosts the upstream `@bsv/color-permission-module` 0.2.2, registered under the scheme id `color`, with the attested issuer profile and the Mandala issuer profile from `@bsv/mandala` 0.5.0. The old `p mandala` module, its prompts and its tests are deleted. Holdings in the `p mandala` basket and keys under `[2, 'p mandala token']` are not migrated.
- Dependencies move to `@bsv/sdk` 4.2.2, `@bsv/wallet-toolbox` and `@bsv/wallet-toolbox-client` 2.18.2, `@bsv/templates` 2.3.0 and `@bsv/mandala` 0.5.x. All are npm releases; nothing is vendored. The `@bsv/auth-express-middleware` and `@bsv/payment-express-middleware` pins are dropped (toolbox 2.18 resolves 2.4.0 and 2.2.0). `listOutputs` `totalOutputs` (number or decimal string in sdk 4.0) is read as an exact count.

### Features

- **Mandala overlay setting.** Each network has a Mandala overlay URL and operator identity key (Settings → BSV network). Both are empty by default, and Mandala assets are refused until they are set (fail closed). Assets that require no profile use a SHIP/lookup-resolver default provider, which fails closed on TSTN.
- **Color consent prompts** for send, signature, inventory access, relinquish and offline receive. They show exact decimal amounts using the deploy's `dec`, digit-exact at the uint64 maximum and for sums beyond it. The asset id is always shown. Malformed or non-canonical consent messages are declined without a prompt. A decision applies only to the request it was shown for. Approve is disabled for 600 ms after a request appears and for 600 ms after any decision in a 1Color or sigma prompt; the wallet's ordinary permission dialogs are not part of this. The dialog is redrawn for each request and focus returns to Deny, so holding Enter on Approve denies the next request. The 1Color and sigma prompts are built on the same prompt queue, focus handling and theme.
- **Grant policy.** Approving inventory access gives an app a 30-minute read grant. Spends, signatures, relinquishments and offline receipts prompt every time and never set or use it. A `seekPermission: false` request with no grant fails with `Colored Tokens inventory read permission is required` or `Colored Tokens spending permission is required`, without a prompt.
- **Holder-send linkage grant.** With the encrypt / key-linkage prompts enabled, one `Mandala token sending` approval covers an app's `specific linkage revelation 2 p color …` calls toward a configured overlay key for 30 minutes. Only keys the color module accepted count (an off-curve or duplicate settings row does not), and none while it refuses requests. `counterparty key linkage revelation <B>` prompts once per (app, B) per 30 minutes.
- **Settlement.** The module's `settle()` runs 1 s after the wallet opens, every 5 minutes, and when the window comes back online. It runs one pass at a time and stops on close. A network or profile switch, or a logout, disposes the old module, its timers and its grants.
- **Durable module store** in the main process under `~/.bsv-desktop/color-store/<identityKey>-<chain>/`, with atomic writes and ordered concurrent access.
- **Broadcast hold.** Transactions with a 1Color output, and children of ones this wallet holds, wait in `~/.bsv-desktop/color-guard/<identityKey>-<chain>/` until the module reports them settled (`isSettled(txid)`). Only then are they released to ARC/Arcade. This covers the main process and the monitor worker. Offline receipts are credited and show as pending meanwhile. Any guard fault holds the transaction.
- **Local wallet storage required.** The broadcast hold lives in the main-process storage, so Colored Tokens need local wallet storage. With remote primary storage every `p color` request fails with `ColorLocalStorageRequiredError` (`ERR_COLOR_LOCAL_STORAGE_REQUIRED`, `Colored Tokens need local wallet storage`), no `brc207-color` capability is advertised, and the wallet still opens. A live switch of the primary to remote storage refuses requests from then on. A remote backup keeps tokens enabled, and every backup sync first runs the guard's re-park sweep, so a withheld transaction is synced at `nosend`, not `sending`.
- **HTTP bridge.** Errors are returned as `{ message, name, code?, retryable?, transport? }`, never with `isError`. The JSON body limit stays at 50 MB, so 16 MiB attested receipts and `signAction`'s `colorHandoff` pass through unchanged.
- **Sigma proofs (BRC-230).** The desktop hosts `@bsv/sigma-permission-module` 0.1.0, registered under the scheme id `sigma` and enabled by default. An app can ask for a public key, for a key under a base point the app chooses, and for zero-knowledge proofs (`schnorr`, `dleq`, `or`) made with a wallet-held key. Requests arrive as `encrypt` calls under `p sigma <operation> <purpose>` protocol names.
- **Sigma consent.** At security levels 1 and 2 the wallet asks for every proof and for every key request with an application-chosen base; an approval covers that one request, and proofs have no "allow for N minutes" option. A plain public key request is remembered for 30 minutes per app, security level and purpose. Security-level-0 requests are not prompted, as BRC-230 allows: any app can obtain a level-0 key or proof without the user being asked, so keys that guard value should use security level 1 or 2. The prompts are titled "Public key request", "Derived key request" and "Proof request". Text the app chose (the purpose, the key ID and the app's name) has control, format and line-separator characters and the double quotation marks U+201C–U+201F replaced, and is cut to 120 characters; the purpose and key ID are shown in quotes in a monospace face, apart from the wallet's own words. A request whose prompt is still open when the wallet closes, or is rebuilt for a network or profile switch, is refused.
- **Key derivation for permission modules.** A permission module definition can set `needsKeyDeriver`. Such a module, and no other, receives a view with one function, `derivePrivateKey`, that derives keys only under the module's own protocol namespace (names beginning `p <id> `), only for the counterparty `self`, and only until the wallet is rebuilt or closed. A module whose id is not lowercase letters and digits receives none. Permission modules are host-bundled, trusted code that runs in the wallet's own JavaScript realm; the view limits what a well-behaved module can ask for and guards against mistakes, and it is not a sandbox. A permission module continues to receive the wallet object itself, as before: the view is least authority for this one new argument and is not a containment boundary. `btms` and `color` do not set the flag and receive nothing new.

### Known gaps

- Only labelled `p color` requests are refused on remote storage. An app's transaction with a BRC-162 output and no `p color` basket or label is not held there.
- Profile-free assets (SHIP default provider) are released only when their SHIP host returns an attested admission (`admissionSignature` / `admissionIdentityKey`). Module 0.2.0 otherwise reports `retry` (`ERR_NO_ATTESTATION`) and never marks the transaction settled, so it and its parked children stay held, with nothing shown in the UI (CG-DESK-SETTLED, owned by the module).
- The guard holds any output shaped `<push> <push> OP_2DROP …`, even one that does not decode as 1Color (for example a 2-field PushDrop with `lockPosition: 'after'`). Such a transaction and its children are never broadcast by this wallet, and held txids are not shown in the UI yet.
- A withhold that lands while a backup sync is running can still reach the backup at `sending`.
- Sigma: privileged requests are refused without a prompt.
- Sigma: requests for a counterparty other than `self` are not supported in this version. They are refused without a prompt, at every security level.
- Sigma: there is no timed grant for proofs; every proof is asked for.

### Publish prerequisites

`@bsv/sigma-permission-module` 0.1.0 is vendored as `vendor/bsv-sigma-permission-module-0.1.0-1109252.tgz`, with a `"$@bsv/sigma-permission-module"` override. It is in review upstream (bsv-blockchain/ts-stack#1636). Once it is merged and published to npm, replace the `file:vendor/…` spec with the registry version, remove its override, delete the tarball, and regenerate `package-lock.json`.

### Bug Fixes

- Counterparty key linkage revelation asks for permission by default. Revealing it discloses the root shared secret with that counterparty, and every encryption key and HMAC for the pair can be derived from that secret. Settings → Advanced settings replaces the single key-linkage toggle with separate counterparty and specific toggles. Specific key linkage stays off. A permissions configuration that was already saved keeps every choice it stored; if it has no counterparty-linkage choice, permission is required. The installed wallet toolbox still applies one shared linkage switch, which now defaults to on, so counterparty linkage is gated immediately. The specific-linkage toggle says that it takes effect with the toolbox update that reads the two switches separately; that update leaves specific linkage permission-free without another settings change.
- The Network proxy setting now applies to the wallet's HTTP traffic, not just Chromium. Arcade broadcasts, transaction status and proofs, ChainTracks, fee policy and the monitor worker's status stream previously used Node's global `fetch`, which ignores the app proxy. The main process now routes HTTP(S) through `session.defaultSession.fetch`; the monitor worker uses an undici `ProxyAgent` with the proxy URL the main process passes down. Direct mode is unchanged, and loopback/custom services stay off the proxy.
- The receiving wallet now broadcasts an incoming payment while it takes it in. Wallet Toolbox's `internalizeAction` is meant to post an unproven transaction that is new to the wallet before crediting it, but up to 2.14.6 that step was gated on an `isNew` flag that storage never set, so it never ran: the payee only queued the transaction, and the payee's and payer's background monitors each sent it seconds later. `@bsv/wallet-toolbox` and `@bsv/wallet-toolbox-client` are now 2.14.9, where the payee posts the transaction before a live payment is acknowledged. If the network refuses it (a double spend or an invalid transaction), the payment is not credited and the payer is told it was rejected. If no broadcaster can be reached, the toolbox credits nothing either, so the live payment is kept on this device and acknowledged as received, like a payment that arrives while the network is down, and the wallet takes it on a later retry. The payer's own later post of the same transaction is accepted as a re-submission. Local wallet databases gain an `internalize_receipts` table the first time they open.

## [3.2.0] - 2026-10-20

### Features

- **Push payments.** Pay a person, not a route.
  - Choose who to pay by name, handle, email or identity key, enter an amount, and press Pay.
  - The wallet first delivers the payment live, over an encrypted peer-to-peer (WebRTC) connection, finding the other wallet through the public relay `wss://webrtpay-relay-us-1.bsvblockchain.tech`.
  - If the recipient is not online, the wallet knows within about 2 seconds and asks: "X isn't online right now. Send it to their message box?"
  - Receiving live payments is on by default and needs no clicks, even for a new wallet with no message box. Message box payments are accepted automatically.
  - Every arrival shows a toast.
  - The Receive tab shows "Open to live payments", how payments arrive, and the wallet's identity key.
  - When the relay cannot be reached, signalling falls back to the message box while the relay is retried, backing off from 5 s up to 5 min.
  - Settings → Advanced settings → Direct Payments controls receiving, signalling, and the STUN and TURN servers.
- **Paying someone on the same network.** The "Connect directly on the same network" setting, on by default, lets wallets in the same office or home connect directly. Offers carry this computer's local network address and IPv6 address instead of `.local` names, which the other computer often could not resolve. VPN and virtual adapters are still never shared. Turning it off restores the previous behaviour. On macOS the app now asks for Local Network access.
- The wallet homepage has a "Need help?" card. Troubleshoot checks the wallet and fixes what it can by itself: network, app connections (re-connects the bridge, re-runs certificate trust when needed), failed transactions, coins already spent on-chain, message box anointing, and waiting incoming payments. It only asks the user for things it cannot do: back up, add funds, check the internet. Tour is a spotlight walkthrough of the wallet that explains apps are used in the normal web browser and approved here; it starts by itself once per profile the first time the wallet loads with a 0 sat balance.

### Bug Fixes

- The Arcade callback token is now derived from the wallet key the same way BSV Wallet derives it, so a wallet open in both apps hears one status stream. Each wallet profile has its own token, and restoring a wallet from its recovery phrase restores it. Transactions sent before updating still complete; their remaining status changes arrive through the monitor's regular checks rather than the live stream.
- Storage errors keep their Wallet Toolbox error class across the IPC bridge. The main process sent only the message, so the renderer saw a plain `Error` and lost the code and fields (`WERR_INSUFFICIENT_FUNDS` and the satoshis needed, for one). A toolbox `WalletError` now travels as its JSON and is rethrown as the same class, with the same "Storage method … failed: …" message; other errors are unchanged.
- The counterparty permission sheet ("Select Counterparty Permissions") shows each protocol's app-manifest description under the chip, with the same "Reason:" label as the app permissions sheet. Protocols the registry does not know still show "Protocol description not found." on the chip itself.
- BRC-177 "noSend with expiry" `createAction` requests (a `p nosend expiry …` label) no longer always fail with "Active storage does not support BRC-177 noSend expiry". Wallet Toolbox runs the expiry lifecycle through `prepareNoSendExpiry`, `activateNoSendExpiry` and `armNoSendExpiry` on the active storage; the renderer's IPC storage proxy did not implement them and the main process allow-list did not permit them, so local storage, which supports BRC-177, was reported as not supporting it. Expired BRC-177 actions are reclaimed by the background monitor, so, as BRC-177 requires, local storage offers BRC-177 only while that wallet's monitor is running: a request made just after the wallet opens, or after the monitor process has exited, is still refused with that message. Reclaims run only while BSV Desktop is open with that wallet and network selected.
- Action batches large enough to upload staged data, and batch resume after an expired lease, no longer fail with "packed action batch uploads are not available" or "action batch resume is not available". Local storage advertises these features, but the IPC storage proxy and the main process allow-list lacked `resumeActionBatch`, `putActionBatchPack` and `commitActionBatchByDigest`.
- Export wallet data no longer fails with "Check: timestamp" for wallets whose database stores dates as SQLite timestamps or epoch milliseconds; dates are normalised to ISO in the export.
- "Anoint Host" (Settings → Message Box, and the Payments page prompt) now advertises the host. Since `@bsv/message-box-client` 2.x, `init()` no longer anoints; the button only called `init()`, so no transaction was created and the host stayed "Not Anointed". It now calls `anointHost()`.
- Add an `allowScripts` policy for `better-sqlite3`, `electron`, `electron-winstaller` and `esbuild`. npm 12 skips dependency install scripts that are not listed, so a clean install had no Electron binary ("Electron failed to install correctly").
- Declare `@bsv/air-gap`, `jsqr` and `@bsv/templates` in `package.json`. They have been imported since the 3.0 overhaul but were only present as extraneous installs, so a clean `npm ci` failed to typecheck or build.
- Resolve npm audit findings (60 → 15, no critical). `vitest` 5; `axios` 1.x for `stas-js`; `elliptic` 6.6.1 and `bn.js` 4.12.5 for `bsv`; `qs` 6.16; `@electron/get` 5 for electron-builder. `stas-js` declares test tooling (`jest-allure`, `jest-html-reporter`, `chai`, `chai-as-promised`, `node-fetch`, `test`) as runtime dependencies but never loads them; they are replaced with an empty package. Remaining findings have no fix or are not reachable: `node-forge` (RSA signature verification, which the app does not use), `@bsv/identity-react` → `@types/jest` → `braces` (types only; the fix is identity-react 2.0, which needs `@bsv/sdk` 3), and `elliptic` GHSA-848j (no fixed version).
- App requests over the HTTP bridge (ports 3321/2121) no longer hang forever after unlock. The bridge was connected once, when the permissions manager appeared, which is before backend services finish starting; that attempt failed and was never retried, so the renderer never registered its HTTP listener. It now connects when the wallet is ready.
- The "SSL Certificate Trust" prompt no longer appears on every launch on macOS. Every generated certificate used serial 01 with the same issuer, and the keychain identifies certificates by issuer + serial, so a regenerated certificate was never stored even though its trust setting was. Chromium could not find it and rejected the HTTPS bridge. Certificates now get a random serial, and a certificate with the old fixed serial is replaced once.
- Upgrade `@bsv/sdk` to 2.8.11, Wallet Toolbox core/client to 2.14.4 and `@bsv/message-box-client` to 2.5.4.
- Monitor worker no longer fails wallet startup with "Monitor worker timeout waiting for ready signal". The worker now signals ready before loading Wallet Toolbox, which can take longer than the 10s ready timeout on a cold disk cache.
- The saved-wallet unlock screen only links the recovery flows the wallet's login type can run. Recover original password needs WAB phone verification, so it is no longer offered to recovery-phrase (`mnemonic-advanced`) wallets, where it failed with a missing wallet manager method.
- Manage App shows monthly spending as a positive amount that updates after silent spends. The meter was negating `querySpentSince`, which is already a positive total, so current spending rendered negative and the bar stayed empty. A cached figure is still shown immediately, then refreshed, so spends under an existing grant are no longer frozen on screen.
- Upgrade Wallet Toolbox core/client to 2.14.1 so internal exact-spend metadata cannot invalidate a public `createAction` response after wallet work. Service-charge approvals, SDK 2.8.6 BRC-29 payment/refund behavior, BRC100 calls and BRC39/account-recovery formats remain compatible. Reconcile wallet history before retrying an older failed response.
- Broadcast, prove and track transactions through Arcade the same way the mobile wallet does, on mainnet, testnet and teratestnet: the toolbox's own Arcade provider is primary (Extended Format to `/tx`, with the wallet's callback token and full status updates), TAAL, GorillaPool, WhatsOnChain and Bitails follow as fallbacks that can accept a transaction but never condemn one, and proofs come from Arcade first. The monitor now subscribes to Arcade's SSE status stream, so sends, confirmations and proofs appear as they happen and the UI refreshes on each change.
- Preserve byte arrays across every BRC-100 and app-specific Electron HTTP wallet route, including current typed arrays and historical numeric-key objects, so payment, send/receive, token, cryptographic, and transaction-review flows remain compatible across wallet and app versions.

## [2.1.0] - 2026-04-08

### Features
- **Request Payment**: Users can now request Bitcoin payments from other identities via the Payments page
  - New "Request Payment" tab with recipient search, amount, description, and configurable expiry
  - New "Incoming Requests" tab showing payment request cards with Pay/Decline actions
  - Editable payment amount — payer can modify the amount before fulfilling
  - Optional notes on payments and declines
  - Outgoing request tracker with live status updates (Pending/Paid/Declined/Expired/Cancelled)
  - Cancel pending outgoing requests
- **Request Security Settings** (in Incoming Requests tab):
  - Identity whitelist with on/off toggle — only whitelisted identities can send requests when enabled
  - Identity search integration for adding to whitelist
  - Configurable min/max amount limits to filter dust and oversized requests
- Payments page reorganized into 4 full-width tabs: Send Payment, Request Payment, Incoming Requests, Pending Payments

### Dependencies
- `@bsv/message-box-client` ^2.0.6 (requires >=2.0.7 with payment request methods once published)
## [2.0.9] - 2026-03-18

### Features
- **Wallet Diagnosis tool**: New expandable section in Settings for diagnosing and repairing wallet state issues. Includes quick scan, failed/stuck transaction management, output validation, data cleanup, and change parameter reset.

### Bug Fixes
- **PeerPayClient createHmac error**: Fixed race condition where `PeerPayClient` was initialized with a stale `managers.permissionsManager` reference (undefined) due to async React state propagation. Now uses `permissionsManagerRef.current` which is set synchronously.
- **changeInitialSatoshis validation error**: Added "Reset Change Parameters" tool that restores the default basket's `minimumDesiredUTXOValue` via `Wallet.setWalletChangeParams(144, 32)`, fixing transaction failures on wallets with corrupted remote storage configuration.

## [2.0.0] - 2026-02-10

### Breaking Changes
- Upgrade BSV packages to v2 (`@bsv/sdk`, `@bsv/wallet-toolbox`, `@bsv/wallet-toolbox-client`, `@bsv/identity-react`, `@bsv/message-box-client`, `@bsv/uhrp-react`)

### Features
- **Direct-key auto-login on restart**: Returning users who authenticated with a self-managed private key are now automatically re-authenticated from the stored key material on app restart, matching the CWI-style wallet manager experience
- **Private key file backup**: Generating a random private key in direct-key mode now saves a backup file to `~/.bsv-desktop/privatekey<timestamp>.txt` (read-only), matching the existing mnemonic backup behavior
- **Legacy Bridge sweep mode**: Added a MAX toggle switch to the Send section that sets the output value to the full BSV supply, disables the amount input with explanatory placeholder text, and relabels the send button to "Sweep whole wallet". The success toast and transaction history report the actual swept amount by inspecting the transaction output

### Dependencies
- `@bsv/sdk` 2.0.1 → 2.0.2
- `@bsv/wallet-toolbox` 2.0.5 → 2.0.6
- `@bsv/wallet-toolbox-client` 2.0.5 → 2.0.6
- `electron` 38.2.0 → 38.8.0
- `electron-updater` 6.6.2 → 6.7.3
- `metanet-apps` 1.0.6 → 1.0.9
- `libphonenumber-js` 1.12.23 → 1.12.36
- `dotenv` 17.2.3 → 17.2.4
- `cors` 2.8.5 → 2.8.6
- `@types/react` 18.3.25 → 18.3.28
- `@types/node` 22.18.8 → 22.19.10
- `@types/express` 5.0.3 → 5.0.6

## [0.9.2] - 2026-02-10

### Dependencies
- Dependency updates (see 2.0.0 for details)

## [0.9.1]

- Previous release
