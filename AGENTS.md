# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**bsv-desktop** is an Electron-based desktop wallet for BSV blockchain built with React. It provides a complete wallet interface with support for both self-custody (local SQLite) and remote storage (WAB) modes. The project implements the BRC-100 wallet interface and exposes an HTTP server on port 3321 for external app integration.

**Architecture**: Electron (Node.js backend) + React (TypeScript frontend) + SQLite (local storage)

## Key Commands

### Development
```bash
npm run dev                  # Start dev server with hot reload
npm run dev:vite            # Start Vite only (port 5173)
npm run dev:electron        # Build Electron and launch
```

### Build
```bash
npm run build               # Build both renderer and Electron
npm run build:renderer      # Vite build → dist/
npm run build:electron      # TypeScript build → dist-electron/
```

### Packaging
```bash
npm run package             # Package for current platform
npm run package:mac         # macOS (DMG + ZIP)
npm run package:win         # Windows (NSIS + Portable)
npm run package:linux       # Linux (AppImage + DEB)
```

Output: `release/` directory

### Testing & Linting
```bash
npm run lint:ci             # Currently no-op
npm run test                # Currently no tests
```

## Architecture Overview

### Three-Process Architecture

**1. Electron Main Process** (`electron/`)
- Window lifecycle and IPC handlers (`main.ts`)
- HTTP server on port 3321 for BRC-100 interface (`httpServer.ts`)
- Storage manager with SQLite backend (`storage.ts`)
- Monitor worker process spawner (`storage.ts` → `monitor-worker.ts`)
- IPC security bridge (`preload.ts`)

**2. Renderer Process** (`src/`)
- React application entry (`main.tsx`)
- Wallet HTTP request handler (`onWalletReady.ts`)
- Native function wrappers (`electronFunctions.ts`)
- Storage IPC proxy (`StorageElectronIPC.ts`)

**3. Monitor Worker Process** (`electron/monitor-worker.ts`)
- Separate Node.js process for background tasks
- Runs `Monitor` from `@bsv/wallet-toolbox`
- Monitors transactions, proofs, UTXO state
- SQLite WAL mode for concurrent access

### Core Context System

The React app uses two primary contexts:

**1. WalletContext** ([src/lib/WalletContext.tsx](src/lib/WalletContext.tsx))
- **Wallet Managers**:
  - `WalletAuthenticationManager` (WAB mode with phone/DevConsole auth)
  - `CWIStyleWalletManager` (self-custody mode)
  - Both create `WalletPermissionsManager` for permission handling
- **Permission Queues**: basket, certificate, protocol, spending, grouped
- **Group Permission Gating**: Batches related permission requests
- **Configuration**: Network (main/test), WAB URL, storage URL, auth method
- **Snapshot Management**: Version 3 format with config persistence

**2. UserContext** ([src/lib/UserContext.tsx](src/lib/UserContext.tsx))
- Platform-agnostic native handlers (focus, download, dialogs)
- Modal visibility state for permission handlers
- App metadata (version, name)

### Wallet Initialization Flow

**New Users**:
1. `WalletConfig` component shows → user selects network, auth, storage
2. `finalizeConfig()` validates and stores config in WalletContext state
3. Wallet manager created based on `useWab` flag
4. User provides password → `providePassword()` → authenticated
5. Snapshot saved to `localStorage.snap` (Version 3 format)

**Returning Users**:
1. Snapshot detected in localStorage
2. Config restored **before** wallet manager creation (critical for preventing duplicates)
3. Wallet manager created with restored config
4. Snapshot loaded into wallet manager
5. User authenticated automatically

### Snapshot Format (Version 3)

```
[version byte: 3]
[varint: config_length]
[config JSON bytes]
[wallet snapshot bytes from WalletManager]
```

