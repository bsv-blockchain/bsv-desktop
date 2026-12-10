/**
 * Keys of wallets first opened with a private key, kept so the recovery phrase alone brings them
 * back ("Add a recovery phrase", MnemonicProfileWalletManager's imported profiles).
 *
 * The keys are sealed with the phrase's profile 0 (its own key, protocol "bsv browser key backup")
 * and left as a message to itself in that profile's message box, never acknowledged. Restoring the
 * phrase on another device opens the box with the same profile and reads them back. Only the
 * phrase can open them; the message box server sees a sealed message from a key to itself.
 *
 * Offline copies go in the emergency kit and the settings backup (secret material there is the
 * person's own, as the phrase is).
 */
import { PrivateKey, ProtoWallet, Utils } from '@bsv/sdk'
import { MessageBoxClient } from '@bsv/message-box-client'
import { deriveMnemonicWallet } from '../utils/mnemonicRecovery'

export const KEY_BACKUP_INBOX = 'bsv_browser_key_backup'
const PROTOCOL: [2, string] = [2, 'bsv browser key backup']
const KEY_ID = '1'

export type BackedUpKey = { identityKey: string; keyHex: string; name: string }

/** What the backup needs from a message box (MessageBoxClient; a stand-in in tests). */
export interface KeyBackupInbox {
  sendMessage: (message: { recipient: string; messageBox: string; body: string; skipEncryption?: boolean }) => Promise<unknown>
  listMessages: (args: { messageBox: string }) => Promise<Array<{ messageId: string; sender: string; body: unknown }>>
}

/** The phrase's profile 0, which seals and opens the backup. */
export function phraseAnchorWallet(mnemonic: string): { wallet: ProtoWallet; identityKey: string } {
  const { keyHex } = deriveMnemonicWallet(mnemonic, 0)
  const key = new PrivateKey(Utils.toArray(keyHex, 'hex'))
  return { wallet: new ProtoWallet(key), identityKey: key.toPublicKey().toString() }
}

/** Only keys whose public key is the identity they claim. */
export function validKeys(keys: unknown): BackedUpKey[] {
  if (!Array.isArray(keys)) return []
  const out: BackedUpKey[] = []
  for (const entry of keys) {
    const k = entry as Partial<BackedUpKey> | null
    if (!k || typeof k.keyHex !== 'string' || !/^[0-9a-f]{64}$/.test(k.keyHex) || typeof k.identityKey !== 'string') continue
    try {
      if (new PrivateKey(Utils.toArray(k.keyHex, 'hex')).toPublicKey().toString() !== k.identityKey) continue
    } catch { continue }
    if (out.some(o => o.identityKey === k.identityKey)) continue
    out.push({ identityKey: k.identityKey, keyHex: k.keyHex, name: typeof k.name === 'string' ? k.name.slice(0, 60) : '' })
  }
  return out
}

export async function sealKeys(wallet: ProtoWallet, keys: BackedUpKey[]): Promise<string> {
  const plaintext = Utils.toArray(JSON.stringify({ v: 1, keys }), 'utf8')
  const { ciphertext } = await wallet.encrypt({ protocolID: PROTOCOL, keyID: KEY_ID, counterparty: 'self', plaintext })
  return JSON.stringify({ v: 1, sealed: Utils.toBase64(ciphertext) })
}

export async function openKeys(wallet: ProtoWallet, body: unknown): Promise<BackedUpKey[]> {
  try {
    const outer = typeof body === 'string' ? JSON.parse(body) : body
    if (!outer || typeof (outer as any).sealed !== 'string') return []
    const { plaintext } = await wallet.decrypt({ protocolID: PROTOCOL, keyID: KEY_ID, counterparty: 'self', ciphertext: Utils.toArray((outer as any).sealed, 'base64') })
    return validKeys(JSON.parse(Utils.toUTF8(plaintext))?.keys)
  } catch { return [] }
}

export type InboxOptions = { host: string; network: string; inbox?: KeyBackupInbox }

function inboxFor(wallet: ProtoWallet, { host, network, inbox }: InboxOptions): KeyBackupInbox {
  if (inbox) return inbox
  const networkPreset = network === 'main' ? 'mainnet' : network === 'ttn' ? 'teratestnet' : 'testnet'
  return new MessageBoxClient({ walletClient: wallet as any, host, networkPreset: networkPreset as any }) as unknown as KeyBackupInbox
}

/** Leaves the sealed keys in the phrase's own message box. Throws when the box can't be reached. */
export async function backupKeysToInbox(mnemonic: string, keys: BackedUpKey[], options: InboxOptions): Promise<void> {
  const valid = validKeys(keys)
  if (!valid.length) return
  const { wallet, identityKey } = phraseAnchorWallet(mnemonic)
  const body = await sealKeys(wallet, valid)
  await inboxFor(wallet, options).sendMessage({ recipient: identityKey, messageBox: KEY_BACKUP_INBOX, body, skipEncryption: true })
}

/** Every key the phrase's message box holds (several backups merge). Never acknowledges them. */
export async function restoreKeysFromInbox(mnemonic: string, options: InboxOptions): Promise<BackedUpKey[]> {
  const { wallet, identityKey } = phraseAnchorWallet(mnemonic)
  const messages = await inboxFor(wallet, options).listMessages({ messageBox: KEY_BACKUP_INBOX })
  const found: BackedUpKey[] = []
  for (const message of messages ?? []) {
    if (message?.sender !== identityKey) continue
    for (const key of await openKeys(wallet, message.body)) if (!found.some(k => k.identityKey === key.identityKey)) found.push(key)
  }
  return found
}
