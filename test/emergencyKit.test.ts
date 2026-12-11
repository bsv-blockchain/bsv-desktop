import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { emergencyKitHtml, escapeHtml, phraseBoxes, safeSvg, shortIdentityKey, type KitLabels } from '../src/lib/components/EmergencyKit/emergencyKitModel'

const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident'
const KEY = '02' + 'ab'.repeat(32)
const labels: KitLabels = {
  documentTitle: 'BSV Browser emergency kit', title: 'Emergency kit', subtitle: 'Your recovery phrase', created: 'Created 7 December 2026',
  walletName: 'Wallet name', identityKey: 'Identity key', identityHint: 'This is public.', identityQr: 'Identity key',
  secretHeading: 'Recovery phrase', secretHint: 'In this order.', restoreHeading: 'How to restore', restoreBody: 'Choose I already have a wallet.',
  whereHeading: 'Where to keep it', whereTips: ['A safe', 'Not in a photo'], storeTitle: 'Store safely', storeBody: 'Anyone with this page can take your funds.',
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z"/></svg>'
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf-8')

describe('emergency kit page', () => {
  it('numbers the words in order', () => {
    const boxes = phraseBoxes(`  ${PHRASE.toUpperCase()}  `)
    expect(boxes).toHaveLength(12)
    expect(boxes[0]).toEqual({ n: 1, word: 'abandon' })
    expect(boxes[11]).toEqual({ n: 12, word: 'accident' })
  })

  it('shortens the identity key and keeps short ones whole', () => {
    expect(shortIdentityKey(KEY)).toBe(`02ababab…abababab`)
    expect(shortIdentityKey('abc')).toBe('abc')
  })

  it('escapes text and lets only plain SVG in as markup', () => {
    expect(escapeHtml(`<b onclick="x">'&'</b>`)).toBe('&lt;b onclick=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;')
    expect(safeSvg(svg)).toBe(svg)
    expect(safeSvg('<img src=x onerror=alert(1)>')).toBe('')
    expect(safeSvg('<svg><script>alert(1)</script></svg>')).toBe('')
    expect(safeSvg('<svg onload="alert(1)"></svg>')).toBe('')
  })

  it('lays out the phrase kit: title, wallet, key, twelve boxes, guidance and the notice', () => {
    const html = emergencyKitHtml({ lang: 'en', dir: 'ltr', labels, walletName: 'My <wallet>', identityKey: KEY, identityQrSvg: svg, secret: { kind: 'phrase', phrase: PHRASE } })
    expect(html).toContain('<title>BSV Browser emergency kit</title>')
    expect(html).toContain('My &lt;wallet&gt;')
    expect(html).toContain(shortIdentityKey(KEY))
    expect(html).toContain(KEY)
    expect(html.match(/<li><span class="n">\d+<\/span>/g)).toHaveLength(12)
    expect(html).toContain('<span class="n">12</span><span class="word mono">accident</span>')
    expect(html).toContain('Where to keep it')
    expect(html).toContain('Store safely')
    expect(html).toContain(svg)
    // The secret never names the document (the title becomes a saved PDF's file name).
    expect(html.match(/<title>(.*)<\/title>/)?.[1]).not.toContain('abandon')
    // Self-contained: nothing fetched while the secret is on the page.
    expect(html).not.toMatch(/<(link|script|img)\b|https?:\/\/(?!www\.w3\.org\/2000\/svg)/)
  })

  it('lays out a share kit with its code and QR code, right to left when the language is', () => {
    const share = '3yJ8p.AbCd.2.0f1e2d'
    const html = emergencyKitHtml({ lang: 'ar', dir: 'rtl', labels: { ...labels, shareQr: 'Scan' }, walletName: 'W', identityKey: KEY, identityQrSvg: '', secret: { kind: 'share', share, index: 1, total: 3, qrSvg: svg } })
    expect(html).toContain('dir="rtl"')
    expect(html).toContain(`<p class="code mono" lang="en">${share}</p>`)
    expect(html).toContain(svg)
    expect(html).not.toContain('class="words"')
  })
})

describe('emergency kit printing and backup page wiring', () => {
  it('prints from a hidden frame and clears it, without logging', () => {
    const source = read('src/lib/components/EmergencyKit/useEmergencyKit.tsx')
    expect(source).toMatch(/view\.print\(\)/)
    expect(source).toMatch(/frame\.remove\(\)/)
    expect(source).toMatch(/afterprint/)
    expect(source).toMatch(/const release = holdContentProtection\(\)/)
    expect(source).toMatch(/release\(\)/)
    expect(source).not.toMatch(/console\./)
    expect(read('src/lib/components/EmergencyKit/emergencyKitModel.ts')).not.toMatch(/console\./)
  })

  it('offers the kit next to Save and Copy, and the yearly check, on the backup page', () => {
    const page = read('src/lib/pages/Dashboard/Security/index.tsx')
    expect(page).toMatch(/printKit\(\{ kind: 'phrase', phrase: mnemonic \}\)/)
    expect(page).toMatch(/printKit\(\{ kind: 'share', share, index, total: shares\.length \}\)/)
    expect(page).toMatch(/<BackupCheck [^>]*onPassed=\{noteBackup\}/)
    const check = read('src/lib/pages/Dashboard/Security/BackupCheck.tsx')
    expect(check).toMatch(/<PhraseCheck /)
    expect(check).not.toMatch(/RecoveryPhrase|console\./)
  })
})