**Config includes**: `wabUrl`, `network`, `storageUrl`, `messageBoxUrl`, `authMethod`, `useWab`, `useRemoteStorage`, `useMessageBox`, and for recovery-phrase wallets `mnemonicProfiles` (`{ active, profiles: [{ index, name?, identityKey?, network, restorePending?, deleted? }], order?, hidden? }`; `network` is the open profile's)

### Wallet Profiles (recovery-phrase wallets)

`loginType: 'mnemonic'` wallets use `MnemonicProfileWalletManager` (`src/lib/services/`), which gives the existing profile dialog in `Menu.tsx` its `listProfiles` / `addProfile` / `switchProfile`. Profile n derives primary `m/0'/n'` and privileged `m/1'/n'`, the same scheme as BSV Wallet; profile 0 is the original wallet. The saved `primaryKeyHex` secret is always profile 0 (it anchors the phrase); the wallet snapshot holds the key of the profile that was open. Indices are append-only, so adding profiles in the same order on a new device restores the same identities. WAB and `mnemonic-advanced` wallets keep `CWIStyleWalletManager`'s own profiles.

The records follow the phone apps' profile store (`@bsv/expo-wallet-toolbox` `core/profiles/profileStore.ts`, used by BSV Wallet and the BSV Wallet app), so a phrase means the same profiles everywhere:
- **Names** are optional and private, at most 24 characters (counted by character) for a new or renamed profile; older saved names stay. An unnamed profile shows `profile_label` ("Profile n+1", `services/profileLabel.ts`); the label is never saved or sent. The names older versions saved for unnamed profiles ("Default", "Profile n+1") read back as unnamed. Two live profiles never show the same text.
- **Network per profile**: each record has `network`. A new profile starts on the wallet's network; a network change in Settings moves only the open profile. `WalletService.switchMnemonicProfile` opens a profile on another network by reopening the wallet there (the same close, reopen and rollback as `applyNetworkSettings`, in `_reopenOnNetwork`); `config.network` always equals the open profile's network (a profile is stamped with the network it opens on). After such a switch the snapshot can hold another profile's key of the same phrase; start-up accepts it (`profileIndexOfKey`), still only for keys this phrase derives. Copy to phone offers only the profiles on the wallet's network now.
- **Removed** (`deleted: true`, never profile 0): a marker that keeps the index, left out of every list, the layout and switching. Desktop does not remove profiles itself (it hides them); markers come from a copy, whose offer carries the sender's `removed` indices (an optional field, `walletCopy/protocol.ts`). A gap in a copy that is not marked removed is an unnamed live profile.
- **Discovery** (`services/profileDiscovery.ts`): after a phrase import, probe profiles 1, 2, … for a remote backup (the phone's backup cache) and register each found one with `restorePending` networks; a removed profile is passed over. The probe is passed in; the backup client and the restore that clears `restorePending` belong to the backup cache work.
- **Desktop only**: `order` and `hidden` (display, `services/profileOrder.ts`). Network names differ from the phone's: desktop `ttn` is the phone's `teratest`; map it at every boundary that crosses to a phone. Desktop `tstn` (the toolbox's `tstn`, real proof of work) has no phone counterpart: the phone's `scaletest` is the toolbox's `regtest`.

**Critical Implementation**:
- Config restoration happens in **early useEffect** (before wallet manager creation)
- Prevents cascading state updates and duplicate wallet managers
- Backward compatible with Version 1/2 snapshots
- Saved on: authentication, password change, profile switch, logout

### Contacts (address book)

`/dashboard/contacts` (`src/lib/pages/Dashboard/Contacts/`). People (identity keys) are saved in the wallet's encrypted `contacts` basket through the SDK's contacts API (`IdentityClient.getContacts` / `saveContact` / `removeContact`; `ContactsManager` itself isn't exported), so they follow the wallet to other devices and other BRC-100 apps can show the names. Each save or removal is a small transaction (it shows in Activity as "Add Contact" / "Update Contact" / "Delete Contact"). BSV addresses can't go in that basket, so address contacts are kept in localStorage per identity and network (`contacts-addresses-v1:<identityKey>:<chain>`). Our fields (favourite, source, addedAt, certifiedName) ride in the SDK record's `metadata`. Before paying a saved person, `keyCheck.ts` looks up the identity overlay (3 s cap, never blocks); the review warns only when the saved key lost its certificate and exactly one other key now carries the certified name. Payments to an address are labelled `to-address:<hex of version byte + hash160>` (`toAddressLabel` in `components/sigil/sigilModel.ts`), because the wallet lower-cases labels and that spoils base58; older payments carry the lower-cased address. Pay and Request link to `/dashboard/payments?tab=send&to=…` / `?tab=receive&from=…`; `/dashboard/contacts?add=<recipient>&name=…` opens the add sheet filled in.

### Collectibles (1Sat Ordinals)

`/dashboard/collectibles` (`src/lib/pages/Dashboard/Collectibles/`, sidebar under Apps, ⌘6; Settings moved to ⌘7). Every basket the storage manager knows (`findOutputBaskets`; remote storage falls back to `KNOWN_BASKETS`; `p …` permission-module baskets are skipped) is listed with locking scripts, and spendable 1-sat outputs carrying an `ord` envelope become collectibles (`ordinals.ts` parses envelope, P2PKH and MAP; `collectiblesModel.ts` names, numbers and groups them: MAP `subTypeData.collectionId` / `collection`, then `app`, then basket). Names are on-chain only. Pictures: an `image/*` inscription directly, or a `b://<txid>` link whose B:// upload (output 0) is fetched once from WoC and kept in memory and IndexedDB (`collectiblesArt.ts`). `/dashboard/collectibles/<collectionId>?item=<txid.vout>` opens the detail sheet. Send and Burn (`collectiblesWallet.ts`) spend the card as a createAction input the page signs itself (`signOrdinalInput`, with the basket entry's customInstructions `{protocolID, keyID, counterparty}`; none → not movable); Send keeps the script and swaps the key hash (`relockOrdinal`): to a BSV address, or to an identifier via a key derived with `[2, '1sat ordinal transfer']` and a random keyID, delivered in the recipient's message box `collectibles_inbox` (undelivered ones wait in `collectibles-outbox-v1:<identity>:<chain>`); the page takes in deliveries to basket `collectibles`. Burn spends into `OP_FALSE OP_RETURN` (0 sats). Labels: `collectible send` / `collectible burn` / `collectible received`.

### Storage Architecture

**Local Storage** (`useRemoteStorage: false`):
```
Renderer (WalletContext)
  ↓ buildWallet()
StorageElectronIPC (IPC wrapper)
  ↓ electron.storage.callMethod()
Main Process (storage.ts)
  ↓ StorageManager.callMethod()
StorageKnex
  ↓ Knex queries
SQLite (~/.bsv-desktop/wallet-<identityKeyHex>-main.db)
```

**Remote Storage** (`useRemoteStorage: true`):
```
Renderer (WalletContext)
  ↓ buildWallet()
StorageClient (HTTP)
  ↓ Fetch requests
Remote Storage Server
```

**Storage Manager** (`electron/storage.ts`):
- Maintains Map of storage instances by `identityKey-chain`
- IPC handlers: `isAvailable`, `makeAvailable`, `callMethod`, `initializeServices`
- Spawns Monitor worker per identity/chain
- SQLite WAL mode enabled for concurrent access

### Permission Request Flow

1. **Request Reception**: External app calls BRC-100 method → permission needed
2. **Callback Invoked**: `WalletPermissionsManager` calls bound callback (e.g., `basketAccessCallback`)
3. **Queueing**: Request added to type-specific queue in WalletContext
4. **Modal Display**: Handler component (e.g., `BasketAccessHandler`) shows modal for first queued item
5. **User Decision**: User approves/denies → calls permission manager method
6. **Queue Advancement**: `advance*Queue()` removes handled request, shows next

**Group Permissions**:
- `groupPhase` state: 'idle' | 'pending'
- Individual requests buffered when grouped request arrives
- After grouped decision, buffered requests evaluated against decision
- Uncovered requests re-queued for individual approval

### HTTP Server (BRC-100 Interface)

**Flow** (`electron/httpServer.ts`):
1. External app → `POST http://127.0.0.1:3321/createAction`
2. Express server receives request
3. Main process → IPC `http-request` → Renderer
4. Renderer's `onWalletReady` handler → `WalletInterface` method
5. Renderer → IPC `http-response` → Main process
6. Main process returns HTTP response to external app

**CORS**: Enabled for all origins

### Tray (menu bar / notification area)

`electron/tray.ts`: a native menu on the tray icon (macOS menu bar, Windows notification area, Linux tray). While the wallet is unlocked it shows the balance (as the app formats it; "Balance hidden" respects Hide balance), Pay (a submenu of favourites and recent people), Get paid, waiting payment requests and app approvals (the icon gets a badge), Open, Recent activity, Copy identifier and Lock; while locked, only Unlock. The page feeds it through `tray:update` from `components/shell/TraySync.tsx` (mounted in the dashboard, so unmounting = locked) and follows `tray:navigate` (only `/dashboard…` routes). Closing the window hides it to the tray (`keepRunningOnClose`) so the HTTP bridge keeps answering apps; a real quit (Quit, Cmd+Q, an update via `markQuitting()`) still quits. The app is single-instance (`second-instance` shows the window). Settings → This computer: "Start with your computer" (login item with `--hidden`; a `~/.config/autostart` entry on Linux) and, on macOS, "Keep in Dock when closed" (default off: the Dock icon hides with the window). Icons: `build/tray/` (macOS template images, Windows/Linux tiles, badge variants; regenerate with `python3 scripts/generate-tray-icons.py`; the macOS menu-item icons, drawn from the app's Ionicons, with `node scripts/generate-tray-menu-icons.mjs`), shipped via `extraResources`. If the desktop has no tray, closing quits as before. While the wallet works (opening: `WalletService` lifecycle `initializing`; reading balance and transactions: `useWalletOverview`) the icon turns, then shows a green check for 1.5 s; work joins through `trayWork()` / `withTrayWork()` in `src/lib/services/trayActivity.ts` (→ `tray:busy`). Work under 400 ms shows nothing; with reduced motion the mark holds still and only the check shows. The menu's words come from the page in the app's language (`components/shell/TrayLabels.tsx` → `tray:labels`, keys `tray_*`; English fallback in `tray.ts`). On macOS the waiting count shows beside the icon; Windows/Linux menus get black or white icons following the system theme.

**Menu, in full** (unlocked): "Restart to update" when one has downloaded; a status line (network · up to date · checked N min ago / Offline / Can't reach the network); the balance; Pay, Pay again ▸, Get paid, Copy payment link; up to 5 waiting approvals and requests by name ("peck.shop wants to spend 500 sats") then "+N more"; Activity ▸ (last 5); Open an app ▸; Switch profile ▸; Copy identifier; Lock (with "Locks in N min"); Hide balance ☑; Mute notifications ▸ (1 hour / until tomorrow / off; `mutedUntil` in `utils/notificationSettings.ts`); Apps can reach your wallet ☑. Locked: Unlock with Touch ID (`electron/trayUnlock.ts`, the vault's own biometric unlock; the page finishes on `vault:unlocked-externally`), Unlock…, the apps switch. The tooltip repeats balance, waiting count and offline/paused. Icon precedence: working > locked (padlock) > offline or apps paused (dimmed) > badge > test-network dot. The page sends the extra state in `tray:update` (validated by `sanitizeState`); the menu acts on the page through `tray:action` (whitelist: `hide-balance`, `switch-profile`, `mute`). macOS Dock menu and Windows taskbar tasks (`--tray-action=pay|get-paid|lock`, handled in `second-instance`) offer the same quick actions.

**Pause apps** (`electron/bridgeControl.ts`): while paused, every request on the HTTP bridge gets 503 `ERR_WALLET_PAUSED` (CORS preflight and `manifest.json` still answer; the ports stay held); waiting requests are cancelled. Not persisted: each launch starts resumed. Settings → Security switch; the dashboard shows "Apps are paused · Resume". **Global hotkey** (`electron/globalHotkey.ts`): off by default; opens the tray menu (`popUpTrayMenu`); macOS ⌃⌥B / ⌃⌥W / ⇧⌃⌘B, elsewhere Ctrl+Shift+Alt+B/W or Super+Shift+B; saved as `globalHotkey` in `tray-settings.json` (which `writeStored` merges, keeping unknown keys).

### Monitor Worker Process

**Lifecycle**:
```
Main Process (storage.ts)
  ↓ fork('monitor-worker.js')
Worker Process (monitor-worker.ts)
  ↓ sends 'ready' message
Main Process
  ↓ sends 'start' with {identityKey, chain}
Worker Process
  ↓ creates DB connection (WAL mode)
  ↓ creates Monitor
  ↓ startTasks()
  ↓ sends 'monitor-started'
[Background monitoring runs]
Main Process (on shutdown)
  ↓ sends 'stop'
Worker Process
  ↓ stopTasks()
  ↓ exit
```

**BRC-177 gate**: `StorageManager` offers BRC-177 noSend expiry (`brc177NoSendExpiry` in `getCapabilities`, and the `prepareNoSendExpiry`, `activateNoSendExpiry` and `armNoSendExpiry` writer calls) only while that wallet's worker has reported `monitor-started` and has not since been asked to stop, exited or emitted a process `error`: the worker's Monitor is what broadcasts the reclaim at the deadline.

**Network services** (`electron/arcade.ts`, `electron/arcadeSse.ts`): main process and worker both build Services with `createArcadeServices(chain, callbackToken)` — Arcade primary with the wallet's callback token, bsv-wallet's fallback hosts after it. The renderer derives the token from the wallet key exactly as bsv-wallet does (`deriveArcadeCallbackToken` in `src/lib/services/createServices.ts`) and passes it over `storage:initialize-services`; main hands it to the worker in its `start` config. Neither process can derive it, and neither logs it. The worker enables `TaskArcadeSSE` (`configureArcadeSSE`) and forwards status changes as `tx-status-changed` → main → renderer `wallet:tx-status-changed` → window `balance-changed` / `tx-status-changed`.

**Why Separate Process**:
- Prevents blocking main thread during `Monitor.startTasks()`
- Isolates errors (worker crash doesn't affect app)
- Concurrent SQLite access via WAL mode

### Encrypted History Backup (backup cache)

A recovery-phrase wallet on local storage saves an encrypted copy of its transaction history to the BSV backup service (`https://backup.bsvblockchain.tech`, `DEFAULT_BACKUP_URL`). This is the same service and the same log format that BSV Wallet and the BSV Wallet app use. A phone that imports the desktop recovery phrase finds each profile's history there, and the desktop does the same for the phone. The code is in `src/lib/services/backupCache/`. Most files are ports of the phone's `core/backup/` files in `bsv-wallet` (`packages/expo-wallet-toolbox`) and keep their file names and export names.

**Frozen values.** These must stay equal to the phone's, byte for byte. A change cuts off every backup that exists, and the phone and the desktop stop reading each other:
- protocol `[2, 'wallet backup log']`, keyID `` `1 ${chain}` ``, counterparty `'self'` (`constants.ts`, `derive.ts`);
- the key is derived from each profile's primary key `m/0'/n'`, so each profile and each network has its own account (pseudonym) on the service;
- the encrypted envelope and the chunk format (`codec.ts`). `test/backupCacheDerive.test.ts` holds the phone's three derivation vectors. `test/backupCacheCodec.test.ts` reads blobs that the phone's own codec wrote (`test/fixtures/backupCachePhone.json`).
- chain names are the phone's: desktop `ttn` is `teratest` in the log (`toBackupChain`). `tstn` has no backup.

**Push** (`push.ts`, `pushScheduler.ts`, `walletBackup.ts`). `WalletService._buildWallet` starts a `WalletBackup` for the open profile. The primary key stays inside it. The scheduler pushes at most one chunk per call, with a pause between chunks. A pass starts after a quiet period (`noteChanged`), after the monitor worker's `tx-status-changed` event, and on a five-minute timer. `StorageElectronIPC` signals every successful write (`changeSignal.ts`). A chunk is read with `getSyncChunk` straight through `window.electronAPI.storage.callMethod` (`storageAdapter.ts`), with no storage-manager lock. The cursor (`cursor.ts`) is kept in `localStorage` and holds the identity of the database file it describes (`storageIdentityKey`). If that file changes, the push starts a new generation. The desktop writes no `appData`: the phone's pending-payment queues and contacts have no desktop tables. The desktop reads `appData` from a phone blob and drops it.

**Restore** (`firstOpen.ts`, `restoreOnImport.ts`, `restore.ts`, `RemoteSyncReader.ts`). `WalletService._buildWallet` calls `restoreOnFirstOpen` before the storage services (and so the monitor worker) start. A profile is looked at until it is settled (`backupRestoreChecked-<network>-<identityKey>`). With no marker, it restores only when the local database holds no transaction and the service lists a log for the profile. A new phrase made in Greeter is marked settled at once. An unreachable service (8 second limit) leaves the profile pending (`backupRestorePending-…`) and the wallet opens; the next open looks again, even if a payment arrived. A restore that began and failed stops the wallet from opening, as on the phone, and the next open replays the log again. After three failures in a row the wallet opens without its history, so a bad log never locks a wallet out of its coins. Profile discovery can call `markRestoreChecked` for a profile it restored itself. Logout and wallet removal keep every backup key (`BACKUP_LOCAL_KEY_PREFIXES`): the database files stay on disk, so the cursor and restore state stay true for them.

**Setting.** On by default, per profile (key `backupPushEnabled-<identityKey>`). The switch, the status line, "Back up now" and "Delete the backup" are on Wallet settings, Back up your wallet (`pages/Dashboard/Security/HistoryBackup.tsx`). Turning it off stops pushes only. Restore never reads it.

**Network.** The service answers CORS with `*`, so the renderer calls it with `fetch`. `client.ts` limits each request to 30 seconds and a response to 64 MiB.

## Important Implementation Patterns

### Preventing Duplicate Wallet Managers

**Problem**: Config restoration during snapshot load triggers re-renders → duplicate wallet managers

**Solution**:
1. Early useEffect restores config **before** wallet manager creation useEffect
2. Only depends on `loadEnhancedSnapshot`, runs once on mount
3. Sets `configStatus: 'configured'` to prevent second useEffect from re-running
4. Wallet manager useEffect checks `configStatus !== 'editing'`

### Ensuring useRemoteStorage is Saved

**Problem**: `useRemoteStorage` wasn't being saved to snapshots or set during config finalization

**Solution**:
1. `finalizeConfig()` calls `setUseRemoteStorage()` and `setUseMessageBox()`
2. `saveEnhancedSnapshot()` includes these flags in config JSON
3. `loadEnhancedSnapshot()` infers `useRemoteStorage` from `storageUrl` if not explicitly set (backward compatibility)

### SQLite Concurrent Access

**Problem**: Renderer and Monitor both accessing database caused locks

**Solution**:
1. Enable SQLite WAL (Write-Ahead Logging) mode
2. Monitor runs in separate process with own connection
3. Both can read/write without blocking

### Focus Management

- Permission requests call `onFocusRequested()` to bring app to foreground
- `onFocusRelinquished()` called when queues empty
- Platform-specific implementations in `electron/main.ts`

### Recent Apps Tracking

- `RequestInterceptorWallet` wraps wallet interface
- Intercepts method calls to record originator domain
- `updateRecentApp()` fetches favicon/manifest
- Debounced (5s) to prevent duplicate tracking
- Stored in localStorage as `brc100_recent_apps_{profileId}`

## Component Structure

**Permission Handlers** (in `src/lib/components/`):
- `BasketAccessHandler`, `CertificateAccessHandler`, `ProtocolPermissionHandler`
- `GroupPermissionHandler`, `SpendingAuthorizationHandler`
- Modal-based UI with approve/deny actions

**Dashboard Pages** (in `src/lib/pages/Dashboard/`):
- `/dashboard` - Apps, recent actions, balance
- `/dashboard/apps` - App catalog
- `/dashboard/my-identity` - Identity certificates
- `/dashboard/trust` - Trusted entities
- `/dashboard/settings` - Password, recovery key

**UI Components**:
- `UserInterface` - Main router with permission handlers
- `WalletConfig` - WAB/storage/network configuration
- `AmountDisplay` - Currency display with exchange rates
- Chips: `AppChip`, `BasketChip`, `CertificateChip`, etc.

## Working with Code

### Adding New Permission Types

1. Add queue state to `WalletContext`: `const [newRequests, setNewRequests] = useState<NewRequest[]>([])`
2. Create callback: `const newCallback = useCallback((request) => { setNewRequests(q => [...q, request]) }, [])`
3. Bind in `buildWallet()`: `permissionsManager.bindCallback('newPermission', newCallback)`
4. Create advance function: `const advanceNewQueue = () => { setNewRequests(q => q.slice(1)) }`
5. Create handler component: `NewPermissionHandler.tsx`
6. Add to `UserInterface.tsx` with modal visibility state

### Storage Backend Changes

**Local (Electron)**:
- Modify `electron/storage.ts` for IPC handlers
- Update `src/StorageElectronIPC.ts` for proxy methods
- Database files at `~/.bsv-desktop/wallet-<identityKeyHex>-main.db` (mainnet) or `…-test.db` (testnet). One file per identity key (each wallet profile is its own identity key, so its own file); the bare `wallet.db` is legacy and empty on new installs.

**Remote (WAB)**:
- Uses `StorageClient` from `@bsv/wallet-toolbox`
- Configure via `WalletConfig` component

### Configuration Changes

- Defaults in `src/lib/config.ts`
- User config via `WalletConfig` component
- Finalized by `finalizeConfig()` in WalletContext
- Stored in snapshot (Version 3)

### TypeScript

- `strict: false` - existing code not fully type-safe
- Renderer: `tsconfig.json` → `dist/` + `dist/types/`
- Electron: `tsconfig.electron.json` → `dist-electron/`
- Shared types in `src/global.d.ts`

## Key Dependencies

- `@bsv/wallet-toolbox` - Wallet managers, storage, permissions, Monitor
- `@bsv/sdk` - Transactions, keys, signing
- `electron` - Desktop framework
- `express` - HTTP server (port 3321)
- `better-sqlite3` + `knex` - Local SQLite storage
- `react` + `react-router-dom` v5 - UI framework
- `@mui/material` - Material-UI components

## Development Notes

### File Locations

- **React UI library**: `src/lib/` (reusable components, contexts, pages)
- **Electron app entry**: `src/` (main.tsx, onWalletReady.ts, electronFunctions.ts)
- **Electron backend**: `electron/` (main.ts, httpServer.ts, storage.ts, monitor-worker.ts)
- **Build output**: `dist/` (renderer), `dist-electron/` (main), `release/` (packaged apps)

### Testing HTTP Server

```bash
# Check if authenticated
curl http://127.0.0.1:3321/isAuthenticated

# Test wallet method
curl -X POST http://127.0.0.1:3321/listOutputs \
  -H "Content-Type: application/json" \
  -d '{"args": [{"basket": "default"}]}'
```

### Try-out wallets

"Try out BSV Browser first" opens a new wallet without the backup step and marks it (`services/walletCheck/tryOutMarker.ts`, per profile). Until it's backed up, the announcement bar says so and offers "Make this my wallet" (→ Settings → Backup); once it holds money that reminder goes to the top (`homeAttention({ tryOut, hasFunds })`).

### App name

People see **BSV Browser** (`build.productName`: the `.app`, Dock, Start menu, installers; release files are `BSV-Browser-…`). Internally `app.name` stays `bsv-desktop-electron` (package.json `name`, pinned by `electron/appIdentity.ts`): it decides the data folder and the `bsv-desktop-electron Safe Storage` keychain entry, so changing it would orphan existing wallets. Dev runs get the display name from `scripts/brand-dev-electron.mjs`. The rename ships as 4.0.0, and the Homebrew cask picks the new file names from that version.

**Old copies (macOS)**: an auto-update keeps the installed `BSV-Desktop.app` where it is. A person who also installs the new disk image has two copies that open one wallet folder. Once the wallet has opened in the new copy, `electron/oldAppCopy.ts` offers one time to move an older `BSV-Desktop.app` (same bundle ID, lower version, in `/Applications` or `~/Applications`) to the Trash. It skips dev runs, Homebrew installs and a copy the person chose to keep (`old-app-copy.json` in userData).

**Install screens**: the macOS disk image opens on a desk scene (`build/dmg-background.png` + `@2x`, 360×540 pt; `build.dmg` in package.json). Finder draws the app icon on the drawn sticker and the Applications folder on the badge, and writes their names on the grey tape and the white name field: a name's text sits 67 pt below its icon's centre, so moving an icon in `build.dmg.contents` means redrawing the background. Finder writes the names in black over this light picture, also in dark mode. Windows' installer shows the same badge on its finish and uninstall pages (`build/installerSidebar.bmp`, `uninstallerSidebar.bmp`, 164×314) and in its page header (`installerHeader.bmp`, 150×57). Linux packages have no install screen.

### Debugging

- **Main process**: Logs in terminal where `npm run dev` runs
- **Renderer**: DevTools auto-open in dev mode (Cmd+Opt+I / Ctrl+Shift+I)
- **Monitor worker**: stdout/stderr piped to main process console

### Database

- Per-identity files: `~/.bsv-desktop/wallet-<identityKeyHex>-main.db` (mainnet) or `…-test.db` (testnet). To find your active DB, grep the wallet log for `identityKey: …`, then match the hex prefix.
- After a wallet data file is activated as the main device copy (Settings → Wallet data files), that identity/network opens `~/.bsv-desktop/wallet-portability-v1/<archiveId>.db` instead; the mapping is in `wallet-portability-v1/bindings.json` (see `docs/wallet-data-files.md`).
- Settings and notes (address contacts, payment notes, pinned/blocked apps, approval choices, display settings) live in localStorage; `src/lib/services/localData/` lists what's portable. Settings → Backup saves them to a file encrypted with the wallet's own key (`[2,'bsv browser settings']`), and saving a wallet data file can write a matching `<name>.bsvsettings` beside it (`electron/wallet-portability/settingsSidecar.ts`). Import merges, never wipes.
- WAL mode files: `<wallet-file>-wal`, `<wallet-file>-shm`
- Arcade SSE resume cursors: `~/.bsv-desktop/arcade-sse/<identityKeyHex>-<chain>.json` (safe to delete; the monitor replays the stream)
- Delete database: `rm -rf ~/.bsv-desktop/` (forces re-initialization)

## Common Patterns

### useEffect Dependencies in WalletContext

- Config restoration: Only `loadEnhancedSnapshot`
- Wallet manager creation: All config state + `passwordRetriever` + `recoveryKeySaver`
- Snapshot loading: Happens inside wallet manager creation (async/await)

### IPC Communication

**Renderer → Main**:
```typescript
const result = await window.electron.storage.callMethod(identityKey, chain, 'listOutputs', [args])
```

**Main → Renderer** (HTTP requests):
```typescript
mainWindow.webContents.send('http-request', { id, method, args })
ipcMain.once(`http-response-${id}`, (event, response) => { /* ... */ })
```

### Error Handling

- Toast errors via `sonner` (`src/lib/utils/toast.tsx`)
- Console errors for debugging
- Try/catch in async wallet operations
- Permission callbacks should not throw (breaks wallet flow)
