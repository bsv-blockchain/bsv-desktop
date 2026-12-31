/**
 * Screen-level quality of life on Wallet, Activity, Apps and Payments: skeletons on first load,
 * quiet copy, errors with Try again, right-click menus, the first-payment celebration and the
 * refresh shortcut. The repo has no DOM test environment, so the wiring is checked in source,
 * beside the pure pieces.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { FIRST_PAYMENT_KEY, noteFirstPaymentSent } from '../src/lib/pages/Dashboard/Payments/firstPayment'
import { isContextMenuKey } from '../src/lib/pages/Dashboard/contextMenuKey'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('reviewing a token invoice', () => {
  it('keeps the focused control clear of a wrapped reminder after details expand or the window shrinks', () => {
    const invoice = read('pages/Dashboard/Payments/TtnTokenInvoice.tsx')
    expect(invoice).toContain("scrollMarginBottom: 'calc(var(--announcement-height, 0px) + 16px)'")
    expect(invoice).toContain("querySelector<HTMLElement>(':focus')?.scrollIntoView({ block: 'nearest' })")
    expect(invoice).toContain('new ResizeObserver(reveal)')
    expect(invoice).toContain('observer.observe(root)')
    expect(invoice).toContain('observer.disconnect()')
    expect(invoice).toContain("window.addEventListener('resize', reveal)")
    expect(invoice).toContain("window.removeEventListener('resize', reveal)")
  })
})

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}

describe('the first payment sent', () => {
  it('celebrates once, and remembers it under firstPaymentSent', () => {
    const store = memory()
    expect(noteFirstPaymentSent(store)).toBe(true)
    expect(store.getItem(FIRST_PAYMENT_KEY)).not.toBeNull()
    expect(FIRST_PAYMENT_KEY).toBe('firstPaymentSent')
    expect(noteFirstPaymentSent(store)).toBe(false)
  })

  it('does not celebrate when a payment was sent before, or storage is unavailable or broken', () => {
    expect(noteFirstPaymentSent(memory({ firstPaymentSent: '2026-01-01T00:00:00.000Z' }))).toBe(false)
    expect(noteFirstPaymentSent(null)).toBe(false)
    expect(noteFirstPaymentSent({ getItem: () => null, setItem: () => { throw new Error('quota') } })).toBe(false)
    // a store that drops writes would otherwise celebrate every payment
    expect(noteFirstPaymentSent({ getItem: () => null, setItem: () => {} })).toBe(false)
  })

  it('is shown in the success state, after a payment was sent', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    // Pay's Sent step: BSV Browser's moment (the drawn 88px check) for completed payments; the first one ever says so in its title.
    expect(payments).toMatch(/setPayStep\('sent'\)[^\n]*\n\s*setCelebrate\(!pendingTitle && noteFirstWalletPayment\(\{ identityKey: identity, earlierOutgoing: priorOutgoing \}\)\)/)
    expect(payments).toMatch(/<PaySent [^\n]*first=\{celebrate\}/)
    const sentStep = read('pages/Dashboard/Payments/steps/PaySent.tsx')
    expect(sentStep).toMatch(/<Celebration size=\{88\} \/>/)
    expect(sentStep).toMatch(/\{first \? t\('pay_first_sent_title'\) : t\('paysent_title'\)\}/)
  })
})

describe('right-click menus', () => {
  it('open from the keyboard with Shift+F10 or the ContextMenu key', () => {
    expect(isContextMenuKey({ key: 'ContextMenu', shiftKey: false })).toBe(true)
    expect(isContextMenuKey({ key: 'F10', shiftKey: true })).toBe(true)
    expect(isContextMenuKey({ key: 'F10', shiftKey: false })).toBe(false)
    expect(isContextMenuKey({ key: 'Enter', shiftKey: true })).toBe(false)
  })

  it('open at the pointer, or at a More button', () => {
    const menu = read('pages/Dashboard/RowMenu.tsx')
    expect(menu).toMatch(/anchorReference=\{opened\?\.anchorEl \? 'anchorEl' : 'anchorPosition'\}/)
    expect(menu).toMatch(/onContextMenu: \(event: MouseEvent<HTMLElement>\) => \{\s+event\.preventDefault\(\)/)
  })

  it('on activity rows: copy the transaction ID, view it on WhatsOnChain, payment details (all also in the details sheet the row opens)', () => {
    const activity = read('pages/Dashboard/Activity.tsx')
    expect(activity).toMatch(/component="button" onClick=\{\(\) => setSelected\(action\)\} \{\.\.\.menu\.rowProps\(action\)\}/)
    expect(activity).toMatch(/label: t\('a11y_copy_txid'\)[^\n]*copy: \(\) => action\.txid/)
    expect(activity).toMatch(/label: t\('activity_menu_view_woc'\)[^\n]*href: `\$\{wocExplorerBase\(chain\)\}\/tx\/\$\{action\.txid\}`/)
    expect(activity).toMatch(/label: t\('activity_menu_details'\)[^\n]*onClick: \(\) => setSelected\(action\)/)
  })

  it('on app cards: open, manage access, copy address, with a visible More button', () => {
    const apps = read('pages/Dashboard/AppsHub.tsx')
    expect(apps).toMatch(/\{\.\.\.menu\.rowProps\(app\)\}/)
    expect(apps).toMatch(/aria-haspopup="menu"[^>]*onClick=\{event => menu\.openFrom\(app, event\.currentTarget\)\}/)
    expect(apps).toMatch(/t\('apps_menu_open'\)/)
    expect(apps).toMatch(/t\('apps_menu_manage'\)/)
    expect(apps).toMatch(/t\('apps_menu_copy_address'\)/)
  })
})

describe('loading, copying and errors', () => {
  it('draw skeletons in a labelled busy region on first load, not MUI Skeleton or spinners', () => {
    for (const file of ['pages/Dashboard/home/BalanceCard.tsx', 'pages/Dashboard/Activity.tsx', 'pages/Dashboard/AppsHub.tsx', 'pages/Dashboard/Payments/index.tsx', 'pages/Dashboard/Payments/AddressReceive.tsx']) {
      const source = read(file)
      expect(source, file).toMatch(/<SkeletonRegion label=\{t\('/)
      expect(source, file).not.toMatch(/import \{[^}]*\bSkeleton\b[^}]*\} from '@mui\/material'/)
    }
    // the directory keeps showing during a refresh
    expect(read('pages/Dashboard/AppsHub.tsx')).toMatch(/tab === 'discover' && loading && !catalog\.length \? <SkeletonRegion/)
    expect(read('pages/Dashboard/home/BalanceCard.tsx')).toMatch(/balance === null && loading\s+\? <SkeletonRegion/)
  })

  it('copy quietly, with no copy toasts or copied state', () => {
    for (const file of ['pages/Dashboard/Activity.tsx', 'pages/Dashboard/Payments/index.tsx', 'pages/Dashboard/Payments/AddressReceive.tsx', 'pages/Dashboard/Payments/KeptDirectPayments.tsx']) {
      const source = read(file)
      expect(source, file).not.toMatch(/navigator\.clipboard/)
      expect(source, file).not.toMatch(/setCopied\(|setKeyCopied\(|toast\.(success|error)\('(Transaction ID copied|Couldn.t copy)/)
    }
  })

  it('show load failures with the error picture and Try again that re-runs the load', () => {
    const failed = read('pages/Dashboard/LoadFailed.tsx')
    expect(failed).toMatch(/<EmptyState art=\{<ErrorArt/)
    expect(failed).toMatch(/action=\{\{ label: t\('try_again'\), onClick: onRetry \}\}/)
    expect(read('pages/Dashboard/Activity.tsx')).not.toContain("Couldn't load activity. Refresh to try again.")
    expect(read('pages/Dashboard/WalletHome.tsx')).not.toContain("Couldn't load activity. Refresh to try again.")
    expect(read('pages/Dashboard/AppsHub.tsx')).toMatch(/<LoadFailed[^>]*onRetry=\{retry\}/)
    expect(read('pages/Dashboard/Payments/index.tsx')).toMatch(/<LoadFailed compact[^>]*onRetry=\{\(\) => \{ requestsCard\.current\?\.focus\(\); void refresh\(\) \}\}/)
  })

  it('the error picture has a resting frame: every motion goes through loop(), which turns it off under reduced motion', () => {
    const art = read('components/art/ErrorArt.tsx')
    expect(art).not.toMatch(/animation:/)
    expect(art.match(/\.\.\.loop\(/g)?.length).toBeGreaterThanOrEqual(3)
    expect(art).toMatch(/<ArtChip word=\{t\('try_again'\)\}/)
  })
})

describe('the refresh shortcut', () => {
  it('re-runs the loads on Wallet, Activity, Payments and Apps', () => {
    expect(read('pages/Dashboard/WalletHome.tsx')).toMatch(/useWalletRefresh\(refresh\)/)
    expect(read('pages/Dashboard/Activity.tsx')).toMatch(/useWalletRefresh\(refresh\)/)
    expect(read('pages/Dashboard/AppsHub.tsx')).toMatch(/useWalletRefresh\(load\)/)
    expect(read('pages/Dashboard/Payments/index.tsx')).toMatch(/useWalletRefresh\(\(\) => \{ readSaved\(\); return refresh\(\) \}\)/)
  })

  it('listens for wallet-refresh and stops listening on unmount', () => {
    const hook = read('pages/Dashboard/useWalletRefresh.ts')
    expect(hook).toMatch(/WALLET_REFRESH_EVENT = 'wallet-refresh'/)
    expect(hook).toMatch(/window\.addEventListener\(WALLET_REFRESH_EVENT, onRefresh\)\s+return \(\) => window\.removeEventListener\(WALLET_REFRESH_EVENT, onRefresh\)/)
  })
})
