<div align="center">

<br/>

<a href="https://github.com/bsv-blockchain/bsv-desktop"><img src="images/icon.png" alt="BSV Desktop icon" width="160" height="160"></a>

# BSV Desktop

**Your keys, your identity, your desktop.**

A cross-platform desktop wallet for the BSV blockchain, built with Electron and Vite.<br/>
Local self-custody by default, with remote storage when you choose it.

<br/>

<a href="https://github.com/bsv-blockchain/bsv-desktop/releases"><img src="https://img.shields.io/github/v/release/bsv-blockchain/bsv-desktop?style=flat-square&logo=github&color=black" alt="Release"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-22.23.4%20%7C%2024.22.1-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js"></a>
<a href="#-installation"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-000000?style=flat-square&logo=electron&logoColor=white" alt="Platform"></a>
<a href="https://github.com/bsv-blockchain/bsv-desktop/blob/master/LICENSE"><img src="https://img.shields.io/github/license/bsv-blockchain/bsv-desktop?style=flat-square&color=blue&v=2" alt="License"></a>

<br/>

<table align="center" border="0">
  <tr>
    <td align="right">
       <code>CI / CD</code> &nbsp;&nbsp;
    </td>
    <td align="left">
       <a href="https://github.com/bsv-blockchain/bsv-desktop/actions/workflows/ecpm.yml"><img src="https://img.shields.io/github/actions/workflow/status/bsv-blockchain/bsv-desktop/ecpm.yml?branch=master&label=ecpm&logo=github&style=flat-square" alt="ECPM"></a>
       <a href="https://github.com/bsv-blockchain/bsv-desktop/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/bsv-blockchain/bsv-desktop/release.yml?branch=master&label=release&logo=github&style=flat-square" alt="Release workflow"></a>
       <a href="https://github.com/bsv-blockchain/bsv-desktop/commits/master"><img src="https://img.shields.io/github/last-commit/bsv-blockchain/bsv-desktop?style=flat-square&logo=git&logoColor=white&label=last%20update" alt="Last commit"></a>
    </td>
    <td align="right">
       &nbsp;&nbsp;&nbsp;&nbsp; <code>Quality</code> &nbsp;&nbsp;
    </td>
    <td align="left">
       <a href="https://github.com/bsv-blockchain/bsv-desktop/actions/workflows/push.yaml"><img src="https://img.shields.io/github/actions/workflow/status/bsv-blockchain/bsv-desktop/push.yaml?event=pull_request&label=tests&logo=github&style=flat-square" alt="Tests"></a>
       <a href="https://github.com/bsv-blockchain/bsv-desktop"><img src="https://img.shields.io/github/languages/top/bsv-blockchain/bsv-desktop?style=flat-square" alt="Top language"></a>
    </td>
  </tr>

  <tr>
    <td align="right">
       <code>Security</code> &nbsp;&nbsp;
    </td>
    <td align="left">
       <a href="docs/SECURITY_REVIEW.md"><img src="https://img.shields.io/badge/security%20review-documented-blue?style=flat-square" alt="Security review"></a>
    </td>
    <td align="right">
       &nbsp;&nbsp;&nbsp;&nbsp; <code>Community</code> &nbsp;&nbsp;
    </td>
    <td align="left">
       <a href="https://github.com/bsv-blockchain/bsv-desktop/graphs/contributors"><img src="https://img.shields.io/github/contributors/bsv-blockchain/bsv-desktop?style=flat-square&color=orange" alt="Contributors"></a>
       <a href="https://github.com/bsv-blockchain/bsv-desktop/issues"><img src="https://img.shields.io/github/issues/bsv-blockchain/bsv-desktop?style=flat-square" alt="Issues"></a>
    </td>
  </tr>
</table>

</div>

<br/>
<br/>

<div align="center">

### <code>Project Navigation</code>

</div>

<table align="center">
  <tr>
    <td align="center" width="33%">
       🚀&nbsp;<a href="#-installation"><code>Installation</code></a>
    </td>
    <td align="center" width="33%">
       ⚡&nbsp;<a href="#-quick-start"><code>Quick&nbsp;Start</code></a>
    </td>
    <td align="center" width="33%">
       ✨&nbsp;<a href="#-features"><code>Features</code></a>
    </td>
  </tr>
  <tr>
    <td align="center">
       🧭&nbsp;<a href="#-how-it-works"><code>How&nbsp;It&nbsp;Works</code></a>
    </td>
    <td align="center">
       📚&nbsp;<a href="#-documentation"><code>Documentation</code></a>
    </td>
    <td align="center">
       🧰&nbsp;<a href="#-development"><code>Development</code></a>
    </td>
  </tr>
  <tr>
    <td align="center">
       🧪&nbsp;<a href="#-examples--tests"><code>Examples&nbsp;&&nbsp;Tests</code></a>
    </td>
    <td align="center">
       🔐&nbsp;<a href="#-security"><code>Security</code></a>
    </td>
    <td align="center">
      🤝&nbsp;<a href="#-contributing"><code>Contributing</code></a>
    </td>
  </tr>
  <tr>
    <td align="center">
       👥&nbsp;<a href="#-maintainers"><code>Maintainers</code></a>
    </td>
    <td align="center">
       💬&nbsp;<a href="#-support"><code>Support</code></a>
    </td>
    <td align="center">
       ⚖️&nbsp;<a href="#-license"><code>License</code></a>
    </td>
  </tr>
