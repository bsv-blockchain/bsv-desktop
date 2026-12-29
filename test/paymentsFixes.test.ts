/**
 * Payments and Activity fixes: plain copy for a payment the wallet can't fund, send errors
 * that don't outlive the review or the tab, the first-payment celebration only for a wallet's
 * first payment, Load more that keeps the list, and CounterpartyAccess loading once the
 * permissions manager arrives. The repo has no DOM test environment, so the wiring is checked
 * in source, beside the pure pieces.
 */
import { describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { INSUFFICIENT_FUNDS, isInsufficientFunds, payIdentity, sendErrorMessage } from '../src/lib/pages/Dashboard/Payments/payFlow'
import { earlierOutgoing, firstPaymentKey, noteFirstWalletPayment } from '../src/lib/pages/Dashboard/Payments/firstPayment'
import { readRecentActions } from '../src/lib/utils/walletOverview'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}

const RAW = 'Storage method createAction failed: Insufficient funds in the available inputs to cover the cost of the required outputs and the transaction fee (1234 more satoshis are needed, for a total of 5678), plus whatever would be required in order to pay the fee to unlock and spend the outputs used to provide the additional satoshis.'

describe('a payment the wallet cannot fund', () => {
  it('says so in plain words, keeping the detail in the console', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(INSUFFICIENT_FUNDS).toBe('Not enough in your wallet for this payment and its fee.')
    expect(sendErrorMessage(new Error(RAW))).toBe(INSUFFICIENT_FUNDS)
    expect(sendErrorMessage(Object.assign(new Error('x'), { code: 'WERR_INSUFFICIENT_FUNDS' }))).toBe(INSUFFICIENT_FUNDS)
    expect(sendErrorMessage(Object.assign(new Error('x'), { name: 'WERR_INSUFFICIENT_FUNDS' }))).toBe(INSUFFICIENT_FUNDS)
    expect(log).toHaveBeenCalled()
    expect(String(log.mock.calls[0])).toContain('Insufficient funds')
    log.mockRestore()
  })

  it('leaves other errors as they were', () => {
    expect(isInsufficientFunds(new Error('Something else'))).toBe(false)
    expect(isInsufficientFunds(null)).toBe(false)
    expect(sendErrorMessage(new Error('The recipient refused.'))).toBe('The recipient refused.')
    expect(sendErrorMessage(new Error(''))).toBe("Couldn't send the payment.")
  })

  it('maps it on the live and message box routes too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await payIdentity({ direct: async () => { throw new Error(RAW) } })).toEqual({ kind: 'failed', message: INSUFFICIENT_FUNDS })
    expect(await payIdentity({ messageBox: async () => { throw new Error(RAW) } })).toEqual({ kind: 'failed', message: INSUFFICIENT_FUNDS })
    vi.restoreAllMocks()
  })

  it('the page shows the translated copy, and holds Pay back when the amount alone is more than the balance', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/const shown = message === INSUFFICIENT_FUNDS \? t\('pay_insufficient_funds'\) : plainWalletError\(message, t\)/)
    expect(payments).toMatch(/const shortOfFunds = !!review && !busy && overview\.balance !== null && review\.amount > overview\.balance/)
    // The review is Pay's step 3 (steps/PayReview.tsx).
    const review = read('pages/Dashboard/Payments/steps/PayReview.tsx')
    expect(payments).toMatch(/<PayReview [^\n]*shortOfFunds=\{shortOfFunds\}/)
    expect(review).toMatch(/disabled=\{busy \|\| switchingNetwork \|\| shortOfFunds \|\| repeat === false\} aria-describedby=\{shortOfFunds \? 'payments-review-funds' : undefined\} onClick=\{\(\) => void send\(\)\}/)
    expect(review).toMatch(/\{shortOfFunds && <Alert severity="warning" id="payments-review-funds">\{t\('pay_insufficient_funds'\)\}<\/Alert>\}/)
  })
})

describe('a send error', () => {
  it('is cleared, with the notice, when the tab changes and when the review is closed', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/useEffect\(\(\) => \{ setError\(''\); setNotice\(''\) \}, \[tab\]\)/)
    expect(payments).toMatch(/const closeReview = \(\) => \{ setReview\(null\); setError\(''\); setNotice\(''\) \}/)
    // Back (and Escape) from the review step closes it.
    expect(payments).toMatch(/if \(step === 'review'\) closeReview\(\)/)
    const review = read('pages/Dashboard/Payments/steps/PayReview.tsx')
    expect(review).toMatch(/onClick=\{closeReview\}>\{t\('msgbox_cancel'\)\}<\/Button>/)
    expect(review).toMatch(/onClick=\{cancelReaching\}/)
  })
})

