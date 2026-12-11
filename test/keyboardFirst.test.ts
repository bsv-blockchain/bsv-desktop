/**
 * Keyboard-first screens, after Raycast: roving lists and grids, search fields within reach of
 * "/", page actions in the ⌘K palette, Cmd/Ctrl+Enter on forms, remembered view state and the
 * clipboard offer on Send. The repo has no DOM test environment, so the pure pieces are tested
 * directly and the wiring is checked in source.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { columnsFromTops, isRovingKey, nextRovingIndex } from '../src/lib/pages/Dashboard/useRovingList'
import { isSearchSlash, searchEscape } from '../src/lib/pages/Dashboard/useSearchField'
import { readChoice, readSession, scopedViewKey, writeChoice, writeSession } from '../src/lib/pages/Dashboard/viewState'
import { clipboardOfferFrom } from '../src/lib/pages/Dashboard/Payments/clipboardOffer'
import { parsePaymentTarget } from '../src/lib/pages/Dashboard/Payments/paymentProtocol'
import { submitKeyShortcuts } from '../src/lib/pages/Dashboard/SubmitHint'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')
const key = (k: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, ...mods })

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } }
}

describe('roving lists', () => {
  it('move Up and Down by one row and stop at the ends', () => {
    expect(nextRovingIndex('ArrowDown', 0, 3)).toBe(1)
    expect(nextRovingIndex('ArrowDown', 2, 3)).toBeNull()
    expect(nextRovingIndex('ArrowUp', 1, 3)).toBe(0)
    expect(nextRovingIndex('ArrowUp', 0, 3)).toBeNull()
  })

  it('jump to the ends with Home and End', () => {
    expect(nextRovingIndex('Home', 4, 6)).toBe(0)
    expect(nextRovingIndex('End', 1, 6)).toBe(5)
  })

  it('leave Left and Right to the page in a one-column list', () => {
    expect(nextRovingIndex('ArrowLeft', 1, 3)).toBeNull()
    expect(nextRovingIndex('ArrowRight', 1, 3)).toBeNull()
  })

  it('ignore other keys, empty lists, and an index past the end (rows removed)', () => {
    expect(nextRovingIndex('a', 0, 3)).toBeNull()
    expect(nextRovingIndex('ArrowDown', 0, 0)).toBeNull()
    expect(nextRovingIndex('ArrowUp', 9, 3)).toBe(1)
  })

  it('move in two dimensions in a grid, following its columns', () => {
    // 3 columns, 8 cells: rows [0 1 2] [3 4 5] [6 7]
    expect(nextRovingIndex('ArrowRight', 0, 8, 3)).toBe(1)
    expect(nextRovingIndex('ArrowLeft', 3, 8, 3)).toBe(2)
    expect(nextRovingIndex('ArrowDown', 1, 8, 3)).toBe(4)
    expect(nextRovingIndex('ArrowUp', 4, 8, 3)).toBe(1)
    expect(nextRovingIndex('ArrowUp', 1, 8, 3)).toBeNull()
    // Down into the short last row lands on its last cell; Down from the last row stays.
    expect(nextRovingIndex('ArrowDown', 5, 8, 3)).toBe(7)
    expect(nextRovingIndex('ArrowDown', 7, 8, 3)).toBeNull()
  })

  it('count a grid\'s columns from where its cells sit', () => {
    expect(columnsFromTops([])).toBe(1)
    expect(columnsFromTops([0, 200, 400])).toBe(1)
    expect(columnsFromTops([0, 0, 0, 230, 230])).toBe(3)
    expect(columnsFromTops([10, 10.5, 240])).toBe(2)
  })

  it('only take unmodified keys, so Cmd and Ctrl shortcuts pass through', () => {
    expect(isRovingKey(key('ArrowDown'))).toBe(true)
    expect(isRovingKey(key('Enter'))).toBe(true)
    expect(isRovingKey(key(' '))).toBe(true)
    expect(isRovingKey(key('ArrowDown', { metaKey: true }))).toBe(false)
    expect(isRovingKey(key('Home', { ctrlKey: true }))).toBe(false)
    expect(isRovingKey(key('Tab'))).toBe(false)
  })

  it('are used by Activity, Apps, Settings, Trust and the access lists, with one Tab stop each', () => {
    const hook = read('pages/Dashboard/useRovingList.ts')
    expect(hook).toMatch(/tabIndex: index === active \? 0 : -1/)
    // Tab is never handled, so the list can't trap focus.
    expect(hook).not.toMatch(/'Tab'/)
    expect(read('pages/Dashboard/Activity.tsx')).toMatch(/\{\.\.\.menu\.rowProps\(action\)\} \{\.\.\.roving\.itemProps\(index\)\}/)
    expect(read('pages/Dashboard/AppsHub.tsx')).toMatch(/useRovingList\(apps\.length, \{ grid: true, manageInner: true/)
    // Settings and Wallet settings share their rows (Settings/settingsRows.tsx).
    expect(read('pages/Dashboard/Settings/settingsRows.tsx')).toMatch(/useRovingList\(rows\.length\)/)
    expect(read('pages/Dashboard/Trust/index.tsx')).toMatch(/useRovingList\(shownTrustedEntities\.length/)
    for (const file of ['components/BasketAccessList/index.tsx', 'components/CertificateAccessList/index.tsx', 'components/ProtocolPermissionList/index.tsx']) {
      expect(read(file), file).toMatch(/useAccessListKeys\(/)
    }
  })

  it('show hover and keyboard selection as one highlight, keeping the focus ring', () => {
    const hook = read('pages/Dashboard/useRovingList.ts')
    expect(hook).toMatch(/'&:hover, &:focus-visible': \{ bgcolor: 'action\.hover' \}/)
    expect(hook).toMatch(/'&:focus-visible': \{ outline: '2px solid'/)
  })
})

describe('search fields', () => {
  it('take "/" only outside text fields and without modifiers', () => {
    const div = { tagName: 'DIV', isContentEditable: false }
    const input = { tagName: 'INPUT', type: 'text', isContentEditable: false }
    expect(isSearchSlash({ ...key('/'), target: div as unknown as EventTarget })).toBe(true)
    expect(isSearchSlash({ ...key('/'), target: input as unknown as EventTarget })).toBe(false)
    expect(isSearchSlash({ ...key('/', { metaKey: true }), target: div as unknown as EventTarget })).toBe(false)
    expect(isSearchSlash({ ...key('?'), target: div as unknown as EventTarget })).toBe(false)
  })

  it('clear on Esc, or leave the field when it is already empty', () => {
    expect(searchEscape('fees')).toBe('clear')
    expect(searchEscape('')).toBe('blur')
  })

  it('show a hidden "/" hint, say the shortcut, and are never focused on load', () => {
    const field = read('pages/Dashboard/useSearchField.tsx')
    expect(field).toMatch(/'aria-keyshortcuts': '\/'/)
    expect(field).toMatch(/<InputAdornment position="end" aria-hidden="true">/)
    for (const file of ['pages/Dashboard/Activity.tsx', 'pages/Dashboard/AppsHub.tsx', 'pages/Dashboard/Trust/index.tsx']) {
      const source = read(file)
      expect(source, file).toMatch(/useSearchField\(\{ value: search, onChange: setSearch, onDown:/)
      expect(source, file).not.toMatch(/autoFocus/)
    }
  })
})

describe('page actions in the palette', () => {
  it('are registered on each screen', () => {
    const expected: Record<string, string[]> = {
      'pages/Dashboard/WalletHome.tsx': ['wallet.refresh', 'wallet.pay', 'wallet.get-paid', 'wallet.back-up'],
      'pages/Dashboard/Activity.tsx': ['activity.refresh', 'activity.search', 'activity.copy-txid'],
      'pages/Dashboard/Payments/index.tsx': ['payments.send', 'payments.receive', 'payments.copy-link', 'payments.scan'],
      'pages/Dashboard/AppsHub.tsx': ['apps.search', 'apps.discover', 'apps.connected', 'apps.open'],
      'pages/Dashboard/Settings/index.tsx': ['settings.wallet-settings', 'settings.network', 'settings.fees', 'settings.theme-', 'settings.currency-'],
      'pages/Dashboard/WalletSettings/index.tsx': ['wallet-settings.backup', 'wallet-settings.identity', 'wallet-settings.message-box', 'wallet-settings.profiles'],
      'pages/Dashboard/Settings/AdvancedSettings.tsx': ['advanced.add-backup', 'advanced.sync-backups', 'advanced.fees'],
      'pages/Dashboard/MyIdentity/index.tsx': ['identity.copy-key'],
    }
    for (const [file, ids] of Object.entries(expected)) {
      const source = read(file)
      expect(source, file).toMatch(/usePageCommands\(/)
      for (const id of ids) expect(source, `${file} ${id}`).toContain(id)
    }
  })

  it('only open the confirmation to revoke access, and never pay or grant', () => {
    expect(read('pages/Dashboard/useAccessListKeys.ts')).toMatch(/perform: \(\) => onRevoke\(current\)/)
    expect(read('components/BasketAccessList/index.tsx')).toMatch(/onRevoke: canRevoke \? openRevokeDialog : undefined/)
    expect(read('components/ProtocolPermissionList/index.tsx')).toMatch(/onRevoke: canRevoke \? group => openRevokeDialog\(group\) : undefined/)
    expect(read('components/SpendingAuthorizationList.tsx')).toMatch(/perform: \(\) => setDialogOpen\(true\)/)
    const payments = read('pages/Dashboard/Payments/index.tsx')
    const commands = payments.slice(payments.indexOf("usePageCommands('payments'"), payments.indexOf('const pending ='))
    expect(commands).not.toMatch(/send\(|setReview\(|openReview/)
  })
})

describe('Cmd/Ctrl+Enter on forms', () => {
  it('reads Meta+Enter on macOS and Control+Enter elsewhere', () => {
    expect(submitKeyShortcuts(true)).toBe('Meta+Enter')
    expect(submitKeyShortcuts(false)).toBe('Control+Enter')
  })

  it('submits the everyday forms and shows a quiet hint', () => {
    for (const file of ['components/NetworkSettingsDialog.tsx', 'components/MessageBoxConfig/index.tsx', 'pages/Dashboard/Settings/AdvancedSettings.tsx', 'pages/Dashboard/Trust/AddEntityModal.tsx', 'pages/Dashboard/Payments/index.tsx', 'pages/WalletData/index.tsx']) {
      const source = read(file)
      expect(source, file).toMatch(/useSubmitShortcut\(/)
      expect(source, file).toMatch(/<SubmitHint \/>/)
      expect(source, file).toMatch(/aria-keyshortcuts=\{/)
    }
    expect(read('pages/Dashboard/SubmitHint.tsx')).toMatch(/component="kbd" aria-hidden="true"/)
  })

  it('on Payments only opens the review: Pay stays a click', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/useSubmitShortcut\(\(\) => \{ if \(sendPanel\.current\?\.contains\(document\.activeElement\)\) openReview\(\) \}, tab === 'send' && canReview && !review && !scan\)/)
    // The review is Pay's step 3 (steps/PayReview.tsx): Pay there is a click on the named button, with no shortcut.
    const review = read('pages/Dashboard/Payments/steps/PayReview.tsx')
    expect(review).toMatch(/onClick=\{\(\) => void send\(\)\}>\{busy \? reaching/)
    expect(review).not.toMatch(/aria-keyshortcuts|SubmitHint|useSubmitShortcut/)
  })

  it('is never used by permission or spending prompts', () => {
    const dir = path.resolve(__dirname, '../src/lib/components')
    const handlers = fs.readdirSync(dir).filter(name => /Handler|Prompt/.test(name))
    expect(handlers.length).toBeGreaterThan(0)
    const files = handlers.flatMap(name => {
      const full = path.join(dir, name)
      return fs.statSync(full).isDirectory() ? fs.readdirSync(full).map(child => path.join(full, child)) : [full]
    }).filter(file => /\.(tsx?|jsx?)$/.test(file))
    for (const file of files) expect(fs.readFileSync(file, 'utf8'), file).not.toMatch(/useSubmitShortcut|SubmitHint/)
  })
})

describe('remembered view state', () => {
  it('reads back a remembered tab, and falls back for unknown or broken storage', () => {
    const store = memory()
    expect(readChoice('tab', ['send', 'receive'] as const, 'send', store)).toBe('send')
    writeChoice('tab', 'receive', store)
    expect(readChoice('tab', ['send', 'receive'] as const, 'send', store)).toBe('receive')
    expect(readChoice('tab', ['send', 'receive'] as const, 'send', memory({ tab: 'bogus' }))).toBe('send')
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    expect(readChoice('tab', ['send', 'receive'] as const, 'send', broken)).toBe('send')
    expect(() => writeChoice('tab', 'receive', broken)).not.toThrow()
    expect(readSession('q', broken)).toBe('')
    expect(() => writeSession('q', 'x', broken)).not.toThrow()
    expect(readChoice('tab', ['send', 'receive'] as const, 'send', null)).toBe('send')
  })

  it('keeps tabs in localStorage and the Activity search and scroll in sessionStorage', () => {
    expect(read('pages/Dashboard/Payments/index.tsx')).toMatch(/readChoice\(VIEW_KEYS\.paymentsTab/)
    expect(read('pages/Dashboard/AppsHub.tsx')).toMatch(/readChoice\(VIEW_KEYS\.appsTab/)
    const activity = read('pages/Dashboard/Activity.tsx')
    // per wallet and network: a search or scroll position never leaks into another wallet, profile or network
    expect(activity).toMatch(/searchKey = scopedViewKey\(VIEW_KEYS\.activitySearch, \{ chain, identityKey: activeProfile\?\.identityKey \}\)/)
    expect(activity).toMatch(/scrollKey = scopedViewKey\(VIEW_KEYS\.activityScroll, \{ chain, identityKey: activeProfile\?\.identityKey \}\)/)
    expect(activity).toMatch(/readSession\(searchKey\)/)
    expect(activity).toMatch(/readSession\(key\)/)
    expect(scopedViewKey('k', { chain: 'main', identityKey: '02aa' })).not.toBe(scopedViewKey('k', { chain: 'test', identityKey: '02aa' }))
    expect(scopedViewKey('k', { chain: 'main', identityKey: '02aa' })).not.toBe(scopedViewKey('k', { chain: 'main', identityKey: '03bb' }))
    // Pay on the Wallet screen always opens Send, whatever tab was last used.
    expect(read('pages/Dashboard/home/BalanceCard.tsx')).toMatch(/to="\/dashboard\/payments\?tab=send"/)
  })
})

describe('the clipboard offer on Send', () => {
  const parse = (value: string) => parsePaymentTarget(value, 'main')
  const identity = '02' + 'a'.repeat(64)

  it('offers an identity key or a BSV address the page can pay', () => {
    expect(clipboardOfferFrom(`  ${identity}\n`, parse, new Set())).toBe(identity)
    expect(clipboardOfferFrom('1BoatSLRHtKNngkdXEeobR76b53LETtpyT', parse, new Set())).toBe('1BoatSLRHtKNngkdXEeobR76b53LETtpyT')
  })

  it('offers nothing for other text, an empty clipboard, or a value already offered', () => {
    expect(clipboardOfferFrom('hello there', parse, new Set())).toBeNull()
    expect(clipboardOfferFrom('', parse, new Set())).toBeNull()
    expect(clipboardOfferFrom(null, parse, new Set())).toBeNull()
    expect(clipboardOfferFrom(identity, parse, new Set([identity]))).toBeNull()
    expect(clipboardOfferFrom('x'.repeat(700), () => true, new Set())).toBeNull()
  })

  it('is read only when the empty recipient field gets focus, and filled only on a click', () => {
    const payments = read('pages/Dashboard/Payments/index.tsx')
    expect(payments).toMatch(/const offerClipboard = \(\) => \{ if \(recipient\) return;/)
    expect(payments).toMatch(/onFocus=\{offerClipboard\}/)
    expect(payments).toMatch(/\{clipOffer && !recipient && <Chip[^\n]*onClick=\{\(\) => \{ const value = clipOffer; setClipOffer\(null\); changeRecipient\(/)
    // The page itself never touches the clipboard (copying goes through CopyButton).
    expect(payments).not.toMatch(/navigator\.clipboard/)
  })
})
