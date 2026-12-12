/**
 * Constants for the encrypted wallet backup log.
 *
 * A port of BSV Wallet's `core/backup/constants.ts` (bsv-wallet, packages/expo-wallet-toolbox).
 * The desktop writes and reads the SAME remote log as the phone apps, so every FROZEN value
 * below must stay byte for byte equal to the phone's. Names and signatures match the phone
 * files on purpose, so a change there is easy to carry over.
 */
import type { WalletProtocol } from '@bsv/sdk'
import type { WalletNetwork } from '../../networkConfig'

/**
 * The networks the backup log knows, by the phone apps' own names. The phone app calls
 * the teratest network `teratest` where the wallet toolbox (and this app) say `ttn`.
 * The log, the key derivation and the envelope label all use the phone's name.
 */
export const BACKUP_CHAINS = ['main', 'test', 'teratest', 'scaletest'] as const
export type BackupChain = (typeof BACKUP_CHAINS)[number]

/**
 * The backup chain of one of this app's networks, or undefined when the network has no backup.
 *
 * `tstn` (scaling teratestnet) has none: the phone's `scaletest` is the toolbox's `regtest`,
 * which is not `tstn`, so mapping them would mix two different networks in one log.
 */
export function toBackupChain(network: WalletNetwork): BackupChain | undefined {
  switch (network) {
    case 'main': return 'main'
    case 'test': return 'test'
    case 'ttn': return 'teratest'
    default: return undefined
  }
}

/** The phone's name for one of this app's networks (same function as `toBackupChain`). */
export const toPhoneChain = toBackupChain

/**
 * This app's network for a backup chain, or undefined when the app has none for it.
 * `scaletest` is the toolbox's `regtest`, which this app does not run.
 */
export function fromPhoneChain(chain: BackupChain): WalletNetwork | undefined {
  switch (chain) {
    case 'main': return 'main'
    case 'test': return 'test'
    case 'teratest': return 'ttn'
    default: return undefined
  }
}

/** The backup service, as BSV Wallet and the BSV Wallet app use it (`EXPO_PUBLIC_BACKUP_URL`). */
export const DEFAULT_BACKUP_URL = 'https://backup.bsvblockchain.tech'

/**
 * FROZEN. Do not change the protocol tuple or the keyID scheme, ever.
 *
 * Restore has nothing but the user's seed to work from, so these must not vary by install,
 * device, build, or randomness. Changing them orphans every backup ever written, with no
 * error surfaced to anyone — the pseudonym simply becomes a different account holding no
 * data. The phone apps use the same values: a change here also cuts desktop and phone off
 * from each other.
 *
 * NOTE: in TypeScript `WalletProtocol` is a TUPLE `[SecurityLevel, string]`.
 */
export const BACKUP_PROTOCOL: WalletProtocol = [2, 'wallet backup log']

/**
 * Per-network keyID (FROZEN).
 *
 * Folding the chain into the derivation gives one seed three unrelated pseudonyms (three
 * server accounts) and three unrelated encryption keys.
 */
export function backupKeyId(chain: BackupChain): string {
  return `1 ${chain}`
}

/** Delta chunk sizing: 512 KB of JSON comfortably encrypts to under the server's cap. */
export const MAX_ROUGH_SIZE = 512_000
export const MAX_ITEMS = 200

/** Start a fresh full snapshot once a generation exceeds this many chunks. */
export const GENERATION_CHUNK_THRESHOLD = 200

/** Floor between push passes. */
export const MIN_PUSH_INTERVAL_MS = 60_000

/** Historic server blob cap (1 MiB). The live cap comes from `GET /v1/limits`. */
export const MAX_BLOB_BYTES = 1 << 20

/**
 * Hard ceiling on decoded bytes in any backup HTTP response. Content-Length is checked
 * before the body is read; the server's advertised blob cap does not override this bound.
 */
export const MAX_RESTORE_RESPONSE_BYTES = 64 * 1024 * 1024

/** Hard ceiling on how many entries one generation's index may accumulate across pages. */
export const MAX_INDEX_ENTRIES = 50_000

/** Local keys. */
export const DEVICE_ID_KEY = 'backupDeviceId'
/**
 * Every local key the backup keeps, by prefix. Logout and wallet removal keep all of them
 * (`WalletService`): the wallet's database files stay on disk, so the cursor, the restore
 * state and the person's opt-out stay true for them. Wiping the device id would add a new
 * log for every login, wiping a cursor would upload the whole history again, and wiping the
 * opt-out would turn a backup back on that the person turned off or erased.
 */
export const BACKUP_LOCAL_KEY_PREFIXES: readonly string[] = [
  DEVICE_ID_KEY,
  'backupPushEnabled-',
  'backupCursor-',
  'backupRestoreChecked-',
  'backupRestorePending-'
]
// The chain is redundant with the pseudonym (which already differs per chain) but explicit:
// a cursor must never be consulted for the wrong network's database.
export const cursorKeyPrefix = (chain: BackupChain, pseudonym: string): string => `backupCursor-${chain}-${pseudonym}-`
export const cursorKey = (chain: BackupChain, pseudonym: string, deviceId: string): string =>
  `${cursorKeyPrefix(chain, pseudonym)}${deviceId}`
