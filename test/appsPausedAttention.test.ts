/** Paused apps in the announcement bar (homeState.ts, AnnouncementBar.tsx): first, and only resumed, never hidden. */
import fs from 'fs'
import path from 'path'
import { describe, expect, test } from 'vitest'
import { homeAttention } from '../src/lib/pages/Dashboard/home/homeState'

const base = { paymentsWaiting: 0, backedUpAt: new Date().toISOString(), autoLockMinutes: 15, autoLockDismissed: false }

describe('apps paused', () => {
  test('not shown unless paused', () => {
    expect(homeAttention(base)).toEqual([])
  })
  test('first, ahead of payments and backup, and not dismissible', () => {
    const items = homeAttention({ ...base, appsPaused: true, paymentsWaiting: 2, backedUpAt: null })
    expect(items.map(i => i.id)).toEqual(['apps-paused', 'payments', 'backup'])
    expect(items[0]).toMatchObject({ labelKey: 'bridgehot_paused_bar', actionKey: 'bridgehot_resume', dismissible: false })
  })
  test('the bar resumes in place and offers no ×', () => {
    const bar = fs.readFileSync(path.resolve(__dirname, '../src/lib/components/shell/AnnouncementBar.tsx'), 'utf8')
    expect(bar).toMatch(/current\.id === 'apps-paused'\s*\?\s*<Button size="small" onClick=\{resumeApps\}/)
    expect(bar).toMatch(/current && current\.id !== 'apps-paused' && <IconButton/)
  })
})
