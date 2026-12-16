/**
 * The backup identity must come out byte for byte as BSV Wallet derives it, or the phone and
 * the desktop cannot read each other's backups. The vectors below are copied unchanged from
 * the phone's own test (bsv-wallet, packages/expo-wallet-toolbox/__tests__/backup/derive.test.ts).
 * If one fails, do NOT change the expected value: the derivation is wrong.
 */
import { describe, expect, it } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { BACKUP_PROTOCOL, backupKeyId, toBackupChain, toPhoneChain, fromPhoneChain, cursorKey } from '../src/lib/services/backupCache/constants'
import { backupPseudonym, deriveBackupKey, deriveBackupWallet } from '../src/lib/services/backupCache/derive'
import { deriveMnemonicWallet } from '../src/lib/utils/mnemonicRecovery'

const TEST_PRIMARY = new PrivateKey(1).toArray('be', 32)

describe('backup constants (frozen)', () => {
  it('keeps the protocol tuple and the keyID scheme', () => {
    expect(BACKUP_PROTOCOL).toEqual([2, 'wallet backup log'])
    expect(backupKeyId('main')).toBe('1 main')
    expect(backupKeyId('test')).toBe('1 test')
    expect(backupKeyId('teratest')).toBe('1 teratest')
  })

  it("maps this app's networks to the phone's chain names", () => {
    expect(toBackupChain('main')).toBe('main')
    expect(toBackupChain('test')).toBe('test')
    expect(toBackupChain('ttn')).toBe('teratest')
    // the phone's scaletest is the toolbox's regtest, not tstn
    expect(toBackupChain('tstn')).toBeUndefined()
  })

  it('maps both ways with the phone names, and keeps tstn and scaletest apart', () => {
    expect(toPhoneChain('ttn')).toBe('teratest')
    expect(fromPhoneChain('teratest')).toBe('ttn')
    expect(fromPhoneChain('main')).toBe('main')
    expect(fromPhoneChain('test')).toBe('test')
    // two different networks: mapping them onto each other would mix their accounts
    expect(toPhoneChain('tstn')).toBeUndefined()
    expect(fromPhoneChain('scaletest')).toBeUndefined()
  })

  it('keys a cursor by chain, pseudonym and device', () => {
    expect(cursorKey('main', '02ab', 'dev')).toBe('backupCursor-main-02ab-dev')
  })
})

describe('backup key derivation', () => {
  it('MATCHES THE PHONE VECTORS', () => {
    expect(backupPseudonym(TEST_PRIMARY, 'main')).toBe('03078c66c5f14fdaab3ab1ec6ce0cd4efd736ad35afeed09826dff11e7ce1b1bdb')
    expect(backupPseudonym(TEST_PRIMARY, 'test')).toBe('029a0df2fabef7479dfe7086db3f750fbc526bdac1243f75b9eb8628544a1398cd')
    expect(backupPseudonym(TEST_PRIMARY, 'teratest')).toBe('0313989e4302d8b64975fbe2a2d16c344188a94934df028cd57f058f409bf97c5a')
  })

  it('is deterministic, never the identity key, and different per chain', () => {
    expect(backupPseudonym(TEST_PRIMARY, 'main')).toBe(backupPseudonym(TEST_PRIMARY, 'main'))
    expect(backupPseudonym(TEST_PRIMARY, 'main')).not.toBe(new PrivateKey(TEST_PRIMARY).toPublicKey().toString())
    const all = new Set(['main', 'test', 'teratest'].map(chain => backupPseudonym(TEST_PRIMARY, chain as any)))
    expect(all.size).toBe(3)
  })

  it('derives identically from padded and minimal key encodings', () => {
    expect(backupPseudonym(new PrivateKey(TEST_PRIMARY).toArray(), 'main')).toBe(backupPseudonym(TEST_PRIMARY, 'main'))
  })

  it('exposes the private key behind the pseudonym', () => {
    expect(deriveBackupKey(TEST_PRIMARY, 'main').toPublicKey().toString()).toBe(backupPseudonym(TEST_PRIMARY, 'main'))
  })

  it('encrypts with counterparty self, and another key or another chain cannot read it', async () => {
    const args = (chain: any) => ({ protocolID: BACKUP_PROTOCOL, keyID: backupKeyId(chain), counterparty: 'self' as const })
    const { ciphertext } = await deriveBackupWallet(TEST_PRIMARY, 'main').encrypt({ plaintext: [1, 2, 3], ...args('main') })
    const back = await deriveBackupWallet(TEST_PRIMARY, 'main').decrypt({ ciphertext, ...args('main') })
    expect(back.plaintext).toEqual([1, 2, 3])
    await expect(deriveBackupWallet(new PrivateKey(9).toArray('be', 32), 'main').decrypt({ ciphertext, ...args('main') })).rejects.toThrow()
    await expect(deriveBackupWallet(TEST_PRIMARY, 'test').decrypt({ ciphertext, ...args('test') })).rejects.toThrow()
  })
})

describe('one pseudonym per profile', () => {
  // A throwaway phrase, never funded.
  const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

  it('derives a different backup account for each profile of one phrase', () => {
    const accounts = [0, 1, 2].map(n => backupPseudonym(deriveMnemonicWallet(phrase, n).keyBytes, 'main'))
    expect(new Set(accounts).size).toBe(3)
  })

  it('uses the profile primary key (m/0\'/n\'), as the phone does', () => {
    // Profile 0 is the wallet's anchor key; the backup account follows its primary key.
    const p0 = deriveMnemonicWallet(phrase, 0)
    expect(backupPseudonym(p0.keyBytes, 'main')).toBe(deriveBackupKey(p0.keyBytes, 'main').toPublicKey().toString())
  })
})
