/**
 * "Add a recovery phrase" for a wallet opened with a private key: it stays as an imported profile
 * beside the phrase's profiles (MnemonicProfileWalletManager), its key is sealed into the phrase's
 * message box so the phrase alone brings it back (keyBackup.ts), and the emergency kit prints it.
 */
import { describe, expect, test, vi } from 'vitest'
import { PrivateKey, Utils } from '@bsv/sdk'
import { deriveMnemonicWallet } from '../src/lib/utils/mnemonicRecovery'
import { MnemonicProfileWalletManager, parseMnemonicProfiles } from '../src/lib/services/MnemonicProfileWalletManager'
import { backupKeysToInbox, openKeys, phraseAnchorWallet, restoreKeysFromInbox, sealKeys, validKeys, KEY_BACKUP_INBOX, type KeyBackupInbox } from '../src/lib/services/keyBackup'
import { emergencyKitHtml } from '../src/lib/components/EmergencyKit/emergencyKitModel'

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const OLD = new PrivateKey(42)
const OLD_HEX = OLD.toHex().padStart(64, '0')
const OLD_ID = OLD.toPublicKey().toString()

function upgraded(extra: object = {}) {
  const built: string[] = []
  const builder = vi.fn(async (primaryKey: number[]) => { built.push(new PrivateKey(primaryKey).toPublicKey().toString()); return {} as any })
  const state = parseMnemonicProfiles({
    active: 0, profiles: [{ index: 0, name: 'Default' }],
    imported: [{ identityKey: OLD_ID, name: 'Default' }], openImported: OLD_ID, firstUnused: true, ...extra,
  })
  const manager = new MnemonicProfileWalletManager('admin.test', builder, () => PHRASE, state, id => (id === OLD_ID ? OLD_HEX : null))
  return { manager, built }
}

describe('a wallet opened with a private key, after it gets a phrase', () => {
  test('keeps its state through a snapshot', () => {
    const { manager } = upgraded()
    expect(parseMnemonicProfiles(manager.profileState)).toEqual(manager.profileState)
    expect(manager.profileState.openImported).toBe(OLD_ID)
    // a bad imported entry and an open key that isn't listed are dropped
    expect(parseMnemonicProfiles({ active: 0, profiles: [{ index: 0, name: 'A' }], imported: [{ identityKey: 'nope', name: 'x' }], openImported: OLD_ID }))
      .toEqual({ active: 0, profiles: [{ index: 0, name: 'A' }] })
  })

  test('opens with its own key, and is the only profile until one is added', async () => {
    const { manager, built } = upgraded()
    await manager.unlockActiveProfile()
    expect(built).toEqual([OLD_ID])
    expect(manager.listProfiles().map(p => [p.identityKey, p.active])).toEqual([[OLD_ID, true]])
    expect(manager.activeProfileRecord).toEqual({ index: -1, name: 'Default', identityKey: OLD_ID })
  })

  test('the first profile added is the phrase\'s profile 0, then profile 1', async () => {
    const { manager } = upgraded()
    await manager.unlockActiveProfile()
    await expect(manager.addProfile('Default')).rejects.toThrow('already in use')
    const first = await manager.addProfile('Savings')
    expect(Utils.toHex(first)).toBe(deriveMnemonicWallet(PHRASE, 0).identityKey)
    const second = await manager.addProfile('Work')
    expect(Utils.toHex(second)).toBe(deriveMnemonicWallet(PHRASE, 1).identityKey)
    expect(manager.listProfiles().map(p => p.name)).toEqual(['Default', 'Savings', 'Work'])
  })

  test('switches to a phrase profile and back', async () => {
    const { manager, built } = upgraded()
    await manager.unlockActiveProfile()
    const savings = await manager.addProfile('Savings')
    await manager.switchProfile(savings)
    expect(manager.openImportedKey).toBeUndefined()
    expect(manager.listProfiles().find(p => p.active)?.name).toBe('Savings')
    await manager.switchProfile(Utils.toArray(OLD_ID, 'hex'))
    expect(manager.openImportedKey).toBe(OLD_ID)
    expect(built).toEqual([OLD_ID, deriveMnemonicWallet(PHRASE, 0).identityKey, OLD_ID])
  })

  test('refuses a key that is missing or not this wallet\'s', async () => {
    const builder = vi.fn(async () => ({}) as any)
    const state = parseMnemonicProfiles({ active: 0, profiles: [{ index: 0, name: 'D' }], imported: [{ identityKey: OLD_ID, name: 'Old' }], openImported: OLD_ID })
    const missing = new MnemonicProfileWalletManager('admin.test', builder, () => PHRASE, state, () => null)
    await expect(missing.unlockActiveProfile()).rejects.toThrow("isn't saved")
    const wrong = new MnemonicProfileWalletManager('admin.test', builder, () => PHRASE, state, () => new PrivateKey(7).toHex().padStart(64, '0'))
    await expect(wrong.unlockActiveProfile()).rejects.toThrow("doesn't match")
    expect(builder).not.toHaveBeenCalled()
  })
})

