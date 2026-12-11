import { describe, it, expect } from 'vitest'
import { appsReviewPath, BACKUP_CHECK_PATH, backupAge, backupCheckDue, filterSettings, formatBackupAge, groupRuns, monthsBetween, normalizeSettingsText, parseBackupTime, RECOMMENDED_AUTO_LOCK_MINUTES, reviewApps, securityOverview, settingMatches } from '../src/lib/pages/Dashboard/Settings/settingsHub'
import { AUTO_LOCK_OPTIONS } from '../src/lib/components/shell/autoLock'

describe('settings filter', () => {
  it('ignores case, accents and extra spaces', () => {
    expect(normalizeSettingsText('  Écran   CLAIR ')).toBe('ecran clair')
    expect(settingMatches('ecran', ['Écran'])).toBe(true)
    expect(settingMatches('THEME', ['Appearance', 'theme dark light'])).toBe(true)
  })

  it('matches every word in any order, across title, description and keywords', () => {
    const text = ['Lock automatically', 'Lock the wallet when you have not used it', 'idle timeout']
    expect(settingMatches('timeout lock', text)).toBe(true)
    expect(settingMatches('lock fees', text)).toBe(false)
  })

  it('shows everything for an empty query', () => {
    expect(settingMatches('', ['anything'])).toBe(true)
    expect(settingMatches('   ', [])).toBe(true)
  })

  it('keeps the original order', () => {
    const settings = [
      { id: 'theme', text: ['Appearance', 'dark'] },
      { id: 'currency', text: ['Display currency', 'usd'] },
      { id: 'network', text: ['BSV network', 'mainnet testnet'] },
      { id: 'advanced', text: ['Advanced', 'fees storage network proxy'] },
    ]
    expect(filterSettings(settings, 'network').map(s => s.id)).toEqual(['network', 'advanced'])
    expect(filterSettings(settings, 'nothing here')).toEqual([])
    expect(filterSettings(settings, '')).toHaveLength(4)
  })
})

describe('security overview', () => {
  it('reads a saved backup time, or null for missing and broken values', () => {
    expect(parseBackupTime('2026-10-10T12:00:00.000Z')?.toISOString()).toBe('2026-10-10T12:00:00.000Z')
    expect(parseBackupTime(null)).toBeNull()
    expect(parseBackupTime('')).toBeNull()
    expect(parseBackupTime('not a date')).toBeNull()
  })

  const NOW = new Date('2026-12-07T12:00:00.000Z')

  it('is all done with a recent backup and auto-lock on', () => {
    const overview = securityOverview({ backedUpAt: '2026-10-10T12:00:00.000Z', autoLockMinutes: 15, now: NOW })
    expect(overview).toMatchObject({ done: 3, total: 3, next: null })
    expect(overview.checks.map(check => check.id)).toEqual(['backup', 'backup-check', 'auto-lock'])
    expect(overview.backedUpAt?.toISOString()).toBe('2026-10-10T12:00:00.000Z')
  })

  it('puts the backup first when both are missing, and has no backup to check yet', () => {
    const overview = securityOverview({ backedUpAt: null, autoLockMinutes: 0, now: NOW })
    expect(overview).toMatchObject({ done: 0, total: 2, next: 'backup' })
    expect(overview.checks.map(check => check.id)).toEqual(['backup', 'auto-lock'])
  })

  it('suggests auto-lock once the wallet is backed up', () => {
    expect(securityOverview({ backedUpAt: '2026-01-01T00:00:00.000Z', autoLockMinutes: 0, now: NOW })).toMatchObject({ done: 2, total: 3, next: 'auto-lock' })
    expect(securityOverview({ backedUpAt: 'garbage', autoLockMinutes: 30, now: NOW })).toMatchObject({ done: 1, total: 2, next: 'backup' })
    expect(securityOverview({ backedUpAt: null, autoLockMinutes: Number.NaN, now: NOW }).next).toBe('backup')
  })

  it('asks for a check of a backup more than a year old, before auto-lock', () => {
    const overview = securityOverview({ backedUpAt: '2025-10-01T09:00:00.000Z', autoLockMinutes: 0, now: NOW })
    expect(overview).toMatchObject({ done: 1, total: 3, next: 'backup-check' })
    expect(overview.checks.find(check => check.id === 'backup-check')?.ok).toBe(false)
  })

  it('counts apps that can still spend but are unused, and never makes identity or biometrics the next step', () => {
    const overview = securityOverview({ backedUpAt: '2026-10-10T12:00:00.000Z', autoLockMinutes: 15, now: NOW, apps: { staleSpending: 2, identity: 3 }, biometrics: { available: true, on: false } })
    expect(overview.checks.map(check => check.id)).toEqual(['backup', 'backup-check', 'auto-lock', 'stale-spending', 'identity-apps', 'biometrics'])
    expect(overview).toMatchObject({ done: 3, total: 4, next: 'stale-spending' })
    expect(overview.checks.find(check => check.id === 'stale-spending')).toMatchObject({ ok: false, count: 2 })
    expect(overview.checks.find(check => check.id === 'identity-apps')).toMatchObject({ ok: false, count: 3, advisory: true })
    const calm = securityOverview({ backedUpAt: '2026-10-10T12:00:00.000Z', autoLockMinutes: 15, now: NOW, apps: { staleSpending: 0, identity: 1 }, biometrics: { available: true, on: false } })
    expect(calm).toMatchObject({ done: 4, total: 4, next: null })
  })

  it('leaves biometrics out where this computer has none, and apps out until they are known', () => {
    const ids = securityOverview({ backedUpAt: null, autoLockMinutes: 5, now: NOW, biometrics: { available: false, on: false }, apps: null }).checks.map(check => check.id)
    expect(ids).toEqual(['backup', 'auto-lock'])
    expect(securityOverview({ backedUpAt: null, autoLockMinutes: 5, now: NOW, biometrics: { available: true, on: true } }).checks.at(-1)).toMatchObject({ id: 'biometrics', ok: true })
  })

  it('has no yearly check for wallets whose backup cannot be checked here', () => {
    const overview = securityOverview({ backedUpAt: '2025-01-01T00:00:00.000Z', autoLockMinutes: 15, now: NOW, canCheckBackup: false })
    expect(overview.checks.map(check => check.id)).toEqual(['backup', 'auto-lock'])
    expect(overview.next).toBeNull()
  })

  it('links each fix to its place', () => {
    expect(BACKUP_CHECK_PATH).toBe('/dashboard/settings/backup?check=phrase')
    expect(appsReviewPath('stale')).toBe('/dashboard/apps?tab=connected&filter=stale')
    expect(appsReviewPath('identity')).toBe('/dashboard/apps?tab=connected&filter=identity')
  })

  it('recommends one of the auto-lock choices Settings offers', () => {
    expect((AUTO_LOCK_OPTIONS as readonly number[]).includes(RECOMMENDED_AUTO_LOCK_MINUTES)).toBe(true)
    expect(RECOMMENDED_AUTO_LOCK_MINUTES).toBeGreaterThan(0)
  })
})

