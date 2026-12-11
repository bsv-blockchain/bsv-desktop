import { describe, it, expect } from 'vitest'
import { checkShares, requestedCheck } from '../src/lib/pages/Dashboard/Security/backupCheckModel'
import { generateEntropyShares, generateRecoveryPhrase } from '../src/lib/utils/mnemonicRecovery'

describe('check your backup', () => {
  it('opens the check a link asks for', () => {
    expect(requestedCheck('?check=phrase')).toBe('phrase')
    expect(requestedCheck('?tab=x&check=shares')).toBe('shares')
    expect(requestedCheck('?check=nope')).toBeNull()
    expect(requestedCheck('')).toBeNull()
  })

  it('passes two shares of this wallet, in any order', () => {
    const phrase = generateRecoveryPhrase()
    const [a, b, c] = generateEntropyShares(phrase)
    expect(checkShares([a, c], phrase)).toEqual({ tone: 'ok' })
    expect(checkShares([` ${c} `, b], phrase.toUpperCase())).toEqual({ tone: 'ok' })
  })

  it('waits for two shares', () => {
    const phrase = generateRecoveryPhrase()
    const [a] = generateEntropyShares(phrase)
    expect(checkShares(['', ''], phrase)).toEqual({ tone: 'hint' })
    expect(checkShares([a, '  '], phrase)).toEqual({ tone: 'hint' })
  })

  it('says when the shares are another backup, or not shares at all', () => {
    const phrase = generateRecoveryPhrase()
    const [a, b] = generateEntropyShares(generateRecoveryPhrase())
    expect(checkShares([a, b], phrase)).toEqual({ tone: 'other' })
    expect(checkShares([a, a], phrase)).toMatchObject({ tone: 'error' })
    expect(checkShares(['hello', 'world'], phrase)).toMatchObject({ tone: 'error' })
    const [mine] = generateEntropyShares(phrase)
    expect(checkShares([mine, b], phrase)).toMatchObject({ tone: 'error' })
  })
})