describe('the key, sealed in the phrase\'s message box', () => {
  const key = { identityKey: OLD_ID, keyHex: OLD_HEX, name: 'Default' }

  test('only the phrase opens it', async () => {
    const { wallet } = phraseAnchorWallet(PHRASE)
    const body = await sealKeys(wallet, [key])
    expect(body).not.toContain(OLD_HEX)
    expect(await openKeys(wallet, body)).toEqual([key])
    const other = phraseAnchorWallet('legal winner thank year wave sausage worth useful legal winner thank yellow').wallet
    expect(await openKeys(other, body)).toEqual([])
  })

  test('keeps only keys that match their identity', () => {
    expect(validKeys([key, { ...key, identityKey: new PrivateKey(7).toPublicKey().toString() }, { identityKey: OLD_ID, keyHex: 'zz' }, key])).toEqual([key])
  })

  test('is left as a message to itself, and the phrase alone reads it back', async () => {
    const box: Array<{ messageId: string; sender: string; recipient: string; messageBox: string; body: string }> = []
    const self = phraseAnchorWallet(PHRASE).identityKey
    const inbox: KeyBackupInbox = {
      sendMessage: async message => { box.push({ messageId: String(box.length), sender: self, recipient: message.recipient, messageBox: message.messageBox, body: message.body }) },
      listMessages: async ({ messageBox }) => box.filter(m => m.messageBox === messageBox && m.recipient === self),
    }
    await backupKeysToInbox(PHRASE, [key], { host: 'https://box.example', network: 'main', inbox })
    expect(box).toHaveLength(1)
    expect(box[0]).toMatchObject({ recipient: self, messageBox: KEY_BACKUP_INBOX })
    expect(await restoreKeysFromInbox(PHRASE, { host: 'https://box.example', network: 'main', inbox })).toEqual([key])
  })
})

test('the emergency kit prints the key under its name', () => {
  const labels = { documentTitle: 'Kit', title: 'Kit', subtitle: '', created: '', walletName: 'Wallet', identityKey: 'Identity', identityHint: '', identityQr: '', secretHeading: 'Phrase', secretHint: '', restoreHeading: 'Restore', restoreBody: '', whereHeading: 'Where', whereTips: [], storeTitle: 'Store', storeBody: '', importedHeading: 'Wallet opened with a private key', importedHint: 'Also restored' }
  const html = emergencyKitHtml({ lang: 'en', dir: 'ltr', labels, walletName: 'W', identityKey: OLD_ID, identityQrSvg: '', secret: { kind: 'phrase', phrase: PHRASE, importedKeys: [{ name: 'Old wallet', identityKey: OLD_ID, keyHex: OLD_HEX }] } } as any)
  expect(html).toContain('Wallet opened with a private key')
  expect(html).toContain(OLD_HEX)
  expect(html).toContain('Old wallet')
  const plain = emergencyKitHtml({ lang: 'en', dir: 'ltr', labels, walletName: 'W', identityKey: OLD_ID, identityQrSvg: '', secret: { kind: 'phrase', phrase: PHRASE } } as any)
  expect(plain).not.toContain('Wallet opened with a private key')
})