describe('the first payment celebration', () => {
  const loaded = (actions: Array<{ isOutgoing?: boolean }>, totalActions = actions.length) => ({ loaded: true, actions, totalActions })

  it('knows whether the wallet sent anything before, from the activity already loaded', () => {
    expect(earlierOutgoing({ loaded: false, actions: [], totalActions: 0 })).toBeNull()
    expect(earlierOutgoing(loaded([]))).toBe(false)
    expect(earlierOutgoing(loaded([{ isOutgoing: false }, { isOutgoing: false }]))).toBe(false)
    expect(earlierOutgoing(loaded([{ isOutgoing: false }, { isOutgoing: true }]))).toBe(true)
    // Only part of a long history is loaded: an established wallet.
    expect(earlierOutgoing(loaded([{ isOutgoing: false }], 40))).toBe(true)
  })

  it('celebrates a wallet\'s first payment once, under a flag for that wallet', () => {
    const store = memory()
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: false }, store)).toBe(true)
    expect(store.getItem(firstPaymentKey('02aa'))).not.toBeNull()
    expect(firstPaymentKey('02aa')).toBe('firstPaymentSent:02aa')
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: false }, store)).toBe(false)
    // Another wallet on the same device gets its own.
    expect(noteFirstWalletPayment({ identityKey: '03bb', earlierOutgoing: false }, store)).toBe(true)
  })

  it('does not celebrate a wallet that paid before, and remembers it silently', () => {
    const store = memory()
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: true }, store)).toBe(false)
    expect(store.getItem(firstPaymentKey('02aa'))).not.toBeNull()
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: false }, store)).toBe(false)
  })

  it('decides nothing while the activity or identity is unknown, or storage is unusable', () => {
    const store = memory()
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: null }, store)).toBe(false)
    expect(noteFirstWalletPayment({ identityKey: '', earlierOutgoing: false }, store)).toBe(false)
    expect(store.map.size).toBe(0)
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: false }, null)).toBe(false)
    expect(noteFirstWalletPayment({ identityKey: '02aa', earlierOutgoing: false }, { getItem: () => null, setItem: () => {} })).toBe(false)
  })

  it('the page reads the activity before sending and passes the wallet\'s identity key', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/const overview = useWalletOverview\(\)/)
    expect(payments).toMatch(/const priorOutgoing = earlierOutgoing\(\{ loaded: overview\.balance !== null, actions: overview\.actions, totalActions: overview\.totalActions \}\)/)
    expect(payments).not.toMatch(/noteFirstPaymentSent\(\)/)
  })
})

describe('Load more on Activity', () => {
  it('keeps the actions on screen: only another wallet, network or profile clears them', () => {
    const hook = read('hooks/useWalletOverview.ts')
    expect(hook).toMatch(/useEffect\(\(\) => \{\s+setBalance\(null\); setActions\(\[\]\); setTotalActions\(0\); setCheckedAt\(null\)\s+\}, \[managers\.permissionsManager, chain, activeProfile\?\.identityKey\]\)/)
    // The effect that re-reads when `limit` changes (through `refresh`) clears nothing.
    const refreshEffect = hook.slice(hook.indexOf('void refresh()') - 40, hook.indexOf('}, [refresh])'))
    expect(refreshEffect).not.toMatch(/setActions\(\[\]\)|setBalance\(null\)|setTotalActions\(0\)/)
  })

  it('a longer read returns the actions already shown with the older ones after them', async () => {
    const all = Array.from({ length: 50 }, (_, i) => ({ txid: String(i) }))
    const listActions = vi.fn(async ({ limit, offset }) => ({ totalActions: all.length, actions: all.slice(offset, offset + limit) }))
    const first = await readRecentActions({ listActions } as any, 'admin', 30)
    const more = await readRecentActions({ listActions } as any, 'admin', 60)
    expect(more.actions.slice(0, first.actions.length)).toEqual(first.actions)
    expect(more.actions).toHaveLength(50)
  })
})

describe('CounterpartyAccess', () => {
  it('loads again when the permissions manager arrives after the wallet manager', () => {
    const page = read('pages/Dashboard/CounterpartyAccess/index.tsx')
    expect(page).toMatch(/if \(!managers\.permissionsManager\) return;/)
    expect(page).toMatch(/fetchIdentity\(\);[\s\S]*?\}, \[counterparty, managers\.walletManager, managers\.permissionsManager, adminOriginator, attempt\]\);/)
  })
})
