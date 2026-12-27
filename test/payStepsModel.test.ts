/**
 * Pay as steps: which step a link lands on, which step can be shown, where Back goes, the quick
 * amounts and step 1's lists. The page's wiring of these is checked in source at the end.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { afterChoosing, clampStep, landingFromParams, parsePayStep, paymentsSearch, previousStep, quickAmounts, relativeTime, stepNumber, whoLists } from '../src/lib/pages/Dashboard/Payments/payStepsModel'
import { addressOutcome, completed, outcomeCopy, paymentState, splitShare, suggestion } from '../src/lib/components/outcome/outcomePolicy'
import type { Contact } from '../src/lib/pages/Dashboard/Contacts/contactsModel'
import type { RecentRecipient } from '../src/lib/pages/Dashboard/Payments/recentRecipients'

const KEY_A = '02' + 'a'.repeat(64)
const KEY_B = '03' + 'b'.repeat(64)
const KEY_C = '02' + 'c'.repeat(64)
const ADDRESS = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT'
const params = (search: string) => new URLSearchParams(search)
const contact = (recipient: string, name: string, favourite = false): Contact => ({ kind: recipient.startsWith('1') ? 'address' : 'identity', recipient, name, favourite, source: 'manual', addedAt: 1 })
const recent = (recipient: string, name: string, lastAmount: number, lastPaidAt: number): RecentRecipient => ({ recipient, kind: recipient.startsWith('1') ? 'address' : 'identity', name, lastAmount, lastPaidAt })

describe('steps', () => {
  it('reads a step from the URL, and nothing else', () => {
    expect(parsePayStep('who')).toBe('who')
    expect(parsePayStep('sent')).toBe('sent')
    expect(parsePayStep('pay')).toBeNull()
    expect(parsePayStep(null)).toBeNull()
    expect(PAY_ORDER.map(stepNumber)).toEqual([1, 2, 3, 4])
  })

  it('writes the tab and step into the query', () => {
    expect(paymentsSearch('send', 'amount')).toBe('?tab=send&step=amount')
    expect(paymentsSearch('send')).toBe('?tab=send&step=who')
    expect(paymentsSearch('receive', 'review')).toBe('?tab=receive')
  })
})
const PAY_ORDER = ['who', 'amount', 'review', 'sent'] as const

describe('where a link lands', () => {
  it('?to= goes to the amount, ?to=&amount= to the review', () => {
    expect(landingFromParams(params(`to=${KEY_A}`))).toMatchObject({ tab: 'send', step: 'amount', to: KEY_A, max: false })
    expect(landingFromParams(params(`to=${KEY_A}&amount=1500`))).toMatchObject({ tab: 'send', step: 'review', to: KEY_A, amount: 1500 })
  })

  it('a broken amount is dropped (the amount step asks for one)', () => {
    for (const amount of ['0', '-5', '1.5', 'abc', '', '99999999999999999999']) {
      const landing = landingFromParams(params(`to=${ADDRESS}&amount=${amount}`))
      expect(landing, amount).toMatchObject({ step: 'amount' })
      expect(landing?.amount, amount).toBeUndefined()
    }
  })

  it('amount=max lands on the amount, where Max works it out', () => {
    expect(landingFromParams(params(`to=${ADDRESS}&amount=max`))).toMatchObject({ step: 'amount', max: true })
  })

  it('?scan=1 opens step 1 with the scanner; ?from= opens a request on Get paid', () => {
    expect(landingFromParams(params('scan=1'))).toMatchObject({ tab: 'send', step: 'who', scan: true })
    expect(landingFromParams(params(`from=${KEY_B}`))).toMatchObject({ tab: 'receive', from: KEY_B })
  })

  it('carries nothing for a plain tab or step', () => {
    expect(landingFromParams(params('tab=send&step=review'))).toBeNull()
    expect(landingFromParams(params(''))).toBeNull()
  })
})

describe('which step can be shown', () => {
  const none = { target: false, review: false, sent: false }
  it('needs a recipient for the amount, a review for the review, a payment for Sent', () => {
    expect(clampStep('who', none)).toBe('who')
    expect(clampStep('amount', none)).toBe('who')
    expect(clampStep('review', none)).toBe('who')
    expect(clampStep('review', { ...none, target: true })).toBe('amount')
    expect(clampStep('review', { ...none, review: true })).toBe('review')
    expect(clampStep('sent', { ...none, target: true })).toBe('amount')
    expect(clampStep('sent', { ...none, sent: true })).toBe('sent')
    expect(clampStep('amount', { ...none, target: true })).toBe('amount')
    expect(clampStep('who', { target: true, review: true, sent: true })).toBe('who')
  })
})

describe('Back and Escape', () => {
  it('step back one step, and from a request\'s review to the start', () => {
    expect(previousStep('who')).toBeNull()
    expect(previousStep('amount')).toBe('who')
    expect(previousStep('review')).toBe('amount')
    expect(previousStep('review', { fromRequest: true })).toBe('who')
    expect(previousStep('sent')).toBeNull()
  })
})

describe('after choosing someone', () => {
  it('goes on to the amount, to the review when the link has an amount, and stays to show a warning', () => {
    expect(afterChoosing({ hasAmount: false, warn: false })).toBe('amount')
    expect(afterChoosing({ hasAmount: true, warn: false })).toBe('review')
    expect(afterChoosing({ hasAmount: true, warn: true })).toBe('who')
    expect(afterChoosing({ hasAmount: false, warn: true })).toBe('who')
  })
})

describe('quick amounts', () => {
  it('this person\'s last amount first, then 1,000 / 10,000 / 100,000 sats', () => {
    expect(quickAmounts(2500)).toEqual([{ sats: 2500, last: true }, { sats: 1000, last: false }, { sats: 10000, last: false }, { sats: 100000, last: false }])
    expect(quickAmounts(null).map(row => row.sats)).toEqual([1000, 10000, 100000])
  })

  it('does not repeat a preset that was the last amount, and ignores a broken one', () => {
    expect(quickAmounts(10000)).toEqual([{ sats: 10000, last: true }, { sats: 1000, last: false }, { sats: 100000, last: false }])
    expect(quickAmounts(0).map(row => row.last)).toEqual([false, false, false])
    expect(quickAmounts(1.5).length).toBe(3)
  })
})

describe('relative time', () => {
  const now = Date.UTC(2026, 5, 15, 12)
  it('says how long ago, in words', () => {
    expect(relativeTime(now - 10_000, now, 'en')).toBe('now')
    expect(relativeTime(now - 5 * 60_000, now, 'en')).toBe('5 minutes ago')
    expect(relativeTime(now - 3 * 3600_000, now, 'en')).toBe('3 hours ago')
    expect(relativeTime(now - 86_400_000, now, 'en')).toBe('yesterday')
    expect(relativeTime(now - 14 * 86_400_000, now, 'en')).toBe('2 weeks ago')
    expect(relativeTime(now - 400 * 86_400_000, now, 'en')).toBe('last year')
  })

  it('falls back to English for a language it does not know', () => {
    expect(relativeTime(now - 5 * 60_000, now, 'not a locale!!')).toBe('5 minutes ago')
  })
})

describe('step 1\'s lists', () => {
  const contacts = [contact(KEY_A, 'Alice', true), contact(KEY_B, 'Bob'), contact(ADDRESS, 'Shop till'), contact(KEY_C, 'Carol')]
  const recents = [recent(KEY_B, '', 700, 300), recent(KEY_A, 'Alice', 50, 200), recent('02' + 'd'.repeat(64), 'Dan', 9, 100)]

  it('favourites as faces, recent people with their last amount, then the other contacts, nobody twice', () => {
    const lists = whoLists(contacts, recents)
    expect(lists.favourites.map(row => row.name)).toEqual(['Alice'])
    expect(lists.recents.map(row => [row.name, row.lastAmount])).toEqual([['Bob', 700], ['Dan', 9]])
    expect(lists.contacts.map(row => row.name)).toEqual(['Carol', 'Shop till'])
    expect(lists.contacts.find(row => row.recipient === ADDRESS)?.kind).toBe('address')
  })

  it('filters every list by what is typed', () => {
    const lists = whoLists(contacts, recents, 'da')
    expect(lists.favourites).toEqual([])
    expect(lists.recents.map(row => row.name)).toEqual(['Dan'])
    expect(lists.contacts).toEqual([])
    expect(whoLists(contacts, recents, 'shop').contacts.map(row => row.name)).toEqual(['Shop till'])
  })
})

describe('the Pay panel wiring', () => {
  const dir = path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments')
  const page = fs.readFileSync(path.join(dir, 'index.tsx'), 'utf8')
  const step = (name: string) => fs.readFileSync(path.join(dir, 'steps', name), 'utf8')

  it('has a component per step, a heading for each, and Back on every step after the first', () => {
    for (const name of ['PayWho.tsx', 'PayAmount.tsx', 'PayReview.tsx', 'PaySent.tsx', 'StepHeader.tsx', 'GetPaidAmount.tsx']) expect(fs.existsSync(path.join(dir, 'steps', name)), name).toBe(true)
    expect(step('StepHeader.tsx')).toMatch(/tabIndex=\{-1\}/)
    expect(step('PayWho.tsx')).not.toMatch(/onBack=/)
    for (const name of ['PayAmount.tsx', 'PayReview.tsx']) expect(step(name), name).toMatch(/onBack=\{(busy \? undefined : )?onBack\}/)
  })

  it('keeps the step in the URL with history.replace, lands links on the right step, and announces each step', () => {
    expect(page).toMatch(/landingFromParams\(params\)/)
    expect(page).toMatch(/history\.replace\(\{ pathname: location\.pathname, search: paymentsSearch\(/)
    expect(page).not.toMatch(/history\.push\(\{ pathname: location\.pathname, search: paymentsSearch/)
    expect(page).toMatch(/aria-live="polite"[^\n]*stepNews/)
  })

  it('Escape steps back, but not while paying, scanning, or when another control took the key', () => {
    expect(page).toMatch(/if \(event\.key !== 'Escape' \|\| event\.defaultPrevented \|\| busy \|\| scan\) return/)
  })

  it('the sent check holds still under reduced motion', () => {
    expect(fs.readFileSync(path.resolve(dir, '../../../components/outcome/PaymentOutcome.tsx'), 'utf8')).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
  })
})

describe('payment outcomes', () => {
  it('reserves Paid for a merchant acknowledgement after delivery', () => {
    expect(paymentState({ direction: 'sent' })).toBe('sent')
    expect(paymentState({ direction: 'sent', merchantAccepted: true })).toBe('paid')
    expect(paymentState({ direction: 'sent', merchantAccepted: true, broadcast: false })).toBe('offline')
    expect(paymentState({ direction: 'sent', merchantAccepted: true, verification: 'pending' })).toBe('confirming')
    expect(paymentState({ direction: 'received', verification: 'not-credited' })).toBe('uncertain')
  })

  it('checks the broadcast result for the correct address transaction', () => {
    const state = (txid?: string, results?: { txid: string; status: string }[]) =>
      paymentState({ direction: 'sent', ...addressOutcome(txid, results) })
    expect(state()).toBe('uncertain')
    expect(state('ab')).toBe('sent')
    expect(state('ab', [{ txid: 'AB', status: 'unproven' }])).toBe('sent')
    expect(state('ab', [{ txid: 'ab', status: 'failed' }])).toBe('offline')
    expect(state('ab', [{ txid: 'ff', status: 'sending' }])).toBe('uncertain')
    expect(state('ab', [{ txid: 'ab', status: 'unknown' }])).toBe('uncertain')
  })

  it('only offers relevant actions on a completed payment', () => {
    const options = { backup: true, save: true, invite: true, split: true }
    for (const state of ['uncertain', 'confirming', 'offline', 'failed'] as const) {
      expect(completed(state)).toBe(false)
      expect(suggestion(state, options)).toBeNull()
    }
    expect(suggestion('received', options)).toBe('backup')
    expect(suggestion('sent', options)).toBe('save')
    expect(suggestion('paid', { ...options, merchant: true })).toBe('receipt')
    expect(suggestion('sent', { favourite: true, message: true })).toBe('favourite')
    expect(suggestion('sent', { invite: true, split: true })).toBe('invite')
  })

  it('leaves rounding with the payer and never requests a fractional or zero share', () => {
    expect(splitShare(101, 3)).toBe(33)
    expect(splitShare(2, 3)).toBeNull()
    expect(splitShare(100, 1)).toBeNull()
    expect(splitShare(1.5, 2)).toBeNull()
    expect(splitShare(100, 2.5)).toBeNull()
  })

  it('provides complete localized copy and handles language tags', () => {
    for (const language of ['en','es','de','fr','is','pt','zh','ja','hi','bn','ar','ru','id','pl']) {
      expect(Object.values(outcomeCopy(language)).every(Boolean)).toBe(true)
    }
    expect(outcomeCopy('pt-BR').sent).toBe('Enviado')
    expect(outcomeCopy('unknown')).toEqual(outcomeCopy('en'))
  })
})
