/**
 * What the user is told about a received direct payment: whether it is in the wallet or only
 * received and kept until the wallet can add it (final review D6), the payer's side of that,
 * a kept payment's line in the Payments page's list, the recovery details that can add it by
 * hand, and the note in the remove-wallet dialog (D1, D4; Ruling 36).
 */
import { describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Utils } from '@bsv/sdk'
import { MemoryRouter } from 'react-router-dom'
import { canDismissKept, dismissConfirmText, KEPT_UNREADABLE, keptPaymentsRemovalNote, keptStatusText, keptUnknownText, pendingReceipt, receivedNotice, recoveryDetails } from '../src/lib/pages/Dashboard/Payments/directReceipts'
import type { KeptDirectPaymentInfo } from '../src/lib/pages/Dashboard/Payments/directPayments'

// AmountDisplay reads the wallet's settings and exchange rates; the amount is what matters here.
vi.mock('../src/lib/components/AmountDisplay', () => ({ default: ({ children }: { children: number }) => createElement('span', null, `${children} sats`) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../src/lib/sounds/playPaymentSound', () => ({ playPaymentSound: vi.fn() }))
const { default: PaySent } = await import('../src/lib/pages/Dashboard/Payments/steps/PaySent')
const { default: KeptDirectPayments } = await import('../src/lib/pages/Dashboard/Payments/KeptDirectPayments')

const SENDER = `03${'34'.repeat(32)}`
const ME = `02${'12'.repeat(32)}`
const beef = [1, 1, 1, 1, 0xab, 0xcd]
const kept = (change: Partial<KeptDirectPaymentInfo> = {}): KeptDirectPaymentInfo => ({
  key: `${'ab'.repeat(32)}:1:cHJl:c3Vm`,
  txid: 'ab'.repeat(32),
  sender: SENDER,
  amount: 1500,
  receivedAt: Date.UTC(2026, 9, 17, 12, 0, 0),
  attempts: 5,
  error: 'ChainTracks request failed with HTTP 503.',
  payment: { messageId: 'm1', sender: SENDER, token: { customInstructions: { derivationPrefix: 'cHJl', derivationSuffix: 'c3Vm' }, transaction: Utils.toBase64(beef), amount: 1500, outputIndex: 1 } },
  ...change
})

describe('the Payments page notice for a direct payment that arrived', () => {
  it('says it was added to the wallet only when the wallet took it', () => {
    expect(receivedNotice({ amount: 1500, status: 'accepted' })).toEqual({ severity: 'success', text: 'Added 1,500 sats to your wallet' })
  })

  it('says a payment the wallet only kept was received, not added, and is not in the balance yet; never a plain success', () => {
    const notice = receivedNotice({ amount: 1500, status: 'received' })
    expect(notice).toEqual({ severity: 'warning', text: 'Pending: 1,500 sats' })
    expect(notice.text).not.toMatch(/added to your wallet/)
    // An event that does not say the wallet took it is not announced as added either.
    expect(receivedNotice({ amount: 1500 }).severity).toBe('warning')
  })

  it('always gives the amount it has, and the requested amount when the payment differs from it (Ruling 29)', () => {
    expect(receivedNotice({ amount: 500, requested: 1200, status: 'accepted' }).text).toBe('Added 500 of 1,200 sats')
    expect(receivedNotice({ amount: 500, requested: 1200, status: 'received' }).text).toBe('Pending: 500 of 1,200 sats')
    expect(receivedNotice({ amount: 500, requested: 500, status: 'accepted' }).text).toBe('Added 500 sats to your wallet')
    expect(receivedNotice({ amount: 'x', status: 'accepted' }).text).toBe('Payment added to your wallet')
  })
})

describe('the sender’s receipt', () => {
  it('distinguishes inbox delivery, pending credit and acceptance', () => {
    expect(pendingReceipt({ kind: 'paid_messagebox' })).toBe('pay_inbox_pending')
    expect(pendingReceipt({ kind: 'paid_live', ackStatus: 'received' })).toBe('pay_credit_pending')
    expect(pendingReceipt({ kind: 'paid_live', ackStatus: 'accepted' })).toBeUndefined()
    expect(pendingReceipt({ kind: 'paid_live', ackStatus: '' })).toBe('pay_credit_pending')
  })
})

describe('the sender’s receipt actions', () => {
  for (const pendingTitle of ['pay_credit_pending', 'pay_inbox_pending', undefined] as const) {
    it('shows Pay again only after acceptance (' + (pendingTitle ?? 'accepted') + ')', () => {
      const receipt = createElement(PaySent, {
        headingRef: null, first: true, onDone: vi.fn(), onPayAgain: vi.fn(), onSave: vi.fn(),
        sent: { recipient: SENDER, kind: 'identity', name: 'Avery', amount: 1000, message: 'Delivery status', pendingTitle }
      })
      const text = renderToStaticMarkup(createElement(MemoryRouter, null, receipt))
      expect(text).toContain(pendingTitle ?? 'pay_first_sent_title')
      expect(text).toContain('paystep_done')
      expect(text).toContain('paystep_view_activity')
      expect(text.includes('payments_v2_recent_title')).toBe(!pendingTitle)
      expect(text.includes('pay_first_sent_title')).toBe(!pendingTitle)
      expect(text).toContain('aria-describedby="paystep-sent-message"')
    })
  }
})

describe('a kept payment in the Payments page list', () => {
  it('says it was received but not added, and that the wallet keeps trying', () => {
    expect(keptStatusText(kept())).toBe('Received, not yet added. Your wallet is retrying automatically and adds it once it can verify it.')
  })

  it('says when it needs attention, that it stays on this device, and what the recovery details are for', () => {
    for (const reason of ['refused', 'unverifiable'] as const) {
      const text = keptStatusText(kept({ needsAttention: { since: 1, reason } }))
      expect(text).toMatch(/^Needs attention: your wallet could not add it/)
      expect(text).toMatch(/stays on this device/)
      expect(text).toMatch(/Copy the recovery details/)
    }
    expect(keptStatusText(kept({ needsAttention: { since: 1, reason: 'refused' } }))).toMatch(/refused it/)
    expect(keptStatusText(kept({ needsAttention: { since: 1, reason: 'unverifiable' } }))).toMatch(/could not verify it after repeated tries/)
  })
})

describe('the Payments page list of kept payments, as first shown', () => {
  const listKey = `direct-pay-retry-v1:${ME}:main`
  /** Renders the list over `stored` as this device's storage. */
  function render(stored: Record<string, string>): string {
    vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null })
    try {
      return renderToStaticMarkup(createElement(KeptDirectPayments, { identity: ME, chain: 'main' }))
    } finally {
      vi.unstubAllGlobals()
    }
  }
  const entry = (change: Partial<KeptDirectPaymentInfo> = {}) => {
    const { txid: _, sender: __, amount: ___, ...stored } = kept(change)
    return stored
  }

  it('shows nothing when nothing is kept', () => {
    expect(render({})).toBe('')
  })

  it('shows each kept payment with its state', () => {
    const html = render({ [listKey]: JSON.stringify([entry()]) })
    expect(html).toContain('Received, not yet in your wallet')
    expect(html).toContain('1500 sats')
    expect(html).toContain('retrying automatically')
    expect(html).not.toContain('Copy recovery details')
  })

  // Final review follow-up (C12): an unreadable list is left as it is, so it must be said, not shown as empty.
  it('says when the kept list cannot be read, also with nothing else to show', () => {
    const html = render({ [listKey]: '{not json' })
    expect(html).toContain('Received, not yet in your wallet')
    expect(html).toContain(KEPT_UNREADABLE.replace(/'/g, '&#x27;')) // React escapes the apostrophe in HTML
  })

  it('says how many kept entries this version cannot read, beside the payments it can', () => {
    const html = render({ [listKey]: JSON.stringify([{ key: 'future' }, entry(), 7]) })
    expect(html).toContain(keptUnknownText(2))
    expect(html).toContain('1500 sats')
  })

  it('offers a payment that needs attention its recovery details, and no Dismiss before they were copied', () => {
    const html = render({ [listKey]: JSON.stringify([entry({ needsAttention: { since: 1, reason: 'unverifiable' } })]) })
    expect(html).toContain('Copy recovery details')
    expect(html).not.toContain('Dismiss')
  })

  it('words the unreadable states plainly', () => {
    expect(KEPT_UNREADABLE).toMatch(/^Couldn't read the direct payments kept on this device for this wallet\. They have not been changed\./)
    expect(KEPT_UNREADABLE).toMatch(/refused, and its sender keeps it/)
    expect(keptUnknownText(1)).toBe('This version of BSV Browser could not read one entry in the direct payments kept on this device. It has not been changed.')
    expect(keptUnknownText(3)).toBe('This version of BSV Browser could not read 3 entries in the direct payments kept on this device. They have not been changed.')
  })
})

// Final review follow-up (C12): a payment that will never verify can be removed, but only by the
// user, only once it needs attention, and only after its recovery details were copied.
describe('dismissing a kept payment', () => {
  const flagged = kept({ needsAttention: { since: 1, reason: 'refused' } })

  it('is offered only for a payment that needs attention, once its recovery details were copied', () => {
    expect(canDismissKept(flagged, new Set())).toBe(false)
    expect(canDismissKept(flagged, new Set(['another payment']))).toBe(false)
    expect(canDismissKept(flagged, new Set([flagged.key]))).toBe(true)
    expect(canDismissKept(kept(), new Set([kept().key]))).toBe(false) // still being retried
  })

  it('asks first, naming the payment and that only the copied details can add it afterwards', () => {
    expect(dismissConfirmText(flagged)).toBe(`Dismiss the payment of 1,500 sats from ${SENDER.slice(0, 12)}…? It is removed from this device and your wallet stops trying to add it. After this, only the recovery details you copied can add it to your wallet, so keep them somewhere safe.`)
  })

  it('is wired in the Payments page list behind the gate and a confirmation', () => {
    const list = fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments/KeptDirectPayments.tsx'), 'utf8')
    expect(list).toMatch(/setCopiedKeys\(keys => new Set\(keys\)\.add\(p\.key\)\)/)
    expect(list).toMatch(/\{canDismissKept\(p, copiedKeys\) && <Button[^>]*onClick=\{\(\) => setConfirming\(p\)\}>Dismiss<\/Button>\}/)
    expect(list).toMatch(/dismissKeptDirectPayment\(identity, chain, confirming\.key\)/)
    expect(list).toMatch(/\{confirming && dismissConfirmText\(confirming\)\}/)
  })
})

describe('recovery details', () => {
  it('carry everything needed to add the payment by hand, as JSON', () => {
    const details = JSON.parse(recoveryDetails(kept(), { identity: ME, chain: 'main' }))

    expect(details).toEqual({
      about: expect.stringMatching(/internalizeAction/),
      network: 'main',
      recipientIdentityKey: ME,
      senderIdentityKey: SENDER,
      txid: 'ab'.repeat(32),
      outputIndex: 1,
      amount: 1500,
      derivationPrefix: 'cHJl',
      derivationSuffix: 'c3Vm',
      atomicBEEF: Utils.toHex(beef),
      receivedAt: '2026-10-17T12:00:00.000Z',
      lastError: 'ChainTracks request failed with HTTP 503.'
    })
  })
})

describe('the remove-wallet dialog', () => {
  const none = { count: 0, total: 0, unreadable: 0 }
  const note = (open: Partial<typeof none>, others: Partial<typeof none> = {}, phrase = true) => keptPaymentsRemovalNote({ open: { ...none, ...open }, others: { ...none, ...others } }, phrase)

  it('says nothing when no direct payment is waiting', () => {
    expect(note({})).toBe('')
  })

  it('names how many are waiting for this wallet and their total, and that they stay here for the same recovery phrase', () => {
    expect(note({ count: 1, total: 700 })).toBe('A direct payment you received (700 sats) is not in your wallet yet. It stays on this device and is added when you open this wallet here again with the same recovery phrase.')
    expect(note({ count: 3, total: 900 }, {}, false)).toBe('3 direct payments you received (900 sats in total) are not in your wallet yet. They stay on this device and are added when you open this wallet here again with the same recovery material.')
  })

  // Final review follow-up (C12): other wallets' kept payments are not this wallet's to bring back.
  it('mentions other wallets\' kept payments apart, as kept for them', () => {
    expect(note({ count: 1, total: 700 }, { count: 2, total: 50 })).toBe('A direct payment you received (700 sats) is not in your wallet yet. It stays on this device and is added when you open this wallet here again with the same recovery phrase. Removing this wallet does not touch the 2 direct payments kept for other wallets on this device (50 sats in total).')
    expect(note({}, { count: 1, total: 30 })).toBe('Removing this wallet does not touch the direct payment kept for another wallet on this device (30 sats).')
    expect(note({}, { unreadable: 1 })).toBe('Removing this wallet does not touch the direct payments kept for other wallets on this device.')
  })

  it('says when some of this wallet\'s kept payments could not be read, rather than counting them as none', () => {
    expect(note({ unreadable: 1 })).toBe('Couldn\'t read some direct payments kept on this device for this wallet. They stay on this device unchanged.')
    expect(note({ count: 1, total: 700, unreadable: 2 })).toMatch(/is added when you open this wallet here again with the same recovery phrase\. Couldn't read some direct payments kept on this device for this wallet\. They stay on this device unchanged\.$/)
  })
})

// The repo has no DOM test environment: one structural check per place these are shown.
describe('where kept payments are shown', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

  it('the Payments page lists the open wallet\'s kept payments, and the list follows every change', () => {
    expect(read('pages/Dashboard/Payments/index.tsx')).toMatch(/\{identity && <KeptDirectPayments identity=\{identity\} chain=\{chain\} \/>\}/)
    const list = read('pages/Dashboard/Payments/KeptDirectPayments.tsx')
    expect(list).toMatch(/const read = \(\) => setKept\(listKeptDirectPayments\(identity, chain\)\)\s+read\(\)\s+return subscribeKeptDirectPayments\(read\)/)
    // Copied through CopyTextButton (quiet feedback), which writes the value to the clipboard.
    expect(list).toMatch(/<CopyTextButton[^>]*value=\{\(\) => recoveryDetails\(p, \{ identity, chain \}\)\}[^>]*onCopied=\{\(\) => copied\(p\)\}/)
    expect(read('pages/Dashboard/CopyTextButton.tsx')).toMatch(/await navigator\.clipboard\.writeText\(text\)/)
  })

  it('the remove-wallet dialog counts them on this device each time it opens', () => {
    const dialog = read('components/RemoveWalletDialog.tsx')
    expect(dialog).toMatch(/const identity = activeProfile\?\.identityKey \|\| ''/)
    expect(dialog).toMatch(/if \(open\) \{ setTyped\(''\); setError\(''\); setKept\(keptDirectPaymentsOnDevice\(identity\)\) \}\s+\}, \[open, identity\]\)/)
    expect(dialog).toMatch(/\{keptNote && <Alert severity="info"[^>]*>\{keptNote\}<\/Alert>\}/)
  })
})
