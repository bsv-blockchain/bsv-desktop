/** The Trust page's presets: Use recommended certifiers and Reset to default. */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { Certifier } from '@bsv/wallet-toolbox-client'
import { addRecommended, missingRecommended, planTrustReset, type TrustDefaults } from '../src/lib/pages/Dashboard/Trust/trustPresets'
import { DEFAULT_SETTINGS } from '../src/lib/config'

const cert = (name: string, identityKey: string, trust: number): Certifier => ({ name, description: `${name} certifier`, iconUrl: '', identityKey, trust })
const A = cert('A', '02' + 'a'.repeat(64), 4), B = cert('B', '02' + 'b'.repeat(64), 3), C = cert('C', '02' + 'c'.repeat(64), 5)
const defaults: TrustDefaults = { trustLevel: 2, trustedCertifiers: [A, B, C] }
const mine = cert('Mine', '03' + 'd'.repeat(64), 7)

describe('trust presets', () => {
  it('ships Metanet Trust Services, SocialCert and Who I Am, threshold 2', () => {
    expect(DEFAULT_SETTINGS.trustSettings.trustLevel).toBe(2)
    expect(DEFAULT_SETTINGS.trustSettings.trustedCertifiers.map(c => [c.name, c.trust])).toEqual([['Metanet Trust Services', 4], ['SocialCert', 3], ['Who I Am', 5]])
  })

  it('adds only the missing recommended certifiers, keeping custom ones and their points', () => {
    const current = [{ ...A, identityKey: A.identityKey.toUpperCase(), trust: 9 }, mine]
    expect(missingRecommended(current, defaults.trustedCertifiers).map(c => c.name)).toEqual(['B', 'C'])
    const next = addRecommended(current, defaults.trustedCertifiers)
    expect(next.map(c => [c.name, c.trust])).toEqual([['A', 9], ['Mine', 7], ['B', 3], ['C', 5]])
    expect(next[0]).toBe(current[0])
    expect(addRecommended(next, defaults.trustedCertifiers)).toEqual(next)
  })

  it('never hands out the defaults themselves, so editing points leaves them alone', () => {
    const [added] = missingRecommended([], defaults.trustedCertifiers)
    expect(added).toEqual(A)
    expect(added).not.toBe(A)
    const plan = planTrustReset([], 5, defaults)
    expect(plan.next.trustedCertifiers[0]).not.toBe(A)
  })

  it('lists what a reset changes: removed, added, points and threshold', () => {
    const current = [{ ...A, trust: 8 }, B, mine]
    const plan = planTrustReset(current, 6, defaults)
    expect(plan.removed.map(c => c.name)).toEqual(['Mine'])
    expect(plan.added.map(c => c.name)).toEqual(['C'])
    expect(plan.changed.map(({ certifier, from, to }) => [certifier.name, from, to])).toEqual([['A', 8, 4]])
    expect(plan.threshold).toEqual({ from: 6, to: 2 })
    expect(plan.next).toEqual(defaults)
    expect(plan.same).toBe(false)
  })

  it('has nothing to reset when the list and threshold are already the defaults (in any order)', () => {
    const plan = planTrustReset([C, A, B], 2, defaults)
    expect(plan.same).toBe(true)
    expect(plan.removed).toEqual([])
    expect(plan.threshold).toBeNull()
  })

  it('is wired into the page: preview first, Undo after a reset, fee said before saving', () => {
    const page = readFileSync(join(__dirname, '../src/lib/pages/Dashboard/Trust/index.tsx'), 'utf8')
    expect(page).toMatch(/setTrustedEntities\(old => addRecommended\(old, TRUST_DEFAULTS\.trustedCertifiers\)\)/)
    expect(page).toMatch(/undo: \(\) => \{ setTrustedEntities\(before\.list\); setTrustLevel\(before\.level\) \}/)
    expect(page).toContain("t('datetrust_trust_threshold_line', { threshold: trustLevel, total: totalTrustPoints })")
    expect(page).toContain("message={t('datetrust_trust_unsaved_fee')}")
    // points are edited on a copy, never in place
    expect(readFileSync(join(__dirname, '../src/lib/pages/Dashboard/Trust/TrustedEntity.tsx'), 'utf8')).toMatch(/\{ \.\.\.item, trust: v \}/)
  })
})
