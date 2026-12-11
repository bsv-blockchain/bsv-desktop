/**
 * Settings search one page deeper (Settings/settingsIndex.ts, useFocusTarget.ts,
 * SettingsSearchResults.tsx): the index matches the pages it points into, every word it shows is
 * translated, and the search ranks, folds accents, falls back to English and hides what isn't there.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

import { resources } from '../src/lib/i18n/translations'
import { SETTINGS_INDEX, SETTINGS_PAGES, searchSettings, settingAvailable, settingHref, type SettingsIndexEntry, type Translate } from '../src/lib/pages/Dashboard/Settings/settingsIndex'
import { readFocusRequest } from '../src/lib/pages/Dashboard/Settings/useFocusTarget'

const LIB = path.resolve(__dirname, '../src/lib')
const read = (file: string) => fs.readFileSync(path.join(LIB, file), 'utf-8')
const LANGUAGES = ['en', 'es', 'fr', 'pt', 'zh', 'hi', 'bn', 'ar', 'ru', 'id', 'ja', 'pl'] as const

// The new keys live in /tmp/keys-setsearch.json until they are merged into translations.ts.
const KEYS_FILE = '/tmp/keys-setsearch.json'
const pending: Record<string, Record<string, string>> = fs.existsSync(KEYS_FILE) ? JSON.parse(fs.readFileSync(KEYS_FILE, 'utf-8')) : {}
const table = (lang: string): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(pending).map(([key, values]) => [key, values[lang]])),
  ...((resources as Record<string, { translation: Record<string, string> }>)[lang]?.translation || {}),
})
/** A t() over the real strings in one language; `{ lng }` reads another. */
const translator = (lang: string): Translate => (key, options) => {
  const strings = table((options?.lng as string) || lang)
  const value = strings[key] ?? table('en')[key] ?? key
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ''))
}
const known = (key: string) => key in table('en')

/** Every page (and the sheet) that lands on a control: it runs the focus hook. */
const LANDING: Record<string, string> = {
  'device-advanced': 'pages/Dashboard/Settings/AdvancedSettings.tsx',
  'wallet-advanced': 'pages/Dashboard/Settings/AdvancedSettings.tsx',
  wallet: 'pages/Dashboard/WalletSettings/index.tsx',
  backup: 'pages/Dashboard/Security/index.tsx',
  'wallet-data': 'pages/WalletData/index.tsx',
  network: 'components/NetworkSettingsDialog.tsx',
}
const hasAnchor = (source: string, anchor: string) => new RegExp(`(id|data-settings-anchor)(=|: )["']${anchor.replace(/[-]/g, '\\-')}["']`).test(source)

