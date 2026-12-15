/**
 * Backup shares, end to end: make a phrase and its 2-of-3 shares, write each share file the way
 * the app saves it (in two languages), read the share back out of the file text, and restore the
 * wallet from any two of them.
 */
import { describe, expect, it } from 'vitest'
import { resources } from '../src/lib/i18n/translations'
import { deriveMnemonicWallet, findSharesInText, generateEntropyShares, generateRecoveryPhrase, normalizeRecoveryPhrase, recoverSecretFromShares } from '../src/lib/utils/mnemonicRecovery'

const fileText = (lang: 'en' | 'ja', n: number, share: string, identity: string) =>
  String((resources as any)[lang].translation.greeter_share_file_contents)
    .replace(/\{\{n\}\}/g, String(n)).replace(/\{\{share\}\}/g, share).replace(/\{\{identity\}\}/g, identity)

describe('restoring from saved share files', () => {
  const phrase = generateRecoveryPhrase()
  const shares = generateEntropyShares(phrase)
  const identity = '02' + 'ab'.repeat(32)

  it('finds exactly the share in each saved file', () => {
    shares.forEach((share, index) => {
      expect(findSharesInText(fileText('en', index + 1, share, identity))).toEqual([share])
      expect(findSharesInText(fileText('ja', index + 1, share, identity))).toEqual([share])
    })
  })

  it('restores the same wallet from any two files', () => {
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
      const fromFiles = [fileText('en', a + 1, shares[a], identity), fileText('ja', b + 1, shares[b], identity)].flatMap(findSharesInText)
      const recovered = recoverSecretFromShares(fromFiles)
      expect(recovered.kind).toBe('entropy')
      if (recovered.kind !== 'entropy') return
      expect(normalizeRecoveryPhrase(recovered.mnemonic)).toBe(normalizeRecoveryPhrase(phrase))
      expect(deriveMnemonicWallet(recovered.mnemonic).keyHex).toBe(deriveMnemonicWallet(phrase).keyHex)
    }
  })

  it('ignores text that only looks a bit like a share, and duplicates', () => {
    expect(findSharesInText('version 1.2.3.4 and v3.3.1')).toEqual([])
    expect(findSharesInText(`${shares[0]}\n${shares[0]}`)).toEqual([shares[0]])
  })
})
