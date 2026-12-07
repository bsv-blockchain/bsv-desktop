import { describe, it, expect } from 'vitest'
import { filterSettings, groupRuns, normalizeSettingsText, parseBackupTime, RECOMMENDED_AUTO_LOCK_MINUTES, securityOverview, settingMatches } from '../src/lib/pages/Dashboard/Settings/settingsHub'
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

  it('is all done with a backup and auto-lock on', () => {
    const overview = securityOverview({ backedUpAt: '2026-10-10T12:00:00.000Z', autoLockMinutes: 15 })
    expect(overview).toMatchObject({ done: 2, total: 2, next: null })
    expect(overview.backedUpAt?.toISOString()).toBe('2026-10-10T12:00:00.000Z')
  })

  it('puts the backup first when both are missing', () => {
    const overview = securityOverview({ backedUpAt: null, autoLockMinutes: 0 })
    expect(overview).toMatchObject({ done: 0, total: 2, next: 'backup' })
    expect(overview.checks.map(check => check.id)).toEqual(['backup', 'auto-lock'])
  })

  it('suggests auto-lock once the wallet is backed up', () => {
    expect(securityOverview({ backedUpAt: '2026-01-01T00:00:00.000Z', autoLockMinutes: 0 })).toMatchObject({ done: 1, next: 'auto-lock' })
    expect(securityOverview({ backedUpAt: 'garbage', autoLockMinutes: 30 })).toMatchObject({ done: 1, next: 'backup' })
    expect(securityOverview({ backedUpAt: null, autoLockMinutes: Number.NaN }).next).toBe('backup')
  })

  it('recommends one of the auto-lock choices Settings offers', () => {
    expect((AUTO_LOCK_OPTIONS as readonly number[]).includes(RECOMMENDED_AUTO_LOCK_MINUTES)).toBe(true)
    expect(RECOMMENDED_AUTO_LOCK_MINUTES).toBeGreaterThan(0)
  })
})

describe('row runs', () => {
  it('groups neighbouring rows of one kind and keeps the order', () => {
    const rows = [{ id: 'a', kind: 'link' }, { id: 'b', kind: 'control' }, { id: 'c', kind: 'control' }, { id: 'd', kind: 'link' }, { id: 'e', kind: 'link' }]
    expect(groupRuns(rows).map(run => [run.kind, run.rows.map(row => row.id).join('')])).toEqual([['link', 'a'], ['control', 'bc'], ['link', 'de']])
    expect(groupRuns([])).toEqual([])
  })
})
