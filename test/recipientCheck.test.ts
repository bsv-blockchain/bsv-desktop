/**
 * Pay's first-time and look-alike recipient checks (recipientCheck.ts, after BSV Browser's
 * core/services/recipientCheck.ts): keys, addresses and the name a person was picked by.
 * Pure pieces are tested directly; the page wiring is checked in source.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { addressesFromLabels, checkRecipient, knownRecipients, normalizeName, recipientRefs, shortRecipient, type KnownRecipient } from '../src/lib/pages/Dashboard/Payments/recipientCheck'
import { findLookAlike } from '../src/lib/pages/Dashboard/Payments/lookAlike'
import { fromAddressLabel, toAddressLabel } from '../src/lib/components/sigil/sigilModel'
import { damerauLevenshtein, skeleton } from '../src/lib/utils/lookalikeText'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')
const address = (n: number) => new PrivateKey(n).toPublicKey().toAddress()

const KEY = '02' + 'ab12' + 'c'.repeat(52) + '9f9f' + '1234'.slice(0, 4)
// Same first 4 and last 4 characters after the 02/03 byte, different middle.
const LOOKALIKE_KEY = '03' + 'ab12' + 'd'.repeat(52) + '9f9f' + '1234'.slice(0, 4)
const OTHER_KEY = '02' + 'ffff' + 'e'.repeat(56)
const REAL_ADDR = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
const FAKE_ADDR = '1A1zQ9xY3mNkpR8sTuVwXyZaBcDe7DivfNa'

describe('first time', () => {
  it('is false for a contact, a past payee and a recent, by key or address', () => {
    const known: KnownRecipient[] = [{ kind: 'identity', value: KEY, label: 'Alice' }, { kind: 'address', value: REAL_ADDR }]
    expect(checkRecipient({ kind: 'identity', value: KEY.toUpperCase().replace(/^0/, '0') }, known)).toEqual({ firstTime: false })
    expect(checkRecipient({ kind: 'address', value: REAL_ADDR }, known)).toEqual({ firstTime: false })
  })

  it('is true for someone nobody knows, with no warning', () => {
    expect(checkRecipient({ kind: 'identity', value: OTHER_KEY }, [{ kind: 'identity', value: KEY }])).toEqual({ firstTime: true })
    expect(checkRecipient({ kind: 'identity', value: OTHER_KEY }, [])).toEqual({ firstTime: true })
  })

  it('an address that only ever paid this wallet is still first time (seen, not trusted)', () => {
    expect(checkRecipient({ kind: 'address', value: REAL_ADDR }, [{ kind: 'address', value: REAL_ADDR, trusted: false }])).toEqual({ firstTime: true })
  })

  it('says nothing for an empty recipient or a name alone', () => {
    expect(checkRecipient([], [])).toEqual({ firstTime: false })
    expect(checkRecipient({ kind: 'name', value: 'Alice' }, [])).toEqual({ firstTime: false })
  })
})

describe('look-alike keys and addresses', () => {
  it('flags a key sharing the first and last 4 characters (after the 02/03 byte) with a known one', () => {
    const check = checkRecipient({ kind: 'identity', value: LOOKALIKE_KEY }, [{ kind: 'identity', value: KEY, label: 'Alice' }])
    expect(check.firstTime).toBe(true)
    expect(check.lookalikeOf).toEqual({ kind: 'identity', value: KEY, label: 'Alice', byName: false })
  })

  it('names an unlabelled one by its short form', () => {
    expect(checkRecipient({ kind: 'identity', value: LOOKALIKE_KEY }, [{ kind: 'identity', value: KEY }]).lookalikeOf?.label).toBe(shortRecipient(KEY))
  })

  it('does not flag a key that only shares the parity byte or one end', () => {
    const oneEnd = '02' + 'ab12' + 'd'.repeat(56)
    expect(checkRecipient({ kind: 'identity', value: oneEnd }, [{ kind: 'identity', value: KEY }]).lookalikeOf).toBeUndefined()
    expect(checkRecipient({ kind: 'identity', value: OTHER_KEY }, [{ kind: 'identity', value: KEY }]).lookalikeOf).toBeUndefined()
  })

  it('compares addresses case-sensitively and never across kinds', () => {
    expect(checkRecipient({ kind: 'address', value: FAKE_ADDR }, [{ kind: 'address', value: REAL_ADDR }]).lookalikeOf?.value).toBe(REAL_ADDR)
    expect(checkRecipient({ kind: 'address', value: '1A1zQ9xY3mNkpR8sTuVwXyZaBcDe7Divfna' }, [{ kind: 'address', value: REAL_ADDR }]).lookalikeOf).toBeUndefined()
    expect(checkRecipient({ kind: 'address', value: FAKE_ADDR }, [{ kind: 'identity', value: KEY }]).lookalikeOf).toBeUndefined()
  })

  it('compares with addresses only seen, and a contact wins over a bare payee', () => {
    expect(checkRecipient({ kind: 'address', value: FAKE_ADDR }, [{ kind: 'address', value: REAL_ADDR, trusted: false }]).lookalikeOf?.value).toBe(REAL_ADDR)
    const twin = '1A1zZZZZZZZZZZZZZZZZZZZZZZZZZ7DivfNa'
    const check = checkRecipient({ kind: 'address', value: FAKE_ADDR }, [{ kind: 'address', value: twin }, { kind: 'address', value: REAL_ADDR, label: 'Shop' }])
    expect(check.lookalikeOf?.value).toBe(REAL_ADDR)
    expect(check.lookalikeOf?.label).toBe('Shop')
  })

  it('an exact trusted hit decides it, whatever else it resembles', () => {
    expect(checkRecipient({ kind: 'address', value: FAKE_ADDR }, [{ kind: 'address', value: REAL_ADDR }, { kind: 'address', value: FAKE_ADDR }])).toEqual({ firstTime: false })
  })

  it('keeps findLookAlike (addresses) on the same rule', () => {
    expect(findLookAlike(FAKE_ADDR, [REAL_ADDR])).toBe(REAL_ADDR)
    expect(findLookAlike(FAKE_ADDR, [REAL_ADDR, FAKE_ADDR], [REAL_ADDR])).toBe(REAL_ADDR)
    expect(findLookAlike(REAL_ADDR, [REAL_ADDR, FAKE_ADDR], [REAL_ADDR])).toBeNull()
  })
})

describe('look-alike names', () => {
  const contacts: KnownRecipient[] = [
    { kind: 'identity', value: KEY, label: 'Alice Smith' },
    { kind: 'name', value: 'Alice Smith', of: KEY, label: 'Alice Smith' },
    { kind: 'name', value: 'Bob', of: OTHER_KEY, label: 'Bob' },
  ]
  const stranger = '02' + '77'.repeat(32)

  it("flags a contact's exact name on a key that isn't theirs", () => {
    const check = checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'alice  SMITH'), contacts)
    expect(check.lookalikeOf).toEqual({ kind: 'identity', value: KEY, label: 'Alice Smith', byName: true })
  })

  it('flags a near-miss spelling, and Cyrillic letters standing in for Latin', () => {
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'Alice Smiht'), contacts).lookalikeOf?.value).toBe(KEY)
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'Аlice Smith'), contacts).lookalikeOf?.value).toBe(KEY)
  })

  it('needs short names to match exactly', () => {
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'Rob'), contacts).lookalikeOf).toBeUndefined()
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'bob'), contacts).lookalikeOf?.value).toBe(OTHER_KEY)
  })

  it('stays quiet for the contact themselves, and for an unrelated name', () => {
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: KEY }, 'Alice Smith'), contacts)).toEqual({ firstTime: false })
    expect(checkRecipient(recipientRefs({ kind: 'identity', recipient: stranger }, 'Carol Jones'), contacts)).toEqual({ firstTime: true })
  })

  it('ignores a "name" that is only the short key, and never adds names for addresses', () => {
    expect(recipientRefs({ kind: 'identity', recipient: stranger }, shortRecipient(stranger))).toEqual([{ kind: 'identity', value: stranger }])
    expect(recipientRefs({ kind: 'address', recipient: REAL_ADDR }, 'Alice')).toEqual([{ kind: 'address', value: REAL_ADDR }])
    expect(recipientRefs(null)).toEqual([])
  })

  it('normalizes names for comparison', () => {
    expect(normalizeName('  @Ålice   Smith ')).toBe('alice smith')
  })
})

describe('the known list', () => {
  it('takes contacts (and their names), recents, and keys and addresses from activity', () => {
    const paid = address(1), poisoner = address(2), paidUs = address(3)
    const known = knownRecipients({
      contacts: [{ kind: 'identity', recipient: KEY, name: 'Alice', certifiedName: 'Alice Smith' }, { kind: 'address', recipient: REAL_ADDR, name: '' }],
      recents: [{ kind: 'identity', recipient: OTHER_KEY }],
      actions: [
        { satoshis: -500, labels: ['peerpay', 'outbound', LOOKALIKE_KEY] },
        { satoshis: -500, labels: ['legacy', 'outbound', toAddressLabel(paid)] },
        { satoshis: 1, labels: [fromAddressLabel(poisoner)] },
        { satoshis: 5000, labels: [fromAddressLabel(paidUs), '02' + '11'.repeat(32)] },
      ],
    })
    expect(known).toContainEqual({ kind: 'identity', value: KEY, label: 'Alice' })
    expect(known).toContainEqual({ kind: 'name', value: 'Alice', of: KEY, label: 'Alice' })
    expect(known).toContainEqual({ kind: 'name', value: 'Alice Smith', of: KEY, label: 'Alice' })
    expect(known).toContainEqual({ kind: 'address', value: REAL_ADDR, label: undefined })
    expect(known).toContainEqual({ kind: 'identity', value: OTHER_KEY })
    expect(known).toContainEqual({ kind: 'identity', value: LOOKALIKE_KEY })
    expect(known).toContainEqual({ kind: 'address', value: paid })
    expect(known).toContainEqual({ kind: 'address', value: poisoner, trusted: false })
    expect(known).toContainEqual({ kind: 'address', value: paidUs, trusted: false })
    // An incoming payment's key is not a payee.
    expect(known.some(k => k.value === '02' + '11'.repeat(32))).toBe(false)
  })

  it('reads addresses back from hex labels only', () => {
    const a = address(4)
    expect(addressesFromLabels([{ labels: [toAddressLabel(a), 'to-address:' + a.toLowerCase(), 'other'] }])).toEqual([a])
  })
})

describe('shared text checks', () => {
  it('measures edit distance with swaps, and stops early past max', () => {
    expect(damerauLevenshtein('paypal', 'paypal')).toBe(0)
    expect(damerauLevenshtein('paypal', 'papyal')).toBe(1)
    expect(damerauLevenshtein('kitten', 'sitting')).toBe(3)
    expect(damerauLevenshtein('abcdef', 'uvwxyz', 1)).toBe(2)
  })

  it('reads confusable letters as Latin', () => {
    expect(skeleton('рауpаl')).toBe('paypal')
  })
})

describe('Pay wiring', () => {
  const page = read('pages/Dashboard/Payments/index.tsx')
  const review = read('pages/Dashboard/Payments/steps/PayReview.tsx')
  const alert = read('pages/Dashboard/Payments/LookAlikeAlert.tsx')

  it('checks every recipient kind, with the name it was picked by, against contacts, recents and activity', () => {
    expect(page).toMatch(/knownRecipients\(\{ contacts, recents, actions: overview\.actions \}\)/)
    expect(page).toMatch(/checkRecipient\(recipientRefs\(target, recipientLabel\), knownPayees\)/)
    expect(page).toMatch(/checkRecipient\(recipientRefs\(review\.target, review\.name\), knownPayees\)/)
  })

  it('says first time quietly, and a look-alike keeps a pasted or scanned recipient on step 1', () => {
    expect(page).toMatch(/t\(target\.kind === 'address' \? 'paystep_new_address' : 'pay_recipient_first_time'\)/)
    expect(page).toMatch(/return !!check\.lookalikeOf \|\| \(parsed\.kind === 'address' && check\.firstTime\)/)
    expect(review).toMatch(/reviewFirstTime && <Typography[^>]*role="status">\{t\('pay_recipient_first_time'\)\}/)
  })

  it('makes the review\'s Pay "Pay anyway" while the red warning shows', () => {
    expect(review).toMatch(/const payLabel = reviewLookAlike \? t\('pay_anyway'\) : plainPayLabel/)
    expect(review).toMatch(/color=\{reviewLookAlike \? 'error' : 'primary'\}/)
    expect(alert).toMatch(/role="alert"/)
    expect(alert).toMatch(/t\('pay_recipient_lookalike_title'\)/)
    expect(alert).toMatch(/'pay_recipient_lookalike_body'/)
  })
})
