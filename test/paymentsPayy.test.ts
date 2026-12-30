/**
 * Payments: look-alike addresses, request expiry, notes on payment links, and typing amounts in
 * money or sats. Pure pieces are tested directly; the page wiring is checked in source.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { addressesFromLabels, findLookAlike, knownAddresses, splitDifference } from '../src/lib/pages/Dashboard/Payments/lookAlike'
import { expiryParts, requestExpiry } from '../src/lib/pages/Dashboard/Payments/requestExpiry'
import { cleanNote, NOTE_MAX, parsePaymentTarget, peerPayLink } from '../src/lib/pages/Dashboard/Payments/paymentProtocol'
import { fromAddressLabel, toAddressLabel } from '../src/lib/components/sigil/sigilModel'
import { amountPaste, counterpartUnit, parseAmountSats, unitForCurrency } from '../src/lib/components/AmountInput'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')
const address = (n: number) => new PrivateKey(n).toPublicKey().toAddress()

describe('look-alike addresses', () => {
  // Same first 4 and last 4 characters, different middle (base58 shapes; checksums don't matter here).
  const real = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
  const fake = '1A1zQ9xY3mNkpR8sTuVwXyZaBcDe7DivfNa'

  it('warns when an unknown address shares the first and last 4 characters with a known one', () => {
    expect(findLookAlike(fake, [real])).toBe(real)
  })

  it('stays quiet for a known address, or one that only shares one end', () => {
    expect(findLookAlike(real, [real])).toBeNull()
    expect(findLookAlike('1A1zQ9xY3mNkpR8sTuVwXyZaBcDe7DivfNb', [real])).toBeNull()
    expect(findLookAlike('1B1zQ9xY3mNkpR8sTuVwXyZaBcDe7DivfNa', [real])).toBeNull()
    expect(findLookAlike(fake, [])).toBeNull()
  })

  it('compares case-sensitively, as base58 is', () => {
    const lowerEnd = '1A1zQ9xY3mNkpR8sTuVwXyZaBcDe7Divfna'
    expect(findLookAlike(lowerEnd, [real])).toBeNull()
    // The same address in other case is a different address: still a look-alike check, not "known".
    expect(findLookAlike(real.replace('P1eP', 'p1ep'), [real])).toBe(real)
  })

  it('never trusts an address that only paid this wallet (a poisoner\'s dust payment)', () => {
    // fake is "seen" (it paid us) but not trusted: paying it still warns.
    expect(findLookAlike(fake, [real, fake], [real])).toBe(real)
    // Paying the trusted one is fine even with the look-alike around.
    expect(findLookAlike(real, [real, fake], [real])).toBeNull()
  })

  it('reads addresses back from hex to-address / from-address labels, and skips lower-cased legacy ones', () => {
    const a = address(7), b = address(11)
    const actions = [{ labels: ['outbound', toAddressLabel(a)] }, { labels: [fromAddressLabel(b), `to-address:${a.toLowerCase()}`] }, { labels: undefined }]
    expect(addressesFromLabels(actions)).toEqual([a, b])
    expect(knownAddresses([a, null, 'nope'], [a, b])).toEqual([a, b])
  })

  it('splits both addresses into the shared start, the differing middle, and the shared end', () => {
    const [x, y] = splitDifference(fake, real)
    expect(x.start + x.middle + x.end).toBe(fake)
    expect(y.start + y.middle + y.end).toBe(real)
    expect(x.start).toBe('1A1z')
    expect(x.end).toBe('7DivfNa')
    expect(y.middle).toBe('P1eP5QGefi2DMPTfTL5SLmv')
    const [same] = splitDifference(real, real)
    expect(same).toEqual({ start: real, middle: '', end: '' })
  })

  it('is shown on the form and in the review, from recents, address contacts and labels', () => {
    const page = read('pages/Dashboard/Payments/index.tsx')
    expect(page).toMatch(/\{lookAlike && target && <LookAlikeAlert address=\{target\.recipient\} known=\{lookAlike\} \/>\}/)
    expect(page).toMatch(/reviewLookAlike=\{reviewLookAlike\}/)
    expect(read('pages/Dashboard/Payments/steps/PayReview.tsx')).toMatch(/\{review && reviewLookAlike && <LookAlikeAlert address=\{review\.target\.recipient\} known=\{reviewLookAlike\} \/>\}/)
    // One rule for keys, addresses and names (recipientCheck.ts), fed by contacts, recents and activity labels.
    expect(page).toMatch(/knownRecipients\(\{ contacts, recents, actions: overview\.actions \}\)/)
    expect(page).toMatch(/checkRecipient\(recipientRefs\(target, recipientLabel\), knownPayees\)/)
    const alert = read('pages/Dashboard/Payments/LookAlikeAlert.tsx')
    expect(alert).toMatch(/t\('pay_recipient_lookalike_title'\)/)
    expect(alert).toMatch(/component="mark"/)
  })
})

describe('payment request expiry', () => {
  const now = 1_700_000_000_000
  it('rounds to minutes, hours, then days, and never says "in 0"', () => {
    expect(expiryParts(now + 1_000, now)).toEqual({ expired: false, value: 1, unit: 'minute' })
    expect(expiryParts(now + 45 * 60_000, now)).toEqual({ expired: false, value: 45, unit: 'minute' })
    expect(expiryParts(now + 3 * 3_600_000, now)).toEqual({ expired: false, value: 3, unit: 'hour' })
    expect(expiryParts(now + 30 * 3_600_000, now)).toEqual({ expired: false, value: 30, unit: 'hour' })
    expect(expiryParts(now + 3 * 86_400_000, now)).toEqual({ expired: false, value: 3, unit: 'day' })
    expect(expiryParts(now, now).expired).toBe(true)
    expect(expiryParts(now - 1, now).expired).toBe(true)
  })

  it('says it in the app language, and flags under an hour as soon', () => {
    expect(requestExpiry(now + 3 * 3_600_000, now, 'en')).toEqual({ expired: false, soon: false, when: 'in 3 hours' })
    expect(requestExpiry(now + 5 * 60_000, now, 'en').soon).toBe(true)
    expect(requestExpiry(now + 3 * 3_600_000, now, 'fr').when).toBe('dans 3 heures')
    expect(requestExpiry(now - 1, now, 'en')).toEqual({ expired: true, soon: false, when: '' })
    expect(requestExpiry(now + 60_000, now, 'not a locale!!').when).toMatch(/1/)
  })

  it('is shown on each request, and Decline takes an optional note passed to the client', () => {
    const page = read('pages/Dashboard/Payments/index.tsx')
    expect(page).toMatch(/requestExpiry\(request\.expiresAt, now, i18n\.language\)/)
    expect(page).toMatch(/expiry\.expired \? t\('payy_expired'\) : t\('payy_expires', \{ when: expiry\.when \}\)/)
    expect(page).toMatch(/declinePaymentRequest\(\{ request, \.\.\.\(note \? \{ note \} : \{\}\) \}\)/)
  })
})

describe('a note on payment links', () => {
  const key = new PrivateKey(5).toPublicKey().toString()

  it('adds the note last, and leaves links without one exactly as before', () => {
    expect(peerPayLink(key, undefined, 500)).toBe(`peerpay:${key}?sats=500`)
    expect(peerPayLink(key, undefined, 500, '  ')).toBe(`peerpay:${key}?sats=500`)
    expect(peerPayLink(key, undefined, 500, 'Lunch')).toBe(`peerpay:${key}?sats=500&note=Lunch`)
  })

  it('reads it back for the payer, and old links still parse without one', () => {
    expect(parsePaymentTarget(peerPayLink(key, undefined, 500, 'Lunch & coffee'), 'main')).toEqual({ kind: 'identity', recipient: key, amount: 500, note: 'Lunch & coffee' })
    expect(parsePaymentTarget(`peerpay:${key}?sats=500`, 'main')).toEqual({ kind: 'identity', recipient: key, amount: 500 })
  })

  it('reads a bitcoin: link\'s BIP21 message as its note', () => {
    const addr = new PrivateKey(9).toPublicKey().toAddress()
    expect(parsePaymentTarget(`bitcoin:${addr}?amount=0.0001&message=Rent%20May`, 'main')).toEqual({ kind: 'address', recipient: addr, amount: 10_000, note: 'Rent May' })
  })

  it('keeps a note to one plain line, without control or direction-override characters, capped', () => {
    expect(cleanNote('a\nb‮c\u0007 ')).toBe('a b c')
    expect(cleanNote('x'.repeat(500))).toHaveLength(NOTE_MAX)
    expect(cleanNote(null)).toBe('')
  })

  it('is set on Get paid and shown to the payer on the form and in the review', () => {
    const page = read('pages/Dashboard/Payments/index.tsx')
    expect(page).toMatch(/requestAmount \?\? undefined, linkNote, chain\)/)
    expect(page).toMatch(/\{target\?\.note && <Typography[^\n]*t\('payy_for', \{ note: target\.note \}\)/)
    // ...and on How much (linkNote) and in the review, Pay's steps 2 and 3.
    expect(read('pages/Dashboard/Payments/steps/PayAmount.tsx')).toMatch(/\{linkNote && <Typography[^\n]*t\('payy_for', \{ note: linkNote \}\)/)
    expect(read('pages/Dashboard/Payments/steps/PayReview.tsx')).toMatch(/\{review\.target\.note && <Typography[^\n]*t\('payy_for', \{ note: review\.target\.note \}\)/)
  })
})

describe('typing an amount in money or sats', () => {
  it('does not remove separators or truncate invalid edits into another payment', () => {
    for (const unit of ['SATS', 'BSV', 'USD', 'EUR', 'GBP']) {
      for (const raw of ['1,25', '1,000', '0,001', '1 000', '1_000', '1e3', '+25', '-1.25', '−5', '1.2.3', '1.', '100oops', '', '0']) {
        expect(parseAmountSats(raw, unitForCurrency(unit), 400000)).toBeNull()
      }
    }
    expect(parseAmountSats('1.5', unitForCurrency('SATS'), 1)).toBeNull()
    expect(parseAmountSats('250', unitForCurrency('SATS'), 1)).toBe(250)
    expect(parseAmountSats('0.000000015', unitForCurrency('BSV'), 1e8)).toBeNull()
    expect(parseAmountSats('0.00000001', unitForCurrency('BSV'), 1e8)).toBe(1)
    expect(parseAmountSats('0.001', unitForCurrency('BSV'), 1e8)).toBe(100000)
    expect(parseAmountSats('21000000.00000001', unitForCurrency('BSV'), 1e8)).toBeNull()
    expect(parseAmountSats('20999999.99999999', unitForCurrency('BSV'), 1e8)).toBe(2099999999999999)
    expect(parseAmountSats('1.25', unitForCurrency('USD'), 400000)).toBe(500000)
    for (const rate of [0, NaN, Infinity, -4]) expect(parseAmountSats('1.25', unitForCurrency('USD'), rate)).toBeNull()
    expect(parseAmountSats('1.255', unitForCurrency('EUR'), 400000)).toBeNull()
  })

  it('floors fractional monthly limits without dropping exact sats', () => {
    for (const currency of ['USD', 'GBP', 'EUR']) {
      const unit = unitForCurrency(currency)
      expect(parseAmountSats('0.01', unit, 199, 'limit')).toBe(1)
      expect(parseAmountSats('0.01', unit, 99, 'limit')).toBeNull()
      expect(parseAmountSats('0.29', unit, 100, 'limit')).toBe(29)
      expect(parseAmountSats('2.50', unit, 11.6, 'limit')).toBe(29)
      expect(parseAmountSats('1.25', unit, 400000, 'limit')).toBe(500000)
      expect(parseAmountSats('0.01', unit, 199)).toBe(2)
    }
  })

  it.each(['1\n25', '1\r25', '1\r\n25'])('never joins multiple pasted lines into an amount', raw => {
    let value = '50'
    let prevented = false
    amountPaste(next => { value = next })({
      currentTarget: { value, selectionStart: 0, selectionEnd: 1 },
      clipboardData: { getData: () => raw },
      preventDefault: () => { prevented = true }
    } as unknown as React.ClipboardEvent<HTMLInputElement>)
    expect(prevented).toBe(true)
    expect(value).toBe('1 250')
    expect(parseAmountSats(value, unitForCurrency('SATS'), 1)).toBeNull()
  })

  it('keeps payment, permission and fee entry as raw text until validation', () => {
    const field = read('components/AmountInput/index.tsx')
    const payments = read('pages/Dashboard/Payments/index.tsx')
    const limits = read('components/SpendingAuthorizationList.tsx')
    const auto = read('components/autoPay/AutoPaySiteControl.tsx')
    const fees = read('pages/Dashboard/Settings/FeeSettings.tsx')
    for (const entry of [field, limits, auto, fees]) expect(entry).not.toContain('type="number"')
    expect(field).toContain('editing.quote !== quote')
    expect(field).toContain('onChangeSats(null, true)')
    expect(field).toContain('exact(nextUnit)')
    expect(payments).toContain('amountEdit.current !== edit')
    expect(payments).toContain('swapState={sendUnit}')
    expect(read('pages/Dashboard/Payments/steps/GetPaidAmount.tsx')).toContain('const ready = !invalid')
    expect(limits).toContain("limitSats = parse(text, 'limit')")
    expect(limits).toContain('if (sats < authorizedAmount)')
    expect(auto).toContain('setCustom(event.target.value)')
    expect(auto).toContain(String.raw`/^\d+$/.test(custom)`)
    expect(fees).toContain(String.raw`/^\d+$/.test(rate)`)
  })

  it('swaps money for sats, and sats or BSV for money', () => {
    expect(unitForCurrency('EUR')).toEqual({ kind: 'fiat', code: 'EUR' })
    expect(unitForCurrency('SATS')).toEqual({ kind: 'sats' })
    expect(unitForCurrency('BSV')).toEqual({ kind: 'bsv' })
    expect(unitForCurrency('')).toEqual({ kind: 'sats' })
    expect(counterpartUnit({ kind: 'fiat', code: 'GBP' })).toEqual({ kind: 'sats' })
    expect(counterpartUnit({ kind: 'sats' })).toEqual({ kind: 'fiat', code: 'USD' })
    expect(counterpartUnit({ kind: 'bsv' })).toEqual({ kind: 'fiat', code: 'USD' })
  })

  it('has a labelled swap that announces the unit, shows the other value politely, and still reports sats', () => {
    const input = read('components/AmountInput/index.tsx')
    // Named by its visible unit (WCAG 2.5.3); what it does is its description.
    expect(input).toMatch(/aria-describedby=\{swapHintId\}/)
    expect(input).toMatch(/id=\{swapHintId\} sx=\{visuallyHidden\}>\{t\('payy_amount_swap'/)
    expect(input).toMatch(/setUnitNews\(t\('payy_amount_now_in'/)
    expect(input).toMatch(/<Box component="span" role="status" sx=\{visuallyHidden\}>\{unitNews\}<\/Box>/)
    expect(input).toMatch(/aria-live="polite"[^\n]*t\('payy_amount_about'/)
    // Swapping to money needs a rate; the value handed back is always sats.
    expect(input).toMatch(/const canSwap = swappable && showAdornment && nextUnit\.ratesReady/)
    expect(input).toMatch(/onChangeSats\(next, raw !== '' && next === null\)/)
  })
})
