/**
 * Look-alike site addresses in the permission prompts (lookalikeSite.ts, after BSV Browser's
 * utils/lookalike.ts): typos, a known site's name on another domain, and internationalised
 * hosts that render like Latin ones. Pure pieces are tested directly; the prompts' wiring is
 * checked in source.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decodeHost, decodePunycodeLabel, findLookalikeSite, isInternationalized, isSuspiciousIdn, knownSiteHosts, normalizeHost,
} from '../src/lib/components/permissions/lookalikeSite'
import { approvedSites, recordApproval, recordAsk, type HistoryStorage } from '../src/lib/components/permissions/approvalHistory'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')
const memory = (): HistoryStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value) } }
}

describe('hosts', () => {
  it('normalizes originators: scheme, path, port, trailing dot, www and the app prefix', () => {
    expect(normalizeHost('https://WWW.PayPal.com:443/login?x=1')).toBe('paypal.com')
    expect(normalizeHost('babbage_app_peck.shop')).toBe('peck.shop')
    expect(normalizeHost('www.com')).toBe('www.com')
    expect(normalizeHost(undefined)).toBe('')
  })

  it('decodes punycode labels and whole hosts', () => {
    expect(decodePunycodeLabel('pypal-4ve')).toBe('pаypal')
    expect(decodePunycodeLabel('!!')).toBeNull()
    expect(decodeHost('xn--pypal-4ve.com')).toBe('pаypal.com')
  })

  it('tells suspicious IDNs from real ones', () => {
    expect(isInternationalized('xn--pypal-4ve.com')).toBe(true)
    expect(isInternationalized('paypal.com')).toBe(false)
    expect(isSuspiciousIdn('xn--pypal-4ve.com')).toBe(true) // Latin + Cyrillic in one label
    expect(isSuspiciousIdn('xn--80ak6aa92e.com')).toBe(true) // "аррӏе", all Latin look-alikes
    expect(isSuspiciousIdn('xn--wgv71a119e.jp')).toBe(false) // 日本語 name: one script
  })
})

describe('findLookalikeSite', () => {
  const known = ['paypal.com', 'peck.shop', 'metanet.app', 'coinbase.com']

  it('flags near-miss spellings of a known site', () => {
    expect(findLookalikeSite('paypa1.com', known)).toBe('paypal.com')
    expect(findLookalikeSite('https://coinbsae.com', known)).toBe('coinbase.com')
    expect(findLookalikeSite('paypal.co', known)).toBe('paypal.com')
  })

  it("flags a known site's name borrowed on another domain", () => {
    expect(findLookalikeSite('paypal.com.evil.io', known)).toBe('paypal.com')
    expect(findLookalikeSite('paypal-login.evil.io', known)).toBe('paypal.com')
    expect(findLookalikeSite('coinbase.io', known)).toBe('coinbase.com')
  })

  it('flags an xn-- host that renders like a known one, and one with no known match', () => {
    expect(findLookalikeSite('xn--pypal-4ve.com', known)).toBe('paypal.com')
    expect(findLookalikeSite('xn--80ak6aa92e.com', [])).toBe('apple.com')
  })

  it('never flags the site itself, its subdomains, www, or a short or unrelated host', () => {
    expect(findLookalikeSite('paypal.com', known)).toBeUndefined()
    expect(findLookalikeSite('www.paypal.com', known)).toBeUndefined()
    expect(findLookalikeSite('pay.paypal.com', known)).toBeUndefined()
    expect(findLookalikeSite('example.org', known)).toBeUndefined()
    expect(findLookalikeSite('peck.shoq', known)).toBe('peck.shop')
    expect(findLookalikeSite('ab.io', ['ac.io'])).toBeUndefined() // too short for a typo match
    expect(findLookalikeSite('wallet.example.com', ['wallet.io'])).toBeUndefined() // generic name
  })

  it('never checks this computer or IP addresses', () => {
    expect(findLookalikeSite('localhost:3000', ['localhost:3001'])).toBeUndefined()
    expect(findLookalikeSite('192.168.1.11', ['192.168.1.10'])).toBeUndefined()
    expect(findLookalikeSite('paypal.localhost', known)).toBeUndefined()
  })

  it('keeps a real IDN quiet', () => {
    expect(findLookalikeSite('xn--wgv71a119e.jp', known)).toBeUndefined()
  })
})

describe('known sites', () => {
  it('are the sites approved before (not those that only asked) and the directory', () => {
    const store = memory()
    recordApproval(store, 'p1', 'https://paypal.com')
    recordAsk(store, 'p1', 'paypa1.com')
    expect(approvedSites(store, 'p1')).toEqual(['paypal.com'])
    expect(knownSiteHosts(approvedSites(store, 'p1'), [{ domain: 'peck.shop', url: 'https://app.peck.shop' }, {}])).toEqual(['paypal.com', 'peck.shop', 'https://app.peck.shop'])
  })

  it('count the apps a profile had before counting began', () => {
    const store = memory()
    store.setItem('brc100_recent_apps_p2', JSON.stringify({ apps: [{ domain: 'metanet.app' }] }))
    expect(approvedSites(store, 'p2')).toEqual(['metanet.app'])
  })
})

describe('prompt wiring', () => {
  const sheet = read('components/permissions/PermissionSheet.tsx')
  const warning = read('components/permissions/LookalikeSiteWarning.tsx')

  it('shows one card in every prompt, announced, merging the name claim rather than stacking it', () => {
    expect(sheet).toMatch(/const lookalikeOf = useSiteLookalike\(open \? originator : undefined\)/)
    expect(sheet).toMatch(/lookalikeOf \? lookalikeId : ''/)
    expect(sheet).toMatch(/\? <LookalikeSiteWarning id=\{lookalikeId\} lookalikeOf=\{lookalikeOf\} mismatch=\{trust\.nameMismatch \?\? null\} \/>\s*: <AppTrustWarning/)
    expect(warning).toMatch(/role="alert"/)
    expect(warning).toMatch(/t\('perm_lookalike_title'\)/)
    expect(warning).toMatch(/i18nKey="perm_lookalike_body"/)
    expect(warning).toMatch(/component="bdi" dir="ltr"/)
  })

  it('compares with approved sites and the app directory', () => {
    expect(warning).toMatch(/approvedSites\(store, scope\)/)
    expect(warning).toMatch(/directoryListings\(network\)/)
  })

  it('asks for a deliberate answer: "… anyway", no ⌘↵, focus on Don\'t allow', () => {
    expect(sheet).toMatch(/const canApprove = !disabled && !blockedReason && !deliberate/)
    expect(sheet).toMatch(/const denyAutoFocus = denyFocus \|\| deliberate/)
    expect(sheet).toMatch(/\{!deliberate && !compact && !hideKeyHints && <KeyCap>/)
    const handlers: Array<[string, RegExp]> = [
      ['components/SpendingAuthorizationHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_pay_anyway'/],
      ['components/BasketAccessHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
      ['components/CertificateAccessHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
      ['components/CounterpartyPermissionHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
      ['components/ProtocolPermissionHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
      ['components/GroupPermissionHandler/index.tsx', /insecure \|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
      ['permissionModules/color/Prompt.tsx', /\|\| lookalikeOf \? t\('perm_allow_anyway'\)/],
    ]
    for (const [file, label] of handlers) {
      const source = read(file)
      expect(source, file).toMatch(/useSiteLookalike\(/)
      expect(source, file).toMatch(label)
      expect(source, file).toMatch(/deliberate=\{!!lookalikeOf\}/)
    }
  })
})