describe('the settings index', () => {
  it('has unique ids and keyword keys named after them', () => {
    const ids = SETTINGS_INDEX.map(entry => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const entry of SETTINGS_INDEX) expect(entry.keywordsKey).toBe(`setsearch_kw_${entry.id.replace(/-/g, '_')}`)
  })

  it('points at anchors that exist in the pages', () => {
    for (const entry of SETTINGS_INDEX) {
      const source = read(entry.source)
      expect(hasAnchor(source, entry.anchor), `${entry.id}: #${entry.anchor} in ${entry.source}`).toBe(true)
      if (entry.fallback) expect(hasAnchor(read(entry.source), entry.fallback) || hasAnchor(read(LANDING[entry.page]), entry.fallback), `${entry.id}: fallback #${entry.fallback}`).toBe(true)
      expect(entry.path).toBe(SETTINGS_PAGES[entry.page].path)
    }
  })

  it('lands on every page it points into', () => {
    for (const [page, file] of Object.entries(LANDING)) {
      const source = read(file)
      if (page === 'network') expect(source).toMatch(/focusSettingsTarget\(focusRequest\.anchor/)
      else expect(source, file).toMatch(/useFocusTarget\(/)
    }
    // App permissions open before one of their switches is focused.
    expect(read(LANDING['wallet-advanced'])).toMatch(/useFocusTarget\(\{ ready: pageLoaded, reveal: anchor => \{ if \(anchor\.startsWith\('perm-'\)\) setPermissionsExpanded\(true\) \} \}\)/)
  })

  it('covers each sub-page', () => {
    const count = (page: string) => SETTINGS_INDEX.filter(entry => entry.page === page).length
    expect(count('device-advanced')).toBeGreaterThanOrEqual(8)
    expect(count('network')).toBeGreaterThanOrEqual(10)
    expect(count('wallet-advanced')).toBeGreaterThanOrEqual(19)
    expect(count('backup')).toBeGreaterThanOrEqual(6)
    expect(count('wallet')).toBeGreaterThanOrEqual(5)
    expect(count('wallet-data')).toBe(2)
  })

  it('names every key it shows, in every language', () => {
    const keys = new Set<string>()
    for (const entry of SETTINGS_INDEX) {
      for (const key of [entry.titleKey, entry.hintKey, entry.keywordsKey, entry.groupKey, entry.label]) if (key) keys.add(key)
    }
    for (const page of Object.values(SETTINGS_PAGES)) page.crumbs.forEach(key => keys.add(key))
    for (const file of ['pages/Dashboard/Settings/SettingsSearchResults.tsx']) {
      for (const match of read(file).matchAll(/\bt\('(setsearch_[a-z_]+)'/g)) keys.add(match[1])
    }
    for (const key of keys) expect(known(key), key).toBe(true)
    for (const [key, values] of Object.entries(pending)) {
      expect(key.startsWith('setsearch_'), key).toBe(true)
      for (const lang of LANGUAGES) expect(values[lang]?.trim(), `${key}.${lang}`).toBeTruthy()
      // Keywords keep the English synonyms in every language, so English always finds a setting.
      if (key.startsWith('setsearch_kw_')) for (const lang of LANGUAGES) expect(values[lang].endsWith(values.en), `${key}.${lang}`).toBe(true)
    }
  })
})

const all = { loginType: 'mnemonic', remoteStorage: false, desktop: true, chain: 'main' }

describe('searchSettings', () => {
  const t = translator('en')

  it('finds nothing for an empty query', () => {
    expect(searchSettings('', t, all)).toEqual([])
    expect(searchSettings('   ', t, all)).toEqual([])
  })

  it('finds controls on sub-pages with where they are', () => {
    const [stun] = searchSettings('stun', t, all)
    expect(stun.entry.id).toBe('directpay-stun')
    expect(stun.breadcrumb).toEqual(['Settings', 'Fees and direct payments', 'Direct payments'])
    expect(stun.href).toBe('/dashboard/settings/advanced?focus=direct-payments&label=directpay_stun_label')
    const [spend] = searchSettings('spending', t, all)
    expect(spend.entry.id).toBe('perm-spending')
    expect(spend.href).toBe('/dashboard/wallet-settings/advanced?focus=perm-seekSpendingPermissions')
    expect(spend.breadcrumb.join(' › ')).toBe('Wallet settings › Advanced wallet settings › App permissions')
  })

  it('opens the network sheet rather than a page', () => {
    const [proxy] = searchSettings('proxy url', t, all)
    expect(proxy.entry.id).toBe('network-proxy-url')
    expect(proxy.href).toBeNull()
  })

  it('ranks a title prefix, then title words, then keywords, then hints', () => {
    const index: SettingsIndexEntry[] = [
      { id: 'hint', titleKey: 'x_hint_title', hintKey: 'x_hint_hint', keywordsKey: 'x_none', page: 'wallet', path: '/w', anchor: 'a', source: '' },
      { id: 'keyword', titleKey: 'x_kw_title', keywordsKey: 'x_kw', page: 'wallet', path: '/w', anchor: 'b', source: '' },
      { id: 'word', titleKey: 'x_word_title', keywordsKey: 'x_none', page: 'wallet', path: '/w', anchor: 'c', source: '' },
      { id: 'prefix', titleKey: 'x_prefix_title', keywordsKey: 'x_none', page: 'wallet', path: '/w', anchor: 'd', source: '' },
    ]
    const strings: Record<string, string> = {
      x_hint_title: 'Alpha', x_hint_hint: 'about the lock screen',
      x_kw_title: 'Beta', x_kw: 'padlock lock',
      x_word_title: 'Auto lock timer',
      x_prefix_title: 'Lock on sleep',
      wallet_settings_title: 'Wallet settings',
    }
    const fake: Translate = key => strings[key] ?? key
    const ranked = searchSettings('lock', fake, {}, index)
    expect(ranked.map(result => result.entry.id)).toEqual(['prefix', 'word', 'keyword', 'hint'])
    expect(ranked.map(result => result.score)).toEqual([4, 3, 2, 1])
    // Every word has to match somewhere.
    expect(searchSettings('lock zebra', fake, {}, index)).toEqual([])
  })

  it('ignores case and accents', () => {
    const fr = translator('fr')
    const plain = searchSettings('frais', fr, all).map(result => result.entry.id)
    expect(plain).toContain('fee-rate')
    expect(searchSettings('FRAÎS', fr, all).map(result => result.entry.id)).toEqual(plain)
    expect(searchSettings('cle d identite', fr, all).map(result => result.entry.id)).toContain('perm-identity-key')
  })

  it('finds settings by English words in any language', () => {
    for (const lang of ['ja', 'ru', 'ar', 'pt']) {
      const ids = searchSettings('fee rate', translator(lang), all).map(result => result.entry.id)
      expect(ids, lang).toContain('fee-rate')
      expect(searchSettings('stun', translator(lang), all)[0]?.entry.id, lang).toBe('directpay-stun')
    }
    // In Japanese the result reads in Japanese.
    const [ja] = searchSettings('stun', translator('ja'), all)
    expect(ja.title).toBe(table('ja').directpay_stun_label)
  })

  it('only offers what this wallet and computer have', () => {
    const ids = (context: Parameters<typeof searchSettings>[2]) => searchSettings('recovery', t, context).map(r => r.entry.id)
    // Recovery-phrase wallets: the phrase; older wallets: password and recovery key.
    expect(ids({ loginType: 'mnemonic' })).toContain('backup-show-phrase')
    expect(ids({ loginType: 'mnemonic' })).not.toContain('recovery-key-view')
    expect(ids({ loginType: 'wab' })).toContain('recovery-key-view')
    expect(ids({ loginType: 'wab' })).not.toContain('backup-show-phrase')
    expect(searchSettings('private key', t, { loginType: 'direct-key' }).map(r => r.entry.id)).toContain('backup-show-key')
    expect(searchSettings('password', t, { loginType: 'mnemonic' }).map(r => r.entry.id)).not.toContain('password-change')
    expect(searchSettings('password', t, { loginType: 'mnemonic-advanced' }).map(r => r.entry.id)).toContain('password-change')
    // Fees are the storage server's when the wallet's data is remote; the proxy needs the desktop app.
    expect(searchSettings('fee rate', t, { remoteStorage: true }).map(r => r.entry.id)).not.toContain('fee-rate')
    expect(searchSettings('proxy', t, { desktop: false }).map(r => r.entry.id)).not.toContain('network-proxy')
    expect(searchSettings('proxy', t, {}).map(r => r.entry.id)).toContain('network-proxy')
  })

  it('can limit a setting to some networks', () => {
    const entry: SettingsIndexEntry = { id: 'tst', titleKey: 'k', keywordsKey: 'k', page: 'wallet', path: '/w', anchor: 'a', source: '', chains: ['test'] }
    expect(settingAvailable(entry, { chain: 'main' })).toBe(false)
    expect(settingAvailable(entry, { chain: 'test' })).toBe(true)
    expect(settingAvailable(entry, {})).toBe(false)
  })
})

describe('landing on a setting', () => {
  it('reads ?focus= first, then the hash', () => {
    expect(readFocusRequest('?focus=fee-rate', '')).toEqual({ anchor: 'fee-rate' })
    expect(readFocusRequest('?focus=direct-payments&label=directpay_stun_label', '#other')).toEqual({ anchor: 'direct-payments', label: 'directpay_stun_label' })
    expect(readFocusRequest('', '#message-box')).toEqual({ anchor: 'message-box' })
    expect(readFocusRequest('?check=phrase', '')).toBeNull()
  })

  it('builds links that the pages read back', () => {
    for (const entry of SETTINGS_INDEX) {
      const href = settingHref(entry)
      if (entry.page === 'network') { expect(href).toBeNull(); continue }
      const url = new URL(href!, 'app://x')
      expect(url.pathname).toBe(entry.path)
      expect(readFocusRequest(url.search, '')?.anchor).toBe(entry.anchor)
    }
  })

  it('pulses for 1.2 s, not with reduced motion, and moves focus', () => {
    const source = read('pages/Dashboard/Settings/useFocusTarget.ts')
    expect(source).toMatch(/FOCUS_PULSE_MS = 1200/)
    expect(source).toMatch(/if \(prefersReducedMotion\(\) \|\| typeof element\.animate !== 'function'\) return/)
    expect(source).toMatch(/target\.focus\(\{ preventScroll: true/)
  })

  it('opens the network sheet at a field', () => {
    const dialog = read('components/NetworkSettingsDialog.tsx')
    expect(dialog).toMatch(/window\.addEventListener\(OPEN_NETWORK_SETTINGS_EVENT, openSettings\)/)
    // services and the proxy share one "Advanced" section, opened for any field
    expect(dialog).toMatch(/setServicesOpen\(chain === 'tstn' \|\| !!focus\)/)
  })
})

describe('the results list', () => {
  it('is a labelled roving list of links', () => {
    const source = read('pages/Dashboard/Settings/SettingsSearchResults.tsx')
    expect(source).toMatch(/component="section" aria-labelledby=\{headingId\}/)
    expect(source).toMatch(/component="ul" \{\.\.\.roving\.containerProps\} aria-labelledby=\{headingId\}/)
    expect(source).toMatch(/component: RouterLink, to: href/)
    expect(source).toMatch(/onClick: \(\) => openNetworkSettings\(entry\.anchor\)/)
  })

  it('is in the palette as "Settings: <name>", only once something is typed', () => {
    const source = read('pages/Dashboard/Settings/SettingsSearchResults.tsx')
    expect(source).toMatch(/registerCommands\('settings-index', commands\)/)
    expect(source).toMatch(/searchOnly: true/)
    expect(translator('en')('setsearch_cmd_title', { title: 'STUN servers' })).toBe('Settings: STUN servers')
  })
})