describe('backup age', () => {
  const at = (iso: string) => new Date(iso)

  it('counts whole calendar months', () => {
    expect(monthsBetween(at('2025-10-07T12:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(14)
    expect(monthsBetween(at('2026-11-08T12:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(0)
    expect(monthsBetween(at('2027-01-01T00:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(0)
  })

  it('is due a check only after more than twelve months', () => {
    expect(backupCheckDue(null, at('2026-12-07T12:00:00Z'))).toBe(false)
    expect(backupCheckDue(at('2026-01-07T12:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(false)
    expect(backupCheckDue(at('2025-12-07T12:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(false)
    expect(backupCheckDue(at('2025-12-06T12:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(true)
    expect(backupCheckDue(at('2024-06-01T00:00:00Z'), at('2026-12-07T12:00:00Z'))).toBe(true)
  })

  it('says it in days, then months (up to two years), then years', () => {
    const now = at('2026-12-07T12:00:00Z')
    expect(backupAge(at('2026-12-04T12:00:00Z'), now)).toEqual({ value: 3, unit: 'day' })
    expect(backupAge(at('2025-10-07T12:00:00Z'), now)).toEqual({ value: 14, unit: 'month' })
    expect(backupAge(at('2023-11-07T12:00:00Z'), now)).toEqual({ value: 3, unit: 'year' })
    expect(formatBackupAge(at('2025-10-07T12:00:00Z'), now, 'en')).toBe('14 months ago')
    expect(formatBackupAge(at('2026-12-07T08:00:00Z'), now, 'en')).toBe('today')
    expect(formatBackupAge(at('2025-10-07T12:00:00Z'), now, 'not a locale!')).toBe('14 months ago')
  })
})

describe('apps to review', () => {
  const DAY = 86_400_000
  const now = Date.parse('2026-12-07T12:00:00Z')
  const apps = [
    { domain: 'https://Old-Spender.example/', lastUsed: now - 120 * DAY },
    { domain: 'fresh.example', lastUsed: now - 2 * DAY },
    { domain: 'never.example' },
    { domain: 'unknown.example', lastUsed: now - 400 * DAY },
  ]
  const access = {
    'old-spender.example': { spend: 1000, identity: false },
    'fresh.example': { spend: 5000, identity: true },
    'never.example': { spend: 0, identity: true },
  }

  it('counts unused apps that can still spend, and apps that can see your identity', () => {
    expect(reviewApps(apps, access, now)).toEqual({ staleSpending: 1, identity: 2 })
  })

  it('counts nothing for apps whose access is not known', () => {
    expect(reviewApps(apps, {}, now)).toEqual({ staleSpending: 0, identity: 0 })
    expect(reviewApps([], access, now)).toEqual({ staleSpending: 0, identity: 0 })
  })
})

describe('row runs', () => {
  it('groups neighbouring rows of one kind and keeps the order', () => {
    const rows = [{ id: 'a', kind: 'link' }, { id: 'b', kind: 'control' }, { id: 'c', kind: 'control' }, { id: 'd', kind: 'link' }, { id: 'e', kind: 'link' }]
    expect(groupRuns(rows).map(run => [run.kind, run.rows.map(row => row.id).join('')])).toEqual([['link', 'a'], ['control', 'bc'], ['link', 'de']])
    expect(groupRuns([])).toEqual([])
  })
})