</table>

<br/>
<br/>

**BSV Desktop is the BSV Association reference wallet for the BRC-100
application-to-wallet interface. It runs on macOS, Windows, and Linux, stores
transactions and metadata on the device by default, and can use a remote
storage provider when you turn that on.**

The default configuration is locally stored transactions and metadata, entirely
self-custody. The app gives you identity certificates, payments, overlay
permissions, and a background monitor, and it exposes the wallet to other apps
over a local bridge. This project moved from Tauri to Electron so the wallet
can keep a local database. The migration is written up in [PORTED.md](PORTED.md).

<br/>

## 🚀 Installation

BSV Desktop is a desktop app for macOS, Windows, and Linux. Installers for the
current release are on the
[releases page](https://github.com/bsv-blockchain/bsv-desktop/releases). To build
it yourself, clone the repository and install dependencies.

### Prerequisites

- Node.js 22+ and npm. GitHub Actions installs Node.js `22.23.4` and `24.22.1`
  (`.github/workflows/push.yaml`); the release workflow installs `22.23.4`.
- Git

### Linux display servers

BSV Desktop supports both **Wayland** and **X11** on Linux. The application
detects the display server and uses it:

- **Wayland**: used when it is available
- **X11**: used when Wayland is unavailable or fails to initialize
- **Manual override**: set an environment variable to force X11:

  ```bash
  export GDK_BACKEND=x11
  ./BSV-Browser-*.AppImage
  ```

The application disables the GPU sandbox so AppImages and containerized
environments start more reliably.

<br>

### Clone and install

```bash
git clone https://github.com/bsv-blockchain/bsv-desktop.git
cd bsv-desktop
npm install
```

### Private 1Color test on TeraTestNet

Start the private BRC-207 operator bridge on `http://127.0.0.1:33281`. In a private
QA workspace, launch the development server and Electron from separate terminals.
Choose unused bridge ports for the test instance.

```sh
VITE_COLOR_TTN=1 npm run dev:vite -- --strictPort
BSV_DESKTOP_BRIDGE_PORTS=22121,23321 BSV_DESKTOP_USER_DATA="${WALLET_WORK:?}/trial" npm run dev:electron
```

1. Choose a disposable local profile, switch to **TeraTestNet**, and use test coins only.
2. Open **Payments → 1Color → Connect wallet**. Review the inventory prompt from
   `color.local`. **Receive** shows your public key.
3. Create a fixed supply with **Issue**, or use **Send** to transfer units to
   the other test wallet's receiving key. Check the permissions and amount.
   Keep the panel open. The wallet waits for the transaction to enter its
   broadcast guard and verifies overlay admission before releasing it.
4. Paste the private transfer code into **Receive** on the destination wallet.
   Verify the asset ID and balances on both sides after refreshing and reopening.

If signing succeeded but the overlay was unreachable, use **Retry overlay
submission**. This resubmits the same signed transaction. If the wallet
reports a review error, check **Activity** and keep the private code.
**Recover a signed transfer** accepts only a held outgoing payment with the
original recipient, code and signed atomic BEEF. Never send the same payment
again to resolve a pending receipt.

The development server proxies same-origin POST requests from
`http://localhost:5173/color-ttn` to the private bridge. The development flag
routes profile-free 1Color operations on TTN to that bridge while the app runs. The release renderer excludes the test panel.
Quit the test wallet and stop the development server and bridge after testing.

#### Test with an external BRC-100 app

With that same local TTN profile open, point the browser app's HTTP wallet
client at `http://127.0.0.1:23321`. Verify the TTN checkpoint and the wallet's
`brc207-color=4` capability before requesting token operations. The wallet
prompts for access under the browser origin. The app never needs the operator
bridge URL or credentials.

For a plain fixed-supply issue or transfer, request output zero, preserve
output order, allow delayed broadcast and request the full signed transaction.
The wallet checks the deployment and every token output against overlay
admission before releasing the matching sender hold. Give the receiving app
the original atomic BEEF and private remittance for `internalizeAction`.
If the wallet returns `WERR_REVIEW_ACTIONS`, retain the signed bytes and
remittance for review. Do not create a second transaction.

### Local packaged 1Color trial on macOS

For the paired test, build an arm64 ad hoc app in a private QA workspace.
Prepare a disposable, **local TTN** profile under `$WALLET_WORK/profile`
while the original instance is closed. The per-identity test database
remains under `~/.bsv-desktop`. Never open the same profile concurrently.
Set `STUDIO` to the exact canonical HTTPS origin of the staging frontend
without a trailing slash or port. Set `ELECTRON_ZIP` to the absolute path
of the cached darwin-arm64 archive matching the installed Electron version.
Use the checkout’s locked dependencies, including its Electron SQLite build.

```sh
bash qa/ttn/package.sh
"$WALLET_WORK/app/release/mac-arm64/BSV Desktop TTN.app/Contents/MacOS/BSV Desktop TTN"
```

In this packaged trial, ordinary 1Color transfers from Token Studio and the
wallet show the funded recipient, units and fee for approval. Native sends
use the internal permission scope `transfer.color.local`. Disconnecting one
app clears only its own temporary inventory access and recipient key cache.
The encrypted journal stays with the local wallet.

If the app closes during a transfer, reopen the same profile and go to
**Payments → 1Color → Recover transfer**. Verify the asset, recipient and
transaction ID. For a held transfer, **Retry original transfer** submits
only the saved signed bytes and verifies admission. After broadcast and
overlay verification, choose **Copy transfer code** for a wallet or **Save
.1color** for Token Studio. **Copy private receipt** copies the original
file contents. Share only with the intended recipient. If verification
fails, check Activity and avoid signing a replacement. Recovery covers
new fixed-supply transfers. Older payments, issuance and EPIC invoices
are outside this journal.

The builder reads committed HEAD, packages only a private projection,
verifies its local signature and never publishes. Launch the executable
with the same absolute `WALLET_WORK` exported and unlock the trial normally.
The packaged renderer loads from disk and hands the six allowed POST routes
to the main process. Keep the private bridges running as described below.
The HTTP wallet interface on port 23321 requires the configured browser
Origin. Other origins and Originator-only requests are refused. The normal
wallet permissions still apply. An Origin check alone cannot authenticate a
non-browser caller.

This test bundle skips update checks, certificate trust installation and
the phone-copy helper. Its QA launcher, local transport and staging origin
are separate from the ordinary build. Keep this bundle private. Reconcile
all transactions before retaining the updated disposable profile and
closing the workspace.

### EPIC invoice for 1Color on TeraTestNet

This paired exercise uses the published EPIC 1Color invoice profile and
a private session on one Mac. Use dedicated TTN test profiles. Both must
already hold a shared plain fixed-supply asset. Metanet needs at
least 29 units. Both wallets need TTN sats, including issuance costs.

1. Start the private 1Color bridge as above. In the Metanet checkout, set
   `ASSET_ID` to the deployment ID ending in `_0` and `WALLET_WORK` to an
   owner-only directory. Run `node qa/color-ttn/epicSession.mjs`. It binds
   to `127.0.0.1:33282` and keeps immutable records in `epic-color/`.
2. In BSV Desktop, start the server with
   `VITE_COLOR_TTN=1 VITE_EPIC_TTN=1 npm run dev:vite -- --strictPort`
   and launch Electron. In Metanet with the same private workspace, run
   `VITE_COLOR_TTN=1 VITE_EPIC_TTN=1 bash qa/epic-ttn/macos-staging.sh`.
   Choose **Connect to TTN** in BSV Desktop **Payments** and Metanet
   **Send & Receive**. If the wallets hold multiple assets, select the
   same asset in both wallets. Check the full ID and choose **Use this asset**
   within two minutes. Stale or incomplete balances require reconnecting.
3. In Metanet, enter the issuer's public identity key and choose **Request
   invoice**. In BSV Desktop, **Review request**, compare the payer and
   asset, then **Issue invoice** and approve on the device.
4. In Metanet, **Review invoice**, check the terms and **Prepare payment**.
   Keep both wallets open. Within five minutes, use **Check payment** in
   BSV Desktop to authorize the proposed transaction, then **Pay 29 units**
   in Metanet. Review the asset, token change and TTN fees before signing.
5. In BSV Desktop, **Check payment** again. Refresh ordinary 1Color balances
   and reopen both apps. Expect changes of +29 and −29 with constant supply.
   The wallets check signed ancestry and network observation before mining.
   A block inclusion proof is a separate check.

The signed exchange uses a local mailbox and an `epic-unsafe:` registration.
The URL in the sealed terms is an inert test identifier. This exercise omits
public merchant hosting, cross-device discovery and portable BRC-177 delivery.
The service sees payment metadata, signed messages and remittance. Preserve
its journal, wallet data and receipts privately until reconciliation.

If admission stalls, **Deliver signed receipt** reuses the signed payment.
An interrupted signing step or expired draft requires reconciliation in
Activity. Do not start a replacement payment. The session allows one invoice
per pair and asset. Quit both apps, stop both services and unset the flags
after the trial. Disable `VITE_COLOR_TTN` to return to fixed-key invoices.

### Receiving payments on TeraTestNet

Open **Network & services**, select **TeraTestNet**, then open **Advanced**. To use identity payments, enable **Use Message Box for identity payments** and enter the HTTPS address of a Message Box that serves TeraTestNet. Check the network with the operator first. Saving the address does not register it publicly. Leave Message Box off if you do not have a test server.

Older profiles keep their saved addresses and explicit opt-outs. An inherited mainnet address stays inactive on TeraTestNet. An existing, separately configured HTTPS relay remains available. Check it before sharing a payment link. If registration is pending, use **Refresh** to check the original without another charge.

### Local EPIC development

For test funds, follow the [private TTN instructions](integrations/epic-fixed-invoice/README.md). Keep the mainnet development flag off during TTN testing.

The opt-in fixed-key invoice panel appears under **Payments → Get paid** and **Payments → Pay** for BSV mainnet accounts. This development flow accepts only `epic-unsafe:` codes. **Issuing and paying spend real funds.** Use separate test profiles with small balances. Review the amount and recipient before paying. Issuance requires the device's wallet password or biometrics when a vault exists.

Vite loads the checked-in panel from `integrations/epic-fixed-invoice` using the published `@bsv/epic` package. No local package links are needed. The lockfile keeps Mandala on its compatible 1Color module (0.2.2) and EPIC on its separate dependency (0.3.0).

Use Node 24 and set `METANET` to the matching Metanet Client Desktop integration checkout. Install each checkout's locked dependencies before starting the loopback invoice service in a separate terminal.

```sh
npm --prefix "$METANET" run epic:overlay
```

```sh
VITE_EPIC_LOCAL=1 npm run dev:vite
```

After Vite reports that this checkout owns localhost port 5173, launch Electron in another terminal.

```sh
VITE_EPIC_LOCAL=1 BSV_DESKTOP_USER_DATA="$HOME/Library/Application Support/BSV Desktop EPIC Local" npm run dev:electron
```

This development mode reserves localhost port 5173 for the renderer and proxies the service on 127.0.0.1 port 17466. It uses the internal wallet and leaves the external HTTP bridge to the installed wallet. The user data override separates the vault and browser state. Wallet databases remain keyed by identity under `~/.bsv-desktop`, so never open one profile in both copies. Packaged builds leave the panel and proxy disabled. See the companion checkout’s `integrations/epic-fixed-invoice/README.md` for the isolated two-wallet regtest.

#### Funded regtest on two desktops

For a test payment from Metanet Client to BSV Desktop, start the companion checkout's **two-desktop** regtest server first. Set its `BSV_DESKTOP_CHECKOUT` to this checkout so it bundles this wallet's signer and invoice panel. Use a private disposable workspace (`WALLET_WORK`, mode 0700) containing the server's `EPIC_REGTEST_DIR`. Keep the issuer pairing file private (mode 0600). From this source checkout, with `BSV_DESKTOP_LOAD_DIST` unset, run the following in that workspace environment.

```sh
npm run build:electron
EPIC_ISSUER_PAIR_FILE="$EPIC_REGTEST_DIR/Issuer.url" ./node_modules/.bin/electron .
```

Check for **Local regtest · Test funds only**. Issue an invoice, copy its code to the paired Metanet test window and review the payment there. After credit, compare the transaction ID and balance in the issuer, then restart it with the same workspace and verify the output appears once.

This source-only window uses the normal invoice review and a disposable IndexedDB wallet without a vault. It only connects to the paired regtest service on 127.0.0.1 port 17465. It skips the regular wallet startup, preload, bridge and tray. Keep the directory local and discard the disposable wallet with the test environment.

<br/>

## ⚡ Quick Start

From the repository root, start the app with hot reload:

```bash
npm run dev
```

That command:

1. Starts the Vite dev server on port 5173
2. Compiles TypeScript for the Electron backend
3. Launches Electron with DevTools open
4. Enables hot module replacement for React code

**Dev mode:**

- Automatic recompilation on file changes
- DevTools open automatically (Cmd+Option+I on macOS, Ctrl+Shift+I on Windows and Linux)
- Console logs from both the main process and the renderer
- HTTPS server running on `https://localhost:2121`
- The same process also listens on `http://127.0.0.1:3321`

<br/>

## ✨ Features

BSV Desktop is a wallet for the BSV blockchain. It provides:

- **Official reference implementation** — BSV Association reference wallet for the BRC-100 application-to-wallet interface
- **Self-custody mode** — local key management and SQLite storage
- **Remote storage mode** — WAB (Wallet Authentication Backend) integration with remote storage
- **BRC-100 interface** — local server for external app integration (HTTPS on port 2121, HTTP on port 3321)
- **Identity certificates** — BRC-64/65 certificate management
- **Payment protocol** — BRC-29 payment support
- **Overlay services** — app permissions, baskets, protocols, counterparties
- **Background monitoring** — transaction and proof updates
- **Flexible storage** — local SQLite or a remote storage provider

<br>

<details>
<summary><strong>Binary createAction compatibility hotfix</strong></summary>
<br/>

Upgrade Wallet Toolbox core and client together to 2.14.1. Internal exact-spend
metadata no longer escapes into binary BRC-100 responses after an action is
created or signed; spending authorization still includes storage service charges.
The SDK remains 2.8.6, with its BRC-29 payment correction. No app, database,
BRC-38/39 file or account-recovery migration is needed. Before repeating an
older host's failed creation, inspect wallet history because it may have completed.
The offline regression suite covers completed/partial binary responses and
permission denial, without contacting a wallet service or spending funds.

The core package also advances its middleware floors to the already published
auth middleware 2.2.8 and payment middleware 2.1.8, removing the earlier
application-layer payment-header ceilings. SDK 2.8.6 satisfies their peer floor.

</details>

<br/>

## 🧭 How It Works

BSV Desktop is three processes: a React renderer, an Electron main process, and
a monitor worker.

| Layer | Details |
| --- | --- |
| **React UI** (`src/lib/`) | Wallet state, routing, permission dialogs, and the dashboard |
| **Electron main** (`electron/`) | Window lifecycle, IPC, the BRC-100 bridge, and SQLite |
| **Renderer entry** (`src/`) | React startup, the bridge request handler, and native dialogs |
| **Monitor worker** | A separate Node.js process for transactions, proofs, and UTXO state |
| **Storage** | Local SQLite through better-sqlite3 and Knex, or a remote StorageClient |
| **App bridge** | Express on `https://127.0.0.1:2121` and `http://127.0.0.1:3321` |

<br>

### React UI library (`src/lib/`)

Reusable React components and wallet logic:

- `WalletContext.tsx` — wallet state management and initialization
- `UserInterface.tsx` — main router and permission handlers
- Permission handlers for baskets, certificates, protocols, and spending
- Dashboard pages for apps, identity, trust, and settings

### Electron main process (`electron/`)

Native functionality and backend services:

- `main.ts` — window management and IPC handlers
- `httpServer.ts` — BRC-100 server (HTTPS on port 2121, HTTP on port 3321)
- `storage.ts` — SQLite storage manager with an IPC proxy
- `monitor-worker.ts` — background monitoring process

### Renderer process (`src/`)

Application entry point that uses the UI library:

- `main.tsx` — React app entry and wallet initialization
- `onWalletReady.ts` — request handler for the BRC-100 interface
- `electronFunctions.ts` — native handlers (focus, downloads, dialogs)

<br>

### Project structure

```text
bsv-desktop/
├── src/lib/                      # React UI library
│   ├── WalletContext.tsx         # Wallet state and initialization
│   ├── UserContext.tsx           # App metadata and native handlers
│   ├── StorageElectronIPC.ts     # IPC storage proxy
│   ├── components/               # Reusable components
│   │   ├── AmountDisplay/        # Currency display with rates
│   │   └── *Handler*/            # Permission request modals
│   ├── pages/                    # Dashboard, greeter, and recovery
│   │   ├── Dashboard/            # Main dashboard and settings
│   │   ├── Greeter/              # Runtime wallet configuration
│   │   └── Recovery/             # Password and phone recovery
│   ├── types/                    # Shared UI types
│   └── navigation/               # Menu and routing
│
├── src/                          # Electron app entry
│   ├── main.tsx                  # React app initialization
│   ├── onWalletReady.ts          # BRC-100 request handler
│   ├── electronFunctions.ts      # Native handlers (focus, downloads, dialogs)
│   └── global.d.ts               # Shared types
│
├── electron/                     # Electron backend
│   ├── main.ts                   # Main process, window lifecycle
│   ├── httpServer.ts             # Express server (ports 2121 and 3321)
│   ├── storage.ts                # Storage manager and IPC handlers
│   ├── monitor-worker.ts         # Background monitoring process
│   ├── preload.ts                # IPC bridge (context isolation)
│   ├── storage-loader.cjs        # Lazy-load better-sqlite3
│   └── updater.cjs               # Update helper copied into dist-electron/
│
├── dist/                         # Vite build output
├── dist-electron/                # TypeScript build output
├── release/                      # Packaged apps
│
├── package.json                  # Dependencies, scripts, and electron-builder config
├── tsconfig.json                 # TypeScript config (renderer)
├── tsconfig.electron.json        # TypeScript config (main)
└── vite.config.ts                # Vite build config
```

Packaging is the `build` object in `package.json`. electron-builder reads that
object; the output directory is `release/`.

<br>

### Configuration

Users configure the wallet at runtime. `finalizeConfig` in
`src/lib/WalletContext.tsx` stores the choice; the greeter in
`src/lib/pages/Greeter/index.tsx` submits it. The options are:

- **Authentication**: WAB or self-custody (default: self-custody)
- **Network**: mainnet or testnet
- **Storage**: remote (StorageClient) or local (SQLite)
- **Message Box**: enable or disable message box integration

Configuration is persisted in **Version 3 snapshots** (localStorage, encrypted).

<br>

### Transaction fee rate

For local storage wallets, Settings → Transaction fees shows the configured rate
and the advertised Arcade floor for the selected network. A custom rate is
stored per network on this device and takes effect after restarting Desktop.
The main wallet retains its existing 250 sats/kB default until an override is
saved.

Saving a custom rate requires a fresh successful policy check and rejects rates
below the advertised floor. If policy discovery is unavailable, refresh before
saving; restoring the default remains available offline. The policy uses
1 kB = 1,000 bytes. It is a current advertised minimum, not a guarantee of
confirmation or a quote for an entire unconfirmed transaction package.

One custom setting is shared by transaction storage and its background monitor.
It does not calculate or add an ancestor surcharge. A lower rate may leave
transactions with underfunded unconfirmed ancestors unable to confirm. Remote
storage providers control their own fees; this setting does not change them.
Already-created transactions are not repriced, and later network policy changes
do not automatically raise the saved rate.

<br>

### Storage modes

#### Local storage (self-custody)

- **Database**: SQLite via better-sqlite3 and Knex
- **Location**: `~/.bsv-desktop/wallet-<identityKey>-main.db` on mainnet, or
  `wallet-<identityKey>-test.db` on testnet, one file per identity key. When a
  wallet data file is the main device copy, that identity and network opens
  `~/.bsv-desktop/wallet-portability-v1/<archiveId>.db`
  ([Wallet data files](docs/wallet-data-files.md)). Earlier layouts used
  `~/.bsv-desktop/wallet.db` (mainnet) and `wallet-test.db` (testnet).
- **Features**: full offline mode, no external dependencies
- **Architecture**: IPC proxy from renderer → main → StorageKnex

#### Remote storage (WAB)

- **Provider**: StorageClient (HTTP)
- **Server**: a URL you configure (for example `https://storage.babbage.systems`)
- **Features**: cloud backup, multi-device sync
- **Authentication**: WAB (Wallet Authentication Backend) with phone or DevConsole verification

<br>

### Background monitoring

BSV Desktop runs a separate Monitor worker process that:

- Monitors for new transactions
- Updates merkle proofs
- Tracks UTXO state changes
- Syncs certificates and outputs

**Implementation**:

- `electron/monitor-worker.ts` — a separate Node.js process
- SQLite WAL mode so the app and the monitor can use the database together
- Starts when the wallet initializes
- Shuts down when the app exits

<br>

### BRC-100 interface

External apps connect to the wallet on the local bridge. `electron/httpServer.ts`
listens on HTTPS port 2121 and on HTTP port 3321.

**Endpoints**:

- `POST /createAction` — create and broadcast transactions
- `POST /createHmac` — generate HMAC signatures
- `POST /createCertificate` — create identity certificates
- `GET /isAuthenticated` — check wallet authentication status
- And the other BRC-100 interface methods

**CORS**: enabled for all origins (`origin: '*'` in `electron/httpServer.ts`).

**Testing**:

```bash
curl https://127.0.0.1:2121/isAuthenticated
```

```bash
curl -X POST https://127.0.0.1:2121/isAuthenticated
```

<br/>

## 📚 Documentation

| Document | Description |
| --- | --- |
| **[desktop.bsvb.tech](https://desktop.bsvb.tech)** | Published site (`docs/CNAME`) |
| **[PORTED.md](PORTED.md)** | Tauri to Electron migration, and why local SQLite required the move |
| **[PORTING_SUMMARY.md](PORTING_SUMMARY.md)** | Porting summary |
| **[QUICKSTART.md](QUICKSTART.md)** | Short start notes |
| **[CHANGELOG.md](CHANGELOG.md)** | Release notes |
| **[AGENTS.md](AGENTS.md)** | Architecture notes for people and agents working in this repository |
| **[Wallet data files](docs/wallet-data-files.md)** | Encrypted wallet data import, export, and activation |
| **[Desktop wallet experience](docs/desktop-wallet-ux.md)** | Payments, recovery, and the desktop UI |
| **[ECPM](docs/ECPM.md)** | ECPM and wallet feature permissions |
| **[Security review](docs/SECURITY_REVIEW.md)** | Security and performance review of the Electron app |
| **[Direct payments design](docs/webrtc-direct-payments-design.md)** | Design notes for direct payments |
| **[Direct payments testing](docs/webrtc-direct-payments-testing.md)** | How those payments are tested |
| **[LICENSE](LICENSE)** | Apache License 2.0 |

<br/>

## 🧰 Development

### Build

```bash
npm run build
```

This runs:

- `npm run build:renderer` — Vite build → `dist/`
- `npm run build:electron` — TypeScript build → `dist-electron/` (`electron/storage-loader.cjs` and `electron/updater.cjs` are copied there)

### Package

```bash
# Current platform
npm run package

# Platform-specific builds
npm run package:mac      # macOS (DMG + ZIP, x64 and arm64)
npm run package:win      # Windows (NSIS)
npm run package:linux    # Linux (AppImage, DEB, and RPM)
```

Built packages land in `release/` with versioned filenames. For version
`4.0.1` those names are:

- `BSV-Browser-4.0.1-arm64-mac.dmg` and `BSV-Browser-4.0.1-x64-mac.dmg`
- `BSV-Browser-4.0.1-arm64-mac.zip` and `BSV-Browser-4.0.1-x64-mac.zip`
- `BSV-Browser-Setup-4.0.1.exe`
- `BSV-Browser-4.0.1-x86_64.AppImage`
- `bsv-desktop-electron_4.0.1_amd64.deb`
- `bsv-desktop-electron-4.0.1.x86_64.rpm`

macOS and Windows names come from `build.artifactName` in `package.json`. The
Linux deb and rpm names follow the npm package name `bsv-desktop-electron`.

<br>

### Debugging

**Main process** (Electron backend):

```bash
# Logs appear in the terminal where `npm run dev` runs
console.log('[Main]', 'Debug message')
```

**Renderer process** (React UI):

```bash
# DevTools open automatically in dev mode
# Cmd+Option+I (macOS) or Ctrl+Shift+I (Windows/Linux)
console.log('[Renderer]', 'Debug message')
```

**Wallet bridge**:

```bash
curl -X POST https://127.0.0.1:2121/isAuthenticated
```

<br>

### Where code goes

- **UI components** go in `src/lib/components/`
- **Pages** go in `src/lib/pages/`
- **Electron backend** changes go in `electron/`
- **Shared types** go in `src/lib/types/` or `src/global.d.ts`

<br>

### Dependencies

#### Core wallet

- `@bsv/wallet-toolbox` — wallet managers, storage, permissions
- `@bsv/sdk` — BSV blockchain primitives
- `@bsv/message-box-client` — message box integration
- `@bsv/uhrp-react` — UHRP protocol support

#### Electron backend

- `electron` — desktop framework
- `express` — HTTP server
- `better-sqlite3` — SQLite database
- `knex` — SQL query builder

#### React frontend

- `react` + `react-dom` — UI framework
- `@mui/material` + `@emotion` — Material UI components
- `react-router-dom` — routing (v5)
- `react-toastify` — toast notifications

<br>

### GitHub workflows

| Workflow | When it runs |
| --- | --- |
| [`.github/workflows/push.yaml`](.github/workflows/push.yaml) | `pull_request` and `merge_group`. Installs dependencies, runs `npm test`, `npm run test:wallet-files`, and `npm run build` on Node.js 22.23.4 and 24.22.1 |
| [`.github/workflows/ecpm.yml`](.github/workflows/ecpm.yml) | `pull_request`, and `push` to `master`. Runs `npm run test:ecpm` on Node.js 24.22.1 |
| [`.github/workflows/release.yml`](.github/workflows/release.yml) | Manual dispatch on current `master` with its full internally qualified SHA. Builds macOS, Linux and Azure-signed Windows, then creates a draft release |
| [`.github/workflows/test-build.yml`](.github/workflows/test-build.yml) | Pushes to `test-build/**`. Signed macOS and unsigned Windows QA installers as Actions artifacts, with no GitHub release |
| [`.github/workflows/azure-signing-check.yml`](.github/workflows/azure-signing-check.yml) | Manual token-exchange verification on `master`, with no signing or installer |

<br>

### Releasing a new version

#### 1. Reserve the next unused version

Review the published releases, drafts and tags before changing the version.
Update both npm files and the changelog in the reviewed branch. The following
example assumes the change from 4.0.0 to 4.0.1 has already merged.

#### 2. Complete internal QA before Windows signing

Build and test the exact reviewed source on an internal `test-build/**` branch.
Windows artifacts are explicitly unsigned and never reach an updater feed.
Keep the source, artifact hashes and QA result together. Once that commit is
current `master` and QA is complete, dispatch the normal release with its full
SHA. Signing is never triggered by a tag or branch QA build.

```bash
gh workflow run release.yml --ref master -f qualified_sha=FULL_40_CHARACTER_COMMIT
```

The [release workflow](.github/workflows/release.yml) checks the exact checkout,
current `master`, matching version tag if present and release inventory before
signing and again before creating a new draft. The Windows handoff repeats the
draft-aware check after the macOS/Linux jobs pass, using a separate write-scoped
preflight job. Build jobs retain read-only contents access; only Windows can
request an OIDC token. This is a fresh preflight, not an atomic lock against
manual draft creation. An existing release, draft,
conflicting tag or moved branch stops the run. Never delete a draft to clear a
failed check. A successful run creates the version tag with the draft.

#### 3. Azure signing and updater verification

Network Ops configures this repository's own GitHub OIDC federation and signer
role on the established Azure Public Trust profile. Store configuration as
repository secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`,
`AZURE_ARTIFACT_SIGNING_ENDPOINT`, `AZURE_ARTIFACT_SIGNING_ACCOUNT`,
`AZURE_ARTIFACT_SIGNING_PROFILE` and `AZURE_ARTIFACT_SIGNING_PROFILE_EKU`.
Merge the reviewed source first so the discovery workflow exists on `master`.
Before any signing dispatch, run the identity workflow with its default inputs
to record only the actual allowlisted GitHub subject and workflow claims,
without Azure credentials. After recording the actual subject and configuring
its exact federation, run the default-branch workflow with `verify_azure=true`
to verify Azure access without consuming a signature. Neither mode signs files.
Source integration does not authorize a signing run
until discovery and token exchange succeed. Bootstrap cannot run from this PR
before the default-branch workflow is merged.

The verified operational signer is **Peer to Peer Privacy Systems Research
LLC**. BSV Association remains the application's author; the two identities
are distinct. The checker binds the publisher and the durable profile EKU,
not a daily rotating leaf thumbprint. This does not establish continuity with
an old certificate's publisher or Windows reputation.

The Electron signing hook signs the embedded app, NSIS uninstaller and final
NSIS installer before updater SHA-512 metadata is computed. It uses the pinned
ArtifactSigning 0.1.8 module, Azure Login OIDC's CLI credential only and an
RFC3161 timestamp. Every signed file is independently verified. The existing
NSIS installer format, app ID, update URL and update-signature setting remain
unchanged. No MSI or portable target is introduced.

For a local unsigned Windows package use `WIN_SIGNING_MODE=unsigned npm run
package:win`. CI permits that mode only on internal `test-build/**` branches.
The production workflow always requires Azure signing; there is no KeyLocker
or unsigned-release fallback.

#### 4. Publish the release

1. Go to [GitHub Releases](https://github.com/bsv-blockchain/bsv-desktop/releases)
2. Open the workflow draft for `v4.0.1` and verify its commit.
3. Download the 14 assets into an empty directory. Expect the eight
   [installers and archives](#package), three updater manifests, the AppImage
   signature, `SHA256SUMS` and its signature. From the exact release checkout run
   `node scripts/verify-release-assets.mjs <directory>` and
   `node scripts/verify-update-metadata.mjs <directory>`. Verify the publisher
   signatures and test installation and update from the last public version.
4. Write release notes and publish only after the release checks pass.

#### 5. Update documentation

Update README.md, PORTED.md, or CHANGELOG.md as needed.

<br/>

## 🧪 Examples & Tests

Automated tests run in GitHub Actions. View
[Install and Test](.github/workflows/push.yaml) and
[ECPM integration](.github/workflows/ecpm.yml).

`npm test` runs the Vitest suites named in the `test` script, then
`npm run test:webrtc`. Wallet data files and ECPM have their own scripts:

```bash
npm test
npm run test:wallet-files
npm run test:ecpm
```

`npm run test:wallet-files` needs Node-native SQLite (`npm rebuild better-sqlite3`).
Run `npm run rebuild:electron` before launching Electron after that rebuild.
`npm run test:ecpm` runs `node scripts/test-ecpm.mjs` and
`node scripts/test-permission-sessions.mjs`.

Check the local bridge while the app is running:

```bash
curl https://127.0.0.1:2121/isAuthenticated

curl -X POST https://127.0.0.1:2121/isAuthenticated
```

Manual checklist:

- [ ] App launches and shows the login screen
- [ ] WAB authentication works (with a real WAB server)
- [ ] Self-custody mode works (local database)
- [ ] Balance displays correctly
- [ ] Sending transactions works
- [ ] HTTPS server responds on port 2121
- [ ] The app packages without errors

<br/>

## 🔐 Security

The default wallet is self-custody: keys and the SQLite database stay on the
device, under `~/.bsv-desktop/`. Remote storage and WAB are opt-in. The local
bridge accepts connections from any origin so other apps on the machine can
call BRC-100.

[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) is the repository's
security and performance review. Questions and reports go to
[GitHub Issues](https://github.com/bsv-blockchain/bsv-desktop/issues).

<br/>

## 🤝 Contributing

### Development workflow

1. **Fork and clone** the repository
2. **Create a feature branch**: `git checkout -b feature/my-feature`
3. **Make changes** and test with `npm run dev`
4. **Build**: `npm run build` to confirm compilation succeeds
5. **Test packaging**: `npm run package` to verify the build output
6. **Commit**: use clear commit messages
7. **Push and open a pull request**: describe the changes and how you tested them

Issue templates:
[bug report](.github/ISSUE_TEMPLATE/bug_report.md) and
[discussion](.github/ISSUE_TEMPLATE/discussion.md). The pull request template
is [`.github/pull_request_template.md`](.github/pull_request_template.md).

### Code structure

- **UI components** go in `src/lib/components/`
- **Pages** go in `src/lib/pages/`
- **Electron backend** changes go in `electron/`
- **Shared types** go in `src/lib/types/` or `src/global.d.ts`

<br/>

## 👥 Maintainers

| [<img src="https://github.com/bsv-blockchain.png" height="50" alt="BSV Association" />](https://github.com/bsv-blockchain) |
| :--: |
| [BSV Association](https://github.com/bsv-blockchain) |

The package author is BSV Association
([support@bsvassociation.org](mailto:support@bsvassociation.org)).

<br/>

## 💬 Support

- **Issues**: [GitHub Issues](https://github.com/bsv-blockchain/bsv-desktop/issues)
- **Discussions**: [GitHub Discussions](https://github.com/bsv-blockchain/bsv-desktop/discussions)
- **Documentation**: [PORTED.md](PORTED.md) for the architecture of the Electron port, and the [documentation table](#-documentation) for the rest

### Related projects

- [wallet-toolbox](https://github.com/bsv-blockchain/wallet-toolbox) — core wallet functionality
- [ts-sdk](https://github.com/bsv-blockchain/ts-sdk) — BSV TypeScript SDK
- [overlay-services](https://github.com/bsv-blockchain/overlay-express-examples) — overlay network examples

<br/>

## 📝 License

[![License](https://img.shields.io/github/license/bsv-blockchain/bsv-desktop.svg?style=flat&v=2)](LICENSE)

Apache License 2.0. See [LICENSE](LICENSE).
